package com.payguard.account.ledger;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.util.List;
import java.util.UUID;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.transaction.support.TransactionTemplate;

import com.payguard.account.AbstractPostgresIT;
import com.payguard.platform.id.UuidV7;

/** The database itself enforces the ledger rules, even against buggy application code or manual SQL. */
class LedgerInvariantsIT extends AbstractPostgresIT {

    private static final UUID SANIDHYA_INR = UUID.fromString("a1000000-0000-4000-8000-000000000001");

    @Autowired
    JdbcClient jdbc;

    @Autowired
    TransactionTemplate transactions;

    @Autowired
    LedgerIntegrityService integrity;

    @Test
    void seedDataReconcilesOnAFreshInstall() {
        LedgerIntegrityReport report = integrity.check();
        assertThat(report.balanced()).isTrue();
        assertThat(report.imbalanceByCurrency()).containsEntry("INR", 0L).containsEntry("USD", 0L);
        assertThat(report.accountsMismatched()).isZero();
    }

    @Test
    void seedAccountNumbersMirrorTheirIds() {
        List<String> numbers = jdbc.sql("""
                        SELECT account_number FROM account
                        WHERE id IN ('a1000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000101',
                                     'b1000000-0000-4000-8000-000000000007', 'b1000000-0000-4000-8000-000000000115')
                        """)
                .query(String.class)
                .list();
        assertThat(numbers).containsExactlyInAnyOrder("PG-000-01-IN", "PG-000-01-US", "PGM-000-07-IN", "PGM-000-15-US");
    }

    @Test
    void ledgerLinesCannotBeUpdated() {
        assertThatThrownBy(() -> jdbc.sql("UPDATE ledger_entry SET amount_minor = 1 WHERE id = (SELECT min(id) FROM ledger_entry)")
                .update())
                .hasStackTraceContaining("immutable");
    }

    @Test
    void ledgerLinesCannotBeDeleted() {
        assertThatThrownBy(() -> jdbc.sql("DELETE FROM ledger_entry").update())
                .hasStackTraceContaining("immutable");
    }

    @Test
    void anUnbalancedJournalIsRejectedAtCommit() {
        UUID journal = UuidV7.generate();
        assertThatThrownBy(() -> transactions.executeWithoutResult(status -> {
            jdbc.sql("INSERT INTO journal_transaction (id, journal_type, currency) VALUES (:id, 'ADJUSTMENT', 'INR')")
                    .param("id", journal)
                    .update();
            jdbc.sql("""
                            INSERT INTO ledger_entry (journal_id, account_id, direction, amount_minor, currency)
                            VALUES (:journal, :account, 'CREDIT', 999, 'INR')
                            """)
                    .param("journal", journal)
                    .param("account", SANIDHYA_INR)
                    .update();
        })).hasStackTraceContaining("unbalanced");

        Long persisted = jdbc.sql("SELECT count(*) FROM journal_transaction WHERE id = :id")
                .param("id", journal).query(Long.class).single();
        assertThat(persisted).isZero();
    }

    @Test
    void aLineInTheWrongCurrencyIsRejected() {
        UUID journal = UuidV7.generate();
        assertThatThrownBy(() -> transactions.executeWithoutResult(status -> {
            jdbc.sql("INSERT INTO journal_transaction (id, journal_type, currency) VALUES (:id, 'ADJUSTMENT', 'USD')")
                    .param("id", journal)
                    .update();
            jdbc.sql("""
                            INSERT INTO ledger_entry (journal_id, account_id, direction, amount_minor, currency)
                            VALUES (:journal, :account, 'CREDIT', 100, 'USD')
                            """)
                    .param("journal", journal)
                    .param("account", SANIDHYA_INR)
                    .update();
        })).hasStackTraceContaining("does not match account");
    }

    @Test
    void theDatabaseRefusesAnOverdraftEvenWithoutTheApplicationGuard() {
        assertThatThrownBy(() -> jdbc.sql("UPDATE account SET available_minor = -1 WHERE id = :id")
                .param("id", SANIDHYA_INR)
                .update())
                .hasStackTraceContaining("chk_account_available_non_negative");
    }
}
