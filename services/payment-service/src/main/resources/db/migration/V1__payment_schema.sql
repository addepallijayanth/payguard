-- =====================================================================================================
-- Payment service schema: payments (aggregate + saga state), status history and idempotency records.
-- =====================================================================================================

CREATE TABLE payment (
    id                UUID             PRIMARY KEY,
    customer_id       VARCHAR(64)      NOT NULL,
    from_account_id   UUID             NOT NULL,
    to_account_id     UUID             NOT NULL,
    amount_minor      BIGINT           NOT NULL CHECK (amount_minor > 0),
    currency          VARCHAR(3)       NOT NULL,
    description       VARCHAR(140),
    channel           VARCHAR(16)      NOT NULL CHECK (channel IN ('WEB', 'MOBILE', 'API', 'CARD')),
    device_id         VARCHAR(64),
    ip_address        VARCHAR(45),
    country           VARCHAR(2),
    merchant_category VARCHAR(4),
    status            VARCHAR(20)      NOT NULL CHECK (status IN
                          ('PENDING', 'FUNDS_RESERVED', 'IN_REVIEW', 'APPROVED', 'COMPLETED', 'DECLINED', 'FAILED')),
    failure_reason    VARCHAR(100),
    risk_score        DOUBLE PRECISION CHECK (risk_score IS NULL OR (risk_score >= 0 AND risk_score <= 1)),
    decision          VARCHAR(10),
    decision_reasons  TEXT,
    rules_triggered   TEXT,
    model_version     VARCHAR(64),
    hold_id           UUID,
    case_id           UUID,
    hold_released     BOOLEAN          NOT NULL DEFAULT FALSE,
    saga_deadline_at  TIMESTAMPTZ,
    settle_attempts   INT              NOT NULL DEFAULT 0,
    version           BIGINT           NOT NULL DEFAULT 0,
    created_at        TIMESTAMPTZ      NOT NULL,
    updated_at        TIMESTAMPTZ      NOT NULL,
    CONSTRAINT chk_payment_distinct_accounts CHECK (from_account_id <> to_account_id)
);

CREATE INDEX idx_payment_customer ON payment (customer_id, created_at DESC);
CREATE INDEX idx_payment_from_account ON payment (from_account_id, created_at DESC);
CREATE INDEX idx_payment_to_account ON payment (to_account_id, created_at DESC);
CREATE INDEX idx_payment_created ON payment (created_at DESC);
CREATE INDEX idx_payment_status ON payment (status, created_at DESC);

-- The timeout sweeper only looks at payments waiting for a saga step.
CREATE INDEX idx_payment_saga_deadline ON payment (saga_deadline_at)
    WHERE status IN ('PENDING', 'FUNDS_RESERVED', 'APPROVED');

CREATE TABLE payment_status_history (
    id          UUID        PRIMARY KEY,
    payment_id  UUID        NOT NULL REFERENCES payment (id),
    from_status VARCHAR(20),
    to_status   VARCHAR(20) NOT NULL,
    reason      VARCHAR(100),
    occurred_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_payment_history_payment ON payment_status_history (payment_id, occurred_at);

-- Idempotency keys are scoped per customer: two customers may use the same key independently.
-- The stored response is replayed for retries of the same request; a different body with the same key is a 422.
CREATE TABLE idempotency_record (
    customer_id     VARCHAR(64) NOT NULL,
    idempotency_key VARCHAR(64) NOT NULL,
    request_hash    VARCHAR(64) NOT NULL,
    status          VARCHAR(16) NOT NULL CHECK (status IN ('IN_PROGRESS', 'COMPLETED')),
    response_status INT,
    response_body   TEXT,
    resource_id     UUID,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    expires_at      TIMESTAMPTZ NOT NULL DEFAULT now() + INTERVAL '24 hours',
    PRIMARY KEY (customer_id, idempotency_key)
);

CREATE INDEX idx_idempotency_expiry ON idempotency_record (expires_at);
