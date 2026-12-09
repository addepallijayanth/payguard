# syntax=docker/dockerfile:1.7
# PayGuard traffic simulator. Build context: tools/simulator
#   docker build -t payguard/simulator:local tools/simulator
#   docker compose --profile sim run --rm simulator \
#     --base-url http://api-gateway:8080 --keycloak-url http://keycloak:8080 --tps 5 --duration 120 \
#     --scenario mixed --fraud-rate 0.03

ARG PYTHON_IMAGE=python:3.13-slim

FROM ghcr.io/astral-sh/uv:0.13.13 AS uv

FROM ${PYTHON_IMAGE} AS builder
COPY --from=uv /uv /uvx /bin/
ENV UV_COMPILE_BYTECODE=1 \
    UV_LINK_MODE=copy \
    UV_PYTHON_DOWNLOADS=0 \
    UV_PROJECT_ENVIRONMENT=/app/.venv
WORKDIR /app
COPY pyproject.toml uv.lock* ./
RUN --mount=type=cache,target=/root/.cache/uv \
    if [ -f uv.lock ]; then uv sync --locked --no-dev --no-install-project; \
    else uv sync --no-dev --no-install-project; fi

FROM ${PYTHON_IMAGE} AS runtime
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PATH="/app/.venv/bin:${PATH}"
RUN groupadd --system --gid 10001 app \
    && useradd --system --uid 10001 --gid app --home-dir /app --no-create-home --shell /usr/sbin/nologin app
WORKDIR /app
COPY --from=builder /app/.venv /app/.venv
COPY --chown=app:app simulator ./simulator
USER app
ENTRYPOINT ["python", "-m", "simulator"]
CMD ["--help"]
