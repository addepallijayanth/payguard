# ADR-0005: Atomic conditional updates for fund holds

- **Status:** Accepted (refines "optimistic locking only" from the original design note)

## Context
Many payments can hit the same account at the same moment (salary day, a merchant receiving many payments, a fraud
burst). The classic read-check-write ("read balance, check, write new balance") loses updates under concurrency. Pure
optimistic locking (`@Version`) is correct but turns a hot account into a retry storm.

## Decision
Reserve funds with one conditional statement:

```sql
UPDATE account
SET available_minor = available_minor - :amount, held_minor = held_minor + :amount, version = version + 1
WHERE id = :id AND status = 'ACTIVE' AND currency = :currency AND (allow_negative OR available_minor >= :amount)
RETURNING available_minor;
```

Zero rows means insufficient funds (or a frozen account). PostgreSQL serialises updates to the same row, so the check
and the write are atomic. Settlement updates two accounts in UUID order to avoid deadlocks. `@Version` still protects
administrative changes (freeze/unfreeze) against concurrent ledger updates.

## Consequences
- No overdraft and no lost update, proven by `LedgerConcurrencyIT` (200 concurrent holds, exactly the affordable number
  succeed).
- No retries needed on the hot path; latency stays flat under contention.
- Commands for one account are also serialised by the Kafka partition key, which further reduces row contention.
