package com.ledger.api.dto;

import jakarta.validation.constraints.Size;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.UUID;

public record ReversalRequest(@Size(max = 255) String reason) {}

