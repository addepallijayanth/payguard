package com.payguard.account.api.dto;

import java.util.UUID;

import com.payguard.account.domain.Account;

/**
 * Merchant directory entry. Same shape as {@link PublicAccountResponse} (what the SPA's payee picker expects), plus
 * {@code name} and {@code ownerId} for API clients such as the traffic simulator.
 */
public record MerchantResponse(
        UUID id,
        String accountNumber,
        String displayName,
        String name,
        String ownerId,
        String type,
        String currency,
        String status,
        String merchantCategory) {

    public static MerchantResponse from(Account account) {
        return new MerchantResponse(account.getId(), account.getAccountNumber(), account.getOwnerName(),
                account.getOwnerName(), account.getOwnerId(), account.getType().name(), account.getCurrency(),
                account.getStatus().name(), account.getMerchantCategory());
    }
}
