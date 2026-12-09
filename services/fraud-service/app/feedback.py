"""Analyst feedback loop: feature snapshots at scoring time, labels when a case is resolved.

``fraud:features:{paymentId}`` (30 days) holds the exact feature vector the model saw. When the
case-service publishes ``CaseResolved``, the snapshot and ``confirmedFraud`` label are appended
to the Redis stream ``fraud:labels``; ``training/export_feedback.py`` turns it into a CSV for
retraining, so labels are joined to *serving-time* features (no leakage, no skew).
"""

import json
from typing import Final

from redis.asyncio import Redis

from app.clock import format_instant, from_epoch_ms, utc_now
from app.drift import DRIFT_WINDOW_KEY, encode_vector
from app.features.engine import FeatureVector
from app.schemas import CaseResolved

FEATURES_TTL_S: Final = 30 * 86_400
LABELS_STREAM: Final = "fraud:labels"
LABELS_STREAM_MAXLEN: Final = 100_000


def features_key(payment_id: str) -> str:
    return f"fraud:features:{payment_id}"


class FeedbackStore:
    def __init__(self, redis: Redis, drift_window_size: int) -> None:
        self._redis = redis
        self._drift_window_size = drift_window_size

    async def save_scoring_snapshot(
        self,
        payment_id: str,
        features: FeatureVector,
        *,
        model_version: str,
        score: float,
        initiated_at_ms: int,
    ) -> None:
        """Persist the feature snapshot and push the vector onto the shared drift window."""
        snapshot = json.dumps(
            {
                "features": features.as_dict(),
                "modelVersion": model_version,
                "score": score,
                "initiatedAt": format_instant(from_epoch_ms(initiated_at_ms)),
            }
        )
        async with self._redis.pipeline(transaction=False) as pipe:
            pipe.set(features_key(payment_id), snapshot, ex=FEATURES_TTL_S)
            pipe.lpush(DRIFT_WINDOW_KEY, encode_vector(features.values))
            pipe.ltrim(DRIFT_WINDOW_KEY, 0, self._drift_window_size - 1)
            await pipe.execute()

    async def record_label(self, event: CaseResolved) -> bool:
        """Append a labelled example to ``fraud:labels``. False if no snapshot exists."""
        raw = await self._redis.get(features_key(event.payment_id))
        if raw is None:
            return False
        snapshot = json.loads(raw)
        await self._redis.xadd(
            LABELS_STREAM,
            {
                "paymentId": event.payment_id,
                "caseId": event.case_id,
                "label": "1" if event.confirmed_fraud else "0",
                "resolution": event.resolution,
                "decidedBy": event.decided_by,
                "features": json.dumps(snapshot["features"]),
                "modelVersion": str(snapshot.get("modelVersion", "")),
                "score": str(snapshot.get("score", "")),
                "initiatedAt": str(snapshot.get("initiatedAt", "")),
                "labelledAt": format_instant(utc_now()),
            },
            maxlen=LABELS_STREAM_MAXLEN,
            approximate=True,
        )
        return True
