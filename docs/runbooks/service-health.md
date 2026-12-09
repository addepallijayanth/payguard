# Runbook: Service down or slow

**Alerts:** `PayGuardServiceDown` (critical: Prometheus cannot scrape api-gateway, payment-, account-, case- or
notification-service for 2 minutes), `HighP99Latency` (warning: p99 HTTP latency above 1 s for 10 minutes; SLO p95 <
300 ms, p99 < 800 ms).

## Impact by service

| Service | When it is down |
|---|---|
| api-gateway | Everything external fails (SPA, API, WebSocket). Internal sagas keep running |
| payment-service | No new payments (gateway returns 503 via its circuit breaker); in-flight sagas resume on restart (state is in PostgreSQL, events in Kafka) |
| account-service | Holds and settlements wait in Kafka; sagas may hit the 30 s reserve deadline (FAILED, compensated); account pages 503 |
| case-service | Analyst queue unavailable; `OpenCase` commands wait in Kafka |
| notification-service | No live updates; the SPA falls back to polling/refresh. Nothing is lost |

## Triage

```bash
# Compose
docker compose ps
docker compose logs --tail=200 <service>
curl -s localhost:<port>/actuator/health/readiness        # 8080 gateway, 8081 payment, 8082 account, 8083 case, 8084 notification

# Kubernetes
kubectl get pods -n payguard
kubectl describe pod -n payguard -l app.kubernetes.io/name=<service>   # OOMKilled, probe failures, Pending
kubectl logs -n payguard deploy/<service> --previous --tail=200          # logs of the crashed container
kubectl top pods -n payguard                                              # needs metrics-server
```

| Finding | Fix |
|---|---|
| `OOMKilled` | Raise the memory limit (`runtimeDefaults.java.resources` or the service entry); JVM heap is 75% of the limit |
| Readiness DOWN with `db` | PostgreSQL unreachable or pool exhausted (Hikari pending > 0): check `payguard-pg` / `postgres` |
| Stuck in `Init` | The wait-for-dependencies init container is waiting for PostgreSQL/Kafka/Valkey: fix that dependency |
| `Pending` | Not enough node resources: `kubectl describe` shows why; free resources or add a node |
| Latency high, no errors | Slow dependency: open a slow trace in Tempo to see whether time goes to the DB, a synchronous call (payment -> account) or GC (Platform dashboard: GC pause) |
| 429s | Gateway rate limit (50 req/s per user): expected under load tests from few users |

## Mitigation

Restart (`docker compose restart <svc>` / `kubectl rollout restart deploy/<svc> -n payguard`), roll back a bad
deployment (`helm rollback payguard -n payguard`, or revert in Git with Argo CD), or scale out the bottleneck.
Spring graceful shutdown and the preStop delay make restarts lossless for in-flight HTTP requests; Kafka redelivers
anything not yet committed.

## Verify

Targets up in Prometheus, p99 back under 800 ms on the *Platform* dashboard, Postman *Security negatives* and smoke
test green (`k6 run perf/k6/smoke.js`).
