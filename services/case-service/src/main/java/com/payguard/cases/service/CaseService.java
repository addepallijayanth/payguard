package com.payguard.cases.service;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import com.payguard.cases.api.dto.CaseResponse;
import com.payguard.cases.api.dto.CaseStats;
import com.payguard.cases.audit.AuditService;
import com.payguard.cases.domain.CasePriority;
import com.payguard.cases.domain.CaseStatus;
import com.payguard.cases.domain.FraudCase;
import com.payguard.cases.repository.FraudCaseRepository;
import com.payguard.events.CaseResolved;
import com.payguard.events.EventTypes;
import com.payguard.events.RiskReason;
import com.payguard.events.Topics;
import com.payguard.platform.money.Money;
import com.payguard.platform.outbox.OutboxPublisher;
import com.payguard.platform.security.CurrentUser;
import com.payguard.platform.web.ApiException;
import com.payguard.platform.web.PageResponse;

import io.micrometer.core.instrument.Gauge;
import io.micrometer.core.instrument.MeterRegistry;
import tools.jackson.core.JacksonException;
import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.json.JsonMapper;

/**
 * Analyst workflow. Every decision writes three things in one transaction: the case update, a hash-chained audit
 * entry, and a {@code CaseResolved} event (outbox) that resumes the payment saga.
 */
@Service
public class CaseService {

    private static final TypeReference<List<RiskReason>> REASONS = new TypeReference<>() {
    };
    private static final TypeReference<List<String>> STRINGS = new TypeReference<>() {
    };

    private final FraudCaseRepository cases;
    private final AuditService audit;
    private final OutboxPublisher outbox;
    private final JdbcClient jdbc;
    private final JsonMapper mapper;
    private final MeterRegistry meters;

    public CaseService(FraudCaseRepository cases, AuditService audit, OutboxPublisher outbox, JdbcClient jdbc,
                       JsonMapper mapper, MeterRegistry meters) {
        this.cases = cases;
        this.audit = audit;
        this.outbox = outbox;
        this.jdbc = jdbc;
        this.mapper = mapper;
        this.meters = meters;
        Gauge.builder("payguard.cases.open", this, CaseService::openCount)
                .description("Cases waiting for a decision")
                .register(meters);
    }

    @Transactional(readOnly = true)
    public CaseResponse get(UUID id) {
        return toResponse(cases.findById(id).orElseThrow(() -> ApiException.notFound("Case not found")));
    }

    @Transactional(readOnly = true)
    public CaseResponse byPayment(UUID paymentId) {
        return toResponse(cases.findByPaymentId(paymentId)
                .orElseThrow(() -> ApiException.notFound("No case for this payment")));
    }

    @Transactional(readOnly = true)
    public PageResponse<CaseResponse> search(CaseStatus status, CasePriority priority, String assignee, int page,
                                             int size) {
        StringBuilder where = new StringBuilder(" WHERE 1 = 1");
        Map<String, Object> params = new LinkedHashMap<>();
        if (status != null) {
            where.append(" AND status = :status");
            params.put("status", status.name());
        }
        if (priority != null) {
            where.append(" AND priority = :priority");
            params.put("priority", priority.name());
        }
        if (assignee != null && !assignee.isBlank()) {
            where.append(" AND assigned_to = :assignee");
            params.put("assignee", assignee);
        }
        long total = jdbc.sql("SELECT count(*) FROM fraud_case" + where).params(params).query(Long.class).single();
        params.put("limit", size);
        params.put("offset", (long) page * size);
        List<CaseResponse> content = jdbc.sql("SELECT * FROM fraud_case" + where + " " + """
                         ORDER BY CASE status WHEN 'RESOLVED' THEN 1 ELSE 0 END,
                                  CASE priority WHEN 'CRITICAL' THEN 0 WHEN 'HIGH' THEN 1 WHEN 'MEDIUM' THEN 2 ELSE 3 END,
                                  sla_due_at
                         LIMIT :limit OFFSET :offset""")
                .params(params)
                .query(this::mapRow)
                .list();
        return PageResponse.of(content, page, size, total);
    }

    @Transactional
    public CaseResponse assign(UUID id, String assignee) {
        FraudCase fraudCase = load(id);
        String analyst = assignee == null || assignee.isBlank() ? CurrentUser.username() : assignee;
        try {
            fraudCase.assignTo(analyst);
        } catch (IllegalStateException e) {
            throw ApiException.conflict("CASE_ALREADY_RESOLVED", e.getMessage());
        }
        audit.append(CurrentUser.username(), "CASE_ASSIGNED", "CASE", id.toString(), Map.of("assignee", analyst));
        return toResponse(fraudCase);
    }

    @Transactional
    public CaseResponse decide(UUID id, boolean approve, String note, boolean confirmedFraud) {
        FraudCase fraudCase = load(id);
        String analyst = CurrentUser.username();
        try {
            fraudCase.resolve(approve, analyst, note, confirmedFraud);
        } catch (IllegalStateException e) {
            throw ApiException.conflict("CASE_ALREADY_RESOLVED", e.getMessage());
        }
        CaseResolved.Resolution resolution = approve ? CaseResolved.Resolution.APPROVED
                : CaseResolved.Resolution.DECLINED;

        Map<String, Object> details = new LinkedHashMap<>();
        details.put("paymentId", fraudCase.getPaymentId().toString());
        details.put("resolution", resolution.name());
        details.put("confirmedFraud", confirmedFraud);
        details.put("note", note);
        details.put("riskScore", fraudCase.getRiskScore());
        audit.append(analyst, approve ? "CASE_APPROVED" : "CASE_DECLINED", "CASE", id.toString(), details);

        String paymentId = fraudCase.getPaymentId().toString();
        outbox.publish(Topics.CASE_EVENTS, paymentId, EventTypes.CASE_RESOLVED, paymentId, paymentId, null,
                new CaseResolved(id, fraudCase.getPaymentId(), resolution, analyst, note, confirmedFraud));
        meters.counter("payguard.cases.resolved", "resolution", resolution.name()).increment();
        return toResponse(fraudCase);
    }

    @Transactional(readOnly = true)
    public CaseStats stats() {
        Map<String, Object> row = jdbc.sql("""
                        SELECT count(*) FILTER (WHERE status = 'OPEN')                                    AS open,
                               count(*) FILTER (WHERE status = 'IN_PROGRESS')                             AS in_progress,
                               count(*) FILTER (WHERE status = 'RESOLVED' AND decided_at >= date_trunc('day', now()))
                                                                                                          AS resolved_today,
                               count(*) FILTER (WHERE status <> 'RESOLVED' AND sla_due_at < now())        AS sla_breached,
                               avg(EXTRACT(EPOCH FROM (decided_at - created_at)) / 60.0)
                                   FILTER (WHERE status = 'RESOLVED')                                     AS avg_minutes
                        FROM fraud_case
                        """)
                .query()
                .singleRow();
        Map<String, Long> byPriority = new LinkedHashMap<>();
        for (CasePriority p : CasePriority.values()) {
            byPriority.put(p.name(), 0L);
        }
        jdbc.sql("SELECT priority, count(*) AS n FROM fraud_case WHERE status <> 'RESOLVED' GROUP BY priority")
                .query((rs, rowNum) -> byPriority.put(rs.getString("priority"), rs.getLong("n")))
                .list();
        Object avg = row.get("avg_minutes");
        return new CaseStats(
                number(row.get("open")),
                number(row.get("in_progress")),
                number(row.get("resolved_today")),
                number(row.get("sla_breached")),
                avg == null ? null : Math.round(((Number) avg).doubleValue() * 10d) / 10d,
                byPriority);
    }

    private FraudCase load(UUID id) {
        return cases.findById(id).orElseThrow(() -> ApiException.notFound("Case not found"));
    }

    double openCount() {
        try {
            Long n = jdbc.sql("SELECT count(*) FROM fraud_case WHERE status <> 'RESOLVED'").query(Long.class).single();
            return n == null ? 0 : n;
        } catch (RuntimeException e) {
            return Double.NaN;
        }
    }

    private CaseResponse toResponse(FraudCase c) {
        return new CaseResponse(c.getId(), c.getPaymentId(), c.getCustomerId(), c.getFromAccountId(),
                c.getToAccountId(), c.getAmountMinor(), Money.format(c.getAmountMinor(), c.getCurrency()),
                c.getCurrency(), c.getRiskScore(), reasons(c.getReasonsJson()), strings(c.getRulesJson()),
                c.getModelVersion(), c.getOpenReason(), c.getPriority().name(), c.getStatus().name(),
                c.getAssignedTo(), c.getResolution(), c.getDecisionNote(), c.getDecidedBy(), c.getDecidedAt(),
                c.getConfirmedFraud(), c.getSlaDueAt(), c.isSlaBreached(), c.getCreatedAt(), c.getUpdatedAt(),
                c.getVersion());
    }

    private CaseResponse mapRow(ResultSet rs, int rowNum) throws SQLException {
        String status = rs.getString("status");
        java.time.Instant slaDueAt = rs.getTimestamp("sla_due_at").toInstant();
        java.sql.Timestamp decidedAt = rs.getTimestamp("decided_at");
        return new CaseResponse(
                rs.getObject("id", UUID.class),
                rs.getObject("payment_id", UUID.class),
                rs.getString("customer_id"),
                rs.getObject("from_account_id", UUID.class),
                rs.getObject("to_account_id", UUID.class),
                rs.getLong("amount_minor"),
                Money.format(rs.getLong("amount_minor"), rs.getString("currency")),
                rs.getString("currency"),
                (Double) rs.getObject("risk_score"),
                reasons(rs.getString("reasons")),
                strings(rs.getString("rules_triggered")),
                rs.getString("model_version"),
                rs.getString("open_reason"),
                rs.getString("priority"),
                status,
                rs.getString("assigned_to"),
                rs.getString("resolution"),
                rs.getString("decision_note"),
                rs.getString("decided_by"),
                decidedAt == null ? null : decidedAt.toInstant(),
                (Boolean) rs.getObject("confirmed_fraud"),
                slaDueAt,
                !"RESOLVED".equals(status) && java.time.Instant.now().isAfter(slaDueAt),
                rs.getTimestamp("created_at").toInstant(),
                rs.getTimestamp("updated_at").toInstant(),
                rs.getLong("version"));
    }

    private List<RiskReason> reasons(String json) {
        try {
            return json == null ? List.of() : mapper.readValue(json, REASONS);
        } catch (JacksonException e) {
            return List.of();
        }
    }

    private List<String> strings(String json) {
        try {
            return json == null ? List.of() : mapper.readValue(json, STRINGS);
        } catch (JacksonException e) {
            return List.of();
        }
    }

    private static long number(Object value) {
        return value == null ? 0L : ((Number) value).longValue();
    }
}
