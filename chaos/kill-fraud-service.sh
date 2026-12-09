#!/usr/bin/env bash
# =====================================================================================================
# Chaos experiment: fraud-service disappears under load.
#
# Hypothesis: when fraud scoring is unavailable, no payment is lost and none is approved unscored. Payments
# whose RiskScored does not arrive within the 5 s saga timeout go to IN_REVIEW with openReason
# FRAUD_SERVICE_UNAVAILABLE (a MEDIUM-priority case); when fraud-service returns, scoring resumes and the
# ledger stays balanced.
#
#   bash chaos/kill-fraud-service.sh            # Docker Compose (graceful stop)
#   bash chaos/kill-fraud-service.sh --kill     # SIGKILL instead of a graceful stop
#   bash chaos/kill-fraud-service.sh --k8s      # kind: pauses the KEDA ScaledObject at 0 replicas
#
# Tunables (env): BASELINE=20 OUTAGE=30 RECOVERY=40 seconds, LOAD_RATE=1 payment/s, LOAD_USERS=20.
# Exit code 0 = hypothesis held. Watch Grafana while it runs (see chaos/README.md).
# =====================================================================================================
set -euo pipefail
# shellcheck source=chaos/lib.sh
source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/lib.sh"

BASELINE="${BASELINE:-20}"
OUTAGE="${OUTAGE:-30}"
RECOVERY="${RECOVERY:-40}"
HARD_KILL=false

usage() {
  cat <<\EOF
Usage: bash chaos/kill-fraud-service.sh [--k8s] [--kill]

Stops fraud-service under background payment load, restarts it, then verifies that every accepted payment
settled (COMPLETED, DECLINED, FAILED or IN_REVIEW) and that the double-entry ledger is balanced.

  --k8s, --kind   target the kind cluster instead of Docker Compose
  --kill          SIGKILL (Compose) instead of a graceful stop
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

stop_fraud_service() {
  if [ "$TARGET" = "k8s" ]; then
    if kube get scaledobject fraud-service > /dev/null 2>&1; then
      # KEDA owns the replica count; pausing at 0 is the supported way to take it down.
      kube annotate scaledobject fraud-service autoscaling.keda.sh/paused-replicas=0 --overwrite
    else
      kube scale deployment/fraud-service --replicas=0
    fi
    kube wait --for=delete pod -l app.kubernetes.io/name=fraud-service --timeout=120s > /dev/null 2>&1 || true
  elif [ "$HARD_KILL" = "true" ]; then
    compose kill fraud-service
  else
    compose stop fraud-service
  fi
  ok "fraud-service is down"
}

start_fraud_service() {
  local deadline=$((SECONDS + 300)) ready=""
  if [ "$TARGET" = "k8s" ]; then
    if kube get scaledobject fraud-service > /dev/null 2>&1; then
      kube annotate scaledobject fraud-service autoscaling.keda.sh/paused-replicas-
    else
      kube scale deployment/fraud-service --replicas=1
    fi
    while [ "$SECONDS" -lt "$deadline" ]; do
      ready="$(kube get deployment fraud-service -o jsonpath='{.status.readyReplicas}' 2> /dev/null || true)"
      [ "${ready:-0}" -ge 1 ] && break
      sleep 3
    done
  else
    compose start fraud-service
    while [ "$SECONDS" -lt "$deadline" ]; do
      curl -sf -m 5 http://localhost:8000/health > /dev/null 2>&1 && { ready=1; break; }
      sleep 3
    done
  fi
  if [ "${ready:-0}" -ge 1 ] 2> /dev/null; then
    ok "fraud-service is back"
  else
    warn "fraud-service did not report ready within 300 s"
  fi
}

chaos_init
wait_for_api
fetch_customer_tokens
cases_before="$(count_cases_with_reason FRAUD_SERVICE_UNAVAILABLE)"

phase "1/4 Baseline (${BASELINE} s): payments are scored in milliseconds and settle"
start_load $((BASELINE + OUTAGE + RECOVERY))
sleep "$BASELINE"

phase "2/4 Outage (${OUTAGE} s): stopping fraud-service"
stop_fraud_service
log "expect: new payments reach FUNDS_RESERVED, wait 5 s for RiskScored, then go IN_REVIEW (never auto-approved)"
log "watch: Grafana 'PayGuard - Payments' -> Status transitions (IN_REVIEW rises), Saga timeouts (stage=risk)"
sleep "$OUTAGE"

phase "3/4 Recovery: starting fraud-service"
start_fraud_service
log "expect: queued ScoreRisk commands are consumed (consumer lag drains); late RiskScored events for payments"
log "        already in review are ignored by the saga state machine; new payments are approved again"
wait_load

load_report
verify_payments

phase "4/4 Fail-safe evidence"
cases_after="$(count_cases_with_reason FRAUD_SERVICE_UNAVAILABLE)"
in_review="$(awk '$2 == "IN_REVIEW"' "$WORK_DIR/final.txt" | wc -l | tr -d ' ')"
printf '  payments routed to review during the run: %s\n' "$in_review"
printf '  open cases with openReason FRAUD_SERVICE_UNAVAILABLE (newest 100): before=%s after=%s\n' "$cases_before" "$cases_after"
if [ "$cases_after" -gt "$cases_before" ]; then
  ok "fail-safe routing observed: unscored payments became analyst cases instead of being approved"
else
  warn "no new FRAUD_SERVICE_UNAVAILABLE cases seen (outage shorter than the 5 s timeout, or load too low?)"
fi
check_ledger
finish "kill fraud-service"
