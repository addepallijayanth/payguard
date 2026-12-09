package com.payguard.account.ledger;

import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import io.micrometer.core.instrument.Gauge;
import io.micrometer.core.instrument.MeterRegistry;

/**
 * Continuous reconciliation. Proves two invariants every minute and exports them as metrics (alerted on in
 * Prometheus): the ledger nets to zero per currency, and each account's materialised balance equals its ledger.
 */
@Service
public class LedgerIntegrityService {

    private static final Logger log = LoggerFactory.getLogger(LedgerIntegrityService.class);

    private final JdbcClient jdbc;
    private final MeterRegistry meters;
    private final AtomicInteger integrityOk = new AtomicInteger(1);
    private final Map<String, AtomicLong> imbalanceGauges = new ConcurrentHashMap<>();

    public LedgerIntegrityService(JdbcClient jdbc, MeterRegistry meters) {
        this.jdbc = jdbc;
        this.meters = meters;
        Gauge.builder("payguard.ledger.integrity.ok", integrityOk, AtomicInteger::get)
                .description("1 when the ledger reconciles, 0 otherwise")
                .register(meters);
    }

    @Transactional(readOnly = true)
    public LedgerIntegrityReport check() {
        Map<String, Long> imbalance = new LinkedHashMap<>();
        jdbc.sql("""
                        SELECT currency,
                               COALESCE(SUM(CASE WHEN direction = 'DEBIT' THEN amount_minor ELSE -amount_minor END), 0)
                                   AS imbalance
                        FROM ledger_entry
                        GROUP BY currency
                        ORDER BY currency
                        """)
                .query((rs, rowNum) -> Map.entry(rs.getString("currency"), rs.getLong("imbalance")))
                .list()
                .forEach(entry -> imbalance.put(entry.getKey(), entry.getValue()));

        String mismatchQuery = """
                FROM account a
                LEFT JOIN (
                    SELECT account_id,
                           SUM(CASE WHEN direction = 'CREDIT' THEN amount_minor ELSE -amount_minor END) AS balance
                    FROM ledger_entry
                    GROUP BY account_id
                ) l ON l.account_id = a.id
                WHERE a.available_minor + a.held_minor <> COALESCE(l.balance, 0)
                """;
        long mismatched = jdbc.sql("SELECT count(*) " + mismatchQuery).query(Long.class).single();
        List<UUID> mismatchedIds = jdbc.sql("SELECT a.id " + mismatchQuery + " LIMIT 100").query(UUID.class).list();

        long journals = jdbc.sql("SELECT count(*) FROM journal_transaction").query(Long.class).single();
        long entries = jdbc.sql("SELECT count(*) FROM ledger_entry").query(Long.class).single();
        long accounts = jdbc.sql("SELECT count(*) FROM account").query(Long.class).single();

        boolean balanced = mismatched == 0 && imbalance.values().stream().allMatch(v -> v == 0L);
        return new LedgerIntegrityReport(Instant.now(), balanced, journals, entries, imbalance, accounts, mismatched,
                mismatchedIds);
    }

    @Scheduled(fixedDelayString = "${payguard.ledger.reconcile-interval-ms:60000}", initialDelay = 15_000)
    public void reconcile() {
        LedgerIntegrityReport report = check();
        integrityOk.set(report.balanced() ? 1 : 0);
        report.imbalanceByCurrency().forEach((currency, value) -> gauge(currency).set(value));
        if (report.balanced()) {
            log.debug("Ledger reconciled: {} journals, {} entries", report.journalCount(), report.entryCount());
        } else {
            log.error("LEDGER INTEGRITY VIOLATION: imbalance={} mismatchedAccounts={} sample={}",
                    report.imbalanceByCurrency(), report.accountsMismatched(), report.mismatchedAccountIds());
        }
    }

    private AtomicLong gauge(String currency) {
        return imbalanceGauges.computeIfAbsent(currency, c -> {
            AtomicLong holder = new AtomicLong();
            Gauge.builder("payguard.ledger.imbalance.minor", holder, AtomicLong::get)
                    .tag("currency", c)
                    .description("Signed sum of ledger lines per currency (must be 0)")
                    .register(meters);
            return holder;
        });
    }
}
