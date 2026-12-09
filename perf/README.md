# Performance tests (k6)

Two [k6](https://grafana.com/docs/k6/latest/) scripts (free, open source) measure PayGuard through the API gateway,
exactly as a client would.

| Script | Purpose | Shape | Pass/fail thresholds |
|---|---|---|---|
| `k6/smoke.js` | Prove the stack works end to end (after `up`, after a deploy, nightly in CI) | 2 VUs, 10 journeys: accounts, payees, idempotent payment + replay, poll until the saga settles | errors < 1%, checks > 99%, p95 < 1 s |
| `k6/payment-load.js` | Measure throughput and latency of payment creation | Open model (`ramping-arrival-rate`): 1 min warm-up at 40% of peak, 2 min ramp, sustain at `PEAK_RATE` (default 50 payments/s for 3 min), 30 s ramp-down | `http_req_failed < 1%`, POST p95 < 300 ms, p99 < 800 ms, checks > 99% |

`payment-load.js` logs in `cust01`..`cust20` once in `setup()` (Keycloak password grant, client `payguard-cli`), then
every iteration sends `POST /api/payments` with a fresh `Idempotency-Key`: 70% to low-risk merchants, 30%
person-to-person to the next customer (balances keep circulating), amounts 1.00-20.00 INR. A VU re-logs in on `401`,
so long runs survive the 15-minute token lifetime.

## Install k6

```bash
winget install GrafanaLabs.k6     # Windows
brew install k6                   # macOS
# Linux: https://grafana.com/docs/k6/latest/set-up/install-k6/
k6 version                        # scripts work with k6 v1.x and v2.x
```

## Run

From the **repository root** (summaries are written to `perf/results/`), with the stack running:

```bash
# Docker Compose stack (defaults: http://localhost:8080 and http://localhost:8180)
k6 run perf/k6/smoke.js
k6 run perf/k6/payment-load.js

# kind cluster (bash deploy/k8s/bootstrap.sh)
k6 run -e BASE_URL=http://localhost -e KEYCLOAK_URL=http://localhost/auth perf/k6/payment-load.js

# Push harder or longer
k6 run -e PEAK_RATE=100 -e SUSTAIN=5m perf/k6/payment-load.js

# Live HTML dashboard while it runs (built into k6) and an exported report
K6_WEB_DASHBOARD=true K6_WEB_DASHBOARD_EXPORT=perf/results/report.html k6 run perf/k6/payment-load.js
```

PowerShell: `$env:K6_WEB_DASHBOARD="true"; k6 run perf/k6/payment-load.js` (open http://localhost:5665 during the run).

| Variable | Default | Meaning |
|---|---|---|
| `BASE_URL` | `http://localhost:8080` | API gateway |
| `KEYCLOAK_URL` | `http://localhost:8180` | Keycloak (public URL; must match the token issuer the services expect) |
| `PAYGUARD_DEMO_PASSWORD` | `PayGuard-2026` | Demo users' password (local test value from the realm file) |
| `PEAK_RATE` | `50` | Payments per second at peak (load test) |
| `SUSTAIN` | `3m` | How long to hold the peak |
| `CUSTOMERS` | `20` | How many of `cust01`..`cust20` send payments |
| `SUMMARY_DIR` | `perf/results` | Where `handleSummary` writes JSON and text summaries |

The exit code is non-zero when a threshold fails, so the scripts can gate a pipeline.

## Read the results

* **k6 summary** (terminal and `perf/results/summary.txt`): look at `http_req_duration{endpoint:create_payment}`
  (p95, p99), `http_req_failed`, `iterations`/`payments_accepted` (throughput) and `dropped_iterations` (k6 could not
  start iterations on time: the system or the load generator is saturated).
* **Grafana** (http://localhost:3001 with Compose, or http://localhost/grafana/ on kind with `--with-monitoring`):
  * *PayGuard - Payments*: payments/s, status transitions, end-to-end saga latency (create -> COMPLETED), saga timeouts.
  * *PayGuard - Platform*: gateway p50/p95/p99, consumer lag (did the Kafka consumers keep up?), outbox backlog, JVM
    heap/GC, Hikari pool usage (pending connections mean the pool is the bottleneck).
  * *PayGuard - Fraud detection*: scoring latency and decisions.
* **Tempo**: open a slow request's trace (Grafana Explore) to see where the time went: gateway, payment-service, DB,
  Kafka, fraud scoring, settlement.

### Things to know before you trust a number

* **The API is asynchronous.** `POST /api/payments` returns `202` after the payment and its outbox event are committed;
  the saga (reserve, score, settle) runs afterwards over Kafka. The HTTP latency is the client-facing latency; the
  *end-to-end* latency is the `payguard_payment_e2e_seconds` histogram on the Payments dashboard. Report both.
* **Most load-test payments end in REVIEW, and that is expected.** There are only 23 demo customers (alice, bob, carol,
  cust01..cust20) and `VELOCITY_BURST` reviews any account paying more than 5 times a minute, so any traffic above
  roughly 2 payments/s trips the rule. At 50 payments/s each of the 20 load customers pays ~150 times a minute, far
  beyond human behaviour: the fraud engine correctly sends most payments to review and the case queue grows. The test
  measures API and pipeline throughput, not the business mix; use the simulator
  (`docker compose --profile sim up simulator`) at a low rate for realistic approve/review/decline ratios.
* **Rate limit:** the gateway allows 50 requests/s per user (burst 100). With 20 customers the default peak is ~2.5/s per
  user; beyond ~1,000 payments/s you would be measuring the rate limiter.
* **The laptop is the load generator too.** k6, 20+ containers and the JVMs share the same CPU. Close other apps, give
  Docker enough memory (12 GB+), run the test twice and keep the second run (warm JIT, warm caches).

## Record results

After a clean run, fill the *Results* table in the root `README.md`:

| Metric | Where to read it |
|---|---|
| Sustained throughput (payments/s) | `PEAK_RATE` you held with `http_req_failed < 1%` and `dropped_iterations` = 0 |
| API latency p95 / p99 | `http_req_duration{endpoint:create_payment}` in the k6 summary |
| End-to-end saga p95 (create -> COMPLETED) | *Payments* dashboard, "End-to-end payment latency" panel |
| Fraud scoring p99 | *Fraud detection* dashboard, "Scoring p99" |
| Consumer lag at peak | *Platform* dashboard, "Consumer lag by group" (should return to ~0 after the ramp-down) |
| Ledger after the run | `bash chaos/verify-ledger.sh` (must report balanced) |

Write down the machine as well (for example "Ryzen 7 / 16 GB, Docker Desktop with 12 GB, Compose"), keep the
`perf/results/payment-load-<timestamp>.json` file and take screenshots of the three dashboards during the sustain phase.

Report results as: sustained payments/s, API p95/p99, the machine used, and confirmation that the ledger still
reconciles afterwards. Use Grafana and Tempo to identify what limited the throughput.
