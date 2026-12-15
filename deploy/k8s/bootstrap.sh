#!/usr/bin/env bash
# =====================================================================================================
# PayGuard on local Kubernetes (kind): from nothing to a running platform, for free.
#
#   bash deploy/k8s/bootstrap.sh                      # cluster + Gateway API + operators + PayGuard
#   bash deploy/k8s/bootstrap.sh --with-monitoring    # + kube-prometheus-stack (Grafana at http://localhost/grafana/)
#   bash deploy/k8s/bootstrap.sh --with-argocd        # + Argo CD (GitOps UI)
#   bash deploy/k8s/bootstrap.sh --with-ai            # + Ollama and the AI copilot (needs ~16 GB for Docker)
#   bash deploy/k8s/bootstrap.sh --skip-build         # reuse payguard/*:local images already built
#   PAYGUARD_REPO_URL=https://github.com/<you>/payguard.git bash deploy/k8s/bootstrap.sh --gitops
#                                                     # let Argo CD deploy the chart from your Git repository
#
# Runs on Windows (Git Bash or WSL), macOS and Linux with Docker, kind, kubectl and Helm 3.8+ (or Helm 4).
# Idempotent: re-running upgrades what is there. Remove everything with deploy/k8s/teardown.sh.
# Details and troubleshooting: deploy/k8s/README.md
# =====================================================================================================
set -euo pipefail

# ------------------------------------------------------------------ pinned versions (checked December 2026)
GATEWAY_API_VERSION="v1.7.0"
TRAEFIK_CHART_VERSION="43.1.0"         # Traefik Proxy v3.8 (requires Gateway API v1.7 CRDs)
STRIMZI_CHART_VERSION="1.3.1"          # Strimzi operator, Kafka 4.3.x, kafka.strimzi.io/v1
CNPG_CHART_VERSION="0.29.2"            # CloudNativePG operator 1.30.2
KEDA_CHART_VERSION="2.21.1"
KUBE_PROMETHEUS_STACK_VERSION="94.6.0"
ARGOCD_CHART_VERSION="10.20.6"         # Argo CD v3.6

CLUSTER_NAME="${CLUSTER_NAME:-payguard}"
NAMESPACE="${NAMESPACE:-payguard}"
KUBE_CONTEXT="kind-${CLUSTER_NAME}"
HELM_TIMEOUT="${HELM_TIMEOUT:-20m}"

WITH_MONITORING=false
WITH_ARGOCD=false
WITH_AI=false
SKIP_BUILD=false
GITOPS=false
REPO_URL="${PAYGUARD_REPO_URL:-}"

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$REPO_ROOT"
# Git Bash: keep arguments such as /auth or --set x=/y away from MSYS path conversion (only relative paths are used).
export MSYS_NO_PATHCONV=1
export MSYS2_ARG_CONV_EXCL="*"

# ------------------------------------------------------------------ output helpers
if [ -t 1 ]; then
  BOLD=$'\033[1m'; GREEN=$'\033[32m'; YELLOW=$'\033[33m'; RED=$'\033[31m'; RESET=$'\033[0m'
else
  BOLD=""; GREEN=""; YELLOW=""; RED=""; RESET=""
fi
STEP=0
step() { STEP=$((STEP + 1)); printf '\n%s[%d] %s%s\n' "$BOLD" "$STEP" "$*" "$RESET"; }
info() { printf '    %s\n' "$*"; }
ok() { printf '    %sOK%s %s\n' "$GREEN" "$RESET" "$*"; }
warn() { printf '    %sWARN%s %s\n' "$YELLOW" "$RESET" "$*" >&2; }
die() { printf '\n%sERROR%s %s\n' "$RED" "$RESET" "$*" >&2; exit 1; }

k() { kubectl --context "$KUBE_CONTEXT" "$@"; }
h() { helm --kube-context "$KUBE_CONTEXT" "$@"; }

usage() {
  cat <<\EOF
Usage: bash deploy/k8s/bootstrap.sh [options]

  --with-monitoring   install kube-prometheus-stack (Prometheus + Grafana with the PayGuard dashboards and alerts)
  --with-argocd       install Argo CD
  --gitops            deploy PayGuard through an Argo CD Application instead of Helm (implies --with-argocd;
                      needs PAYGUARD_REPO_URL or --repo-url pointing at your pushed copy of this repository)
  --repo-url URL      Git repository for --gitops
  --with-ai           deploy Ollama and the AI copilot (pulls ~2.5 GB of models; give Docker 16 GB)
  --skip-build        do not run docker compose build (images payguard/<service>:local must exist)
  -h, --help          show this help

Environment: CLUSTER_NAME (payguard), NAMESPACE (payguard), HELM_TIMEOUT (20m)
EOF
}

while [ $# -gt 0 ]; do
  case "$1" in
    --with-monitoring) WITH_MONITORING=true ;;
    --with-argocd) WITH_ARGOCD=true ;;
    --with-ai) WITH_AI=true ;;
    --skip-build) SKIP_BUILD=true ;;
    --gitops) GITOPS=true; WITH_ARGOCD=true ;;
    --repo-url)
      [ $# -ge 2 ] || die "--repo-url needs a value"
      REPO_URL="$2"; shift ;;
    -h | --help) usage; exit 0 ;;
    *) die "unknown option: $1 (see --help)" ;;
  esac
  shift
done

if [ "$GITOPS" = "true" ] && [ -z "$REPO_URL" ]; then
  die "--gitops needs the URL of your pushed repository: PAYGUARD_REPO_URL=https://github.com/<you>/payguard.git"
fi

# Images built locally by `docker compose build` (compose.yaml tags them payguard/<service>:local).
SERVICES="api-gateway payment-service account-service case-service notification-service fraud-service web simulator"
if [ "$WITH_AI" = "true" ]; then
  SERVICES="${SERVICES} ai-copilot-service"
fi

# Helm values switches shared by both install phases.
CHART_SETS="--set monitoring.enabled=${WITH_MONITORING} --set ai.enabled=${WITH_AI}"

# ================================================================== 1. prerequisites
step "Checking prerequisites"
for tool in docker kind kubectl helm curl; do
  command -v "$tool" > /dev/null 2>&1 || die "'$tool' not found. Install it first (see deploy/k8s/README.md, Prerequisites)."
done
docker info > /dev/null 2>&1 || die "Docker is not running. Start Docker Desktop (or the Docker daemon) and retry."
info "docker  $(docker version --format '{{.Server.Version}}' 2> /dev/null || echo '?')"
info "kind    $(kind version 2> /dev/null | awk '{print $2}')"
info "kubectl $(kubectl version --client 2> /dev/null | head -n 1 | awk '{print $NF}')"
info "helm    $(helm version --short 2> /dev/null)"

mem_bytes="$(docker info --format '{{.MemTotal}}' 2> /dev/null || echo 0)"
mem_gb="$(awk -v b="$mem_bytes" 'BEGIN { printf "%.1f", b / 1024 / 1024 / 1024 }')"
need_gb=8
[ "$WITH_MONITORING" = "true" ] && need_gb=12
[ "$WITH_AI" = "true" ] && need_gb=16
if awk -v have="$mem_gb" -v need="$need_gb" 'BEGIN { exit !(have + 0.5 < need) }'; then
  warn "Docker has ${mem_gb} GB of memory; ${need_gb} GB is recommended for this combination (pods may stay Pending)."
  warn "Docker Desktop: Settings -> Resources (or %UserProfile%\\.wslconfig memory=... on WSL2)."
else
  ok "Docker memory: ${mem_gb} GB"
fi

# ================================================================== 2. cluster
step "kind cluster '${CLUSTER_NAME}'"
if kind get clusters 2> /dev/null | grep -qx "$CLUSTER_NAME"; then
  ok "cluster exists, reusing it"
else
  if curl -s -m 3 -o /dev/null http://127.0.0.1:80/ 2> /dev/null; then
    die "Something already answers on http://localhost:80 (IIS, another proxy, a second kind cluster?). Free ports 80/443 first."
  fi
  kind create cluster --config deploy/kind/kind-config.yaml --name "$CLUSTER_NAME" --wait 180s
fi
k cluster-info > /dev/null || die "cannot reach the cluster with context ${KUBE_CONTEXT}"
ok "context ${KUBE_CONTEXT}"

# ================================================================== 3. Gateway API + operators
step "Gateway API CRDs ${GATEWAY_API_VERSION} (standard channel)"
k apply --server-side --force-conflicts \
  -f "https://github.com/kubernetes-sigs/gateway-api/releases/download/${GATEWAY_API_VERSION}/standard-install.yaml" > /dev/null
ok "GatewayClass, Gateway, HTTPRoute, GRPCRoute, ReferenceGrant CRDs installed"

step "Helm repositories"
helm repo add traefik https://traefik.github.io/charts --force-update > /dev/null
helm repo add cnpg https://cloudnative-pg.github.io/charts --force-update > /dev/null
helm repo add kedacore https://kedacore.github.io/charts --force-update > /dev/null
REPOS="traefik cnpg kedacore"
if [ "$WITH_MONITORING" = "true" ]; then
  helm repo add prometheus-community https://prometheus-community.github.io/helm-charts --force-update > /dev/null
  REPOS="${REPOS} prometheus-community"
fi
if [ "$WITH_ARGOCD" = "true" ]; then
  helm repo add argo https://argoproj.github.io/argo-helm --force-update > /dev/null
  REPOS="${REPOS} argo"
fi
# shellcheck disable=SC2086 # word splitting intended
helm repo update $REPOS > /dev/null
ok "repositories: ${REPOS} (+ Strimzi from oci://quay.io)"

step "Traefik ${TRAEFIK_CHART_VERSION} (Gateway API controller, host ports 80/443)"
h upgrade --install traefik traefik/traefik --version "$TRAEFIK_CHART_VERSION" \
  -n traefik --create-namespace -f deploy/k8s/values/traefik.yaml --wait --timeout 5m > /dev/null
ok "GatewayClass 'traefik' ready"

step "Strimzi ${STRIMZI_CHART_VERSION} (Kafka operator)"
h upgrade --install strimzi oci://quay.io/strimzi-helm/strimzi-kafka-operator --version "$STRIMZI_CHART_VERSION" \
  -n strimzi --create-namespace -f deploy/k8s/values/strimzi.yaml --wait --timeout 10m > /dev/null
ok "Strimzi cluster operator running"

step "CloudNativePG ${CNPG_CHART_VERSION} (PostgreSQL operator)"
h upgrade --install cnpg cnpg/cloudnative-pg --version "$CNPG_CHART_VERSION" \
  -n cnpg-system --create-namespace -f deploy/k8s/values/cloudnative-pg.yaml --wait --timeout 10m > /dev/null
ok "CloudNativePG operator running"

step "KEDA ${KEDA_CHART_VERSION} (event-driven autoscaling)"
h upgrade --install keda kedacore/keda --version "$KEDA_CHART_VERSION" \
  -n keda --create-namespace -f deploy/k8s/values/keda.yaml --wait --timeout 10m > /dev/null
ok "KEDA operator and metrics API server running"

if [ "$WITH_MONITORING" = "true" ]; then
  step "kube-prometheus-stack ${KUBE_PROMETHEUS_STACK_VERSION} (Prometheus, Grafana)"
  h upgrade --install kube-prometheus-stack prometheus-community/kube-prometheus-stack \
    --version "$KUBE_PROMETHEUS_STACK_VERSION" -n monitoring --create-namespace \
    -f deploy/k8s/values/kube-prometheus-stack.yaml --wait --timeout 15m > /dev/null
  ok "Prometheus and Grafana running"
fi

if [ "$WITH_ARGOCD" = "true" ]; then
  step "Argo CD (chart ${ARGOCD_CHART_VERSION})"
  h upgrade --install argocd argo/argo-cd --version "$ARGOCD_CHART_VERSION" \
    -n argocd --create-namespace -f deploy/k8s/values/argocd.yaml --wait --timeout 15m > /dev/null
  ok "Argo CD running"
fi

# ================================================================== 4. images
step "PayGuard images"
if [ "$SKIP_BUILD" = "true" ]; then
  info "--skip-build: using existing images"
else
  PROFILES="--profile sim"
  [ "$WITH_AI" = "true" ] && PROFILES="${PROFILES} --profile ai"
  info "docker compose build ${SERVICES} (first build takes a while: Maven, npm and model training run inside Docker)"
  # shellcheck disable=SC2086 # word splitting intended
  docker compose -f compose.yaml $PROFILES build $SERVICES
fi
IMAGES=""
for svc in $SERVICES; do
  image="payguard/${svc}:local"
  docker image inspect "$image" > /dev/null 2>&1 || die "image ${image} not found (run without --skip-build)"
  IMAGES="${IMAGES} ${image}"
done
info "loading into the kind node (copies only changed images)"
# shellcheck disable=SC2086 # word splitting intended
kind load docker-image $IMAGES --name "$CLUSTER_NAME" > /dev/null
ok "images loaded:${IMAGES}"

# ================================================================== 5. namespace, realm, observability content
step "Namespace '${NAMESPACE}' and Keycloak realm"
k create namespace "$NAMESPACE" --dry-run=client -o yaml | k apply -f - > /dev/null
# infra/keycloak/payguard-realm.json stays the single source of truth for Compose and Kubernetes.
k -n "$NAMESPACE" create configmap payguard-keycloak-realm \
  --from-file=payguard-realm.json=infra/keycloak/payguard-realm.json --dry-run=client -o yaml \
  | k apply --server-side --force-conflicts -f - > /dev/null
ok "ConfigMap payguard-keycloak-realm (imported by Keycloak at start)"
# Database-per-service needs no SQL here: the chart declares roles, databases, pg_hba rules and the
# pgvector/hstore/uuid-ossp extensions as CloudNativePG resources (the equivalent of infra/postgres/init.sql).

if [ "$WITH_MONITORING" = "true" ]; then
  step "Grafana dashboards, Prometheus alert rules, /grafana route"
  k -n monitoring create configmap payguard-dashboards --from-file=infra/grafana/dashboards/ \
    --dry-run=client -o yaml | k label --local -f - grafana_dashboard=1 -o yaml \
    | k apply --server-side --force-conflicts -f - > /dev/null
  # Same rule file as Docker Compose, wrapped into a PrometheusRule resource.
  {
    printf 'apiVersion: monitoring.coreos.com/v1\nkind: PrometheusRule\nmetadata:\n'
    printf '  name: payguard-alerts\n  namespace: monitoring\n  labels:\n    release: kube-prometheus-stack\nspec:\n'
    sed -e '/^[[:space:]]*#/d' -e '/^[[:space:]]*$/d' -e 's/^/  /' infra/prometheus/alerts.yml
  } | k apply --server-side --force-conflicts -f - > /dev/null
  sed "s/__NAMESPACE__/${NAMESPACE}/" <<\EOF | k apply -f - > /dev/null
apiVersion: gateway.networking.k8s.io/v1
kind: HTTPRoute
metadata:
  name: grafana
  namespace: monitoring
spec:
  parentRefs:
    - name: payguard-gateway
      namespace: __NAMESPACE__
  rules:
    - matches:
        - path:
            type: PathPrefix
            value: /grafana
      backendRefs:
        - name: kube-prometheus-stack-grafana
          port: 80
EOF
  ok "dashboards (PayGuard folder), PrometheusRule payguard-alerts, HTTPRoute /grafana"
fi

# ================================================================== 6. PayGuard
if [ "$GITOPS" = "true" ]; then
  step "PayGuard via Argo CD (GitOps) from ${REPO_URL}"
  sed -e "s#https://github.com/CHANGE-ME/payguard.git#${REPO_URL}#" \
    -e "s#{ name: monitoring.enabled, value: \"false\" }#{ name: monitoring.enabled, value: \"${WITH_MONITORING}\" }#" \
    -e "s#{ name: ai.enabled, value: \"false\" }#{ name: ai.enabled, value: \"${WITH_AI}\" }#" \
    deploy/argocd/application.yaml | k apply -f - > /dev/null
  info "Argo CD syncs in waves: secrets/config -> Kafka, PostgreSQL, Keycloak -> topics, databases -> services."
  info "waiting for the Application to become Healthy (up to 30 min on a first run)..."
  k -n argocd wait application/payguard --for=jsonpath='{.status.health.status}'=Healthy --timeout=1800s \
    || warn "not Healthy yet; check the Argo CD UI (see below)."
else
  step "PayGuard phase 1/2: infrastructure (Kafka, PostgreSQL, Keycloak, Valkey)"
  # shellcheck disable=SC2086 # word splitting intended
  h upgrade --install payguard deploy/helm/payguard -n "$NAMESPACE" --create-namespace \
    -f deploy/helm/payguard/values-kind.yaml $CHART_SETS --set apps.enabled=false \
    --wait --timeout "$HELM_TIMEOUT" > /dev/null
  info "waiting for Kafka (Strimzi, KRaft)..."
  k -n "$NAMESPACE" wait kafka/payguard-kafka --for=condition=Ready --timeout=900s > /dev/null
  k -n "$NAMESPACE" wait kafkatopic --all --for=condition=Ready --timeout=300s > /dev/null
  ok "Kafka ready, 14 topics created"
  info "waiting for PostgreSQL (CloudNativePG)..."
  k -n "$NAMESPACE" wait cluster.postgresql.cnpg.io/payguard-pg --for=condition=Ready --timeout=900s > /dev/null
  k -n "$NAMESPACE" wait database.postgresql.cnpg.io --all --for=jsonpath='{.status.applied}'=true --timeout=300s > /dev/null
  ok "PostgreSQL ready, 5 databases and roles applied"
  k -n "$NAMESPACE" rollout status deployment/keycloak --timeout=600s > /dev/null
  ok "Keycloak ready (realm imported)"

  step "PayGuard phase 2/2: services, web, routes, autoscaling"
  # shellcheck disable=SC2086 # word splitting intended
  h upgrade --install payguard deploy/helm/payguard -n "$NAMESPACE" \
    -f deploy/helm/payguard/values-kind.yaml $CHART_SETS --set apps.enabled=true \
    --wait --timeout "$HELM_TIMEOUT" > /dev/null
  ok "all deployments ready"
fi

# ================================================================== 7. verify and summarise
step "Verifying through the Gateway (http://localhost)"
deadline=$((SECONDS + 300))
until code="$(curl -s -o /dev/null -w '%{http_code}' -m 5 http://localhost/api/accounts/me 2> /dev/null)" && [ "$code" = "401" ]; do
  if [ "$SECONDS" -gt "$deadline" ]; then
    warn "http://localhost/api/accounts/me answered '${code:-nothing}' instead of 401; check: kubectl get httproute,pods -n ${NAMESPACE}"
    break
  fi
  sleep 5
done
[ "${code:-}" = "401" ] && ok "API gateway reachable (anonymous call correctly rejected with 401)"
if curl -sf -m 5 "http://localhost/auth/realms/payguard/.well-known/openid-configuration" > /dev/null 2>&1; then
  ok "Keycloak reachable (issuer http://localhost/auth/realms/payguard)"
else
  warn "Keycloak discovery document not reachable yet"
fi
k -n "$NAMESPACE" get pods -o wide

printf '\n%sPayGuard is running on kind.%s\n\n' "$BOLD" "$RESET"
cat <<\EOF
  App (SPA)       http://localhost/
  Swagger UI      http://localhost/swagger-ui.html
  Keycloak admin  http://localhost/auth/admin/   (admin / admin, local demo value)
EOF
if [ "$WITH_MONITORING" = "true" ]; then
  echo "  Grafana         http://localhost/grafana/      (anonymous viewer, or admin / admin)"
fi
if [ "$WITH_ARGOCD" = "true" ]; then
  echo "  Argo CD         kubectl --context ${KUBE_CONTEXT} port-forward svc/argocd-server -n argocd 8088:80  ->  http://localhost:8088"
  echo "                  user admin; password: kubectl --context ${KUBE_CONTEXT} -n argocd get secret argocd-initial-admin-secret -o jsonpath='{.data.password}' | base64 -d"
fi
printf '\n  Demo users (local demo values): customer Sanidhya-S / Sanidhya123!, analyst Deepika-P / Deepika123!,\n  admin Jayanth-A / Jayanth123! (full list in README.md).\n\n'
printf '  Next steps:\n'
printf '    newman run postman/PayGuard.postman_collection.json -e postman/environments/kind.postman_environment.json\n'
printf '    k6 run -e BASE_URL=http://localhost -e KEYCLOAK_URL=http://localhost/auth perf/k6/payment-load.js\n'
printf '    kubectl --context %s get scaledobject,hpa -n %s -w    # KEDA scaling on consumer lag\n' "$KUBE_CONTEXT" "$NAMESPACE"
printf '    bash chaos/kill-fraud-service.sh --k8s                                     # chaos experiment\n'
printf '    helm test payguard -n %s --kube-context %s\n\n' "$NAMESPACE" "$KUBE_CONTEXT"
printf '  Remove everything: bash deploy/k8s/teardown.sh\n'
