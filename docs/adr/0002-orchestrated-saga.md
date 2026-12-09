# ADR-0002: Orchestrated saga owned by payment-service

- **Status:** Accepted (supersedes the choreography described in the original design note)

## Context
Moving money spans three services with their own databases, so a distributed ACID transaction is not available (and
two-phase commit would couple availability). A saga (a sequence of local transactions with compensations) is needed.
Two styles exist: choreography (each service reacts to others' events) and orchestration (one coordinator).

## Decision
`payment-service` orchestrates. The saga state lives on the payment row (status, hold id, case id, current step
deadline) and an explicit state machine (`PaymentStatus`) whitelists transitions. Each reply is handled in one local
transaction together with the idempotency marker and the next command in the outbox.

Timeouts are first-class: a sweeper acts on `saga_deadline_at` (reserve 30 s → FAILED with compensation, risk 5 s →
IN_REVIEW fail-safe, settle 30 s → idempotent re-send with back-off).

## Consequences
- The whole business flow is readable in one class (`SagaOrchestrator`), easy to test end to end (`PaymentSagaIT`).
- Participants stay simple and reusable (account-service does not know about fraud scoring).
- The orchestrator is a logical single point of decision, but not a single point of failure: it is stateless apart
  from the database and scales horizontally (Kafka partitions + optimistic locking).

## Alternatives considered
- **Choreography:** fewer dependencies on a coordinator, but the flow becomes implicit ("event spaghetti"), and
  timeouts/compensation logic gets spread across services.
- **Workflow engine (Temporal, Camunda):** powerful, but heavy for a laptop deployment and hides the patterns this
  project wants to demonstrate.
