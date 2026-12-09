# Runbook: Model drift

**Alert:** `ModelDriftAlert` (warning): the Population Stability Index of at least one feature is >= 0.25 for 15
minutes (`fraud_feature_psi{feature}`; < 0.1 OK, 0.1-0.25 WARN, >= 0.25 ALERT).

## Meaning

The distribution of live traffic for that feature no longer matches the training data. Scores may be miscalibrated:
more false positives (good customers reviewed or declined) or, worse, missed fraud. Drift is a signal to investigate,
not an outage.

## Triage

1. Which features? `GET /api/fraud/drift` (analyst) or the "Feature drift (PSI) by feature" panel.
2. Is it real or artificial?
   * **Synthetic load** (k6, the simulator at high rates) shifts `velocity_*`, `amount_*` and `hour_*` features
     immediately. If a load test ran, wait for it to age out of the drift window.
   * **Seasonality / campaigns** (festival sales, salary day) shift amounts and hours legitimately.
   * **Upstream change**: a client stops sending `deviceId`/`country`, so `is_new_device`/`is_new_country` change.
   * **Fraud pattern change**: new attack behaviour.
3. Check the effect: review and decline rates (*Fraud detection* dashboard), analyst outcomes (approved reviews are
   false positives, `confirmedFraud` declines are true positives).

## Actions

* Upstream bug: fix the client; drift resolves.
* Real, lasting shift: retrain with recent labelled data (`services/fraud-service/training`, the same feature
  definitions as serving), evaluate (PR-AUC, recall at the review threshold), and ship the new model in a new image;
  compare old vs new on the same traffic before switching.
* Short term: adjust thresholds or rules (`PUT /api/fraud/rules`) only with the fraud team, and document why.

## Verify

PSI back under 0.25 for the affected features after the change; decline/review rates and analyst feedback stable.
