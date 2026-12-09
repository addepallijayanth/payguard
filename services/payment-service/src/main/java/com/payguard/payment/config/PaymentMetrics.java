package com.payguard.payment.config;

import java.time.Duration;
import java.time.Instant;

import org.springframework.stereotype.Component;

import io.micrometer.core.instrument.MeterRegistry;
import io.micrometer.core.instrument.Timer;

/** Business metrics (names documented in docs/contracts.md section 10, used by the Grafana dashboards). */
@Component
public class PaymentMetrics {

    private final MeterRegistry meters;

    public PaymentMetrics(MeterRegistry meters) {
        this.meters = meters;
    }

    public void created(String channel, String currency) {
        meters.counter("payguard.payments.created", "channel", channel, "currency", currency).increment();
    }

    public void status(String status) {
        meters.counter("payguard.payments.status", "status", status).increment();
    }

    public void finished(String outcome, String currency, long amountMinor, Instant createdAt) {
        if ("COMPLETED".equals(outcome)) {
            meters.counter("payguard.payments.volume.minor", "currency", currency).increment(amountMinor);
        }
        Timer.builder("payguard.payment.e2e")
                .description("Time from payment creation to a terminal status")
                .tag("outcome", outcome)
                .publishPercentileHistogram()
                .register(meters)
                .record(Duration.between(createdAt, Instant.now()));
    }

    public void sagaTimeout(String stage) {
        meters.counter("payguard.saga.timeouts", "stage", stage).increment();
    }

    public void idempotentReplay() {
        meters.counter("payguard.idempotency.replays").increment();
    }
}
