from typing import Any

import numpy as np
import pytest

from app.drift import (
    DRIFT_WINDOW_KEY,
    DriftMonitor,
    bucket_proportions,
    encode_vector,
    population_stability_index,
    psi_status,
    reference_histograms,
)
from app.features.definitions import FEATURE_NAMES


def test_bucket_proportions_use_right_closed_bins() -> None:
    shares = bucket_proportions(np.array([0.0, 1.0, 1.5, 2.0, 9.0]), [1.0, 2.0])
    assert shares.tolist() == pytest.approx([0.4, 0.4, 0.2])


def test_psi_is_zero_for_identical_and_large_for_shifted_distributions() -> None:
    assert population_stability_index([0.5, 0.5], [0.5, 0.5]) == pytest.approx(0.0)
    assert population_stability_index([0.9, 0.1], [0.1, 0.9]) > 0.25


@pytest.mark.parametrize(("psi", "status"), [(0.0, "OK"), (0.099, "OK"), (0.1, "WARN"), (0.24, "WARN"), (0.25, "ALERT")])
def test_psi_status_bands(psi: float, status: str) -> None:
    assert psi_status(psi) == status


def test_reference_histograms_cover_every_feature() -> None:
    rng = np.random.default_rng(7)
    matrix = rng.normal(size=(1000, len(FEATURE_NAMES)))
    matrix[:, 6] = rng.integers(0, 2, size=1000)  # a binary feature collapses to few bins
    histograms = reference_histograms(matrix)
    assert list(histograms) == list(FEATURE_NAMES)
    for histogram in histograms.values():
        assert len(histogram["proportions"]) == len(histogram["edges"]) + 1
        assert sum(histogram["proportions"]) == pytest.approx(1.0)


async def test_monitor_reports_drift_from_the_shared_window(redis: Any) -> None:
    rng = np.random.default_rng(1)
    reference_data = rng.normal(size=(2000, len(FEATURE_NAMES)))
    monitor = DriftMonitor(redis, reference_histograms(reference_data), min_samples=50, interval_seconds=60)

    empty = await monitor.compute()
    assert (empty.sample_size, empty.features) == (0, [])

    shifted = rng.normal(loc=3.0, size=(200, len(FEATURE_NAMES)))
    for row in shifted:
        await redis.lpush(DRIFT_WINDOW_KEY, encode_vector(row.tolist()))
    report = await monitor.compute()
    assert report.sample_size == 200
    assert [drift.feature for drift in report.features] == list(FEATURE_NAMES)
    assert all(drift.status == "ALERT" for drift in report.features)
    assert monitor.latest is report


async def test_monitor_without_reference_reports_sample_size_only(redis: Any) -> None:
    await redis.lpush(DRIFT_WINDOW_KEY, encode_vector([0.0] * len(FEATURE_NAMES)))
    report = await DriftMonitor(redis, None, min_samples=1, interval_seconds=60).compute()
    assert (report.sample_size, report.features) == (1, [])
