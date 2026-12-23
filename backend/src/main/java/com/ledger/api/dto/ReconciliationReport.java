package com.ledger.api.dto;

import java.time.Instant;
import java.util.List;
import java.util.UUID;

public record ReconciliationReport(
        Instant checkedAt,
        String status,
        boolean globalZeroSumBalanced,
        List<CurrencyBalanceCheck> currencyChecks,
        List<UUID> unbalancedJournalEntryIds,
        List<AccountDriftDetail> driftedAccounts,
        int totalAccountsChecked,
        long pendingOutboxCount,
        long failedOutboxCount
) {}