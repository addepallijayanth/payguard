# Architecture

## 1. System context (C4 level 1)

```mermaid
flowchart TB
    customer(["Customer"]) -->|pays, tracks payments| pg["PayGuard"]
    analyst(["Fraud analyst"]) -->|reviews cases, asks the AI copilot| pg
    admin(["Platform admin"]) -->|ledger, audit, DLT replay, rules| pg
    pg -->|login, tokens| kc["Keycloak (identity provider)"]
    pg -->|completions, embeddings| llm["Local LLM runtime (Ollama)"]
    ext(["External AI assistant"]) -->|MCP, read-only tools| pg
```

## 2. Containers (C4 level 2)

| Container | Tech | Owns | Talks to |
|---|---|---|---|
| web | React 19, nginx | UI state only | gateway (REST, WebSocket), Keycloak (PKCE) |
| api-gateway | Spring Cloud Gateway (WebFlux) | rate-limit buckets (Valkey) | all services |
| payment-service | Spring Boot 4.1 | payments, saga state, idempotency keys | Kafka, account-service (validation) |
| account-service | Spring Boot 4.1 | accounts, holds, ledger, card vault | Kafka |
| case-service | Spring Boot 4.1 | review cases, audit log | Kafka |
| notification-service | Spring Boot 4.1 (STOMP) | nothing (stateless fan-out) | Kafka, browsers |
| fraud-service | Python 3.13, FastAPI | features (Valkey), model, rules | Kafka, Valkey |
| ai-copilot-service | Spring Boot 4.1 + Spring AI 2.0 | embeddings (pgvector), AI audit | services (read-only), Ollama |
| Kafka | Apache Kafka 4.1 (KRaft) | event log | |
| PostgreSQL | 17 + pgvector | one database per service | |
| Valkey | 8 (Redis-compatible) | fraud features, rate limits | |

**Database per service.** Each service has its own database and role; no service reads another's tables. Data that
another service needs travels as an event (or, for synchronous validation, through the owning service's API).

## 3. The payment saga (orchestration)

`payment-service` is the orchestrator: it keeps the saga state on the payment row and decides the next step after each
reply. This keeps the business flow readable in one place (ADR-0002).

```mermaid
stateDiagram-v2
    [*] --> PENDING: POST /payments (202)
    PENDING --> FUNDS_RESERVED: FundsReserved
    PENDING --> FAILED: FundsRejected / 30 s timeout
    FUNDS_RESERVED --> APPROVED: RiskScored APPROVE
    FUNDS_RESERVED --> IN_REVIEW: RiskScored REVIEW / 5 s timeout (fail-safe)
    FUNDS_RESERVED --> DECLINED: RiskScored DECLINE
    IN_REVIEW --> APPROVED: CaseResolved APPROVED
    IN_REVIEW --> DECLINED: CaseResolved DECLINED
    APPROVED --> COMPLETED: FundsSettled
    APPROVED --> FAILED: FundsSettlementFailed
    COMPLETED --> [*]
    DECLINED --> [*]
    FAILED --> [*]
```

| Step | Command (topic, key) | Reply | Timeout behaviour |
|---|---|---|---|
| Reserve | `ReserveFunds` (`account.commands`, payer account) | `FundsReserved` / `FundsRejected` | 30 s → FAILED; a late hold is released (compensation) |
| Score | `ScoreRisk` (`risk.commands`, payer account) | `RiskScored` | 5 s → IN_REVIEW with reason FRAUD_SERVICE_UNAVAILABLE |
| Review | `OpenCase` (`case.commands`, payment) | `CaseOpened`, later `CaseResolved` | waits for a human (SLA by priority) |
| Settle | `SettleFunds` (`account.commands`, payer account) | `FundsSettled` / `FundsSettlementFailed` | 30 s → re-send (idempotent), back-off |
| Compensate | `ReleaseFunds` (`account.commands`, payer account) | `FundsReleased` | idempotent |

**Why key commands by the payer account?** All work for one account lands on one partition and is processed in order,
so the same account is never debited concurrently by two consumers. Events are keyed by payment id, so each payment's
replies are ordered.

## 4. Reliability patterns

```mermaid
flowchart LR
    subgraph "payment-service transaction"
        A[payment row] --- B[outbox row]
        A --- C[idempotency record]
    end
    B -->|relay: SELECT ... FOR UPDATE SKIP LOCKED| K[(Kafka)]
    K -->|at-least-once| D[account-service]
    subgraph "account-service transaction"
        D --> E[processed_event marker]
        D --> F[ledger change]
        D --> G[outbox reply]
    end
```

- **Transactional outbox** (ADR-0003): no dual-write problem. Debezium CDC is a drop-in alternative (`--profile cdc`).
- **Idempotent consumer**: the processed-event marker commits with the effect; duplicates become no-ops.
- **Retries and dead letters**: 3 blocking retries with exponential back-off (preserves ordering), then `<topic>.DLT`;
  admins inspect and replay from the UI.
- **Optimistic locking** on payments and cases resolves races between an event and a timeout, or between two analysts.
- **Circuit breakers** on synchronous edges (gateway → services, payment → account validation) with fast 503 fallbacks.

## 5. Ledger (account-service)

Double-entry: every movement is a journal of lines whose debits equal credits. The database enforces it:

- `assert_journal_balanced()`: deferred constraint trigger, checked at COMMIT.
- `assert_ledger_currency()`: a line's currency must match its journal and account.
- `forbid_ledger_mutation()`: no UPDATE, DELETE or TRUNCATE on ledger tables.
- `CHECK (allow_negative OR available_minor >= 0)`: an overdraft is impossible even through raw SQL.

Balances are materialised on the account row for fast reads (available + held) and continuously reconciled against
the ledger (`LedgerIntegrityService`, metric `payguard_ledger_integrity_ok`).

## 6. Fraud engine (fraud-service)

```mermaid
flowchart LR
    S[ScoreRisk] --> F[Feature engine<br/>18 features from Valkey]
    F --> R[Rules<br/>safe AST evaluator]
    F --> M[XGBoost + IsolationForest]
    M --> X[TreeSHAP reasons]
    R --> D{Decision}
    X --> D
    D -->|RiskScored| K[(Kafka)]
    P[PaymentStatusChanged COMPLETED] --> PR[Customer profile update]
    C[CaseResolved] --> L[Labels for retraining]
```

The same feature code runs at training time (in-memory store) and serving time (Valkey store), which removes
training/serving skew. See the [model card](ml-model-card.md).

## 7. AI copilot

See [AI design](ai.md): RAG over playbooks, read-only tools with the analyst's token, structured outputs with
validation and fallback, guardrails, audit and MCP.

## 8. Observability

| Signal | Path |
|---|---|
| Traces | Micrometer Tracing / OTel SDK → OTel Collector → Tempo (trace context carried through the outbox and Kafka headers) |
| Metrics | `/actuator/prometheus` and `/metrics` → Prometheus → Grafana (+ exemplars to traces) |
| Logs | stdout (with trace and correlation ids) → Alloy → Loki → Grafana (click-through to traces) |
| Alerts | `infra/prometheus/alerts.yml` (ledger imbalance, outbox backlog, consumer lag, drift, latency…) |

## 9. Deployment views

- **Docker Compose:** `compose.yaml` (laptop).
- **Kubernetes:** Helm chart in `deploy/helm/payguard`, operators for Kafka (Strimzi) and PostgreSQL (CloudNativePG),
  KEDA autoscaling on consumer lag, Gateway API ingress, optional Argo CD (GitOps).
- **Cloud:** Terraform for AKS (Azure for Students), or Oracle Cloud Always Free with k3s.
