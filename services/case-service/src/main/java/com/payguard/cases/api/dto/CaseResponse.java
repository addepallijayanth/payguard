package com.payguard.cases.api.dto;

import java.time.Instant;
import java.util.List;
import java.util.UUID;

import com.payguard.events.RiskReason;

public record CaseResponse(
        UUID id,
        UUID paymentId,
        String customerId,
        UUID fromAccountId,
        UUID toAccountId,
        long amountMinor,
        String amount,
        String currency,
        Double riskScore,
        List<RiskReason> reasons,
        List<String> rulesTriggered,
        String modelVersion,
        String openReason,
        String priority,
        String status,
        String assignedTo,
        String resolution,
        String decisionNote,
        String decidedBy,
        Instant decidedAt,
        Boolean confirmedFraud,
        Instant slaDueAt,
        boolean slaBreached,
        Instant createdAt,
        Instant updatedAt,
        long version) {
}
