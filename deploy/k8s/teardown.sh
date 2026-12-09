#!/usr/bin/env bash
# =====================================================================================================
# Removes the PayGuard kind cluster created by deploy/k8s/bootstrap.sh. Everything inside it goes with it
# (operators, Kafka and PostgreSQL data, Argo CD, monitoring); the cluster is disposable by design.
#
#   bash deploy/k8s/teardown.sh            # delete the cluster
#   bash deploy/k8s/teardown.sh --images   # also remove the payguard/*:local images from Docker
#
# Idempotent: running it when the cluster does not exist is not an error. Docker Compose is not touched.
# =====================================================================================================
set -euo pipefail

CLUSTER_NAME="${CLUSTER_NAME:-payguard}"
REMOVE_IMAGES=false

usage() {
  cat <<\EOF
Usage: bash deploy/k8s/teardown.sh [--images]

  --images    also remove the locally built payguard/<service>:local images
  -h, --help  show this help

Environment: CLUSTER_NAME (default payguard)
EOF
}

while [ $# -gt 0 ]; do
  case "$1" in
    --images) REMOVE_IMAGES=true ;;
    -h | --help) usage; exit 0 ;;
    *) echo "unknown option: $1 (see --help)" >&2; exit 1 ;;
  esac
  shift
done

command -v kind > /dev/null 2>&1 || { echo "kind not found; nothing to do." >&2; exit 0; }

if kind get clusters 2> /dev/null | grep -qx "$CLUSTER_NAME"; then
  echo "Deleting kind cluster '${CLUSTER_NAME}' (all its workloads and volumes)..."
  kind delete cluster --name "$CLUSTER_NAME"
  echo "Cluster deleted. kubectl context kind-${CLUSTER_NAME} was removed by kind."
else
  echo "No kind cluster named '${CLUSTER_NAME}'; nothing to delete."
fi

if [ "$REMOVE_IMAGES" = "true" ]; then
  echo "Removing payguard/*:local images..."
  for svc in api-gateway payment-service account-service case-service notification-service fraud-service web \
    simulator ai-copilot-service; do
    docker image rm "payguard/${svc}:local" > /dev/null 2>&1 && echo "  removed payguard/${svc}:local" || true
  done
fi

echo "Done. Docker Compose (if running) is unaffected: docker compose down stops it."
