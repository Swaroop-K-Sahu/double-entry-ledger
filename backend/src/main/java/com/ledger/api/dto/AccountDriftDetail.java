package com.ledger.api.dto;

import java.math.BigDecimal;
import java.util.UUID;

public record AccountDriftDetail(
        UUID accountId,
        String accountCode,
        String accountType,
        String currency,
        BigDecimal balanceSnapshot,
        BigDecimal derivedBalance,
        BigDecimal drift
) {}
