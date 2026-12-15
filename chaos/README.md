# Chaos experiments

Small, repeatable failure-injection experiments that prove PayGuard's resilience claims instead of asserting them.
Each script follows the classic chaos-engineering loop: **steady state -> hypothesis -> inject a failure under load
-> restore -> verify the invariants**. They need only `bash` and `curl` (Git Bash on Windows, macOS, Linux, WSL) and
work against Docker Compose (default) or the kind cluster (`--k8s`).

| Script | Failure injected | Invariant checked |
|---|---|---|
| `kill-fraud-service.sh` | fraud-service stopped (or `--kill`ed) for 30 s | No payment lost, none approved unscored; unscored payments go to review |
| `pause-kafka.sh` | Kafka broker paused (Compose) / broker pod deleted (kind) | API keeps accepting payments; outbox backlog drains; nothing lost |
| `restart-account-service.sh` | Ledger service restarted (or `--kill`ed) | No double reserve/settle; in-flight sagas complete; ledger balanced |
| `verify-ledger.sh` | none (verification only) | Ledger reconciles; audit hash chain intact |

Every experiment ends with the same two verifications and exits non-zero if either fails:

1. **No payment lost or stuck:** every payment that got `202 Accepted` during the run is polled until it reaches
   `COMPLETED`, `DECLINED`, `FAILED` or `IN_REVIEW` (default timeout 150 s). Nothing may stay `PENDING`,
   `FUNDS_RESERVED` or `APPROVED`.
2. **Money is conserved:** `GET /api/ledger/integrity` (admin) reports a balanced double-entry ledger and every account
   balance equals the sum of its entries.

## Running

```bash
docker compose up -d --build              # or: bash deploy/k8s/bootstrap.sh
bash chaos/kill-fraud-service.sh          # add --k8s for the kind cluster
bash chaos/pause-kafka.sh
bash chaos/restart-account-service.sh
bash chaos/verify-ledger.sh
```

Open Grafana first (http://localhost:3001 with Compose, or http://localhost/grafana/ on kind with `--with-monitoring`) and keep the
dashboards named below on screen while the script runs. Use a 15-minute time range with 5 s auto-refresh.

| Variable | Default | Meaning |
|---|---|---|
| `LOAD_RATE` | `1` | Background payments per second (from the simulator customers `rohan-k` .. `bhavana-r`, 1-20 INR to Swiggy Instamart) |
| `LOAD_USERS` | `30` | How many simulator customers send them (max 30) |
| `ADMIN_USER`, `ANALYST_USER` | `jayanth-a`, `deepika-p` | Staff logins for the ledger check and the case queue (password = first name + `123!`) |
| `BASELINE`, `OUTAGE`, `RECOVERY`, `PAUSE_SECONDS` | see each script | Phase lengths in seconds |
| `SETTLE_TIMEOUT` | `150` | How long to wait for in-flight sagas before declaring a payment lost |
| `BASE_URL`, `KEYCLOAK_URL` | Compose or kind URLs | Override the endpoints |
| `KEEP_WORK_DIR=1` | unset | Keep the per-run data (sent payments, final statuses) in a temp folder |

The default rate keeps each customer at about 2 payments a minute, below the `VELOCITY_BURST` rule (more than 5 a
minute), so the steady state is "almost everything approved and completed" and the effect of the failure stands out.

---

## 1. fraud-service disappears (`kill-fraud-service.sh`)

**Steady state:** payments are scored in milliseconds; most are approved and complete within a second or two.

**Hypothesis:** if fraud scoring is unavailable, no payment is lost and **none is approved without a score**. The saga
waits 5 s for `RiskScored`, then moves the payment to `IN_REVIEW` with `openReason = FRAUD_SERVICE_UNAVAILABLE` (a
MEDIUM-priority case with a 4-hour SLA). When fraud-service returns, scoring resumes; `RiskScored` events that arrive
late for payments already in review are ignored by the state machine.

**Steps:** 20 s baseline -> stop fraud-service (Compose `docker compose stop`, or `--kill` for SIGKILL; kind: KEDA
`autoscaling.keda.sh/paused-replicas: "0"`, because KEDA owns the replica count) -> 30 s outage -> start it and wait
for health -> 40 s recovery -> verify.

**Expected outcome:** the share of `IN_REVIEW` jumps during the outage and returns to normal afterwards; new
`FRAUD_SERVICE_UNAVAILABLE` cases appear in the analyst queue (the script counts them); the
`FraudServiceDown` and `SagaTimeoutSpike` alerts fire on Compose's Prometheus; zero lost payments; ledger balanced.

**Watch in Grafana:**
* *PayGuard - Payments*: "Status transitions / s" (IN_REVIEW up, COMPLETED down), "Saga timeouts per minute by stage"
  (`stage=risk`), "Open fraud cases".
* *PayGuard - Platform*: "Consumer lag by group" (`fraud-service` lag builds while it is down, drains on restart).
* *PayGuard - Fraud detection*: "Decisions / s" drops to zero, then recovers.

## 2. Kafka becomes unavailable (`pause-kafka.sh`)

**Steady state:** outbox backlog near 0, consumer lag near 0.

**Hypothesis:** the transactional outbox decouples the API from the broker. While Kafka is down,
`POST /api/payments` still answers `202` (the payment row and its outbox event commit in one PostgreSQL transaction),
the backlog grows instead of events being lost, and when the broker returns the relay drains it and the sagas finish.
If the outage outlasts the 30 s reserve timeout (`PAUSE_SECONDS=45`), the oldest payments fail with
`RESERVE_TIMEOUT` and any hold that is placed late is released by compensation (`ReleaseFunds`): still no money lost.

**Steps:** 20 s baseline -> `docker compose pause kafka` for `PAUSE_SECONDS` (default 20; the script prints the outbox
backlog from Prometheus every 5 s) -> `docker compose unpause kafka` -> watch the drain -> verify. On kind the broker
pod is deleted instead; Strimzi recreates it from its PersistentVolumeClaim and the script waits for the `Kafka`
resource to be `Ready`.

**Expected outcome:** HTTP answers stay `202`; `payguard_outbox_pending` climbs during the outage and returns to 0
within seconds of recovery; the `OutboxBacklog` alert may fire on longer pauses; zero lost payments; ledger balanced.

**Watch in Grafana:**
* *PayGuard - Platform*: "Outbox backlog by service", "Outbox published / s and publish failures / s", "Consumer lag".
* *PayGuard - Payments*: "End-to-end payment latency" (p99 jumps by roughly the outage length, then recovers).

## 3. The ledger service restarts or crashes (`restart-account-service.sh`)

**Steady state:** holds reserved and settled at the payment rate; ledger balanced.

**Hypothesis:** account-service owns the money, so a restart must never double-reserve, double-settle or drop a
command. Kafka redelivers anything not committed (at-least-once); the idempotent consumer (`processed_event` table) and
the conditional hold updates make redelivery harmless. Requests that need account-service synchronously may fail fast
(circuit breaker, `503` problem+json) during the restart; clients retry with the same `Idempotency-Key` safely.

**Steps:** 20 s baseline -> graceful `docker compose restart account-service` (Spring graceful shutdown drains
in-flight work), or `--kill` to crash it with SIGKILL so offsets are not committed (kind: rolling restart, or a
force-deleted pod) -> wait for readiness -> 60 s recovery -> verify.

**Expected outcome:** a short dip in completions and a lag spike on the `account-service` consumer group, then
recovery; with `--kill` some commands are processed twice by Kafka but applied once (holds and journals unchanged);
zero lost payments; ledger balanced; `GET /api/ledger/integrity` shows `accountsMismatched: 0`.

**Watch in Grafana:**
* *PayGuard - Platform*: "Consumer lag by group" (`account-service`), "Circuit breakers not CLOSED"
  (`account-service` breaker in payment-service/gateway), "HTTP 5xx ratio".
* *PayGuard - Payments*: "Fund holds / s (reserved vs rejected)", "Ledger integrity" (must stay BALANCED).

## 4. Verify the invariants (`verify-ledger.sh`)

Runs the ledger reconciliation and the audit hash-chain verification with an admin token. Run it after every
experiment, load test or demo. Exit code 0 means both hold.

---

## Recording results

Run each experiment three times on a warm stack and record the outcome (for example: "fraud scoring stopped under
load 3 times, 0 of N payments lost, all unscored payments went to review"):

| Experiment | Runs | Payments accepted | Lost / stuck | Routed to review | Ledger balanced | Recovery time |
|---|---|---|---|---|---|---|
| kill fraud-service (30 s) | 3 | | 0 | | yes | |
| pause Kafka (20 s) | 3 | | 0 | | yes | |
| pause Kafka (45 s, timeout path) | 3 | | 0 | | yes | |
| restart account-service (graceful) | 3 | | 0 | | yes | |
| restart account-service (`--kill`) | 3 | | 0 | | yes | |

*Recovery time* = from restoring the component until consumer lag and outbox backlog are back to their baseline
(read it on the Platform dashboard).

## Going further

* Network faults (latency, packet loss between services) need a proxy such as Toxiproxy, or Chaos Mesh / LitmusChaos
  on Kubernetes; both are open source and run on kind.
* Run an experiment while `k6 run perf/k6/payment-load.js` is active to see the same invariants hold at peak load.
* The runbooks in [`docs/runbooks/`](../docs/runbooks) describe how an on-call engineer would handle each of these
  failures in production.
