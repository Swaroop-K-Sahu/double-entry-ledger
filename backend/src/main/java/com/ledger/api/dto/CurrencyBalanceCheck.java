package com.ledger.api.dto;

import java.math.BigDecimal;
import java.util.UUID;

public record CurrencyBalanceCheck(
        String currency,
        BigDecimal totalDebits,
        BigDecimal totalCredits,
        BigDecimal netDelta,
        boolean balanced
) {}
