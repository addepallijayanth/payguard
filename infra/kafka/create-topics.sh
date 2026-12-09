#!/usr/bin/env bash
# Creates every PayGuard topic and its dead-letter twin (idempotent). Runs in the kafka-init container.
set -euo pipefail

BOOTSTRAP="${KAFKA_BOOTSTRAP:-kafka:9092}"
PARTITIONS="${KAFKA_PARTITIONS:-6}"
REPLICATION="${KAFKA_REPLICATION:-1}"
KAFKA_BIN="${KAFKA_BIN:-/opt/kafka/bin}"

TOPICS=(
  payguard.account.commands
  payguard.account.events
  payguard.risk.commands
  payguard.risk.events
  payguard.case.commands
  payguard.case.events
  payguard.payment.events
)

echo "Waiting for Kafka at ${BOOTSTRAP}..."
for attempt in $(seq 1 60); do
  if "${KAFKA_BIN}/kafka-topics.sh" --bootstrap-server "${BOOTSTRAP}" --list >/dev/null 2>&1; then
    break
  fi
  sleep 2
done

for topic in "${TOPICS[@]}"; do
  for name in "${topic}" "${topic}.DLT"; do
    "${KAFKA_BIN}/kafka-topics.sh" --bootstrap-server "${BOOTSTRAP}" --create --if-not-exists \
      --topic "${name}" --partitions "${PARTITIONS}" --replication-factor "${REPLICATION}" \
      --config retention.ms=604800000
  done
done

echo "Topics:"
"${KAFKA_BIN}/kafka-topics.sh" --bootstrap-server "${BOOTSTRAP}" --list | grep payguard
