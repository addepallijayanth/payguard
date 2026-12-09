"""Turn model contributions (TreeSHAP log-odds) and rule hits into plain-English reasons."""

import math
from collections.abc import Iterable, Mapping
from typing import Final

from app.features.definitions import MERCHANT_CATEGORY_NAMES, MINOR_UNITS_PER_MAJOR
from app.features.engine import FeatureVector
from app.features.store import PaymentAttempt
from app.rules.engine import RuleHit
from app.schemas import Reason

MAX_MODEL_REASONS: Final = 3
MIN_CONTRIBUTION: Final = 0.005
RULE_CONTRIBUTION: Final = 1.0
HOUR_OF_DAY: Final = "hour_of_day"  # hour_sin + hour_cos are one cyclical signal


def _money(amount_major: float, currency: str) -> str:
    return f"{currency} {amount_major:,.2f}"


def _plural(count: int, noun: str) -> str:
    return f"{count} {noun}{'' if count == 1 else 's'}"


def describe(code: str, features: FeatureVector, attempt: PaymentAttempt) -> str:
    """Plain-English description of one feature's value for this payment."""
    amount = attempt.amount_minor / MINOR_UNITS_PER_MAJOR
    hour = attempt.hour_utc
    match code:
        case "amount_log":
            if amount < 100:
                return f"Very small amount ({_money(amount, attempt.currency)}), typical of card testing"
            return f"High amount ({_money(amount, attempt.currency)})"
        case "amount_to_avg_ratio":
            if features["history_count_log"] == 0:
                return "No completed payments to compare the amount against"
            return f"Amount is {features['amount_to_avg_ratio']:.1f}× the customer's average"
        case "velocity_1m":
            return f"{_plural(int(features['velocity_1m']), 'payment')} in the last minute"
        case "velocity_1h":
            return f"{_plural(int(features['velocity_1h']), 'payment')} in the last hour"
        case "velocity_24h":
            return f"{_plural(int(features['velocity_24h']), 'payment')} in the last 24 hours"
        case "amount_sum_1h_log":
            total = math.expm1(features["amount_sum_1h_log"])
            return f"{_money(total, attempt.currency)} sent in the last hour"
        case "is_new_beneficiary":
            if features["is_new_beneficiary"]:
                return "First payment to this beneficiary"
            return "Payment to a previously paid beneficiary"
        case "is_new_device":
            return "Payment from a new device" if features["is_new_device"] else "Payment from a known device"
        case "is_new_country":
            if features["is_new_country"]:
                return f"First payment from country {attempt.country}"
            return "Payment from a previously used country"
        case "impossible_travel":
            if features["impossible_travel"]:
                return "Country changed within an hour of the previous payment (impossible travel)"
            return "No travel anomaly"
        case "hour_sin" | "hour_cos" | "hour_of_day":
            return f"Payment at {hour:02d}:00 UTC"
        case "is_unusual_hour":
            if features["is_unusual_hour"]:
                return f"Unusual hour for this customer ({hour:02d}:00 UTC)"
            return f"Usual hour for this customer ({hour:02d}:00 UTC)"
        case "merchant_risk":
            mcc = attempt.merchant_category
            if not mcc:
                return "Person-to-person transfer"
            name = MERCHANT_CATEGORY_NAMES.get(mcc, "Uncategorised")
            prefix = "High-risk merchant category" if features["merchant_risk"] >= 0.5 else "Merchant category"
            return f"{prefix}: {name} (MCC {mcc})"
        case "device_account_count":
            count = int(features["device_account_count"])
            if count >= 2:
                return f"Device shared by {count} accounts"
            if count == 1:
                return "Device used by this account only"
            return "No device fingerprint supplied"
        case "history_count_log":
            count = round(math.expm1(features["history_count_log"]))
            if count == 0:
                return "No completed payment history"
            if count < 10:
                return f"Only {_plural(count, 'completed payment')} on record"
            return f"{count} completed payments on record"
        case "channel_risk":
            return f"Payment via the {attempt.channel} channel"
        case "is_round_amount":
            if features["is_round_amount"]:
                return "Round amount (multiple of 1,000), a structuring pattern"
            return "Non-round amount"
        case _:
            return code.replace("_", " ").capitalize()


def model_reasons(
    contributions: Mapping[str, float],
    features: FeatureVector,
    attempt: PaymentAttempt,
    limit: int = MAX_MODEL_REASONS,
) -> list[Reason]:
    """Top positive contributions rendered as reasons (hour_sin/hour_cos merged)."""
    merged = dict(contributions)
    if "hour_sin" in merged or "hour_cos" in merged:
        merged[HOUR_OF_DAY] = merged.pop("hour_sin", 0.0) + merged.pop("hour_cos", 0.0)
    ranked = sorted(
        ((code, value) for code, value in merged.items() if value > MIN_CONTRIBUTION),
        key=lambda item: item[1],
        reverse=True,
    )[:limit]
    return [
        Reason(code=code, description=describe(code, features, attempt), contribution=round(value, 4))
        for code, value in ranked
    ]


def rule_reasons(hits: Iterable[RuleHit]) -> list[Reason]:
    return [Reason(code=hit.rule_id, description=hit.description, contribution=RULE_CONTRIBUTION) for hit in hits]
