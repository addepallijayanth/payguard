package com.payguard.cases.audit;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicLong;
import java.util.concurrent.atomic.AtomicReference;

import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import com.payguard.platform.web.PageResponse;

import tools.jackson.core.JacksonException;
import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.json.JsonMapper;

/**
 * Append-only, hash-chained audit log. {@code hash = SHA-256(prevHash | actor | action | entity | details | time)}.
 * Appends are serialised with a transaction-scoped advisory lock so the chain never forks; database triggers
 * forbid UPDATE/DELETE/TRUNCATE, and {@link #verify()} recomputes the chain to prove nothing was altered.
 */
@Service
public class AuditService {

    static final String GENESIS = "0".repeat(64);
    private static final long CHAIN_LOCK = 727_274L;
    private static final TypeReference<Map<String, Object>> MAP = new TypeReference<>() {
    };

    private final JdbcClient jdbc;
    private final JsonMapper mapper;

    public AuditService(JdbcClient jdbc, JsonMapper mapper) {
        this.jdbc = jdbc;
        this.mapper = mapper;
    }

    /** Appends an entry inside the caller's transaction (the business change and its audit commit together). */
    @Transactional(propagation = Propagation.MANDATORY)
    public void append(String actor, String action, String entityType, String entityId, Map<String, ?> details) {
        jdbc.sql("SELECT pg_advisory_xact_lock(:lock)").param("lock", CHAIN_LOCK).query().singleRow();
        String prevHash = jdbc.sql("SELECT hash FROM audit_log ORDER BY id DESC LIMIT 1")
                .query(String.class)
                .optional()
                .orElse(GENESIS);
        String detailsJson = toJson(details);
        Instant occurredAt = Instant.now().truncatedTo(ChronoUnit.MICROS); // PostgreSQL precision
        String hash = hash(prevHash, actor, action, entityType, entityId, detailsJson, occurredAt);
        jdbc.sql("""
                        INSERT INTO audit_log (actor, action, entity_type, entity_id, details, occurred_at, prev_hash, hash)
                        VALUES (:actor, :action, :entityType, :entityId, :details, :occurredAt, :prevHash, :hash)
                        """)
                .param("actor", actor)
                .param("action", action)
                .param("entityType", entityType)
                .param("entityId", entityId)
                .param("details", detailsJson)
                .param("occurredAt", Timestamp.from(occurredAt))
                .param("prevHash", prevHash)
                .param("hash", hash)
                .update();
    }

    @Transactional(readOnly = true)
    public List<AuditEntry> forEntity(String entityType, String entityId) {
        return jdbc.sql("""
                        SELECT id, actor, action, entity_type, entity_id, details, occurred_at, prev_hash, hash
                        FROM audit_log
                        WHERE entity_type = :entityType AND entity_id = :entityId
                        ORDER BY id
                        """)
                .param("entityType", entityType)
                .param("entityId", entityId)
                .query(this::map)
                .list();
    }

    @Transactional(readOnly = true)
    public PageResponse<AuditEntry> search(String entityId, int page, int size) {
        boolean filtered = entityId != null && !entityId.isBlank();
        String where = filtered ? " WHERE entity_id = :entityId" : "";
        Map<String, Object> params = new LinkedHashMap<>();
        if (filtered) {
            params.put("entityId", entityId);
        }
        long total = jdbc.sql("SELECT count(*) FROM audit_log" + where).params(params).query(Long.class).single();
        params.put("limit", size);
        params.put("offset", (long) page * size);
        List<AuditEntry> content = jdbc.sql("""
                        SELECT id, actor, action, entity_type, entity_id, details, occurred_at, prev_hash, hash
                        FROM audit_log""" + where + " ORDER BY id DESC LIMIT :limit OFFSET :offset")
                .params(params)
                .query(this::map)
                .list();
        return PageResponse.of(content, page, size, total);
    }

    /** Walks the whole chain and recomputes every hash. */
    @Transactional(readOnly = true)
    public AuditVerifyResult verify() {
        AtomicReference<String> expectedPrev = new AtomicReference<>(GENESIS);
        AtomicLong checked = new AtomicLong();
        AtomicReference<Long> firstInvalid = new AtomicReference<>();
        jdbc.sql("""
                        SELECT id, actor, action, entity_type, entity_id, details, occurred_at, prev_hash, hash
                        FROM audit_log ORDER BY id
                        """)
                .query(rs -> {
                    if (firstInvalid.get() != null) {
                        return;
                    }
                    long id = rs.getLong("id");
                    String prevHash = rs.getString("prev_hash");
                    String recomputed = hash(prevHash, rs.getString("actor"), rs.getString("action"),
                            rs.getString("entity_type"), rs.getString("entity_id"), rs.getString("details"),
                            rs.getTimestamp("occurred_at").toInstant());
                    if (!prevHash.equals(expectedPrev.get()) || !recomputed.equals(rs.getString("hash"))) {
                        firstInvalid.set(id);
                        return;
                    }
                    expectedPrev.set(rs.getString("hash"));
                    checked.incrementAndGet();
                });
        return new AuditVerifyResult(firstInvalid.get() == null, checked.get(), firstInvalid.get(), Instant.now());
    }

    static String hash(String prevHash, String actor, String action, String entityType, String entityId,
                       String detailsJson, Instant occurredAt) {
        String material = String.join("|", prevHash, actor, action, entityType, entityId, detailsJson,
                occurredAt.toString());
        try {
            MessageDigest sha256 = MessageDigest.getInstance("SHA-256");
            return HexFormat.of().formatHex(sha256.digest(material.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException("SHA-256 unavailable", e);
        }
    }

    private AuditEntry map(ResultSet rs, int rowNum) throws SQLException {
        return new AuditEntry(
                rs.getLong("id"),
                rs.getString("actor"),
                rs.getString("action"),
                rs.getString("entity_type"),
                rs.getString("entity_id"),
                fromJson(rs.getString("details")),
                rs.getTimestamp("occurred_at").toInstant(),
                rs.getString("prev_hash"),
                rs.getString("hash"));
    }

    private String toJson(Map<String, ?> details) {
        try {
            return mapper.writeValueAsString(details == null ? Map.of() : new LinkedHashMap<>(details));
        } catch (JacksonException e) {
            throw new IllegalStateException("Could not serialise audit details", e);
        }
    }

    private Map<String, Object> fromJson(String json) {
        try {
            return mapper.readValue(json, MAP);
        } catch (JacksonException e) {
            return Map.of("raw", json);
        }
    }
}
