package com.payguard.account.api.dto;

import java.time.Instant;
import java.util.UUID;

public record LedgerEntryResponse(
        long id,
        UUID journalId,
        UUID paymentId,
        String journalType,
        String direction,
        long amountMinor,
        String amount,
        String currency,
        String description,
        Instant createdAt) {
}
