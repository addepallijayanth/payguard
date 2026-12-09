"""Generate synthetic, labelled payments and featurise them with the SAME FeatureEngine used online.

    python -m training.generate_data --customers 2000 --days 90 --fraud-rate 0.025 --seed 42 \
        --out data/transactions.csv

Normal behaviour: Indian customers (home country IN) in four spending segments with log-normal
amounts, 1-2 devices, a few home IPs, IST daytime habits (some night owls), favourite merchants
(contract MCCs) and payees, staggered onboarding (cold-start customers are legitimate too),
occasional trips abroad, phone upgrades and big-ticket purchases.

Fraud (about 2-3 % of rows): card_testing, account_takeover, mule_ring, impossible_travel,
structuring and high_risk_merchant bursts. Events are replayed in time order through
``FeatureEngine`` + ``InMemoryFeatureStore``; legitimate payments "complete" (update the
profile) and fraudulent ones do not, mirroring production where blocked fraud never settles.
Output is fully deterministic for a given seed.
"""

import argparse
import asyncio
import csv
import json
import math
import random
import uuid
from collections import Counter
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, Final

from app.clock import format_instant, from_epoch_ms, to_epoch_ms
from app.features.definitions import MINOR_UNITS_PER_MAJOR
from app.features.engine import FeatureEngine
from app.features.memory_store import InMemoryFeatureStore
from app.features.store import CompletedPayment, PaymentAttempt
from training.dataset import CSV_COLUMNS

MINUTE_MS: Final = 60_000
HOUR_MS: Final = 60 * MINUTE_MS
DAY_MS: Final = 24 * HOUR_MS
IST_OFFSET_MS: Final = 5 * HOUR_MS + 30 * MINUTE_MS
HOME_COUNTRY: Final = "IN"
CURRENCY: Final = "INR"
MAX_AMOUNT_MAJOR: Final = 450_000.0

# segment: (population share, median amount INR, log-normal sigma, payments per day)
SEGMENTS: Final = {
    "student": (0.25, 250.0, 0.8, 0.8),
    "salaried": (0.45, 900.0, 0.9, 1.3),
    "affluent": (0.20, 3_000.0, 1.0, 1.7),
    "business": (0.10, 8_000.0, 1.1, 2.6),
}
# merchant category (None = person-to-person): (share of payments, amount multiplier)
CATEGORY_MIX: Final[dict[str | None, tuple[float, float]]] = {
    "5411": (0.26, 0.9),
    "5814": (0.20, 0.25),
    "4900": (0.05, 1.6),
    "4899": (0.05, 0.4),
    "5734": (0.03, 1.2),
    "4511": (0.015, 6.0),
    "5732": (0.025, 4.0),
    "5944": (0.005, 8.0),
    "5815": (0.02, 0.5),
    "7995": (0.004, 1.0),
    "6051": (0.004, 2.0),
    None: (0.21, 1.3),
}
CATEGORIES: Final = list(CATEGORY_MIX)
BIG_TICKET: Final = ("5732", "5944", "4511")
MERCHANT_POOL_SIZE: Final = {"7995": 6, "6051": 6, "5944": 10, "4511": 8}
DEFAULT_POOL_SIZE: Final = 30
CHANNELS: Final = ("MOBILE", "WEB", "CARD", "API")
# Relative activity by local (IST) hour of day, 00:00 .. 23:00.
HOUR_WEIGHTS_IST: Final = (
    0.15, 0.08, 0.05, 0.04, 0.05, 0.15, 0.5, 1.0, 1.5, 1.9, 2.0, 2.0,
    2.2, 2.1, 1.7, 1.5, 1.5, 1.7, 2.1, 2.5, 2.6, 2.2, 1.4, 0.6,
)  # fmt: skip
TRAVEL_COUNTRIES: Final = ("AE", "SG", "GB", "US", "TH", "MY")
FRAUD_COUNTRIES: Final = ("NG", "RU", "RO", "BR", "VN", "ID", "UA", "PK")
SCENARIO_WEIGHTS: Final = {
    "card_testing": 0.22,
    "account_takeover": 0.22,
    "mule_ring": 0.16,
    "impossible_travel": 0.12,
    "structuring": 0.12,
    "high_risk_merchant": 0.16,
}


@dataclass(slots=True)
class Customer:
    customer_id: str
    account_id: str
    median_amount: float
    sigma: float
    daily_rate: float
    devices: list[str]
    ip_addresses: list[str]
    channel_weights: list[float]
    hour_weights: list[float]
    category_weights: list[float]
    favourite_merchants: dict[str, list[str]]
    payees: list[str]
    start_day: int


@dataclass(frozen=True, slots=True)
class Context:
    """Where and how a payment is made."""

    channel: str
    merchant_category: str | None
    device_id: str | None
    ip_address: str | None
    country: str


@dataclass(slots=True)
class Event:
    timestamp_ms: int
    sequence: int
    payment_id: str
    customer_id: str
    from_account_id: str
    to_account_id: str
    amount_minor: int
    context: Context
    label: int
    scenario: str


class SyntheticPayments:
    def __init__(self, *, customers: int, days: int, fraud_rate: float, seed: int, start: datetime) -> None:
        if customers < 10 or days < 14:
            raise ValueError("need at least 10 customers and 14 days")
        if not 0 <= fraud_rate < 0.5:
            raise ValueError("fraud rate must be in [0, 0.5)")
        self.rng = random.Random(seed)
        self.days = days
        self.fraud_rate = fraud_rate
        self.start_ms = to_epoch_ms(start)
        self._sequence = 0
        self.merchants: dict[str, list[str]] = {}
        for category in CATEGORIES:
            if category is not None:
                size = MERCHANT_POOL_SIZE.get(category, DEFAULT_POOL_SIZE)
                self.merchants[category] = [self._uuid() for _ in range(size)]
        self.customers = [self._customer(index) for index in range(customers)]
        accounts = [customer.account_id for customer in self.customers]
        for customer in self.customers:
            candidates = [account for account in self.rng.sample(accounts, k=6) if account != customer.account_id]
            customer.payees = candidates[: self.rng.randint(2, 5)]
        self.scenarios: dict[str, Callable[[int], list[Event]]] = {
            "card_testing": self._card_testing,
            "account_takeover": self._account_takeover,
            "mule_ring": self._mule_ring,
            "impossible_travel": self._impossible_travel,
            "structuring": self._structuring,
            "high_risk_merchant": self._high_risk_merchant,
        }

    # ------------------------------------------------------------------ primitives

    def _uuid(self) -> str:
        return str(uuid.UUID(int=self.rng.getrandbits(128), version=4))

    def _device(self, prefix: str = "dev") -> str:
        return f"{prefix}-{self.rng.getrandbits(32):08x}"

    def _ip(self, first_octets: Sequence[int]) -> str:
        rng = self.rng
        return f"{rng.choice(first_octets)}.{rng.randint(0, 255)}.{rng.randint(0, 255)}.{rng.randint(1, 254)}"

    def _indian_ip(self) -> str:
        return self._ip((49, 103, 106, 117, 122, 157, 182, 223))

    def _foreign_ip(self) -> str:
        return self._ip((5, 31, 41, 45, 77, 91, 185, 197))

    def _poisson(self, lam: float) -> int:
        threshold, count, product = math.exp(-lam), 0, self.rng.random()
        while product > threshold:
            count += 1
            product *= self.rng.random()
        return count

    def _local_time(self, day: int, hour_weights: Sequence[float]) -> int:
        """A UTC timestamp on ``day`` whose IST hour follows ``hour_weights``."""
        hour = self.rng.choices(range(24), weights=hour_weights)[0]
        within_hour = int(self.rng.random() * HOUR_MS)
        return self.start_ms + day * DAY_MS + hour * HOUR_MS + within_hour - IST_OFFSET_MS

    def _amount_minor(self, major: float) -> int:
        major = min(max(major, 1.0), MAX_AMOUNT_MAJOR)
        roll = self.rng.random()
        if roll < 0.25:
            major = float(round(major))
        elif roll < 0.35:
            major = float(round(major, -1)) or 10.0
        return max(100, round(major * MINOR_UNITS_PER_MAJOR))

    def _event(
        self,
        timestamp_ms: int,
        customer: Customer,
        payee: str,
        amount_minor: int,
        context: Context,
        label: int,
        scenario: str,
    ) -> Event:
        self._sequence += 1
        return Event(
            timestamp_ms=timestamp_ms,
            sequence=self._sequence,
            payment_id=self._uuid(),
            customer_id=customer.customer_id,
            from_account_id=customer.account_id,
            to_account_id=payee,
            amount_minor=amount_minor,
            context=context,
            label=label,
            scenario=scenario,
        )

    # ------------------------------------------------------------------ customers

    def _customer(self, index: int) -> Customer:
        rng = self.rng
        names = list(SEGMENTS)
        segment = rng.choices(names, weights=[SEGMENTS[name][0] for name in names])[0]
        _, median, sigma, rate = SEGMENTS[segment]
        mobile_first = rng.random() < 0.65
        channel_weights = [0.70, 0.20, 0.08, 0.02] if mobile_first else [0.25, 0.60, 0.12, 0.03]
        if segment == "business":
            channel_weights[3] += 0.15
        shift = rng.randint(2, 4) if rng.random() < 0.10 else 0  # night owls
        hour_weights = [HOUR_WEIGHTS_IST[(hour - shift) % 24] * math.exp(rng.gauss(0.0, 0.25)) for hour in range(24)]
        gambler = rng.random() < 0.2
        category_weights = [
            0.0
            if category in ("7995", "6051") and not gambler
            else CATEGORY_MIX[category][0] * math.exp(rng.gauss(0.0, 0.3))
            for category in CATEGORIES
        ]
        favourites = {
            category: rng.sample(pool, k=min(len(pool), rng.randint(1, 3))) for category, pool in self.merchants.items()
        }
        return Customer(
            customer_id=f"sim{index:05d}",
            account_id=self._uuid(),
            median_amount=median * math.exp(rng.gauss(0.0, 0.35)),
            sigma=sigma,
            daily_rate=rate * math.exp(rng.gauss(0.0, 0.4)),
            devices=[self._device()] + ([self._device()] if rng.random() < 0.35 else []),
            ip_addresses=[self._indian_ip() for _ in range(rng.randint(1, 3))],
            channel_weights=channel_weights,
            hour_weights=hour_weights,
            category_weights=category_weights,
            favourite_merchants=favourites,
            payees=[],
            start_day=0 if rng.random() < 0.4 else rng.randint(1, max(1, self.days - 10)),
        )

    # ------------------------------------------------------------------ normal behaviour

    def _legit_events(self, customer: Customer) -> list[Event]:
        rng = self.rng
        trip: tuple[int, int, str] | None = None
        if rng.random() < 0.05 and self.days - customer.start_day > 20:
            trip_day = rng.randint(customer.start_day + 10, self.days - 6)
            trip_start = self.start_ms + trip_day * DAY_MS + rng.randint(0, 23) * HOUR_MS
            trip = (trip_start, trip_start + rng.randint(3, 10) * DAY_MS, rng.choice(TRAVEL_COUNTRIES))
        travel_ip = self._foreign_ip()
        switch_day: int | None = None
        if rng.random() < 0.08 and self.days - customer.start_day > 10:
            switch_day = rng.randint(customer.start_day + 5, self.days - 1)  # phone upgrade
        new_device = self._device()

        events: list[Event] = []
        for day in range(customer.start_day, self.days):
            for _ in range(self._poisson(customer.daily_rate)):
                timestamp = self._local_time(day, customer.hour_weights)
                country, scenario, ip_address = HOME_COUNTRY, "normal", None
                if trip is not None:
                    trip_start, trip_end, trip_country = trip
                    # No payments within 4 h of departure/return keeps legitimate travel plausible.
                    if min(abs(timestamp - trip_start), abs(timestamp - trip_end)) <= 4 * HOUR_MS:
                        continue
                    if trip_start < timestamp < trip_end:
                        country, scenario, ip_address = trip_country, "travel", travel_ip
                if switch_day is not None and day >= switch_day:
                    device = new_device if rng.random() < 0.9 else customer.devices[0]
                else:
                    device = customer.devices[0] if rng.random() < 0.8 else rng.choice(customer.devices)
                if ip_address is None:
                    ip_address = rng.choice(customer.ip_addresses) if rng.random() < 0.95 else self._indian_ip()
                events.append(self._legit_payment(customer, timestamp, device, ip_address, country, scenario))
        return events

    def _legit_payment(
        self, customer: Customer, timestamp: int, device: str, ip_address: str, country: str, scenario: str
    ) -> Event:
        rng = self.rng
        big_ticket = rng.random() < 0.015
        if big_ticket:
            category: str | None = rng.choice(BIG_TICKET)
        else:
            category = rng.choices(CATEGORIES, weights=customer.category_weights)[0]
        multiplier = CATEGORY_MIX[category][1] * (rng.uniform(6.0, 20.0) if big_ticket else 1.0)
        amount = customer.median_amount * multiplier * math.exp(rng.gauss(0.0, customer.sigma))
        if category is None:
            known = customer.payees and rng.random() < 0.85
            payee = rng.choice(customer.payees) if known else rng.choice(self.customers).account_id
            channel = rng.choices(("MOBILE", "WEB", "API"), weights=(0.7, 0.28, 0.02))[0]
            if payee == customer.account_id:
                category, payee = "5411", rng.choice(self.merchants["5411"])
        else:
            favourites = customer.favourite_merchants[category]
            payee = rng.choice(favourites) if rng.random() < 0.85 else rng.choice(self.merchants[category])
            channel = rng.choices(CHANNELS, weights=customer.channel_weights)[0]
        context = Context(channel, category, device, ip_address, country)
        return self._event(timestamp, customer, payee, self._amount_minor(amount), context, 0, scenario)

    # ------------------------------------------------------------------ fraud scenarios

    def _pick_time(self) -> int:
        return self._local_time(self.rng.randint(7, self.days - 1), HOUR_WEIGHTS_IST)

    def _pick_victim(self, at_ms: int, min_history_days: int) -> Customer:
        """A customer onboarded at least ``min_history_days`` before ``at_ms``."""
        eligible_day = (at_ms - self.start_ms) // DAY_MS - min_history_days
        for _ in range(50):
            candidate = self.rng.choice(self.customers)
            if candidate.start_day <= eligible_day:
                return candidate
        return min(self.customers, key=lambda customer: customer.start_day)

    def _card_testing(self, start: int) -> list[Event]:
        """Bursts of tiny payments to digital-goods / gift-card merchants, sometimes a cash-out."""
        rng = self.rng
        victim = self._pick_victim(start, 3)
        device = self._device("ct") if rng.random() < 0.8 else rng.choice(victim.devices)
        ip_address = self._foreign_ip() if rng.random() < 0.6 else self._indian_ip()
        country = HOME_COUNTRY if rng.random() < 0.6 else rng.choice(FRAUD_COUNTRIES)
        channel = rng.choices(("API", "CARD", "WEB"), weights=(0.5, 0.3, 0.2))[0]
        merchants = rng.sample(self.merchants["5815"], k=rng.randint(1, 3))
        context = Context(channel, "5815", device, ip_address, country)
        events, timestamp = [], start
        for _ in range(rng.randint(6, 18)):
            timestamp += rng.randint(3_000, 40_000)
            events.append(
                self._event(timestamp, victim, rng.choice(merchants), rng.randint(100, 9_900), context, 1, "card_testing")
            )
        if rng.random() < 0.4:
            timestamp += rng.randint(30_000, 600_000)
            category = rng.choice(("5815", "5732"))
            cash_out = Context(channel, category, device, ip_address, country)
            amount = self._amount_minor(rng.uniform(3_000, 20_000))
            events.append(
                self._event(timestamp, victim, rng.choice(self.merchants[category]), amount, cash_out, 1, "card_testing")
            )
        return events

    def _account_takeover(self, start: int) -> list[Event]:
        """New device + foreign IP (+ often new country), large amounts to new payees at 01-05 IST."""
        rng = self.rng
        victim = self._pick_victim(start, 20)
        day = (start - self.start_ms) // DAY_MS
        local_offset = rng.randint(1, 4) * HOUR_MS + rng.randint(0, 59) * MINUTE_MS
        timestamp = self.start_ms + day * DAY_MS + local_offset - IST_OFFSET_MS
        country = rng.choice(FRAUD_COUNTRIES) if rng.random() < 0.7 else HOME_COUNTRY
        context = Context(rng.choice(("WEB", "MOBILE")), None, self._device("ato"), self._foreign_ip(), country)
        mule = self._uuid()
        events = []
        for _ in range(rng.randint(1, 3)):
            amount = self._amount_minor(min(victim.median_amount * rng.uniform(8.0, 40.0), 400_000.0))
            payee = mule if rng.random() < 0.7 else self._uuid()
            events.append(self._event(timestamp, victim, payee, amount, context, 1, "account_takeover"))
            timestamp += rng.randint(2, 25) * MINUTE_MS
        return events

    def _mule_ring(self, start: int) -> list[Event]:
        """Several accounts sharing one or two devices and an IP, all paying one collector."""
        rng = self.rng
        size = rng.randint(4, 9)
        members: list[Customer] = []
        for _ in range(size * 10):
            if len(members) == size:
                break
            candidate = self._pick_victim(start, 1)
            if candidate not in members:
                members.append(candidate)
        devices = [self._device("mule") for _ in range(rng.randint(1, 2))]
        ip_address, collector = self._indian_ip(), self._uuid()
        events, timestamp = [], start
        for member in members:
            for _ in range(rng.randint(1, 3)):
                timestamp += rng.randint(5, 240) * MINUTE_MS
                amount = rng.uniform(5_000, 50_000)
                if rng.random() < 0.3:
                    amount = round(amount, -3)
                context = Context(rng.choice(("MOBILE", "WEB")), None, rng.choice(devices), ip_address, HOME_COUNTRY)
                events.append(self._event(timestamp, member, collector, self._amount_minor(amount), context, 1, "mule_ring"))
        return events

    def _impossible_travel(self, start: int) -> list[Event]:
        """A genuine domestic payment, then one from far away minutes later (only the second is fraud)."""
        rng = self.rng
        victim = self._pick_victim(start, 10)
        anchor_category = rng.choice(("5411", "5814"))
        anchor_context = Context(
            rng.choices(CHANNELS, weights=victim.channel_weights)[0],
            anchor_category,
            victim.devices[0],
            victim.ip_addresses[0],
            HOME_COUNTRY,
        )
        anchor_amount = self._amount_minor(victim.median_amount * CATEGORY_MIX[anchor_category][1])
        anchor_payee = rng.choice(victim.favourite_merchants[anchor_category])
        anchor = self._event(start, victim, anchor_payee, anchor_amount, anchor_context, 0, "normal")

        category = rng.choice(("5732", "5944", None))
        payee = rng.choice(self.merchants[category]) if category else self._uuid()
        context = Context(
            rng.choice(("WEB", "MOBILE", "CARD")),
            category,
            self._device("trv") if rng.random() < 0.7 else victim.devices[0],
            self._foreign_ip(),
            rng.choice((*TRAVEL_COUNTRIES, *FRAUD_COUNTRIES)),
        )
        amount = self._amount_minor(victim.median_amount * rng.uniform(2.0, 12.0))
        timestamp = start + rng.randint(5, 50) * MINUTE_MS
        return [anchor, self._event(timestamp, victim, payee, amount, context, 1, "impossible_travel")]

    def _structuring(self, start: int) -> list[Event]:
        """Repeated round amounts just under common reporting limits."""
        rng = self.rng
        victim = self._pick_victim(start, 10)
        limit = rng.choice((10_000, 20_000, 50_000, 100_000))
        beneficiaries = [self._uuid() for _ in range(rng.randint(1, 2))]
        events, timestamp = [], start
        for _ in range(rng.randint(3, 6)):
            timestamp += rng.randint(10, 120) * MINUTE_MS
            amount_minor = (limit - 1_000 * rng.randint(1, 2)) * MINOR_UNITS_PER_MAJOR
            context = Context(
                rng.choice(("WEB", "API", "MOBILE")),
                None,
                rng.choice(victim.devices),
                rng.choice(victim.ip_addresses),
                HOME_COUNTRY,
            )
            events.append(self._event(timestamp, victim, rng.choice(beneficiaries), amount_minor, context, 1, "structuring"))
        return events

    def _high_risk_merchant(self, start: int) -> list[Event]:
        """Bursts of medium amounts to gambling or crypto merchants."""
        rng = self.rng
        victim = self._pick_victim(start, 5)
        category = rng.choice(("7995", "6051"))
        merchant = rng.choice(self.merchants[category])
        device = self._device("hr") if rng.random() < 0.5 else rng.choice(victim.devices)
        ip_address = self._foreign_ip() if rng.random() < 0.4 else rng.choice(victim.ip_addresses)
        country = HOME_COUNTRY if rng.random() < 0.75 else rng.choice(FRAUD_COUNTRIES)
        events, timestamp = [], start
        for _ in range(rng.randint(3, 8)):
            timestamp += rng.randint(1, 15) * MINUTE_MS
            channel = rng.choices(("API", "MOBILE", "WEB"), weights=(0.5, 0.3, 0.2))[0]
            context = Context(channel, category, device, ip_address, country)
            amount = self._amount_minor(rng.uniform(2_000, 25_000))
            events.append(self._event(timestamp, victim, merchant, amount, context, 1, "high_risk_merchant"))
        return events

    # ------------------------------------------------------------------ assembly

    def events(self) -> list[Event]:
        events = [event for customer in self.customers for event in self._legit_events(customer)]
        target = round(self.fraud_rate * len(events) / (1.0 - self.fraud_rate))
        names = list(SCENARIO_WEIGHTS)
        weights = [SCENARIO_WEIGHTS[name] for name in names]
        fraud_count = 0
        while fraud_count < target:
            scenario = self.rng.choices(names, weights=weights)[0]
            scenario_events = self.scenarios[scenario](self._pick_time())
            fraud_count += sum(event.label for event in scenario_events)
            events.extend(scenario_events)
        events.sort(key=lambda event: (event.timestamp_ms, event.sequence))
        return events


def featurise(events: list[Event], out: Path) -> Counter[str]:
    """Replay events in time order through the shared FeatureEngine and write the CSV."""
    out.parent.mkdir(parents=True, exist_ok=True)
    with out.open("w", newline="", encoding="utf-8") as handle:
        writer = csv.writer(handle)
        writer.writerow(CSV_COLUMNS)
        return asyncio.run(_replay(events, writer))


async def _replay(events: list[Event], writer: Any) -> Counter[str]:
    """Feature every event before recording it, exactly like the online scorer does."""
    engine = FeatureEngine(InMemoryFeatureStore())
    scenario_counts: Counter[str] = Counter()
    for event in events:
        context = event.context
        attempt = PaymentAttempt(
            payment_id=event.payment_id,
            customer_id=event.customer_id,
            from_account_id=event.from_account_id,
            to_account_id=event.to_account_id,
            amount_minor=event.amount_minor,
            currency=CURRENCY,
            channel=context.channel,
            merchant_category=context.merchant_category,
            device_id=context.device_id,
            ip_address=context.ip_address,
            country=context.country,
            occurred_at_ms=event.timestamp_ms,
        )
        features = await engine.compute(attempt)
        await engine.record_attempt(attempt)
        if event.label == 0:
            completed = CompletedPayment(
                payment_id=event.payment_id,
                from_account_id=event.from_account_id,
                to_account_id=event.to_account_id,
                amount_minor=event.amount_minor,
                device_id=context.device_id,
                country=context.country,
                occurred_at_ms=event.timestamp_ms,
            )
            await engine.record_completed(completed)
        scenario_counts[event.scenario] += 1
        writer.writerow(
            [
                format_instant(from_epoch_ms(event.timestamp_ms)),
                event.payment_id,
                event.customer_id,
                event.from_account_id,
                event.to_account_id,
                f"{event.amount_minor / MINOR_UNITS_PER_MAJOR:.2f}",
                CURRENCY,
                context.channel,
                context.merchant_category or "",
                context.device_id or "",
                context.ip_address or "",
                context.country,
                event.scenario,
                event.label,
                *(f"{value:.6f}" for value in features.values),
            ]
        )
    return scenario_counts


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Generate synthetic labelled payments.")
    parser.add_argument("--customers", type=int, default=2000)
    parser.add_argument("--days", type=int, default=90)
    parser.add_argument("--fraud-rate", type=float, default=0.025)
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument("--start", type=str, default="2026-09-01", help="first day (UTC), YYYY-MM-DD")
    parser.add_argument("--out", type=Path, default=Path("data/transactions.csv"))
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> None:
    args = parse_args(argv)
    start = datetime.fromisoformat(args.start).replace(tzinfo=UTC)
    generator = SyntheticPayments(
        customers=args.customers, days=args.days, fraud_rate=args.fraud_rate, seed=args.seed, start=start
    )
    events = generator.events()
    counts = featurise(events, args.out)
    fraud = sum(event.label for event in events)
    summary = {
        "out": str(args.out),
        "rows": len(events),
        "fraudRows": fraud,
        "fraudRate": round(fraud / len(events), 4),
        "scenarios": dict(sorted(counts.items())),
    }
    print(json.dumps(summary, indent=2))


if __name__ == "__main__":
    main()
