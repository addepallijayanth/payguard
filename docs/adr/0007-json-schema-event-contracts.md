# ADR-0007: JSON events with JSON Schema and AsyncAPI contracts

- **Status:** Accepted

## Context
Java and Python services exchange events. Contracts must be explicit and verified, or a field rename silently breaks a
consumer.

## Decision
- Events are UTF-8 JSON in a CloudEvents-inspired envelope (`eventId`, `eventType`, `eventVersion`, `occurredAt`,
  `source`, `correlationId`, `causationId`, `aggregateId`, `payload`).
- Every payload has a JSON Schema in `contracts/events/`; `contracts/asyncapi.yaml` documents channels, keys and messages.
- Both sides test against the same files: `EventContractTest` (Java records) and the fraud-service contract tests
  (Python). Readers ignore unknown fields (tolerant reader), so adding fields is backwards compatible; breaking
  changes require a new `eventVersion`.

## Consequences
- Human-readable messages (easy to debug in Kafka UI and DLT replay), zero extra infrastructure, polyglot-friendly.
- Larger messages than binary formats, and compatibility is enforced by tests rather than by a registry at runtime.

## Alternatives considered
- **Avro or Protobuf + schema registry:** compact and registry-enforced compatibility. A good next step at larger scale;
  heavier for a laptop deployment and less transparent when debugging or demonstrating the flow.
