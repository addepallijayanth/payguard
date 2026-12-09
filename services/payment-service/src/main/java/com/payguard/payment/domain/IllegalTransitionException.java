package com.payguard.payment.domain;

import java.util.UUID;

public class IllegalTransitionException extends IllegalStateException {

    public IllegalTransitionException(UUID paymentId, PaymentStatus from, PaymentStatus to) {
        super("Payment " + paymentId + " cannot move from " + from + " to " + to);
    }
}
