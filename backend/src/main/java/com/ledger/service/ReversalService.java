package com.ledger.service;

import com.ledger.api.dto.ReversalResponse;
import com.ledger.domain.Account;
import com.ledger.domain.AccountType;
import com.ledger.domain.JournalEntry;
import com.ledger.domain.JournalStatus;
import com.ledger.domain.LedgerLine;
import com.ledger.domain.LineDirection;
import com.ledger.domain.OutboxEvent;
import com.ledger.domain.OutboxStatus;
import com.ledger.exception.AccountNotFoundException;
import com.ledger.exception.IdempotencyConflictException;
import com.ledger.exception.InsufficientFundsException;
import com.ledger.exception.InvalidTransferException;
import com.ledger.exception.JournalEntryNotFoundException;
import com.ledger.repository.AccountRepository;
import com.ledger.repository.JournalEntryRepository;
import com.ledger.repository.LedgerLineRepository;
import com.ledger.repository.OutboxEventRepository;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.json.JsonMapper;

import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

@Service
public class ReversalService {

    private static final String OUTBOX_TOPIC_TRANSFERS = "ledger.transfers.completed";

    private final AccountRepository accountRepository;
    private final JournalEntryRepository journalEntryRepository;
    private final LedgerLineRepository ledgerLineRepository;
    private final OutboxEventRepository outboxEventRepository;
    private final TransactionTemplate transactionTemplate;
    private final JsonMapper jsonMapper;

    public ReversalService(AccountRepository accountRepository,
                           JournalEntryRepository journalEntryRepository,
                           LedgerLineRepository ledgerLineRepository,
                           OutboxEventRepository outboxEventRepository,
                           TransactionTemplate transactionTemplate,
                           JsonMapper jsonMapper) {
        this.accountRepository = accountRepository;
        this.journalEntryRepository = journalEntryRepository;
        this.ledgerLineRepository = ledgerLineRepository;
        this.outboxEventRepository = outboxEventRepository;
        this.transactionTemplate = transactionTemplate;
        this.jsonMapper = jsonMapper;
    }

    public ReversalResponse reverseEntry(UUID originalEntryId, String rawIdempotencyKey, String rawReason) {
        if (rawIdempotencyKey == null || rawIdempotencyKey.isBlank()) {
            throw new InvalidTransferException("Idempotency-Key header is required");
        }
        String idempotencyKey = rawIdempotencyKey.trim();
        String reason = (rawReason == null || rawReason.isBlank()) ? "Transfer reversal" : rawReason.trim();
        String requestHash = sha256("REVERSE|" + originalEntryId + "|" + reason);

        try {
            ReversalResponse result = transactionTemplate.execute(
                    status -> executeReversalTx(originalEntryId, idempotencyKey, requestHash, reason)
            );
            if (result == null) {
                throw new IllegalStateException("Reversal transaction returned null");
            }
            return result;
        } catch (DataIntegrityViolationException ex) {
            return journalEntryRepository.findByIdempotencyKey(idempotencyKey)
                    .map(existing -> replayOrConflict(existing, requestHash))
                    .orElseThrow(() -> ex);
        }
    }

    private ReversalResponse executeReversalTx(UUID originalEntryId, String idempotencyKey,
                                               String requestHash, String reason) {
        Optional<JournalEntry> existingKey = journalEntryRepository.findByIdempotencyKey(idempotencyKey);
        if (existingKey.isPresent()) {
            return replayOrConflict(existingKey.get(), requestHash);
        }

        // Lock journal header first to prevent concurrent double-reversals
        JournalEntry original = journalEntryRepository.findByIdForUpdate(originalEntryId)
                .orElseThrow(() -> new JournalEntryNotFoundException(originalEntryId));

        if (original.getStatus() == JournalStatus.REVERSED) {
            throw new InvalidTransferException("Journal entry is already reversed: " + originalEntryId);
        }
        if (original.getReversalOfId() != null) {
            throw new InvalidTransferException("Cannot reverse a reversal entry: " + originalEntryId);
        }

        List<LedgerLine> originalLines = ledgerLineRepository
                .findByJournalEntryIdOrderByCreatedAtAsc(originalEntryId);
        if (originalLines.isEmpty()) {
            throw new IllegalStateException("Journal entry has no ledger lines: " + originalEntryId);
        }

        // Lock all involved accounts strictly in ascending UUID order
        List<UUID> sortedAccountIds = originalLines.stream()
                .map(LedgerLine::getAccountId)
                .distinct()
                .sorted(Comparator.naturalOrder())
                .toList();

        Map<UUID, Account> lockedAccounts = new HashMap<>();
        for (UUID accountId : sortedAccountIds) {
            Account acc = accountRepository.findByIdForUpdate(accountId)
                    .orElseThrow(() -> new AccountNotFoundException(accountId));
            lockedAccounts.put(accountId, acc);
        }

        UUID reversalEntryId = UUID.randomUUID();
        Instant now = Instant.now();
        BigDecimal totalDebits = BigDecimal.ZERO;
        BigDecimal totalCredits = BigDecimal.ZERO;
        List<LedgerLine> reversalLines = new ArrayList<>();

        for (LedgerLine line : originalLines) {
            LineDirection flipped = line.getDirection() == LineDirection.DEBIT
                    ? LineDirection.CREDIT : LineDirection.DEBIT;
            Account account = lockedAccounts.get(line.getAccountId());
            BigDecimal delta = signedDelta(account.getAccountType(), flipped, line.getAmount());
            BigDecimal newBalance = account.getBalanceSnapshot().add(delta);

            // Reject if recipient already spent the money and cannot go negative
            if (!account.isAllowNegative() && newBalance.compareTo(BigDecimal.ZERO) < 0) {
                throw new InsufficientFundsException(account.getId(), account.getBalanceSnapshot(), line.getAmount());
            }
            account.setBalanceSnapshot(newBalance);

            if (flipped == LineDirection.DEBIT) {
                totalDebits = totalDebits.add(line.getAmount());
            } else {
                totalCredits = totalCredits.add(line.getAmount());
            }
            reversalLines.add(new LedgerLine(
                    UUID.randomUUID(), reversalEntryId, account.getId(), flipped, line.getAmount(), now));
        }

        if (totalDebits.compareTo(totalCredits) != 0) {
            throw new IllegalStateException("Unbalanced reversal entry: debits != credits");
        }

        ReversalResponse response = new ReversalResponse(
                reversalEntryId, originalEntryId, idempotencyKey,
                totalDebits, original.getCurrency().trim(),
                JournalStatus.POSTED.name(), now, false);

        accountRepository.saveAll(lockedAccounts.values());

        original.setStatus(JournalStatus.REVERSED);
        journalEntryRepository.save(original);

        journalEntryRepository.save(new JournalEntry(
                reversalEntryId, idempotencyKey, requestHash,
                original.getCurrency().trim(), reason,
                JournalStatus.POSTED, originalEntryId,
                toJson(response), now));

        ledgerLineRepository.saveAll(reversalLines);

        UUID eventId = UUID.randomUUID();
        outboxEventRepository.save(new OutboxEvent(
                eventId, reversalEntryId, "TRANSFER_REVERSED", OUTBOX_TOPIC_TRANSFERS,
                toJson(new TransferReversedEvent(eventId, reversalEntryId, originalEntryId,
                        totalDebits, original.getCurrency().trim(), reason, now)),
                OutboxStatus.PENDING, 0, null, now, null));

        return response;
    }

    private ReversalResponse replayOrConflict(JournalEntry existing, String requestHash) {
        if (!existing.getRequestHash().equals(requestHash)) {
            throw new IdempotencyConflictException(
                    "Idempotency-Key was already used with a different reversal request");
        }
        try {
            return jsonMapper.readValue(existing.getResponseSnapshot(), ReversalResponse.class)
                    .withReplayed(true);
        } catch (JacksonException ex) {
            throw new IllegalStateException("Failed to deserialize reversal snapshot", ex);
        }
    }

    private static BigDecimal signedDelta(AccountType type, LineDirection dir, BigDecimal amount) {
        boolean isDebit = dir == LineDirection.DEBIT;
        return switch (type) {
            case ASSET, EXPENSE -> isDebit ? amount : amount.negate();
            case LIABILITY, EQUITY, REVENUE -> isDebit ? amount.negate() : amount;
        };
    }

    private String toJson(Object value) {
        try {
            return jsonMapper.writeValueAsString(value);
        } catch (JacksonException ex) {
            throw new IllegalStateException("JSON serialization failed", ex);
        }
    }

    private static String sha256(String text) {
        try {
            byte[] hash = MessageDigest.getInstance("SHA-256")
                    .digest(text.getBytes(StandardCharsets.UTF_8));
            return HexFormat.of().formatHex(hash);
        } catch (NoSuchAlgorithmException ex) {
            throw new IllegalStateException("SHA-256 unavailable", ex);
        }
    }

    public record TransferReversedEvent(
            UUID eventId, UUID reversalEntryId, UUID originalEntryId,
            BigDecimal amount, String currency, String reason, Instant reversedAt
    ) {}
}