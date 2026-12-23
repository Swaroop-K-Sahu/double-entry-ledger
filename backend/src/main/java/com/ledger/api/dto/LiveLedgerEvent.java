package com.ledger.api.dto;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.UUID;

public record LiveLedgerEvent(
        UUID eventId,
        String eventType,
        UUID journalEntryId,
        BigDecimal amount,
        String currency,
        String note,
        Instant occurredAt,
        int partition,
        long offset
) {}