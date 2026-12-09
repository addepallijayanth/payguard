# ADR-0006: Fail-safe when fraud scoring is unavailable

- **Status:** Accepted (replaces the circuit-breaker fallback in the original design note)

## Context
Fraud scoring is asynchronous (Kafka). A circuit breaker around an asynchronous call does not help: nothing "hangs";
the reply simply never arrives. The real question is what happens to a payment whose risk was never assessed.

## Decision
The saga gives fraud scoring a deadline (5 s, configurable). If no `RiskScored` arrives in time, the payment moves to
**IN_REVIEW** and a case is opened with open reason `FRAUD_SERVICE_UNAVAILABLE` (MEDIUM priority). A late score is
recorded on the payment for the analyst but does not change the outcome. Circuit breakers remain on synchronous edges.

## Consequences
- The platform never auto-approves an unassessed payment (fail closed for risk, fail open for availability: payments
  are accepted and queued, not rejected).
- A fraud-service outage turns into a review backlog that is visible on dashboards and alertable, and nothing is lost:
  Kafka keeps the commands, and once the service recovers new payments are scored again.
- Demonstrated by `PaymentSagaIT.silentFraudServiceRoutesToReviewNeverApproves` and `chaos/kill-fraud-service.sh`.
