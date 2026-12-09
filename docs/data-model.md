# Data model

One PostgreSQL database per service (`infra/postgres/init.sql`). Schemas are versioned with Flyway
(`src/main/resources/db/migration`), and the shared outbox/processed-event tables come from
`libs/payguard-platform/src/main/resources/db/platform`.

## account-service (`payguard_accounts`)

```mermaid
erDiagram
    ACCOUNT ||--o{ FUND_HOLD : "reserves"
    ACCOUNT ||--o{ LEDGER_ENTRY : "posted to"
    JOURNAL_TRANSACTION ||--|{ LEDGER_ENTRY : "balanced lines"
    ACCOUNT ||--o{ CARD_TOKEN : "tokenised cards"
    ACCOUNT {
        uuid id PK
        varchar owner_id
        varchar account_type "CUSTOMER | MERCHANT | SYSTEM"
        varchar currency
        bigint available_minor
        bigint held_minor
        varchar status "ACTIVE | FROZEN | CLOSED"
        varchar merchant_category
        bigint version
    }
    FUND_HOLD {
        uuid id PK
        uuid account_id FK
        uuid payment_id UK
        bigint amount_minor
        varchar status "ACTIVE | RELEASED | SETTLED"
    }
    JOURNAL_TRANSACTION {
        uuid id PK
        uuid payment_id UK
        varchar journal_type "PAYMENT | DEPOSIT | ADJUSTMENT"
        varchar currency
    }
    LEDGER_ENTRY {
        bigint id PK
        uuid journal_id FK
        uuid account_id FK
        varchar direction "DEBIT | CREDIT"
        bigint amount_minor
    }
    CARD_TOKEN {
        varchar token PK
        uuid account_id FK
        varchar brand
        varchar last4
        varchar fingerprint "HMAC-SHA256, PAN never stored"
    }
```

Invariants enforced by the database: balanced journals (deferred trigger), currency consistency, immutable ledger,
no overdraft (`CHECK`), one hold and one journal per payment (unique keys).

## payment-service (`payguard_payments`)

```mermaid
erDiagram
    PAYMENT ||--o{ PAYMENT_STATUS_HISTORY : "timeline"
    PAYMENT {
        uuid id PK "UUIDv7"
        varchar customer_id
        uuid from_account_id
        uuid to_account_id
        bigint amount_minor
        varchar currency
        varchar status
        double risk_score
        varchar decision
        text decision_reasons "JSON"
        timestamptz saga_deadline_at
        bigint version
    }
    PAYMENT_STATUS_HISTORY {
        uuid id PK
        uuid payment_id FK
        varchar from_status
        varchar to_status
        varchar reason
    }
    IDEMPOTENCY_RECORD {
        varchar customer_id PK
        varchar idempotency_key PK
        varchar request_hash "SHA-256"
        varchar status "IN_PROGRESS | COMPLETED"
        text response_body
        timestamptz expires_at "24 h"
    }
```

## case-service (`payguard_cases`)

```mermaid
erDiagram
    FRAUD_CASE {
        uuid id PK
        uuid payment_id UK
        double risk_score
        text reasons "JSON"
        varchar priority "LOW..CRITICAL"
        varchar status "OPEN | IN_PROGRESS | RESOLVED"
        varchar resolution
        boolean confirmed_fraud
        timestamptz sla_due_at
        bigint version
    }
    AUDIT_LOG {
        bigint id PK
        varchar actor
        varchar action
        varchar entity_id
        text details "JSON"
        varchar prev_hash
        varchar hash UK "SHA-256 chain"
    }
```

## ai-copilot-service (`payguard_copilot`)

`vector_store` (pgvector, HNSW cosine index, created by Spring AI), `knowledge_document` (ingestion state),
`case_summary` (cache), `ai_interaction` (AI audit trail: type, actor, model, outcome, latency, input hash,
guardrail flags).

## Shared tables (every publishing/consuming Java service)

`outbox_event` (id, topic, message_key, event_type, payload JSONB, traceparent, published_at; a partial index on
unpublished rows) and `processed_event` (consumer_group, event_id).

## Seed data

Deterministic demo accounts, merchants with MCC codes, and opening balances posted as balanced DEPOSIT journals
(`V2__seed_demo_data.sql`). IDs and balances are listed in [contracts §5](contracts.md#5-seed-data-flyway-in-account-service-deterministic-ids).
