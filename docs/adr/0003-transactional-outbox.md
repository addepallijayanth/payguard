# ADR-0003: Transactional outbox with a polling relay (Debezium CDC optional)

- **Status:** Accepted

## Context
A service must change its database and publish an event. Doing both separately (dual write) loses or invents events
when the process crashes in between, or when Kafka is unavailable.

## Decision
Events are written to an `outbox_event` table in the same transaction as the business change
(`OutboxPublisher`, propagation MANDATORY). Two publishing options:

1. **Default: polling relay** (`OutboxRelay`): every 100 ms, `SELECT … FOR UPDATE SKIP LOCKED` locks a batch,
   sends it to Kafka (waiting for acks), marks it published, and stops at the first failure to preserve order. Several
   instances can relay concurrently without double-publishing. A partial index keeps the scan cheap.
2. **Optional: Debezium CDC** (`--profile cdc`, `OUTBOX_RELAY_ENABLED=false`): the outbox event router streams the table
   from the PostgreSQL WAL; topic, key and headers come from columns.

The W3C `traceparent` of the business transaction is stored in the row and restored when publishing, so distributed
traces stay connected across the asynchronous hop.

## Consequences
- No lost or phantom events; delivery is at-least-once, so consumers are idempotent (processed-event marker).
- Polling adds up to ~100 ms latency and some database load; CDC removes both and preserves WAL order across instances,
  at the cost of running Kafka Connect.
- Published rows are purged after 7 days.

## Alternatives considered
- **Kafka transactions + DB transaction:** cannot be atomic across two systems without XA.
- **Event sourcing:** strong fit for ledgers, but a bigger conceptual jump than needed here.
