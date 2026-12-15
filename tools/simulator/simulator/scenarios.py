"""Traffic scenarios mirroring the fraud-service training scenarios (pure, seedable, testable).

Each plan is a list of payments with relative delays. Device, IP, country, amount, payee and channel
patterns follow ``services/fraud-service/training/generate_data.py`` so live traffic exercises the
same signals the model learned (velocity bursts, new devices, shared devices, impossible travel,
round amounts, high-risk merchants) plus blocked-country cases for the rules.
"""

import hashlib
import math
import random
from collections.abc import Callable
from dataclasses import dataclass, field
from decimal import ROUND_HALF_UP, Decimal
from typing import Any, Final

from simulator.directory import Account, Directory

FRAUD_SCENARIOS: Final = (
    "card_testing",
    "account_takeover",
    "mule_ring",
    "impossible_travel",
    "structuring",
    "high_risk_merchant",
    "blocked_country",
)
SCENARIOS: Final = ("normal", *FRAUD_SCENARIOS)
SCENARIO_CHOICES: Final = ("mixed", *SCENARIOS)

FRAUD_WEIGHTS: Final = {
    "card_testing": 0.22,
    "account_takeover": 0.20,
    "mule_ring": 0.12,
    "impossible_travel": 0.12,
    "structuring": 0.10,
    "high_risk_merchant": 0.14,
    "blocked_country": 0.10,
}
# Average number of fraudulent payments per scenario run (used to hit --fraud-rate in mixed mode).
EXPECTED_FRAUD_PAYMENTS: Final = {
    "card_testing": 9.0,
    "account_takeover": 1.5,
    "mule_ring": 5.0,
    "impossible_travel": 1.0,
    "structuring": 4.0,
    "high_risk_merchant": 4.0,
    "blocked_country": 1.0,
}
HOME_COUNTRY: Final = "IN"
BLOCKED_COUNTRIES: Final = ("KP", "IR", "SY", "CU")
TRAVEL_COUNTRIES: Final = ("GB", "US", "SG", "AE")
FRAUD_COUNTRIES: Final = ("NG", "RU", "RO", "BR", "VN")
# Everyday categories and how amounts scale relative to a persona's median spend.
EVERYDAY: Final = {
    "5411": 1.0,
    "5814": 0.3,
    "4900": 1.8,
    "4899": 0.5,
    "5734": 1.2,
    "5732": 4.0,
    "5691": 1.5,
    "5977": 0.8,
    "7011": 5.0,
}
EVERYDAY_WEIGHTS: Final = {
    "5411": 0.30,
    "5814": 0.27,
    "4900": 0.08,
    "4899": 0.08,
    "5734": 0.05,
    "5732": 0.05,
    "5691": 0.08,
    "5977": 0.06,
    "7011": 0.03,
}
DESCRIPTIONS: Final = {
    "5411": "Groceries",
    "5814": "Food delivery",
    "4900": "Electricity bill",
    "4899": "Streaming subscription",
    "5734": "Software",
    "5732": "Electronics",
    "5691": "Clothes",
    "5977": "Beauty products",
    "7011": "Hotel stay",
    "5815": "Gift card",
    "7995": "Casino wallet top-up",
    "6051": "Crypto purchase",
}


def money(value: float) -> str:
    """Decimal string with two places, as the API expects (never a float)."""
    return str(Decimal(str(value)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP))


@dataclass(frozen=True, slots=True)
class PlannedPayment:
    username: str
    from_account_id: str
    to_account_id: str
    amount: str
    currency: str
    channel: str
    device_id: str
    ip_address: str
    country: str
    description: str
    scenario: str
    delay_s: float = 0.0

    def request_body(self) -> dict[str, Any]:
        """``CreatePaymentRequest`` (contracts section 6.1)."""
        return {
            "fromAccountId": self.from_account_id,
            "toAccountId": self.to_account_id,
            "amount": self.amount,
            "currency": self.currency,
            "description": self.description,
            "channel": self.channel,
            "deviceId": self.device_id,
            "ipAddress": self.ip_address,
            "country": self.country,
        }


@dataclass(slots=True)
class Persona:
    """Stable per-user behaviour derived from the username (identical across runs)."""

    username: str
    account: Account
    devices: tuple[str, str]
    ip_address: str
    median_amount: float
    paid: set[str] = field(default_factory=set)

    @classmethod
    def for_account(cls, username: str, account: Account) -> "Persona":
        digest = hashlib.sha256(username.encode()).digest()
        return cls(
            username=username,
            account=account,
            devices=(f"sim-{username}-{digest[:3].hex()}", f"sim-{username}-{digest[3:6].hex()}"),
            ip_address=f"49.{36 + digest[6] % 20}.{digest[7]}.{1 + digest[8] % 250}",
            median_amount=150.0 + (digest[9] % 10) * 60.0,
        )

    def budget(self, share: float, fallback: float) -> float:
        """A share of the known available balance (major units), or ``fallback`` if unknown."""
        if self.account.available_minor is None:
            return fallback
        return max(1.0, self.account.available_minor / 100.0 * share)


class ScenarioPlanner:
    def __init__(
        self, directory: Directory, rng: random.Random, *, scenario: str = "mixed", fraud_rate: float = 0.03
    ) -> None:
        if scenario not in SCENARIO_CHOICES:
            raise ValueError(f"unknown scenario '{scenario}'")
        self._directory = directory
        self._rng = rng
        self._scenario = scenario
        self._personas: list[Persona] = []
        for username in directory.customers:
            account = directory.primary_account(username)
            has_payee = account is not None and bool(
                directory.merchants_in(account.currency) or directory.p2p_payees(username, account.currency)
            )
            if account is not None and has_payee:
                self._personas.append(Persona.for_account(username, account))
        if not self._personas:
            raise ValueError("no usable customer accounts (with at least one same-currency payee) were discovered")
        mean_length = sum(FRAUD_WEIGHTS[name] * EXPECTED_FRAUD_PAYMENTS[name] for name in FRAUD_SCENARIOS) / sum(
            FRAUD_WEIGHTS.values()
        )
        # P(start a fraud scenario) so that fraud payments / all payments ~= fraud_rate.
        self._fraud_start = fraud_rate / (mean_length * (1.0 - fraud_rate) + fraud_rate) if fraud_rate > 0 else 0.0
        self._planners: dict[str, Callable[[], list[PlannedPayment]]] = {
            "normal": self._normal,
            "card_testing": self._card_testing,
            "account_takeover": self._account_takeover,
            "mule_ring": self._mule_ring,
            "impossible_travel": self._impossible_travel,
            "structuring": self._structuring,
            "high_risk_merchant": self._high_risk_merchant,
            "blocked_country": self._blocked_country,
        }

    @property
    def personas(self) -> list[Persona]:
        return self._personas

    def next_batch(self) -> list[PlannedPayment]:
        if self._scenario != "mixed":
            return self.plan(self._scenario)
        if self._rng.random() < self._fraud_start:
            names = list(FRAUD_WEIGHTS)
            return self.plan(self._rng.choices(names, weights=[FRAUD_WEIGHTS[name] for name in names])[0])
        return self.plan("normal")

    def plan(self, scenario: str) -> list[PlannedPayment]:
        return self._planners[scenario]()

    # ------------------------------------------------------------------ helpers

    def _token(self) -> str:
        return f"{self._rng.getrandbits(32):08x}"

    def _foreign_ip(self) -> str:
        rng = self._rng
        return f"{rng.choice((5, 31, 77, 91, 185))}.{rng.randint(0, 255)}.{rng.randint(0, 255)}.{rng.randint(1, 254)}"

    def _merchant(self, currency: str, categories: tuple[str, ...]) -> Account | None:
        candidates = self._directory.merchants_in(currency, categories) or self._directory.merchants_in(currency)
        return self._rng.choice(candidates) if candidates else None

    def _new_payee(self, persona: Persona) -> Account | None:
        payees = self._directory.p2p_payees(persona.username, persona.account.currency)
        fresh = [payee for payee in payees if payee.id not in persona.paid]
        pool = fresh or payees
        return self._rng.choice(pool) if pool else None

    def _payment(
        self,
        persona: Persona,
        payee: Account,
        amount: float,
        *,
        scenario: str,
        channel: str,
        device_id: str,
        ip_address: str,
        country: str = HOME_COUNTRY,
        delay_s: float = 0.0,
    ) -> PlannedPayment:
        persona.paid.add(payee.id)
        category = payee.merchant_category
        return PlannedPayment(
            username=persona.username,
            from_account_id=persona.account.id,
            to_account_id=payee.id,
            amount=money(max(1.0, amount)),
            currency=persona.account.currency,
            channel=channel,
            device_id=device_id,
            ip_address=ip_address,
            country=country,
            description=DESCRIPTIONS.get(category or "", "Transfer"),
            scenario=scenario,
            delay_s=delay_s,
        )

    # ------------------------------------------------------------------ scenarios

    def _normal(self) -> list[PlannedPayment]:
        rng = self._rng
        persona = rng.choice(self._personas)
        currency = persona.account.currency
        device = persona.devices[0] if rng.random() < 0.85 else persona.devices[1]
        amount = persona.median_amount * math.exp(rng.gauss(0.0, 0.6))
        payees = self._directory.p2p_payees(persona.username, currency)
        merchants = self._directory.merchants_in(currency, tuple(EVERYDAY))
        if payees and (not merchants or rng.random() < 0.3):
            known = [payee for payee in payees if payee.id in persona.paid]
            payee = rng.choice(known) if known and rng.random() < 0.6 else rng.choice(payees)
            channel = rng.choices(("MOBILE", "WEB"), weights=(0.7, 0.3))[0]
        else:
            categories = list(EVERYDAY_WEIGHTS)
            category = rng.choices(categories, weights=[EVERYDAY_WEIGHTS[c] for c in categories])[0]
            payee = self._merchant(currency, (category,)) or rng.choice(merchants or payees)
            amount *= EVERYDAY.get(payee.merchant_category or "", 1.0)
            channel = rng.choices(("MOBILE", "WEB", "CARD"), weights=(0.6, 0.3, 0.1))[0]
        amount = min(amount, persona.budget(0.05, 5_000.0))
        return [
            self._payment(
                persona, payee, amount, scenario="normal", channel=channel, device_id=device, ip_address=persona.ip_address
            )
        ]

    def _card_testing(self) -> list[PlannedPayment]:
        rng = self._rng
        persona = rng.choice(self._personas)
        merchant = self._merchant(persona.account.currency, ("5815", "4899"))
        if merchant is None:
            return self._normal()
        device, ip_address = f"ct-{self._token()}", self._foreign_ip()
        country = HOME_COUNTRY if rng.random() < 0.6 else rng.choice(FRAUD_COUNTRIES)
        channel = rng.choice(("API", "CARD"))
        delay = 0.0
        plan = []
        for _ in range(rng.randint(6, 12)):
            plan.append(
                self._payment(persona, merchant, rng.uniform(1.0, 49.0), scenario="card_testing", channel=channel,
                              device_id=device, ip_address=ip_address, country=country, delay_s=delay)
            )  # fmt: skip
            delay += rng.uniform(0.5, 3.0)
        return plan

    def _account_takeover(self) -> list[PlannedPayment]:
        rng = self._rng
        persona = rng.choice(self._personas)
        device, ip_address, country = f"ato-{self._token()}", self._foreign_ip(), rng.choice(FRAUD_COUNTRIES)
        plan = []
        delay = 0.0
        for _ in range(rng.randint(1, 2)):
            payee = self._new_payee(persona)
            if payee is None:
                break
            amount = min(persona.median_amount * rng.uniform(20.0, 40.0), persona.budget(0.4, 15_000.0))
            plan.append(
                self._payment(persona, payee, amount, scenario="account_takeover", channel=rng.choice(("WEB", "MOBILE")),
                              device_id=device, ip_address=ip_address, country=country, delay_s=delay)
            )  # fmt: skip
            delay += rng.uniform(5.0, 20.0)
        return plan or self._normal()

    def _mule_ring(self) -> list[PlannedPayment]:
        rng = self._rng
        if len(self._personas) < 2:
            return self._normal()
        size = min(len(self._personas) - 1, rng.randint(4, 6))
        members = rng.sample(self._personas, k=size)
        outsiders = [persona for persona in self._personas if persona not in members]
        collector = rng.choice(outsiders).account
        device, ip_address = f"mule-{self._token()}", f"103.{rng.randint(0, 255)}.{rng.randint(0, 255)}.{rng.randint(1, 254)}"
        plan = []
        delay = 0.0
        for member in members:
            if member.account.currency != collector.currency:
                continue
            amount = min(rng.uniform(2_000.0, 6_000.0), member.budget(0.3, 6_000.0))
            plan.append(
                self._payment(member, collector, amount, scenario="mule_ring", channel=rng.choice(("MOBILE", "WEB")),
                              device_id=device, ip_address=ip_address, delay_s=delay)
            )  # fmt: skip
            delay += rng.uniform(2.0, 5.0)
        return plan or self._normal()

    def _impossible_travel(self) -> list[PlannedPayment]:
        rng = self._rng
        persona = rng.choice(self._personas)
        merchant = self._merchant(persona.account.currency, ("5411", "5814"))
        abroad = self._merchant(persona.account.currency, ("5732", "5944"))
        if merchant is None or abroad is None:
            return self._normal()
        home = self._payment(
            persona, merchant, persona.median_amount, scenario="impossible_travel", channel="MOBILE",
            device_id=persona.devices[0], ip_address=persona.ip_address,
        )  # fmt: skip
        away = self._payment(
            persona, abroad, min(persona.median_amount * rng.uniform(3.0, 10.0), persona.budget(0.3, 8_000.0)),
            scenario="impossible_travel", channel="WEB", device_id=f"trv-{self._token()}",
            ip_address=self._foreign_ip(), country=rng.choice(TRAVEL_COUNTRIES), delay_s=rng.uniform(20.0, 40.0),
        )  # fmt: skip
        return [home, away]

    def _structuring(self) -> list[PlannedPayment]:
        rng = self._rng
        persona = rng.choice(self._personas)
        payee = self._new_payee(persona)
        if payee is None:
            return self._normal()
        affordable = [amount for amount in (9_000, 19_000, 24_000, 49_000) if amount <= persona.budget(0.45, 9_000.0)]
        amount = float(max(affordable) if affordable else 1_000)
        plan = []
        delay = 0.0
        for _ in range(rng.randint(3, 5)):
            plan.append(
                self._payment(persona, payee, amount, scenario="structuring", channel=rng.choice(("WEB", "API")),
                              device_id=persona.devices[0], ip_address=persona.ip_address, delay_s=delay)
            )  # fmt: skip
            delay += rng.uniform(3.0, 8.0)
        return plan

    def _high_risk_merchant(self) -> list[PlannedPayment]:
        rng = self._rng
        persona = rng.choice(self._personas)
        merchant = self._merchant(persona.account.currency, ("7995", "6051"))
        if merchant is None:
            return self._normal()
        device = f"hr-{self._token()}" if rng.random() < 0.5 else persona.devices[0]
        plan = []
        delay = 0.0
        for _ in range(rng.randint(3, 5)):
            amount = min(rng.uniform(1_500.0, 6_000.0), persona.budget(0.2, 6_000.0))
            plan.append(
                self._payment(persona, merchant, amount, scenario="high_risk_merchant",
                              channel=rng.choice(("API", "MOBILE")), device_id=device,
                              ip_address=persona.ip_address, delay_s=delay)
            )  # fmt: skip
            delay += rng.uniform(2.0, 6.0)
        return plan

    def _blocked_country(self) -> list[PlannedPayment]:
        rng = self._rng
        persona = rng.choice(self._personas)
        merchant = self._merchant(persona.account.currency, tuple(EVERYDAY))
        if merchant is None:
            return self._normal()
        return [
            self._payment(persona, merchant, persona.median_amount, scenario="blocked_country", channel="WEB",
                          device_id=persona.devices[0], ip_address=self._foreign_ip(),
                          country=rng.choice(BLOCKED_COUNTRIES))
        ]  # fmt: skip
