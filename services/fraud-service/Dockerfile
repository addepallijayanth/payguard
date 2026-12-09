# syntax=docker/dockerfile:1.7
# PayGuard fraud-service. Build context: services/fraud-service
#   docker build -t payguard/fraud-service:local services/fraud-service
# The image always ships a model: synthetic data is generated with a fixed seed and the model is
# trained during the build (stage "trainer"), then only the artifacts are copied to the runtime.

ARG PYTHON_IMAGE=python:3.13-slim

FROM ghcr.io/astral-sh/uv:0.13.13 AS uv

FROM ${PYTHON_IMAGE} AS base
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1
# libgomp1: OpenMP runtime required by XGBoost wheels on Debian slim images.
RUN apt-get update \
    && apt-get install -y --no-install-recommends libgomp1 \
    && rm -rf /var/lib/apt/lists/*

FROM base AS builder
COPY --from=uv /uv /uvx /bin/
ENV UV_COMPILE_BYTECODE=1 \
    UV_LINK_MODE=copy \
    UV_PYTHON_DOWNLOADS=0 \
    UV_PROJECT_ENVIRONMENT=/app/.venv
WORKDIR /app
# uv.lock is optional: with a committed lockfile the build is fully reproducible (--locked).
COPY pyproject.toml uv.lock* ./
RUN --mount=type=cache,target=/root/.cache/uv \
    if [ -f uv.lock ]; then uv sync --locked --no-dev --no-install-project; \
    else uv sync --no-dev --no-install-project; fi
COPY app ./app
COPY training ./training

FROM builder AS trainer
ARG TRAINING_SEED=42
ARG TRAINING_CUSTOMERS=2000
ARG TRAINING_DAYS=90
ARG TRAINING_FRAUD_RATE=0.025
RUN /app/.venv/bin/python -m training.generate_data \
        --customers "${TRAINING_CUSTOMERS}" --days "${TRAINING_DAYS}" \
        --fraud-rate "${TRAINING_FRAUD_RATE}" --seed "${TRAINING_SEED}" --out /tmp/data/transactions.csv \
    && /app/.venv/bin/python -m training.train \
        --data /tmp/data/transactions.csv --out /app/models/current --seed "${TRAINING_SEED}" \
    && /app/.venv/bin/python -m training.evaluate \
        --data /tmp/data/transactions.csv --model-dir /app/models/current \
        --out /app/models/current/evaluation.json

FROM base AS runtime
LABEL org.opencontainers.image.title="payguard-fraud-service" \
      org.opencontainers.image.description="PayGuard real-time fraud scoring (FastAPI, XGBoost, rules)"
RUN groupadd --system --gid 10001 app \
    && useradd --system --uid 10001 --gid app --home-dir /app --no-create-home --shell /usr/sbin/nologin app
WORKDIR /app
COPY --from=builder /app/.venv /app/.venv
COPY --chown=app:app app ./app
COPY --from=trainer --chown=app:app /app/models/current ./models/current
ENV PATH="/app/.venv/bin:${PATH}" \
    MODEL_DIR=/app/models/current \
    RULES_FILE=/app/app/rules/rules.yaml
USER app
EXPOSE 8000
HEALTHCHECK --interval=15s --timeout=5s --start-period=30s --retries=3 \
    CMD ["python", "-c", "import sys, urllib.request; sys.exit(0 if urllib.request.urlopen('http://127.0.0.1:8000/health', timeout=4).status == 200 else 1)"]
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
