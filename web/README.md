# PayGuard Web

The PayGuard web console: one React single-page app that serves three audiences, each gated by its Keycloak realm role.

| Role | Lands on | What it does |
|---|---|---|
| `CUSTOMER` | `/app` | Balances, idempotent payments with a live saga timeline, payment history |
| `ANALYST` | `/analyst/live` | Real-time monitor, case queue with SLA countdowns, case investigation with an AI copilot, account explorer |
| `ADMIN` (also `ANALYST`) | `/admin/system` | Ledger integrity and audit-chain checks, dead-letter replay, fraud rules editor, model and drift insights, scoring playground |

> Screenshots: _placeholders, add captures of the dashboard, live monitor, case detail and copilot here._
>
> `docs/screenshots/customer-dashboard.png` · `docs/screenshots/live-monitor.png` · `docs/screenshots/case-detail.png` · `docs/screenshots/rules-editor.png`

---

## Quick start

Requirements: **Node 24 LTS** (see `.nvmrc`) and the backend stack running (`docker compose up` from the repository root), or at least Keycloak on `:8180` and the API gateway on `:8080`.

```bash
cd web
npm install
npm run dev          # http://localhost:5173 (proxies /api and /ws to the gateway on :8080)
```

Sign in with one of the demo users from the realm: customers `Sanidhya-S`, `Ajit-M`, `Jyesta-V`, `Aakash-D`, `Parth-N`
(and 30 simulator customers), analysts `Deepika-P` and `Priyanka-S`, admin `Jayanth-A`. Passwords follow the realm
convention first name + `123!` (`Sanidhya123!`; `Priyanka-S` uses `Priya123!`). Keycloak stores usernames in lower case,
so any capitalisation works, and the email (`sanidhya.sharma@payguard.com`) works too. The full list is in the repository
README; passwords are never stored in this app.

Accounts have human account numbers: `PG-000-01-IN` / `PG-000-01-US` for customers and `PGM-000-01-IN` for merchants.
On **Send money**, the *Account number* tab looks a payee up by number (any case) and shows a masked name to confirm.
The app never shows the internal account UUID: screens, links and addresses (`/analyst/accounts/PG-000-01-IN`,
`/app/send?from=PG-000-01-US`) use the account number, which is swapped for the UUID only in API calls.

| Script | Purpose |
|---|---|
| `npm run dev` | Vite dev server on port 5173 (strict port, because Keycloak redirect URIs are port specific) |
| `npm run build` | Type-check (`tsc -b`) and produce the production bundle in `dist/` |
| `npm run preview` | Serve `dist/` on port 5173 with the same proxy |
| `npm run lint` | ESLint 9 flat config (typescript-eslint, react-hooks, react-refresh) |
| `npm test` | Vitest + Testing Library (jsdom); `npm run test:run` for a single CI run |
| `npm run test:e2e` | Playwright against the full stack on http://localhost:3000 |
| `npm run format` | Prettier |

Point the dev proxy at another gateway with `PAYGUARD_GATEWAY_URL=http://localhost:9080 npm run dev`.

> There is no committed `package-lock.json` yet. Run `npm install` once and commit the generated lockfile; the Dockerfile then switches to `npm ci` automatically.

---

## Runtime configuration

The bundle contains no environment-specific values. `index.html` loads `/config.js` before the app, which defines `window.__PAYGUARD_CONFIG__`:

```js
window.__PAYGUARD_CONFIG__ = {
  keycloakUrl: 'http://localhost:8180',
  realm: 'payguard',
  clientId: 'payguard-web',
  apiBaseUrl: '',            // '' = same origin (nginx or the Vite proxy forwards /api)
  environment: 'local',      // badge in the top bar
  links: { grafana: '…', kafkaUi: '…', swagger: '…', keycloak: '…' },
};
```

- **Development:** `public/config.js` holds the defaults above.
- **Container:** `nginx/40-runtime-config.sh` runs from `/docker-entrypoint.d/` on every start and rewrites `/usr/share/nginx/html/config.js` from the environment, so one image is promoted unchanged across environments.

| Variable | Default | Used for |
|---|---|---|
| `KEYCLOAK_URL` | `http://localhost:8180` | Public Keycloak origin (OIDC redirects, token refresh, CSP) |
| `KEYCLOAK_REALM` | `payguard` | Realm |
| `KEYCLOAK_CLIENT_ID` | `payguard-web` | Public client (Authorization Code + PKCE S256) |
| `GATEWAY_UPSTREAM` | `http://api-gateway:8080` | Where nginx proxies `/api`, `/ws`, `/openapi`, `/swagger-ui`, `/webjars`, `/v3` |
| `PAYGUARD_ENVIRONMENT` | `local` | Environment badge |
| `PAYGUARD_API_BASE_URL` | _(empty)_ | Call the gateway directly instead of through nginx (then the gateway must allow CORS) |
| `PAYGUARD_CSP_CONNECT_EXTRA` | _(empty)_ | Extra `connect-src` origins for the CSP, e.g. that gateway origin |
| `PAYGUARD_WS_URL` | _(derived)_ | Explicit STOMP endpoint; otherwise `ws(s)://<page host>/ws` |
| `GRAFANA_URL`, `KAFKA_UI_URL`, `SWAGGER_URL`, `KEYCLOAK_ADMIN_URL` | localhost ports from the compose file | Links on *System health* |
| `NGINX_PORT` | `80` | Listen port (use `8080` when running unprivileged where port 80 is not allowed) |

---

## Docker

```bash
docker build -t payguard/web:local web
docker run --rm -p 3000:80 \
  -e KEYCLOAK_URL=http://localhost:8180 \
  -e GATEWAY_UPSTREAM=http://host.docker.internal:8080 \
  payguard/web:local
```

- Multi-stage: `node:24-alpine` builds, `nginx:stable-alpine` serves.
- Hashed assets under `/assets/` are cached for a year (`immutable`); `index.html`, `config.js` and `theme-init.js` are `no-cache`.
- gzip for text assets; SSE (`/api/copilot/chat`) is proxied with `proxy_buffering off`; `/ws` gets WebSocket upgrade headers and a one-hour read timeout.
- Security headers on SPA responses: a strict CSP (`script-src 'self'`, no `unsafe-eval`; `connect-src`, `frame-src` and `form-action` allow the configured Keycloak origin; WebSockets to the same host are listed explicitly for Safari), `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy`, `Permissions-Policy`, `COOP`.
- Non-root friendly: runtime paths are owned by the `nginx` user (uid 101) and the pid file lives in `/tmp`. Run with `--user 101` (plus `NGINX_PORT=8080` where binding to port 80 is not permitted).
- `GET /healthz` returns `ok` for container health checks.

---

## Architecture

```
src/
  main.tsx              Keycloak login (login-required, PKCE S256) before React renders
  App.tsx               Providers: theme → TanStack Query → auth → STOMP → tooltips → router + toasts
  router.tsx            Lazy routes + role guards (RequireRole) + error boundary
  config.ts             window.__PAYGUARD_CONFIG__ + WebSocket URL derivation
  api/                  fetch client, RFC 9457 ApiError, endpoint modules, SSE parser, query keys
  auth/                 keycloak-js adapter, token provider, roles, guards
  realtime/             STOMP manager, provider, subscription hook, live event store, bridges
  components/ui/        Hand-written shadcn-style primitives (Radix + cva + tailwind-merge)
  components/shared/    Domain components: badges, MoneyText, KpiCard, DataTable, PaymentTimeline, RiskGauge…
  components/charts/    Recharts wrappers that follow the light/dark theme
  components/layout/    App shell: collapsible sidebar, top bar, connection indicator, user menu
  features/             Send-money schema and payee picker, payment detail, live feed, case tools, AI copilot
  pages/                customer/, analyst/, admin/ route components
  lib/                  money (minor units, en-IN/en-US formatting), dates, labels, clipboard, uuid
```

### Key design decisions

- **Auth.** `keycloak-js` 26 with Authorization Code + PKCE (S256), `checkLoginIframe: false`. Tokens stay in memory and are refreshed ahead of expiry (`updateToken`) and before every request; a 401 triggers one forced refresh and a retry, then a fresh login. Roles come from `realm_access.roles`.
- **API errors.** Every non-2xx response becomes a typed `ApiError` parsed from `application/problem+json` (status, title, detail, field errors, correlation id). The client sends its own `X-Correlation-Id`, so even network failures have a reference. Unexpected errors (network, 403, 429, 5xx) toast with a copyable reference; validation errors render next to the fields.
- **Idempotent payments.** The send-money form creates one `Idempotency-Key` per logical submission and reuses it for automatic retries (network, 409 in-flight, 502–504) and for the manual "Retry safely" button. Changing the form produces a new key. `Idempotency-Replayed: true` is surfaced as a "Replayed" badge.
- **Real time.** One STOMP 1.2 connection over a native WebSocket; the JWT is sent in the CONNECT frame (`connectHeaders.Authorization`) and refreshed in `beforeConnect`, so reconnects never use an expired token. Subscriptions are reference-counted and restored after reconnects. Customers get `/user/queue/payments`; analysts and admins get `/topic/payments` and `/topic/cases`. The payment page falls back to polling every 2 s while the socket is down, until a terminal status.
- **Live monitor at scale.** `/topic/payments` events go into a session-wide store outside React (deduplicated by `eventId`, batched four times a second, capped at 2,000) and render in a virtualised list, so a busy simulator does not overwhelm the UI. TPS is computed client-side from receive times in 10-second buckets.
- **AI copilot.** Summaries and SAR drafts are on demand (LLM calls are slow and cost money). Chat streams over SSE using `fetch` + `ReadableStream` (EventSource cannot send an Authorization header or a POST body) with an incremental parser (LF/CRLF, multi-line data, split chunks) and a Stop button backed by `AbortController`. 503s switch the panel to an "assistant offline" state; the analyst can always decide manually.
- **Money.** Amounts are integer minor units end to end. Input parsing is string based (no floats); INR renders with Indian grouping (`₹2,50,000.00`, `en-IN`), USD with `en-US`.
- **Accessibility.** Labelled controls, visible focus rings, keyboard-navigable Radix dialogs and menus, `aria-live` on live KPIs and connection status, a skip link, reduced-motion support and colour never used as the only signal.
- **CSP compatibility.** No inline scripts (runtime config and the theme bootstrap are external files) and Zod runs with `jitless: true`, so no `unsafe-eval` is needed.

---

## Testing

- **Unit (Vitest):** money parsing and formatting, account numbers, status/risk badges, send-money validation, the SSE parser, the API client (problem+json, token refresh on 401, network errors) and live TPS metrics.
- **End-to-end (Playwright):** with the stack up, `npm run test:e2e` covers a customer sending a payment and watching it complete, and an analyst approving a case. The analyst test creates its own review case via a velocity burst through the dev-only `payguard-cli` direct-grant client.

```bash
npx playwright install chromium   # once
npm run test:e2e
```

E2E environment variables: `PAYGUARD_BASE_URL` (default `http://localhost:3000`), `PAYGUARD_KEYCLOAK_URL` (`http://localhost:8180`), `PAYGUARD_E2E_CUSTOMER` (`sanidhya-s`), `PAYGUARD_E2E_ANALYST` (`deepika-p`), `PAYGUARD_E2E_SEED_CUSTOMER` / `PAYGUARD_E2E_SEED_ACCOUNT` (`rohan-k` and its INR account `PG-000-06-IN`). Passwords are derived from the realm convention (first name + `123!`), so none has to be passed in.

---

## Troubleshooting

- **Login loops or "Invalid redirect uri":** the `payguard-web` client must allow `http://localhost:5173/*` (dev) and `http://localhost:3000/*` (container) as redirect URIs and web origins, plus the same values as post-logout redirect URIs.
- **"Web Crypto API is not available":** PKCE needs a secure context. `localhost` qualifies; a plain-HTTP custom host such as `http://payguard.localtest.me` does not, so serve it over HTTPS.
- **Live indicator stays "Connecting":** check that `/ws` reaches the notification service through the gateway and that the CONNECT frame's bearer token is accepted.
