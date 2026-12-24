package com.ledger.api.dto;

import java.time.Instant;
import java.util.List;
import java.util.UUID;

public record JournalEntryDetailResponse(
        UUID id,
        String idempotencyKey,
        String currency,
        String referenceNote,
        String status,
        UUID reversalOfId,
        String outboxStatus,
        Instant createdAt,
        List<JournalLineDetailResponse> lines
) {}