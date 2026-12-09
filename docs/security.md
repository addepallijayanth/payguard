# Security

## Identity and access
- **Keycloak 26** (OIDC). The SPA uses Authorization Code + **PKCE (S256)**; Postman/k6/simulator use a separate
  dev-only client; the AI copilot has a confidential service-account client for MCP tool calls.
- **JWT validation everywhere:** the gateway and every service verify signature (JWKS), expiry, issuer and the
  `payguard-api` **audience** (tokens minted for other applications are rejected).
- **Roles:** CUSTOMER, ANALYST, ADMIN, enforced with `@PreAuthorize` in each service (the gateway only authenticates).
- **Object-level authorisation:** customers only see their own accounts and payments; other ids return **404** so the
  API does not reveal which ids exist (prevents BOLA/IDOR enumeration).
- **Token relay:** payment-service validates accounts by calling account-service with the caller's token, so the
  owning service enforces its own rules.
- **WebSocket:** STOMP CONNECT must carry a valid JWT; `/topic/**` is staff-only, `/user/queue/**` is per user;
  clients cannot SEND.

## Data protection
- Card numbers are tokenised: the PAN is Luhn-validated and discarded; only a random token, brand, last four digits and
  an HMAC-SHA256 fingerprint (server-side key) are stored.
- PII is masked before any LLM prompt; the AI audit stores input hashes, not prompts.
- Money and audit data are protected by database triggers (immutable ledger, append-only hash-chained audit log).
- Least-privilege database roles: one role per service database; no cross-service access.

## Application security
- Bean Validation on every request; amounts as decimal strings with strict patterns.
- RFC 9457 problem responses: precise for client errors, generic for server errors (no stack traces), always with a
  correlation id for support.
- Idempotency keys prevent double charging; rate limiting per user (Redis token bucket) at the gateway.
- Fraud rules are evaluated with a whitelisted AST evaluator (no `eval`).
- Prompt-injection defences and read-only tools in the AI copilot.

## Infrastructure and supply chain
- Containers run as non-root (Java uid 10001), no shell tools added to runtime images; Kubernetes manifests use
  `runAsNonRoot`, read-only root filesystems, dropped capabilities, seccomp RuntimeDefault and NetworkPolicies.
- Secrets come from the environment / Kubernetes Secrets (demo values only in the repository, clearly labelled).
- CI: CodeQL, Trivy filesystem/config/image scans, gitleaks secret scanning, dependency review, SBOMs and cosign keyless
  image signing (see `.github/workflows`).

## Threat model (STRIDE summary)

| Threat | Example | Mitigation |
|---|---|---|
| Spoofing | Forged or replayed token | JWKS signature, expiry, issuer and audience checks; short-lived tokens (15 min) |
| Tampering | Edit a ledger line or an analyst decision | DB triggers (immutable ledger, append-only audit), hash chain verification endpoint |
| Repudiation | "I never approved that payment" | Audit log with actor, time, details and chained hashes; decisions require a note |
| Information disclosure | Enumerate other customers' accounts; PII to an LLM | 404 for non-owned resources; masked beneficiary names; PII redaction; local LLM by default |
| Denial of service | Flood the payment API; slow dependency | Rate limiting, circuit breakers, timeouts, bounded thread pools, Kafka buffering |
| Elevation of privilege | Customer calls analyst endpoints; prompt injection asks the AI to approve | Method security per endpoint; AI tools are read-only and run with the caller's own token |

## Local-only shortcuts (do not copy to production)
`sslRequired: none` in the Keycloak realm, the password-grant `payguard-cli` client, demo passwords, plaintext
service-to-service HTTP, a single Kafka broker without TLS/SASL, and Debezium connecting as the PostgreSQL superuser.
The Helm values and the Azure/Oracle guides explain the production equivalents (TLS, External Secrets, mTLS via a
service mesh, SASL/SCRAM for Kafka, a dedicated replication role).
