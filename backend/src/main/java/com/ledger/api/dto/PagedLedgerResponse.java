
package com.ledger.api.dto;

import java.time.Instant;
import java.util.List;
import java.util.UUID;

public record PagedLedgerResponse(
        List<LedgerLineResponse> items,
        int page,
        int size,
        long totalElements,
        int totalPages
) {}

