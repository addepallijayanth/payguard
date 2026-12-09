"""Feature drift monitoring with the Population Stability Index (PSI).

Every scored feature vector is pushed onto a capped Redis list shared by all instances; every
``interval`` seconds each instance computes PSI per feature against the reference histograms
stored in the model metadata and exports ``fraud_feature_psi{feature}``. The binning helpers
are reused by training so reference and live histograms are bucketed identically.
"""

import asyncio
import logging
from collections.abc import Mapping, Sequence
from typing import Final

import numpy as np
from redis.asyncio import Redis
from redis.exceptions import RedisError

from app.clock import utc_now
from app.features.definitions import FEATURE_NAMES
from app.metrics import FEATURE_PSI
from app.schemas import DriftReport, DriftStatus, FeatureDrift

logger = logging.getLogger(__name__)

DRIFT_WINDOW_KEY: Final = "fraud:drift:window"
PSI_WARN: Final = 0.10
PSI_ALERT: Final = 0.25
_EPSILON: Final = 1e-4


def encode_vector(values: Sequence[float]) -> str:
    return ",".join(f"{value:.6g}" for value in values)


def decode_vector(text: str) -> list[float]:
    return [float(part) for part in text.split(",")]


def bucket_proportions(values: np.ndarray, edges: Sequence[float]) -> np.ndarray:
    """Share of ``values`` per bucket; buckets are (-inf, e1], (e1, e2], ..., (ek, inf)."""
    indices = np.searchsorted(np.asarray(edges, dtype=np.float64), values, side="left")
    counts = np.bincount(indices, minlength=len(edges) + 1).astype(np.float64)
    return counts / max(len(values), 1)


def population_stability_index(expected: Sequence[float], actual: Sequence[float]) -> float:
    e = np.clip(np.asarray(expected, dtype=np.float64), _EPSILON, None)
    a = np.clip(np.asarray(actual, dtype=np.float64), _EPSILON, None)
    return float(np.sum((a - e) * np.log(a / e)))


def psi_status(psi: float) -> DriftStatus:
    if psi < PSI_WARN:
        return "OK"
    if psi < PSI_ALERT:
        return "WARN"
    return "ALERT"


def reference_histograms(matrix: np.ndarray, bins: int = 10) -> dict[str, dict[str, list[float]]]:
    """Quantile-binned reference distribution per feature (computed on training data)."""
    histograms: dict[str, dict[str, list[float]]] = {}
    quantiles = np.linspace(0.0, 1.0, bins + 1)[1:-1]
    for index, name in enumerate(FEATURE_NAMES):
        column = matrix[:, index].astype(np.float64)
        edges = np.unique(np.quantile(column, quantiles)).tolist()
        histograms[name] = {
            "edges": [float(edge) for edge in edges],
            "proportions": [float(share) for share in bucket_proportions(column, edges)],
        }
    return histograms


def compute_drift(
    vectors: np.ndarray, reference: Mapping[str, Mapping[str, Sequence[float]]]
) -> list[FeatureDrift]:
    drifts: list[FeatureDrift] = []
    for index, name in enumerate(FEATURE_NAMES):
        histogram = reference.get(name)
        if histogram is None:
            continue
        actual = bucket_proportions(vectors[:, index], histogram["edges"])
        psi = round(population_stability_index(histogram["proportions"], actual), 4)
        drifts.append(FeatureDrift(feature=name, psi=psi, status=psi_status(psi)))
    return drifts


class DriftMonitor:
    def __init__(
        self,
        redis: Redis,
        reference: Mapping[str, Mapping[str, Sequence[float]]] | None,
        *,
        min_samples: int,
        interval_seconds: float,
    ) -> None:
        self._redis = redis
        self._reference = reference
        self._min_samples = min_samples
        self._interval = interval_seconds
        self._latest: DriftReport | None = None

    @property
    def latest(self) -> DriftReport | None:
        return self._latest

    async def compute(self) -> DriftReport:
        raw = await self._redis.lrange(DRIFT_WINDOW_KEY, 0, -1)
        rows = [vector for vector in (decode_vector(item) for item in raw) if len(vector) == len(FEATURE_NAMES)]
        features: list[FeatureDrift] = []
        if self._reference and len(rows) >= self._min_samples:
            features = compute_drift(np.asarray(rows, dtype=np.float64), self._reference)
            for drift in features:
                FEATURE_PSI.labels(feature=drift.feature).set(drift.psi)
        report = DriftReport(computed_at=utc_now(), sample_size=len(rows), features=features)
        self._latest = report
        return report

    async def run(self, stop: asyncio.Event) -> None:
        while not stop.is_set():
            try:
                await self.compute()
            except RedisError as exc:
                logger.warning("drift computation failed", extra={"error": str(exc)})
            try:
                await asyncio.wait_for(stop.wait(), timeout=self._interval)
            except TimeoutError:
                continue
