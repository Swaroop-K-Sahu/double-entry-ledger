package com.ledger.service;

import com.ledger.api.dto.AccountDriftDetail;
import com.ledger.api.dto.CurrencyBalanceCheck;
import com.ledger.api.dto.ReconciliationReport;
import com.ledger.domain.OutboxStatus;
import com.ledger.repository.OutboxEventRepository;
import io.micrometer.core.instrument.Counter;
import io.micrometer.core.instrument.Gauge;
import io.micrometer.core.instrument.MeterRegistry;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;

@Service
public class ReconciliationService {

    private static final Logger log = LoggerFactory.getLogger(ReconciliationService.class);

    private static final String CURRENCY_TOTALS_SQL = """
            SELECT TRIM(j.currency) AS currency,
                   COALESCE(SUM(CASE WHEN l.direction = 'DEBIT'  THEN l.amount ELSE 0 END), 0.0000) AS total_debits,
                   COALESCE(SUM(CASE WHEN l.direction = 'CREDIT' THEN l.amount ELSE 0 END), 0.0000) AS total_credits
            FROM journal_entries j
            JOIN ledger_lines l ON l.journal_entry_id = j.id
            GROUP BY TRIM(j.currency)
            ORDER BY TRIM(j.currency)
            """;

    private static final String UNBALANCED_ENTRIES_SQL = """
            SELECT journal_entry_id
            FROM ledger_lines
            GROUP BY journal_entry_id
            HAVING SUM(CASE WHEN direction = 'DEBIT' THEN amount ELSE -amount END) <> 0
            """;

    private static final String ACCOUNT_DRIFT_SQL = """
            WITH derived AS (
                SELECT a.id,
                       a.account_code,
                       a.account_type,
                       TRIM(a.currency) AS currency,
                       a.balance_snapshot,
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
            )
            SELECT id, account_code, account_type, currency,
                   balance_snapshot, derived_balance,
                   (balance_snapshot - derived_balance) AS drift
            FROM derived
            ORDER BY account_code
            """;

    private final JdbcClient jdbcClient;
    private final OutboxEventRepository outboxRepository;
    private final Counter runCounter;
    private final AtomicInteger driftedAccountGauge = new AtomicInteger(0);
    private final AtomicReference<ReconciliationReport> lastReport = new AtomicReference<>();

    public ReconciliationService(
            JdbcClient jdbcClient,
            OutboxEventRepository outboxRepository,
            MeterRegistry meterRegistry
    ) {
        this.jdbcClient = jdbcClient;
        this.outboxRepository = outboxRepository;
        this.runCounter = Counter.builder("ledger.reconciliation.runs")
                .description("Total reconciliation audit runs executed")
                .register(meterRegistry);
        Gauge.builder("ledger.reconciliation.drift.accounts", driftedAccountGauge::get)
                .description("Number of accounts with snapshot vs derived balance drift")
                .register(meterRegistry);
    }

    @Scheduled(initialDelay = 30000, fixedDelayString = "${ledger.reconciliation.interval-ms:300000}")
    public void runScheduledAudit() {
        runReconciliation();
    }

    public ReconciliationReport getLatestOrRun() {
        ReconciliationReport cached = lastReport.get();
        return cached != null ? cached : runReconciliation();
    }

    public ReconciliationReport runReconciliation() {
        List<CurrencyBalanceCheck> currencyChecks = jdbcClient.sql(CURRENCY_TOTALS_SQL)
                .query((rs, rowNum) -> {
                    BigDecimal debits = rs.getBigDecimal("total_debits");
                    BigDecimal credits = rs.getBigDecimal("total_credits");
                    BigDecimal delta = debits.subtract(credits);
                    return new CurrencyBalanceCheck(
                            rs.getString("currency"),
                            debits,
                            credits,
                            delta,
                            delta.compareTo(BigDecimal.ZERO) == 0
                    );
                })
                .list();

        List<UUID> unbalancedEntries = jdbcClient.sql(UNBALANCED_ENTRIES_SQL)
                .query((rs, rowNum) -> rs.getObject("journal_entry_id", UUID.class))
                .list();

        List<AccountDriftDetail> allAccounts = jdbcClient.sql(ACCOUNT_DRIFT_SQL)
                .query((rs, rowNum) -> new AccountDriftDetail(
                        rs.getObject("id", UUID.class),
                        rs.getString("account_code"),
                        rs.getString("account_type"),
                        rs.getString("currency"),
                        rs.getBigDecimal("balance_snapshot"),
                        rs.getBigDecimal("derived_balance"),
                        rs.getBigDecimal("drift")
                ))
                .list();

        List<AccountDriftDetail> driftedAccounts = allAccounts.stream()
                .filter(a -> a.drift().compareTo(BigDecimal.ZERO) != 0)
                .toList();

        boolean globalBalanced = currencyChecks.stream().allMatch(CurrencyBalanceCheck::balanced);
        boolean healthy = globalBalanced && unbalancedEntries.isEmpty() && driftedAccounts.isEmpty();

        long pendingOutbox = outboxRepository.countByStatus(OutboxStatus.PENDING);
        long failedOutbox = outboxRepository.countByStatus(OutboxStatus.FAILED);

        ReconciliationReport report = new ReconciliationReport(
                Instant.now(),
                healthy ? "MATCHED" : "DRIFT_DETECTED",
                globalBalanced,
                currencyChecks,
                unbalancedEntries,
                driftedAccounts,
                allAccounts.size(),
                pendingOutbox,
                failedOutbox
        );

        lastReport.set(report);
        runCounter.increment();
        driftedAccountGauge.set(driftedAccounts.size());

        if (healthy) {
            log.info("Reconciliation MATCHED across {} account(s); pendingOutbox={}, failedOutbox={}",
                    allAccounts.size(), pendingOutbox, failedOutbox);
        } else {
            log.error("Reconciliation DRIFT_DETECTED: globalBalanced={}, unbalancedEntries={}, driftedAccounts={}",
                    globalBalanced, unbalancedEntries.size(), driftedAccounts.size());
        }

        return report;
    }
}