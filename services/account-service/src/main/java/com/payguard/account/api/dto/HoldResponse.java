package com.payguard.account.api.dto;

import java.time.Instant;
import java.util.UUID;

public record HoldResponse(
        UUID id,
        UUID paymentId,
        long amountMinor,
        String amount,
        String currency,
        String status,
        Instant createdAt,
        Instant updatedAt) {
}
