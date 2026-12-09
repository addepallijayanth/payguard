package com.payguard.cases.domain;

import java.time.Duration;

import com.payguard.events.OpenCase;

/** Priority drives queue order and the review SLA. */
public enum CasePriority {
    LOW(Duration.ofHours(24)),
    MEDIUM(Duration.ofHours(4)),
    HIGH(Duration.ofHours(1)),
    CRITICAL(Duration.ofMinutes(15));

    private final Duration sla;

    CasePriority(Duration sla) {
        this.sla = sla;
    }

    public Duration sla() {
        return sla;
    }

    public static CasePriority of(Double riskScore, OpenCase.OpenReason openReason) {
        if (openReason == OpenCase.OpenReason.FRAUD_SERVICE_UNAVAILABLE || riskScore == null) {
            return MEDIUM;
        }
        if (riskScore >= 0.9) {
            return CRITICAL;
        }
        if (riskScore >= 0.75) {
            return HIGH;
        }
        if (riskScore >= 0.5) {
            return MEDIUM;
        }
        return LOW;
    }
}
