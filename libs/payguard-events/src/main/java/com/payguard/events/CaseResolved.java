package com.payguard.events;

import java.util.UUID;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;

/** Event: an analyst decided a case. */
@JsonIgnoreProperties(ignoreUnknown = true)
public record CaseResolved(UUID caseId, UUID paymentId, Resolution resolution, String decidedBy, String note,
                           boolean confirmedFraud) {

    public enum Resolution {
        APPROVED,
        DECLINED
    }
}
