# Structuring and smurfing playbook

## What it is
Structuring is splitting a large sum into several smaller payments so that each stays below a reporting or review
threshold. Smurfing is the same idea using several people or accounts ("smurfs").

## Typical indicators
- Repeated round amounts (is_round_amount = 1), often just below a known limit (for example many payments of
  49,000 when the review limit is 50,000).
- Several payments to the same beneficiary on the same day, or to several beneficiaries that later consolidate.
- High amount_sum_1h compared with the customer's normal daily volume.
- Use of several accounts or channels for the same overall movement.

## Model and rule signals in PayGuard
- is_round_amount, amount_sum_1h_log and velocity_24h usually contribute most.
- Rule HIGH_VALUE catches single large payments; structuring is designed to avoid it, so look at totals.

## Recommended analyst actions
1. Sum the customer's payments over the last 24 hours and 7 days; compare with the stated purpose and history.
2. Identify the final beneficiaries and whether they also receive structured amounts from other customers.
3. Structuring is a reportable pattern in most jurisdictions even when each payment is legitimate on its own:
   document the pattern and prepare a SAR draft for compliance review.

## False-positive hints
Salary splits, rent shared between flatmates and instalment plans can produce regular round amounts with a clear,
documented purpose.
