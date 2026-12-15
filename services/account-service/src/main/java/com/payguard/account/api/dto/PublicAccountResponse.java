package com.payguard.account.api.dto;

import java.util.UUID;

import com.payguard.account.domain.Account;
import com.payguard.account.domain.AccountType;

/**
 * Beneficiary lookup: enough to confirm a payee, nothing that leaks personal data or balances. The account number
 * is included because the payer already has it (it is what they typed or picked).
 */
public record PublicAccountResponse(
        UUID id,
        String accountNumber,
        String displayName,
        String type,
        String currency,
        String status,
        String merchantCategory) {

    public static PublicAccountResponse from(Account account) {
        return new PublicAccountResponse(
                account.getId(),
                account.getAccountNumber(),
                displayName(account),
                account.getType().name(),
                account.getCurrency(),
                account.getStatus().name(),
                account.getMerchantCategory());
    }

    /** Merchants show their trading name; people are masked to "First L."; system accounts show "PayGuard". */
    static String displayName(Account account) {
        if (account.getType() == AccountType.MERCHANT) {
            return account.getOwnerName();
        }
        if (account.getType() == AccountType.SYSTEM) {
            return "PayGuard";
        }
        String[] parts = account.getOwnerName().trim().split("\\s+");
        if (parts.length == 1) {
            return parts[0];
        }
        return parts[0] + " " + parts[parts.length - 1].charAt(0) + ".";
    }
}
