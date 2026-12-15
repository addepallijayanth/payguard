<div align="center">

# 🛡️ PayGuard

**Real-time payments with a double-entry ledger, machine-learning fraud detection and a GenAI analyst copilot.**

Event-driven microservices · Exactly-once business effects · Explainable ML · Local LLM (free and private) · Kubernetes-ready

`Java 25` · `Spring Boot 4.1` · `Spring Cloud 2025.1` · `Spring AI 2.0` · `Apache Kafka 4.1` · `PostgreSQL 17 + pgvector` · `Valkey` · `Python 3.13 (FastAPI · XGBoost)` · `React 19 + TypeScript` · `Keycloak 26` · `Docker` · `Kubernetes (kind · Helm · Strimzi · CloudNativePG · KEDA · Argo CD)` · `OpenTelemetry · Prometheus · Grafana · Tempo · Loki`

**Running cost: ₹0.** Every component is open source and runs on a laptop. Cloud deployment files are included but never required.

</div>

---

## Engineering problems solved

| Problem | How PayGuard solves it |
|---|---|
| Consistency across services without distributed transactions | Orchestrated **saga** in `payment-service` with timeouts and compensation ([ADR-0002](docs/adr/0002-orchestrated-saga.md)) |
| Client retries and duplicate Kafka deliveries | **Idempotency keys** (replay, 422 on misuse) + **transactional outbox** + **idempotent consumers** |
| Money must never be created or lost | **Double-entry ledger**, BIGINT minor units, journals that **must balance at COMMIT** (deferred DB trigger), immutable ledger, continuous reconciliation |
| Concurrent payments from the same account | **Atomic conditional updates**. A test fires **200 parallel holds** at one account: exactly the affordable number succeed, 0 overdrafts |
| Fraud scoring unavailable | **Fail-safe**: after 5 s without a risk score the payment goes to manual review. Never auto-approved |
| Poison messages | Blocking retries with back-off → **dead-letter topic** → admin UI to inspect and **replay** |
| Explainable ML decisions | **TreeSHAP** reasons in plain English on every decision, **model card**, PSI drift monitoring, analyst feedback loop |
| Safe use of generative AI | **Read-only** tool-calling copilot, **local LLM**, PII redaction, prompt-injection guard, structured output validation, deterministic fallback, AI audit log, **a human decides** |
| Tracing a request across services | **One trace** from browser → gateway → service → DB commit → Kafka → consumer (trace context carried through the outbox) |
| Scaling | Partitioned topics, stateless services, **KEDA** autoscaling on Kafka lag, `SKIP LOCKED` multi-instance workers, per-account ordering |

---

## Architecture

```mermaid
flowchart LR
    subgraph Clients
        UI["React SPA<br/>Customer · Analyst · Admin"]
        PM["Postman · k6 · Simulator"]
        MCPC["MCP clients<br/>(IDE / desktop AI)"]
    end

    KC["Keycloak<br/>OIDC + PKCE"]
    GW["API Gateway<br/>JWT · rate limit · circuit breakers"]

    subgraph Services
        PAY["payment-service<br/>idempotency · state machine<br/>saga orchestrator"]
        ACC["account-service<br/>double-entry ledger<br/>holds · card vault"]
        CASE["case-service<br/>review queue<br/>hash-chained audit"]
        NOTIF["notification-service<br/>STOMP WebSocket"]
        FRAUD["fraud-service (Python)<br/>rules + XGBoost + IsolationForest<br/>TreeSHAP reasons"]
        AI["ai-copilot-service<br/>Spring AI · RAG · tools · MCP"]
    end

    K[("Apache Kafka<br/>7 topics + DLTs")]
    PG[("PostgreSQL<br/>DB per service + pgvector")]
    VK[("Valkey<br/>features · rate limits")]
    OL["Ollama<br/>local LLM + embeddings"]

    UI -->|HTTPS / WSS| GW
    PM --> GW
    UI -. login .-> KC
    GW --> PAY & ACC & CASE & FRAUD & AI
    GW -->|/ws| NOTIF
    PAY <-->|outbox · events| K
    ACC <--> K
    CASE <--> K
    FRAUD <--> K
    K --> NOTIF
    PAY & ACC & CASE & AI --> PG
    FRAUD --> VK
    GW --> VK
    AI --> OL
    MCPC -->|API key| AI
```

### The payment saga

```mermaid
sequenceDiagram
    autonumber
    participant C as Client
    participant P as payment-service
    participant A as account-service
    participant F as fraud-service
    participant R as case-service (analyst)
    C->>P: POST /api/payments (Idempotency-Key)
    P-->>C: 202 Accepted (PENDING)
    P->>A: ReserveFunds (via outbox → Kafka)
    A-->>P: FundsReserved (atomic hold, no overdraft)
    P->>F: ScoreRisk
    F-->>P: RiskScored (score, decision, SHAP reasons)
    alt APPROVE
        P->>A: SettleFunds → balanced journal
        A-->>P: FundsSettled → COMPLETED
    else REVIEW (or no score within 5 s: fail-safe)
        P->>R: OpenCase
        R-->>P: CaseResolved (analyst decides)
    else DECLINE
        P->>A: ReleaseFunds (compensation)
    end
```

More detail: [architecture](docs/architecture.md) · [contracts (APIs, events, env vars)](docs/contracts.md) · [data model](docs/data-model.md) · [ADRs](docs/adr) · [AsyncAPI](contracts/asyncapi.yaml)

---

## Features

**Customer:** accounts and balances (₹/$), send money to merchants or people with a masked beneficiary lookup, a live status timeline over WebSocket, payment history, card tokenisation (the PAN is never stored).

**Fraud analyst:** live transaction monitor (TPS, approval/review/decline rates, risk histogram), prioritised review queue with SLA timers, case detail with a risk gauge, SHAP reason chart, rules, linked-accounts network graph and audit trail, approve/decline with "confirmed fraud" feedback.

**AI copilot (GenAI):** one-click structured case assessment (summary, risk factors, recommended action, confidence, cited playbooks), streaming chat that looks things up through read-only tools, SAR (Suspicious Activity Report) narrative drafts, semantic search over fraud playbooks (RAG on pgvector), MCP server so external AI assistants can use the same tools.

**Admin:** ledger reconciliation status, audit-chain verification, dead-letter topic browser and replay, live fraud-rule editor (safe expression language, hot reload), model metrics and feature drift (PSI), what-if scoring playground.

**Platform:** Swagger UI aggregated at the gateway with Keycloak login, Postman collection with tests, k6 load tests, chaos scripts, Grafana dashboards, Prometheus alerts, one trace per payment across all services.

---

## Quick start (only Docker needed)

> Running on a fresh laptop? Follow **[GETTING_STARTED.md](GETTING_STARTED.md)**. It covers installing the free tools, memory settings and troubleshooting.

```bash
docker compose up -d --build            # core platform + observability (first build ~10-15 min)
docker compose --profile ai up -d       # + local LLM and the AI copilot (downloads ~2.5 GB of models once)
docker compose --profile sim run --rm simulator   # realistic traffic with fraud patterns
```

| What | URL |
|---|---|
| PayGuard app | http://localhost:3000 |
| API + Swagger UI (Authorize = Keycloak login) | http://localhost:8080/swagger-ui.html |
| Grafana (dashboards, traces, logs) | http://localhost:3001 |
| Kafka UI | http://localhost:8090 |
| Keycloak admin | http://localhost:8180 |
| Prometheus | http://localhost:9090 |

**Demo users** (local demo values from `infra/keycloak/payguard-realm.json`). Usernames are first name + `-` +
surname initial and passwords first name + `123!`. Usernames are case-insensitive (`Sanidhya-S` and `sanidhya-s` both
work) and the email address works as the username too.

| User | Password | Role | Accounts (number: opening balance) |
|---|---|---|---|
| `Jayanth-A` (jayanth.a@payguard.com) | `Jayanth123!` | Admin + analyst | none: ledger integrity, audit verification, DLT replay, rules editor |
| `Priyanka-S` (priyanka.sharma@payguard.com) | `Priya123!` | Fraud analyst | none: live monitor, review queue, AI copilot |
| `Deepika-P` (deepika.pilli@payguard.com) | `Deepika123!` | Fraud analyst | none |
| `Sanidhya-S` (sanidhya.sharma@payguard.com) | `Sanidhya123!` | Customer | `PG-000-01-IN`: ₹10,50,000 · `PG-000-01-US`: $12,000 |
| `Ajit-M` (ajit.mane@payguard.com) | `Ajit123!` | Customer | `PG-000-02-IN`: ₹7,90,000 · `PG-000-02-US`: $15,000 |
| `Jyesta-V` (jyesta.vardhan@payguard.com) | `Jyesta123!` | Customer | `PG-000-03-IN`: ₹7,00,000 · `PG-000-03-US`: $18,000 |
| `Aakash-D` (aakash.das@payguard.com) | `Aakash123!` | Customer | `PG-000-04-IN`: ₹5,00,000 · `PG-000-04-US`: $25,000 |
| `Parth-N` (parth.negi@payguard.com) | `Parth123!` | Customer | `PG-000-05-IN`: ₹4,00,000 · `PG-000-05-US`: $3,000 |
| `Rohan-K` … `Bhavana-R` (30 users) | `Rohan123!`, … | Customers used by the simulator | `PG-000-06-IN` … `PG-000-35-IN` (₹56,000 to ₹3,10,000); six also hold USD |

Customers pay each other by account number (*Send money* → *Account number*, e.g. `PG-000-02-IN`) or pick one of
the 15 merchants: Swiggy Instamart `PGM-000-01-IN`, Zomato `PGM-000-02-IN`, Tata Power, JioHotstar, Reliance Digital,
IndiGo Airlines, Malabar Diamonds, Google Play, Deltin Casino, CoinDCX, Microsoft Store (INR + USD), Myntra,
Sephora (INR + USD), Tira Beauty and Airbnb (INR + USD), `PGM-000-01-IN` to `PGM-000-15-IN`. Merchants have no
login, start at ₹0 and only receive money. The full list of accounts is in [docs/contracts.md](docs/contracts.md#5-seed-data-flyway-in-account-service-deterministic-ids).
Brand names are used for a realistic demo only; PayGuard is not affiliated with them.

Keycloak admin console: `admin` / `admin`. Grafana: anonymous viewer, or `admin` / `admin`.

---

## Engineering highlights

<details>
<summary><b>Money correctness</b></summary>

- Amounts are `BIGINT` minor units with an ISO-4217 currency; APIs accept decimal **strings**, never JSON floats.
- Every money movement is a journal with one DEBIT and one CREDIT. A **deferred constraint trigger** rejects any unbalanced journal at COMMIT; triggers make ledger rows **immutable** (no UPDATE/DELETE/TRUNCATE).
- Holds use single-statement conditional updates (`... WHERE available_minor >= :amount`): no read-modify-write, no lost updates, no retry storms on hot accounts. Two-account updates are taken in UUID order, so settlement is **deadlock-free**.
- A reconciliation job proves every minute that the ledger nets to zero per currency and that every balance equals its ledger; it is exported as a metric with an alert.
- `LedgerConcurrencyIT` fires 200 concurrent holds at one account; `LedgerInvariantsIT` proves the database rejects bad data even from raw SQL.
</details>

<details>
<summary><b>Exactly-once business effects on an at-least-once broker</b></summary>

- **Idempotency-Key** per customer: same request → stored response replayed (`Idempotency-Replayed: true`); same key + different body → 422; concurrent duplicate → waits on the primary key, then replays.
- **Transactional outbox**: business row + event row in one transaction. A polling relay (`FOR UPDATE SKIP LOCKED`, safe with many instances) publishes them, or Debezium CDC streams them from the WAL (`--profile cdc`).
- **Idempotent consumers**: the processed-event marker is written in the same transaction as the effect.
- Blocking retries keep per-key ordering; poison messages go to `*.DLT` with the exception attached; admins replay them once fixed.
</details>

<details>
<summary><b>Resilience</b></summary>

Saga deadlines (reserve 30 s, risk 5 s, settle 30 s) with compensation of late holds; fail-safe routing to review when fraud scoring is down; Resilience4j circuit breakers at the gateway and on synchronous calls, with fast 503 fallbacks; Redis token-bucket rate limiting per user; graceful shutdown; health/readiness probes; chaos scripts that stop Kafka, fraud-service or account-service under load.
</details>

<details>
<summary><b>Security</b></summary>

OAuth2/OIDC with Keycloak (PKCE for the SPA), JWT validated at the gateway **and** in every service (issuer + audience + signature), role-based access with method security, 404 instead of 403 on other customers' resources, token relay for service-to-service calls, STOMP CONNECT authentication for WebSockets, card tokenisation with HMAC fingerprints, a hash-chained tamper-evident audit log, RFC 9457 errors that never leak internals, non-root containers, secrets from the environment, and CodeQL, Trivy, gitleaks, SBOM and cosign in CI. See [security](docs/security.md).
</details>

<details>
<summary><b>Machine learning</b></summary>

18 behavioural features (velocity windows, amount anomaly, new device/country/beneficiary, impossible travel, device-sharing mule signal, cyclical time encoding, merchant risk). **One feature definition** is used by both training and serving (Redis store live, in-memory store for training): zero training/serving skew. XGBoost (class-imbalance aware, judged on PR-AUC) blended with an IsolationForest anomaly score, TreeSHAP reasons, editable rules with a safe AST evaluator, PSI drift monitoring, an analyst feedback loop for retraining, and MLflow tracking. See the [model card](docs/ml-model-card.md).
</details>

<details>
<summary><b>Generative AI, done responsibly</b></summary>

Spring AI 2.0 on a **local** LLM (Ollama, `llama3.2:3b` by default; any OpenAI-compatible endpoint is a config switch). RAG over fraud playbooks in pgvector with incremental ingestion. Deterministic evidence gathering plus structured output with validation, falling back to a rules-based summary when the model is unavailable. Read-only tools run with the analyst's own token. PII redaction, prompt-injection detection with delimiting, an AI interaction audit (input hashes, not raw prompts), latency and outcome metrics, and an MCP server exposing the same tools. See [AI design](docs/ai.md).
</details>

<details>
<summary><b>Observability</b></summary>

Micrometer + OpenTelemetry: a trace context is stored with each outbox row and restored when publishing, so **one trace** spans HTTP → DB → Kafka → consumer → reply. Prometheus scrapes business metrics (TPS, decisions, saga timeouts, outbox backlog, ledger integrity, AI latency); Tempo stores traces; Alloy ships logs to Loki with trace ids for click-through; Grafana dashboards and alert rules are provisioned as code.
</details>

---

## Testing

| Level | What | Command |
|---|---|---|
| Unit | State machine, money, idempotency hashing, guardrails, priorities, rules engine, safe evaluator, features | `mvn test` · `uv run pytest` · `npm test` |
| Integration (Testcontainers) | 200 parallel holds, ledger invariants enforced by the DB, full saga over real Kafka + PostgreSQL (approve, review, decline, fail-safe timeout, insufficient funds, idempotent retry), audit chain | `mvn verify` |
| Contract | Java records and Python events validated against the shared JSON Schemas | part of the suites above |
| Architecture | ArchUnit layering rules | `mvn test` |
| API | Postman collection with assertions (Newman in CI) | see [postman/](postman) |
| End-to-end | Playwright: customer pays, analyst decides | `npm run test:e2e` |
| Load | k6 ramping arrival rate with p95/p99 thresholds | `k6 run perf/k6/payment-load.js` |
| Chaos | Stop fraud-service / Kafka / account-service under load | [chaos/](chaos) |

### Measuring performance

| Metric | How to measure |
|---|---|
| Sustained throughput, API p95 / p99 | `k6 run perf/k6/payment-load.js` (see [perf/README.md](perf/README.md)) |
| Fraud scoring latency | Grafana → PayGuard Fraud dashboard (`fraud_scoring_latency_seconds`) |
| Lost or duplicated payments under failure | the [chaos/](chaos) experiments report it |
| Model PR-AUC, precision and recall | `uv run python -m training.evaluate` in `services/fraud-service` |

---

## Kubernetes and cloud

- **Local Kubernetes (free):** `make k8s-up` creates a kind cluster with Gateway API ingress, Strimzi (Kafka), CloudNativePG (PostgreSQL), KEDA (autoscaling on consumer lag) and optional Argo CD (GitOps), then installs the Helm chart. See [deploy/k8s](deploy/k8s/README.md).
- **Always-free cloud:** Oracle Cloud Always Free ARM VM (2 OCPU / 12 GB) + k3s, sized for the core stack without AI.
  See [deploy/oracle](deploy/oracle/README.md).
- **Azure (optional, never applied automatically):** Terraform for AKS. It is **not free**: about $76/month running,
  less when stopped, and payable from Azure for Students credit. Read the cost notes before applying; the budget alert
  is optional because Student subscriptions do not support Cost Management budgets. See
  [deploy/azure](deploy/azure/terraform/README.md).

---

## Repository layout

```
compose.yaml            full local stack (profiles: ai, ml, sim, cdc)
pom.xml                 Maven parent (Java 25, Spring Boot 4.1, Spring Cloud 2025.1, Spring AI 2.0)
libs/                   payguard-events (event records) · payguard-platform (security, outbox, errors, Kafka…)
services/               account · payment · case · notification · api-gateway · ai-copilot (Java) · fraud-service (Python)
tools/simulator/        traffic generator with fraud scenarios
web/                    React + TypeScript SPA
contracts/              JSON Schemas for every event + AsyncAPI
infra/                  Dockerfile, Keycloak realm, Postgres init, Kafka topics, OTel, Prometheus, Grafana, Loki, Tempo, Alloy, Debezium
deploy/                 kind, Helm chart, Argo CD, Azure Terraform, Oracle guide
postman/ perf/ chaos/   API collection, k6 load tests, chaos experiments
docs/                   architecture, contracts, ADRs, AI design, model card, security, runbooks
```

---

## License

[MIT](LICENSE)
