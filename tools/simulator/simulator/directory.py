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


# Deterministic seed data (contracts section 5, V2__seed_demo_data.sql), used when discovery is unavailable.
# The UUID repeats the account number: PG-000-07-IN is a1000000-0000-4000-8000-000000000007 and its USD
# twin PG-000-07-US is ...000000000107; merchants (PGM-000-NN-IN/US) use the b1000000 prefix the same way.
# Keycloak usernames are lower case: first name, a hyphen and the last name's initial.
MAIN_CUSTOMERS: Final = ("sanidhya-s", "ajit-m", "jyesta-v", "aakash-d", "parth-n")  # PG-000-01 .. 05
SIMULATOR_CUSTOMERS: Final = (  # PG-000-06 .. 35, the users the simulator drives by default
    "rohan-k", "ananya-i", "vikram-s", "meera-n", "karthik-s", "sneha-p", "aditya-v", "kavya-h",
    "rahul-g", "pooja-j", "siddharth-r", "nikita-a", "manish-t", "divya-p", "harsh-m", "ishita-b",
    "kunal-c", "lakshmi-n", "mohit-s", "neha-k", "omkar-d", "ritu-b", "suresh-b", "tanvi-s",
    "varun-c", "yamini-k", "gaurav-m", "shreya-g", "abhishek-y", "bhavana-r",
)  # fmt: skip
SEED_CUSTOMERS: Final = {
    username: number for number, username in enumerate((*MAIN_CUSTOMERS, *SIMULATOR_CUSTOMERS), start=1)
}
# Customer numbers that also hold a USD account (PG-000-NN-US).
SEED_USD_CUSTOMERS: Final = frozenset({1, 2, 3, 4, 5, 6, 10, 16, 20, 25, 30})


def seed_id(prefix: str, number: int, currency: str) -> str:
    """UUID of seed account ``number``: ``...0000000000NN`` in INR, ``...0000000001NN`` for the USD twin."""
    return f"{prefix}-0000-4000-8000-{number + (100 if currency == 'USD' else 0):012d}"


SEED_MERCHANTS: Final = tuple(
    Account(seed_id("b1000000", number, currency), owner, currency, mcc)
    for number, owner, mcc, currencies in (
        (1, "swiggy-i", "5411", ("INR",)),
        (2, "zomato", "5814", ("INR",)),
        (3, "tata-p", "4900", ("INR",)),
        (4, "jiohotstar", "4899", ("INR",)),
        (5, "reliance-d", "5732", ("INR",)),
        (6, "indigo-a", "4511", ("INR",)),
        (7, "malabar-d", "5944", ("INR",)),
        (8, "google-p", "5815", ("INR",)),
        (9, "deltin-c", "7995", ("INR",)),
        (10, "coindcx", "6051", ("INR",)),
        (11, "microsoft-s", "5734", ("INR", "USD")),
        (12, "myntra", "5691", ("INR",)),
        (13, "sephora", "5977", ("INR", "USD")),
        (14, "tira-b", "5977", ("INR",)),
        (15, "airbnb", "7011", ("INR", "USD")),
    )
    for currency in currencies
)


def seed_accounts(username: str) -> tuple[Account, ...]:
    number = SEED_CUSTOMERS.get(username)
    if number is None:
        return ()
    currencies = ("INR", "USD") if number in SEED_USD_CUSTOMERS else ("INR",)
    return tuple(Account(seed_id("a1000000", number, currency), username, currency) for currency in currencies)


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
