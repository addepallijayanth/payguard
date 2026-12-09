package com.payguard.payment.domain;

import java.util.Collections;
import java.util.EnumMap;
import java.util.EnumSet;
import java.util.Map;
import java.util.Set;

/**
 * Payment lifecycle as an explicit state machine. Only the transitions listed here are legal; anything else
 * throws {@link IllegalTransitionException}, so a duplicated or out-of-order event can never corrupt a payment.
 *
 * <pre>
 * PENDING ──▶ FUNDS_RESERVED ──▶ APPROVED ──▶ COMPLETED
 *    │              │    └──────▶ IN_REVIEW ──▶ APPROVED | DECLINED
 *    │              └───────────▶ DECLINED
 *    └──▶ FAILED                  APPROVED ──▶ FAILED (settlement failed)
 * </pre>
 */
public enum PaymentStatus {
    PENDING,
    FUNDS_RESERVED,
    IN_REVIEW,
    APPROVED,
    COMPLETED,
    DECLINED,
    FAILED;

    private static final Map<PaymentStatus, Set<PaymentStatus>> ALLOWED = new EnumMap<>(PaymentStatus.class);

    static {
        ALLOWED.put(PENDING, EnumSet.of(FUNDS_RESERVED, FAILED));
        ALLOWED.put(FUNDS_RESERVED, EnumSet.of(APPROVED, IN_REVIEW, DECLINED));
        ALLOWED.put(IN_REVIEW, EnumSet.of(APPROVED, DECLINED));
        ALLOWED.put(APPROVED, EnumSet.of(COMPLETED, FAILED));
        ALLOWED.put(COMPLETED, EnumSet.noneOf(PaymentStatus.class));
        ALLOWED.put(DECLINED, EnumSet.noneOf(PaymentStatus.class));
        ALLOWED.put(FAILED, EnumSet.noneOf(PaymentStatus.class));
    }

    public boolean canTransitionTo(PaymentStatus next) {
        return ALLOWED.get(this).contains(next);
    }

    public Set<PaymentStatus> allowedNext() {
        return Collections.unmodifiableSet(ALLOWED.get(this));
    }

    public boolean isTerminal() {
        return ALLOWED.get(this).isEmpty();
    }
}
