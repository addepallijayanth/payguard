"""Structured JSON logging (one JSON object per line on stdout, shipped to Loki by Alloy)."""

import json
import logging
import sys
from contextvars import ContextVar
from datetime import UTC, datetime
from typing import Any, Final

from opentelemetry import trace

correlation_id_var: ContextVar[str | None] = ContextVar("correlation_id", default=None)

_RESERVED: Final = frozenset(
    vars(logging.LogRecord("", logging.INFO, "", 0, "", None, None)).keys()
    | {"message", "asctime", "taskName", "color_message"}
)
_QUIET_PATHS: Final = ("/health", "/metrics")


class JsonFormatter(logging.Formatter):
    """Render records as JSON with trace/correlation context and any ``extra=`` fields."""

    def __init__(self, service: str) -> None:
        super().__init__()
        self._service = service

    def format(self, record: logging.LogRecord) -> str:
        payload: dict[str, Any] = {
            "timestamp": datetime.fromtimestamp(record.created, tz=UTC)
            .isoformat(timespec="milliseconds")
            .replace("+00:00", "Z"),
            "level": record.levelname,
            "logger": record.name,
            "message": record.getMessage(),
            "service": self._service,
        }
        correlation_id = correlation_id_var.get()
        if correlation_id:
            payload["correlationId"] = correlation_id
        span_context = trace.get_current_span().get_span_context()
        if span_context.is_valid:
            payload["traceId"] = format(span_context.trace_id, "032x")
            payload["spanId"] = format(span_context.span_id, "016x")
        payload.update(
            {key: value for key, value in vars(record).items() if key not in _RESERVED and not key.startswith("_")}
        )
        if record.exc_info:
            payload["exception"] = self.formatException(record.exc_info)
        return json.dumps(payload, default=str, ensure_ascii=False)


class _QuietAccessFilter(logging.Filter):
    """Drop uvicorn access-log lines for probe and scrape endpoints."""

    def filter(self, record: logging.LogRecord) -> bool:
        args = record.args
        if isinstance(args, tuple) and len(args) >= 3:
            path = str(args[2]).split("?", 1)[0]
            return path not in _QUIET_PATHS and not path.startswith("/health/")
        return True


def configure_logging(level: str, service: str) -> None:
    """Install the JSON formatter on the root logger and route uvicorn's loggers through it."""
    handler = logging.StreamHandler(sys.stdout)
    handler.setFormatter(JsonFormatter(service))
    root = logging.getLogger()
    root.handlers = [handler]
    root.setLevel(level.upper())
    for name in ("uvicorn", "uvicorn.error", "uvicorn.access"):
        uvicorn_logger = logging.getLogger(name)
        uvicorn_logger.handlers = []
        uvicorn_logger.propagate = True
    access = logging.getLogger("uvicorn.access")
    if not any(isinstance(f, _QuietAccessFilter) for f in access.filters):
        access.addFilter(_QuietAccessFilter())
    # aiokafka logs every reconnect attempt at INFO/ERROR; keep the noise down.
    logging.getLogger("aiokafka").setLevel(logging.WARNING)
