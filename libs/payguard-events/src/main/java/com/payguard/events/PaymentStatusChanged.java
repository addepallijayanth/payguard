package com.payguard.events;

import java.time.Instant;
import java.util.UUID;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;

/**
 * Event: a payment moved to a new status. Consumed by notification-service (live UI) and by fraud-service
 * (customer profiles are built from COMPLETED payments).
 */
@JsonIgnoreProperties(ignoreUnknown = true)
public record PaymentStatusChanged(
        UUID paymentId,
        String customerId,
        UUID fromAccountId,
        UUID toAccountId,
        long amountMinor,
        String currency,
        String previousStatus,
        String status,
        String reason,
        Double riskScore,
        String decision,
        String channel,
        String merchantCategory,
        String country,
        String deviceId,
        UUID caseId,
        Instant createdAt,
        Instant updatedAt) {
}
