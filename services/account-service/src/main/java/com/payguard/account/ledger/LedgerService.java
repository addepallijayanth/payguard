package com.payguard.account.ledger;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.Optional;
import java.util.UUID;

import org.springframework.jdbc.core.RowMapper;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import com.payguard.events.FundsRejected;
import com.payguard.platform.id.UuidV7;
import com.payguard.platform.web.ApiException;

/**
 * Every operation that moves or reserves money.
 *
 * <ul>
 *   <li><b>No overdraft, no lost update:</b> balances change only through single-statement conditional updates
 *       ({@code ... WHERE available_minor >= :amount}). Under concurrency the database serialises the row update;
 *       a payment that no longer fits simply matches zero rows. No read-modify-write, no retry storms on hot
 *       accounts (unlike pure optimistic locking).</li>
 *   <li><b>Idempotent:</b> one hold per payment (unique key) and one journal per payment; repeated commands
 *       return the original outcome.</li>
 *   <li><b>Deadlock-free:</b> when two accounts are updated, they are always locked in UUID order.</li>
 *   <li><b>Balanced:</b> settlements and deposits write a journal with one DEBIT and one CREDIT; a deferred
 *       database trigger rejects any unbalanced journal at commit.</li>
 * </ul>
 */
@Service
public class LedgerService {

    private static final RowMapper<HoldRow> HOLD_ROW = LedgerService::mapHold;

    private final JdbcClient jdbc;

    public LedgerService(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    // ---------------------------------------------------------------------------------------------------- reserve

    public sealed interface ReserveOutcome permits Reserved, Rejected {
    }

    public record Reserved(UUID holdId, long availableAfterMinor, boolean duplicate) implements ReserveOutcome {
    }

    public record Rejected(FundsRejected.Reason reason) implements ReserveOutcome {
    }

    @Transactional
    public ReserveOutcome reserve(UUID paymentId, UUID accountId, long amountMinor, String currency) {
        Optional<HoldRow> existing = findHold(paymentId);
        if (existing.isPresent()) {
            HoldRow hold = existing.get();
            return new Reserved(hold.id(), findAccount(hold.accountId()).map(AccountRow::availableMinor).orElse(0L),
                    true);
        }

        Optional<AccountRow> account = findAccount(accountId);
        if (account.isEmpty()) {
            return new Rejected(FundsRejected.Reason.ACCOUNT_NOT_FOUND);
        }
        if (!"ACTIVE".equals(account.get().status())) {
            return new Rejected(FundsRejected.Reason.ACCOUNT_NOT_ACTIVE);
        }
        if (!account.get().currency().equals(currency)) {
            return new Rejected(FundsRejected.Reason.CURRENCY_MISMATCH);
        }

        Optional<Long> availableAfter = jdbc.sql("""
                        UPDATE account
                        SET available_minor = available_minor - :amount,
                            held_minor      = held_minor + :amount,
                            version         = version + 1,
                            updated_at      = now()
                        WHERE id = :id
                          AND status = 'ACTIVE'
                          AND currency = :currency
                          AND (allow_negative OR available_minor >= :amount)
                        RETURNING available_minor
                        """)
                .param("amount", amountMinor)
                .param("id", accountId)
                .param("currency", currency)
                .query(Long.class)
                .optional();
        if (availableAfter.isEmpty()) {
            return new Rejected(FundsRejected.Reason.INSUFFICIENT_FUNDS);
        }

        UUID holdId = UuidV7.generate();
        jdbc.sql("""
                        INSERT INTO fund_hold (id, account_id, payment_id, amount_minor, currency, status)
                        VALUES (:id, :accountId, :paymentId, :amount, :currency, 'ACTIVE')
                        """)
                .param("id", holdId)
                .param("accountId", accountId)
                .param("paymentId", paymentId)
                .param("amount", amountMinor)
                .param("currency", currency)
                .update();
        return new Reserved(holdId, availableAfter.get(), false);
    }

    // ---------------------------------------------------------------------------------------------------- release

    /**
     * @param holdId      released hold, or null if no hold ever existed
     * @param amountMinor amount returned to the available balance by THIS call (0 if nothing was active)
     * @param changed     whether this call released an active hold
     */
    public record Released(UUID holdId, long amountMinor, String currency, boolean changed) {
    }

    @Transactional
    public Released release(UUID paymentId, UUID accountId) {
        Optional<HoldRow> released = jdbc.sql("""
                        UPDATE fund_hold SET status = 'RELEASED', updated_at = now()
                        WHERE payment_id = :paymentId AND status = 'ACTIVE'
                        RETURNING id, account_id, payment_id, amount_minor, currency, status, created_at, updated_at
                        """)
                .param("paymentId", paymentId)
                .query(HOLD_ROW)
                .optional();
        if (released.isPresent()) {
            HoldRow hold = released.get();
            restoreAvailable(hold.accountId(), hold.amountMinor());
            return new Released(hold.id(), hold.amountMinor(), hold.currency(), true);
        }
        Optional<HoldRow> previous = findHold(paymentId);
        if (previous.isPresent()) {
            return new Released(previous.get().id(), 0L, previous.get().currency(), false);
        }
        String currency = findAccount(accountId).map(AccountRow::currency).orElse("XXX");
        return new Released(null, 0L, currency, false);
    }

    // ----------------------------------------------------------------------------------------------------- settle

    public sealed interface SettleOutcome permits Settled, SettlementFailed {
    }

    public record Settled(UUID journalId, boolean duplicate) implements SettleOutcome {
    }

    public record SettlementFailed(String reason) implements SettleOutcome {
    }

    @Transactional
    public SettleOutcome settle(UUID paymentId, UUID fromAccountId, UUID toAccountId, long amountMinor,
                                String currency, String description) {
        Optional<UUID> existingJournal = jdbc.sql("SELECT id FROM journal_transaction WHERE payment_id = :paymentId")
                .param("paymentId", paymentId)
                .query(UUID.class)
                .optional();
        if (existingJournal.isPresent()) {
            return new Settled(existingJournal.get(), true);
        }

        Optional<HoldRow> holdLookup = findHold(paymentId);
        if (holdLookup.isEmpty() || !"ACTIVE".equals(holdLookup.get().status())) {
            return new SettlementFailed("HOLD_NOT_ACTIVE");
        }
        HoldRow hold = holdLookup.get();
        if (hold.amountMinor() != amountMinor || !hold.currency().equals(currency)
                || !hold.accountId().equals(fromAccountId)) {
            release(paymentId, fromAccountId);
            return new SettlementFailed("HOLD_MISMATCH");
        }

        Optional<AccountRow> payee = findAccount(toAccountId);
        if (payee.isEmpty() || "CLOSED".equals(payee.get().status()) || !payee.get().currency().equals(currency)) {
            release(paymentId, fromAccountId);
            return new SettlementFailed("PAYEE_ACCOUNT_UNAVAILABLE");
        }

        int settled = jdbc.sql("""
                        UPDATE fund_hold SET status = 'SETTLED', updated_at = now()
                        WHERE id = :id AND status = 'ACTIVE'
                        """)
                .param("id", hold.id())
                .update();
        if (settled != 1) {
            return new SettlementFailed("HOLD_NOT_ACTIVE");
        }

        Runnable debitPayer = () -> consumeHeld(fromAccountId, amountMinor);
        Runnable creditPayee = () -> credit(toAccountId, amountMinor);
        inLockOrder(fromAccountId, debitPayer, toAccountId, creditPayee);

        UUID journalId = UuidV7.generate();
        insertJournal(journalId, paymentId, "PAYMENT", currency, description, "system");
        insertEntry(journalId, fromAccountId, "DEBIT", amountMinor, currency);
        insertEntry(journalId, toAccountId, "CREDIT", amountMinor, currency);
        return new Settled(journalId, false);
    }

    // ---------------------------------------------------------------------------------------------------- deposit

    /** Admin top-up: DEBIT the SYSTEM funding account of the same currency, CREDIT the target account. */
    @Transactional
    public UUID deposit(UUID accountId, long amountMinor, String reference, String actor) {
        AccountRow target = findAccount(accountId).orElseThrow(() -> ApiException.notFound("Account not found"));
        if ("SYSTEM".equals(target.type())) {
            throw ApiException.badRequest("INVALID_ACCOUNT", "Deposits into SYSTEM accounts are not allowed");
        }
        if (!"ACTIVE".equals(target.status())) {
            throw ApiException.conflict("ACCOUNT_NOT_ACTIVE", "The account is not active");
        }
        UUID funding = jdbc.sql("""
                        SELECT id FROM account
                        WHERE account_type = 'SYSTEM' AND currency = :currency
                        ORDER BY created_at LIMIT 1
                        """)
                .param("currency", target.currency())
                .query(UUID.class)
                .optional()
                .orElseThrow(() -> ApiException.unavailable("NO_FUNDING_ACCOUNT",
                        "No funding account for " + target.currency()));

        inLockOrder(funding, () -> debitAvailable(funding, amountMinor), accountId, () -> credit(accountId, amountMinor));

        UUID journalId = UuidV7.generate();
        String description = reference == null || reference.isBlank() ? "Deposit" : "Deposit: " + reference;
        insertJournal(journalId, null, "DEPOSIT", target.currency(), description, actor);
        insertEntry(journalId, funding, "DEBIT", amountMinor, target.currency());
        insertEntry(journalId, accountId, "CREDIT", amountMinor, target.currency());
        return journalId;
    }

    // ---------------------------------------------------------------------------------------------------- helpers

    private static void inLockOrder(UUID first, Runnable firstUpdate, UUID second, Runnable secondUpdate) {
        if (first.compareTo(second) <= 0) {
            firstUpdate.run();
            secondUpdate.run();
        } else {
            secondUpdate.run();
            firstUpdate.run();
        }
    }

    private void restoreAvailable(UUID accountId, long amountMinor) {
        int rows = jdbc.sql("""
                        UPDATE account
                        SET available_minor = available_minor + :amount,
                            held_minor      = held_minor - :amount,
                            version         = version + 1,
                            updated_at      = now()
                        WHERE id = :id AND held_minor >= :amount
                        """)
                .param("amount", amountMinor)
                .param("id", accountId)
                .update();
        requireOneRow(rows, "release hold on", accountId);
    }

    private void consumeHeld(UUID accountId, long amountMinor) {
        int rows = jdbc.sql("""
                        UPDATE account
                        SET held_minor = held_minor - :amount, version = version + 1, updated_at = now()
                        WHERE id = :id AND held_minor >= :amount
                        """)
                .param("amount", amountMinor)
                .param("id", accountId)
                .update();
        requireOneRow(rows, "debit held balance of", accountId);
    }

    private void credit(UUID accountId, long amountMinor) {
        int rows = jdbc.sql("""
                        UPDATE account
                        SET available_minor = available_minor + :amount, version = version + 1, updated_at = now()
                        WHERE id = :id
                        """)
                .param("amount", amountMinor)
                .param("id", accountId)
                .update();
        requireOneRow(rows, "credit", accountId);
    }

    private void debitAvailable(UUID accountId, long amountMinor) {
        int rows = jdbc.sql("""
                        UPDATE account
                        SET available_minor = available_minor - :amount, version = version + 1, updated_at = now()
                        WHERE id = :id AND (allow_negative OR available_minor >= :amount)
                        """)
                .param("amount", amountMinor)
                .param("id", accountId)
                .update();
        requireOneRow(rows, "debit", accountId);
    }

    private void insertJournal(UUID journalId, UUID paymentId, String type, String currency, String description,
                               String actor) {
        jdbc.sql("""
                        INSERT INTO journal_transaction (id, payment_id, journal_type, currency, description, created_by)
                        VALUES (:id, :paymentId, :type, :currency, :description, :actor)
                        """)
                .param("id", journalId)
                .param("paymentId", paymentId)
                .param("type", type)
                .param("currency", currency)
                .param("description", truncate(description, 200))
                .param("actor", actor)
                .update();
    }

    private void insertEntry(UUID journalId, UUID accountId, String direction, long amountMinor, String currency) {
        jdbc.sql("""
                        INSERT INTO ledger_entry (journal_id, account_id, direction, amount_minor, currency)
                        VALUES (:journalId, :accountId, :direction, :amount, :currency)
                        """)
                .param("journalId", journalId)
                .param("accountId", accountId)
                .param("direction", direction)
                .param("amount", amountMinor)
                .param("currency", currency)
                .update();
    }

    Optional<HoldRow> findHold(UUID paymentId) {
        return jdbc.sql("""
                        SELECT id, account_id, payment_id, amount_minor, currency, status, created_at, updated_at
                        FROM fund_hold WHERE payment_id = :paymentId
                        """)
                .param("paymentId", paymentId)
                .query(HOLD_ROW)
                .optional();
    }

    Optional<AccountRow> findAccount(UUID accountId) {
        return jdbc.sql("""
                        SELECT id, account_type, currency, status, available_minor, held_minor
                        FROM account WHERE id = :id
                        """)
                .param("id", accountId)
                .query((rs, rowNum) -> new AccountRow(
                        rs.getObject("id", UUID.class),
                        rs.getString("account_type"),
                        rs.getString("currency"),
                        rs.getString("status"),
                        rs.getLong("available_minor"),
                        rs.getLong("held_minor")))
                .optional();
    }

    private static HoldRow mapHold(ResultSet rs, int rowNum) throws SQLException {
        return new HoldRow(
                rs.getObject("id", UUID.class),
                rs.getObject("account_id", UUID.class),
                rs.getObject("payment_id", UUID.class),
                rs.getLong("amount_minor"),
                rs.getString("currency"),
                rs.getString("status"),
                rs.getTimestamp("created_at").toInstant(),
                rs.getTimestamp("updated_at").toInstant());
    }

    private static void requireOneRow(int rows, String operation, UUID accountId) {
        if (rows != 1) {
            // A violated invariant: roll back the whole transaction. The Kafka error handler retries, then DLTs.
            throw new IllegalStateException("Could not " + operation + " account " + accountId);
        }
    }

    private static String truncate(String value, int max) {
        return value == null || value.length() <= max ? value : value.substring(0, max);
    }

    record AccountRow(UUID id, String type, String currency, String status, long availableMinor, long heldMinor) {
    }

    record HoldRow(UUID id, UUID accountId, UUID paymentId, long amountMinor, String currency, String status,
                   java.time.Instant createdAt, java.time.Instant updatedAt) {
    }
}
