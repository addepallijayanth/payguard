package com.payguard.events;

import java.util.UUID;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;

/** Command: place a hold on the payer account for the payment amount. */
@JsonIgnoreProperties(ignoreUnknown = true)
public record ReserveFunds(UUID paymentId, UUID accountId, long amountMinor, String currency) {
}
