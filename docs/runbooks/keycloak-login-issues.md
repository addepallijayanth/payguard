# Runbook: Keycloak and login issues

**Signals:** users stuck in a login loop, "Invalid redirect uri", every API call returns 401, the SPA shows a crypto or
PKCE error, Swagger "Authorize" fails. There is no dedicated alert; `PayGuardServiceDown` on the gateway or a spike of
401s in the gateway's request metrics are the usual hints.

## How identity works (and what must match)

* The browser logs in with Authorization Code + **PKCE** (client `payguard-web`); Postman/k6/the simulator use the dev
  password grant (client `payguard-cli`); the copilot uses client credentials (`payguard-copilot`).
* Tokens carry the **public issuer**: `http://localhost:8180/realms/payguard` (Compose) or
  `http://localhost/auth/realms/payguard` (kind). Every service validates `iss` against `PAYGUARD_SECURITY_ISSUER` /
  `JWT_ISSUER` and the audience `payguard-api`, and loads signing keys from the **internal** JWKS URL
  (`http://keycloak:8080[/auth]/realms/payguard/protocol/openid-connect/certs`).
* PKCE uses the browser's Web Crypto API, which only exists on `https://` origins and `http://localhost`.

## Symptom -> cause

| Symptom | Likely cause | Fix |
|---|---|---|
| Login works, then every API call is 401 | Issuer mismatch: the page was opened on a different host than the issuer (e.g. `127.0.0.1` instead of `localhost`), or the services were configured with another issuer | Open the app on exactly `http://localhost:3000` (Compose) / `http://localhost/` (kind). Compare a token's `iss` (jwt.io, offline) with `kubectl get cm payguard-env -n payguard -o yaml` or the compose environment |
| "Invalid parameter: redirect_uri" | The page origin is not in the `payguard-web` client's redirect URIs | Add it in `infra/keycloak/payguard-realm.json` (or the admin console), then restart Keycloak (Compose: realm import runs only on a fresh database; recreate the container) |
| Error mentioning `crypto.subtle` / Web Crypto / PKCE | Insecure context: plain HTTP on a host other than localhost | Use `http://localhost`, or serve the site over HTTPS (cloud: cert-manager certificate on the Gateway) |
| Login page loads without styles, or redirects to the wrong host | Keycloak hostname settings (`KC_HOSTNAME`, `KC_HTTP_RELATIVE_PATH=/auth` on Kubernetes) do not match the public URL | Fix the env in the chart/compose, restart Keycloak |
| 401 only right after Keycloak restarted (dev mode) | Dev mode keeps keys in its in-memory/H2 database; a new pod has new signing keys and old tokens are invalid | Log in again; services refresh JWKS automatically |
| "Account is not fully set up" / invalid credentials for demo users | Realm not imported (Keycloak started without the realm file or the ConfigMap is missing) | Compose: check the volume mount; kind: `kubectl get cm payguard-keycloak-realm -n payguard`, re-run bootstrap |
| Old demo users still log in but the users in the current realm file do not | The realm is imported only once, into an empty database; later edits of `payguard-realm.json` are ignored | Compose: `docker compose down -v` (drops all local data) and start again; kind: delete the Keycloak database/pod and re-run bootstrap |
| Tokens rejected as expired immediately | Clock skew between machines (VM sleep) | Restart Docker Desktop / resync the VM clock |

## Checks

```bash
# Discovery document: the issuer every token will carry
curl -s http://localhost:8180/realms/payguard/.well-known/openid-configuration | jq .issuer   # Compose
curl -s http://localhost/auth/realms/payguard/.well-known/openid-configuration | jq .issuer   # kind

# A token and its claims (demo credentials)
TOKEN=$(curl -s -X POST http://localhost:8180/realms/payguard/protocol/openid-connect/token \
  -d grant_type=password -d client_id=payguard-cli -d username=sanidhya-s -d 'password=Sanidhya123!' | jq -r .access_token)
echo "$TOKEN" | cut -d. -f2 | tr '_-' '/+' | base64 -d 2>/dev/null | jq '{iss, aud, preferred_username, realm_access}'

# Keycloak health (management port)
docker compose exec keycloak bash -c 'exec 3<>/dev/tcp/127.0.0.1/9000 && printf "GET /health/ready HTTP/1.0\r\n\r\n" >&3 && cat <&3'
kubectl logs -n payguard deploy/keycloak --tail=100
```

The Postman collection's *Auth* folder checks issuer, audience and roles automatically.
