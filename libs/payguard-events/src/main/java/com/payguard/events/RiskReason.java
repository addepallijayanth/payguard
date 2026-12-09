package com.payguard.events;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;

/**
 * One explanation for a risk decision.
 *
 * @param code         feature name (for example velocity_1m) or rule id (for example VELOCITY_BURST)
 * @param description  plain-English explanation shown to analysts
 * @param contribution SHAP contribution for model reasons, 1.0 for rule reasons
 */
@JsonIgnoreProperties(ignoreUnknown = true)
public record RiskReason(String code, String description, double contribution) {
}
