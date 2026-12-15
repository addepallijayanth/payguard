#!/usr/bin/env bash
# =====================================================================================================
# Shared helpers for the PayGuard chaos experiments (sourced by chaos/*.sh, not run directly).
#
# Portable on purpose: bash 3.2+ (macOS /bin/bash), Linux, WSL and Git Bash on Windows; needs only curl,
# awk, sed and grep (jq is used for pretty output when present). Targets:
#   compose (default)  the Docker Compose stack   (API http://localhost:8080, Keycloak http://localhost:8180)
#   k8s                the kind cluster           (API http://localhost, Keycloak http://localhost/auth)
#
# Every helper is safe under "set -euo pipefail": pipelines that may legitimately match nothing end in
# "|| true" so a command substitution never aborts the experiment half-way.
# =====================================================================================================
# shellcheck disable=SC2034 # several variables are used by the scripts that source this file

TARGET="${TARGET:-compose}"
NAMESPACE="${NAMESPACE:-payguard}"
KUBE_CONTEXT="${KUBE_CONTEXT:-kind-payguard}"
KAFKA_CLUSTER="${KAFKA_CLUSTER:-payguard-kafka}"
LOAD_USERS="${LOAD_USERS:-30}"          # the first N (max 30) simulator customers send the background payments
LOAD_RATE="${LOAD_RATE:-1}"             # payments/s in total; 1/s over 30 customers = 2 per customer per minute,
                                        # below the VELOCITY_BURST rule (> 5/min), so normal traffic is approved
SETTLE_TIMEOUT="${SETTLE_TIMEOUT:-150}" # seconds to wait for in-flight sagas after the experiment
MERCHANT_ID="${MERCHANT_ID:-b1000000-0000-4000-8000-000000000001}" # Swiggy Instamart, PGM-000-01-IN (MCC 5411, low risk)
ADMIN_USER="${ADMIN_USER:-jayanth-a}"      # ADMIN + ANALYST (ledger reconciliation)
ANALYST_USER="${ANALYST_USER:-deepika-p}"  # ANALYST (case queue)

# The 30 simulator customers of the realm and seed data: customer N is account PG-000-(N+5)-IN.
SIM_CUSTOMERS=(
  rohan-k ananya-i vikram-s meera-n karthik-s sneha-p aditya-v kavya-h rahul-g pooja-j
  siddharth-r nikita-a manish-t divya-p harsh-m ishita-b kunal-c lakshmi-n mohit-s neha-k
  omkar-d ritu-b suresh-b tanvi-s varun-c yamini-k gaurav-m shreya-g abhishek-y bhavana-r
)

CHAOS_LIB_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${CHAOS_LIB_DIR}/.." && pwd)"
WORK_DIR=""
LOAD_PID=""
LOST=0
LEDGER_OK=false

# ------------------------------------------------------------------------------------------- output
if [ -t 1 ]; then
  C_RED=$'\033[31m'; C_GREEN=$'\033[32m'; C_YELLOW=$'\033[33m'; C_BLUE=$'\033[34m'; C_BOLD=$'\033[1m'; C_RESET=$'\033[0m'
else
  C_RED=""; C_GREEN=""; C_YELLOW=""; C_BLUE=""; C_BOLD=""; C_RESET=""
fi
log()   { printf '%s[%s]%s %s\n' "$C_BLUE" "$(date +%H:%M:%S)" "$C_RESET" "$*"; }
ok()    { printf '%s  OK%s  %s\n' "$C_GREEN" "$C_RESET" "$*"; }
warn()  { printf '%sWARN%s  %s\n' "$C_YELLOW" "$C_RESET" "$*" >&2; }
die()   { printf '%sFAIL%s  %s\n' "$C_RED" "$C_RESET" "$*" >&2; exit 1; }
phase() { printf '\n%s==> %s%s\n' "$C_BOLD" "$*" "$C_RESET"; }

# ------------------------------------------------------------------------------------------- setup
# parse_target_flag <arg>: handles --k8s/--kind/--compose; returns 1 for anything else.
parse_target_flag() {
  case "$1" in
    --k8s | --kind) TARGET=k8s; return 0 ;;
    --compose) TARGET=compose; return 0 ;;
  esac
  return 1
}

# chaos_urls: API and Keycloak URLs for the selected target (overridable with BASE_URL / KEYCLOAK_URL).
chaos_urls() {
  command -v curl > /dev/null 2>&1 || die "curl is required"
  if [ "$TARGET" = "k8s" ]; then
    BASE_URL="${BASE_URL:-http://localhost}"
    KEYCLOAK_URL="${KEYCLOAK_URL:-http://localhost/auth}"
  else
    BASE_URL="${BASE_URL:-http://localhost:8080}"
    KEYCLOAK_URL="${KEYCLOAK_URL:-http://localhost:8180}"
  fi
}

# chaos_init: URLs + the container runtime the experiment will disturb + a scratch directory.
chaos_init() {
  chaos_urls
  if [ "$TARGET" = "k8s" ]; then
    command -v kubectl > /dev/null 2>&1 || die "kubectl is required for --k8s"
    kube get namespace "$NAMESPACE" > /dev/null 2>&1 \
      || die "namespace ${NAMESPACE} not found in context ${KUBE_CONTEXT} (run: bash deploy/k8s/bootstrap.sh)"
  else
    command -v docker > /dev/null 2>&1 || die "docker is required"
  fi
  WORK_DIR="$(mktemp -d "${TMPDIR:-/tmp}/payguard-chaos.XXXXXX")"
  mkdir -p "$WORK_DIR/results"
  trap chaos_cleanup EXIT
  trap 'warn "interrupted"; exit 130' INT TERM
  log "target=${TARGET} api=${BASE_URL} keycloak=${KEYCLOAK_URL}"
}

chaos_cleanup() {
  if [ -n "$LOAD_PID" ] && kill -0 "$LOAD_PID" 2> /dev/null; then
    kill "$LOAD_PID" 2> /dev/null || true
  fi
  if [ -n "$WORK_DIR" ] && [ -d "$WORK_DIR" ]; then
    if [ -n "${KEEP_WORK_DIR:-}" ]; then
      log "experiment data kept in ${WORK_DIR}"
    else
      rm -rf "$WORK_DIR"
    fi
  fi
}

compose() { docker compose -f "${REPO_ROOT}/compose.yaml" "$@"; }
kube() { kubectl --context "$KUBE_CONTEXT" -n "$NAMESPACE" "$@"; }

# ------------------------------------------------------------------------------------------- HTTP helpers
# demo_password <username>: the realm's password convention, first name + "123!" (rohan-k -> Rohan123!).
# Local demo values from infra/keycloak/payguard-realm.json, not secrets. bash 3.2 has no ${var^}, hence tr.
demo_password() {
  local first="${1%%-*}"
  printf '%s%s123!' "$(printf '%s' "${first:0:1}" | tr '[:lower:]' '[:upper:]')" "${first:1}"
}

# get_token <username>: prints an access token (Keycloak password grant, public dev client payguard-cli).
get_token() {
  curl -sS -m 15 -X POST "${KEYCLOAK_URL}/realms/payguard/protocol/openid-connect/token" \
    -d grant_type=password -d client_id=payguard-cli \
    --data-urlencode "username=$1" --data-urlencode "password=$(demo_password "$1")" 2> /dev/null \
    | sed -n 's/.*"access_token":"\([^"]*\)".*/\1/p' || true
}

# json_first <field>: value of the first "field":"..." string in stdin. Jackson writes record fields in
# declaration order, so for PaymentResponse the top-level "status" comes before the timeline entries.
json_first() { grep -o "\"$1\":\"[^\"]*\"" | head -n 1 | cut -d'"' -f4 || true; }

# api_get <token> <path>: GET through the gateway; prints the body (empty on error).
api_get() { curl -sS -m 15 -H "Authorization: Bearer $1" "${BASE_URL}$2" 2> /dev/null || true; }

wait_for_api() {
  local deadline=$((SECONDS + ${1:-180})) token=""
  log "waiting for Keycloak and the gateway..."
  while [ "$SECONDS" -lt "$deadline" ]; do
    token="$(get_token "$(customer_user 1)")"
    if [ -n "$token" ] && curl -sf -m 10 -H "Authorization: Bearer ${token}" "${BASE_URL}/api/accounts/me" > /dev/null 2>&1; then
      ok "API reachable at ${BASE_URL}"
      return 0
    fi
    sleep 5
  done
  die "API not reachable at ${BASE_URL} (is the stack up?)"
}

# customer_user <n> / customer_account <n>: the n-th simulator customer (1..30) and its INR account UUID.
customer_user() { printf '%s' "${SIM_CUSTOMERS[$(($1 - 1))]}"; }
customer_account() { printf 'a1000000-0000-4000-8000-%012d' "$(($1 + 5))"; }

fetch_customer_tokens() {
  local i user token
  for i in $(seq 1 "$LOAD_USERS"); do
    user="$(customer_user "$i")"
    token="$(get_token "$user")"
    [ -n "$token" ] || die "login failed for ${user}"
    printf '%s' "$token" > "$WORK_DIR/token_${user}"
  done
  ok "logged in ${LOAD_USERS} customers ($(customer_user 1)..$(customer_user "$LOAD_USERS"))"
}

# ------------------------------------------------------------------------------------------- background load
# create_payment <customer-number> <sequence>: one payment; writes "<http_code> <payment_id|-> <user>"
# to results/<sequence> (one file per payment, so concurrent requests never interleave).
create_payment() {
  local n="$1" seq="$2" user account token key amount code id out
  user="$(customer_user "$n")"
  account="$(customer_account "$n")"
  token="$(cat "$WORK_DIR/token_${user}")"
  key="chaos-$(date +%s)-${seq}-${n}"
  amount="$(awk -v s="$seq" 'BEGIN { srand(s); printf "%.2f", 1 + int(rand() * 1900) / 100 }')"
  out="$WORK_DIR/results/${seq}"
  code=$(curl -sS -m 15 -o "${out}.body" -w '%{http_code}' -X POST "${BASE_URL}/api/payments" \
    -H "Authorization: Bearer ${token}" -H 'Content-Type: application/json' -H "Idempotency-Key: ${key}" \
    -d "{\"fromAccountId\":\"${account}\",\"toAccountId\":\"${MERCHANT_ID}\",\"amount\":\"${amount}\",\"currency\":\"INR\",\"description\":\"chaos experiment\",\"channel\":\"WEB\",\"deviceId\":\"chaos-device-${n}\",\"ipAddress\":\"49.36.20.${n}\",\"country\":\"IN\"}" \
    2> /dev/null) || code="000"
  id="-"
  if [ "$code" = "202" ] && [ -f "${out}.body" ]; then
    id="$(json_first id < "${out}.body")"
    [ -n "$id" ] || id="-"
  fi
  printf '%s %s %s\n' "$code" "$id" "$user" > "$out"
  rm -f "${out}.body"
}

load_loop() {
  local end=$((SECONDS + $1)) i=0 interval
  interval="$(awk -v r="$LOAD_RATE" 'BEGIN { printf "%.3f", 1 / r }')"
  while [ "$SECONDS" -lt "$end" ]; do
    i=$((i + 1))
    create_payment $(((i % LOAD_USERS) + 1)) "$i" &
    sleep "$interval"
  done
  wait
}

# start_load <seconds>: runs the generator in the background (LOAD_PID).
start_load() {
  log "background load: ${LOAD_RATE} payment(s)/s from ${LOAD_USERS} customers for $1 s"
  load_loop "$1" &
  LOAD_PID=$!
}

wait_load() {
  if [ -n "$LOAD_PID" ]; then
    wait "$LOAD_PID" 2> /dev/null || true
    LOAD_PID=""
  fi
}

# load_report: what POST /api/payments answered during the experiment.
load_report() {
  local total accepted
  find "$WORK_DIR/results" -type f ! -name '*.body' -exec cat {} + 2> /dev/null | grep -v '^$' > "$WORK_DIR/all.txt" || true
  total=$(wc -l < "$WORK_DIR/all.txt" | tr -d ' ')
  accepted=$(awk '$1 == "202"' "$WORK_DIR/all.txt" | wc -l | tr -d ' ')
  phase "Load summary"
  printf '  payments sent: %s, accepted (202): %s\n' "$total" "$accepted"
  printf '  HTTP status counts (000 = no answer / timeout):\n'
  awk '{ print $1 }' "$WORK_DIR/all.txt" | sort | uniq -c | sed 's/^/    /' || true
}

# verify_payments: every accepted payment must reach a final or review state (nothing lost, nothing stuck).
# Sets LOST to the number still in flight (or unreadable) after SETTLE_TIMEOUT seconds.
verify_payments() {
  local deadline=$((SECONDS + SETTLE_TIMEOUT)) id user token body status pending
  phase "Every accepted payment must settle (timeout ${SETTLE_TIMEOUT} s)"
  awk '$1 == "202" && $2 != "-" { print $2, $3 }' "$WORK_DIR/all.txt" > "$WORK_DIR/pending.txt" || true
  : > "$WORK_DIR/final.txt"
  while :; do
    : > "$WORK_DIR/still.txt"
    while read -r id user; do
      [ -n "$id" ] || continue
      token="$(cat "$WORK_DIR/token_${user}")"
      body="$(api_get "$token" "/api/payments/${id}")"
      status="$(printf '%s' "$body" | json_first status)"
      case "$status" in
        COMPLETED | DECLINED | FAILED | IN_REVIEW) printf '%s %s\n' "$id" "$status" >> "$WORK_DIR/final.txt" ;;
        *) printf '%s %s\n' "$id" "$user" >> "$WORK_DIR/still.txt" ;;
      esac
    done < "$WORK_DIR/pending.txt"
    mv "$WORK_DIR/still.txt" "$WORK_DIR/pending.txt"
    pending=$(wc -l < "$WORK_DIR/pending.txt" | tr -d ' ')
    if [ "$pending" -eq 0 ] || [ "$SECONDS" -ge "$deadline" ]; then
      break
    fi
    log "${pending} payment(s) still in flight..."
    sleep 5
  done
  printf '  final status counts:\n'
  awk '{ print $2 }' "$WORK_DIR/final.txt" | sort | uniq -c | sed 's/^/    /' || true
  LOST=$(wc -l < "$WORK_DIR/pending.txt" | tr -d ' ')
  if [ "$LOST" -eq 0 ]; then
    ok "no payment lost or stuck: every accepted payment is COMPLETED, DECLINED, FAILED or IN_REVIEW"
  else
    warn "${LOST} payment(s) did not settle within ${SETTLE_TIMEOUT} s (ids kept in ${WORK_DIR}/pending.txt)"
    KEEP_WORK_DIR=1
  fi
}

# check_ledger: the double-entry reconciliation must be balanced (admin token). Sets LEDGER_OK.
check_ledger() {
  local token body
  token="$(get_token "$ADMIN_USER")"
  [ -n "$token" ] || die "admin login failed (${ADMIN_USER})"
  body="$(api_get "$token" /api/ledger/integrity)"
  [ -n "$body" ] || die "GET /api/ledger/integrity returned nothing"
  if command -v jq > /dev/null 2>&1; then
    printf '%s\n' "$body" | jq . || printf '%s\n' "$body"
  else
    printf '%s\n' "$body"
  fi
  if printf '%s' "$body" | grep -q '"balanced":true'; then
    LEDGER_OK=true
    ok "ledger balanced: debits == credits in every currency and every balance matches its entries"
  else
    LEDGER_OK=false
    warn "ledger NOT balanced"
  fi
}

# count_cases_with_reason <openReason>: OPEN cases with that reason among the newest 100.
count_cases_with_reason() {
  local token
  token="$(get_token "$ANALYST_USER")"
  api_get "$token" "/api/cases?status=OPEN&page=0&size=100" | grep -o "\"openReason\":\"$1\"" | wc -l | tr -d ' ' || true
}

# prom_value <promql>: current value from the Compose Prometheus (empty if unreachable or no data).
prom_value() {
  [ "$TARGET" = "compose" ] || return 0
  curl -sS -m 5 --get --data-urlencode "query=$1" "${PROMETHEUS_URL:-http://localhost:9090}/api/v1/query" 2> /dev/null \
    | grep -o '"value":\[[^]]*\]' | head -n 1 | sed 's/.*,"\([^"]*\)"\]/\1/' || true
}

# finish <experiment-name>: exit status for CI/README use (0 = hypothesis held).
finish() {
  phase "Result: $1"
  if [ "$LOST" -eq 0 ] && [ "$LEDGER_OK" = "true" ]; then
    ok "hypothesis held: no payment lost, ledger balanced"
    exit 0
  fi
  die "hypothesis violated (lost=${LOST}, ledger_balanced=${LEDGER_OK})"
}
