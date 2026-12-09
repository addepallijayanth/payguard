"""CSV schema and loading shared by the generator, trainer, evaluator and feedback exporter."""

import csv
import math
from collections.abc import Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Final

import numpy as np

from app.clock import parse_instant, to_epoch_ms
from app.features.definitions import FEATURE_INDEX, FEATURE_NAMES, MINOR_UNITS_PER_MAJOR

CONTEXT_COLUMNS: Final = (
    "timestamp",
    "payment_id",
    "customer_id",
    "from_account_id",
    "to_account_id",
    "amount_major",
    "currency",
    "channel",
    "merchant_category",
    "device_id",
    "ip_address",
    "country",
)
LABEL_COLUMNS: Final = ("scenario", "label")
CSV_COLUMNS: Final = CONTEXT_COLUMNS + LABEL_COLUMNS + FEATURE_NAMES


@dataclass(frozen=True, slots=True)
class Dataset:
    """Rows sorted by time. Context columns are kept only where rules evaluation needs them."""

    features: np.ndarray  # (n, 18) float64
    labels: np.ndarray  # (n,) int8
    timestamps_ms: np.ndarray  # (n,) int64
    scenarios: np.ndarray  # (n,) str
    amount_minor: np.ndarray  # (n,) int64
    countries: np.ndarray  # (n,) str ("" when unknown)
    channels: np.ndarray  # (n,) str
    merchant_categories: np.ndarray  # (n,) str ("" for person-to-person)

    def __len__(self) -> int:
        return int(self.labels.shape[0])

    def subset(self, mask_or_slice: np.ndarray | slice) -> "Dataset":
        return Dataset(
            features=self.features[mask_or_slice],
            labels=self.labels[mask_or_slice],
            timestamps_ms=self.timestamps_ms[mask_or_slice],
            scenarios=self.scenarios[mask_or_slice],
            amount_minor=self.amount_minor[mask_or_slice],
            countries=self.countries[mask_or_slice],
            channels=self.channels[mask_or_slice],
            merchant_categories=self.merchant_categories[mask_or_slice],
        )


def _amount_minor(row: dict[str, str], amount_log: float) -> int:
    raw = row.get("amount_major") or ""
    major = float(raw) if raw else math.expm1(amount_log)
    return round(major * MINOR_UNITS_PER_MAJOR)


def load_datasets(paths: Sequence[Path]) -> Dataset:
    """Load and concatenate CSVs (synthetic and/or exported feedback), sorted by timestamp."""
    features: list[list[float]] = []
    labels: list[int] = []
    timestamps: list[int] = []
    scenarios: list[str] = []
    amounts: list[int] = []
    countries: list[str] = []
    channels: list[str] = []
    categories: list[str] = []
    amount_log_index = FEATURE_INDEX["amount_log"]
    for path in paths:
        with path.open(newline="", encoding="utf-8") as handle:
            for row in csv.DictReader(handle):
                vector = [float(row[name]) for name in FEATURE_NAMES]
                features.append(vector)
                labels.append(int(row["label"]))
                timestamps.append(to_epoch_ms(parse_instant(row["timestamp"])))
                scenarios.append(row.get("scenario") or "unknown")
                amounts.append(_amount_minor(row, vector[amount_log_index]))
                countries.append(row.get("country") or "")
                channels.append(row.get("channel") or "WEB")
                categories.append(row.get("merchant_category") or "")
    if not labels:
        raise ValueError("no rows found in the training data")
    order = np.argsort(np.asarray(timestamps, dtype=np.int64), kind="stable")
    return Dataset(
        features=np.asarray(features, dtype=np.float64)[order],
        labels=np.asarray(labels, dtype=np.int8)[order],
        timestamps_ms=np.asarray(timestamps, dtype=np.int64)[order],
        scenarios=np.asarray(scenarios, dtype=object)[order],
        amount_minor=np.asarray(amounts, dtype=np.int64)[order],
        countries=np.asarray(countries, dtype=object)[order],
        channels=np.asarray(channels, dtype=object)[order],
        merchant_categories=np.asarray(categories, dtype=object)[order],
    )


def time_split(count: int, valid_fraction: float, test_fraction: float) -> tuple[int, int]:
    """Index boundaries (train_end, valid_end) for a chronological train/validation/test split."""
    if not 0 < valid_fraction < 1 or not 0 < test_fraction < 1 or valid_fraction + test_fraction >= 1:
        raise ValueError("fractions must be in (0, 1) and sum to less than 1")
    train_end = int(count * (1.0 - valid_fraction - test_fraction))
    valid_end = int(count * (1.0 - test_fraction))
    return train_end, valid_end
