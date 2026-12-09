"""Discovery, scheduling (token bucket + delayed scenario steps) and live reporting."""

import asyncio
import contextlib
import heapq
import itertools
import random
import signal
import time
from collections.abc import AsyncIterator, Callable
from dataclasses import asdict
from typing import Any

import httpx
from rich.console import Console
from rich.live import Live

from simulator import __version__
from simulator.auth import TokenManager
from simulator.client import ApiClient
from simulator.config import SimulatorConfig
from simulator.directory import discover
from simulator.ratelimit import TokenBucket
from simulator.scenarios import PlannedPayment, ScenarioPlanner
from simulator.stats import Stats


class Simulator:
    def __init__(self, config: SimulatorConfig, console: Console) -> None:
        self._config = config
        self._console = console
        self._stop = asyncio.Event()

    def _log(self, message: str) -> None:
        self._console.print(f"[dim]{time.strftime('%H:%M:%S')}[/dim] {message}", highlight=False)

    def _install_signal_handlers(self) -> None:
        loop = asyncio.get_running_loop()
        for signum in (signal.SIGINT, signal.SIGTERM):
            with contextlib.suppress(NotImplementedError, RuntimeError, ValueError):  # e.g. Windows
                loop.add_signal_handler(signum, self._stop.set)

    async def run(self) -> dict[str, Any]:
        config = self._config
        stats = Stats()
        self._install_signal_handlers()
        limits = httpx.Limits(max_connections=config.concurrency + 8, max_keepalive_connections=config.concurrency)
        async with httpx.AsyncClient(
            timeout=config.timeout, limits=limits, headers={"User-Agent": f"payguard-simulator/{__version__}"}
        ) as http:
            tokens = TokenManager(http, config.token_url, config.client_id, config.password)
            api = ApiClient(http, config.base_url, tokens, stats, config.max_retries)
            self._log(f"discovering accounts for {len(config.users)} users via {config.base_url}")
            directory = await discover(api, config.users, self._log)
            planner = ScenarioPlanner(
                directory, random.Random(config.seed), scenario=config.scenario, fraud_rate=config.fraud_rate
            )
            self._log(
                f"{len(planner.personas)} customers and {len(directory.merchants)} merchants ready; "
                f"scenario={config.scenario} tps={config.tps:g} duration={config.duration:g}s"
            )
            stats.started_at = time.monotonic()
            await self._drive(planner, api, stats)
        settings = {key: value for key, value in asdict(config).items() if key not in ("password", "summary_file")}
        return {"config": {**settings, "users": list(config.users)}, **stats.summary()}

    async def _drive(self, planner: ScenarioPlanner, api: ApiClient, stats: Stats) -> None:
        config = self._config
        bucket = TokenBucket(config.tps)
        slots = asyncio.Semaphore(config.concurrency)
        inflight: set[asyncio.Task[None]] = set()
        due: list[tuple[float, int, PlannedPayment]] = []
        order = itertools.count()
        loop = asyncio.get_running_loop()
        deadline = loop.time() + config.duration

        async def send(payment: PlannedPayment) -> None:
            try:
                await api.create_payment(payment)
            finally:
                slots.release()

        async with self._reporting(stats):
            while not self._stop.is_set() and (now := loop.time()) < deadline:
                if not due or due[0][0] > now:
                    for payment in planner.next_batch():
                        heapq.heappush(due, (now + payment.delay_s, next(order), payment))
                due_at, _, payment = due[0]
                if due_at > now:
                    await asyncio.sleep(min(due_at - now, deadline - now))
                    continue
                heapq.heappop(due)
                await bucket.acquire()
                await slots.acquire()
                task = asyncio.create_task(send(payment))
                inflight.add(task)
                task.add_done_callback(inflight.discard)
            if inflight:
                self._log(f"waiting for {len(inflight)} in-flight requests")
                await asyncio.wait(inflight, timeout=config.timeout * (config.max_retries + 1) + 5)

    @contextlib.asynccontextmanager
    async def _reporting(self, stats: Stats) -> AsyncIterator[None]:
        title = f"PayGuard simulator · {self._config.scenario} · {self._config.tps:g} TPS"
        if self._config.live:
            with Live(stats.render(title), console=self._console, refresh_per_second=4) as live:
                refresher = asyncio.create_task(self._every(0.5, lambda: live.update(stats.render(title))))
                try:
                    yield
                finally:
                    refresher.cancel()
                    await asyncio.gather(refresher, return_exceptions=True)
                    live.update(stats.render(title))
        else:

            def progress() -> None:
                latency = stats.latency()
                p95 = f"{latency['p95']:.0f}ms" if latency["p95"] is not None else "-"
                self._log(
                    f"sent={stats.sent} 202={stats.statuses.get(202, 0)} failed={stats.failed} "
                    f"retries={stats.retries} p95={p95}"
                )

            reporter = asyncio.create_task(self._every(5.0, progress))
            try:
                yield
            finally:
                reporter.cancel()
                await asyncio.gather(reporter, return_exceptions=True)

    @staticmethod
    async def _every(interval: float, action: Callable[[], None]) -> None:
        while True:
            await asyncio.sleep(interval)
            action()
