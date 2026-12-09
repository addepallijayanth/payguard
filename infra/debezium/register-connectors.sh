#!/bin/sh
# Registers the Debezium outbox connectors (compose profile "cdc"). Safe to re-run: 409 means "already exists".
set -eu

CONNECT_URL="${CONNECT_URL:-http://kafka-connect:8083}"

echo "Waiting for Kafka Connect at ${CONNECT_URL}..."
until curl -fsS "${CONNECT_URL}/connectors" >/dev/null 2>&1; do
  sleep 3
done

for file in /connectors/*-outbox.json; do
  status=$(curl -sS -o /dev/null -w "%{http_code}" -X POST -H "Content-Type: application/json" \
    --data @"${file}" "${CONNECT_URL}/connectors")
  case "${status}" in
    201) echo "Created $(basename "${file}")" ;;
    409) echo "Already registered $(basename "${file}")" ;;
    *) echo "Failed to register $(basename "${file}") (HTTP ${status})"; exit 1 ;;
  esac
done

curl -fsS "${CONNECT_URL}/connectors?expand=status"
echo
