import math

import pytest

from app.features.definitions import FEATURE_NAMES
from app.features.engine import FeatureVector
from app.model.explain import describe, model_reasons, rule_reasons
from app.model.scorer import HeuristicRiskModel
from app.rules.engine import RuleHit
from app.schemas import RuleAction
from factories import make_attempt


def vector(**values: float) -> FeatureVector:
    base = dict.fromkeys(FEATURE_NAMES, 0.0)
    base.update(amount_to_avg_ratio=1.0, history_count_log=math.log1p(20))
    base.update(values)
    return FeatureVector.from_mapping(base)


@pytest.mark.parametrize(
    ("code", "values", "expected"),
    [
        ("velocity_1m", {"velocity_1m": 6.0}, "6 payments in the last minute"),
        ("velocity_1m", {"velocity_1m": 1.0}, "1 payment in the last minute"),
        ("velocity_1h", {"velocity_1h": 14.0}, "14 payments in the last hour"),
        ("amount_to_avg_ratio", {"amount_to_avg_ratio": 12.43}, "Amount is 12.4× the customer's average"),
        ("is_new_device", {"is_new_device": 1.0}, "Payment from a new device"),
        ("is_new_beneficiary", {"is_new_beneficiary": 1.0}, "First payment to this beneficiary"),
        ("device_account_count", {"device_account_count": 5.0}, "Device shared by 5 accounts"),
        ("impossible_travel", {"impossible_travel": 1.0}, "impossible travel"),
        ("is_round_amount", {"is_round_amount": 1.0}, "structuring"),
        ("history_count_log", {"history_count_log": math.log1p(3)}, "Only 3 completed payments on record"),
        ("merchant_risk", {"merchant_risk": 0.05}, "Merchant category: Grocery (MCC 5411)"),
        ("hour_of_day", {}, "Payment at 10:00 UTC"),
    ],
)
def test_descriptions(code: str, values: dict[str, float], expected: str) -> None:
    assert expected in describe(code, vector(**values), make_attempt())


def test_ratio_without_history_is_explained_honestly() -> None:
    text = describe("amount_to_avg_ratio", vector(history_count_log=0.0), make_attempt())
    assert text == "No completed payments to compare the amount against"


def test_high_risk_merchant_and_p2p() -> None:
    gambling = make_attempt(merchant_category="7995")
    assert describe("merchant_risk", vector(merchant_risk=0.85), gambling).startswith("High-risk merchant category: Gambling")
    assert describe("merchant_risk", vector(merchant_risk=0.15), make_attempt(merchant_category=None)) == (
        "Person-to-person transfer"
    )


def test_model_reasons_rank_top_three_positive_contributions_and_merge_hour() -> None:
    contributions = dict.fromkeys(FEATURE_NAMES, 0.0)
    contributions.update(
        velocity_1m=1.3, is_new_device=0.9, hour_sin=0.3, hour_cos=0.35, amount_log=-2.0, channel_risk=0.1
    )
    reasons = model_reasons(contributions, vector(velocity_1m=7.0, is_new_device=1.0), make_attempt())
    assert [reason.code for reason in reasons] == ["velocity_1m", "is_new_device", "hour_of_day"]
    assert reasons[0].description == "7 payments in the last minute"
    assert reasons[2].contribution == pytest.approx(0.65)


def test_negative_or_tiny_contributions_are_not_reasons() -> None:
    contributions = dict.fromkeys(FEATURE_NAMES, -0.5)
    contributions["channel_risk"] = 0.001
    assert model_reasons(contributions, vector(), make_attempt()) == []


def test_rule_reasons_have_full_contribution() -> None:
    reasons = rule_reasons([RuleHit("VELOCITY_BURST", "More than 5 payments", RuleAction.REVIEW)])
    assert reasons[0].model_dump() == {
        "code": "VELOCITY_BURST",
        "description": "More than 5 payments",
        "contribution": 1.0,
    }


def test_heuristic_model_is_transparent() -> None:
    model = HeuristicRiskModel()
    calm = model.predict(vector())
    risky = model.predict(vector(velocity_1m=8.0, impossible_travel=1.0, device_account_count=5.0))
    assert calm.score == 0.0
    assert risky.score > 0.8
    assert risky.contributions["impossible_travel"] == pytest.approx(0.6)
    assert model.version == "rules-only"
