package com.payguard.events;

import java.util.UUID;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;

/** Event: settlement failed (for example the payee account was closed) and the hold has been released. */
@JsonIgnoreProperties(ignoreUnknown = true)
public record FundsSettlementFailed(UUID paymentId, String reason) {
}
