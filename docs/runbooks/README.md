# Runbooks

What to do when an alert fires or a user reports a problem. Every Prometheus alert in
[`infra/prometheus/alerts.yml`](../../infra/prometheus/alerts.yml) links to one of these pages through its
`runbook_url` annotation.

| Runbook | Alerts | Typical cause |
|---|---|---|
| [Kafka consumer lag](kafka-consumer-lag.md) | `KafkaConsumerLagHigh`, `OutboxBacklog`, `OutboxPublishFailures` | Slow or crashed consumer, broker trouble, traffic spike |
| [Ledger imbalance](ledger-imbalance.md) | `LedgerImbalance` | A bug or manual SQL that broke the double-entry invariant |
| [fraud-service down](fraud-service-down.md) | `FraudServiceDown`, `FraudScoringLatencyHigh` | Crash, OOM, Valkey unreachable, bad model or rules |
| [Dead-letter replay](dlt-replay.md) | `DeadLetterTopicReceivingMessages` | Poison message, schema drift, downstream bug |
| [Keycloak / login issues](keycloak-login-issues.md) | (user reports, 401s) | Issuer mismatch, realm not imported, redirect URI, clock skew |
| [Saga timeouts](saga-timeouts.md) | `SagaTimeoutSpike` | A saga participant (ledger, fraud, Kafka) is slow or down |
| [High decline rate](high-decline-rate.md) | `HighDeclineRate` | Fraud attack, or an over-aggressive rule/model change |
| [Model drift](model-drift.md) | `ModelDriftAlert` | Traffic no longer resembles the training data |
| [Service health](service-health.md) | `PayGuardServiceDown`, `HighP99Latency` | Crash loop, resource pressure, slow dependency |

## Conventions

* Commands are given for **Docker Compose** (laptop) and **Kubernetes** (kind/AKS, namespace `payguard`).
* Tokens for API calls: `TOKEN=$(curl -s -X POST http://localhost:8180/realms/payguard/protocol/openid-connect/token -d grant_type=password -d client_id=payguard-cli -d username=jayanth-a -d 'password=Jayanth123!' | jq -r .access_token)`
  (Compose; on kind use `http://localhost/auth/realms/...`; demo credentials only).
* Dashboards: *PayGuard - Payments*, *PayGuard - Fraud detection*, *PayGuard - Platform* (Grafana http://localhost:3001
  with Compose, http://localhost/grafana/ on kind).
* Traces: Grafana -> Explore -> Tempo, search by `service.name` or paste a `traceId` from a log line; every log line
  carries `[service,traceId,spanId,correlationId]`.
* First rule of payments incidents: **never edit ledger rows by hand**. Fix forward with compensating journals.
