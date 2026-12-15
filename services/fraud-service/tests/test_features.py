import math

import pytest

from app.features.definitions import FEATURE_NAMES
from app.features.engine import FeatureEngine
from factories import (
    AJIT_INR,
    GOOGLE_PLAY,
    HOUR,
    JYESTA_INR,
    MINUTE,
    ROHAN_INR,
    SANIDHYA_INR,
    SECOND,
    completed_from,
    make_attempt,
)

DAY = 24 * HOUR


async def score_and_record(engine: FeatureEngine, **kwargs: object) -> dict[str, float]:
    attempt = make_attempt(**kwargs)  # type: ignore[arg-type]
    features = await engine.compute(attempt)
    await engine.record_attempt(attempt)
    return features.as_dict()


async def test_cold_start_features(memory_engine: FeatureEngine) -> None:
    features = (await memory_engine.compute(make_attempt())).as_dict()
    assert list(features) == list(FEATURE_NAMES)
    assert features["amount_log"] == pytest.approx(math.log1p(1250.50))
    assert features["amount_to_avg_ratio"] == 1.0
    assert (features["velocity_1m"], features["velocity_1h"], features["velocity_24h"]) == (1.0, 1.0, 1.0)
    assert features["amount_sum_1h_log"] == pytest.approx(math.log1p(1250.50))
    assert features["is_new_beneficiary"] == 1.0
    assert features["is_new_device"] == 1.0
    assert features["is_new_country"] == 1.0
    assert features["impossible_travel"] == 0.0
    assert features["hour_sin"] == pytest.approx(math.sin(2 * math.pi * 10 / 24))
    assert features["hour_cos"] == pytest.approx(math.cos(2 * math.pi * 10 / 24))
    assert features["is_unusual_hour"] == 0.0
    assert features["merchant_risk"] == 0.05
    assert features["device_account_count"] == 1.0
    assert features["history_count_log"] == 0.0
    assert features["channel_risk"] == 0.3
    assert features["is_round_amount"] == 0.0


async def test_compute_alone_never_mutates_state(memory_engine: FeatureEngine) -> None:
    attempt = make_attempt()
    for _ in range(3):
        features = await memory_engine.compute(attempt)
    assert features["velocity_1m"] == 1.0
    assert features["device_account_count"] == 1.0


async def test_velocity_windows_and_hourly_sum(memory_engine: FeatureEngine) -> None:
    for index in range(6):
        features = await score_and_record(memory_engine, offset_ms=index * 5 * SECOND)
    assert features["velocity_1m"] == 6.0

    # 70 s after the first payment: the 1-minute window (10 s, 70 s] holds 3 earlier payments.
    later = await score_and_record(memory_engine, offset_ms=70 * SECOND)
    assert later["velocity_1m"] == 4.0
    assert later["velocity_1h"] == 7.0
    assert later["amount_sum_1h_log"] == pytest.approx(math.log1p(7 * 1250.50))

    next_day = await score_and_record(memory_engine, offset_ms=DAY + 2 * MINUTE)
    assert (next_day["velocity_1m"], next_day["velocity_1h"]) == (1.0, 1.0)
    assert next_day["velocity_24h"] == 1.0  # entries older than 24 h were trimmed


async def test_rescoring_the_same_payment_does_not_double_count(memory_engine: FeatureEngine) -> None:
    attempt = make_attempt()
    await memory_engine.compute(attempt)
    await memory_engine.record_attempt(attempt)
    again = await memory_engine.compute(attempt)
    assert again["velocity_1m"] == 1.0
    assert again["amount_sum_1h_log"] == pytest.approx(math.log1p(1250.50))


async def test_profile_and_trust_update_only_on_completion(memory_engine: FeatureEngine) -> None:
    first = make_attempt()
    await memory_engine.compute(first)
    await memory_engine.record_attempt(first)

    pending = await memory_engine.compute(make_attempt(offset_ms=10 * MINUTE))
    assert (pending["is_new_device"], pending["is_new_beneficiary"], pending["is_new_country"]) == (1.0, 1.0, 1.0)

    assert await memory_engine.record_completed(completed_from(first)) is True
    assert await memory_engine.record_completed(completed_from(first)) is False  # idempotent per payment

    known = await memory_engine.compute(make_attempt(offset_ms=20 * MINUTE))
    assert (known["is_new_device"], known["is_new_beneficiary"], known["is_new_country"]) == (0.0, 0.0, 0.0)
    assert known["history_count_log"] == pytest.approx(math.log1p(1))
    assert known["amount_to_avg_ratio"] == pytest.approx(1.0)

    large = await memory_engine.compute(make_attempt(offset_ms=30 * MINUTE, amount_minor=125_050 * 12))
    assert large["amount_to_avg_ratio"] == pytest.approx(12.0)

    elsewhere = await memory_engine.compute(make_attempt(offset_ms=40 * MINUTE, device_id="dev-new", country="AE"))
    assert (elsewhere["is_new_device"], elsewhere["is_new_country"]) == (1.0, 1.0)


async def test_impossible_travel(memory_engine: FeatureEngine) -> None:
    await score_and_record(memory_engine, country="IN")
    assert (await score_and_record(memory_engine, offset_ms=30 * MINUTE, country="GB"))["impossible_travel"] == 1.0
    assert (await score_and_record(memory_engine, offset_ms=45 * MINUTE, country="GB"))["impossible_travel"] == 0.0
    assert (await score_and_record(memory_engine, offset_ms=106 * MINUTE, country="IN"))["impossible_travel"] == 0.0
    assert (await score_and_record(memory_engine, offset_ms=110 * MINUTE, country=None))["impossible_travel"] == 0.0


async def test_device_shared_across_accounts(memory_engine: FeatureEngine) -> None:
    counts = []
    for account in (SANIDHYA_INR, AJIT_INR, JYESTA_INR, ROHAN_INR):
        features = await score_and_record(memory_engine, from_account_id=account, device_id="mule-dev")
        counts.append(features["device_account_count"])
    assert counts == [1.0, 2.0, 3.0, 4.0]
    repeat = await score_and_record(memory_engine, offset_ms=MINUTE, from_account_id=SANIDHYA_INR, device_id="mule-dev")
    assert repeat["device_account_count"] == 4.0
    without_device = await memory_engine.compute(make_attempt(device_id=None))
    assert without_device["device_account_count"] == 0.0
    assert without_device["is_new_device"] == 0.0


async def test_unusual_hour_needs_ten_completed_payments(memory_engine: FeatureEngine) -> None:
    for day in range(12):
        attempt = make_attempt(offset_ms=day * DAY)  # always 10:00 UTC
        await memory_engine.record_attempt(attempt)
        await memory_engine.record_completed(completed_from(attempt))
        if day == 8:  # nine payments of history so far: not enough to judge
            assert (await memory_engine.compute(make_attempt(offset_ms=day * DAY - 7 * HOUR)))["is_unusual_hour"] == 0.0
    night = await memory_engine.compute(make_attempt(offset_ms=12 * DAY - 7 * HOUR))  # 03:00 UTC
    usual = await memory_engine.compute(make_attempt(offset_ms=12 * DAY))
    assert night["is_unusual_hour"] == 1.0
    assert usual["is_unusual_hour"] == 0.0


@pytest.mark.parametrize(
    ("overrides", "feature", "expected"),
    [
        ({"amount_minor": 4_900_000}, "is_round_amount", 1.0),
        ({"amount_minor": 4_950_000}, "is_round_amount", 0.0),
        ({"merchant_category": None}, "merchant_risk", 0.15),
        ({"merchant_category": "1234"}, "merchant_risk", 0.30),
        ({"merchant_category": "6051"}, "merchant_risk", 0.90),
        ({"channel": "API"}, "channel_risk", 0.6),
        ({"channel": "MOBILE"}, "channel_risk", 0.2),
    ],
)
async def test_static_features(
    memory_engine: FeatureEngine, overrides: dict[str, object], feature: str, expected: float
) -> None:
    features = await memory_engine.compute(make_attempt(**overrides))  # type: ignore[arg-type]
    assert features[feature] == pytest.approx(expected)


async def test_redis_and_memory_stores_are_equivalent(memory_engine: FeatureEngine, redis_engine: FeatureEngine) -> None:
    """The same event sequence must produce identical vectors (training/serving parity)."""
    script = [
        (make_attempt(0), True),
        (make_attempt(20 * SECOND), True),
        (make_attempt(40 * SECOND, to_account_id=AJIT_INR, merchant_category=None), False),
        (make_attempt(50 * SECOND, from_account_id=JYESTA_INR, device_id="dev-sanidhya-1"), True),
        (make_attempt(55 * SECOND, country="GB", device_id="dev-x", ip_address="77.1.2.3"), False),
        (make_attempt(2 * HOUR, amount_minor=3_000_000, to_account_id=GOOGLE_PLAY, merchant_category="5815"), True),
        (make_attempt(3 * HOUR, channel="API", amount_minor=10_000_000), False),
        (make_attempt(DAY + HOUR), True),
    ]
    for attempt, completes in script:
        expected = await memory_engine.compute(attempt)
        actual = await redis_engine.compute(attempt)
        assert actual.values == pytest.approx(expected.values), attempt
        await memory_engine.record_attempt(attempt, 0.42)
        await redis_engine.record_attempt(attempt, 0.42)
        if completes:
            assert await memory_engine.record_completed(completed_from(attempt)) is True
            assert await redis_engine.record_completed(completed_from(attempt)) is True

    memory_store, redis_store = memory_engine.store, redis_engine.store
    assert await memory_store.devices_of(SANIDHYA_INR) == await redis_store.devices_of(SANIDHYA_INR) == {"dev-sanidhya-1", "dev-x"}
    assert await memory_store.ips_of(SANIDHYA_INR) == await redis_store.ips_of(SANIDHYA_INR)
    assert await memory_store.accounts_on_device("dev-sanidhya-1") == {SANIDHYA_INR, JYESTA_INR}
    assert await redis_store.accounts_on_device("dev-sanidhya-1") == {SANIDHYA_INR, JYESTA_INR}
    assert await memory_store.last_scores([SANIDHYA_INR, AJIT_INR]) == {SANIDHYA_INR: 0.42}
    assert await redis_store.last_scores([SANIDHYA_INR, AJIT_INR]) == {SANIDHYA_INR: 0.42}
