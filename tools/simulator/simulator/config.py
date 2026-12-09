"""Command-line configuration."""

import argparse
import os
import sys
from dataclasses import dataclass
from pathlib import Path
from typing import Final

from simulator.scenarios import SCENARIO_CHOICES

DEFAULT_USERS: Final = (*(f"cust{number:02d}" for number in range(1, 21)), "alice", "bob", "carol")
# Documented demo password of the Keycloak realm (infra/keycloak/payguard-realm.json and README).
# It is a public test value; override it with PAYGUARD_DEMO_PASSWORD.
DEMO_PASSWORD: Final = "PayGuard-2026"  # noqa: S105 - public demo credential, not a secret


@dataclass(frozen=True, slots=True)
class SimulatorConfig:
    base_url: str
    keycloak_url: str
    realm: str
    client_id: str
    users: tuple[str, ...]
    password: str
    tps: float
    duration: float
    scenario: str
    fraud_rate: float
    seed: int | None
    concurrency: int
    max_retries: int
    timeout: float
    live: bool
    summary_file: Path | None

    @property
    def token_url(self) -> str:
        return f"{self.keycloak_url.rstrip('/')}/realms/{self.realm}/protocol/openid-connect/token"


def _positive_float(text: str) -> float:
    value = float(text)
    if value <= 0:
        raise argparse.ArgumentTypeError(f"must be > 0, got {text}")
    return value


def _positive_int(text: str) -> int:
    value = int(text)
    if value <= 0:
        raise argparse.ArgumentTypeError(f"must be > 0, got {text}")
    return value


def _rate(text: str) -> float:
    value = float(text)
    if not 0.0 <= value <= 1.0:
        raise argparse.ArgumentTypeError(f"must be between 0 and 1, got {text}")
    return value


def parse_args(argv: list[str] | None = None) -> SimulatorConfig:
    parser = argparse.ArgumentParser(
        prog="python -m simulator",
        description="Generate realistic and fraudulent PayGuard payments through the API gateway.",
    )
    parser.add_argument("--base-url", default=os.environ.get("PAYGUARD_BASE_URL", "http://localhost:8080"))
    parser.add_argument("--keycloak-url", default=os.environ.get("PAYGUARD_KEYCLOAK_URL", "http://localhost:8180"))
    parser.add_argument("--realm", default="payguard")
    parser.add_argument("--client-id", default="payguard-cli")
    parser.add_argument("--users", default=",".join(DEFAULT_USERS), help="comma-separated usernames")
    parser.add_argument("--tps", type=_positive_float, default=2.0, help="payments per second (default 2)")
    parser.add_argument("--duration", type=_positive_float, default=60.0, help="seconds to run (default 60)")
    parser.add_argument("--scenario", choices=SCENARIO_CHOICES, default="mixed")
    parser.add_argument("--fraud-rate", type=_rate, default=0.03, help="share of fraudulent payments in mixed mode")
    parser.add_argument("--seed", type=int, default=None, help="seed for reproducible traffic")
    parser.add_argument("--concurrency", type=_positive_int, default=32, help="max in-flight requests")
    parser.add_argument("--max-retries", type=int, default=3, help="retries for 429/5xx (same Idempotency-Key)")
    parser.add_argument("--timeout", type=_positive_float, default=10.0, help="HTTP timeout in seconds")
    parser.add_argument("--no-live", action="store_true", help="plain progress lines instead of the live table")
    parser.add_argument("--summary-file", type=Path, default=None, help="also write the JSON summary here")
    args = parser.parse_args(argv)

    users = tuple(user.strip() for user in args.users.split(",") if user.strip())
    if not users:
        parser.error("--users must name at least one user")
    return SimulatorConfig(
        base_url=args.base_url.rstrip("/"),
        keycloak_url=args.keycloak_url.rstrip("/"),
        realm=args.realm,
        client_id=args.client_id,
        users=users,
        password=os.environ.get("PAYGUARD_DEMO_PASSWORD") or DEMO_PASSWORD,
        tps=args.tps,
        duration=args.duration,
        scenario=args.scenario,
        fraud_rate=args.fraud_rate,
        seed=args.seed,
        concurrency=args.concurrency,
        max_retries=max(0, args.max_retries),
        timeout=args.timeout,
        live=not args.no_live and sys.stdout.isatty(),
        summary_file=args.summary_file,
    )
