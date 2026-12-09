package com.payguard.events;

import java.util.List;
import java.util.UUID;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;

/**
 * Command: open a manual-review case. riskScore and modelVersion are null when the case was opened because the
 * fraud service did not answer in time (fail-safe path).
 */
@JsonIgnoreProperties(ignoreUnknown = true)
public record OpenCase(
        UUID paymentId,
        String customerId,
        UUID fromAccountId,
        UUID toAccountId,
        long amountMinor,
        String currency,
        Double riskScore,
        List<RiskReason> reasons,
        List<String> rulesTriggered,
        String modelVersion,
        OpenReason openReason) {

    public enum OpenReason {
        RISK_REVIEW,
        FRAUD_SERVICE_UNAVAILABLE
    }
}
