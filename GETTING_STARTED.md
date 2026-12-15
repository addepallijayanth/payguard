# Getting started on your own laptop

This guide takes a fresh machine to a running PayGuard. Everything is free. Windows commands are shown first; macOS/Linux
equivalents follow where they differ.

> **Minimum:** 16 GB RAM (core stack ~6 GB, with the AI profile ~10 GB), 25 GB free disk, a 64-bit CPU with
> virtualisation enabled.

---

## 1. Install the tools

### Required (to run everything)
| Tool | Why | Windows | macOS / Linux |
|---|---|---|---|
| Docker Desktop | runs the whole platform | `winget install Docker.DockerDesktop` | docker.com/products/docker-desktop (Linux: Docker Engine + Compose plugin) |
| Git | version control, Git Bash for scripts | `winget install Git.Git` | `brew install git` / package manager |

Docker Desktop is free for personal use. On Windows it uses WSL 2; let the installer enable it, then reboot.

**Give Docker enough memory.** Docker Desktop → Settings → Resources: at least **10 GB** memory (12 GB for the AI
profile) and 4+ CPUs. On Windows with WSL 2, create `%UserProfile%\.wslconfig`:

```ini
[wsl2]
memory=12GB
processors=6
```

Then run `wsl --shutdown` and restart Docker Desktop.

### Optional (to build and test outside Docker, run load tests, Kubernetes)
| Tool | Version | Windows (winget) | macOS (brew) |
|---|---|---|---|
| JDK (Temurin) | 25 | `winget install EclipseAdoptium.Temurin.25.JDK` | `brew install --cask temurin@25` |
| Maven | 3.9+ | `winget install Apache.Maven` | `brew install maven` |
| Node.js | 24 LTS | `winget install OpenJS.NodeJS.LTS` | `brew install node@24` |
| Python + uv | 3.13 | `winget install Python.Python.3.13` then `winget install astral-sh.uv` | `brew install python@3.13 uv` |
| k6 | latest | `winget install GrafanaLabs.k6` | `brew install k6` |
| kind, kubectl, Helm | latest | `winget install Kubernetes.kind Kubernetes.kubectl Helm.Helm` | `brew install kind kubectl helm` |
| Postman | latest | `winget install Postman.Postman` | `brew install --cask postman` |

A good IDE is IntelliJ IDEA Community (free) or VS Code.

---

## 2. Get the code

Copy the `payguard` folder to your laptop (or `git clone` it once you have pushed it to GitHub).

> **Windows line endings:** the `.sh` scripts must keep LF line endings. Copying the folder keeps them. If you clone with
> Git, the included `.gitattributes` handles it. If a container ever reports `bash\r: No such file or directory`, run
> `git config --global core.autocrlf input` and re-clone.

---

## 3. Start PayGuard

Open a terminal **in the `payguard` folder**:

```powershell
docker compose up -d --build
```

The first build downloads base images and Maven/npm/pip dependencies and trains the fraud model inside its image, so it
takes **10-15 minutes**. Later starts take about a minute.

Watch progress until the services are `healthy`:

```powershell
docker compose ps
```

Or use the helper: `.\scripts\payguard.ps1 up` / `.\scripts\payguard.ps1 status` (Windows), `make up` / `make ps`
(macOS/Linux).

Then open:

| | URL | Login |
|---|---|---|
| App | http://localhost:3000 | `Sanidhya-S` / `Sanidhya123!` (customer), `Deepika-P` / `Deepika123!` (analyst), `Jayanth-A` / `Jayanth123!` (admin) |
| Swagger UI | http://localhost:8080/swagger-ui.html | **Authorize** → Keycloak login |
| Grafana | http://localhost:3001 | anonymous view, or `admin` / `admin` |
| Kafka UI | http://localhost:8090 | none |
| Keycloak | http://localhost:8180 | `admin` / `admin` |

These are local demo credentials defined in `infra/keycloak/payguard-realm.json` and `compose.yaml`. Every demo
password is the first name + `123!` (the one exception is `Priyanka-S` / `Priya123!`); usernames are case-insensitive
and the email (for example `sanidhya.sharma@payguard.com`) works as the username too. All users, account numbers and
balances are listed in the [README](README.md#quick-start-only-docker-needed).

> **Changed the realm or the seed data?** Keycloak imports the realm and Flyway runs the seed only into empty
> databases. Recreate the volumes once so the new users and accounts load: `docker compose down -v`, then start again.

---

## 4. Take the 5-minute tour

1. **Customer:** log in as `Sanidhya-S` → *Send money* → pay **Swiggy Instamart** ₹1,250. Watch the timeline go
   PENDING → FUNDS_RESERVED → APPROVED → COMPLETED live. To pay a person, use the *Account number* tab and type
   `PG-000-02-IN` (Ajit Mane): the masked name "Ajit M." confirms the payee.
2. **Trigger fraud:** send another payment and open *Advanced (demo device context)*: set country `KP` (blocked
   country → declined) or send ₹2,00,000 to a merchant you never paid with a new device id (review).
3. **Analyst:** log out, log in as `Deepika-P` → *Live monitor* and *Cases*. Open the case: the risk gauge, SHAP reasons,
   linked accounts and audit trail. Approve or decline it.
4. **Traffic:** in a second terminal run the simulator:
   ```powershell
   docker compose --profile sim run --rm simulator
   ```
   The live monitor fills up and cases arrive in the queue.
5. **Observability:** Grafana → *PayGuard* dashboards; *Explore* → Tempo → search `service.name=payment-service` to
   see one payment's trace across gateway, services and Kafka; click from a trace to its logs.
6. **Admin:** log in as `Jayanth-A` → *System health* (ledger reconciles to zero, audit chain valid), *Dead letters*,
   *Fraud rules* (edit a threshold live), *Model insights* (metrics and drift).

---

## 5. Turn on the AI copilot (optional, still free)

```powershell
docker compose --profile ai up -d
```

The first run pulls two local models (`llama3.2:3b`, about 2 GB, and `nomic-embed-text`, about 270 MB). Follow along with
`docker compose logs -f ollama-pull`. After that, open a case as `Deepika-P` and use the **AI Copilot** panel: *Generate
summary*, *Draft SAR*, or chat ("Is this consistent with card testing?").

- A bigger model gives better answers if you have the RAM: set `PAYGUARD_AI_CHAT_MODEL=qwen2.5:7b` in a `.env` file
  (copy `.env.example`), then `docker compose --profile ai up -d`.
- No RAM to spare? A hosted OpenAI-compatible API also works (some providers have free tiers): see `.env.example`.
  Note that case data then leaves your machine (it is PII-redacted first).
- MCP: the copilot's read-only tools are available at `http://localhost:8085/mcp` with header `X-API-Key`
  (default `local-demo-mcp-key`). Use any MCP client, for example MCP Inspector (`npx @modelcontextprotocol/inspector`).

---

## 6. Run the tests

```powershell
# Java: unit + integration tests (Testcontainers starts Postgres/Kafka in Docker automatically)
mvn -B verify

# Python: fraud engine and simulator
cd services/fraud-service; uv sync; uv run pytest; cd ../..
cd tools/simulator; uv sync; uv run pytest; cd ../..

# Frontend: lint, unit tests, production build
cd web; npm install; npm run lint; npm run test -- --run; npm run build; cd ..

# End-to-end UI tests (stack must be running)
cd web; npx playwright install; npm run test:e2e; cd ..
```

Generate the Maven wrapper once (then `./mvnw` works without a local Maven install for anyone who clones the repo):

```powershell
mvn -N wrapper:wrapper "-Dmaven=3.9.11"
```

API tests: import `postman/PayGuard.postman_collection.json` and `postman/environments/local.postman_environment.json`
into Postman, or run them headless with Newman (see `postman/README.md`).

Load and chaos: `k6 run perf/k6/smoke.js`, `k6 run perf/k6/payment-load.js`, and the scripts in `chaos/` (run them from Git
Bash on Windows). Record your numbers in the README's *Results* table.

---

## 7. Kubernetes (optional)

From **Git Bash** (Windows) or a normal terminal (macOS/Linux):

```bash
bash deploy/k8s/bootstrap.sh            # kind cluster + operators + Helm chart
bash deploy/k8s/bootstrap.sh --with-argocd --with-monitoring   # + GitOps and kube-prometheus-stack
```

Open http://localhost (Keycloak is served under http://localhost/auth; stop the compose stack first so port 80 and
the other ports are free). Remove everything with
`bash deploy/k8s/teardown.sh`. Details: `deploy/k8s/README.md`.

---

## 8. Publish to GitHub

```powershell
git init
git add .
git commit -m "PayGuard: event-driven payments and real-time fraud platform"
git branch -M main
git remote add origin https://github.com/<your-user>/payguard.git
git push -u origin main
```

GitHub Actions (free for public repositories) then builds and tests everything on each push (`.github/workflows`).

---

## Troubleshooting

| Symptom | Fix |
|---|---|
| `port is already allocated` | Another program uses the port (often 5432, 8080, 3000). Stop it, or change the left side of the port mapping in `compose.yaml`. |
| Services restart with `OOMKilled` | Give Docker more memory (step 1); start without the AI profile. |
| Login loops or `401` on every API call | The token issuer must be `http://localhost:8180/realms/payguard`. Open the app on `localhost`, not `127.0.0.1`. |
| Keycloak shows "HTTPS required" | The realm uses `sslRequired: none` for local use; restart Keycloak with `docker compose restart keycloak`. |
| A service stays `unhealthy` | `docker compose logs <service>`. Most first-run issues are a dependency still starting; run `docker compose up -d` again. |
| Testcontainers cannot find Docker (Windows) | Make sure Docker Desktop is running; Testcontainers uses the Docker Desktop named pipe automatically. |
| AI panel says "offline" | `docker compose logs ollama-pull`; the models may still be downloading. |
| Start over completely | `docker compose --profile ai --profile sim --profile ml --profile cdc down -v` (deletes all local data). |
