"""Live statistics: counts by outcome and latency percentiles."""

import math
import time
from collections import Counter
from dataclasses import dataclass, field
from typing import Any

from rich.table import Table


def percentile(sorted_values: list[float], pct: float) -> float | None:
    """Nearest-rank percentile of an already sorted list."""
    if not sorted_values:
        return None
    rank = max(1, math.ceil(pct / 100.0 * len(sorted_values)))
    return sorted_values[min(rank, len(sorted_values)) - 1]


@dataclass
class Stats:
    started_at: float = field(default_factory=time.monotonic)
    sent: int = 0  # payments attempted (retries of the same payment are not counted again)
    accepted: int = 0  # payments that ended in 202
    failed: int = 0  # payments that ended in an error after retries
    retries: int = 0
    replays: int = 0  # responses with Idempotency-Replayed: true
    statuses: Counter[int] = field(default_factory=Counter)
    errors: Counter[str] = field(default_factory=Counter)
    scenarios: Counter[str] = field(default_factory=Counter)
    latencies_ms: list[float] = field(default_factory=list)

    def record_response(self, status: int, latency_s: float, *, replayed: bool) -> None:
        self.statuses[status] += 1
        self.latencies_ms.append(latency_s * 1000.0)
        if replayed:
            self.replays += 1

    def record_error(self, kind: str) -> None:
        self.errors[kind] += 1

    @property
    def elapsed(self) -> float:
        return max(time.monotonic() - self.started_at, 1e-9)

    def _class_count(self, low: int, high: int) -> int:
        return sum(count for status, count in self.statuses.items() if low <= status < high)

    def latency(self) -> dict[str, float | None]:
        ordered = sorted(self.latencies_ms)
        return {
            "p50": percentile(ordered, 50),
            "p95": percentile(ordered, 95),
            "p99": percentile(ordered, 99),
            "max": ordered[-1] if ordered else None,
        }

    def summary(self) -> dict[str, Any]:
        latency = self.latency()
        return {
            "durationSeconds": round(self.elapsed, 1),
            "sent": self.sent,
            "accepted": self.accepted,
            "failed": self.failed,
            "achievedTps": round(self.sent / self.elapsed, 2),
            "responses": {
                "202": self.statuses.get(202, 0),
                "4xx": self._class_count(400, 500),
                "5xx": self._class_count(500, 600),
                "byStatus": {str(status): count for status, count in sorted(self.statuses.items())},
            },
            "retries": self.retries,
            "idempotentReplays": self.replays,
            "transportErrors": dict(self.errors),
            "latencyMs": {key: round(value, 1) if value is not None else None for key, value in latency.items()},
            "scenarios": dict(sorted(self.scenarios.items())),
        }

    def render(self, title: str) -> Table:
        latency = self.latency()

        def fmt(value: float | None) -> str:
            return "-" if value is None else f"{value:,.1f} ms"

        table = Table(title=title, show_header=False, min_width=48)
        table.add_column("metric", style="bold")
        table.add_column("value", justify="right")
        table.add_row("elapsed", f"{self.elapsed:,.0f} s")
        table.add_row("sent", f"{self.sent:,} ({self.sent / self.elapsed:,.1f}/s)")
        table.add_row("202 accepted", f"{self.statuses.get(202, 0):,}")
        table.add_row("4xx", f"{self._class_count(400, 500):,}")
        table.add_row("5xx", f"{self._class_count(500, 600):,}")
        table.add_row("transport errors", f"{sum(self.errors.values()):,}")
        table.add_row("retries / replays", f"{self.retries:,} / {self.replays:,}")
        table.add_row("latency p50", fmt(latency["p50"]))
        table.add_row("latency p95", fmt(latency["p95"]))
        table.add_row("latency p99", fmt(latency["p99"]))
        for scenario, count in sorted(self.scenarios.items()):
            table.add_row(f"  {scenario}", f"{count:,}")
        return table
