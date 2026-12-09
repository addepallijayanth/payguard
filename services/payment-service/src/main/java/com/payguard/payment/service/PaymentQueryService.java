package com.payguard.payment.service;

import java.sql.Timestamp;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import com.payguard.payment.api.dto.PaymentResponse;
import com.payguard.payment.api.dto.PaymentStats;
import com.payguard.payment.config.JsonCodec;
import com.payguard.payment.domain.Payment;
import com.payguard.payment.domain.PaymentStatus;
import com.payguard.payment.repository.PaymentRepository;
import com.payguard.payment.repository.PaymentStatusChangeRepository;
import com.payguard.platform.money.Money;
import com.payguard.platform.security.CurrentUser;
import com.payguard.platform.web.ApiException;
import com.payguard.platform.web.PageResponse;

/** Read side: single payment (with timeline), filtered lists and dashboard KPIs. */
@Service
@Transactional(readOnly = true)
public class PaymentQueryService {

    private final PaymentRepository payments;
    private final PaymentStatusChangeRepository history;
    private final PaymentMapper mapper;
    private final JsonCodec json;
    private final JdbcClient jdbc;

    public PaymentQueryService(PaymentRepository payments, PaymentStatusChangeRepository history,
                               PaymentMapper mapper, JsonCodec json, JdbcClient jdbc) {
        this.payments = payments;
        this.history = history;
        this.mapper = mapper;
        this.json = json;
        this.jdbc = jdbc;
    }

    public PaymentResponse get(UUID id) {
        Payment payment = payments.findById(id).orElseThrow(() -> ApiException.notFound("Payment not found"));
        if (!CurrentUser.isStaff() && !payment.isOwnedBy(CurrentUser.username())) {
            throw ApiException.notFound("Payment not found");
        }
        return mapper.toResponse(payment, history.findByPaymentIdOrderByOccurredAtAsc(id));
    }

    public PageResponse<PaymentResponse> list(UUID accountId, PaymentStatus status, String customerId, int page,
                                              int size) {
        StringBuilder where = new StringBuilder(" WHERE 1 = 1");
        Map<String, Object> params = new LinkedHashMap<>();
        if (!CurrentUser.isStaff()) {
            where.append(" AND customer_id = :customer");
            params.put("customer", CurrentUser.username());
        } else if (customerId != null && !customerId.isBlank()) {
            where.append(" AND customer_id = :customer");
            params.put("customer", customerId);
        }
        if (accountId != null) {
            where.append(" AND (from_account_id = :account OR to_account_id = :account)");
            params.put("account", accountId);
        }
        if (status != null) {
            where.append(" AND status = :status");
            params.put("status", status.name());
        }

        long total = jdbc.sql("SELECT count(*) FROM payment" + where).params(params).query(Long.class).single();
        Map<String, Object> pageParams = new LinkedHashMap<>(params);
        pageParams.put("limit", size);
        pageParams.put("offset", (long) page * size);
        List<PaymentResponse> content = jdbc.sql("""
                        SELECT id, customer_id, from_account_id, to_account_id, amount_minor, currency, description,
                               channel, merchant_category, status, failure_reason, risk_score, decision,
                               decision_reasons, rules_triggered, model_version, case_id, created_at, updated_at
                        FROM payment""" + where + " ORDER BY created_at DESC LIMIT :limit OFFSET :offset")
                .params(pageParams)
                .query((rs, rowNum) -> new PaymentResponse(
                        rs.getObject("id", UUID.class),
                        rs.getString("customer_id"),
                        rs.getObject("from_account_id", UUID.class),
                        rs.getObject("to_account_id", UUID.class),
                        rs.getLong("amount_minor"),
                        Money.format(rs.getLong("amount_minor"), rs.getString("currency")),
                        rs.getString("currency"),
                        rs.getString("description"),
                        rs.getString("channel"),
                        rs.getString("merchant_category"),
                        rs.getString("status"),
                        rs.getString("failure_reason"),
                        (Double) rs.getObject("risk_score"),
                        rs.getString("decision"),
                        json.reasons(rs.getString("decision_reasons")),
                        json.strings(rs.getString("rules_triggered")),
                        rs.getString("model_version"),
                        rs.getObject("case_id", UUID.class),
                        rs.getTimestamp("created_at").toInstant(),
                        rs.getTimestamp("updated_at").toInstant(),
                        List.of()))
                .list();
        return PageResponse.of(content, page, size, total);
    }

    public PaymentStats stats(int windowMinutes) {
        int minutes = Math.clamp(windowMinutes, 1, 24 * 60);
        Timestamp since = Timestamp.from(Instant.now().minus(minutes, ChronoUnit.MINUTES));
        Timestamp lastMinute = Timestamp.from(Instant.now().minus(1, ChronoUnit.MINUTES));

        Map<String, Object> row = jdbc.sql("""
                        SELECT count(*)                                                          AS total,
                               count(*) FILTER (WHERE status IN ('PENDING','FUNDS_RESERVED','APPROVED')) AS pending,
                               count(*) FILTER (WHERE status = 'IN_REVIEW')                      AS in_review,
                               count(*) FILTER (WHERE status = 'COMPLETED')                      AS completed,
                               count(*) FILTER (WHERE status = 'DECLINED')                       AS declined,
                               count(*) FILTER (WHERE status = 'FAILED')                         AS failed,
                               avg(risk_score)                                                   AS avg_risk,
                               count(*) FILTER (WHERE created_at >= :lastMinute)                 AS last_minute
                        FROM payment
                        WHERE created_at >= :since
                        """)
                .param("since", since)
                .param("lastMinute", lastMinute)
                .query()
                .singleRow();

        Map<String, PaymentStats.Volume> volume = new LinkedHashMap<>();
        jdbc.sql("""
                        SELECT currency, sum(amount_minor) AS volume
                        FROM payment
                        WHERE status = 'COMPLETED' AND created_at >= :since
                        GROUP BY currency
                        ORDER BY currency
                        """)
                .param("since", since)
                .query((rs, rowNum) -> {
                    String currency = rs.getString("currency");
                    long minor = rs.getLong("volume");
                    volume.put(currency, new PaymentStats.Volume(minor, Money.format(minor, currency)));
                    return currency;
                })
                .list();

        long total = number(row.get("total"));
        long inReview = number(row.get("in_review"));
        long completed = number(row.get("completed"));
        long declined = number(row.get("declined"));
        Object avgRisk = row.get("avg_risk");
        return new PaymentStats(
                minutes,
                total,
                number(row.get("pending")),
                inReview,
                completed,
                declined,
                number(row.get("failed")),
                ratio(completed, total),
                ratio(declined, total),
                ratio(inReview, total),
                avgRisk == null ? null : Math.round(((Number) avgRisk).doubleValue() * 10_000d) / 10_000d,
                Math.round(number(row.get("last_minute")) / 60d * 100d) / 100d,
                volume);
    }

    private static long number(Object value) {
        return value == null ? 0L : ((Number) value).longValue();
    }

    private static double ratio(long part, long total) {
        return total == 0 ? 0d : Math.round((double) part / total * 10_000d) / 10_000d;
    }
}
