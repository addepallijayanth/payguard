#!/usr/bin/env bash
# =====================================================================================================
# Chaos experiment: Kafka becomes unavailable under load.
#
# Hypothesis: the transactional outbox decouples the API from the broker. While Kafka is down,
# POST /api/payments keeps answering 202 (payment + event commit atomically in PostgreSQL), the outbox
# backlog grows instead of events being lost, and when the broker returns the backlog drains, sagas resume
# and every accepted payment settles with a balanced ledger.
# With a pause longer than the 30 s reserve timeout, the oldest payments FAIL (RESERVE_TIMEOUT) and any late
# hold is released by compensation: still no money lost.
#
#   bash chaos/pause-kafka.sh                     # Docker Compose: docker compose pause/unpause kafka
#   PAUSE_SECONDS=45 bash chaos/pause-kafka.sh    # also exercise the reserve timeout + compensation
#   bash chaos/pause-kafka.sh --k8s               # kind: delete the Strimzi broker pod (it is recreated)
#
# Tunables (env): BASELINE=20 PAUSE_SECONDS=20 RECOVERY=60, LOAD_RATE=1, LOAD_USERS=20.
# =====================================================================================================
set -euo pipefail
# shellcheck source=chaos/lib.sh
source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/lib.sh"

BASELINE="${BASELINE:-20}"
PAUSE_SECONDS="${PAUSE_SECONDS:-20}"
RECOVERY="${RECOVERY:-60}"

usage() {
  cat <<\EOF
Usage: bash chaos/pause-kafka.sh [--k8s]

Makes the Kafka broker unavailable under background payment load (Compose: docker compose pause;
kind: delete the broker pod), restores it, then verifies that every accepted payment settled and that the
ledger is balanced. PAUSE_SECONDS (default 20) controls the outage length on Compose.

  --k8s, --kind   target the kind cluster instead of Docker Compose
  -h, --help      show this help
EOF
}

while [ $# -gt 0 ]; do
  if parse_target_flag "$1"; then shift; continue; fi
  case "$1" in
    -h | --help) usage; exit 0 ;;
    *) die "unknown option: $1 (try --help)" ;;
  esac
  shift
done

show_outbox() {
  local v
  v="$(prom_value 'sum(payguard_outbox_pending)')"
  if [ -n "$v" ]; then
    log "outbox backlog (sum of payguard_outbox_pending): ${v}"
  fi
}

chaos_init
wait_for_api
fetch_customer_tokens

phase "1/3 Baseline (${BASELINE} s)"
start_load $((BASELINE + PAUSE_SECONDS + RECOVERY))
sleep "$BASELINE"
show_outbox

if [ "$TARGET" = "k8s" ]; then
  phase "2/3 Broker outage: deleting the Kafka broker pod (Strimzi recreates it, data is on a PVC)"
  kube delete pod -l "strimzi.io/cluster=${KAFKA_CLUSTER},strimzi.io/name=${KAFKA_CLUSTER}-kafka" --wait=false
  log "expect: API keeps answering 202; outbox rows accumulate until the broker is back (30-90 s)"
  sleep 15
  kube wait "kafka/${KAFKA_CLUSTER}" --for=condition=Ready --timeout=600s \
    || warn "Kafka did not report Ready within 600 s"
else
  phase "2/3 Broker outage: pausing the kafka container for ${PAUSE_SECONDS} s"
  compose pause kafka
  log "expect: POST /api/payments still 202; payguard_outbox_pending grows; sagas wait"
  log "watch: Grafana 'PayGuard - Platform' -> Outbox backlog by service, Consumer lag by group"
  waited=0
  while [ "$waited" -lt "$PAUSE_SECONDS" ]; do
    sleep 5
    waited=$((waited + 5))
    show_outbox
  done
  phase "3/3 Recovery: unpausing kafka"
  compose unpause kafka
fi

log "expect: the outbox relay drains the backlog, consumers catch up, sagas complete"
for _ in 1 2 3 4 5 6; do
  sleep 5
  show_outbox
done
wait_load

load_report
verify_payments
check_ledger
finish "pause kafka"
