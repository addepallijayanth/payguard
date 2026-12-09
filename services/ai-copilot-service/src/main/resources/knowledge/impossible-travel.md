# Impossible travel playbook

## What it is
Impossible travel is when two payments for the same account come from countries that no person could travel between
in the elapsed time, for example India and the United Kingdom within 20 minutes. It usually means credentials are
being used by two different parties.

## Typical indicators
- Country of the current payment differs from the previous payment's country within 60 minutes (impossible_travel).
- The new country is also new for the customer (is_new_country = 1).
- A new device accompanies the country change.

## Model and rule signals in PayGuard
- Rule IMPOSSIBLE_TRAVEL declines the payment outright; it may still reach review when combined with other signals.
- Strong SHAP contributions from impossible_travel, is_new_country and is_new_device.

## Recommended analyst actions
1. Check both payments: which one matches the customer's usual device, channel and payees.
2. Treat the out-of-pattern payment as fraudulent unless there is clear evidence of VPN or roaming use.
3. Recommend credential reset and customer contact through a verified channel.

## False-positive hints
VPNs, corporate proxies, satellite or in-flight internet and mobile roaming can report a foreign country for a
genuine customer. A consistent device fingerprint and known payees point to a false positive.
