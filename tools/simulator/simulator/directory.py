"""Account discovery: each user's accounts, the merchant directory and person-to-person payees."""

from collections.abc import Callable, Collection, Sequence
from dataclasses import dataclass
from typing import Any, Final, Protocol

import httpx

from simulator.auth import AuthError


@dataclass(frozen=True, slots=True)
class Account:
    id: str
    owner: str
    currency: str
    merchant_category: str | None = None
    available_minor: int | None = None


@dataclass(frozen=True, slots=True)
class Directory:
    customers: dict[str, tuple[Account, ...]]  # username -> accounts
    merchants: tuple[Account, ...]

    def primary_account(self, username: str) -> Account | None:
        accounts = self.customers.get(username, ())
        return next((account for account in accounts if account.currency == "INR"), accounts[0] if accounts else None)

    def merchants_in(self, currency: str, categories: Collection[str] | None = None) -> list[Account]:
        return [
            merchant
            for merchant in self.merchants
            if merchant.currency == currency and (categories is None or merchant.merchant_category in categories)
        ]

    def p2p_payees(self, username: str, currency: str) -> list[Account]:
        return [
            account
            for user, accounts in self.customers.items()
            if user != username
            for account in accounts
            if account.currency == currency
        ]


# Deterministic seed data (contracts section 5), used when discovery is unavailable.
SEED_MERCHANTS: Final = tuple(
    Account(f"b1000000-0000-4000-8000-0000000000{index:02d}", owner, currency, mcc)
    for index, owner, mcc, currency in (
        (1, "merchant-freshmart", "5411", "INR"),
        (2, "merchant-chai", "5814", "INR"),
        (3, "merchant-utilities", "4900", "INR"),
        (4, "merchant-streamflix", "4899", "INR"),
        (5, "merchant-electronics", "5732", "INR"),
        (6, "merchant-skywings", "4511", "INR"),
        (7, "merchant-jewels", "5944", "INR"),
        (8, "merchant-giftcards", "5815", "INR"),
        (9, "merchant-quickbet", "7995", "INR"),
        (10, "merchant-coinx", "6051", "INR"),
        (11, "merchant-globalsaas", "5734", "USD"),
    )
)


def seed_accounts(username: str) -> tuple[Account, ...]:
    if username == "alice":
        return (
            Account("a1000000-0000-4000-8000-000000000001", "alice", "INR"),
            Account("a1000000-0000-4000-8000-000000000101", "alice", "USD"),
        )
    named = {"bob": "000000000002", "carol": "000000000003"}
    if username in named:
        return (Account(f"a1000000-0000-4000-8000-{named[username]}", username, "INR"),)
    if username.startswith("cust") and username[4:].isdigit() and 1 <= int(username[4:]) <= 20:
        return (Account(f"a2000000-0000-4000-8000-0000000000{int(username[4:]):02d}", username, "INR"),)
    return ()


def parse_accounts(data: Any, default_owner: str) -> list[Account]:
    """Accept a list or a page (``{content: [...]}``) of AccountResponse/public account objects."""
    items = data.get("content", []) if isinstance(data, dict) else data
    accounts: list[Account] = []
    for item in items or []:
        if not isinstance(item, dict) or "id" not in item:
            continue
        if item.get("status", "ACTIVE") != "ACTIVE":
            continue
        available = item.get("availableMinor")
        accounts.append(
            Account(
                id=str(item["id"]),
                owner=str(item.get("ownerId") or item.get("displayName") or default_owner),
                currency=str(item.get("currency") or "INR"),
                merchant_category=item.get("merchantCategory"),
                available_minor=int(available) if isinstance(available, int | float) else None,
            )
        )
    return accounts


class JsonGetter(Protocol):
    async def get_json(self, username: str, path: str) -> Any: ...


async def discover(api: JsonGetter, users: Sequence[str], log: Callable[[str], None]) -> Directory:
    customers: dict[str, tuple[Account, ...]] = {}
    for user in users:
        try:
            accounts = tuple(parse_accounts(await api.get_json(user, "/api/accounts/me"), user))
        except AuthError as exc:
            log(f"skipping {user}: {exc}")
            continue
        except (httpx.HTTPError, ValueError) as exc:
            log(f"{user}: account discovery failed ({exc}); using seed account IDs")
            accounts = seed_accounts(user)
        if accounts:
            customers[user] = accounts
        else:
            log(f"skipping {user}: no active accounts")

    merchants: tuple[Account, ...] = SEED_MERCHANTS
    if customers:
        try:
            discovered = parse_accounts(await api.get_json(next(iter(customers)), "/api/accounts/merchants"), "merchant")
            if discovered:
                merchants = tuple(discovered)
        except (AuthError, httpx.HTTPError, ValueError) as exc:
            log(f"merchant directory unavailable ({exc}); using seed merchants")
    return Directory(customers=customers, merchants=merchants)
