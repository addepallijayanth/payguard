package com.payguard.account.ledger;

import java.util.List;
import java.util.UUID;

import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import com.payguard.account.api.dto.HoldResponse;
import com.payguard.account.api.dto.LedgerEntryResponse;
import com.payguard.platform.money.Money;
import com.payguard.platform.web.PageResponse;

/** Read side of the ledger (plain SQL projections; the write side never goes through JPA). */
@Service
@Transactional(readOnly = true)
public class LedgerQueryService {

    private final JdbcClient jdbc;

    public LedgerQueryService(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    public PageResponse<LedgerEntryResponse> entries(UUID accountId, int page, int size) {
        long total = jdbc.sql("SELECT count(*) FROM ledger_entry WHERE account_id = :accountId")
                .param("accountId", accountId)
                .query(Long.class)
                .single();
        List<LedgerEntryResponse> content = jdbc.sql("""
                        SELECT e.id, e.journal_id, j.payment_id, j.journal_type, e.direction, e.amount_minor,
                               e.currency, j.description, e.created_at
                        FROM ledger_entry e
                        JOIN journal_transaction j ON j.id = e.journal_id
                        WHERE e.account_id = :accountId
                        ORDER BY e.id DESC
                        LIMIT :limit OFFSET :offset
                        """)
                .param("accountId", accountId)
                .param("limit", size)
                .param("offset", (long) page * size)
                .query((rs, rowNum) -> new LedgerEntryResponse(
                        rs.getLong("id"),
                        rs.getObject("journal_id", UUID.class),
                        rs.getObject("payment_id", UUID.class),
                        rs.getString("journal_type"),
                        rs.getString("direction"),
                        rs.getLong("amount_minor"),
                        Money.format(rs.getLong("amount_minor"), rs.getString("currency")),
                        rs.getString("currency"),
                        rs.getString("description"),
                        rs.getTimestamp("created_at").toInstant()))
                .list();
        return PageResponse.of(content, page, size, total);
    }

    public List<HoldResponse> holds(UUID accountId) {
        return jdbc.sql("""
                        SELECT id, payment_id, amount_minor, currency, status, created_at, updated_at
                        FROM fund_hold
                        WHERE account_id = :accountId
                        ORDER BY created_at DESC
                        LIMIT 100
                        """)
                .param("accountId", accountId)
                .query((rs, rowNum) -> new HoldResponse(
                        rs.getObject("id", UUID.class),
                        rs.getObject("payment_id", UUID.class),
                        rs.getLong("amount_minor"),
                        Money.format(rs.getLong("amount_minor"), rs.getString("currency")),
                        rs.getString("currency"),
                        rs.getString("status"),
                        rs.getTimestamp("created_at").toInstant(),
                        rs.getTimestamp("updated_at").toInstant()))
                .list();
    }
}
