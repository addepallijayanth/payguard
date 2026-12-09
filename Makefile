# PayGuard developer commands (macOS/Linux/WSL/Git Bash). Windows PowerShell users: see scripts/payguard.ps1.
COMPOSE ?= docker compose

.PHONY: help up up-ai down clean ps logs build test test-java test-python test-web sim load-test smoke chaos-fraud ledger k8s-up k8s-down

help: ## Show this help
	@grep -E '^[a-zA-Z_-]+:.*?## ' $(MAKEFILE_LIST) | awk 'BEGIN {FS = ":.*?## "}; {printf "  \033[36m%-14s\033[0m %s\n", $$1, $$2}'

up: ## Build and start the core platform + observability
	$(COMPOSE) up -d --build
	@echo "App http://localhost:3000  |  API http://localhost:8080/swagger-ui.html  |  Grafana http://localhost:3001"

up-ai: ## Same as up, plus the local LLM and the AI copilot
	$(COMPOSE) --profile ai up -d --build

down: ## Stop everything (keeps data)
	$(COMPOSE) --profile ai --profile sim --profile ml --profile cdc down

clean: ## Stop everything and delete all data volumes
	$(COMPOSE) --profile ai --profile sim --profile ml --profile cdc down -v

ps: ## Container status
	$(COMPOSE) ps

logs: ## Follow logs of the PayGuard services
	$(COMPOSE) logs -f payment-service account-service case-service fraud-service api-gateway notification-service

build: ## Build all images
	$(COMPOSE) --profile ai --profile sim build

test: test-java test-python test-web ## Run every test suite

test-java: ## Java unit + integration tests (needs Docker for Testcontainers)
	mvn -B -ntp verify

test-python: ## fraud-service and simulator tests
	cd services/fraud-service && uv sync && uv run pytest
	cd tools/simulator && uv sync && uv run pytest

test-web: ## Frontend lint, unit tests and build
	cd web && npm install && npm run lint && npm run test -- --run && npm run build

sim: ## Generate realistic traffic with fraud patterns (SIM_TPS, SIM_DURATION, SIM_SCENARIO)
	$(COMPOSE) --profile sim run --rm simulator

smoke: ## k6 smoke test
	k6 run perf/k6/smoke.js

load-test: ## k6 load test
	k6 run perf/k6/payment-load.js

chaos-fraud: ## Chaos: stop fraud-service under load and watch payments fail safe to review
	bash chaos/kill-fraud-service.sh

ledger: ## Verify the ledger reconciles (admin token)
	bash chaos/verify-ledger.sh

k8s-up: ## Local Kubernetes (kind) with operators, KEDA and the Helm chart
	bash deploy/k8s/bootstrap.sh

k8s-down: ## Delete the kind cluster
	bash deploy/k8s/teardown.sh
