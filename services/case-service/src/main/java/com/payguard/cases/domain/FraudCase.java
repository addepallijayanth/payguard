package com.payguard.cases.domain;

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
 * A payment waiting for a human decision. {@code @Version} guarantees that two analysts deciding the same case at
 * the same moment cannot both win: the second gets a 409 and sees the first decision.
 */
@Entity
@Table(name = "fraud_case")
public class FraudCase {

    @Id
    private UUID id;

    @Column(name = "payment_id", nullable = false, unique = true)
    private UUID paymentId;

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

    @Column(name = "risk_score")
    private Double riskScore;

    @Column(name = "reasons", nullable = false, columnDefinition = "text")
    private String reasonsJson;

    @Column(name = "rules_triggered", nullable = false, columnDefinition = "text")
    private String rulesJson;

    @Column(name = "model_version", length = 64)
    private String modelVersion;

    @Column(name = "open_reason", nullable = false, length = 32)
    private String openReason;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 10)
    private CasePriority priority;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 12)
    private CaseStatus status;

    @Column(name = "assigned_to", length = 64)
    private String assignedTo;

    @Column(length = 10)
    private String resolution;

    @Column(name = "decision_note", columnDefinition = "text")
    private String decisionNote;

    @Column(name = "decided_by", length = 64)
    private String decidedBy;

    @Column(name = "decided_at")
    private Instant decidedAt;

    @Column(name = "confirmed_fraud")
    private Boolean confirmedFraud;

    @Column(name = "sla_due_at", nullable = false)
    private Instant slaDueAt;

    @Version
    private long version;

    @Column(name = "created_at", nullable = false, updatable = false)
    private Instant createdAt;

    @Column(name = "updated_at", nullable = false)
    private Instant updatedAt;

    protected FraudCase() {
        // for JPA
    }

    @SuppressWarnings("java:S107")
    public static FraudCase open(UUID id, UUID paymentId, String customerId, UUID fromAccountId, UUID toAccountId,
                                 long amountMinor, String currency, Double riskScore, String reasonsJson,
                                 String rulesJson, String modelVersion, String openReason, CasePriority priority) {
        FraudCase fraudCase = new FraudCase();
        fraudCase.id = id;
        fraudCase.paymentId = paymentId;
        fraudCase.customerId = customerId;
        fraudCase.fromAccountId = fromAccountId;
        fraudCase.toAccountId = toAccountId;
        fraudCase.amountMinor = amountMinor;
        fraudCase.currency = currency;
        fraudCase.riskScore = riskScore;
        fraudCase.reasonsJson = reasonsJson;
        fraudCase.rulesJson = rulesJson;
        fraudCase.modelVersion = modelVersion;
        fraudCase.openReason = openReason;
        fraudCase.priority = priority;
        fraudCase.status = CaseStatus.OPEN;
        fraudCase.createdAt = Instant.now();
        fraudCase.updatedAt = fraudCase.createdAt;
        fraudCase.slaDueAt = fraudCase.createdAt.plus(priority.sla());
        return fraudCase;
    }

    public void assignTo(String analyst) {
        requireUnresolved();
        assignedTo = analyst;
        status = CaseStatus.IN_PROGRESS;
        updatedAt = Instant.now();
    }

    public void resolve(boolean approved, String analyst, String note, boolean fraudConfirmed) {
        requireUnresolved();
        if (approved && fraudConfirmed) {
            throw new IllegalStateException("An approved payment cannot be confirmed as fraud");
        }
        status = CaseStatus.RESOLVED;
        resolution = approved ? "APPROVED" : "DECLINED";
        if (assignedTo == null) {
            assignedTo = analyst;
        }
        decidedBy = analyst;
        decisionNote = note;
        confirmedFraud = fraudConfirmed;
        decidedAt = Instant.now();
        updatedAt = decidedAt;
    }

    public boolean isSlaBreached() {
        return status != CaseStatus.RESOLVED && Instant.now().isAfter(slaDueAt);
    }

    private void requireUnresolved() {
        if (status == CaseStatus.RESOLVED) {
            throw new IllegalStateException("Case " + id + " was already resolved by " + decidedBy);
        }
    }

    public UUID getId() {
        return id;
    }

    public UUID getPaymentId() {
        return paymentId;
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

    public Double getRiskScore() {
        return riskScore;
    }

    public String getReasonsJson() {
        return reasonsJson;
    }

    public String getRulesJson() {
        return rulesJson;
    }

    public String getModelVersion() {
        return modelVersion;
    }

    public String getOpenReason() {
        return openReason;
    }

    public CasePriority getPriority() {
        return priority;
    }

    public CaseStatus getStatus() {
        return status;
    }

    public String getAssignedTo() {
        return assignedTo;
    }

    public String getResolution() {
        return resolution;
    }

    public String getDecisionNote() {
        return decisionNote;
    }

    public String getDecidedBy() {
        return decidedBy;
    }

    public Instant getDecidedAt() {
        return decidedAt;
    }

    public Boolean getConfirmedFraud() {
        return confirmedFraud;
    }

    public Instant getSlaDueAt() {
        return slaDueAt;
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
