"""Train the fraud model: XGBoost (calibrated) + IsolationForest, with time-based validation.

    python -m training.train --data data/transactions.csv --out models/current

Writes ``model.json`` (XGBoost booster), ``iforest.joblib`` and ``metadata.json`` (version,
metrics, thresholds, anomaly normalisation, Platt calibration, PSI reference histograms, split
boundaries). Test metrics are computed with the *serving* class (``XGBoostRiskModel``) so the
numbers describe exactly what production computes. If ``MLFLOW_TRACKING_URI`` is set and mlflow
is installed (``uv sync --extra training``), params, metrics and artifacts are logged and the
booster is registered as ``payguard-fraud``.
"""

import argparse
import hashlib
import json
import logging
import os
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, Final

import joblib
import numpy as np
import xgboost as xgb
from sklearn.ensemble import IsolationForest
from sklearn.metrics import average_precision_score, roc_auc_score

from app.clock import format_instant, from_epoch_ms
from app.drift import reference_histograms
from app.features.definitions import FEATURE_INDEX, FEATURE_NAMES
from app.model.scorer import IFOREST_FILE, METADATA_FILE, MODEL_FILE, XGBoostRiskModel
from training.dataset import Dataset, load_datasets, time_split

logger = logging.getLogger("training.train")

REVIEW_THRESHOLD: Final = 0.30
DECLINE_THRESHOLD: Final = 0.80
REGISTERED_MODEL_NAME: Final = "payguard-fraud"
# Monotone constraints encode domain knowledge (governance: conceptual soundness): holding all
# else equal, more velocity / a new device / a new country / impossible travel / a more widely
# shared device / a riskier merchant can never lower the risk.
INCREASING: Final = (
    "velocity_1m",
    "is_new_device",
    "is_new_country",
    "impossible_travel",
    "device_account_count",
    "merchant_risk",
)


def monotone_constraints() -> str:
    flags = ["0"] * len(FEATURE_NAMES)
    for name in INCREASING:
        flags[FEATURE_INDEX[name]] = "1"
    return "(" + ",".join(flags) + ")"


def fit_platt(margins: np.ndarray, labels: np.ndarray, iterations: int = 100) -> tuple[float, float]:
    """Platt scaling ``p = sigmoid(a*m + b)`` fitted by Newton-Raphson with Platt's smoothed targets."""
    positives = float(labels.sum())
    negatives = float(labels.size - positives)
    target = np.where(labels == 1, (positives + 1.0) / (positives + 2.0), 1.0 / (negatives + 2.0))
    a, b = 1.0, 0.0
    for _ in range(iterations):
        p = 0.5 * (1.0 + np.tanh(0.5 * (a * margins + b)))
        weight = np.maximum(p * (1.0 - p), 1e-12)
        residual = p - target
        gradient = np.array([np.dot(residual, margins), residual.sum()])
        hessian = np.array(
            [[np.dot(weight, margins * margins), np.dot(weight, margins)], [np.dot(weight, margins), weight.sum()]]
        ) + np.eye(2) * 1e-9
        step = np.linalg.solve(hessian, gradient)
        a, b = a - float(step[0]), b - float(step[1])
        if float(np.abs(step).max()) < 1e-9:
            break
    return a, b


def threshold_metrics(labels: np.ndarray, scores: np.ndarray, threshold: float) -> dict[str, Any]:
    return {"threshold": threshold, **binary_metrics(labels, scores >= threshold)}


def binary_metrics(labels: np.ndarray, predicted: np.ndarray) -> dict[str, Any]:
    """Precision/recall/F1 and the confusion matrix for boolean predictions."""
    actual = labels == 1
    tp = int(np.sum(predicted & actual))
    fp = int(np.sum(predicted & ~actual))
    fn = int(np.sum(~predicted & actual))
    tn = int(np.sum(~predicted & ~actual))
    precision = tp / (tp + fp) if tp + fp else 0.0
    recall = tp / (tp + fn) if tp + fn else 0.0
    f1 = 2 * precision * recall / (precision + recall) if precision + recall else 0.0
    return {
        "precision": round(precision, 4),
        "recall": round(recall, 4),
        "f1": round(f1, 4),
        "confusionMatrix": {"tn": tn, "fp": fp, "fn": fn, "tp": tp},
        "flaggedRate": round(float(predicted.mean()), 4),
    }


def ranking_metrics(labels: np.ndarray, scores: np.ndarray) -> dict[str, float | None]:
    if labels.min() == labels.max():  # a single class: AUCs are undefined
        return {"prAuc": None, "rocAuc": None}
    return {
        "prAuc": round(float(average_precision_score(labels, scores)), 4),
        "rocAuc": round(float(roc_auc_score(labels, scores)), 4),
    }


def train_booster(train: Dataset, valid: Dataset, *, rounds: int, early_stopping: int, seed: int) -> xgb.Booster:
    positives = float(train.labels.sum())
    if positives == 0:
        raise ValueError("training split contains no fraud rows")
    params: dict[str, Any] = {
        "objective": "binary:logistic",
        "eval_metric": "aucpr",
        "tree_method": "hist",
        "eta": 0.05,
        "max_depth": 6,
        "min_child_weight": 2.0,
        "subsample": 0.9,
        "colsample_bytree": 0.9,
        "lambda": 1.0,
        "scale_pos_weight": (train.labels.size - positives) / positives,
        "monotone_constraints": monotone_constraints(),
        "seed": seed,
    }
    names = list(FEATURE_NAMES)
    dtrain = xgb.DMatrix(train.features, label=train.labels, feature_names=names)
    dvalid = xgb.DMatrix(valid.features, label=valid.labels, feature_names=names)
    booster = xgb.train(
        params,
        dtrain,
        num_boost_round=rounds,
        evals=[(dtrain, "train"), (dvalid, "validation")],  # the last entry drives early stopping
        early_stopping_rounds=early_stopping,
        verbose_eval=False,
    )
    best = booster.best_iteration
    sliced = booster[: best + 1]  # Booster.predict uses every tree, so keep only the best ones
    sliced.feature_names = names
    logger.info("xgboost trained", extra={"bestIteration": best, "scalePosWeight": params["scale_pos_weight"]})
    return sliced


def run(args: argparse.Namespace) -> dict[str, Any]:
    dataset = load_datasets(args.data)
    train_end, valid_end = time_split(len(dataset), args.valid_fraction, args.test_fraction)
    train = dataset.subset(slice(0, train_end))
    valid = dataset.subset(slice(train_end, valid_end))
    test = dataset.subset(slice(valid_end, None))

    booster = train_booster(train, valid, rounds=args.rounds, early_stopping=args.early_stopping, seed=args.seed)
    valid_margins = booster.predict(
        xgb.DMatrix(valid.features, feature_names=list(FEATURE_NAMES)), output_margin=True
    ).astype(np.float64)
    platt_a, platt_b = fit_platt(valid_margins, valid.labels.astype(np.float64))

    iforest = IsolationForest(n_estimators=100, max_samples=256, contamination="auto", random_state=args.seed, n_jobs=1)
    iforest.fit(train.features[train.labels == 0].astype(np.float32))
    decision = iforest.decision_function(train.features.astype(np.float32))

    out: Path = args.out
    out.mkdir(parents=True, exist_ok=True)
    booster.save_model(str(out / MODEL_FILE))
    joblib.dump(iforest, out / IFOREST_FILE)
    digest = hashlib.sha256((out / MODEL_FILE).read_bytes()).hexdigest()[:8]
    trained_at = datetime.now(UTC)
    metadata: dict[str, Any] = {
        "version": f"xgb-{trained_at:%Y.%m.%d}-{digest}",
        "trainedAt": format_instant(trained_at),
        "algorithm": "XGBoost (hist, Platt-calibrated) 0.85 + IsolationForest anomaly 0.15",
        "features": list(FEATURE_NAMES),
        "thresholds": {"review": REVIEW_THRESHOLD, "decline": DECLINE_THRESHOLD},
        "calibration": {"method": "platt", "a": platt_a, "b": platt_b},
        "anomaly": {"decisionMin": float(decision.min()), "decisionMax": float(decision.max())},
        "trainingRows": len(train),
        "fraudRate": round(float(dataset.labels.mean()), 4),
        "split": {
            "trainEnd": format_instant(from_epoch_ms(int(train.timestamps_ms[-1]))),
            "validEnd": format_instant(from_epoch_ms(int(valid.timestamps_ms[-1]))),
            "validRows": len(valid),
            "testRows": len(test),
        },
        "params": {
            "rounds": args.rounds,
            "earlyStopping": args.early_stopping,
            "bestIteration": booster.num_boosted_rounds() - 1,
            "seed": args.seed,
            "monotoneConstraints": monotone_constraints(),
        },
        "referenceHistograms": reference_histograms(train.features),
    }

    # Score the untouched test split exactly as production does.
    model = XGBoostRiskModel(booster, iforest, metadata)
    scores, _, _ = model.predict_batch(test.features)
    review = threshold_metrics(test.labels, scores, REVIEW_THRESHOLD)
    decline = threshold_metrics(test.labels, scores, DECLINE_THRESHOLD)
    metadata["metrics"] = {
        **ranking_metrics(test.labels, scores),
        "precision": review["precision"],
        "recall": review["recall"],
        "f1": review["f1"],
        "threshold": REVIEW_THRESHOLD,
        "atThresholds": {"review": review, "decline": decline},
    }
    (out / METADATA_FILE).write_text(json.dumps(metadata, indent=2), encoding="utf-8")
    log_to_mlflow(out, metadata, booster)
    return {key: metadata[key] for key in ("version", "trainingRows", "fraudRate", "metrics")}


def _flatten(prefix: str, value: Any, into: dict[str, float]) -> None:
    if isinstance(value, dict):
        for key, inner in value.items():
            _flatten(f"{prefix}.{key}" if prefix else key, inner, into)
    elif isinstance(value, int | float) and not isinstance(value, bool):
        into[prefix] = float(value)


def log_to_mlflow(out: Path, metadata: dict[str, Any], booster: xgb.Booster) -> None:
    """Best effort: a missing package or unreachable server never fails training."""
    if not os.environ.get("MLFLOW_TRACKING_URI"):
        return
    try:
        import mlflow  # optional dependency (extra "training")
        import mlflow.xgboost
    except ImportError:
        logger.warning("MLFLOW_TRACKING_URI is set but mlflow is not installed (uv sync --extra training)")
        return
    try:
        mlflow.set_experiment("payguard-fraud")
        with mlflow.start_run(run_name=metadata["version"]):
            mlflow.log_params({"version": metadata["version"], **metadata["params"]})
            metrics: dict[str, float] = {}
            _flatten("", metadata["metrics"], metrics)
            mlflow.log_metrics({key.replace(".", "_"): value for key, value in metrics.items()})
            mlflow.log_artifacts(str(out), artifact_path="payguard-model")
            mlflow.xgboost.log_model(booster, name="model", registered_model_name=REGISTERED_MODEL_NAME)
    except Exception:
        logger.exception("MLflow logging failed; model artifacts were still written locally")


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Train the PayGuard fraud model.")
    parser.add_argument("--data", type=Path, nargs="+", default=[Path("data/transactions.csv")])
    parser.add_argument("--out", type=Path, default=Path("models/current"))
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument("--rounds", type=int, default=800)
    parser.add_argument("--early-stopping", type=int, default=50)
    parser.add_argument("--valid-fraction", type=float, default=0.15)
    parser.add_argument("--test-fraction", type=float, default=0.15)
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
    summary = run(parse_args(argv))
    print(json.dumps(summary, indent=2))


if __name__ == "__main__":
    main()
