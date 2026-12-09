# Runbook: Saga timeout spike

**Alert:** `SagaTimeoutSpike` (warning): more than 5 saga deadlines fired at one stage within 5 minutes
(`payguard_saga_timeouts_total{stage}`).

## What each stage means

| Stage | Deadline | What happens when it fires | Usual suspect |
|---|---|---|---|
| `reserve` | 30 s in PENDING | Payment FAILED (`RESERVE_TIMEOUT`); a late `FundsReserved` is compensated with `ReleaseFunds` | account-service down or lagging, Kafka unavailable, outbox stuck |
| `risk` | 5 s in FUNDS_RESERVED | Payment IN_REVIEW with a `FRAUD_SERVICE_UNAVAILABLE` case (never auto-approved) | fraud-service down or slow, `fraud-service` consumer lag |
| `settle` | 30 s in APPROVED | `SettleFunds` re-sent (idempotent) | account-service slow, DB contention |

The timeouts are the safety net doing its job: money is never stuck in a hold and risk is never skipped. The incident
is whatever made the participant slow.

## Triage

1. Read the `stage` label on the alert.
2. `risk` -> follow [fraud-service down](fraud-service-down.md).
3. `reserve` or `settle` -> check account-service and Kafka:
   * *PayGuard - Platform*: consumer lag of `account-service` and `payment-service`, outbox backlog, circuit breakers,
     Hikari pending connections.
   * Logs: `docker compose logs --tail=200 account-service` / `kubectl logs -n payguard deploy/account-service`.
   * Broker health: see [kafka-consumer-lag](kafka-consumer-lag.md).
4. Pick one timed-out payment (`GET /api/payments?status=FAILED`, look for `RESERVE_TIMEOUT`) and open its trace in
   Tempo (search by `correlationId` = paymentId): the gap shows which hop stalled.

## Mitigation

Fix the slow participant (restart, scale, roll back). No manual cleanup is needed: compensations run automatically,
`SettleFunds` retries are idempotent, and reviewed payments wait for an analyst.

## Verify

`payguard_saga_timeouts_total` stops increasing; *Payments* dashboard shows COMPLETED back at the usual rate;
`bash chaos/verify-ledger.sh` is balanced (holds released by compensation are visible in `GET /api/accounts/{id}/holds`
as RELEASED).
