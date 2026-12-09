"""End-to-end offline pipeline on a small dataset: generate -> train -> evaluate -> serve."""

import csv
import json
from pathlib import Path

import pytest

from app.features.definitions import FEATURE_NAMES
from app.features.engine import FeatureVector
from app.model.scorer import XGBoostRiskModel, load_risk_model
from app.schemas import Thresholds
from training import evaluate, generate_data, train

pytestmark = pytest.mark.slow


def test_generation_is_deterministic_for_a_seed(tmp_path: Path) -> None:
    first, second = tmp_path / "a.csv", tmp_path / "b.csv"
    arguments = ["--customers", "40", "--days", "20", "--seed", "7"]
    generate_data.main([*arguments, "--out", str(first)])
    generate_data.main([*arguments, "--out", str(second)])
    assert first.read_bytes() == second.read_bytes()

    with first.open(newline="", encoding="utf-8") as handle:
        rows = list(csv.DictReader(handle))
    assert list(rows[0])[-len(FEATURE_NAMES) :] == list(FEATURE_NAMES)
    fraud_rate = sum(int(row["label"]) for row in rows) / len(rows)
    assert 0.0 < fraud_rate < 0.1
    assert {row["scenario"] for row in rows if row["label"] == "1"} <= set(generate_data.SCENARIO_WEIGHTS)


def test_train_evaluate_and_serve(tmp_path: Path) -> None:
    data = tmp_path / "transactions.csv"
    generate_data.main(["--customers", "150", "--days", "30", "--seed", "11", "--fraud-rate", "0.04", "--out", str(data)])
    model_dir = tmp_path / "model"
    train.main(["--data", str(data), "--out", str(model_dir), "--rounds", "60", "--early-stopping", "15"])

    metadata = json.loads((model_dir / "metadata.json").read_text(encoding="utf-8"))
    assert metadata["version"].startswith("xgb-")
    assert metadata["features"] == list(FEATURE_NAMES)
    assert {"prAuc", "rocAuc", "precision", "recall", "f1", "threshold"} <= set(metadata["metrics"])
    assert set(metadata["referenceHistograms"]) == set(FEATURE_NAMES)
    assert metadata["anomaly"]["decisionMin"] < metadata["anomaly"]["decisionMax"]

    report_path = tmp_path / "reports" / "metrics.json"
    evaluate.main(["--data", str(data), "--model-dir", str(model_dir), "--out", str(report_path)])
    report = json.loads(report_path.read_text(encoding="utf-8"))
    assert report["modelVersion"] == metadata["version"]
    assert {"model", "system", "scenarios"} <= set(report)

    model = load_risk_model(model_dir)
    assert isinstance(model, XGBoostRiskModel)
    values = dict.fromkeys(FEATURE_NAMES, 0.0)
    values.update(velocity_1m=12.0, velocity_1h=14.0, device_account_count=6.0, merchant_risk=0.7, amount_log=1.0)
    output = model.predict(FeatureVector.from_mapping(values))
    assert 0.0 <= output.score <= 1.0
    assert set(output.contributions) == set(FEATURE_NAMES)
    info = model.model_info(Thresholds(review=0.3, decline=0.8))
    assert info.version == metadata["version"]
    assert info.training_rows == metadata["trainingRows"]
