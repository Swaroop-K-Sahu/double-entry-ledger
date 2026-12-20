package com.ledger.api.dto;

import jakarta.validation.constraints.Size;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.UUID;

public record TransferResponse(
        UUID journalEntryId,
        String idempotencyKey,
        UUID sourceAccountId,
        UUID destinationAccountId,
        BigDecimal amount,
        String currency,
        BigDecimal sourceBalanceAfter,
        BigDecimal destinationBalanceAfter,
        String status,
        Instant createdAt,
        boolean replayed
) {
    public TransferResponse withReplayed(boolean value) {
        return new TransferResponse(
                journalEntryId, idempotencyKey, sourceAccountId, destinationAccountId,
                amount, currency, sourceBalanceAfter, destinationBalanceAfter,
                status, createdAt, value
        );
    }
}
