package com.payguard.payment.saga;

import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import com.payguard.events.CaseOpened;
import com.payguard.events.CaseResolved;
import com.payguard.events.EventEnvelope;
import com.payguard.events.EventTypes;
import com.payguard.events.FundsRejected;
import com.payguard.events.FundsReleased;
import com.payguard.events.FundsReserved;
import com.payguard.events.FundsSettled;
import com.payguard.events.FundsSettlementFailed;
import com.payguard.events.OpenCase;
import com.payguard.events.RiskReason;
import com.payguard.events.RiskScored;
import com.payguard.payment.config.JsonCodec;
import com.payguard.payment.config.PaymentMetrics;
import com.payguard.payment.config.SagaProperties;
import com.payguard.payment.domain.Payment;
import com.payguard.payment.domain.PaymentStatus;
import com.payguard.payment.repository.PaymentRepository;
import com.payguard.platform.kafka.EventMapper;
import com.payguard.platform.outbox.ProcessedEventStore;

/**
 * Orchestrated saga. The payment-service owns the whole flow and reacts to each reply:
 *
 * <pre>
 * FundsReserved → FUNDS_RESERVED, send ScoreRisk      FundsRejected → FAILED
 * RiskScored    → APPROVE: APPROVED + SettleFunds     REVIEW: IN_REVIEW + OpenCase    DECLINE: DECLINED + ReleaseFunds
 * CaseResolved  → APPROVED + SettleFunds | DECLINED + ReleaseFunds
 * FundsSettled  → COMPLETED                           FundsSettlementFailed → FAILED
 * </pre>
 *
 * Every handler runs in one transaction with the idempotency marker and the outbox writes. Late or duplicate
 * events are tolerated: they are ignored unless they require compensation (a hold that appears after the payment
 * already failed is released).
 */
@Service
public class SagaOrchestrator {

    static final String CONSUMER_GROUP = "payment-service";

    private static final Logger log = LoggerFactory.getLogger(SagaOrchestrator.class);

    private final PaymentRepository payments;
    private final ProcessedEventStore processedEvents;
    private final PaymentTransitions transitions;
    private final SagaCommands commands;
    private final EventMapper events;
    private final JsonCodec json;
    private final SagaProperties saga;
    private final PaymentMetrics metrics;

    public SagaOrchestrator(PaymentRepository payments, ProcessedEventStore processedEvents,
                            PaymentTransitions transitions, SagaCommands commands, EventMapper events, JsonCodec json,
                            SagaProperties saga, PaymentMetrics metrics) {
        this.payments = payments;
        this.processedEvents = processedEvents;
        this.transitions = transitions;
        this.commands = commands;
        this.events = events;
        this.json = json;
        this.saga = saga;
        this.metrics = metrics;
    }

    @Transactional
    public void handle(EventEnvelope envelope) {
        if (!processedEvents.markProcessed(CONSUMER_GROUP, envelope.eventId())) {
            log.debug("Skipping duplicate {} {}", envelope.eventType(), envelope.eventId());
            return;
        }
        switch (envelope.eventType()) {
            case EventTypes.FUNDS_RESERVED -> onFundsReserved(envelope, events.payload(envelope, FundsReserved.class));
            case EventTypes.FUNDS_REJECTED -> onFundsRejected(envelope, events.payload(envelope, FundsRejected.class));
            case EventTypes.FUNDS_RELEASED -> onFundsReleased(events.payload(envelope, FundsReleased.class));
            case EventTypes.FUNDS_SETTLED -> onFundsSettled(envelope, events.payload(envelope, FundsSettled.class));
            case EventTypes.FUNDS_SETTLEMENT_FAILED ->
                    onSettlementFailed(envelope, events.payload(envelope, FundsSettlementFailed.class));
            case EventTypes.RISK_SCORED -> onRiskScored(envelope, events.payload(envelope, RiskScored.class));
            case EventTypes.CASE_OPENED -> onCaseOpened(events.payload(envelope, CaseOpened.class));
            case EventTypes.CASE_RESOLVED -> onCaseResolved(envelope, events.payload(envelope, CaseResolved.class));
            default -> log.debug("Ignoring event type {} ({})", envelope.eventType(), envelope.eventId());
        }
    }

    // ------------------------------------------------------------------------------------------------ account

    private void onFundsReserved(EventEnvelope cause, FundsReserved event) {
        Optional<Payment> found = load(event.paymentId());
        if (found.isEmpty()) {
            return;
        }
        Payment payment = found.get();
        if (payment.getStatus() == PaymentStatus.PENDING) {
            payment.recordHold(event.holdId());
            transitions.apply(payment, PaymentStatus.FUNDS_RESERVED, null, deadline(saga.riskTimeout()),
                    cause.eventId());
            commands.scoreRisk(payment, cause.eventId());
        } else if (payment.getStatus() == PaymentStatus.FAILED && !payment.isHoldReleased()) {
            // Compensation: the hold arrived after the payment timed out. Give the money back.
            log.warn("Late FundsReserved for failed payment {}; releasing the hold", payment.getId());
            payment.recordHold(event.holdId());
            commands.releaseFunds(payment, "LATE_RESERVATION", cause.eventId());
        }
    }

    private void onFundsRejected(EventEnvelope cause, FundsRejected event) {
        load(event.paymentId())
                .filter(p -> p.getStatus() == PaymentStatus.PENDING)
                .ifPresent(p -> transitions.apply(p, PaymentStatus.FAILED, event.reason().name(), null,
                        cause.eventId()));
    }

    private void onFundsReleased(FundsReleased event) {
        if (event.holdId() == null) {
            // Nothing was held (e.g. a release overtook its reservation); a later FundsReserved is still compensated.
            return;
        }
        load(event.paymentId()).ifPresent(Payment::markHoldReleased);
    }

    private void onFundsSettled(EventEnvelope cause, FundsSettled event) {
        load(event.paymentId())
                .filter(p -> p.getStatus() == PaymentStatus.APPROVED)
                .ifPresent(p -> transitions.apply(p, PaymentStatus.COMPLETED, null, null, cause.eventId()));
    }

    private void onSettlementFailed(EventEnvelope cause, FundsSettlementFailed event) {
        load(event.paymentId())
                .filter(p -> p.getStatus() == PaymentStatus.APPROVED)
                .ifPresent(p -> {
                    // account-service releases the hold itself when settlement fails
                    p.markHoldReleased();
                    transitions.apply(p, PaymentStatus.FAILED, "SETTLEMENT_FAILED: " + event.reason(), null,
                            cause.eventId());
                });
    }

    // --------------------------------------------------------------------------------------------------- risk

    private void onRiskScored(EventEnvelope cause, RiskScored event) {
        Optional<Payment> found = load(event.paymentId());
        if (found.isEmpty()) {
            return;
        }
        Payment payment = found.get();
        PaymentStatus status = payment.getStatus();
        if (status != PaymentStatus.FUNDS_RESERVED && status != PaymentStatus.IN_REVIEW) {
            return; // duplicate or very late score
        }
        boolean lateScoreForTimedOutPayment = status == PaymentStatus.IN_REVIEW;
        payment.recordRisk(event.score(), event.decision().name(), json.write(event.reasons()),
                json.write(event.rulesTriggered()), event.modelVersion());
        if (lateScoreForTimedOutPayment) {
            // The fail-safe already routed it to an analyst; keep the score for them, change nothing else.
            log.info("Recorded late risk score {} for payment {} already in review", event.score(), payment.getId());
            return;
        }

        switch (event.decision()) {
            case APPROVE -> {
                transitions.apply(payment, PaymentStatus.APPROVED, null, deadline(saga.settleTimeout()),
                        cause.eventId());
                commands.settleFunds(payment, cause.eventId());
            }
            case REVIEW -> {
                transitions.apply(payment, PaymentStatus.IN_REVIEW, "RISK_REVIEW", null, cause.eventId());
                commands.openCase(payment, OpenCase.OpenReason.RISK_REVIEW, List.of(), cause.eventId());
            }
            case DECLINE -> {
                transitions.apply(payment, PaymentStatus.DECLINED, "FRAUD_DECLINED", null, cause.eventId());
                commands.releaseFunds(payment, "FRAUD_DECLINED", cause.eventId());
            }
        }
    }

    // --------------------------------------------------------------------------------------------------- case

    private void onCaseOpened(CaseOpened event) {
        load(event.paymentId()).ifPresent(p -> p.recordCase(event.caseId()));
    }

    private void onCaseResolved(EventEnvelope cause, CaseResolved event) {
        Optional<Payment> found = load(event.paymentId()).filter(p -> p.getStatus() == PaymentStatus.IN_REVIEW);
        if (found.isEmpty()) {
            return;
        }
        Payment payment = found.get();
        payment.recordCase(event.caseId());
        if (event.resolution() == CaseResolved.Resolution.APPROVED) {
            transitions.apply(payment, PaymentStatus.APPROVED, "ANALYST_APPROVED", deadline(saga.settleTimeout()),
                    cause.eventId());
            commands.settleFunds(payment, cause.eventId());
        } else {
            transitions.apply(payment, PaymentStatus.DECLINED, "ANALYST_DECLINED", null, cause.eventId());
            commands.releaseFunds(payment, "ANALYST_DECLINED", cause.eventId());
        }
    }

    // ----------------------------------------------------------------------------------------------- timeouts

    /** Called by {@link SagaTimeoutSweeper} for a payment whose current step deadline has passed. */
    @Transactional
    public void onTimeout(UUID paymentId) {
        Optional<Payment> found = payments.findById(paymentId);
        if (found.isEmpty()) {
            return;
        }
        Payment payment = found.get();
        Instant deadline = payment.getSagaDeadlineAt();
        if (deadline == null || deadline.isAfter(Instant.now())) {
            return; // an event moved the saga on in the meantime
        }
        switch (payment.getStatus()) {
            case PENDING -> {
                metrics.sagaTimeout("reserve");
                transitions.apply(payment, PaymentStatus.FAILED, "RESERVE_TIMEOUT", null, null);
                // Ordered after the original ReserveFunds on the same partition, so any late hold is released.
                commands.releaseFunds(payment, "RESERVE_TIMEOUT", null);
            }
            case FUNDS_RESERVED -> {
                // Fail-safe: never auto-approve a payment whose risk could not be assessed.
                metrics.sagaTimeout("risk");
                transitions.apply(payment, PaymentStatus.IN_REVIEW, "FRAUD_SERVICE_TIMEOUT", null, null);
                commands.openCase(payment, OpenCase.OpenReason.FRAUD_SERVICE_UNAVAILABLE, List.of(new RiskReason(
                        "FRAUD_SERVICE_UNAVAILABLE",
                        "Fraud scoring did not answer within " + saga.riskTimeout().toSeconds()
                                + "s, so the payment was held for manual review (fail-safe)",
                        1.0)), null);
            }
            case APPROVED -> {
                metrics.sagaTimeout("settle");
                long backoffFactor = Math.min(payment.getSettleAttempts() + 2L, 10L);
                payment.retrySettlement(Instant.now().plus(saga.settleTimeout().multipliedBy(backoffFactor)));
                if (payment.getSettleAttempts() > 5) {
                    log.error("Payment {} still not settled after {} attempts", payment.getId(),
                            payment.getSettleAttempts());
                }
                commands.settleFunds(payment, null);
            }
            default -> {
                // terminal or waiting for a human: nothing to do
            }
        }
    }

    private Optional<Payment> load(UUID paymentId) {
        Optional<Payment> payment = payments.findById(paymentId);
        if (payment.isEmpty()) {
            log.warn("Received an event for unknown payment {}", paymentId);
        }
        return payment;
    }

    private static Instant deadline(java.time.Duration timeout) {
        return Instant.now().plus(timeout);
    }
}
