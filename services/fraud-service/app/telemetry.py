"""OpenTelemetry tracing: SDK provider (OTLP/HTTP export when configured) and Kafka propagation.

FastAPI >= 0.142 instruments HTTP requests natively through opentelemetry-api; the provider
built here is passed to ``FastAPI(telemetry=...)`` so no separate instrumentation package is
needed (it would produce duplicate server spans).
"""

from collections.abc import Iterable

from opentelemetry import propagate, trace
from opentelemetry.context import Context
from opentelemetry.exporter.otlp.proto.http.trace_exporter import OTLPSpanExporter
from opentelemetry.sdk.resources import SERVICE_NAME, SERVICE_VERSION, Resource
from opentelemetry.sdk.trace import TracerProvider
from opentelemetry.sdk.trace.export import BatchSpanProcessor

from app import __version__
from app.config import Settings

_provider: TracerProvider | None = None

TRACER_NAME = "payguard.fraud"


def _traces_endpoint(base: str) -> str:
    base = base.rstrip("/")
    return base if base.endswith("/v1/traces") else f"{base}/v1/traces"


def configure_tracing(settings: Settings) -> TracerProvider:
    """Create (once per process) and register the global tracer provider."""
    global _provider  # the OTel global provider can only be set once per process
    if _provider is not None:
        return _provider
    provider = TracerProvider(
        resource=Resource.create({SERVICE_NAME: settings.otel_service_name, SERVICE_VERSION: __version__})
    )
    endpoint = (settings.otel_exporter_otlp_endpoint or "").strip()
    if endpoint:
        provider.add_span_processor(BatchSpanProcessor(OTLPSpanExporter(endpoint=_traces_endpoint(endpoint))))
    trace.set_tracer_provider(provider)
    _provider = provider
    return provider


def tracer() -> trace.Tracer:
    return trace.get_tracer(TRACER_NAME, __version__)


def extract_context(headers: Iterable[tuple[str, bytes | None]] | None) -> Context:
    """W3C trace context from Kafka record headers."""
    carrier = {
        key.lower(): value.decode("latin-1") for key, value in (headers or ()) if value is not None
    }
    return propagate.extract(carrier)


def inject_headers() -> list[tuple[str, bytes]]:
    """Kafka headers carrying the current trace context (``traceparent``/``tracestate``)."""
    carrier: dict[str, str] = {}
    propagate.inject(carrier)
    return [(key, value.encode("latin-1")) for key, value in carrier.items()]
