package com.payguard.account.messaging;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import com.payguard.account.ledger.LedgerService;
import com.payguard.account.ledger.LedgerService.Rejected;
import com.payguard.account.ledger.LedgerService.Reserved;
import com.payguard.account.ledger.LedgerService.Settled;
import com.payguard.account.ledger.LedgerService.SettlementFailed;
import com.payguard.events.EventEnvelope;
import com.payguard.events.EventTypes;
import com.payguard.events.FundsRejected;
import com.payguard.events.FundsReleased;
import com.payguard.events.FundsReserved;
import com.payguard.events.FundsSettled;
import com.payguard.events.FundsSettlementFailed;
import com.payguard.events.ReleaseFunds;
import com.payguard.events.ReserveFunds;
import com.payguard.events.SettleFunds;
import com.payguard.events.Topics;
import com.payguard.platform.kafka.EventMapper;
import com.payguard.platform.outbox.OutboxPublisher;
import com.payguard.platform.outbox.ProcessedEventStore;

import io.micrometer.core.instrument.MeterRegistry;

/**
 * Executes one saga command in ONE local transaction: idempotency marker + ledger change + outbox reply event.
 * Either all three commit or none do, which is what makes the saga exactly-once in effect.
 */
@Service
public class AccountCommandHandler {

    static final String CONSUMER_GROUP = "account-service";

    private static final Logger log = LoggerFactory.getLogger(AccountCommandHandler.class);

    private final LedgerService ledger;
    private final ProcessedEventStore processedEvents;
    private final OutboxPublisher outbox;
    private final EventMapper events;
    private final MeterRegistry meters;

    public AccountCommandHandler(LedgerService ledger, ProcessedEventStore processedEvents, OutboxPublisher outbox,
                                 EventMapper events, MeterRegistry meters) {
        this.ledger = ledger;
        this.processedEvents = processedEvents;
        this.outbox = outbox;
        this.events = events;
        this.meters = meters;
    }

    @Transactional
    public void handle(EventEnvelope envelope) {
        if (!processedEvents.markProcessed(CONSUMER_GROUP, envelope.eventId())) {
            log.debug("Skipping duplicate {} {}", envelope.eventType(), envelope.eventId());
            return;
        }
        switch (envelope.eventType()) {
            case EventTypes.RESERVE_FUNDS -> reserve(envelope, events.payload(envelope, ReserveFunds.class));
            case EventTypes.RELEASE_FUNDS -> release(envelope, events.payload(envelope, ReleaseFunds.class));
            case EventTypes.SETTLE_FUNDS -> settle(envelope, events.payload(envelope, SettleFunds.class));
            default -> log.warn("Ignoring unknown command type {} ({})", envelope.eventType(), envelope.eventId());
        }
    }

    private void reserve(EventEnvelope envelope, ReserveFunds command) {
        LedgerService.ReserveOutcome outcome =
                ledger.reserve(command.paymentId(), command.accountId(), command.amountMinor(), command.currency());
        switch (outcome) {
            case Reserved reserved -> {
                meters.counter("payguard.funds.holds", "result", "reserved").increment();
                reply(envelope, command.paymentId().toString(), EventTypes.FUNDS_RESERVED,
                        new FundsReserved(command.paymentId(), command.accountId(), reserved.holdId(),
                                command.amountMinor(), command.currency(), reserved.availableAfterMinor()));
            }
            case Rejected rejected -> {
                meters.counter("payguard.funds.holds", "result", "rejected").increment();
                reply(envelope, command.paymentId().toString(), EventTypes.FUNDS_REJECTED,
                        new FundsRejected(command.paymentId(), command.accountId(), rejected.reason()));
            }
        }
    }

    private void release(EventEnvelope envelope, ReleaseFunds command) {
        LedgerService.Released released = ledger.release(command.paymentId(), command.accountId());
        log.info("Release for payment {} ({}): changed={}", command.paymentId(), command.reason(), released.changed());
        reply(envelope, command.paymentId().toString(), EventTypes.FUNDS_RELEASED,
                new FundsReleased(command.paymentId(), command.accountId(), released.holdId(),
                        released.amountMinor(), released.currency()));
    }

    private void settle(EventEnvelope envelope, SettleFunds command) {
        LedgerService.SettleOutcome outcome = ledger.settle(command.paymentId(), command.fromAccountId(),
                command.toAccountId(), command.amountMinor(), command.currency(), command.description());
        switch (outcome) {
            case Settled settled -> reply(envelope, command.paymentId().toString(), EventTypes.FUNDS_SETTLED,
                    new FundsSettled(command.paymentId(), settled.journalId(), command.fromAccountId(),
                            command.toAccountId(), command.amountMinor(), command.currency()));
            case SettlementFailed failed -> {
                log.warn("Settlement of payment {} failed: {}", command.paymentId(), failed.reason());
                reply(envelope, command.paymentId().toString(), EventTypes.FUNDS_SETTLEMENT_FAILED,
                        new FundsSettlementFailed(command.paymentId(), failed.reason()));
            }
        }
    }

    private void reply(EventEnvelope cause, String paymentId, String eventType, Object payload) {
        outbox.publish(Topics.ACCOUNT_EVENTS, paymentId, eventType, paymentId, cause.correlationId(),
                cause.eventId(), payload);
    }
}
