"""Risk models: an XGBoost + IsolationForest ensemble and a transparent heuristic fallback.

The blending, calibration and anomaly-normalisation helpers are imported by the training
and evaluation scripts so offline metrics are computed exactly as online scores are.
"""

import json
import logging
import math
from collections.abc import Mapping
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Final, Protocol

import joblib
import numpy as np
import xgboost as xgb

from app.features.definitions import FEATURE_NAMES
from app.features.engine import FeatureVector
from app.schemas import ModelInfo, ModelMetrics, Thresholds

logger = logging.getLogger(__name__)

XGB_WEIGHT: Final = 0.85
ANOMALY_WEIGHT: Final = 0.15
RULES_ONLY_VERSION: Final = "rules-only"
MODEL_FILE: Final = "model.json"
IFOREST_FILE: Final = "iforest.joblib"
METADATA_FILE: Final = "metadata.json"


def calibrate(margin: float, a: float = 1.0, b: float = 0.0) -> float:
    """Platt-scaled probability ``sigmoid(a * margin + b)`` (tanh form is overflow-free)."""
    return 0.5 * (1.0 + math.tanh(0.5 * (a * margin + b)))


def calibrate_array(margins: np.ndarray, a: float = 1.0, b: float = 0.0) -> np.ndarray:
    return 0.5 * (1.0 + np.tanh(0.5 * (a * margins + b)))


def normalise_anomaly(decision_values: np.ndarray, low: float, high: float) -> np.ndarray:
    """Map IsolationForest decision values (lower = more abnormal) to 0..1 (1 = most abnormal)."""
    span = high - low
    if span <= 0:
        return np.zeros_like(decision_values, dtype=np.float64)
    return np.clip((high - decision_values) / span, 0.0, 1.0)


def blend_score(probability: float, anomaly: float) -> float:
    return min(1.0, max(0.0, XGB_WEIGHT * probability + ANOMALY_WEIGHT * anomaly))


@dataclass(frozen=True, slots=True)
class ModelOutput:
    score: float
    probability: float
    anomaly: float
    contributions: dict[str, float] = field(default_factory=dict)


class RiskModel(Protocol):
    @property
    def version(self) -> str: ...

    @property
    def is_ml_model(self) -> bool: ...

    @property
    def reference_histograms(self) -> Mapping[str, Mapping[str, list[float]]] | None: ...

    def predict(self, features: FeatureVector) -> ModelOutput: ...

    def model_info(self, thresholds: Thresholds) -> ModelInfo: ...


class XGBoostRiskModel:
    """``0.85 x calibrated XGBoost probability + 0.15 x normalised IsolationForest anomaly``."""

    def __init__(self, booster: xgb.Booster, iforest: Any, metadata: Mapping[str, Any]) -> None:
        if tuple(metadata.get("features", ())) != FEATURE_NAMES:
            raise ValueError("model feature list does not match the serving feature definition")
        self._booster = booster
        self._booster.set_param({"nthread": 1})  # single-row latency beats thread fan-out
        self._iforest = iforest
        self._metadata = dict(metadata)
        calibration = metadata.get("calibration") or {}
        self._cal_a = float(calibration.get("a", 1.0))
        self._cal_b = float(calibration.get("b", 0.0))
        anomaly = metadata["anomaly"]
        self._anomaly_low = float(anomaly["decisionMin"])
        self._anomaly_high = float(anomaly["decisionMax"])
        self._feature_names = list(FEATURE_NAMES)

    @classmethod
    def load(cls, model_dir: Path) -> "XGBoostRiskModel":
        paths = {name: model_dir / name for name in (MODEL_FILE, IFOREST_FILE, METADATA_FILE)}
        missing = [str(path) for path in paths.values() if not path.is_file()]
        if missing:
            raise FileNotFoundError(f"model files missing: {', '.join(missing)}")
        metadata = json.loads(paths[METADATA_FILE].read_text(encoding="utf-8"))
        booster = xgb.Booster()
        booster.load_model(str(paths[MODEL_FILE]))
        # Artifacts are produced by training/train.py inside our own image build (trusted input).
        iforest = joblib.load(paths[IFOREST_FILE])
        return cls(booster, iforest, metadata)

    @property
    def version(self) -> str:
        return str(self._metadata["version"])

    @property
    def is_ml_model(self) -> bool:
        return True

    @property
    def metadata(self) -> Mapping[str, Any]:
        return self._metadata

    @property
    def reference_histograms(self) -> Mapping[str, Mapping[str, list[float]]] | None:
        return self._metadata.get("referenceHistograms")

    def predict(self, features: FeatureVector) -> ModelOutput:
        row = features.as_array()
        matrix = xgb.DMatrix(row, feature_names=self._feature_names, nthread=1)
        contributions = self._booster.predict(matrix, pred_contribs=True)[0]
        margin = float(contributions.sum())  # SHAP values + bias sum to the raw margin
        probability = calibrate(margin, self._cal_a, self._cal_b)
        decision = self._iforest.decision_function(row)
        anomaly = float(normalise_anomaly(decision, self._anomaly_low, self._anomaly_high)[0])
        return ModelOutput(
            score=blend_score(probability, anomaly),
            probability=probability,
            anomaly=anomaly,
            contributions={
                name: float(value) for name, value in zip(FEATURE_NAMES, contributions[:-1], strict=True)
            },
        )

    def predict_batch(self, features: np.ndarray) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
        """Vectorised scoring for evaluation: returns (scores, probabilities, anomalies)."""
        matrix = xgb.DMatrix(features.astype(np.float32), feature_names=self._feature_names)
        margins = self._booster.predict(matrix, output_margin=True)
        probabilities = calibrate_array(margins.astype(np.float64), self._cal_a, self._cal_b)
        anomalies = normalise_anomaly(
            self._iforest.decision_function(features.astype(np.float32)), self._anomaly_low, self._anomaly_high
        )
        scores = np.clip(XGB_WEIGHT * probabilities + ANOMALY_WEIGHT * anomalies, 0.0, 1.0)
        return scores, probabilities, anomalies

    def model_info(self, thresholds: Thresholds) -> ModelInfo:
        return ModelInfo(
            version=self.version,
            trained_at=self._metadata.get("trainedAt"),
            algorithm=str(self._metadata.get("algorithm", "xgboost+isolation-forest")),
            features=list(FEATURE_NAMES),
            thresholds=thresholds,
            metrics=ModelMetrics.model_validate(self._metadata.get("metrics", {})),
            training_rows=int(self._metadata.get("trainingRows", 0)),
            fraud_rate=self._metadata.get("fraudRate"),
        )


def _clip01(value: float) -> float:
    return min(1.0, max(0.0, value))


class HeuristicRiskModel:
    """Transparent fallback when no trained model is available (``modelVersion: rules-only``).

    Each signal yields an independent probability-like value in [0, 1]; they are combined with
    a noisy-OR (``1 - prod(1 - v)``), and each value doubles as the signal's contribution.
    """

    def predict(self, features: FeatureVector) -> ModelOutput:
        has_history = features["history_count_log"] > 0
        signals = {
            "velocity_1m": 0.45 * _clip01((features["velocity_1m"] - 2.0) / 6.0),
            "amount_to_avg_ratio": 0.40 * _clip01((features["amount_to_avg_ratio"] - 3.0) / 12.0),
            "impossible_travel": 0.60 * features["impossible_travel"],
            "device_account_count": 0.45 * _clip01((features["device_account_count"] - 1.0) / 4.0),
            "is_new_device": 0.15 * features["is_new_device"] if has_history else 0.0,
            "is_new_country": 0.20 * features["is_new_country"] if has_history else 0.0,
            "merchant_risk": 0.25 * features["merchant_risk"] if features["merchant_risk"] >= 0.5 else 0.0,
            "is_unusual_hour": 0.10 * features["is_unusual_hour"],
            "is_round_amount": 0.05 * features["is_round_amount"],
        }
        survival = 1.0
        for value in signals.values():
            survival *= 1.0 - value
        score = _clip01(1.0 - survival)
        return ModelOutput(score=score, probability=score, anomaly=0.0, contributions=signals)

    @property
    def version(self) -> str:
        return RULES_ONLY_VERSION

    @property
    def is_ml_model(self) -> bool:
        return False

    @property
    def reference_histograms(self) -> Mapping[str, Mapping[str, list[float]]] | None:
        return None

    def model_info(self, thresholds: Thresholds) -> ModelInfo:
        return ModelInfo(
            version=RULES_ONLY_VERSION,
            trained_at=None,
            algorithm="heuristic noisy-OR fallback + rules",
            features=list(FEATURE_NAMES),
            thresholds=thresholds,
            metrics=ModelMetrics(),
            training_rows=0,
            fraud_rate=None,
        )


def load_risk_model(model_dir: Path) -> RiskModel:
    """Load the trained ensemble, or fall back to the heuristic model (never fails startup)."""
    try:
        model = XGBoostRiskModel.load(model_dir)
    except FileNotFoundError as exc:
        logger.warning("no trained model found, running rules-only", extra={"detail": str(exc)})
        return HeuristicRiskModel()
    except Exception:
        logger.exception("failed to load the trained model, running rules-only")
        return HeuristicRiskModel()
    logger.info("model loaded", extra={"modelVersion": model.version, "modelDir": str(model_dir)})
    return model
