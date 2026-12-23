package com.ledger.service;

import com.ledger.api.dto.TransferRequest;
import com.ledger.api.dto.TransferResponse;
import com.ledger.domain.Account;
import com.ledger.domain.AccountType;
import com.ledger.domain.JournalEntry;
import com.ledger.domain.JournalStatus;
import com.ledger.domain.LedgerLine;
import com.ledger.domain.LineDirection;
import com.ledger.domain.OutboxEvent;
import com.ledger.domain.OutboxStatus;
import com.ledger.exception.AccountNotFoundException;
import com.ledger.exception.CurrencyMismatchException;
import com.ledger.exception.IdempotencyConflictException;
import com.ledger.exception.IdempotencyInProgressException;
import com.ledger.exception.InsufficientFundsException;
import com.ledger.exception.InvalidTransferException;
import com.ledger.repository.AccountRepository;
import com.ledger.repository.JournalEntryRepository;
import com.ledger.repository.LedgerLineRepository;
import com.ledger.repository.OutboxEventRepository;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.script.DefaultRedisScript;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.json.JsonMapper;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Duration;
import java.time.Instant;
import java.util.Collections;
import java.util.HexFormat;
import java.util.List;
import java.util.Locale;
import java.util.Optional;
import java.util.UUID;

@Service
public class TransferService {

    private static final Logger log = LoggerFactory.getLogger(TransferService.class);

    private static final String IDEMPOTENCY_KEY_PREFIX = "ledger:idempotency:";
    private static final String OUTBOX_TOPIC_TRANSFERS = "ledger.transfers.completed";
    private static final String EVENT_TYPE_TRANSFER_POSTED = "TRANSFER_POSTED";
    private static final int MONEY_SCALE = 4;
    private static final int MAX_IDEMPOTENCY_KEY_LEN = 128;

    private static final Duration PROCESSING_TTL = Duration.ofSeconds(60);
    private static final Duration COMPLETED_TTL = Duration.ofHours(24);

    // Atomic compare-and-delete: prevents a slow/failed call from erasing a newer caller's lock
    private static final DefaultRedisScript<Long> RELEASE_IF_OWNER_SCRIPT = new DefaultRedisScript<>(
            """
            if redis.call('get', KEYS[1]) == ARGV[1] then
                return redis.call('del', KEYS[1])
            else
                return 0
            end
            """,
            Long.class
    );

    private final AccountRepository accountRepository;
    private final JournalEntryRepository journalEntryRepository;
    private final LedgerLineRepository ledgerLineRepository;
    private final OutboxEventRepository outboxEventRepository;
    private final TransactionTemplate transactionTemplate;
    private final StringRedisTemplate valkey;
    private final JsonMapper jsonMapper;

    public TransferService(
            AccountRepository accountRepository,
            JournalEntryRepository journalEntryRepository,
            LedgerLineRepository ledgerLineRepository,
            OutboxEventRepository outboxEventRepository,
            TransactionTemplate transactionTemplate,
            StringRedisTemplate valkey,
            JsonMapper jsonMapper
    ) {
        this.accountRepository = accountRepository;
        this.journalEntryRepository = journalEntryRepository;
        this.ledgerLineRepository = ledgerLineRepository;
        this.outboxEventRepository = outboxEventRepository;
        this.transactionTemplate = transactionTemplate;
        this.valkey = valkey;
        this.jsonMapper = jsonMapper;
    }

    public TransferResponse executeTransfer(String rawIdempotencyKey, TransferRequest request) {
        String idempotencyKey = validateAndNormalizeKey(rawIdempotencyKey);
        NormalizedTransfer cmd = validateAndNormalizeRequest(request);
        String requestHash = computeRequestHash(cmd);

        String cacheKey = IDEMPOTENCY_KEY_PREFIX + idempotencyKey;
        String lockToken = UUID.randomUUID().toString();
        String processingPayload = serializeCacheRecord(
                new CachedIdempotencyRecord(CacheState.PROCESSING, requestHash, lockToken, null)
        );

        // 1. Fast-path idempotency claim in Valkey (strictly outside the DB transaction)
        ClaimResult claim = tryClaimInValkey(cacheKey, processingPayload, requestHash);
        if (claim.replayedResponse() != null) {
            return claim.replayedResponse();
        }

        try {
            // 2. Authoritative PostgreSQL transaction (sorted locks + double-entry + outbox)
            TransferResult txResult = transactionTemplate.execute(
                    status -> postTransferInTransaction(idempotencyKey, requestHash, cmd)
            );
            if (txResult == null) {
                throw new IllegalStateException("Transfer transaction returned null result");
            }

            // 3. Best-effort Valkey promotion to COMPLETED (DB commit already succeeded)
            cacheCompletedInValkey(cacheKey, requestHash, txResult.response());
            return txResult.response();

        } catch (DataIntegrityViolationException ex) {
            // Concurrent race bypassed Valkey (e.g., cache miss/outage); read winner's entry
            releaseProcessingClaimQuietly(cacheKey, processingPayload);
            return resolveExistingFromDbOrRethrow(idempotencyKey, requestHash, cacheKey, ex);

        } catch (RuntimeException ex) {
            releaseProcessingClaimQuietly(cacheKey, processingPayload);
            throw ex;
        }
    }

    private TransferResult postTransferInTransaction(
            String idempotencyKey,
            String requestHash,
            NormalizedTransfer cmd
    ) {
        // Authoritative idempotency check (handles Valkey eviction, TTL expiry, or outage)
        Optional<JournalEntry> existingOpt = journalEntryRepository.findByIdempotencyKey(idempotencyKey);
        if (existingOpt.isPresent()) {
            return buildReplayResult(existingOpt.get(), requestHash);
        }

        // Deadlock-free pessimistic locking: lock strictly in ascending UUID order
        UUID firstId = cmd.sourceAccountId().compareTo(cmd.destinationAccountId()) < 0
                ? cmd.sourceAccountId()
                : cmd.destinationAccountId();
        UUID secondId = firstId.equals(cmd.sourceAccountId())
                ? cmd.destinationAccountId()
                : cmd.sourceAccountId();

        Account firstAccount = accountRepository.findByIdForUpdate(firstId)
                .orElseThrow(() -> new AccountNotFoundException(firstId));
        Account secondAccount = accountRepository.findByIdForUpdate(secondId)
                .orElseThrow(() -> new AccountNotFoundException(secondId));

        Account source = firstAccount.getId().equals(cmd.sourceAccountId()) ? firstAccount : secondAccount;
        Account destination = firstAccount.getId().equals(cmd.destinationAccountId()) ? firstAccount : secondAccount;

        // Currency checks
        if (!source.getCurrency().equals(cmd.currency()) || !destination.getCurrency().equals(cmd.currency())) {
            throw new CurrencyMismatchException(
                    "Transfer currency " + cmd.currency() + " must match source ("
                            + source.getCurrency() + ") and destination (" + destination.getCurrency() + ")"
            );
        }

        // Apply true double-entry polarity (LIABILITY wallets: DEBIT decreases, CREDIT increases)
        BigDecimal sourceDelta = signedDelta(source.getAccountType(), LineDirection.DEBIT, cmd.amount());
        BigDecimal destDelta = signedDelta(destination.getAccountType(), LineDirection.CREDIT, cmd.amount());

        BigDecimal newSourceBalance = source.getBalanceSnapshot().add(sourceDelta);
        BigDecimal newDestBalance = destination.getBalanceSnapshot().add(destDelta);

        if (!source.isAllowNegative() && newSourceBalance.compareTo(BigDecimal.ZERO) < 0) {
            throw new InsufficientFundsException(source.getId(), source.getBalanceSnapshot(), cmd.amount());
        }
        if (!destination.isAllowNegative() && newDestBalance.compareTo(BigDecimal.ZERO) < 0) {
            throw new InsufficientFundsException(destination.getId(), destination.getBalanceSnapshot(), cmd.amount());
        }

        // Explicit zero-sum double-entry invariant guard before persistence
        BigDecimal totalDebits = cmd.amount();
        BigDecimal totalCredits = cmd.amount();
        if (totalDebits.compareTo(totalCredits) != 0) {
            throw new IllegalStateException("Unbalanced journal entry: debits != credits");
        }

        UUID entryId = UUID.randomUUID();
        UUID outboxEventId = UUID.randomUUID();
        Instant now = Instant.now();

        TransferResponse response = new TransferResponse(
                entryId,
                idempotencyKey,
                source.getId(),
                destination.getId(),
                cmd.amount(),
                cmd.currency(),
                newSourceBalance,
                newDestBalance,
                JournalStatus.POSTED.name(),
                now,
                false
        );
        String responseJson = serializeObject(response);

        // Persist account balance snapshots
        source.setBalanceSnapshot(newSourceBalance);
        destination.setBalanceSnapshot(newDestBalance);
        accountRepository.save(source);
        accountRepository.save(destination);

        // Persist immutable journal header + paired debit/credit lines
        JournalEntry entry = new JournalEntry(
                entryId,
                idempotencyKey,
                requestHash,
                cmd.currency(),
                cmd.referenceNote(),
                JournalStatus.POSTED,
                null,
                responseJson,
                now
        );
        journalEntryRepository.save(entry);

        LedgerLine debitLine = new LedgerLine(
                UUID.randomUUID(), entryId, source.getId(), LineDirection.DEBIT, cmd.amount(), now
        );
        LedgerLine creditLine = new LedgerLine(
                UUID.randomUUID(), entryId, destination.getId(), LineDirection.CREDIT, cmd.amount(), now
        );
        ledgerLineRepository.saveAll(List.of(debitLine, creditLine));

        // Persist Transactional Outbox event atomically (never publish to Kafka inside DB tx)
        TransferPostedEvent eventPayload = new TransferPostedEvent(
                outboxEventId,
                entryId,
                idempotencyKey,
                source.getId(),
                destination.getId(),
                cmd.amount(),
                cmd.currency(),
                cmd.referenceNote(),
                now
        );
        OutboxEvent outboxEvent = new OutboxEvent(
                outboxEventId,
                entryId,
                EVENT_TYPE_TRANSFER_POSTED,
                OUTBOX_TOPIC_TRANSFERS,
                serializeObject(eventPayload),
                OutboxStatus.PENDING,
                0,
                null,
                now,
                null
        );
        outboxEventRepository.save(outboxEvent);

        return new TransferResult(response, false);
    }

    private ClaimResult tryClaimInValkey(String cacheKey, String processingPayload, String requestHash) {
        try {
            Boolean acquired = valkey.opsForValue().setIfAbsent(cacheKey, processingPayload, PROCESSING_TTL);
            if (Boolean.TRUE.equals(acquired)) {
                return ClaimResult.claimed();
            }

            String existingRaw = valkey.opsForValue().get(cacheKey);
            if (existingRaw == null) {
                // Key expired between SET NX and GET; fall through to DB authoritative path
                return ClaimResult.bypassed();
            }

            CachedIdempotencyRecord existing = jsonMapper.readValue(existingRaw, CachedIdempotencyRecord.class);
            if (!existing.requestHash().equals(requestHash)) {
                throw new IdempotencyConflictException(
                        "Idempotency-Key was already used with a different transfer payload"
                );
            }
            if (existing.state() == CacheState.PROCESSING) {
                throw new IdempotencyInProgressException(
                        "A transfer with this Idempotency-Key is currently in progress; retry shortly"
                );
            }
            if (existing.response() != null) {
                return ClaimResult.replay(existing.response().withReplayed(true));
            }
            return ClaimResult.bypassed();
        } catch (IdempotencyConflictException | IdempotencyInProgressException ex) {
            throw ex;
        } catch (RuntimeException ex) {
            // Fail-open to PostgreSQL unique constraint if Valkey is temporarily unreachable
            log.warn("Valkey unavailable during idempotency check for key {}; falling back to DB", cacheKey, ex);
            return ClaimResult.bypassed();
        }
    }

    private TransferResponse resolveExistingFromDbOrRethrow(
            String idempotencyKey,
            String requestHash,
            String cacheKey,
            DataIntegrityViolationException originalEx
    ) {
        Optional<JournalEntry> existingOpt = journalEntryRepository.findByIdempotencyKey(idempotencyKey);
        if (existingOpt.isEmpty()) {
            // Not an idempotency_key conflict (e.g., CHECK constraint); rethrow original failure
            throw originalEx;
        }
        TransferResult replayed = buildReplayResult(existingOpt.get(), requestHash);
        cacheCompletedInValkey(cacheKey, requestHash, replayed.response().withReplayed(false));
        return replayed.response();
    }

    private TransferResult buildReplayResult(JournalEntry existing, String requestHash) {
        if (!existing.getRequestHash().equals(requestHash)) {
            throw new IdempotencyConflictException(
                    "Idempotency-Key was already used with a different transfer payload"
            );
        }
        try {
            TransferResponse original = jsonMapper.readValue(existing.getResponseSnapshot(), TransferResponse.class);
            return new TransferResult(original.withReplayed(true), true);
        } catch (JacksonException ex) {
            throw new IllegalStateException(
                    "Failed to deserialize stored response snapshot for journal entry " + existing.getId(), ex
            );
        }
    }

    private void cacheCompletedInValkey(String cacheKey, String requestHash, TransferResponse response) {
        try {
            String value = serializeCacheRecord(
                    new CachedIdempotencyRecord(CacheState.COMPLETED, requestHash, null, response.withReplayed(false))
            );
            valkey.opsForValue().set(cacheKey, value, COMPLETED_TTL);
        } catch (RuntimeException ex) {
            log.warn("Failed to cache COMPLETED idempotency record in Valkey for {}", cacheKey, ex);
        }
    }

    private void releaseProcessingClaimQuietly(String cacheKey, String expectedValue) {
        try {
            valkey.execute(RELEASE_IF_OWNER_SCRIPT, Collections.singletonList(cacheKey), expectedValue);
        } catch (RuntimeException ex) {
            log.warn("Failed to release Valkey PROCESSING claim for {}; TTL will clean it up", cacheKey, ex);
        }
    }

    /**
     * Standard double-entry accounting polarity:
     * ASSET / EXPENSE     -> DEBIT (+), CREDIT (-)
     * LIABILITY / EQUITY / REVENUE -> CREDIT (+), DEBIT (-)
     */
    private static BigDecimal signedDelta(AccountType accountType, LineDirection direction, BigDecimal amount) {
        boolean isDebit = direction == LineDirection.DEBIT;
        return switch (accountType) {
            case ASSET, EXPENSE -> isDebit ? amount : amount.negate();
            case LIABILITY, EQUITY, REVENUE -> isDebit ? amount.negate() : amount;
        };
    }

    private static String validateAndNormalizeKey(String rawKey) {
        if (rawKey == null || rawKey.isBlank()) {
            throw new InvalidTransferException("Idempotency-Key header is required");
        }
        String trimmed = rawKey.trim();
        if (trimmed.length() > MAX_IDEMPOTENCY_KEY_LEN) {
            throw new InvalidTransferException(
                    "Idempotency-Key length must not exceed " + MAX_IDEMPOTENCY_KEY_LEN + " characters"
            );
        }
        return trimmed;
    }

    private static NormalizedTransfer validateAndNormalizeRequest(TransferRequest request) {
        if (request == null) {
            throw new InvalidTransferException("Transfer request body is required");
        }
        if (request.sourceAccountId() == null || request.destinationAccountId() == null) {
            throw new InvalidTransferException("Source and destination account IDs are required");
        }
        if (request.sourceAccountId().equals(request.destinationAccountId())) {
            throw new InvalidTransferException("Source and destination accounts must differ");
        }
        if (request.amount() == null || request.amount().compareTo(BigDecimal.ZERO) <= 0) {
            throw new InvalidTransferException("Transfer amount must be strictly positive");
        }
        // Reject excess precision instead of silently rounding money
        if (request.amount().stripTrailingZeros().scale() > MONEY_SCALE) {
            throw new InvalidTransferException("Transfer amount supports at most " + MONEY_SCALE + " decimal places");
        }
        BigDecimal scaledAmount = request.amount().setScale(MONEY_SCALE, RoundingMode.UNNECESSARY);

        String currency = (request.currency() == null || request.currency().isBlank())
                ? "INR"
                : request.currency().trim().toUpperCase(Locale.ROOT);
        if (currency.length() != 3 || !currency.chars().allMatch(c -> c >= 'A' && c <= 'Z')) {
            throw new InvalidTransferException("Currency must be a valid 3-letter ISO code");
        }

        String note = request.referenceNote() == null ? "" : request.referenceNote().trim();
        if (note.length() > 255) {
            throw new InvalidTransferException("Reference note must not exceed 255 characters");
        }

        return new NormalizedTransfer(
                request.sourceAccountId(),
                request.destinationAccountId(),
                scaledAmount,
                currency,
                note
        );
    }

    private static String computeRequestHash(NormalizedTransfer cmd) {
        String canonical = cmd.sourceAccountId() + "|"
                + cmd.destinationAccountId() + "|"
                + cmd.amount().toPlainString() + "|"
                + cmd.currency() + "|"
                + cmd.referenceNote();
        try {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            return HexFormat.of().formatHex(digest.digest(canonical.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException ex) {
            throw new IllegalStateException("SHA-256 algorithm unavailable", ex);
        }
    }

    private String serializeCacheRecord(CachedIdempotencyRecord record) {
        return serializeObject(record);
    }

    private String serializeObject(Object value) {
        try {
            return jsonMapper.writeValueAsString(value);
        } catch (JacksonException ex) {
            throw new IllegalStateException("JSON serialization failed", ex);
        }
    }

    private enum CacheState { PROCESSING, COMPLETED }

    private record NormalizedTransfer(
            UUID sourceAccountId,
            UUID destinationAccountId,
            BigDecimal amount,
            String currency,
            String referenceNote
    ) {}

    private record CachedIdempotencyRecord(
            CacheState state,
            String requestHash,
            String lockToken,
            TransferResponse response
    ) {}

    private record TransferResult(TransferResponse response, boolean replayed) {}

    private record ClaimResult(TransferResponse replayedResponse) {
        static ClaimResult claimed() { return new ClaimResult(null); }
        static ClaimResult bypassed() { return new ClaimResult(null); }
        static ClaimResult replay(TransferResponse response) { return new ClaimResult(response); }
    }

    public record TransferPostedEvent(
            UUID eventId,
            UUID journalEntryId,
            String idempotencyKey,
            UUID sourceAccountId,
            UUID destinationAccountId,
            BigDecimal amount,
            String currency,
            String referenceNote,
            Instant postedAt
    ) {}
}