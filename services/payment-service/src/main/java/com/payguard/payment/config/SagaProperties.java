package com.payguard.payment.config;

import java.time.Duration;

import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;

/**
 * Saga step deadlines.
 *
 * @param reserveTimeout no FundsReserved/FundsRejected in time → FAILED (and the hold is released if it appears)
 * @param riskTimeout    no RiskScored in time → IN_REVIEW (fail-safe: never auto-approve without a risk score)
 * @param settleTimeout  no FundsSettled in time → SettleFunds is re-sent (idempotent)
 */
@ConfigurationProperties(prefix = "payguard.saga")
public record SagaProperties(
        @DefaultValue("30s") Duration reserveTimeout,
        @DefaultValue("5s") Duration riskTimeout,
        @DefaultValue("30s") Duration settleTimeout) {
}
