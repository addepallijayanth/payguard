# Account takeover (ATO) playbook

## What it is
In an account takeover, a criminal gains control of a genuine customer's account (phishing, SIM swap, malware,
credential stuffing) and quickly moves money out before the customer notices.

## Typical indicators
- A new device and a new IP address or country for the customer, often within minutes of a password reset.
- A large payment relative to the customer's history: amount_to_avg_ratio above 10 is a strong signal.
- Payment to a beneficiary the customer has never paid before (is_new_beneficiary = 1).
- Unusual hour for the customer and an unusual channel (for example API use by a mobile-only customer).
- Several high-value payments in quick succession that drain most of the available balance.

## Model and rule signals in PayGuard
- Rule LARGE_AMOUNT_NEW_BENEFICIARY (amount above 10x average and a new payee) routes the payment to review.
- High SHAP contributions from amount_to_avg_ratio, is_new_device, is_new_country and is_new_beneficiary.
- impossible_travel = 1 (different country within 60 minutes) strongly supports ATO.

## Recommended analyst actions
1. Compare the payment with the customer's last 10 payments: usual amounts, payees, devices and countries.
2. If the device and location are new and the amount is unusual, decline and confirm as fraud.
3. Recommend freezing the account and resetting credentials; contact the customer only through a verified channel
   (never the contact details in the suspicious session).
4. Check whether the beneficiary account receives money from other customers (possible mule account) and escalate.

## False-positive hints
Customers travelling abroad, buying a new phone or making a planned large purchase (car, tuition, property deposit)
can trigger the same signals. Prior payments to related merchants or a consistent device history reduce risk.
