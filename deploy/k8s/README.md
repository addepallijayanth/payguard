# PayGuard on Kubernetes (kind, local and free)

One command builds a single-node [kind](https://kind.sigs.k8s.io/) cluster on your laptop and deploys the whole
platform the way it would run in production: Kafka and PostgreSQL managed by **operators**, routing through the
**Gateway API**, **KEDA** scaling consumers on Kafka lag, **NetworkPolicies** with default deny, restricted pod
security, and optional **Argo CD** (GitOps) and **Prometheus/Grafana**. Everything is open source; nothing costs money.

```bash
bash deploy/k8s/bootstrap.sh                     # ~15-25 min the first time (image builds), ~5 min afterwards
bash deploy/k8s/bootstrap.sh --with-monitoring   # + Prometheus, Grafana (PayGuard dashboards + alert rules)
bash deploy/k8s/bootstrap.sh --with-argocd       # + Argo CD
bash deploy/k8s/bootstrap.sh --with-ai           # + Ollama + AI copilot
bash deploy/k8s/teardown.sh                      # delete the cluster
```

Then open **http://localhost/** (customer `Sanidhya-S` / `Sanidhya123!`, analyst `Deepika-P` / `Deepika123!`, admin
`Jayanth-A` / `Jayanth123!`; local demo values, the full list is in the main README).

## Prerequisites

| Tool | Windows (winget) | macOS (brew) | Notes |
|---|---|---|---|
| Docker Desktop (or Docker Engine on Linux) | `winget install Docker.DockerDesktop` | `brew install --cask docker` | Give it memory: 8 GB minimum, 12 GB with `--with-monitoring`, 16 GB with `--with-ai` |
| kind | `winget install Kubernetes.kind` | `brew install kind` | v0.30+ (the node image is pinned in `deploy/kind/kind-config.yaml`) |
| kubectl | `winget install Kubernetes.kubectl` | `brew install kubectl` | |
| Helm | `winget install Helm.Helm` | `brew install helm` | 3.8+ or 4.x |
| Git Bash or WSL (Windows only) | comes with Git for Windows | n/a | run the scripts with `bash` |

Windows with WSL2: Docker Desktop's memory comes from WSL; set it in `%UserProfile%\.wslconfig`
(`[wsl2]` then `memory=12GB`), run `wsl --shutdown` and restart Docker Desktop.

**Ports 80 and 443 must be free** on the host (kind binds them to 127.0.0.1). On Windows, IIS or the "World Wide Web
Publishing Service" may hold port 80; on macOS, a local nginx/Apache.

## What `bootstrap.sh` does

1. Checks the tools, that Docker runs and how much memory it has.
2. Creates the kind cluster from [`deploy/kind/kind-config.yaml`](../kind/kind-config.yaml): one node labelled
   `ingress-ready=true` with host ports 80/443 mapped to it.
3. Installs the Gateway API CRDs and the operators with **pinned Helm chart versions**:

   | Component | Version | Namespace | Why |
   |---|---|---|---|
   | Gateway API CRDs | v1.7.0 (standard channel) | cluster | Portable L7 routing API (successor of Ingress; ingress-nginx was retired in March 2026) |
   | Traefik (chart `traefik/traefik`) | 43.1.0 (Traefik v3.8) | `traefik` | Gateway API controller bound to host ports 80/443 ([ADR-0010](../../docs/adr/0010-gateway-api-ingress.md)) |
   | Strimzi (`oci://quay.io/strimzi-helm/strimzi-kafka-operator`) | 1.3.1 | `strimzi` | Kafka 4.3 in KRaft mode as custom resources ([ADR-0012](../../docs/adr/0012-kubernetes-operators-strimzi-cnpg.md)) |
   | CloudNativePG (`cnpg/cloudnative-pg`) | 0.29.2 (operator 1.30.2) | `cnpg-system` | PostgreSQL 17 + pgvector as custom resources |
   | KEDA (`kedacore/keda`) | 2.21.1 | `keda` | Autoscaling on Kafka consumer lag ([ADR-0013](../../docs/adr/0013-keda-lag-based-autoscaling.md)) |
   | kube-prometheus-stack (optional) | 94.6.0 | `monitoring` | Prometheus Operator, Prometheus, Grafana |
   | Argo CD (`argo/argo-cd`, optional) | 10.20.6 (Argo CD v3.6) | `argocd` | GitOps ([ADR-0011](../../docs/adr/0011-gitops-with-argo-cd.md)) |

4. Builds the images with `docker compose build` (the root `compose.yaml` tags them `payguard/<service>:local`) and
   copies them into the node with `kind load docker-image`, so nothing is pulled from a registry.
5. Creates the namespace and a ConfigMap from `infra/keycloak/payguard-realm.json` (the single source of truth for
   Compose and Kubernetes). `infra/postgres/init.sql` is not needed: the chart declares the same roles, databases,
   access rules and extensions as CloudNativePG resources.
6. Installs the chart in **two phases**: infrastructure first (Kafka, PostgreSQL, Keycloak, Valkey) and waits until
   the `Kafka`, `KafkaTopic`, `Cluster` and `Database` resources report Ready, then the services. Applications never
   start against a half-ready platform (no crash loops, no CrashLoopBackOff delays).
7. Verifies the routes and prints the URLs.

Re-running the script is safe: every step is an `upgrade --install` or an `apply`.

## URLs

Everything is served from one origin with path-based routing (Gateway API `HTTPRoute`s):

| URL | Backend |
|---|---|
| http://localhost/ | web (React SPA, nginx) |
| http://localhost/api/..., /ws, /openapi/..., /v3/..., /webjars/... | api-gateway (Spring Cloud Gateway) |
| http://localhost/swagger-ui.html | aggregated Swagger UI (Authorize with Keycloak PKCE) |
| http://localhost/auth/ | Keycloak (admin console at /auth/admin/, `admin` / `admin`) |
| http://localhost/grafana/ | Grafana (with `--with-monitoring`) |
| `kubectl port-forward svc/argocd-server -n argocd 8088:80` then http://localhost:8088 | Argo CD (with `--with-argocd`) |

Why `http://localhost` and not a nice host name: the SPA logs in with Authorization Code + PKCE, and browsers only
expose the Web Crypto API that PKCE needs on `https://` origins or `localhost`. Tokens therefore carry the issuer
`http://localhost/auth/realms/payguard`, which every service validates, while the services fetch the signing keys
inside the cluster from `http://keycloak:8080/auth/realms/payguard/protocol/openid-connect/certs`.

## What runs in the `payguard` namespace

| Workload | Kind | Notes |
|---|---|---|
| api-gateway, payment-service, account-service, case-service, notification-service | Deployment | Java 25 / Spring Boot 4.1, uid 10001, read-only root filesystem, `/tmp` emptyDir, startup/liveness/readiness probes on `/actuator/health/*` |
| fraud-service | Deployment | Python, readiness `/health`, liveness `/health/live`, metrics `/metrics`; scaled by KEDA |
| web | Deployment | nginx as uid 101 on port 8080; the SPA is copied into an emptyDir so `config.js` can be written while the root filesystem stays read-only |
| ai-copilot-service, ollama (+ model pull Job) | Deployment, Job, PVC | only with `--with-ai` |
| payguard-kafka | Strimzi `Kafka` + `KafkaNodePool` | one KRaft node (controller + broker), 5 Gi PVC; 14 `KafkaTopic`s (7 topics + `.DLT` twins, 6 partitions) |
| payguard-pg | CloudNativePG `Cluster` + 5 `Database`s | PostgreSQL 17 "standard" image with pgvector; one role per service confined to its own database by `pg_hba` |
| keycloak | Deployment | `start-dev --import-realm`, served under `/auth` |
| valkey | Deployment | rate-limit and velocity state (no persistence) |
| otel-collector | Deployment | receives OTLP traces from every service |
| kafka-exporter | Deployment | consumer-lag metrics (with `--with-monitoring`) |

Security defaults: `runAsNonRoot`, explicit UIDs, `readOnlyRootFilesystem`, all capabilities dropped, seccomp
`RuntimeDefault`, no service-account token mounted. NetworkPolicies: default deny for ingress, explicit allows per
caller and port, and restricted egress (DNS + the namespace) for every PayGuard pod.

## Things to try

```bash
kubectl config use-context kind-payguard     # bootstrap passes --context everywhere; this is for your shell

# Operators at work
kubectl get kafka,kafkanodepool,kafkatopic -n payguard
kubectl get cluster.postgresql.cnpg.io,database.postgresql.cnpg.io -n payguard
kubectl cnpg status payguard-pg -n payguard          # optional kubectl plugin

# KEDA: generate a burst and watch fraud-service / account-service scale on consumer lag
kubectl get scaledobject,hpa -n payguard -w
k6 run -e BASE_URL=http://localhost -e KEYCLOAK_URL=http://localhost/auth -e PEAK_RATE=80 perf/k6/payment-load.js

# NetworkPolicy: the web pod may not talk to PostgreSQL (default deny + allow-list)
kubectl run np-test -n payguard --rm -it --image=busybox:1.37 --restart=Never --labels=app.kubernetes.io/name=web \
  -- sh -c 'nc -zv -w 3 payguard-pg-rw 5432 || echo blocked as expected'

# Chaos experiments against the cluster
bash chaos/kill-fraud-service.sh --k8s
bash chaos/pause-kafka.sh --k8s
bash chaos/verify-ledger.sh --k8s

# Traffic simulator as a Kubernetes Job
helm upgrade payguard deploy/helm/payguard -n payguard --reuse-values --set simulator.enabled=true
```

API tests: `newman run postman/PayGuard.postman_collection.json -e postman/environments/kind.postman_environment.json`.

## GitOps with Argo CD

`--with-argocd` installs Argo CD and still installs PayGuard with Helm. To let Argo CD own the deployment, push the
repository to GitHub and run:

```bash
PAYGUARD_REPO_URL=https://github.com/<you>/payguard.git bash deploy/k8s/bootstrap.sh --gitops
```

See [`deploy/argocd/README.md`](../argocd/README.md) for how the Application, sync waves and image updates work.

## Resource budget (requests on one node)

| Configuration | Approx. memory requests | Docker memory to give |
|---|---|---|
| Base (platform + operators) | ~5.5 GB | 8 GB |
| `--with-monitoring` | +1.2 GB | 12 GB |
| `--with-ai` | +3.5 GB | 16 GB |

## Troubleshooting

| Symptom | Fix |
|---|---|
| `port is already allocated` / bootstrap says something answers on port 80 | Stop the program using ports 80/443 (on Windows: `netstat -ano \| findstr :80`, then stop IIS / W3SVC). |
| Pods stay `Pending` | Not enough memory or CPU for the requests: `kubectl describe pod <pod> -n payguard`. Give Docker more memory or drop `--with-monitoring` / `--with-ai`. |
| `ErrImageNeverPull` / `ImagePullBackOff` for `payguard/*` | The image was not loaded into the node: re-run without `--skip-build`, or `kind load docker-image payguard/<svc>:local --name payguard`. |
| Login loops or every API call returns 401 | Use exactly `http://localhost` (not 127.0.0.1): the token issuer must be `http://localhost/auth/realms/payguard`. Check `kubectl get cm payguard-env -n payguard -o yaml`. |
| Keycloak "Invalid redirect uri" | The realm must allow `http://localhost/*` for `payguard-web` (it does in `infra/keycloak/payguard-realm.json`); after changing the file, re-run bootstrap and `kubectl rollout restart deploy/keycloak -n payguard`. |
| Kafka not Ready after 15 min | `kubectl get kafka payguard-kafka -n payguard -o yaml` (status.conditions) and `kubectl logs deploy/strimzi-cluster-operator -n strimzi`. |
| PostgreSQL not Ready | `kubectl get cluster payguard-pg -n payguard` and `kubectl logs -n cnpg-system deploy/cnpg-cloudnative-pg`. |
| WebSocket disconnects every minute | Traefik's `readTimeout` must be 0 for long-lived connections (set in `deploy/k8s/values/traefik.yaml`). |
| Start over | `bash deploy/k8s/teardown.sh && bash deploy/k8s/bootstrap.sh --skip-build` |

## Files

| Path | Purpose |
|---|---|
| `deploy/kind/kind-config.yaml` | kind cluster (node image pinned by digest, host ports 80/443) |
| `deploy/k8s/bootstrap.sh`, `teardown.sh` | create / delete everything |
| `deploy/k8s/values/*.yaml` | values for Traefik (kind and cloud), Strimzi, CloudNativePG, KEDA, kube-prometheus-stack, Argo CD |
| `deploy/helm/payguard/` | the PayGuard umbrella chart (`values.yaml` documents every option; `values-kind.yaml`, `values-aks.yaml`) |
| `deploy/argocd/` | Argo CD Application (GitOps) |
| `deploy/azure/terraform/`, `deploy/oracle/` | cloud options (AKS with Terraform, never applied by CI; Oracle Always Free + k3s) |
