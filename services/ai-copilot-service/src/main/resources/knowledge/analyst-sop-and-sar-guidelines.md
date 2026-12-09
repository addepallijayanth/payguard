# Analyst standard operating procedure and SAR writing guidelines

## Review procedure
1. Read the open reason. RISK_REVIEW means the model or a rule flagged the payment. FRAUD_SERVICE_UNAVAILABLE means
   the fraud engine did not answer in time and the payment was held as a precaution (fail-safe); review it with the
   customer's history because no model score exists.
2. Read the model reasons (top SHAP contributions) and the triggered rules. Each reason states the evidence in
   plain English.
3. Compare with the customer's recent payments: amounts, payees, devices, countries, channels and hours.
4. Check the linked-accounts graph for shared devices or IP addresses.
5. Use the AI copilot summary as a second opinion only. The analyst owns the decision.
6. Decide: approve (the payment settles) or decline (the hold is released). When declining because fraud is
   established, tick "confirmed fraud": the label feeds model retraining.
7. Write a clear decision note: what you checked, what you found, why you decided. Notes are part of the
   tamper-evident audit trail.

## Service levels
CRITICAL cases (score at least 0.9) within 15 minutes, HIGH (at least 0.75) within 1 hour, MEDIUM within 4 hours,
LOW within 24 hours.

## Writing a Suspicious Activity Report (SAR) narrative
A good narrative lets a reader who has never seen the case understand it. Use the five Ws and how:
- WHO: the subjects, using internal pseudonymous identifiers; describe roles (sender, beneficiary, linked accounts).
- WHAT: the activity, amounts, currencies and number of transactions.
- WHEN: dates and times in chronological order.
- WHERE: channels, countries and merchants involved.
- WHY: the red flags that make it suspicious, linked to recognised typologies (card testing, account takeover,
  mule network, structuring, scam).
- HOW: how the activity was detected (real-time model, rules, analyst review) and what actions were taken.
Keep it factual and neutral, avoid speculation, mark anything unverified as "to be confirmed", and never include
full card numbers or unnecessary personal data. Filing requirements and deadlines depend on the jurisdiction; the
compliance team makes the final filing decision.
