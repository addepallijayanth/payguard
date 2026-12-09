-- AI copilot schema. The pgvector table (vector_store) is created by Spring AI (initialize-schema=true);
-- the vector, hstore and uuid-ossp extensions are created by infra/postgres/init.sql as superuser.

-- Which playbooks are embedded, and the content hash used for incremental re-ingestion.
CREATE TABLE knowledge_document (
    source       VARCHAR(200) PRIMARY KEY,
    title        VARCHAR(300) NOT NULL,
    content_hash VARCHAR(64)  NOT NULL,
    chunks       INT          NOT NULL,
    ingested_at  TIMESTAMPTZ  NOT NULL DEFAULT now()
);

-- Cached structured case assessments (regenerated on demand).
CREATE TABLE case_summary (
    case_id      UUID         PRIMARY KEY,
    summary_json TEXT         NOT NULL,
    model        VARCHAR(100),
    generated_by VARCHAR(16)  NOT NULL,
    created_at   TIMESTAMPTZ  NOT NULL DEFAULT now()
);

-- AI audit trail for model-risk management. Stores a hash of the input, never the raw prompt.
CREATE TABLE ai_interaction (
    id               UUID         PRIMARY KEY,
    interaction_type VARCHAR(32)  NOT NULL,
    actor            VARCHAR(64)  NOT NULL,
    case_id          UUID,
    conversation_id  VARCHAR(64),
    provider         VARCHAR(32),
    model            VARCHAR(100),
    outcome          VARCHAR(16)  NOT NULL,
    latency_ms       BIGINT,
    input_sha256     VARCHAR(64),
    guardrail_flags  TEXT,
    created_at       TIMESTAMPTZ  NOT NULL DEFAULT now()
);

CREATE INDEX idx_ai_interaction_time ON ai_interaction (created_at DESC);
CREATE INDEX idx_ai_interaction_case ON ai_interaction (case_id);
