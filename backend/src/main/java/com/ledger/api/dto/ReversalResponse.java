package com.ledger.api.dto;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.UUID;

public record ReversalResponse(
        UUID reversalEntryId,
        UUID originalEntryId,
        String idempotencyKey,
        BigDecimal amount,
        String currency,
        String status,
        Instant createdAt,
        boolean replayed
) {
    public ReversalResponse withReplayed(boolean value) {
        return new ReversalResponse(
                reversalEntryId, originalEntryId, idempotencyKey,
                amount, currency, status, createdAt, value
        );
    }
}
