# Runbook: High decline rate

**Alert:** `HighDeclineRate` (warning): more than 20% of terminal payment outcomes were DECLINED over 10 minutes, with
at least ~3 payments a minute.

## Two very different causes

1. **An attack is happening** (card testing, account takeover, mule ring): the system is protecting customers.
2. **A bad change** (a rule edited through `PUT /api/fraud/rules`, a new model version, wrong thresholds): good
   customers are being declined, which costs revenue and trust.

## Triage

* *PayGuard - Fraud detection*: which rules fire ("Rule hits"), score distribution (heatmap shifted right?), model
  version (did it change?), max feature drift.
* Recent changes: rules version (`GET /api/fraud/rules` -> `version`), model (`GET /api/fraud/model` -> `version`,
  `trainedAt`), deployments in the last hour.
* Who is declined? `GET /api/payments?status=DECLINED&size=50` (analyst): many different customers with normal
  behaviour points to a bad change; a few accounts/devices/IPs points to an attack. Link analysis
  (`GET /api/fraud/network/{accountId}`) shows shared devices and IPs.

## Mitigation

* **Attack:** keep declining. Freeze compromised accounts (`POST /api/accounts/{id}/freeze`), add the attacking
  countries/devices to rules if needed, and inform the fraud team. The copilot's SAR draft speeds up reporting.
* **Bad rule:** restore the previous rules with `PUT /api/fraud/rules` (validated and hot-reloaded on every instance).
* **Bad model:** redeploy the previous fraud-service image tag (models ship inside the image).
* Declined payments are final for the customer; communicate and let them retry after the fix.

## Verify

Decline share back to its baseline on the *Fraud detection* dashboard; confirmed fraud cases (analyst declines with
`confirmedFraud: true`) feed the next training run as labels.
