package com.payguard.account.api.dto;

import java.time.Instant;
import java.util.UUID;

import com.payguard.account.domain.Account;
import com.payguard.platform.money.Money;

public record AccountResponse(
        UUID id,
        String accountNumber,
        String ownerId,
        String ownerName,
        String email,
        String type,
        String currency,
        long availableMinor,
        long heldMinor,
        long ledgerBalanceMinor,
        String available,
        String held,
        String ledgerBalance,
        String status,
        String merchantCategory,
        Instant createdAt) {

    public static AccountResponse from(Account account) {
        String currency = account.getCurrency();
        return new AccountResponse(
                account.getId(),
                account.getAccountNumber(),
                account.getOwnerId(),
                account.getOwnerName(),
                account.getEmail(),
                account.getType().name(),
                currency,
                account.getAvailableMinor(),
                account.getHeldMinor(),
                account.ledgerBalanceMinor(),
                Money.format(account.getAvailableMinor(), currency),
                Money.format(account.getHeldMinor(), currency),
                Money.format(account.ledgerBalanceMinor(), currency),
                account.getStatus().name(),
                account.getMerchantCategory(),
                account.getCreatedAt());
    }
}
