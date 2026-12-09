# Money mule networks playbook

## What it is
Money mules are accounts used to receive and forward criminal proceeds, adding layers between the fraud and the
cash-out. Mules may be complicit, recruited through fake job offers, or victims whose accounts were taken over.

## Typical indicators
- One device or IP address used by many different customer accounts (device_account_count of 4 or more).
- Many senders paying the same beneficiary within a short time, followed by rapid onward transfers.
- New accounts with little history that suddenly receive and send large amounts (low history_count_log).
- Round amounts and amounts just below internal review limits.
- Funds leave quickly to high-risk destinations such as crypto exchanges (MCC 6051) or gaming (MCC 7995).

## Model and rule signals in PayGuard
- Rule DEVICE_MULE_RING (device_account_count at least 4) routes the payment to review.
- The linked-accounts graph (shared devices and IPs) shows the ring; review every account in it.

## Recommended analyst actions
1. Open the linked-accounts view and list every account that shares the device or IP.
2. Check whether the accounts pay the same beneficiaries; a hub beneficiary is a strong mule indicator.
3. Decline and confirm as fraud when the ring is clear; recommend freezing the hub accounts.
4. Prepare a Suspicious Activity Report covering the whole network rather than single payments.

## False-positive hints
Families sharing one phone, small businesses with several staff accounts on one office network, and corporate VPN
exit IPs can link accounts legitimately. Look for the flow of money, not only the shared device.
