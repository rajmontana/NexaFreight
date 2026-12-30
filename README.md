# NexaFreight: Multimodal Supply-Chain Digital Twin & Control Tower

A calibrated multimodal supply-chain digital twin and logistics control tower tracking shipments across **sea, rail, road, and air** — detecting disruptions, evaluating route/mode alternatives, pricing delay, demurrage, and `TTW` carbon trade-offs, and answering operational queries through a guarded semantic-SQL Copilot.

[![Live Control Tower](https://img.shields.io/badge/Live-nexafreight.vercel.app-0F766E?style=flat-square&logo=vercel)](https://nexafreight.vercel.app)
[![Backend](https://img.shields.io/badge/Backend-FastAPI%20%7C%20Python%203.11+-009688?style=flat-square&logo=fastapi)](https://fastapi.tiangolo.com/)
[![Frontend](https://img.shields.io/badge/Frontend-Next.js%2016%20%7C%20React%2019-111827?style=flat-square&logo=next.js)](https://nextjs.org/)
[![Database](https://img.shields.io/badge/Database-PostgreSQL%2016%20%7C%20Supabase-3ECF8E?style=flat-square&logo=supabase)](https://supabase.com/)
[![Container](https://img.shields.io/badge/Docker-Non--Root%20UID%2010001-2563EB?style=flat-square&logo=docker)](docker/Dockerfile.backend)

---

## Architecture Overview

- **Frontend (`frontend/`):** Next.js `16.4`, React `19.2`, TypeScript, MapLibre GL `6` (`2D ↔ 3D` globe/mercator switching with custom hub badges and right-sized isometric freight sprites), automatic **zero-WebGL2 SVG fallback** (`FallbackWorldMap`), Recharts, Framer Motion. Same-origin reverse proxy (`/api/nexa/*`) keeps backend origins and credentials out of browser URLs; SSE streams authenticate with short-lived single-use tickets.
- **Backend (`backend/`):** FastAPI with async SQLAlchemy `2.0` (`asyncpg` / `aiosqlite`), Pydantic `2.9`, eager-loaded ORM routes (`selectinload`), Alembic migrations, and non-root Docker execution (`UID 10001`).
- **Database:** PostgreSQL `16` on **Supabase** (`eu-west-1`) in production; SQLite (`./data/nexafreight.db`) for local development and fast unit tests. `audit_logs` is protected by append-only update/delete/truncate triggers (`ERRCODE P0001` on PostgreSQL).
- **Routing & Optimization:** Multi-objective Yen's *k*-shortest-paths / Pareto planner (`backend/src/nexafreight/services/planner.py`) with normalized, distinct urgency profiles (`CRITICAL`, `STANDARD`, `ECONOMY`, `GREEN`), `searoute` marine routing, and ORS/rail geometry adapters.
- **AI Copilot Guardrail:** Governed YAML semantic layer (`backend/semantic/nexafreight_semantic.yaml`) compiled to AST-checked (`sqlglot`) read-only SQL with provider cascade (`Groq` → `Gemini` → optional `Ollama` → deterministic rules fallback).

---

## Empirical vs. Calibrated / Simulated Data Matrix

Every API response and UI card carries an explicit provenance chip so measured references are never confused with synthetic telemetry:

| Layer | Provenance | Ground Truth / Source |
| :--- | :---: | :--- |
| Ports (`17`), warehouses/ICDs (`27`), corridors (`39`) | `REAL` / `DERIVED` | UN/LOCODE coordinates, Indian corridor topology, `searoute` maritime distances |
| Red Sea → Cape diversion drill | `DERIVED` | `searoute` measured (artifact `1.70×` / `+199h`, live drill `1.71×` / `+202h` Nhava Sheva–Rotterdam; UNCTAD band `+40–70%`) |
| FX (`fx.usd_inr = 95.8`), freight, demurrage, SLA LD | `CALIBRATED` | Single shared constant (`DEFAULT_USD_INR`), `backend/eval/references.yaml` (ECB 2026-09-27, JNPT, DPIIT-NCAER, Indian LD norms) |
| CO₂ emission factors (`SEA 8`, `RAIL 28`, `ROAD 62`, `AIR 602` g/t-km) | `CALIBRATED` | Explicitly declared **`TTW`** basis (`CO2_EMISSION_BASIS = "TTW"`); see [backend/eval/co2_basis.md](backend/eval/co2_basis.md) |
| ETA quantile bands (`LANE_QUANTILES_TABLE`) | `DERIVED` | Empirical DataCo mode offsets (`AIR [1,1,1]`, `RAIL [0,2,4]`, `SEA [-2,0,2]` days; `ROAD [0,1,2]` heuristic) |
| Active positions, drip orders, replay streams | `SIMULATED` | Kinematic dead-reckoning / `calculate_freight_cost`-derived shipping costs (no disconnected uniform draws) |

---

## Verified Quantitative Highlights

- **Network Geometry:** `17` ports, `27` warehouses/ICDs, `39` multimodal routes; `searoute` Red Sea/Cape drill verified (`1.70×–1.74×` India–EU, `1.25×` Singapore–EU).
- **Copilot SQL Guardrail:** `30/30` deterministic capability, regression, and adversarial tasks in `backend/eval/copilot_tasks.json` (read-only transactions, AST allowlist, SHA-256 audit hashes).
- **Planner Weight Separation:** Normalized urgency profiles (`CRITICAL`, `STANDARD`, `ECONOMY`, `GREEN`) produce distinct composite scores and top-1 rankings in `backend/scripts/30_benchmark_planner_baselines.py`.
- **Financial & Exposure Accounting:** Demurrage (`4` free days, `INR 5,500/box/day ÷ 95.8`, `2×` after 7 billable days), SLA LD (`0.5%/week`, weekly rounding, `10%` cap), freight (`SEA $0.012`, `RAIL $0.0146`, `ROAD $0.0334`, `AIR $0.90` USD/t-km pinned vs `₹72/95.8 = $0.752`), and exposure windows split cleanly into `upcoming` + `overdue_unsettled`.
- **Carbon Accounting (`TTW`):** `SEA 8.0`, `RAIL 28.0`, `ROAD 62.0` (`-16.2%` vs GLEC v3.x WTW floor `74`), `AIR 602.0` g CO₂/t-km priced at `$0.08/kg` (CBAM anchor).

---

## Honest ML Evaluation & Negative Results

All offline ML models were trained on **DataCo Smart Supply Chain**, where `Late_delivery_risk` and order volumes are **synthetic** and `0` `ROAD` rows exist:

| Model / Task | Verified Test Result | Serving Decision |
| :--- | :--- | :--- |
| **Delay Risk LightGBM** (committed `c4302e0`) | ROC-AUC **`0.7317`**, PR-AUC `0.7949`, Brier `0.1964` | Caveated recovery of DataCo service-class rule |
| **Leakage Audit** (`scheduled_shipping_days` alone vs full 14-feat) | `0.7289` vs `0.7273` (`Δ = -0.0016`, 95% CI `[-0.0075, +0.0044]`); **`0.5007`** without mode/schedule | **Negative result:** zero predictive lift over schedule alone |
| **ETA Quantile LightGBM** (`metadata.json`, SHA `72d70b1ab131c12a`) | Pinball lift: `P10 -0.23%`, `P50 -0.36%`, `P85 -1.94%` | **Rejected:** serves empirical `LANE_QUANTILES_TABLE` (`DERIVED`) |
| **Demand Forecast (`AutoETS`)** | `79` lanes, WAPE **`32.16%`** (`+26.9%` vs seasonal naive) | Seasonality reflects synthetic DataCo volumes |

See [backend/eval/FINAL_METRICS.md](backend/eval/FINAL_METRICS.md) and [backend/eval/LEAKAGE_AND_QUANTILE_AUDIT.md](backend/eval/LEAKAGE_AND_QUANTILE_AUDIT.md) for full details and confidence intervals.

---

## Quick Start

### Windows PowerShell 5.1

```powershell
git clone https://github.com/rajmontana/NexaFreight.git
Set-Location "NexaFreight"

# Backend
Set-Location "backend"
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
Copy-Item .env.example .env  # Configure JWT_SECRET (>=32 bytes) and optional API keys
.\.venv\Scripts\python.exe -m alembic upgrade head
.\.venv\Scripts\python.exe scripts\seed_user.py

# Backend verification (isolated test env)
$env:ENVIRONMENT="test"; $env:JWT_SECRET="test-synthetic-secret-key-at-least-32-chars"
.\.venv\Scripts\python.exe -m pytest -q
.\.venv\Scripts\python.exe eval\validate.py
.\.venv\Scripts\python.exe scripts\24_red_sea_drill.py

# Frontend
Set-Location "..\frontend"
npm install
npx tsc --noEmit
npx eslint src/components/map
npx vitest run
npx next build --webpack
```

### Linux / macOS

```bash
git clone https://github.com/rajmontana/NexaFreight.git
cd NexaFreight

cd backend
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env
alembic upgrade head
python scripts/seed_user.py
ENVIRONMENT=test JWT_SECRET=test-synthetic-secret-key-at-least-32-chars pytest -q
python eval/validate.py
python scripts/24_red_sea_drill.py

cd ../frontend
npm install
npx tsc --noEmit
npx eslint src/components/map
npx vitest run
npx next build --webpack
```

---

## Key Documentation

- [ARCHITECTURE.md](ARCHITECTURE.md) — system ADRs, SSE tickets, append-only audit ledger, `TTW` CO₂ basis, provenance taxonomy.
- [DEPLOYMENT.md](DEPLOYMENT.md) — local setup, Docker Compose, and Supabase + Render + Vercel deployment runbook.
- [docs/SUPABASE_MIGRATION.md](docs/SUPABASE_MIGRATION.md) — free-tier PostgreSQL setup, pooler/TLS notes, backups, and row-count checks.
- [docs/parameters.md](docs/parameters.md) — empirical and policy parameter registry (live defaults in `params.py`).
- [backend/eval/FINAL_METRICS.md](backend/eval/FINAL_METRICS.md) — verified benchmarks, confidence intervals, and caveats.
- [backend/eval/LEAKAGE_AND_QUANTILE_AUDIT.md](backend/eval/LEAKAGE_AND_QUANTILE_AUDIT.md) — delay classifier zero-lift & ETA quantile audit.
- [backend/eval/co2_basis.md](backend/eval/co2_basis.md) — `TTW` emission factor basis and GLEC v3.x WTW comparison.
- [backend/eval/references.yaml](backend/eval/references.yaml) — pinned external benchmark references.
- [backend/scripts/README.md](backend/scripts/README.md) — ingestion, benchmark, and dry-run maintenance scripts (including `32_rebalance_demo_state.py`).

---

## License

Distributed under the **MIT License**. See [LICENSE](LICENSE).
