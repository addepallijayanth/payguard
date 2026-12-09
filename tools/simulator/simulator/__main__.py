"""Entry point: ``python -m simulator --tps 20 --duration 300 --fraud-rate 0.03 --scenario mixed``."""

import asyncio
import json
import os
import sys

from rich.console import Console

from simulator.config import parse_args
from simulator.runner import Simulator


def main(argv: list[str] | None = None) -> int:
    config = parse_args(argv)
    console = Console(stderr=True)  # stdout carries only the final JSON summary
    if not os.environ.get("PAYGUARD_DEMO_PASSWORD"):
        console.print("[dim]PAYGUARD_DEMO_PASSWORD not set: using the documented demo password[/dim]")
    try:
        summary = asyncio.run(Simulator(config, console).run())
    except ValueError as exc:
        console.print(f"[bold red]cannot start:[/bold red] {exc}")
        return 2
    except KeyboardInterrupt:
        return 130
    text = json.dumps(summary, indent=2, default=str)
    print(text)
    if config.summary_file is not None:
        config.summary_file.write_text(text + "\n", encoding="utf-8")
    # Non-zero when nothing got through: usually wrong URLs, credentials or a stack that is down.
    return 0 if summary["sent"] == 0 or summary["accepted"] > 0 else 1


if __name__ == "__main__":
    sys.exit(main())
