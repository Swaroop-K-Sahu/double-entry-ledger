package com.ledger.api.dto;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.UUID;

public record LedgerLineResponse(
        UUID id,
        UUID journalEntryId,
        UUID accountId,
        String direction,
        BigDecimal amount,
        Instant createdAt
) {}
