package com.payguard.events;

import java.time.Instant;
import java.util.UUID;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;

/** Command: score a payment for fraud risk. merchantCategory, deviceId, ipAddress and country may be null. */
@JsonIgnoreProperties(ignoreUnknown = true)
public record ScoreRisk(
        UUID paymentId,
        String customerId,
        UUID fromAccountId,
        UUID toAccountId,
        long amountMinor,
        String currency,
        String channel,
        String merchantCategory,
        String deviceId,
        String ipAddress,
        String country,
        Instant initiatedAt) {
}
