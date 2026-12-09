-- =====================================================================================================
-- Case service schema: fraud review cases and a hash-chained, append-only audit log.
-- =====================================================================================================

CREATE TABLE fraud_case (
    id              UUID             PRIMARY KEY,
    payment_id      UUID             NOT NULL UNIQUE,
    customer_id     VARCHAR(64)      NOT NULL,
    from_account_id UUID             NOT NULL,
    to_account_id   UUID             NOT NULL,
    amount_minor    BIGINT           NOT NULL CHECK (amount_minor > 0),
    currency        VARCHAR(3)       NOT NULL,
    risk_score      DOUBLE PRECISION,
    reasons         TEXT             NOT NULL DEFAULT '[]',
    rules_triggered TEXT             NOT NULL DEFAULT '[]',
    model_version   VARCHAR(64),
    open_reason     VARCHAR(32)      NOT NULL CHECK (open_reason IN ('RISK_REVIEW', 'FRAUD_SERVICE_UNAVAILABLE')),
    priority        VARCHAR(10)      NOT NULL CHECK (priority IN ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL')),
    status          VARCHAR(12)      NOT NULL CHECK (status IN ('OPEN', 'IN_PROGRESS', 'RESOLVED')),
    assigned_to     VARCHAR(64),
    resolution      VARCHAR(10)      CHECK (resolution IN ('APPROVED', 'DECLINED')),
    decision_note   TEXT,
    decided_by      VARCHAR(64),
    decided_at      TIMESTAMPTZ,
    confirmed_fraud BOOLEAN,
    sla_due_at      TIMESTAMPTZ      NOT NULL,
    version         BIGINT           NOT NULL DEFAULT 0,
    created_at      TIMESTAMPTZ      NOT NULL,
    updated_at      TIMESTAMPTZ      NOT NULL,
    CONSTRAINT chk_case_resolution CHECK (
        (status = 'RESOLVED' AND resolution IS NOT NULL AND decided_by IS NOT NULL AND decided_at IS NOT NULL)
        OR (status <> 'RESOLVED' AND resolution IS NULL))
);

CREATE INDEX idx_case_queue ON fraud_case (status, priority, sla_due_at);
CREATE INDEX idx_case_assignee ON fraud_case (assigned_to, status);
CREATE INDEX idx_case_customer ON fraud_case (customer_id, created_at DESC);

-- Tamper-evident audit log: every row stores the hash of the previous row (a hash chain, like a ledger of
-- decisions). Editing or deleting any historical row breaks the chain, which /api/audit/verify detects.
CREATE TABLE audit_log (
    id          BIGINT      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    actor       VARCHAR(64) NOT NULL,
    action      VARCHAR(48) NOT NULL,
    entity_type VARCHAR(32) NOT NULL,
    entity_id   VARCHAR(64) NOT NULL,
    details     TEXT        NOT NULL,
    occurred_at TIMESTAMPTZ NOT NULL,
    prev_hash   VARCHAR(64) NOT NULL,
    hash        VARCHAR(64) NOT NULL UNIQUE
);

CREATE INDEX idx_audit_entity ON audit_log (entity_type, entity_id, id);

CREATE FUNCTION forbid_audit_mutation() RETURNS trigger
    LANGUAGE plpgsql AS
$$
BEGIN
    RAISE EXCEPTION 'The audit log is append-only (% on %)', TG_OP, TG_TABLE_NAME
        USING ERRCODE = 'insufficient_privilege';
END;
$$;

CREATE TRIGGER trg_audit_immutable
    BEFORE UPDATE OR DELETE ON audit_log
    FOR EACH ROW
EXECUTE FUNCTION forbid_audit_mutation();

CREATE TRIGGER trg_audit_no_truncate
    BEFORE TRUNCATE ON audit_log
    FOR EACH STATEMENT
EXECUTE FUNCTION forbid_audit_mutation();
