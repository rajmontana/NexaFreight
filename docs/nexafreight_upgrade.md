# NexaFreight Upgrade Plan (Future Roadmap)

> [!NOTE]
> **ARCHIVED / SUPERSEDED.** Phases 1–3 below **shipped on Dec 8–9, 2026** (commits `f0dd249` and `4845fd5`): the YAML semantic layer (`backend/semantic/nexafreight_semantic.yaml`), `semantic_compiler.py`, `sqlglot` AST guard (`sql_guard.py`), read-only transaction executor (`semantic_executor.py`), upgraded Groq/Gemini adapters, and the 30-task reference-verified Copilot eval suite (`backend/eval/copilot_tasks.json` + `backend/scripts/31_copilot_faithfulness.py`). Historical roadmap retained below for context.

> **Status:** Deferred while building new portfolio projects (`Architecture 1` & `Architecture 2`). Keep existing source code and frontend UI untouched until a specific slice below is approved.

---

## 1. What Has Already Been Done (Verified Baseline)

### Core Architecture & Stack
- **Backend & Frontend:** FastAPI (`0.115.0`), Next.js (`16.4`), Neon PostgreSQL (`16`), Redis (`7`), Docker (UID `10001`), Pydantic (`2.9.2`).
- **Analytics & ML:** LightGBM (`4.5.0`), DuckDB (`1.1.2`), `StatsForecast AutoETS`, `shap` (`0.46.0`), GLEC CO2 emission factors.
- **LLM & Copilot (`backend/src/nexafreight/services/copilot.py`):**
  - Tri-tier LLM adapter setup (`nexafreight/adapters/llm/{gemini,groq,ollama}.py` with `google-generativeai` `0.8.3` and `ollama` `0.3.3`).
  - Regex routing (`_LLM_PATTERN` / `needs_llm(question: str) -> bool`), `load_shipment_context(shipment: Shipment) -> dict`, deterministic rule fallback, and SHA-256 `audit_logs`.
  - Numeric output verification script: `backend/scripts/31_copilot_faithfulness.py`.

### Verified Modeling, Audits & Test Counts
- **Evaluation & Leakage Audits (`backend/eval/FINAL_METRICS.md`, `backend/eval/LEAKAGE_AND_QUANTILE_AUDIT.md`):**
  - **Delay Classifier:** `0.7273` full vs. `0.7289` `scheduled_shipping_days` alone (collapses to `0.5007` without mode/schedule).
  - **Leakage & Negative-Result Honesty:** Documented DataCo synthetic label recovery and constant `0.0` `total_distance_km` / `leg_count` in training; rejected LightGBM quantile regression (`-0.23%` to `-1.94%` pinball lift) and serves empirical `LANE_QUANTILES_TABLE` instead.
  - **Forecasting:** `StatsForecast AutoETS` achieved `32.16%` WAPE (`+26.9%` lift across 79 lanes).
- **Test Suite Baseline:** `885 passed + 5 xfailed` pytest, `179` PostgreSQL integration tests, `352` Vitest tests.

---

## 2. Why Upgrade Later (Current Gap)
Right now, `copilot.py` operates at **B/C-Tier** (regex routing + JSON shipment context injection). To reach **A-Tier Enterprise AI** reliability (and differentiate for Applied AI / Data Consulting roles), it needs a **governed semantic layer**, **AST-validated query compilation**, and a **multi-trial agent evaluation harness**—without altering the frontend UI.

---

## 3. What Needs to Be Done Next (Phased Execution Plan)

### Phase 1: Git-Versioned Semantic Layer (`semantic/*.yaml` + Vector Catalog)
- **Goal:** Stop relying on ad-hoc prompt context or raw schema guessing.
- **Work:**
  1. Author versioned YAML/MDL definitions under `semantic/` declaring canonical entities, KPI formulas (e.g., OTIF, demurrage, lane SLA, CO2 intensity), permitted join paths, grain rules, and verified sample queries.
  2. Index table schemas, business definitions, and golden SQL examples into a vector store (`pgvector` in PostgreSQL, Chroma, or Qdrant) for semantic retrieval.
- **Verification:** Unit tests asserting every metric definition parses cleanly and maps to valid schema columns.

### Phase 2: Headless Semantic Query Compiler & `sqlglot` AST Guardrails
- **Goal:** Replace raw regex routing + free-form SQL/JSON guesswork in `backend/src/nexafreight/services/copilot.py`.
- **Work:**
  1. Have the LLM emit a Pydantic-validated **Semantic Query Spec** (`metrics`, `dimensions`, `filters`, `time_grain`, `date_range`) rather than arbitrary SQL text.
  2. Build a deterministic compiler (`src/nexafreight/services/semantic_compiler.py`) that expands the spec into dialect-specific read-only SQL (PostgreSQL / DuckDB).
  3. Add a **`sqlglot` AST validator** enforcing:
     - `SELECT`-only statements (hard-block `DROP`, `DELETE`, `UPDATE`, `INSERT`, `ALTER`)
     - Explicit table & column allowlists
     - Mandatory `LIMIT` bounds and join-grain / fan-out checks
  4. Keep deterministic rule fallback + SHA-256 `audit_logs` intact.
- **Verification:** `pytest` security/AST suite testing SQL injection attempts, disallowed tables/columns, mutation statements, and missing limits.

### Phase 3: Multi-Trial Eval & Faithfulness Harness (`evals/` + `31_copilot_faithfulness.py`)
- **Goal:** Measure both capability (`pass@k`) and production consistency (`pass^k`) before claiming reliability.
- **Work:**
  1. Build a 40–50 task benchmark covering:
     - **Capability evals:** Multi-hop metrics, lane/time-window filters, cohort/SLA aggregations.
     - **Regression evals:** Core shipment & lane queries currently handled by `copilot.py`.
     - **Negative / refusal evals:** Ambiguous metric requests (must ask for clarification) and out-of-scope or restricted columns (must refuse cleanly).
  2. Grade by **result-set equality** (numeric tolerance) instead of brittle SQL string matching, integrated with `backend/scripts/31_copilot_faithfulness.py`.
  3. Run $k=3$ trials per task across free-tier/local adapters (`gemini`, `groq`, `ollama`) and log `pass@k`, `pass^k`, p95 latency, and token usage.
- **Verification:** Automated eval runner script + `pytest` CI gate asserting deterministic compiler outputs and faithfulness thresholds.

### Phase 4: Optional Modeling Debt Cleanup (If Reopening ML)
- **Work:** Replace the constant `0.0` `total_distance_km` and `leg_count` training placeholders documented in `backend/eval/LEAKAGE_AND_QUANTILE_AUDIT.md` if real multi-leg routing data is ingested, then re-run delay classifier benchmarks to verify genuine feature lift over `scheduled_shipping_days`.

---

## 4. Verification Checklist Before Resuming & Committing
Whenever resuming work on `NexaFreight-fresh`:
1. Review `@~/.gemini/config/skills/pre-commit-checks/SKILL.md`, `verify-changes`, and `review-diff`.
2. Run the full existing test suite (`pytest` + PG integration + Vitest) *before* and *after* edits so the `885+` baseline never regresses.
3. Keep all secrets (`.env`, API keys) strictly out of code, docs, and logs.
