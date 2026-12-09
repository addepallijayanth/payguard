"""Feature computation: one pure function plus a thin async engine over a ``FeatureStore``.

Both the online scorer (``RedisFeatureStore``) and the offline training-data generator
(``InMemoryFeatureStore``) go through ``FeatureEngine``, so there is no training/serving skew.
"""

import math
from collections.abc import Mapping
from dataclasses import dataclass

import numpy as np

from app.features.definitions import (
    CHANNEL_RISK,
    FEATURE_INDEX,
    FEATURE_NAMES,
    IMPOSSIBLE_TRAVEL_WINDOW_MS,
    MERCHANT_RISK,
    MINOR_UNITS_PER_MAJOR,
    P2P_MERCHANT_RISK,
    ROUND_AMOUNT_MAJOR,
    UNKNOWN_CHANNEL_RISK,
    UNKNOWN_MERCHANT_RISK,
    UNUSUAL_HOUR_MIN_HISTORY,
    UNUSUAL_HOUR_SHARE,
)
from app.features.store import AccountState, CompletedPayment, FeatureStore, PaymentAttempt

_TWO_PI = 2.0 * math.pi


@dataclass(frozen=True, slots=True)
class FeatureVector:
    """The 18 model features in contract order."""

    values: tuple[float, ...]

    def __post_init__(self) -> None:
        if len(self.values) != len(FEATURE_NAMES):
            raise ValueError(f"expected {len(FEATURE_NAMES)} features, got {len(self.values)}")

    def __getitem__(self, name: str) -> float:
        return self.values[FEATURE_INDEX[name]]

    def as_dict(self) -> dict[str, float]:
        return dict(zip(FEATURE_NAMES, self.values, strict=True))

    def as_array(self) -> np.ndarray:
        return np.asarray(self.values, dtype=np.float32).reshape(1, -1)

    @classmethod
    def from_mapping(cls, mapping: Mapping[str, float]) -> "FeatureVector":
        return cls(tuple(float(mapping[name]) for name in FEATURE_NAMES))


def merchant_risk(merchant_category: str | None) -> float:
    if not merchant_category:
        return P2P_MERCHANT_RISK
    return MERCHANT_RISK.get(merchant_category, UNKNOWN_MERCHANT_RISK)


def build_features(attempt: PaymentAttempt, state: AccountState) -> FeatureVector:
    """Compute the feature vector for ``attempt`` given the account state *before* recording it."""
    pending = 0 if state.already_recorded else 1
    pending_amount = 0 if state.already_recorded else attempt.amount_minor
    amount_major = attempt.amount_minor / MINOR_UNITS_PER_MAJOR

    if state.completed_count > 0 and state.completed_amount_minor > 0:
        average_major = state.completed_amount_minor / state.completed_count / MINOR_UNITS_PER_MAJOR
        amount_to_avg_ratio = amount_major / average_major
    else:
        amount_to_avg_ratio = 1.0

    sum_1h_major = (state.amount_sum_1h_minor + pending_amount) / MINOR_UNITS_PER_MAJOR

    has_device = bool(attempt.device_id)
    has_country = bool(attempt.country)
    impossible_travel = (
        has_country
        and state.last_country is not None
        and state.last_country_at_ms is not None
        and state.last_country != attempt.country
        and abs(attempt.occurred_at_ms - state.last_country_at_ms) <= IMPOSSIBLE_TRAVEL_WINDOW_MS
    )

    hour = attempt.hour_utc
    angle = _TWO_PI * hour / 24.0
    unusual_hour = (
        state.completed_count >= UNUSUAL_HOUR_MIN_HISTORY
        and state.hour_count / state.completed_count < UNUSUAL_HOUR_SHARE
    )
    round_unit = ROUND_AMOUNT_MAJOR * MINOR_UNITS_PER_MAJOR

    return FeatureVector(
        (
            math.log1p(amount_major),
            amount_to_avg_ratio,
            float(state.attempts_1m + pending),
            float(state.attempts_1h + pending),
            float(state.attempts_24h + pending),
            math.log1p(sum_1h_major),
            0.0 if state.beneficiary_known else 1.0,
            1.0 if has_device and not state.device_known else 0.0,
            1.0 if has_country and not state.country_known else 0.0,
            1.0 if impossible_travel else 0.0,
            math.sin(angle),
            math.cos(angle),
            1.0 if unusual_hour else 0.0,
            merchant_risk(attempt.merchant_category),
            float(state.device_account_count),
            math.log1p(state.completed_count),
            CHANNEL_RISK.get(attempt.channel, UNKNOWN_CHANNEL_RISK),
            1.0 if attempt.amount_minor > 0 and attempt.amount_minor % round_unit == 0 else 0.0,
        )
    )


class FeatureEngine:
    """Reads state, computes features, and records attempts/completions through a store."""

    def __init__(self, store: FeatureStore) -> None:
        self._store = store

    @property
    def store(self) -> FeatureStore:
        return self._store

    async def compute(self, attempt: PaymentAttempt) -> FeatureVector:
        """Compute features without mutating state (safe for dry runs)."""
        state = await self._store.load_state(attempt)
        return build_features(attempt, state)

    async def record_attempt(self, attempt: PaymentAttempt, score: float | None = None) -> None:
        await self._store.record_attempt(attempt, score)

    async def record_completed(self, payment: CompletedPayment) -> bool:
        return await self._store.record_completed(payment)
