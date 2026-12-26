package com.ledger.service;

import com.ledger.api.dto.AccountSummaryResponse;
import com.ledger.api.dto.LedgerLineResponse;
import com.ledger.api.dto.OutboxEventResponse;
import com.ledger.api.dto.PagedLedgerResponse;
import com.ledger.domain.LedgerLine;
import com.ledger.exception.AccountNotFoundException;
import com.ledger.repository.AccountRepository;
import com.ledger.repository.LedgerLineRepository;
import com.ledger.repository.OutboxEventRepository;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import com.ledger.api.dto.JournalEntryDetailResponse;
import com.ledger.api.dto.JournalLineDetailResponse;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.Map;

import java.math.BigDecimal;
import java.util.List;
import java.util.UUID;

@Service
public class AccountQueryService {

    private static final String ACCOUNT_SUMMARY_SQL = """
            SELECT a.id,
                   a.account_code,
                   a.owner_name,
                   a.account_type,
                   a.currency,
                   a.balance_snapshot,
                   a.allow_negative,
                   COALESCE(SUM(
                       CASE
                           WHEN a.account_type IN ('ASSET', 'EXPENSE') THEN
                               CASE WHEN l.direction = 'DEBIT' THEN l.amount ELSE -l.amount END
                           ELSE
                               CASE WHEN l.direction = 'CREDIT' THEN l.amount ELSE -l.amount END
                       END
                   ), 0.0000) AS derived_balance
            FROM accounts a
            LEFT JOIN ledger_lines l ON l.account_id = a.id
            GROUP BY a.id
            ORDER BY a.account_code
            """;

    private final JdbcClient jdbcClient;
    private final AccountRepository accountRepository;
    private final LedgerLineRepository ledgerLineRepository;
    private final OutboxEventRepository outboxEventRepository;

    public AccountQueryService(JdbcClient jdbcClient,
                               AccountRepository accountRepository,
                               LedgerLineRepository ledgerLineRepository,
                               OutboxEventRepository outboxEventRepository) {
        this.jdbcClient = jdbcClient;
        this.accountRepository = accountRepository;
        this.ledgerLineRepository = ledgerLineRepository;
        this.outboxEventRepository = outboxEventRepository;
    }

    public List<AccountSummaryResponse> listAccountsWithDerivedBalances() {
        return jdbcClient.sql(ACCOUNT_SUMMARY_SQL)
                .query((rs, rowNum) -> {
                    BigDecimal snapshot = rs.getBigDecimal("balance_snapshot");
                    BigDecimal derived = rs.getBigDecimal("derived_balance");
                    return new AccountSummaryResponse(
                            rs.getObject("id", UUID.class),
                            rs.getString("account_code"),
                            rs.getString("owner_name"),
                            rs.getString("account_type"),
                            rs.getString("currency").trim(),
                            snapshot,
                            derived,
                            snapshot.subtract(derived), // Should always be 0.0000
                            rs.getBoolean("allow_negative")
                    );
                })
                .list();
    }

    public PagedLedgerResponse getAccountLedger(UUID accountId, int page, int size) {
        if (!accountRepository.existsById(accountId)) {
            throw new AccountNotFoundException(accountId);
        }
        int safePage = Math.max(0, page);
        int safeSize = Math.min(Math.max(1, size), 100);
        Page<LedgerLine> result = ledgerLineRepository
                .findByAccountIdOrderByCreatedAtDesc(accountId, PageRequest.of(safePage, safeSize));

        List<LedgerLineResponse> items = result.getContent().stream()
                .map(l -> new LedgerLineResponse(
                        l.getId(), l.getJournalEntryId(), l.getAccountId(),
                        l.getDirection().name(), l.getAmount(), l.getCreatedAt()))
                .toList();

        return new PagedLedgerResponse(
                items, result.getNumber(), result.getSize(),
                result.getTotalElements(), result.getTotalPages());
    }

    public List<OutboxEventResponse> getRecentOutboxEvents() {
        return outboxEventRepository.findTop50ByOrderByCreatedAtDesc().stream()
                .map(e -> new OutboxEventResponse(
                        e.getId(), e.getAggregateId(), e.getEventType(), e.getTopic(),
                        e.getStatus().name(), e.getRetryCount(), e.getCreatedAt(), e.getPublishedAt()))
                .toList();
    }

    private static final String RECENT_JOURNAL_SQL = """
        SELECT j.id AS entry_id,
               j.idempotency_key,
               TRIM(j.currency) AS currency,
               j.reference_note,
               j.status,
               j.reversal_of_id,
               j.created_at AS entry_created_at,
               l.id AS line_id,
               l.account_id,
               a.account_code,
               l.direction,
               l.amount,
               o.status AS outbox_status
        FROM (
            SELECT * FROM journal_entries
            ORDER BY created_at DESC
            LIMIT :limit
        ) j
        JOIN ledger_lines l ON l.journal_entry_id = j.id
        JOIN accounts a ON a.id = l.account_id
        LEFT JOIN LATERAL (
            SELECT status
            FROM outbox_events oe
            WHERE oe.aggregate_id = j.id
            ORDER BY oe.created_at DESC
            LIMIT 1
        ) o ON TRUE
        ORDER BY j.created_at DESC, j.id, l.direction DESC, a.account_code ASC
        """;

    public List<JournalEntryDetailResponse> getRecentJournalEntries(int limit) {
        int safeLimit = Math.min(Math.max(1, limit), 100);
        Map<UUID, JournalEntryBuilder> grouped = new LinkedHashMap<>();

        jdbcClient.sql(RECENT_JOURNAL_SQL)
                .param("limit", safeLimit)
                .query(rs -> {
                    UUID entryId = rs.getObject("entry_id", UUID.class);
                    JournalEntryBuilder builder = grouped.computeIfAbsent(entryId, id -> {
                        try {
                            return new JournalEntryBuilder(
                                    id,
                                    rs.getString("idempotency_key"),
                                    rs.getString("currency"),
                                    rs.getString("reference_note"),
                                    rs.getString("status"),
                                    rs.getObject("reversal_of_id", UUID.class),
                                    rs.getString("outbox_status"),
                                    rs.getTimestamp("entry_created_at").toInstant()
                            );
                        } catch (java.sql.SQLException ex) {
                            throw new IllegalStateException("Failed to read journal entry row", ex);
                        }
                    });
                    builder.lines.add(new JournalLineDetailResponse(
                            rs.getObject("line_id", UUID.class),
                            rs.getObject("account_id", UUID.class),
                            rs.getString("account_code"),
                            rs.getString("direction"),
                            rs.getBigDecimal("amount")
                    ));
                });

        return grouped.values().stream()
                .map(JournalEntryBuilder::build)
                .toList();
    }

    private static final class JournalEntryBuilder {
        final UUID id;
        final String idempotencyKey;
        final String currency;
        final String referenceNote;
        final String status;
        final UUID reversalOfId;
        final String outboxStatus;
        final Instant createdAt;
        final List<JournalLineDetailResponse> lines = new ArrayList<>();

        JournalEntryBuilder(UUID id, String idempotencyKey, String currency, String referenceNote,
                            String status, UUID reversalOfId, String outboxStatus, Instant createdAt) {
            this.id = id;
            this.idempotencyKey = idempotencyKey;
            this.currency = currency;
            this.referenceNote = referenceNote;
            this.status = status;
            this.reversalOfId = reversalOfId;
            this.outboxStatus = outboxStatus;
            this.createdAt = createdAt;
        }

        JournalEntryDetailResponse build() {
            return new JournalEntryDetailResponse(
                    id, idempotencyKey, currency, referenceNote, status,
                    reversalOfId, outboxStatus, createdAt, List.copyOf(lines));
        }
    }
}