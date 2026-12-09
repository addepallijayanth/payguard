#!/usr/bin/env bash
# =====================================================================================================
# Chaos experiment: the ledger service restarts (or crashes) under load.
#
# Hypothesis: account-service owns the money, so a restart must not double-reserve, double-settle or lose a
# command. Kafka redelivers uncommitted commands (at-least-once); the idempotent consumer (processed_event
# table) and the conditional hold updates make redelivery harmless. Payments in flight complete after the
# restart and the double-entry ledger stays balanced. Requests that need account-service synchronously may
# fail fast (circuit breaker, 503 problem+json) during the restart; nothing is half-created.
#
#   bash chaos/restart-account-service.sh           # Compose: graceful restart (SIGTERM, graceful shutdown)
#   bash chaos/restart-account-service.sh --kill    # Compose: SIGKILL, then start (crash)
#   bash chaos/restart-account-service.sh --k8s     # kind: rolling restart (--kill: force-delete the pod)
#
# Tunables (env): BASELINE=20 RECOVERY=60, LOAD_RATE=1, LOAD_USERS=20.
# =====================================================================================================
set -euo pipefail
# shellcheck source=chaos/lib.sh
source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/lib.sh"

BASELINE="${BASELINE:-20}"
RECOVERY="${RECOVERY:-60}"
HARD_KILL=false

usage() {
  cat <<\EOF
Usage: bash chaos/restart-account-service.sh [--k8s] [--kill]

Restarts account-service (the double-entry ledger) under background payment load, then verifies that every
accepted payment settled and that the ledger is balanced.

  --k8s, --kind   target the kind cluster instead of Docker Compose
  --kill          crash it (SIGKILL / force-delete the pod) instead of a graceful restart
  -h, --help      show this help
EOF
}

while [ $# -gt 0 ]; do
  if parse_target_flag "$1"; then shift; continue; fi
  case "$1" in
    --kill) HARD_KILL=true ;;
    -h | --help) usage; exit 0 ;;
    *) die "unknown option: $1 (try --help)" ;;
  esac
  shift
done

restart_account_service() {
  local deadline=$((SECONDS + 300))
  if [ "$TARGET" = "k8s" ]; then
    if [ "$HARD_KILL" = "true" ]; then
      kube delete pod -l app.kubernetes.io/name=account-service --grace-period=0 --force
    else
      kube rollout restart deployment/account-service
    fi
    kube rollout status deployment/account-service --timeout=300s || warn "rollout did not finish in 300 s"
    return 0
  fi
  if [ "$HARD_KILL" = "true" ]; then
    compose kill account-service
    sleep 3
    compose start account-service
  else
    compose restart account-service
  fi
  while [ "$SECONDS" -lt "$deadline" ]; do
    if curl -sf -m 5 http://localhost:8082/actuator/health/readiness 2> /dev/null | grep -q UP; then
      ok "account-service is ready again"
      return 0
    fi
    sleep 3
  done
  warn "account-service did not become ready within 300 s"
}

chaos_init
wait_for_api
fetch_customer_tokens

phase "1/3 Baseline (${BASELINE} s)"
start_load $((BASELINE + RECOVERY))
sleep "$BASELINE"

if [ "$HARD_KILL" = "true" ]; then
  phase "2/3 Crashing account-service (no graceful shutdown, offsets not committed)"
else
  phase "2/3 Restarting account-service gracefully (in-flight work drains first)"
fi
restart_account_service
log "expect: ReserveFunds/SettleFunds commands are redelivered after the restart and processed exactly once"
log "watch: Grafana 'PayGuard - Platform' -> Consumer lag (account-service), 'PayGuard - Payments' -> Fund holds"
wait_load

load_report
verify_payments
check_ledger
finish "restart account-service"
