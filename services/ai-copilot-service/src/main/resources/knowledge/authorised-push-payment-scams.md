# Authorised push payment (APP) scams playbook

## What it is
In an APP scam the genuine customer is tricked into sending money themselves: fake investment schemes, romance
scams, impersonation of a bank, police, tax authority or delivery company, invoice redirection and fake job offers.
Because the customer authorises the payment, device and login signals often look normal.

## Typical indicators
- A first payment to a new beneficiary that is much larger than usual, made from the customer's normal device.
- Payment descriptions that mention "safe account", "investment", "tax penalty", "customs fee" or urgency.
- Several payments to the same new beneficiary over days or weeks, growing in size (investment and romance scams).
- Beneficiary accounts that receive money from many unrelated customers (mule accounts).
- Destination merchants in crypto or gift cards.

## Model and rule signals in PayGuard
- amount_to_avg_ratio and is_new_beneficiary are the strongest signals; device features are often normal.
- The linked-accounts graph of the beneficiary may reveal a mule network.

## Recommended analyst actions
1. Contact the customer through a verified channel and ask open questions about the purpose and how they were
   contacted; scam victims are often coached to give a cover story.
2. If a scam is likely, decline, explain the risk to the customer and record the scam type.
3. Report the beneficiary account for mule investigation.

## False-positive hints
Genuine first-time large payments (deposits, tuition, family support) usually come with documentation and a
consistent story. When in doubt, a short delay with customer contact is better than an irreversible loss.
