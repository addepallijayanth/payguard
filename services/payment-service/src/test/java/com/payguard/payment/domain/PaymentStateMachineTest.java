package com.payguard.payment.domain;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.time.Instant;
import java.util.UUID;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.EnumSource;

class PaymentStateMachineTest {

    private static Payment newPayment() {
        return Payment.initiate(UUID.randomUUID(), "sanidhya-s", UUID.randomUUID(), UUID.randomUUID(), 125_050L, "INR",
                "Groceries", "WEB", "dev-1", "10.0.0.1", "IN", "5411", Instant.now().plusSeconds(30));
    }

    @ParameterizedTest
    @CsvSource({
            "PENDING, FUNDS_RESERVED", "PENDING, FAILED",
            "FUNDS_RESERVED, APPROVED", "FUNDS_RESERVED, IN_REVIEW", "FUNDS_RESERVED, DECLINED",
            "IN_REVIEW, APPROVED", "IN_REVIEW, DECLINED",
            "APPROVED, COMPLETED", "APPROVED, FAILED"
    })
    void allowsTheDocumentedTransitions(PaymentStatus from, PaymentStatus to) {
        assertThat(from.canTransitionTo(to)).isTrue();
    }

    @ParameterizedTest
    @CsvSource({
            "PENDING, COMPLETED", "PENDING, APPROVED", "FUNDS_RESERVED, COMPLETED",
            "IN_REVIEW, COMPLETED", "DECLINED, APPROVED", "COMPLETED, FAILED", "FAILED, FUNDS_RESERVED"
    })
    void rejectsEverythingElse(PaymentStatus from, PaymentStatus to) {
        assertThat(from.canTransitionTo(to)).isFalse();
    }

    @ParameterizedTest
    @EnumSource(value = PaymentStatus.class, names = {"COMPLETED", "DECLINED", "FAILED"})
    void terminalStatesHaveNoExit(PaymentStatus terminal) {
        assertThat(terminal.isTerminal()).isTrue();
        assertThat(terminal.allowedNext()).isEmpty();
    }

    @Test
    void happyPathReachesCompleted() {
        Payment payment = newPayment();
        payment.transitionTo(PaymentStatus.FUNDS_RESERVED, null, Instant.now().plusSeconds(5));
        payment.transitionTo(PaymentStatus.APPROVED, null, Instant.now().plusSeconds(30));
        PaymentStatus previous = payment.transitionTo(PaymentStatus.COMPLETED, null, null);

        assertThat(previous).isEqualTo(PaymentStatus.APPROVED);
        assertThat(payment.getStatus()).isEqualTo(PaymentStatus.COMPLETED);
        assertThat(payment.getSagaDeadlineAt()).isNull();
    }

    @Test
    void illegalTransitionThrowsAndLeavesStateUntouched() {
        Payment payment = newPayment();
        assertThatThrownBy(() -> payment.transitionTo(PaymentStatus.COMPLETED, null, null))
                .isInstanceOf(IllegalTransitionException.class)
                .hasMessageContaining("PENDING to COMPLETED");
        assertThat(payment.getStatus()).isEqualTo(PaymentStatus.PENDING);
    }

    @Test
    void failureReasonIsKeptForDeclines() {
        Payment payment = newPayment();
        payment.transitionTo(PaymentStatus.FUNDS_RESERVED, null, null);
        payment.transitionTo(PaymentStatus.DECLINED, "FRAUD_DECLINED", null);
        assertThat(payment.getFailureReason()).isEqualTo("FRAUD_DECLINED");
    }
}
