# PayGuard traffic simulator

Generates realistic and fraudulent payments through the public API (gateway + Keycloak), for demos and
load tests. Python 3.13, asyncio + httpx, rich live statistics.

```bash
cd tools/simulator
uv sync
uv run python -m simulator --tps 2 --duration 300 --fraud-rate 0.03 --scenario mixed
```

## What it does

1. Logs in the 30 simulator customers (`rohan-k` .. `bhavana-r`, accounts `PG-000-06-IN` .. `PG-000-35-IN`)
   with the Keycloak password grant (client `payguard-cli`, realm `payguard`). The five main demo customers
   (`sanidhya-s` .. `parth-n`) are left out on purpose, so their balances only change when you use them; add
   them with `--users` if you want them in the traffic. Tokens are cached and refreshed a minute before expiry
   (refresh token first, full login as fallback; a 401 from the API forces a new token).
2. Discovers accounts with `GET /api/accounts/me` per user and payees with `GET /api/accounts/merchants`
   plus the other users' accounts. If discovery fails, it falls back to the deterministic seed IDs from
   `docs/contracts.md` section 5.
3. Sends `POST /api/payments` at the requested rate (token bucket, bounded concurrency). Every payment has
   a fresh `Idempotency-Key`; 409/429/5xx and network errors are retried with the **same** key, so the
   gateway/payment-service replay the stored response instead of creating a duplicate
   (`Idempotency-Replayed: true` responses are counted as "replays").
4. Shows live statistics (sent, 202, 4xx, 5xx, retries/replays, latency p50/p95/p99, per scenario) and
   prints a JSON summary to stdout at the end (`--summary-file` also writes it to disk).

Passwords follow the demo realm's convention, first name + `123!` (`rohan-k` logs in with `Rohan123!`).
They are public test values for the local stack only.

## Scenarios

`--scenario mixed` (default) sends normal traffic and starts fraud scenarios so that roughly
`--fraud-rate` of all payments are fraudulent. Any single scenario can also be run on its own:

| Scenario | Pattern (mirrors the fraud-service training data) | Expected outcome |
|---|---|---|
| `normal` | Persona's usual device and home IP, country IN, everyday merchants and known payees, log-normal amounts | APPROVE |
| `card_testing` | 6-12 tiny payments (INR 1-49) within seconds to gift-card/streaming merchants from a new device and foreign IP, API/CARD channel | VELOCITY_BURST, high score |
| `account_takeover` | New device, foreign IP, foreign country, 20-40x the usual amount to a first-time beneficiary | REVIEW/DECLINE |
| `mule_ring` | 4-6 customers sharing one device and IP pay the same collector account | DEVICE_MULE_RING |
| `impossible_travel` | A normal payment from IN, then 20-40 s later one from GB/US/SG/AE on a new device | IMPOSSIBLE_TRAVEL (DECLINE) |
| `structuring` | 3-5 identical round amounts just under limits (9,000 / 19,000 / 24,000 / 49,000) to a new payee | REVIEW |
| `high_risk_merchant` | Bursts of INR 1,500-6,000 to the casino (7995, Deltin Casino) and crypto (6051, CoinDCX) merchants | REVIEW |
| `blocked_country` | One payment from KP, IR, SY or CU | BLOCKED_COUNTRY (DECLINE) |

## Choosing a rate

There are only 30 simulator customers. `velocity_1m` counts payments per account per minute and the
`VELOCITY_BURST` rule fires above 5, so **above roughly 2 TPS every account looks like a burst** and most
payments go to REVIEW. Use `--tps 1`-`2` for a realistic demo and higher rates (`--tps 20`) for load tests,
where many REVIEW decisions are expected. Account balances are finite: long, fast runs eventually produce
`INSUFFICIENT_FUNDS` failures (top up with `POST /api/accounts/{id}/deposit` as an admin, e.g. `jayanth-a`).

## Options

| Flag | Default | |
|---|---|---|
| `--base-url` | `http://localhost:8080` (env `PAYGUARD_BASE_URL`) | API gateway |
| `--keycloak-url` | `http://localhost:8180` (env `PAYGUARD_KEYCLOAK_URL`) | Keycloak base URL |
| `--realm` / `--client-id` | `payguard` / `payguard-cli` | |
| `--users` | the 30 simulator customers (`rohan-k,...,bhavana-r`) | comma-separated Keycloak usernames |
| `--tps` / `--duration` | `2` / `60` | payments per second / seconds |
| `--scenario` | `mixed` | see the table above |
| `--fraud-rate` | `0.03` | mixed mode only |
| `--seed` | random | reproducible traffic plan |
| `--concurrency` | `32` | max in-flight requests |
| `--max-retries` / `--timeout` | `3` / `10` | per payment / per request (seconds) |
| `--no-live` | live table on a TTY | plain progress lines (automatic when stdout is not a terminal) |
| `--summary-file` | none | write the JSON summary to a file |

The exit code is 0 on success, 1 when payments were sent but none was accepted (wrong URLs, credentials or
a stack that is down) and 2 when no usable customer could be logged in.

## Docker / compose

```bash
docker build -t payguard/simulator:local tools/simulator
docker compose --profile sim run --rm simulator \
  --base-url http://api-gateway:8080 --keycloak-url http://keycloak:8080 \
  --tps 5 --duration 120 --scenario mixed --fraud-rate 0.03
```

Inside the compose network the token is fetched from `http://keycloak:8080`; Keycloak is configured with
a fixed public hostname, so the token's issuer is still `http://localhost:8180/realms/payguard` and the
services accept it.

## Tests

```bash
uv run pytest
uv run ruff check . && uv run ruff format --check .
```
