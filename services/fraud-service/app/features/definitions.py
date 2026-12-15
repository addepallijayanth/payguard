"""Feature constants (contracts section 9 and the merchant-risk table in section 5).

These values are part of the model's definition: changing them changes the model inputs,
so they live in code (versioned with the model), not in runtime-editable config.
"""

from typing import Final

FEATURE_NAMES: Final[tuple[str, ...]] = (
    "amount_log",
    "amount_to_avg_ratio",
    "velocity_1m",
    "velocity_1h",
    "velocity_24h",
    "amount_sum_1h_log",
    "is_new_beneficiary",
    "is_new_device",
    "is_new_country",
    "impossible_travel",
    "hour_sin",
    "hour_cos",
    "is_unusual_hour",
    "merchant_risk",
    "device_account_count",
    "history_count_log",
    "channel_risk",
    "is_round_amount",
)
FEATURE_INDEX: Final[dict[str, int]] = {name: index for index, name in enumerate(FEATURE_NAMES)}

MERCHANT_RISK: Final[dict[str, float]] = {
    "5411": 0.05,
    "5814": 0.05,
    "4900": 0.02,
    "4899": 0.05,
    "5691": 0.10,
    "5977": 0.10,
    "5734": 0.20,
    "7011": 0.25,
    "4511": 0.30,
    "5732": 0.35,
    "5944": 0.60,
    "5815": 0.70,
    "7995": 0.85,
    "6051": 0.90,
}
P2P_MERCHANT_RISK: Final = 0.15  # no merchant category: person-to-person transfer
UNKNOWN_MERCHANT_RISK: Final = 0.30  # merchant category without a configured risk

MERCHANT_CATEGORY_NAMES: Final[dict[str, str]] = {
    "5411": "Grocery",
    "5814": "Cafe / fast food",
    "4900": "Utilities",
    "4899": "Streaming media",
    "5691": "Clothing",
    "5977": "Cosmetics",
    "5734": "Software",
    "7011": "Hotels / lodging",
    "4511": "Airline",
    "5732": "Electronics",
    "5944": "Jewellery",
    "5815": "Digital goods / gift cards",
    "7995": "Gambling",
    "6051": "Crypto / quasi-cash",
}

CHANNEL_RISK: Final[dict[str, float]] = {"WEB": 0.3, "MOBILE": 0.2, "API": 0.6, "CARD": 0.4}
UNKNOWN_CHANNEL_RISK: Final = 0.5

MINOR_UNITS_PER_MAJOR: Final = 100  # INR, USD, EUR and GBP all have exponent 2
ROUND_AMOUNT_MAJOR: Final = 1_000

WINDOW_1M_MS: Final = 60_000
WINDOW_1H_MS: Final = 3_600_000
WINDOW_24H_MS: Final = 86_400_000
IMPOSSIBLE_TRAVEL_WINDOW_MS: Final = 3_600_000

UNUSUAL_HOUR_SHARE: Final = 0.05
UNUSUAL_HOUR_MIN_HISTORY: Final = 10
