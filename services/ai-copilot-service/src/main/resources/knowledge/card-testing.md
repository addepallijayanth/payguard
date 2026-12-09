# Card testing playbook

## What it is
Card testing (also called carding or enumeration) is when a fraudster who has obtained card or account credentials
checks which ones still work by making many very small payments, usually to digital-goods merchants, gift-card
sellers or charities, before using the working credentials for large purchases.

## Typical indicators
- A burst of payments in a short window: more than 5 payments in 60 seconds from the same account or device.
- Very small amounts (for example under 100 INR or under 2 USD), often round or repeated amounts.
- Merchant categories with instant fulfilment: digital goods (MCC 5815, 5816, 5818), gift cards, gaming top-ups.
- A new device or new IP address for the customer, or a device shared by several accounts.
- Payments at an unusual hour for the customer (for example between 01:00 and 05:00 local time).
- Many declines followed by a sudden successful larger payment.

## Model and rule signals in PayGuard
- Rule VELOCITY_BURST (velocity_1m above 5) routes the payment to review.
- Features velocity_1m, velocity_1h, is_new_device, device_account_count and merchant_risk usually carry the largest
  SHAP contributions for card-testing cases.

## Recommended analyst actions
1. Review the last hour of the account's payments: count, amounts, merchants and devices.
2. Check linked accounts through shared devices or IPs; card testing is often run from one device against many
   accounts.
3. If the pattern is confirmed, decline the payment and mark it as confirmed fraud so the model learns from it.
4. Recommend that the account be frozen and the customer contacted through a verified channel.
5. Escalate to the card-scheme or issuer team when many accounts are involved.

## False-positive hints
Subscription renewals or a customer buying several low-value items in one session can look similar. Legitimate
behaviour normally uses a known device, a known merchant and the customer's usual hours.
