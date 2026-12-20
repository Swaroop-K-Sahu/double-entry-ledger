package com.ledger.api.dto;

import java.time.Instant;
import java.util.UUID;

public record OutboxEventResponse(
        UUID id,
        UUID aggregateId,
        String eventType,
        String topic,
        String status,
        int retryCount,
        Instant createdAt,
        Instant publishedAt
) {}