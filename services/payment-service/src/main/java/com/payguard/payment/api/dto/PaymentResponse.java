package com.payguard.payment.api.dto;

import java.time.Instant;
import java.util.List;
import java.util.UUID;

import com.payguard.events.RiskReason;

public record PaymentResponse(
        UUID id,
        String customerId,
        UUID fromAccountId,
        UUID toAccountId,
        long amountMinor,
        String amount,
        String currency,
        String description,
        String channel,
        String merchantCategory,
        String status,
        String failureReason,
        Double riskScore,
        String decision,
        List<RiskReason> decisionReasons,
        List<String> rulesTriggered,
        String modelVersion,
        UUID caseId,
        Instant createdAt,
        Instant updatedAt,
        List<TimelineEntry> timeline) {

    public record TimelineEntry(String status, String reason, Instant at) {
    }
}
