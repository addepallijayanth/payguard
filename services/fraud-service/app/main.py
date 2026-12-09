"""FastAPI application factory and lifespan (``uvicorn app.main:app``)."""

import asyncio
import logging
import re
from collections.abc import AsyncIterator, Callable
from contextlib import asynccontextmanager
from typing import Any, Final

from fastapi import FastAPI
from redis.asyncio import Redis
from redis.exceptions import RedisError
from starlette.datastructures import MutableHeaders
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from app import __version__
from app.api import ops_router, router
from app.auth import TokenVerifier
from app.config import Settings, get_settings
from app.container import Services
from app.drift import DriftMonitor
from app.errors import install_exception_handlers
from app.features.engine import FeatureEngine
from app.features.redis_store import RedisFeatureStore
from app.feedback import FeedbackStore
from app.ids import new_event_id
from app.kafka.runtime import KafkaRuntime
from app.logging_setup import configure_logging, correlation_id_var
from app.metrics import set_model_info
from app.model.scorer import load_risk_model
from app.rules.engine import load_rules_file
from app.rules.manager import RulesManager
from app.scoring import ScoringService
from app.telemetry import configure_tracing

logger = logging.getLogger(__name__)

SHUTDOWN_TIMEOUT_S: Final = 15.0
_SAFE_CORRELATION_ID = re.compile(r"^[A-Za-z0-9._:-]{1,128}$")
_UNTRACED_PATHS: Final = frozenset({"/health", "/health/live", "/metrics"})


class CorrelationIdMiddleware:
    """Reads/creates ``X-Correlation-Id``, exposes it to logs and echoes it on every response."""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        incoming = next(
            (value.decode("latin-1") for name, value in scope.get("headers", ()) if name == b"x-correlation-id"),
            None,
        )
        correlation_id = incoming if incoming and _SAFE_CORRELATION_ID.match(incoming) else new_event_id()
        token = correlation_id_var.set(correlation_id)

        async def send_with_header(message: Message) -> None:
            if message["type"] == "http.response.start":
                MutableHeaders(scope=message).append("X-Correlation-Id", correlation_id)
            await send(message)

        try:
            await self.app(scope, receive, send_with_header)
        finally:
            correlation_id_var.reset(token)


def _create_redis(settings: Settings) -> Redis:
    # RESP2 on the wire: redis-py 8 defaults to RESP3; pinning keeps response shapes predictable
    # across Valkey/Redis versions and identical to the fakeredis-backed tests.
    return Redis.from_url(
        settings.redis_url,
        decode_responses=True,
        protocol=2,
        socket_connect_timeout=2.0,
        socket_timeout=2.0,
        health_check_interval=30,
    )


async def _build_services(settings: Settings, redis_factory: Callable[[], Redis] | None) -> Services:
    redis = redis_factory() if redis_factory is not None else _create_redis(settings)
    model = load_risk_model(settings.model_dir)
    set_model_info(model.version)
    rules = RulesManager(redis, load_rules_file(settings.rules_file), settings.rules_poll_interval_seconds)
    try:
        await rules.refresh()
    except RedisError as exc:
        logger.warning("runtime rules unavailable at startup, using file defaults", extra={"error": str(exc)})
    store = RedisFeatureStore(redis)
    engine = FeatureEngine(store)
    feedback = FeedbackStore(redis, settings.drift_window_size)
    scoring = ScoringService(engine, rules, model, feedback)
    drift = DriftMonitor(
        redis,
        model.reference_histograms,
        min_samples=settings.drift_min_samples,
        interval_seconds=settings.drift_interval_seconds,
    )
    return Services(
        settings=settings,
        redis=redis,
        store=store,
        engine=engine,
        rules=rules,
        model=model,
        scoring=scoring,
        drift=drift,
        kafka=KafkaRuntime(settings, redis, scoring, engine, feedback) if settings.kafka_enabled else None,
        token_verifier=TokenVerifier(settings) if settings.auth_enabled else None,
    )


def _exclude_from_telemetry(scope: dict[str, Any]) -> bool:
    return scope.get("path") in _UNTRACED_PATHS


def create_app(
    settings: Settings | None = None, *, redis_factory: Callable[[], Redis] | None = None
) -> FastAPI:
    settings = settings or get_settings()
    configure_logging(settings.log_level, settings.otel_service_name)
    tracer_provider = configure_tracing(settings)

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        services = await _build_services(settings, redis_factory)
        app.state.services = services
        stop = asyncio.Event()
        tasks = [
            asyncio.create_task(services.rules.run_poller(stop), name="rules-poller"),
            asyncio.create_task(services.drift.run(stop), name="drift-monitor"),
        ]
        if services.kafka is not None:
            tasks.append(asyncio.create_task(services.kafka.run(stop), name="kafka-runtime"))
        logger.info(
            "fraud-service started",
            extra={
                "modelVersion": services.model.version,
                "rulesVersion": services.rules.current.version,
                "kafkaEnabled": settings.kafka_enabled,
                "authEnabled": settings.auth_enabled,
            },
        )
        try:
            yield
        finally:
            stop.set()
            done, pending = await asyncio.wait(tasks, timeout=SHUTDOWN_TIMEOUT_S)
            for task in pending:
                task.cancel()
            await asyncio.gather(*pending, return_exceptions=True)
            for task in done:
                if not task.cancelled() and (error := task.exception()) is not None:
                    logger.error("background task failed", exc_info=error, extra={"task": task.get_name()})
            await services.redis.aclose()
            tracer_provider.force_flush(timeout_millis=5000)
            logger.info("fraud-service stopped")

    app = FastAPI(
        title="PayGuard Fraud Service",
        version=__version__,
        description="Real-time fraud scoring: shared feature engine, XGBoost + IsolationForest, safe rules.",
        lifespan=lifespan,
        telemetry={
            "tracer_provider": tracer_provider,
            "exclude": _exclude_from_telemetry,
            "auto_configure": False,
        },
    )
    app.add_middleware(CorrelationIdMiddleware)
    install_exception_handlers(app)
    app.include_router(ops_router)
    app.include_router(router)
    return app


app = create_app()
