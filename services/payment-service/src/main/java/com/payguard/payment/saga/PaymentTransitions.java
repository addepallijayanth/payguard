package com.payguard.payment.saga;

import java.time.Instant;

import org.springframework.stereotype.Component;

import com.payguard.events.EventTypes;
import com.payguard.events.Topics;
import com.payguard.payment.config.PaymentMetrics;
import com.payguard.payment.domain.Payment;
import com.payguard.payment.domain.PaymentStatus;
import com.payguard.payment.domain.PaymentStatusChange;
import com.payguard.payment.repository.PaymentStatusChangeRepository;
import com.payguard.payment.service.PaymentMapper;
import com.payguard.platform.id.UuidV7;
import com.payguard.platform.outbox.OutboxPublisher;

/**
 * Applies a state-machine transition and records its side effects in the same transaction: the history row, the
 * {@code PaymentStatusChanged} integration event (outbox) and the metrics.
 */
@Component
public class PaymentTransitions {

    private final PaymentStatusChangeRepository history;
    private final OutboxPublisher outbox;
    private final PaymentMapper mapper;
    private final PaymentMetrics metrics;

    public PaymentTransitions(PaymentStatusChangeRepository history, OutboxPublisher outbox, PaymentMapper mapper,
                              PaymentMetrics metrics) {
        this.history = history;
        this.outbox = outbox;
        this.mapper = mapper;
        this.metrics = metrics;
    }

    /** Records the initial PENDING state of a newly created payment. */
    public void recordCreated(Payment payment) {
        history.save(new PaymentStatusChange(UuidV7.generate(), payment.getId(), null, PaymentStatus.PENDING, null));
        publish(payment, null, null, null);
        metrics.created(payment.getChannel(), payment.getCurrency());
        metrics.status(PaymentStatus.PENDING.name());
    }

    /**
     * @param causationId event that caused the transition (null for timeouts)
     */
    public void apply(Payment payment, PaymentStatus next, String reason, Instant deadline, String causationId) {
        PaymentStatus previous = payment.transitionTo(next, reason, deadline);
        history.save(new PaymentStatusChange(UuidV7.generate(), payment.getId(), previous, next, reason));
        publish(payment, previous, reason, causationId);
        metrics.status(next.name());
        if (next.isTerminal()) {
            metrics.finished(next.name(), payment.getCurrency(), payment.getAmountMinor(), payment.getCreatedAt());
        }
    }

    private void publish(Payment payment, PaymentStatus previous, String reason, String causationId) {
        String paymentId = payment.getId().toString();
        outbox.publish(Topics.PAYMENT_EVENTS, paymentId, EventTypes.PAYMENT_STATUS_CHANGED, paymentId, paymentId,
                causationId, mapper.toStatusChanged(payment, previous, reason));
    }
}
