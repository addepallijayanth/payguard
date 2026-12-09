# PayGuard fraud-service

Real-time fraud scoring for PayGuard (Python 3.13, FastAPI, managed with [uv](https://docs.astral.sh/uv/)).

* Consumes `ScoreRisk` from `payguard.risk.commands` (group `fraud-service`) and publishes `RiskScored`
  to `payguard.risk.events` (key `paymentId`, header `eventType`, W3C `traceparent` propagated).
* Consumes `payguard.payment.events` and `payguard.case.events` (group `fraud-service-feedback`) to keep
  customer profiles fresh (on `COMPLETED`) and to collect analyst labels (`CaseResolved`).
* Serves the analyst REST API under `/api/fraud/**` plus `GET /health` and `GET /metrics` on port 8000.

## How a payment is scored

```
ScoreRisk ──► FeatureEngine (18 features, Redis state) ──► XGBoost (TreeSHAP reasons) ─┐
                                                       └─► IsolationForest anomaly ───┤ 0.85 / 0.15 blend
                                                                                      ▼
                         rules.yaml (safe AST expressions, hot-reloaded) ──► decision ──► RiskScored
```

* **One feature engine for training and serving.** `app/features/engine.py` is the only place the 18
  contract features (contracts section 9) are computed. Online it runs over `RedisFeatureStore`; the
  training-data generator replays events through the same engine over `InMemoryFeatureStore`, which
  has identical semantics (a parity test runs the same event script through both stores).
* **State semantics.** Every scored attempt records velocity (sorted sets), the device/IP graph, the
  last location and the latest score. Profiles (average amount, history count, hour histogram, known
  beneficiaries/devices/countries) only change when a payment **completes**, so an attacker's repeated
  attempts from a new device keep looking new. What-if scoring (`POST /api/fraud/score`) is a dry run.
* **Model.** `final = 0.85 x calibrated XGBoost probability + 0.15 x IsolationForest anomaly` (anomaly
  normalised with the training min/max). Reasons are the top-3 positive TreeSHAP contributions from
  XGBoost's built-in `pred_contribs` rendered as plain English, plus triggered rules (contribution 1.0).
  Without model files the service runs in a transparent heuristic mode (`modelVersion: rules-only`).
* **Rules.** `app/rules/rules.yaml` holds the six default rules, thresholds (review 0.30, decline
  0.80) and blocked countries. Expressions are compiled by a whitelist-based AST compiler (no `eval`),
  validated on load and on `PUT /api/fraud/rules`, stored in Redis key `fraud:rules` with a version and
  picked up by every instance within ~10 s.
* **Kafka reliability.** Manual commits, Redis `SET NX` idempotency (`fraud:processed:{group}:{eventId}`,
  7 days), 3 blocking retries with exponential back-off, then the original record goes to
  `<topic>.DLT` with Spring-compatible `kafka_dlt-*` headers (replayable from the payment-service admin API).
* **Monitoring.** Prometheus metrics from contracts section 10, PSI drift per feature every 60 s over a
  shared rolling window (`GET /api/fraud/drift`), OTLP traces, JSON logs with `traceId`/`correlationId`.

## Run locally

Prerequisites: Python 3.13 and uv. Infrastructure (Kafka, Valkey, Keycloak) comes from the repository's
`compose.yaml`.

```bash
cd services/fraud-service
uv sync --extra training            # creates .venv and uv.lock (commit the lock for reproducible builds)
cp .env.example .env                # host ports of the compose stack

# Train a model (about a minute): writes models/current/{model.json,iforest.joblib,metadata.json}
uv run python -m training.generate_data --seed 42 --out data/transactions.csv
uv run python -m training.train --data data/transactions.csv --out models/current
uv run python -m training.evaluate --data data/transactions.csv --model-dir models/current --out reports/metrics.json

uv run uvicorn app.main:app --reload --port 8000
```

Useful switches: `KAFKA_ENABLED=false` (REST only), `AUTH_ENABLED=false` (no JWT, a dev ADMIN principal),
`OTEL_EXPORTER_OTLP_ENDPOINT=` (empty disables trace export). With no `models/current` the service still
starts in rules-only mode.

## Tests and lint

```bash
uv run pytest                      # full suite, including the small end-to-end training test
uv run pytest -m "not slow"        # skip the training test
uv run ruff check . && uv run ruff format --check .
```

Contract tests validate produced `RiskScored` payloads and envelopes against
`../../contracts/events/*.schema.json`, so run them from a repository checkout.

## Retraining with analyst feedback

Every scored payment stores its feature snapshot under `fraud:features:{paymentId}` (30 days). When an
analyst resolves a case, the label (`confirmedFraud`) and that snapshot are appended to the Redis stream
`fraud:labels`. To retrain on synthetic data plus real labels:

```bash
uv run python -m training.export_feedback --redis-url redis://localhost:6379/0 --out data/feedback.csv
uv run python -m training.train --data data/transactions.csv data/feedback.csv --out models/candidate
```

With `MLFLOW_TRACKING_URI` set (compose profile `ml`), `train.py` logs parameters, metrics and artifacts
and registers the booster as `payguard-fraud`. See `docs/ml-model-card.md` for the governance process.

## Docker

```bash
docker build -t payguard/fraud-service:local services/fraud-service
```

The build generates data with a fixed seed and trains the model, so every image ships a model
(build args `TRAINING_SEED`, `TRAINING_CUSTOMERS`, `TRAINING_DAYS`, `TRAINING_FRAUD_RATE`). The runtime
stage runs as a non-root user, exposes 8000 and health-checks `GET /health`.

## Endpoints

| Method & path | Roles | Notes |
|---|---|---|
| `POST /api/fraud/score` | ANALYST, ADMIN | What-if scoring of a `ScoreRisk` payload (dry run); `paymentId`, `initiatedAt` and `channel` may be omitted |
| `GET /api/fraud/model` | ANALYST, ADMIN | Version, features, thresholds and offline metrics |
| `GET /api/fraud/rules` / `PUT /api/fraud/rules` | ANALYST, ADMIN / ADMIN | Rules, thresholds, blocked countries; PUT validates and hot-reloads |
| `GET /api/fraud/network/{accountId}` | ANALYST, ADMIN | Accounts linked via shared devices/IPs (2 hops, about 50 nodes) |
| `GET /api/fraud/drift` | ANALYST, ADMIN | PSI per feature (`OK` < 0.1 <= `WARN` < 0.25 <= `ALERT`) |
| `GET /health` | public | 200 when Redis is reachable (503 otherwise); reports model, rules and Kafka status |
| `GET /health/live` | public | Liveness only (use for Kubernetes liveness probes) |
| `GET /metrics` | public | Prometheus |
