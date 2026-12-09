# ADR-0001: Event-driven microservices on Apache Kafka

- **Status:** Accepted
- **Date:** 2026-12

## Context
A payment touches several bounded contexts: payments, accounts/ledger, fraud scoring and manual review. They scale
differently (fraud scoring is CPU-heavy, the ledger is write-heavy) and must keep working when one of them is slow or
down. Synchronous REST chains would couple their availability (each call multiplies failure probability) and lose work
when a dependency is unavailable.

## Decision
Services communicate asynchronously through Kafka for every step of the payment flow. REST is used only at the edge
(clients → gateway) and for one synchronous validation (payment-service asks account-service whether the caller owns the
source account, behind a circuit breaker).

- Topics: commands and events per context (`payguard.account.commands`, `payguard.account.events`, …), 6 partitions.
- Keys: commands keyed by payer account (serialises work per account); events keyed by payment id (orders a payment).
- KRaft mode (no ZooKeeper), auto-create disabled, topics created explicitly (compose init job, Strimzi `KafkaTopic`).

## Consequences
- Kafka buffers work while a consumer is down; consumers catch up afterwards (fraud-service outage = longer queue,
  not lost payments).
- Ordering is per partition: the key design above is what makes it correct.
- At-least-once delivery requires idempotent consumers and an outbox (ADR-0003).
- More moving parts and eventual consistency: the API returns 202 and clients follow the status (WebSocket or polling).

## Alternatives considered
- **RabbitMQ:** excellent for work queues, but Kafka's replayable log, partitioned ordering and consumer-group scaling
  fit event sourcing-style flows, replay and analytics better.
- **Synchronous REST/gRPC chain:** simpler to debug but tightly couples availability and latency.
