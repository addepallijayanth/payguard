package com.payguard.account.domain;

import java.time.Instant;
import java.util.UUID;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;

/**
 * Card vault entry. The primary account number (PAN) is never stored: only an opaque token, the brand, the last
 * four digits and an HMAC fingerprint (to detect the same card being added twice), mirroring PCI-DSS practice.
 */
@Entity
@Table(name = "card_token")
public class CardToken {

    @Id
    @Column(length = 40)
    private String token;

    @Column(name = "account_id", nullable = false)
    private UUID accountId;

    @Column(name = "owner_id", nullable = false, length = 64)
    private String ownerId;

    @Column(nullable = false, length = 16)
    private String brand;

    @Column(nullable = false, length = 4)
    private String last4;

    @Column(name = "expiry_month", nullable = false)
    private Integer expiryMonth;

    @Column(name = "expiry_year", nullable = false)
    private Integer expiryYear;

    @Column(nullable = false, length = 64)
    private String fingerprint;

    @Column(name = "created_at", nullable = false, updatable = false)
    private Instant createdAt;

    protected CardToken() {
        // for JPA
    }

    public CardToken(String token, UUID accountId, String ownerId, String brand, String last4, int expiryMonth,
                     int expiryYear, String fingerprint) {
        this.token = token;
        this.accountId = accountId;
        this.ownerId = ownerId;
        this.brand = brand;
        this.last4 = last4;
        this.expiryMonth = expiryMonth;
        this.expiryYear = expiryYear;
        this.fingerprint = fingerprint;
        this.createdAt = Instant.now();
    }

    public String getToken() {
        return token;
    }

    public UUID getAccountId() {
        return accountId;
    }

    public String getOwnerId() {
        return ownerId;
    }

    public String getBrand() {
        return brand;
    }

    public String getLast4() {
        return last4;
    }

    public int getExpiryMonth() {
        return expiryMonth;
    }

    public int getExpiryYear() {
        return expiryYear;
    }

    public String getFingerprint() {
        return fingerprint;
    }

    public Instant getCreatedAt() {
        return createdAt;
    }
}
