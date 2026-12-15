# High-risk merchant categories playbook

## Why categories matter
Some merchant category codes (MCC) attract more fraud because goods are delivered instantly, are easy to resell or
are hard to reverse. PayGuard uses a merchant_risk feature derived from the MCC.

| MCC | Category | Risk | Why |
|---|---|---|---|
| 6051 | Crypto and quasi-cash | Very high | Irreversible, fast cash-out |
| 7995 | Gambling and betting | Very high | Cash-out and laundering route |
| 5815 | Digital goods and gift cards | High | Instant, resellable |
| 5944 | Jewellery | High | Portable value |
| 5732 | Electronics | Medium | Resellable goods |
| 4511 | Airlines | Medium | Ticket fraud, resale |
| 7011 | Hotels and stays | Medium | Booked with stolen cards, cancelled for refunds |
| 5734 | Software and app stores | Medium | Digital, instantly delivered |
| 5691 / 5977 | Clothing, cosmetics and beauty | Low | Physical goods shipped to an address |
| 5411 / 5814 / 4900 / 4899 | Groceries, food delivery, utilities, streaming | Low | Everyday spend |

## Typical indicators
- First payment of a customer to a very-high-risk category, especially combined with a new device.
- Escalating amounts to gambling or crypto merchants within a day.
- Gift-card purchases right after a password reset or a new device login.

## Recommended analyst actions
1. Check whether the customer has a history with this category; first-time use plus other signals is high risk.
2. For gift cards and crypto, consider the scam patterns (authorised push payment scams often end in these
   categories).
3. Decline and confirm as fraud when combined with account-takeover signals; otherwise contact the customer.

## False-positive hints
Many customers legitimately buy electronics, jewellery for festivals and flights. Category alone is never enough
to decline.
