package com.payguard.events;

import java.util.UUID;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;

/** Command: settle the hold with a balanced double-entry journal (debit payer, credit payee). */
@JsonIgnoreProperties(ignoreUnknown = true)
public record SettleFunds(UUID paymentId, UUID fromAccountId, UUID toAccountId, long amountMinor, String currency,
                          String description) {
}
