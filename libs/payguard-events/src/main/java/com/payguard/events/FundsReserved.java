package com.payguard.events;

import java.util.UUID;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;

/** Event: the hold was placed. */
@JsonIgnoreProperties(ignoreUnknown = true)
public record FundsReserved(UUID paymentId, UUID accountId, UUID holdId, long amountMinor, String currency,
                            long availableAfterMinor) {
}
