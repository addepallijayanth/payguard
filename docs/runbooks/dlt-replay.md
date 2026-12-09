# Runbook: Dead-letter topics and replay

**Alert:** `DeadLetterTopicReceivingMessages` (warning): records arrived in a `<topic>.DLT` in the last 15 minutes.

## How records get there

Each consumer retries a failing record 3 times with exponential back-off (blocking, so later records for the same key
wait and per-key order is preserved). After the last attempt Spring Kafka's `DeadLetterPublishingRecoverer` publishes
the original key, value and headers to `<topic>.DLT`, adding `kafka_dlt-exception-fqcn`, `kafka_dlt-exception-message`,
`kafka_dlt-original-topic/partition/offset`, and the consumer moves on. The affected saga step is therefore paused for
that payment until the record is replayed or the saga deadline handles it.

## Inspect (admin)

```bash
# Which DLTs have records (and how many are pending replay)
curl -s -H "Authorization: Bearer $TOKEN" http://localhost:8080/api/admin/dlt | jq
# Peek without committing anything
curl -s -H "Authorization: Bearer $TOKEN" "http://localhost:8080/api/admin/dlt/payguard.account.events.DLT/messages?limit=20" | jq
```

The web app has the same view (Admin -> Dead letters). On kind use `http://localhost/api/...`.
For each record note `eventType`, `eventId`, `exceptionMessage` and the payment (`key` or `correlationId`).

## Decide

| Exception | Meaning | Action |
|---|---|---|
| Deserialization / schema validation error | The producer sent something the consumer cannot parse (contract drift) | Fix the producer or consumer to match `contracts/events/*.schema.json`, deploy, then replay |
| Business rule rejected the command (e.g. account frozen) | Expected outcome that should have been an event, not an exception | Fix the handler to emit the proper event; replaying before the fix only dead-letters again |
| Transient dependency error that outlasted the retries (DB failover, timeout) | Infrastructure blip | Replay now |
| Bug in the consumer | Code defect | Roll back or fix, deploy, then replay |

Replaying is safe: consumers are idempotent on `eventId`, so a record that was in fact processed is skipped.

## Replay

```bash
curl -s -X POST -H "Authorization: Bearer $TOKEN" \
  "http://localhost:8080/api/admin/dlt/payguard.account.events.DLT/replay?limit=100" | jq   # {"topic": ..., "replayed": n}
```

Records are re-published to the original topic (same key, so ordering for that key is preserved from the replay point).
Replay in small batches and watch the DLT count: if it grows again, stop and go back to *Decide*.

## Verify

DLT `pendingReplay` back to 0, affected payments progressed (`GET /api/payments/{id}`), ledger balanced
(`bash chaos/verify-ledger.sh`). Record the incident: poison messages are usually a missing contract test.
