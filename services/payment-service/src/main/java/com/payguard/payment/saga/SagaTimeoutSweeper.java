package com.payguard.payment.saga;

import java.util.List;
import java.util.UUID;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.dao.OptimisticLockingFailureException;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/**
 * Finds payments whose current saga step has exceeded its deadline and lets the orchestrator decide (fail,
 * route to review, or re-send settlement). Safe with several instances: if two instances or an incoming event race
 * on the same payment, optimistic locking lets exactly one of them win.
 */
@Component
public class SagaTimeoutSweeper {

    private static final Logger log = LoggerFactory.getLogger(SagaTimeoutSweeper.class);

    private final JdbcClient jdbc;
    private final SagaOrchestrator orchestrator;

    public SagaTimeoutSweeper(JdbcClient jdbc, SagaOrchestrator orchestrator) {
        this.jdbc = jdbc;
        this.orchestrator = orchestrator;
    }

    @Scheduled(fixedDelayString = "${payguard.saga.sweep-interval-ms:1000}", initialDelay = 5_000)
    public void sweep() {
        List<UUID> due = jdbc.sql("""
                        SELECT id FROM payment
                        WHERE status IN ('PENDING', 'FUNDS_RESERVED', 'APPROVED')
                          AND saga_deadline_at < now()
                        ORDER BY saga_deadline_at
                        LIMIT 200
                        """)
                .query(UUID.class)
                .list();
        for (UUID paymentId : due) {
            try {
                orchestrator.onTimeout(paymentId);
            } catch (OptimisticLockingFailureException e) {
                log.debug("Payment {} changed concurrently; timeout skipped", paymentId);
            } catch (RuntimeException e) {
                log.error("Timeout handling failed for payment {}", paymentId, e);
            }
        }
    }
}
