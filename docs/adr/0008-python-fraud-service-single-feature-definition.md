# ADR-0008: Python fraud service with one feature definition for training and serving

- **Status:** Accepted

## Context
The fraud model is built with the Python ML ecosystem (XGBoost, scikit-learn, MLflow). The most common production ML
bug is training/serving skew: features computed one way offline and another way online.

## Decision
- fraud-service is Python (FastAPI + aiokafka). It is a normal citizen of the event-driven platform (same envelope,
  topics, idempotency, DLT, tracing, JWT validation).
- The feature engine is written once against a `FeatureStore` interface with two implementations: Valkey/Redis
  (serving) and in-memory (training). The training data generator replays synthetic transactions through the same
  engine, so the model learns exactly the features it will see live.
- Final score = 0.85 × XGBoost probability + 0.15 × IsolationForest anomaly score; decisions combine rules (safe AST
  evaluator, editable at runtime) and thresholds; TreeSHAP gives per-decision reasons.
- Monitoring: PSI drift per feature; analyst decisions are captured as labels for retraining.

## Consequences
- Polyglot services need contract tests (ADR-0007) and shared conventions, which the platform provides.
- The model ships inside the image (trained at build time), and MLflow is optional for experiment tracking.
