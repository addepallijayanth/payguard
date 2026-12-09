package com.payguard.events;

import java.util.UUID;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;

/** Event: the hold was released, or there was nothing left to release. holdId may be null. */
@JsonIgnoreProperties(ignoreUnknown = true)
public record FundsReleased(UUID paymentId, UUID accountId, UUID holdId, long amountMinor, String currency) {
}
