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
}