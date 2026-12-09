# ADR-0004: Money as minor units and a database-enforced double-entry ledger

- **Status:** Accepted

## Context
Money bugs are unacceptable: floating point rounding (0.1 + 0.2 ≠ 0.3), money appearing or disappearing, or silent
edits to history.

## Decision
- Amounts are `BIGINT` minor units with an ISO-4217 currency (`Money` value object). APIs accept decimal **strings**
  and convert exactly; responses include both `amountMinor` and a formatted `amount`.
- Every movement is a **journal** with balanced DEBIT and CREDIT lines (customer accounts are liabilities: CREDIT
  increases a balance). Opening balances are real DEPOSIT journals from a SYSTEM funding account.
- The database enforces the invariants: a deferred constraint trigger checks each journal balances at COMMIT; a
  trigger checks currencies; ledger tables reject UPDATE/DELETE/TRUNCATE; a CHECK forbids negative customer balances.
- Balances are materialised on the account row (available + held) and reconciled every minute against the ledger.

## Consequences
- Application bugs cannot corrupt the books: the transaction fails instead.
- Corrections are new ADJUSTMENT journals, preserving a full audit history.
- Reconciliation scans grow with history; production systems use periodic balance snapshots (documented as future work).

## Alternatives considered
- `NUMERIC(19,4)` with `BigDecimal`: correct too, but minor-unit integers are simpler and faster, and they match how
  card schemes and payment processors represent amounts.
