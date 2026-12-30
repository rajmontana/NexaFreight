# NexaFreight: Multimodal Logistics Control Tower

An autonomous multimodal logistics control tower for tracking shipments across **sea, rail, road, and air**, detecting disruptions, computing route alternatives, pricing delay/demurrage/carbon trade-offs, and answering operational questions through a guarded AI Copilot.

[![Repository](https://img.shields.io/badge/GitHub-NexaFreight-181717?style=flat-square&logo=github)](https://github.com/rajmontana/NexaFreight)
[![Backend](https://img.shields.io/badge/Backend-FastAPI%20%7C%20Python%203.11+-009688?style=flat-square&logo=fastapi)](https://fastapi.tiangolo.com/)
[![Frontend](https://img.shields.io/badge/Frontend-Next.js%2016.4%20%7C%20React%2019-black?style=flat-square&logo=next.js)](https://nextjs.org/)
[![Database](https://img.shields.io/badge/Database-PostgreSQL%2016%20%7C%20SQLite-336791?style=flat-square&logo=postgresql)](https://www.postgresql.org/)
[![Container](https://img.shields.io/badge/Docker-Non--Root%20UID%2010001-blue?style=flat-square&logo=docker)](docker/Dockerfile.backend)

---

## Table of Contents

1. [Overview & Architecture](#overview--architecture)
2. [Emissions & Financial Formulas](#emissions--financial-formulas)
3. [ML Models & DataCo Caveats](#ml-models--dataco-caveats)
4. [AI Copilot Cascade & Semantic SQL Guardrails](#ai-copilot-cascade--semantic-sql-guardrails)
5. [Security & Audit Ledger](#security--audit-ledger)
6. [Database Setup & Free-Tier Hosting](#database-setup--free-tier-hosting)
7. [Quick Start](#quick-start)
8. [Verification & Key Docs](#verification--key-docs)
9. [License](#license)

---

## Overview & Architecture

NexaFreight separates geospatial visualization from routing, ML inference, financial scoring, and persistence:

- **Frontend (`frontend/`):** Next.js `16.4`, React `19.2`, TypeScript, deck.gl `10`, MapLibre GL `6`, Recharts, Framer Motion. Same-origin API proxy keeps backend origins and credentials out of public URLs; SSE streams use short-lived stream tickets.
- **Backend (`backend/`):** FastAPI `0.115` with SQLAlchemy `2.0` asyncpg/aiosqlite, Pydantic `2.9`, `48` route handlers across `backend/src/nexafreight/api/routes/`.
- **Background Workers:** AIS listener, position interpolator, disruption detector, and SLA monitor. Code defaults in `backend/src/nexafreight/config.py` run disruption and SLA sweeps every `15` minutes; `render.yaml` overrides both to `60` minutes on free-tier deployments.
- **Database:** SQLite for local dev/testing (default `./data/nexafreight.db`) or PostgreSQL `16` via `DATABASE_URL` in production. Schema managed by Alembic.
- **Routing & Data Provenance:** Multimodal planner (`backend/src/nexafreight/services/route_planner.py`) with `searoute`/ORS adapters, Red Sea diversion drill (`backend/scripts/24_red_sea_drill.py`), and explicit data provenance states (`REAL`, `REPLAYED`, `SIMULATED`, `DERIVED`, `HISTORICAL`).
- **Parameters:** Live empirical and policy values are served from `parameter_empirical` / `parameter_policy` with fallbacks in `backend/src/nexafreight/core/params.py` (see [docs/parameters.md](docs/parameters.md) for historical notes).

---

## Emissions & Financial Formulas

All constants below match `backend/src/nexafreight/core/constants.py`, `backend/src/nexafreight/services/financial_engine.py`, `backend/src/nexafreight/core/params.py`, and `backend/eval/co2_basis.md`.

### GLEC CO2 Emission Factors (`GLEC_CO2_G_PER_TONNE_KM`)

Factors are declared as GLEC default intensity factors (basis not independently verified; see [backend/eval/co2_basis.md](backend/eval/co2_basis.md)):

| Mode | Factor (g CO2/t-km) | Notes |
| :--- | :---: | :--- |
| **SEA** | `8.0` | Deep-sea container shipping (modeled mix within `7.6–9.1`; GLEC v3.x band `5–31`) |
| **ROAD** | `62.0` | Heavy articulated diesel >32t (**-16.2%** below GLEC v3.x band floor of `74`; re-pinning deferred) |
| **RAIL** | `28.0` | Electric and diesel mixed freight average (within GLEC v3.x band `11–31`) |
| **AIR** | `602.0` | Dedicated freighter / air cargo average (within GLEC v3.x band `600–1500`) |

- **Carbon Price (`CARBON_COST_PER_KG`):** `USD 80 / tonne` = `USD 0.08 / kg CO2` (CBAM transitory price anchor).

### Demurrage (`calculate_demurrage`)

- **Free Days (`DEMURRAGE_FREE_DAYS`):** `4` free days before charges begin.
- **Tier 1 Rate (`DEMURRAGE_DAILY_RATE`):** `INR 5,500 / box / day`, converted using `fx.usd_inr = 95.8` (`≈ $57.41 / box / day`).
- **Tier 2 Multiplier:** `2.0x` after `7` billable days (`DEMURRAGE_TIER1_DAYS = 7`, `DEMURRAGE_TIER2_MULTIPLIER = 2.0`).

```text
billable = max(0, extra_days - free_days)
tier1    = min(billable, 7) * (5500 / fx_usd_inr)
tier2    = max(0, billable - 7) * (5500 / fx_usd_inr) * 2.0
cost_usd = tier1 + tier2
```

### SLA Liquidated Damages (`calculate_sla_penalty_weekly`)

- **Norm Rate (`SLA_PENALTY_PCT_PER_WEEK`):** `0.5%` of order value per **week** late, with **weekly rounding** (`ceil(days_late / 7)`).
- **Hard Cap (`SLA_PENALTY_CAP_PCT`):** `10%` of order value.
- *Note:* Legacy `calculate_sla_penalty` (`5%/day`) remains only for backward compatibility and is deprecated for decision math because it overstates LD norms ~7x.

### Nominal Freight Rates (`FREIGHT_RATE_PER_T_KM`, USD/t-km)

| Mode | Rate (USD/t-km) | Anchor |
| :--- | :---: | :--- |
| **SEA** | `0.012` | Mainline container shipping nominal |
| **AIR** | `0.9` | NCAER `INR 72/t-km` anchor |
| **ROAD** | `0.0334` | `INR 3.2/t-km / 95.8` bottom-up |
| **RAIL** | `0.0146` | `INR 1.4/t-km / 95.8` class-average |

---

## ML Models & DataCo Caveats

All training datasets in this repository come from **DataCo Smart Supply Chain**.

> **Important DataCo Caveat:** `Late_delivery_risk` and order volumes in DataCo are **synthetic**. In `backend/scripts/01_ingest_dataco.py`, shipping classes are mapped to physical modes as a service-class proxy (`Standard → SEA`, `Second → RAIL`, `First/Same Day → AIR`). DataCo contains **0 `ROAD` rows**; road parameters and quantile fallbacks are heuristic operational assumptions.

### 1. Delay Risk Classifier (`backend/models/delay_classifier/metadata.json`)

Committed LightGBM model trained on chronological DataCo splits (`n_train = 46,711`, `n_val = 10,461`, `n_test = 8,580`, Optuna 50 trials, `best_iteration = 15`, `git_sha = c4302e0`, matching `backend/eval/references.yaml`):

| Split / Baseline | ROC-AUC | PR-AUC | Brier |
| :--- | :---: | :---: | :---: |
| **Tuned LightGBM (test)** | **`0.7317`** | **`0.7949`** | **`0.1964`** |
| Grouped baseline (test) | `0.7075` | `0.7380` | `0.2070` |
| Tuned LightGBM (val) | `0.7281` | `0.7867` | `0.1982` |

- **Leakage Audit Context:** In the Oct 29, 2026 sealed audit ([backend/eval/LEAKAGE_AND_QUANTILE_AUDIT.md](backend/eval/LEAKAGE_AND_QUANTILE_AUDIT.md), [backend/eval/FINAL_METRICS.md](backend/eval/FINAL_METRICS.md)), the earlier audited run achieved `0.7273` test ROC-AUC (`best_iteration: 3`) vs `0.7289` for `scheduled_shipping_days` alone (`Δ = -0.0016`, 95% bootstrap CI `[-0.0075, +0.0044]`). Removing `shipping_mode` and `scheduled_shipping_days` collapsed ROC-AUC to `0.5007`. Both `total_distance_km` and `leg_count` were constant `0.0` in training. Therefore, these ROC-AUC figures reflect recovery of DataCo's synthetic service-class rule, **not** real-world operational delay predictability.

### 2. ETA Quantile Bands (`backend/src/nexafreight/ml/eta_model.py`)

- LightGBM multi-quantile regression posted **negative pinball-loss lift** against empirical lane baselines on the holdout test split (`P10: -0.23%`, `P50: -0.36%`, `P85: -1.94%`; see `backend/models/eta_quantile/metadata.json`).
- **Production Serving:** `EtaQuantileModel` serves empirical mode quantile offsets directly from `LANE_QUANTILES_TABLE` with provenance `DERIVED` and never deserializes `model.joblib`:
  - `SEA`: `[-2, 0, 2]` days
  - `RAIL`: `[0, 2, 4]` days
  - `AIR`: `[1, 1, 1]` days
  - `ROAD` (assumption, 0 DataCo rows): `[0, 1, 2]` days
  - `DEFAULT` (fallback): `[-1, 0, 2]` days

### 3. Demand Forecasting (`StatsForecast AutoETS`)

- Evaluated across `79` qualifying lanes over a holdout horizon in DataCo: **WAPE `32.16%`** (`+26.9%` lift over seasonal-naive baseline).
- **Caveat:** DataCo order volumes are synthetic, so seasonality reflects dataset generation rather than macroeconomic freight cycles.

---

## AI Copilot Cascade & Semantic SQL Guardrails

Implemented in `backend/src/nexafreight/services/copilot.py` with governed semantic SQL execution shipped in Dec 2026:

1. **Refusal & Scope Guard:** Deterministically blocks queries targeting restricted tables (`users`, `audit_logs`) or credentials/PII.
2. **LLM Adapter Cascade** (each adapter is zero-exception and returns `None` on error):
   - **Groq** (`backend/src/nexafreight/adapters/llm/groq.py`): default `qwen/qwen3.8-27b` (strict JSON Schema candidates: `qwen/qwen3.8-27b`, `openai/gpt-oss-120b`; chat fallback list includes `openai/gpt-oss-20b`) when `GROQ_API_KEY` is set.
   - **Gemini** (`backend/src/nexafreight/adapters/llm/gemini.py`, `google-genai`): default `gemini-3.5-flash-lite` with fallback `gemini-3.5-flash` (deprecated `1.5`/`2.5` aliases are automatically normalized) when `GEMINI_API_KEY` is set.
   - **Ollama** (`backend/src/nexafreight/adapters/llm/ollama.py`): optional local fallback when running at `OLLAMA_BASE_URL` (default model `llama2`).
   - **Deterministic Rules Fallback:** Always available when no LLM key is set or all providers fail.
3. **Governed Semantic Layer (`backend/semantic/nexafreight_semantic.yaml`):** Allowlists entities, columns, join paths, KPI metrics, and default active filters (excludes `HISTORICAL` provenance unless requested).
4. **Compiler & AST Guard:** `semantic_compiler.py` compiles validated `SemanticQuerySpec` objects into SQL, and `sql_guard.py` parses every statement with `sqlglot` to block DDL/DML/`UNION`, enforce `LIMIT`, and allowlist SQL functions (`COUNT`, `SUM`, `AVG`, `MIN`, `MAX`, `COALESCE`, `ROUND`, `CAST`, `CASE`, `LOWER`, `DATE_TRUNC`, `STRFTIME`).
5. **Read-Only Execution & Audit:** `semantic_executor.py` runs validated queries inside read-only transactions (`SET LOCAL TRANSACTION READ ONLY` + timeout on PostgreSQL, `PRAGMA query_only` on SQLite). Copilot interactions record SHA-256 `input_hash` and `output_hash` in `audit_logs`.
6. **Evaluation Suite:** `backend/eval/copilot_tasks.json` defines `30` reference-verified tasks (`15` capability, `10` regression, `5` negative/adversarial), executed with `backend/scripts/31_copilot_faithfulness.py`.

---

## Security & Audit Ledger

- **Non-Root Container:** `docker/Dockerfile.backend` creates and runs as system user `nexafreight` (`UID 10001`, `GID 10001`).
- **Audit Log Truncation Guard:** Alembic migration `c3d4e5f6a7b8` installs statement-level trigger `trg_audit_logs_no_truncate` on PostgreSQL to block `TRUNCATE TABLE audit_logs`.
- **Auth & Secret Hygiene:** JWT auth with `JWT_SECRET` required (≥32 bytes in production, insecure defaults rejected). Never commit `.env` files, API keys, or DB passwords.
- **SSE Protection:** Stream endpoints use short-lived ephemeral tickets rather than long-lived bearer tokens in URLs.

---

## Database Setup & Free-Tier Hosting

- **Local Development:** Leave `DATABASE_URL` unset to use SQLite (`./data/nexafreight.db`).
- **Production Postgres (Recommended Free Tier):** Follow [**docs/SUPABASE_MIGRATION.md**](docs/SUPABASE_MIGRATION.md) to deploy on **Supabase Free** (`500 MB` storage, no compute-hour cap).
  - **Why not Neon Free with live polling?** Continuous frontend polling, health checks, and background scheduler sweeps prevent scale-to-zero and quickly exhaust Neon Free's monthly CU-hour quota.
  - Note: Supabase Free pauses after `7` days of zero activity; normal demo traffic or the weekly backup in the migration guide keeps it active.
- **Row-Count Verification:** Use `backend/scripts/verify_db_counts.py` to compare SQLite and Postgres row counts without printing credentials.

---

## Quick Start

Branch: **`main`**.

### Windows PowerShell 5.1

```powershell
git clone https://github.com/rajmontana/NexaFreight.git
Set-Location "NexaFreight"

# Backend setup
Set-Location "backend"
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
Copy-Item .env.example .env  # Fill JWT_SECRET and optional API keys locally
.\.venv\Scripts\python.exe -m alembic upgrade head
.\.venv\Scripts\python.exe scripts\seed_user.py

# Backend tests
.\.venv\Scripts\python.exe -m pytest -q

# Frontend setup & tests
Set-Location "..\frontend"
npm install
npm test

# Start dev servers (in separate terminals)
# Terminal 1 (from repo root):
.\backend\.venv\Scripts\uvicorn.exe nexafreight.main:app --app-dir backend/src --host 0.0.0.0 --port 8000 --reload
# Terminal 2 (from frontend/):
npm run dev
```

### Linux / macOS

```bash
git clone https://github.com/rajmontana/NexaFreight.git
cd NexaFreight

cd backend
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env  # Fill JWT_SECRET and optional API keys locally
alembic upgrade head
python scripts/seed_user.py
pytest -q

cd ../frontend
npm install
npm test
npm run dev
```

---

## Verification & Key Docs

- [docs/SUPABASE_MIGRATION.md](docs/SUPABASE_MIGRATION.md) — recommended free-tier PostgreSQL setup, migration, backups, and Render env checklist.
- [backend/eval/FINAL_METRICS.md](backend/eval/FINAL_METRICS.md) — sealed Oct 29, 2026 baseline metrics (DataCo, AutoETS, GLEC factors).
- [backend/eval/LEAKAGE_AND_QUANTILE_AUDIT.md](backend/eval/LEAKAGE_AND_QUANTILE_AUDIT.md) — full delay classifier leakage audit and ETA quantile resolution.
- [backend/eval/co2_basis.md](backend/eval/co2_basis.md) — declared CO2 emission factor basis and road `-16.2%` deviation note.
- [backend/eval/references.yaml](backend/eval/references.yaml) — external reference anchors for FX, freight, demurrage, SLA LD, CO2, and committed ML metrics.
- [docs/FINAL_AUDIT_REPORT.md](docs/FINAL_AUDIT_REPORT.md) — archived Oct 29, 2026 release audit snapshot (superseded values noted in banner).
- [docs/parameters.md](docs/parameters.md) — archived parameter table (live values in `params.py` + DB).
- [docs/nexafreight_upgrade.md](docs/nexafreight_upgrade.md) — archived copilot upgrade plan (Phases 1–3 shipped Dec 8–9, 2026).

---

## License

Distributed under the **MIT License**. See [LICENSE](LICENSE) for details.
