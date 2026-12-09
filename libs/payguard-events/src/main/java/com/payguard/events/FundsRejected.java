package com.payguard.events;

import java.util.UUID;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;

/** Event: the hold could not be placed. */
@JsonIgnoreProperties(ignoreUnknown = true)
public record FundsRejected(UUID paymentId, UUID accountId, Reason reason) {

    public enum Reason {
        INSUFFICIENT_FUNDS,
        ACCOUNT_NOT_FOUND,
        ACCOUNT_NOT_ACTIVE,
        CURRENCY_MISMATCH
    }
}
