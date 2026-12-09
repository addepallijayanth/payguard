"""Evaluate the trained model and the full decision policy (model + rules) on held-out data.

    python -m training.evaluate --data data/transactions.csv --model-dir models/current \
        --out reports/metrics.json

Reports PR-AUC/ROC-AUC, precision/recall/F1 and confusion matrices at the review and decline
thresholds, the rule-inclusive "system" decision rates, and recall / false-positive rate per
scenario. Uses the serving classes (``XGBoostRiskModel``, ``RuleSet``, ``decide``) for parity.
Writes a precision-recall curve PNG next to the report when matplotlib is installed.
"""

import argparse
import json
import logging
from pathlib import Path
from typing import Any

import numpy as np
from sklearn.metrics import precision_recall_curve

from app.clock import format_instant, parse_instant, to_epoch_ms, utc_now
from app.decision import decide
from app.features.engine import FeatureVector
from app.features.store import PaymentAttempt
from app.model.scorer import XGBoostRiskModel
from app.rules.engine import RuleSet, build_rule_context, load_rules_file
from app.schemas import Decision
from training.dataset import Dataset, load_datasets
from training.train import binary_metrics, ranking_metrics, threshold_metrics

logger = logging.getLogger("training.evaluate")

DEFAULT_RULES = Path(__file__).resolve().parents[1] / "app" / "rules" / "rules.yaml"


def system_decisions(dataset: Dataset, scores: np.ndarray, ruleset: RuleSet) -> np.ndarray:
    """Production decision (rules + thresholds) for every row."""
    decisions: list[str] = []
    for index in range(len(dataset)):
        features = FeatureVector(tuple(float(value) for value in dataset.features[index]))
        attempt = PaymentAttempt(
            payment_id="",
            customer_id="",
            from_account_id="",
            to_account_id="",
            amount_minor=int(dataset.amount_minor[index]),
            currency="INR",
            channel=str(dataset.channels[index]),
            merchant_category=str(dataset.merchant_categories[index]) or None,
            device_id=None,
            ip_address=None,
            country=str(dataset.countries[index]) or None,
            occurred_at_ms=int(dataset.timestamps_ms[index]),
        )
        hits = ruleset.evaluate(build_rule_context(features, attempt, ruleset.blocked_countries))
        decision = decide(round(float(scores[index]), 4), (hit.action for hit in hits), ruleset.thresholds)
        decisions.append(decision.value)
    return np.asarray(decisions, dtype=object)


def _rate(mask: np.ndarray) -> float | None:
    return round(float(mask.mean()), 4) if mask.size else None


def scenario_report(
    dataset: Dataset, scores: np.ndarray, decisions: np.ndarray, review: float, decline: float
) -> dict[str, dict[str, Any]]:
    report: dict[str, dict[str, Any]] = {}
    for scenario in sorted({str(value) for value in dataset.scenarios}):
        in_scenario = dataset.scenarios == scenario
        fraud = in_scenario & (dataset.labels == 1)
        legit = in_scenario & (dataset.labels == 0)
        report[scenario] = {
            "rows": int(in_scenario.sum()),
            "fraudRows": int(fraud.sum()),
            "modelRecallAtReview": _rate(scores[fraud] >= review),
            "modelRecallAtDecline": _rate(scores[fraud] >= decline),
            "systemRecall": _rate(decisions[fraud] != Decision.APPROVE.value),
            "falsePositiveRate": _rate(decisions[legit] != Decision.APPROVE.value),
        }
    return report


def save_pr_curve(labels: np.ndarray, scores: np.ndarray, path: Path, version: str) -> bool:
    try:
        import matplotlib as mpl  # optional dependency (extra "training")

        mpl.use("Agg")
        import matplotlib.pyplot as plt
    except ImportError:
        return False
    precision, recall, _ = precision_recall_curve(labels, scores)
    figure, axis = plt.subplots(figsize=(6, 4.5), dpi=120)
    axis.plot(recall, precision, linewidth=2)
    axis.set_xlabel("Recall")
    axis.set_ylabel("Precision")
    axis.set_title(f"Precision-recall curve ({version})")
    axis.set_xlim(0, 1)
    axis.set_ylim(0, 1.02)
    axis.grid(alpha=0.3)
    figure.tight_layout()
    figure.savefig(path)
    plt.close(figure)
    return True


def run(args: argparse.Namespace) -> dict[str, Any]:
    model = XGBoostRiskModel.load(args.model_dir)
    dataset = load_datasets(args.data)
    if args.split == "test":
        valid_end = to_epoch_ms(parse_instant(model.metadata["split"]["validEnd"]))
        dataset = dataset.subset(dataset.timestamps_ms > valid_end)
    if len(dataset) == 0:
        raise ValueError("no rows to evaluate (is the data newer than the training split?)")

    ruleset = load_rules_file(args.rules)
    review, decline = ruleset.thresholds.review, ruleset.thresholds.decline
    scores, _, _ = model.predict_batch(dataset.features)
    decisions = system_decisions(dataset, scores, ruleset)
    labels = dataset.labels

    report: dict[str, Any] = {
        "modelVersion": model.version,
        "evaluatedAt": format_instant(utc_now()),
        "split": args.split,
        "rows": len(dataset),
        "fraudRows": int(labels.sum()),
        "model": {
            **ranking_metrics(labels, scores),
            "review": threshold_metrics(labels, scores, review),
            "decline": threshold_metrics(labels, scores, decline),
        },
        "system": {
            "rulesVersion": ruleset.version,
            "decisionRates": {d.value: _rate(decisions == d.value) for d in Decision},
            "flagged": binary_metrics(labels, decisions != Decision.APPROVE.value),
            "declined": binary_metrics(labels, decisions == Decision.DECLINE.value),
        },
        "scenarios": scenario_report(dataset, scores, decisions, review, decline),
    }
    out: Path = args.out
    out.parent.mkdir(parents=True, exist_ok=True)
    if labels.min() != labels.max():
        curve = out.with_name("pr_curve.png")
        if save_pr_curve(labels, scores, curve, model.version):
            report["prCurve"] = str(curve)
    out.write_text(json.dumps(report, indent=2), encoding="utf-8")
    return report


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Evaluate the PayGuard fraud model.")
    parser.add_argument("--data", type=Path, nargs="+", default=[Path("data/transactions.csv")])
    parser.add_argument("--model-dir", type=Path, default=Path("models/current"))
    parser.add_argument("--rules", type=Path, default=DEFAULT_RULES)
    parser.add_argument("--split", choices=("test", "all"), default="test")
    parser.add_argument("--out", type=Path, default=Path("reports/metrics.json"))
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
    report = run(parse_args(argv))
    summary = {key: report[key] for key in ("modelVersion", "rows", "fraudRows", "model")}
    print(json.dumps(summary, indent=2))


if __name__ == "__main__":
    main()
