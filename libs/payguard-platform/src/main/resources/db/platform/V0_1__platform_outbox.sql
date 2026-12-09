-- Shared by every service that publishes or consumes events (Flyway location classpath:db/platform).

-- Transactional outbox: written in the same transaction as the business change, published by the relay
-- (or streamed by Debezium CDC). Column names match the Debezium outbox event router configuration.
CREATE TABLE IF NOT EXISTS outbox_event (
    id           UUID         PRIMARY KEY,
    topic        VARCHAR(255) NOT NULL,
    message_key  VARCHAR(255) NOT NULL,
    event_type   VARCHAR(100) NOT NULL,
    aggregate_id VARCHAR(100) NOT NULL,
    payload      JSONB        NOT NULL,
    traceparent  VARCHAR(55),
    created_at   TIMESTAMPTZ  NOT NULL DEFAULT now(),
    published_at TIMESTAMPTZ,
    attempts     INT          NOT NULL DEFAULT 0,
    last_error   TEXT
);

-- Partial index: the relay only ever scans unpublished rows, so the index stays tiny.
CREATE INDEX IF NOT EXISTS idx_outbox_unpublished
    ON outbox_event (created_at, id)
    WHERE published_at IS NULL;

-- Idempotent consumer markers (one row per consumer group and event id).
CREATE TABLE IF NOT EXISTS processed_event (
    consumer_group VARCHAR(100) NOT NULL,
    event_id       VARCHAR(64)  NOT NULL,
    processed_at   TIMESTAMPTZ  NOT NULL DEFAULT now(),
    PRIMARY KEY (consumer_group, event_id)
);

CREATE INDEX IF NOT EXISTS idx_processed_event_time ON processed_event (processed_at);
