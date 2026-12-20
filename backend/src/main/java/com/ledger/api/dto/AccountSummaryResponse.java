
package com.ledger.api.dto;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.UUID;

public record AccountSummaryResponse(
        UUID id,
        String accountCode,
        String ownerName,
        String accountType,
        String currency,
        BigDecimal balanceSnapshot,
        BigDecimal derivedBalance,
        BigDecimal drift,
        boolean allowNegative
) {}
