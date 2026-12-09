package com.payguard.payment.domain;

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
 * Payment aggregate and saga state. {@code sagaDeadlineAt} is the deadline of the step currently awaited; the
 * timeout sweeper acts on it. {@code @Version} makes concurrent updates (an event racing a timeout) safe: one wins,
 * the other retries against fresh state.
 */
@Entity
@Table(name = "payment")
public class Payment {

    @Id
    private UUID id;

    @Column(name = "customer_id", nullable = false, length = 64)
    private String customerId;

    @Column(name = "from_account_id", nullable = false)
    private UUID fromAccountId;

    @Column(name = "to_account_id", nullable = false)
    private UUID toAccountId;

    @Column(name = "amount_minor", nullable = false)
    private long amountMinor;

    @Column(nullable = false, length = 3)
    private String currency;

    @Column(length = 140)
    private String description;

    @Column(nullable = false, length = 16)
    private String channel;

    @Column(name = "device_id", length = 64)
    private String deviceId;

    @Column(name = "ip_address", length = 45)
    private String ipAddress;

    @Column(length = 2)
    private String country;

    @Column(name = "merchant_category", length = 4)
    private String merchantCategory;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 20)
    private PaymentStatus status;

    @Column(name = "failure_reason", length = 100)
    private String failureReason;

    @Column(name = "risk_score")
    private Double riskScore;

    @Column(length = 10)
    private String decision;

    @Column(name = "decision_reasons", columnDefinition = "text")
    private String decisionReasonsJson;

    @Column(name = "rules_triggered", columnDefinition = "text")
    private String rulesTriggeredJson;

    @Column(name = "model_version", length = 64)
    private String modelVersion;

    @Column(name = "hold_id")
    private UUID holdId;

    @Column(name = "case_id")
    private UUID caseId;

    @Column(name = "hold_released", nullable = false)
    private boolean holdReleased;

    @Column(name = "saga_deadline_at")
    private Instant sagaDeadlineAt;

    @Column(name = "settle_attempts", nullable = false)
    private int settleAttempts;

    @Version
    private long version;

    @Column(name = "created_at", nullable = false, updatable = false)
    private Instant createdAt;

    @Column(name = "updated_at", nullable = false)
    private Instant updatedAt;

    protected Payment() {
        // for JPA
    }

    @SuppressWarnings("java:S107") // a payment genuinely has this many attributes
    public static Payment initiate(UUID id, String customerId, UUID fromAccountId, UUID toAccountId, long amountMinor,
                                   String currency, String description, String channel, String deviceId,
                                   String ipAddress, String country, String merchantCategory, Instant deadline) {
        Payment payment = new Payment();
        payment.id = id;
        payment.customerId = customerId;
        payment.fromAccountId = fromAccountId;
        payment.toAccountId = toAccountId;
        payment.amountMinor = amountMinor;
        payment.currency = currency;
        payment.description = description;
        payment.channel = channel;
        payment.deviceId = deviceId;
        payment.ipAddress = ipAddress;
        payment.country = country;
        payment.merchantCategory = merchantCategory;
        payment.status = PaymentStatus.PENDING;
        payment.sagaDeadlineAt = deadline;
        payment.createdAt = Instant.now();
        payment.updatedAt = payment.createdAt;
        return payment;
    }

    /**
     * Moves to {@code next} if the state machine allows it.
     *
     * @param reason   failure/decline reason (stored for FAILED and DECLINED)
     * @param deadline deadline of the next awaited saga step, or null if nothing is awaited
     * @return the previous status
     */
    public PaymentStatus transitionTo(PaymentStatus next, String reason, Instant deadline) {
        if (!status.canTransitionTo(next)) {
            throw new IllegalTransitionException(id, status, next);
        }
        PaymentStatus previous = status;
        status = next;
        if (next == PaymentStatus.FAILED || next == PaymentStatus.DECLINED) {
            failureReason = reason;
        }
        sagaDeadlineAt = deadline;
        updatedAt = Instant.now();
        return previous;
    }

    public void recordRisk(double score, String decision, String reasonsJson, String rulesJson, String modelVersion) {
        this.riskScore = score;
        this.decision = decision;
        this.decisionReasonsJson = reasonsJson;
        this.rulesTriggeredJson = rulesJson;
        this.modelVersion = modelVersion;
        this.updatedAt = Instant.now();
    }

    public void recordHold(UUID holdId) {
        this.holdId = holdId;
    }

    public void recordCase(UUID caseId) {
        this.caseId = caseId;
        this.updatedAt = Instant.now();
    }

    public void markHoldReleased() {
        this.holdReleased = true;
        this.updatedAt = Instant.now();
    }

    public void retrySettlement(Instant nextDeadline) {
        this.settleAttempts++;
        this.sagaDeadlineAt = nextDeadline;
        this.updatedAt = Instant.now();
    }

    public boolean isOwnedBy(String username) {
        return customerId.equals(username);
    }

    public UUID getId() {
        return id;
    }

    public String getCustomerId() {
        return customerId;
    }

    public UUID getFromAccountId() {
        return fromAccountId;
    }

    public UUID getToAccountId() {
        return toAccountId;
    }

    public long getAmountMinor() {
        return amountMinor;
    }

    public String getCurrency() {
        return currency;
    }

    public String getDescription() {
        return description;
    }

    public String getChannel() {
        return channel;
    }

    public String getDeviceId() {
        return deviceId;
    }

    public String getIpAddress() {
        return ipAddress;
    }

    public String getCountry() {
        return country;
    }

    public String getMerchantCategory() {
        return merchantCategory;
    }

    public PaymentStatus getStatus() {
        return status;
    }

    public String getFailureReason() {
        return failureReason;
    }

    public Double getRiskScore() {
        return riskScore;
    }

    public String getDecision() {
        return decision;
    }

    public String getDecisionReasonsJson() {
        return decisionReasonsJson;
    }

    public String getRulesTriggeredJson() {
        return rulesTriggeredJson;
    }

    public String getModelVersion() {
        return modelVersion;
    }

    public UUID getHoldId() {
        return holdId;
    }

    public UUID getCaseId() {
        return caseId;
    }

    public boolean isHoldReleased() {
        return holdReleased;
    }

    public Instant getSagaDeadlineAt() {
        return sagaDeadlineAt;
    }

    public int getSettleAttempts() {
        return settleAttempts;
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
