package com.payguard.account.domain;

import java.time.Instant;
import java.util.UUID;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import jakarta.persistence.Version;

/**
 * Account aggregate. Balances are changed only by {@code LedgerService} through atomic conditional SQL updates
 * (never read-modify-write), so concurrent payments can never overdraw. {@code @Version} protects administrative
 * changes (freeze/unfreeze) with optimistic locking; ledger updates bump the version too.
 */
@Entity
@Table(name = "account")
public class Account {

    @Id
    private UUID id;

    /** Human-facing number such as {@code PG-000-01-IN}; the UUID stays the internal key. */
    @Column(name = "account_number", nullable = false, updatable = false, length = 24)
    private String accountNumber;

    @Column(name = "owner_id", nullable = false, length = 64)
    private String ownerId;

    @Column(name = "owner_name", nullable = false, length = 128)
    private String ownerName;

    @Column(length = 254)
    private String email;

    @Enumerated(EnumType.STRING)
    @Column(name = "account_type", nullable = false, length = 16)
    private AccountType type;

    @Column(nullable = false, length = 3)
    private String currency;

    @Column(name = "available_minor", nullable = false)
    private long availableMinor;

    @Column(name = "held_minor", nullable = false)
    private long heldMinor;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 16)
    private AccountStatus status;

    @Column(name = "merchant_category", length = 4)
    private String merchantCategory;

    @Column(name = "allow_negative", nullable = false)
    private boolean allowNegative;

    @Version
    private long version;

    @Column(name = "created_at", nullable = false, updatable = false)
    private Instant createdAt;

    @Column(name = "updated_at", nullable = false)
    private Instant updatedAt;

    protected Account() {
        // for JPA
    }

    public void freeze() {
        if (status == AccountStatus.CLOSED) {
            throw new IllegalStateException("A closed account cannot be frozen");
        }
        status = AccountStatus.FROZEN;
        updatedAt = Instant.now();
    }

    public void unfreeze() {
        if (status != AccountStatus.FROZEN) {
            throw new IllegalStateException("Only a frozen account can be unfrozen");
        }
        status = AccountStatus.ACTIVE;
        updatedAt = Instant.now();
    }

    public boolean isOwnedBy(String username) {
        return ownerId.equals(username);
    }

    /** Ledger balance = available + held (a hold moves money between the two without touching the ledger). */
    public long ledgerBalanceMinor() {
        return availableMinor + heldMinor;
    }

    public UUID getId() {
        return id;
    }

    public String getAccountNumber() {
        return accountNumber;
    }

    public String getOwnerId() {
        return ownerId;
    }

    public String getOwnerName() {
        return ownerName;
    }

    public String getEmail() {
        return email;
    }

    public AccountType getType() {
        return type;
    }

    public String getCurrency() {
        return currency;
    }

    public long getAvailableMinor() {
        return availableMinor;
    }

    public long getHeldMinor() {
        return heldMinor;
    }

    public AccountStatus getStatus() {
        return status;
    }

    public String getMerchantCategory() {
        return merchantCategory;
    }

    public boolean isAllowNegative() {
        return allowNegative;
    }

    public long getVersion() {
        return version;
    }

    public Instant getCreatedAt() {
        return createdAt;
    }

    public Instant getUpdatedAt() {
        return updatedAt;
    }
}
