package com.payguard.events;

import java.util.UUID;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;

/** Event: money moved; journalId identifies the balanced ledger journal. */
@JsonIgnoreProperties(ignoreUnknown = true)
public record FundsSettled(UUID paymentId, UUID journalId, UUID fromAccountId, UUID toAccountId, long amountMinor,
                           String currency) {
}
