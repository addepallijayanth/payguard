"""Feature-store contract shared by the Redis (serving) and in-memory (training/tests) stores.

State semantics (identical in both implementations):

* Recorded on every non-dry-run scoring attempt: velocity window entries (timestamp + amount),
  the device/IP graph (account<->device, account<->IP), the last known location and the
  latest risk score.
* Recorded when a payment COMPLETES: completed count and amount sum, the hour-of-day histogram,
  and the "known" beneficiaries, devices and countries. A device or country only becomes
  trusted once a payment from it has settled, so repeated attempts by an attacker stay "new".
"""

from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Protocol


@dataclass(frozen=True, slots=True)
class PaymentAttempt:
    """A payment being scored (normalised from the ScoreRisk command)."""

    payment_id: str
    customer_id: str
    from_account_id: str
    to_account_id: str
    amount_minor: int
    currency: str
    channel: str
    merchant_category: str | None
    device_id: str | None
    ip_address: str | None
    country: str | None
    occurred_at_ms: int

    @property
    def hour_utc(self) -> int:
        return datetime.fromtimestamp(self.occurred_at_ms / 1000, tz=UTC).hour


@dataclass(frozen=True, slots=True)
class CompletedPayment:
    """A payment that reached COMPLETED (from PaymentStatusChanged)."""

    payment_id: str
    from_account_id: str
    to_account_id: str
    amount_minor: int
    device_id: str | None
    country: str | None
    occurred_at_ms: int

    @property
    def hour_utc(self) -> int:
        return datetime.fromtimestamp(self.occurred_at_ms / 1000, tz=UTC).hour


@dataclass(frozen=True, slots=True)
class AccountState:
    """Everything the feature builder needs, read in a single round trip.

    Window counts cover ``(t - window, t]`` and include the current payment only when it was
    already recorded (``already_recorded``), which keeps re-scoring idempotent.
    """

    already_recorded: bool
    attempts_1m: int
    attempts_1h: int
    attempts_24h: int
    amount_sum_1h_minor: int
    completed_count: int
    completed_amount_minor: int
    beneficiary_known: bool
    device_known: bool
    country_known: bool
    last_country: str | None
    last_country_at_ms: int | None
    hour_count: int
    device_account_count: int  # distinct accounts on the device including this one; 0 without device


class FeatureStore(Protocol):
    async def load_state(self, attempt: PaymentAttempt) -> AccountState: ...

    async def record_attempt(self, attempt: PaymentAttempt, score: float | None = None) -> None: ...

    async def record_completed(self, payment: CompletedPayment) -> bool:
        """Apply a completed payment to the profile. Returns False if it was already applied."""
        ...

    async def devices_of(self, account_id: str) -> set[str]: ...

    async def ips_of(self, account_id: str) -> set[str]: ...

    async def accounts_on_device(self, device_id: str) -> set[str]: ...

    async def accounts_on_ip(self, ip_address: str) -> set[str]: ...

    async def last_scores(self, account_ids: list[str]) -> dict[str, float]: ...
