# Runbook: Kafka consumer lag and outbox backlog

**Alerts:** `KafkaConsumerLagHigh` (warning: > 1,000 records for 5 min), `OutboxBacklog` (warning: > 100 unpublished
outbox rows for 5 min), `OutboxPublishFailures`.

## Impact

Payments are accepted (HTTP 202) but their sagas progress slowly: end-to-end latency grows and, past the deadlines,
payments time out (reserve 30 s -> FAILED with compensation, risk 5 s -> IN_REVIEW). Nothing is lost: unconsumed
records stay in Kafka, unpublished events stay in PostgreSQL.

## Where to look

* *PayGuard - Platform*: "Consumer lag by group" and "by topic", "Outbox backlog by service", "Kafka listener mean
  processing time", "Hikari connections (pending)".
* Which group? `account-service` (ledger commands), `payment-service` (saga replies), `fraud-service` (scoring),
  `case-service`, `fraud-service-feedback`, `notification-service-*`.

## Triage

1. **Is it lag (consumers slow) or backlog (producer cannot publish)?**
   * Lag high, outbox normal -> consumers are slow or down (go to 2).
   * Outbox high, publish failures > 0 -> the broker is unavailable or unhealthy (go to 3).
2. **Consumers**
   ```bash
   # Compose
   docker compose ps
   docker compose logs --tail=200 account-service payment-service fraud-service
   docker compose exec kafka /opt/kafka/bin/kafka-consumer-groups.sh --bootstrap-server localhost:9092 --describe --group account-service

   # Kubernetes
   kubectl get pods -n payguard
   kubectl get scaledobject,hpa -n payguard          # is KEDA scaling the group?
   kubectl logs -n payguard deploy/account-service --tail=200
   kubectl -n payguard exec payguard-kafka-dual-role-0 -- bin/kafka-consumer-groups.sh \
     --bootstrap-server localhost:9092 --describe --group fraud-service
   ```
   Look for: a consumer group with **no active members** (crashed or crash-looping service), one partition with lag
   while the others are at 0 (a **poison record** blocking the key: see [dlt-replay](dlt-replay.md)), or steady lag
   growth with members present (**throughput**: CPU, DB pool, slow downstream).
3. **Broker**
   ```bash
   docker compose logs --tail=200 kafka                                  # Compose
   kubectl get kafka payguard-kafka -n payguard -o jsonpath='{.status.conditions}'   # Kubernetes
   kubectl logs -n payguard payguard-kafka-dual-role-0 --tail=200
   ```
   Disk full, broker restarting, or (Compose) a paused container (`docker compose unpause kafka`).

## Mitigation

* **Crashed consumer:** restart it (`docker compose restart <svc>` / `kubectl rollout restart deploy/<svc> -n payguard`)
  and fix the cause from the logs. Processing resumes from the committed offset; idempotent consumers make the
  re-delivered records harmless.
* **Throughput:** scale out. Kubernetes: KEDA already scales `fraud-service` (up to 6) and `account-service` (up to 3)
  on this lag; raise `maxReplicas` in `values.yaml` if pods sit at the maximum. More consumers than partitions (6) do
  not help. On Compose, services publish fixed host ports, so `docker compose up --scale` only works after removing
  the port mapping; scaling is what the Kubernetes setup is for.
* **Poison record:** the blocking retries (3, exponential back-off) move it to `<topic>.DLT` automatically; if lag
  is stuck on one partition beyond a minute, follow [dlt-replay](dlt-replay.md).
* **Broker down:** restore it. The outbox relay retries and drains the backlog by itself once the broker is back;
  do not delete outbox rows.

## Verify

Lag returns to ~0, `payguard_outbox_pending` returns to ~0, "Status transitions" shows COMPLETED again, and
`bash chaos/verify-ledger.sh` reports a balanced ledger.

## Follow-up

Capacity: compare peak lag with the KEDA thresholds (`lagThreshold` 50 for fraud-service, 100 for account-service).
If a consumer is consistently slow, profile it with its traces (Tempo) before adding replicas.
