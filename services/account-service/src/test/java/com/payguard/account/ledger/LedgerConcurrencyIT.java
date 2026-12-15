package com.payguard.account.ledger;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.simple.JdbcClient;

import com.payguard.account.AbstractPostgresIT;
import com.payguard.account.ledger.LedgerService.Rejected;
import com.payguard.account.ledger.LedgerService.Reserved;
import com.payguard.account.ledger.LedgerService.ReserveOutcome;
import com.payguard.account.ledger.LedgerService.Settled;
import com.payguard.events.FundsRejected;
import com.payguard.platform.id.UuidV7;

/**
 * Money-correctness tests: hundreds of simultaneous payments from one account can never
 * overdraw it, every command is idempotent, and the books always balance.
 */
class LedgerConcurrencyIT extends AbstractPostgresIT {

    /** Swiggy Instamart, PGM-000-01-IN (seed data). */
    private static final UUID MERCHANT = UUID.fromString("b1000000-0000-4000-8000-000000000001");

    @Autowired
    LedgerService ledger;

    @Autowired
    LedgerIntegrityService integrity;

    @Autowired
    JdbcClient jdbc;

    @Test
    void twoHundredParallelHoldsNeverOverdraw() throws Exception {
        UUID account = newFundedAccount(5_000_000L);          // 50,000.00 INR
        long amount = 100_000L;                                // 1,000.00 INR each, so exactly 50 fit

        List<Callable<ReserveOutcome>> attempts = new ArrayList<>();
        for (int i = 0; i < 200; i++) {
            attempts.add(() -> ledger.reserve(UuidV7.generate(), account, amount, "INR"));
        }

        int reserved = 0;
        int rejectedForFunds = 0;
        try (ExecutorService pool = Executors.newVirtualThreadPerTaskExecutor()) {
            for (Future<ReserveOutcome> result : pool.invokeAll(attempts)) {
                switch (result.get()) {
                    case Reserved r -> reserved++;
                    case Rejected r -> {
                        assertThat(r.reason()).isEqualTo(FundsRejected.Reason.INSUFFICIENT_FUNDS);
                        rejectedForFunds++;
                    }
                }
            }
        }

        assertThat(reserved).isEqualTo(50);
        assertThat(rejectedForFunds).isEqualTo(150);
        assertThat(balance(account, "available_minor")).isZero();
        assertThat(balance(account, "held_minor")).isEqualTo(5_000_000L);
        assertThat(integrity.check().balanced()).isTrue();
    }

    @Test
    void reserveIsIdempotentPerPayment() {
        UUID account = newFundedAccount(1_000_000L);
        UUID payment = UuidV7.generate();

        Reserved first = (Reserved) ledger.reserve(payment, account, 250_000L, "INR");
        Reserved second = (Reserved) ledger.reserve(payment, account, 250_000L, "INR");

        assertThat(second.holdId()).isEqualTo(first.holdId());
        assertThat(second.duplicate()).isTrue();
        assertThat(balance(account, "held_minor")).isEqualTo(250_000L);
    }

    @Test
    void settlementMovesMoneyWithABalancedJournal() {
        UUID account = newFundedAccount(1_000_000L);
        UUID payment = UuidV7.generate();
        long merchantBefore = balance(MERCHANT, "available_minor");

        ledger.reserve(payment, account, 300_000L, "INR");
        Settled settled = (Settled) ledger.settle(payment, account, MERCHANT, 300_000L, "INR", "Groceries");
        Settled again = (Settled) ledger.settle(payment, account, MERCHANT, 300_000L, "INR", "Groceries");

        assertThat(again.journalId()).isEqualTo(settled.journalId());
        assertThat(again.duplicate()).isTrue();
        assertThat(balance(account, "available_minor")).isEqualTo(700_000L);
        assertThat(balance(account, "held_minor")).isZero();
        assertThat(balance(MERCHANT, "available_minor")).isEqualTo(merchantBefore + 300_000L);
        assertThat(integrity.check().balanced()).isTrue();
    }

    @Test
    void releaseRestoresTheAvailableBalanceOnce() {
        UUID account = newFundedAccount(1_000_000L);
        UUID payment = UuidV7.generate();

        ledger.reserve(payment, account, 400_000L, "INR");
        LedgerService.Released first = ledger.release(payment, account);
        LedgerService.Released second = ledger.release(payment, account);

        assertThat(first.changed()).isTrue();
        assertThat(second.changed()).isFalse();
        assertThat(balance(account, "available_minor")).isEqualTo(1_000_000L);
        assertThat(balance(account, "held_minor")).isZero();
    }

    @Test
    void settlingAReleasedHoldFails() {
        UUID account = newFundedAccount(1_000_000L);
        UUID payment = UuidV7.generate();

        ledger.reserve(payment, account, 100_000L, "INR");
        ledger.release(payment, account);

        assertThat(ledger.settle(payment, account, MERCHANT, 100_000L, "INR", "late settle"))
                .isInstanceOf(LedgerService.SettlementFailed.class);
    }

    private UUID newFundedAccount(long openingMinor) {
        UUID id = UuidV7.generate();
        // Account numbers are unique: derive one from the random part of the UUIDv7 ("IT-" + 20 hex digits).
        String accountNumber = "IT-" + id.toString().replace("-", "").substring(12);
        jdbc.sql("""
                        INSERT INTO account (id, account_number, owner_id, owner_name, account_type, currency)
                        VALUES (:id, :accountNumber, 'it-user', 'Integration Test', 'CUSTOMER', 'INR')
                        """)
                .param("id", id)
                .param("accountNumber", accountNumber)
                .update();
        ledger.deposit(id, openingMinor, "integration test", "test");
        return id;
    }

    private long balance(UUID account, String column) {
        return jdbc.sql("SELECT " + column + " FROM account WHERE id = :id")
                .param("id", account)
                .query(Long.class)
                .single();
    }
}
