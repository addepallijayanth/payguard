package com.payguard.events;

import java.util.List;
import java.util.Map;
import java.util.UUID;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;

/** Event produced by the Python fraud-service after scoring a payment. */
@JsonIgnoreProperties(ignoreUnknown = true)
public record RiskScored(
        UUID paymentId,
        double score,
        Decision decision,
        List<RiskReason> reasons,
        List<String> rulesTriggered,
        String modelVersion,
        double latencyMs,
        Map<String, Double> features) {

    public enum Decision {
        APPROVE,
        REVIEW,
        DECLINE
    }
}
