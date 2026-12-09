# PayGuard Postman collection

`PayGuard.postman_collection.json` (Postman Collection v2.1) is an executable specification of the API in
[`docs/contracts.md`](../docs/contracts.md): **64 requests and 130+ assertions** across 9 folders.

| Folder | What it proves |
|---|---|
| Auth | Password grant with the dev client `payguard-cli`, token lifetime (15 min), issuer, audience `payguard-api`, realm roles, OIDC discovery, wrong password rejected |
| Accounts | Own accounts only, money as integer minor units + decimal strings, merchant directory, masked beneficiary lookup, ledger paging, holds, card tokenisation (PAN never echoed), `X-Correlation-Id` echo |
| Payments | `202` + `Location`; replay with the same `Idempotency-Key` returns the stored response with `Idempotency-Replayed: true`; same key + different body is `422`; the saga settles (polled); listing; analyst KPIs; missing key is `400` |
| Fraud | Model card (18 features), rules, what-if scoring (blocked country is declined), link analysis, PSI drift |
| Cases | Seeds review cases deterministically with a velocity burst (9 small payments by `carol` trip `VELOCITY_BURST`), then list, get, assign, approve, `409` on a second decision, decline with a fraud label, audit trail, stats, and checks that the approved payment completes and the declined one is `ANALYST_DECLINED` |
| Ledger & Audit | Double-entry reconciliation is balanced; hash-chained audit log verifies |
| AI Copilot | Status, case summary, SAR draft, knowledge search (tolerant unless `copilotEnabled=true`) |
| Admin | Dead-letter topics: list, peek, replay; balanced deposit changes the balance by exactly the amount |
| Security negatives | No/garbage/tampered token is `401`; alice reading bob's account is `404` (existence never revealed); customer on analyst/admin endpoints is `403`; paying from someone else's account is refused; invalid body is `400` problem+json with one error per field and no stack trace |

## How tokens work

The **collection-level pre-request script** fetches access tokens from Keycloak with the password grant for
`alice`, `bob`, `carol`, `analyst` and `admin` (list in the `tokenUsers` variable), and caches each one in
collection variables (`token_<user>`, `token_<user>_exp`) until 30 seconds before it expires. Every folder picks the
token it needs (`Authorization: Bearer {{token_alice}}`, `{{token_analyst}}`, ...). You never paste tokens by hand.

> The password grant and the shared demo password (`PayGuard-2026`, defined in `infra/keycloak/payguard-realm.json`)
> are **local demo values**. Real users sign in through the SPA with Authorization Code + PKCE (`payguard-web`).

## Environments

| File | Use with | `baseUrl` | `keycloakUrl` |
|---|---|---|---|
| `environments/local.postman_environment.json` | `docker compose up` | `http://localhost:8080` | `http://localhost:8180` |
| `environments/kind.postman_environment.json` | `bash deploy/k8s/bootstrap.sh` | `http://localhost` | `http://localhost/auth` |

Set `copilotEnabled` to `true` when the AI copilot runs (`docker compose --profile ai up -d` or `bootstrap.sh --with-ai`);
then the AI folder requires `200` responses instead of tolerating an unavailable service.

## Run it in the Postman app

1. **Import** both the collection and an environment (File, Import, select the files).
2. Pick the environment in the top-right selector.
3. Right-click the collection, **Run collection**, then **Run PayGuard API**.

Run the **whole collection** (or a whole folder): a few requests poll (for example "Get payment (polls until the saga
settles)") or loop (the velocity burst) with `pm.execution.setNextRequest`, which only happens inside a collection run.
Sending one of them on its own just sends it once.

## Run it headless with Newman (CLI) and an HTML report

Newman needs Node.js (24 LTS is fine). Versions below were current in December 2026; newer patch versions work too.

```bash
npm install -g newman@6.2.3 newman-reporter-htmlextra@1.23.1

# Docker Compose stack
newman run postman/PayGuard.postman_collection.json \
  -e postman/environments/local.postman_environment.json \
  -r cli,htmlextra,junit \
  --reporter-htmlextra-export reports/newman/payguard.html \
  --reporter-htmlextra-title "PayGuard API tests" \
  --reporter-junit-export reports/newman/payguard.xml

# kind cluster
newman run postman/PayGuard.postman_collection.json -e postman/environments/kind.postman_environment.json -r cli
```

Useful options:

| Option | Why |
|---|---|
| `--folder "Security negatives"` | Run one folder (repeat the flag for several) |
| `--env-var copilotEnabled=true` | Override an environment value without editing the file |
| `--timeout-request 15000` | Allow slow first calls on a cold laptop (JIT warm-up) |
| `--bail` | Stop at the first failing request |

Open `reports/newman/payguard.html` for a per-request report with request/response bodies and assertion results.
GitHub Actions runs the same command in `.github/workflows/e2e.yml` (manual and nightly) and uploads the report as an
artifact.

> Newman is still released and works, but Postman now steers users towards the Postman CLI (`postman collection run`),
> which runs the same collection file. Either is fine for this project.

## Re-running

The collection is safe to re-run against the same stack: every payment uses a fresh idempotency key, the velocity burst
creates new review cases each time, and the deposit test compares balances before and after. Each run adds a few
small payments for `alice` and `carol` and tops up `bob` by 1,000.00 INR.

## Troubleshooting

| Symptom | Fix |
|---|---|
| Every request fails with `401` | The token issuer must match the URL services expect: `http://localhost:8180/realms/payguard` with Compose, `http://localhost/auth/realms/payguard` with kind (use `localhost`, not `127.0.0.1`). Check the "OIDC discovery document" request. |
| "Token request failed" in the Postman console | Keycloak is still starting (it imports the realm on first boot), or the environment is not selected. |
| The Cases folder finds no review case | fraud-service and the saga must be running; check `docker compose logs fraud-service payment-service`. With fraud-service down, payments still reach review after the 5 s fail-safe timeout. |
| `429 Too Many Requests` | The gateway rate limit is 50 requests/s per user; do not run several collection runs in parallel with the same users. |
