package com.payguard.events;

import java.util.UUID;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;

/** Command (saga compensation): release the hold that was placed for a payment. */
@JsonIgnoreProperties(ignoreUnknown = true)
public record ReleaseFunds(UUID paymentId, UUID accountId, String reason) {
}
