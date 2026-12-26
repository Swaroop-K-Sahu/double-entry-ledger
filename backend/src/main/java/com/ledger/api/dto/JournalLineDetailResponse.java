package com.ledger.api.dto;

import java.math.BigDecimal;
import java.util.UUID;

public record JournalLineDetailResponse(
        UUID lineId,
        UUID accountId,
        String accountCode,
        String direction,
        BigDecimal amount
) {}
