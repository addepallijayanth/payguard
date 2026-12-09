# Runbook: fraud-service down or slow

**Alerts:** `FraudServiceDown` (critical: no healthy target for 1 min, or no target at all), `FraudScoringLatencyHigh`
(warning: p99 > 250 ms for 10 min).

## Impact

Payments keep being accepted and nothing is approved unscored. The saga waits 5 s for `RiskScored`, then moves the
payment to **IN_REVIEW** with a MEDIUM-priority case (`openReason = FRAUD_SERVICE_UNAVAILABLE`; ADR-0006). Customers
see "under review"; analysts see the queue grow. The analyst UI's what-if scoring, model, rules, drift and link
analysis pages return 503 through the gateway's circuit breaker.

## Where to look

* *PayGuard - Fraud detection*: decisions/s (drops to 0), scoring latency, model version.
* *PayGuard - Payments*: "Saga timeouts per minute by stage" (`stage=risk`), "Status transitions" (IN_REVIEW up).
* *PayGuard - Platform*: consumer lag of group `fraud-service`.

## Triage

```bash
# Compose
docker compose ps fraud-service
docker compose logs --tail=300 fraud-service
curl -s localhost:8000/health/live; echo; curl -s localhost:8000/health; echo   # /health is 503 when Valkey is down

# Kubernetes
kubectl get pods -n payguard -l app.kubernetes.io/name=fraud-service
kubectl describe pod -n payguard -l app.kubernetes.io/name=fraud-service      # OOMKilled? probe failures?
kubectl logs -n payguard deploy/fraud-service --tail=300
kubectl get scaledobject fraud-service -n payguard -o yaml | grep -i paused   # paused by a chaos test?
```

| Finding | Cause and fix |
|---|---|
| Liveness OK, readiness 503 | Valkey unreachable (velocity features live there): check `valkey` and the NetworkPolicy; the pod rejoins when Valkey answers |
| `OOMKilled` | Model + SHAP memory: raise the memory limit (`services.fraud-service.resources`) or reduce workers |
| Crash at start-up after a model or rules change | Roll back: redeploy the previous image tag, or `PUT /api/fraud/rules` with the last good rules (expressions are validated, so this is rare) |
| Running but slow (p99 high) | CPU starvation (check node pressure), Valkey latency, or consumer lag: scale out (KEDA does so up to 6 on lag) |
| Scaled to zero | Someone paused KEDA: `kubectl annotate scaledobject fraud-service -n payguard autoscaling.keda.sh/paused-replicas-` |

## Mitigation

Restore fraud-service (restart, roll back, add replicas). The queued `ScoreRisk` commands are consumed from Kafka on
recovery; `RiskScored` events for payments that already moved to review are ignored by the state machine, so there
is no double decision.

## Afterwards: clear the review backlog

Cases opened with `FRAUD_SERVICE_UNAVAILABLE` still need a human decision. Analysts can filter the case list, use the
copilot summary, and approve or decline. For a large backlog, prioritise by amount and customer history; the
fraud-service what-if endpoint (`POST /api/fraud/score`) gives the score the payment would have had.

## Verify

Decisions/s back to normal, `FraudServiceDown` resolved, risk-stage saga timeouts at 0, new payments COMPLETED
without review. Practise this with `bash chaos/kill-fraud-service.sh`.
