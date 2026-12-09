"""REST endpoints (contracts section 6.4). Paths keep the /api/fraud prefix: the gateway forwards as-is."""

import asyncio
import logging
from typing import Annotated

from fastapi import APIRouter, Depends, Path
from fastapi.responses import JSONResponse, Response
from prometheus_client import CONTENT_TYPE_LATEST, REGISTRY, generate_latest
from redis.exceptions import RedisError

from app.auth import Principal, require_roles
from app.container import Services, get_services
from app.errors import ProblemError
from app.network import build_network
from app.rules.engine import RuleValidationError
from app.rules.manager import RulesConflictError
from app.schemas import (
    DriftReport,
    HealthResponse,
    ModelInfo,
    NetworkGraph,
    RiskScored,
    RulesConfig,
    WhatIfScoreRequest,
)

logger = logging.getLogger(__name__)

ServicesDep = Annotated[Services, Depends(get_services)]
AnalystOrAdmin = Annotated[Principal, Depends(require_roles("ANALYST", "ADMIN"))]
AdminOnly = Annotated[Principal, Depends(require_roles("ADMIN"))]

router = APIRouter(prefix="/api/fraud", tags=["fraud"])
ops_router = APIRouter(tags=["operations"])


@router.post("/score", response_model=RiskScored, summary="What-if scoring (dry run, no state changes)")
async def score_payment(body: WhatIfScoreRequest, _: AnalystOrAdmin, services: ServicesDep) -> RiskScored:
    return await services.scoring.score(body, dry_run=True)


@router.get("/model", response_model=ModelInfo, summary="Active model metadata and offline metrics")
async def model_info(_: AnalystOrAdmin, services: ServicesDep) -> ModelInfo:
    return services.model.model_info(services.rules.current.thresholds)


@router.get("/rules", response_model=RulesConfig, summary="Active rules, thresholds and blocked countries")
async def get_rules(_: AnalystOrAdmin, services: ServicesDep) -> RulesConfig:
    return services.rules.current.config


@router.put("/rules", response_model=RulesConfig, summary="Replace the rules (validated, hot-reloaded everywhere)")
async def put_rules(body: RulesConfig, principal: AdminOnly, services: ServicesDep) -> RulesConfig:
    try:
        ruleset = await services.rules.update(body)
    except RuleValidationError as exc:
        raise ProblemError(422, "Invalid rules", "One or more rules are invalid", errors=exc.errors) from exc
    except RulesConflictError as exc:
        raise ProblemError(409, "Conflict", str(exc)) from exc
    logger.info("rules replaced", extra={"actor": principal.username, "rulesVersion": ruleset.version})
    return ruleset.config


@router.get("/network/{account_id}", response_model=NetworkGraph, summary="Accounts linked via devices/IPs")
async def account_network(
    account_id: Annotated[str, Path(min_length=1, max_length=64)], _: AnalystOrAdmin, services: ServicesDep
) -> NetworkGraph:
    return await build_network(services.store, account_id)


@router.get("/drift", response_model=DriftReport, summary="Population stability index per feature")
async def drift_report(_: AnalystOrAdmin, services: ServicesDep) -> DriftReport:
    return services.drift.latest or await services.drift.compute()


@ops_router.get("/health", response_model=HealthResponse, summary="Readiness: Redis and model status")
async def health(services: ServicesDep) -> JSONResponse:
    try:
        redis_up = bool(await asyncio.wait_for(services.redis.ping(), timeout=1.0))
    except (RedisError, OSError, TimeoutError):
        redis_up = False
    body = HealthResponse(
        status="UP" if redis_up else "DOWN",
        redis="UP" if redis_up else "DOWN",
        kafka=services.kafka.status if services.kafka is not None else "DISABLED",
        model_loaded=services.model.is_ml_model,
        model_version=services.model.version,
        rules_version=services.rules.current.version,
    )
    return JSONResponse(body.model_dump(mode="json"), status_code=200 if redis_up else 503)


@ops_router.get("/health/live", summary="Liveness: the process is serving requests")
async def liveness() -> dict[str, str]:
    return {"status": "UP"}


@ops_router.get("/metrics", summary="Prometheus metrics", include_in_schema=False)
async def metrics() -> Response:
    return Response(generate_latest(REGISTRY), media_type=CONTENT_TYPE_LATEST)
