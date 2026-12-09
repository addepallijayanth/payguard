"""Prometheus metrics (exact names from contracts section 10)."""

from typing import Final

from prometheus_client import Counter, Gauge, Histogram, disable_created_metrics

disable_created_metrics()  # no *_created series; keeps cardinality and dashboards simple

SCORING_LATENCY: Final = Histogram(
    "fraud_scoring_latency_seconds",
    "End-to-end scoring latency (features, model, rules, state writes)",
    buckets=(0.001, 0.0025, 0.005, 0.0075, 0.01, 0.015, 0.02, 0.03, 0.05, 0.1, 0.25, 0.5, 1.0),
)
DECISIONS: Final = Counter("fraud_decisions", "Scoring decisions", ["decision"])
RULE_HITS: Final = Counter("fraud_rule_hits", "Rule hits", ["rule"])
SCORE: Final = Histogram(
    "fraud_score",
    "Distribution of final risk scores",
    buckets=(0.05, 0.1, 0.15, 0.2, 0.25, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 0.95, 1.0),
)
FEATURE_PSI: Final = Gauge("fraud_feature_psi", "Population stability index per feature", ["feature"])
MODEL_INFO: Final = Gauge("fraud_model_info", "Loaded model version (value is always 1)", ["version"])
EVENTS_PROCESSED: Final = Counter(
    "fraud_events_processed", "Kafka records processed by outcome", ["topic", "outcome"]
)


def set_model_info(version: str) -> None:
    MODEL_INFO.clear()
    MODEL_INFO.labels(version=version).set(1)
