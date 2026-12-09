package com.payguard.account.api.dto;

import java.time.Instant;
import java.util.UUID;

import com.payguard.account.domain.CardToken;

public record CardResponse(
        String token,
        UUID accountId,
        String brand,
        String last4,
        String masked,
        int expiryMonth,
        int expiryYear,
        Instant createdAt) {

    public static CardResponse from(CardToken card) {
        return new CardResponse(card.getToken(), card.getAccountId(), card.getBrand(), card.getLast4(),
                "**** " + card.getLast4(), card.getExpiryMonth(), card.getExpiryYear(), card.getCreatedAt());
    }
}
