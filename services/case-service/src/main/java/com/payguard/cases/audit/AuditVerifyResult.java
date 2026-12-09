package com.payguard.cases.audit;

import java.time.Instant;

/**
 * @param valid           true when every row's hash matches its content and links to the previous row
 * @param entriesChecked  number of rows verified
 * @param firstInvalidId  id of the first row that breaks the chain, or null
 */
public record AuditVerifyResult(boolean valid, long entriesChecked, Long firstInvalidId, Instant checkedAt) {
}
