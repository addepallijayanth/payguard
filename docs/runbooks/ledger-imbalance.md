# Runbook: Ledger imbalance

**Alert:** `LedgerImbalance` (critical): the scheduled reconciliation in account-service found debits != credits in a
currency (`payguard_ledger_imbalance_minor{currency} != 0`) or an account whose stored balance differs from the sum
of its ledger entries (`payguard_ledger_integrity_ok == 0`).

## Impact

Money correctness is in question. This is the most serious PayGuard alert: treat it as a **stop-the-line** incident
even if customers notice nothing yet.

## Immediate actions (first 10 minutes)

1. **Confirm** with a fresh report (admin token):
   ```bash
   bash chaos/verify-ledger.sh            # Compose; add --k8s for kind
   # or: curl -s -H "Authorization: Bearer $TOKEN" http://localhost:8080/api/ledger/integrity | jq
   ```
   Note `imbalanceByCurrency`, `accountsMismatched` and `mismatchedAccountIds`.
2. **Contain:** freeze the affected accounts so no new holds are placed on them
   (`POST /api/accounts/{id}/freeze`, analyst/admin). If the imbalance is growing, stop new money movement at the edge
   (scale `api-gateway` to 0 or block `POST /api/payments` at the gateway) and tell stakeholders.
3. **Preserve evidence:** do not run manual `UPDATE`/`DELETE` statements. Take a database snapshot first
   (Compose: `docker compose exec postgres pg_dump -U postgres payguard_accounts > accounts-$(date +%s).sql`;
   Kubernetes: a CloudNativePG on-demand `Backup`, or `kubectl cnpg psql payguard-pg -n payguard`).

## Diagnosis

The database enforces the invariants (see ADR-0004 and ADR-0005), so an imbalance means something bypassed them.

```sql
-- in payguard_accounts (read-only investigation)
-- 1. journals whose entries do not sum to zero
SELECT journal_id, currency, SUM(CASE direction WHEN 'DEBIT' THEN amount_minor ELSE -amount_minor END) AS net
FROM ledger_entry GROUP BY journal_id, currency HAVING SUM(CASE direction WHEN 'DEBIT' THEN amount_minor ELSE -amount_minor END) <> 0;

-- 2. accounts whose stored balance differs from their entries
--    (mismatchedAccountIds from the report narrows this down)
```

Table and column names may differ slightly; check `services/account-service/src/main/resources/db/migration/`.
Then correlate:

* **When** did it start? The reconciliation runs every 60 s; the alert's start time bounds the window.
* **Which journals/payments?** `GET /api/accounts/{id}/ledger` for mismatched accounts; the `paymentId` on each entry
  leads to the payment (`GET /api/payments/{id}`) and its trace (correlationId).
* **What changed?** A deployment of account-service, a migration, a manual SQL session (audit `pg_stat_activity`
  history / PostgreSQL logs), a DLT replay of settlement commands.

## Resolution

Fix forward with a **balanced compensating journal** recorded by the application (for example a correcting deposit
from the SYSTEM funding account, `POST /api/accounts/{id}/deposit`, with a reference to the incident), never by editing
existing entries. If a code defect caused it, roll back the deployment first, then correct the data.

## Verify and close

`verify-ledger.sh` balanced, `payguard_ledger_integrity_ok == 1` for 15 minutes, accounts unfrozen, post-incident
review written (timeline, root cause, why the database constraints did not stop it, new test or constraint).
