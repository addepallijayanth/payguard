package com.payguard.account.ledger;

import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/**
 * Result of a reconciliation run.
 *
 * @param balanced             true when every currency nets to zero AND every account's materialised balance
 *                             (available + held) equals the sum of its ledger lines
 * @param imbalanceByCurrency  sum of signed ledger lines per currency (must be 0)
 * @param mismatchedAccountIds up to 100 accounts whose balance disagrees with the ledger
 */
public record LedgerIntegrityReport(
        Instant checkedAt,
        boolean balanced,
        long journalCount,
        long entryCount,
        Map<String, Long> imbalanceByCurrency,
        long accountsChecked,
        long accountsMismatched,
        List<UUID> mismatchedAccountIds) {
}
