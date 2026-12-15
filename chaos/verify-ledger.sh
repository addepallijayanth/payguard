#!/usr/bin/env bash
# =====================================================================================================
# Verifies the money invariants with an admin token:
#   1. GET /api/ledger/integrity  - double-entry ledger balanced per currency, every account balance equals
#                                   the sum of its entries
#   2. GET /api/audit/verify      - the hash-chained audit log has not been tampered with
#
#   bash chaos/verify-ledger.sh          # Docker Compose (http://localhost:8080)
#   bash chaos/verify-ledger.sh --k8s    # kind (http://localhost, Keycloak at http://localhost/auth)
#
# Exit code 0 when both checks pass. Run it after every chaos experiment and load test.
# =====================================================================================================
set -euo pipefail
# shellcheck source=chaos/lib.sh
source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/lib.sh"

while [ $# -gt 0 ]; do
  if parse_target_flag "$1"; then shift; continue; fi
  case "$1" in
    -h | --help)
      echo "Usage: bash chaos/verify-ledger.sh [--k8s]"
      exit 0
      ;;
    *) die "unknown option: $1 (try --help)" ;;
  esac
  shift
done

chaos_urls
log "api=${BASE_URL} keycloak=${KEYCLOAK_URL}"

phase "Ledger reconciliation (GET /api/ledger/integrity)"
check_ledger

phase "Audit hash chain (GET /api/audit/verify)"
token="$(get_token "$ADMIN_USER")"
[ -n "$token" ] || die "admin login failed for ${ADMIN_USER} (is Keycloak up at ${KEYCLOAK_URL}?)"
audit="$(api_get "$token" /api/audit/verify)"
printf '%s\n' "${audit:-<no response>}"
AUDIT_OK=false
if printf '%s' "$audit" | grep -q '"valid":true'; then
  AUDIT_OK=true
  ok "audit chain intact"
else
  warn "audit chain verification failed or unavailable"
fi

if [ "$LEDGER_OK" = "true" ] && [ "$AUDIT_OK" = "true" ]; then
  ok "all invariants hold"
  exit 0
fi
die "invariant violated (ledger_balanced=${LEDGER_OK}, audit_valid=${AUDIT_OK})"
