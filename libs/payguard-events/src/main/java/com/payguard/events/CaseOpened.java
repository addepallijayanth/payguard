package com.payguard.events;

import java.time.Instant;
import java.util.UUID;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;

/** Event: a review case now exists for the payment. */
@JsonIgnoreProperties(ignoreUnknown = true)
public record CaseOpened(UUID caseId, UUID paymentId, String priority, Instant slaDueAt) {
}
