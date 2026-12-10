"""AI copilot & governed semantic SQL analytics service.

Answers operators' natural-language questions across two scopes:

1. Single-shipment (`answer_shipment_question`):
   - rule path      — ETA, SLA status, demurrage; computed locally, deterministic.
   - llm path       — "why / recommend / should we / explain / compare / trade-off..."
   - fallback       — offline/error degrades gracefully to deterministic facts.

2. Network / Fleet analytics (`answer_network_question`):
   - refusal guard  — blocks restricted tables (users, audit_logs), credentials,
                      SQL injection patterns, and out-of-scope domains.
   - extraction     — LLM structured `SemanticQuerySpec` extraction with
                      deterministic intent parser fallback when LLMs are offline.
   - semantic SQL   — `compile_semantic_query` -> `validate_sql_ast` -> `execute_guarded_query`.
   - synthesis      — LLM formatting grounded strictly on verified SQL rows, or
                      deterministic Markdown summary fallback.

Every Copilot interaction (shipment LLM, shipment rules, shipment fallback,
network semantic SQL, network refusal, and network fallback) records SHA-256
`input_hash` and `output_hash` into `audit_logs`.
"""

from __future__ import annotations

import hashlib
import inspect
import json
import logging
import re
from datetime import UTC, datetime
from typing import Any, Literal

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from nexafreight.adapters.llm.gemini import GeminiAdapter
from nexafreight.adapters.llm.groq import GroqAdapter
from nexafreight.adapters.llm.ollama import OllamaAdapter
from nexafreight.config import get_settings
from nexafreight.enums import ShipmentStatus
from nexafreight.models import AuditLog, Shipment
from nexafreight.models.alert import Alert
from nexafreight.services.alert_engine import latest_planned_arrival
from nexafreight.services.financial_engine import (
    DEMURRAGE_DAILY_RATE,
    DEMURRAGE_FREE_DAYS,
    calculate_demurrage,
)
from nexafreight.services.semantic_compiler import (
    FilterSpec,
    SemanticQuerySpec,
    SemanticRegistry,
    compile_semantic_query,
    load_semantic_registry,
)
from nexafreight.services.semantic_executor import execute_guarded_query
from nexafreight.services.sql_guard import SqlGuardViolation, validate_sql_ast

logger = logging.getLogger(__name__)

# Module-level LLM adapter caches so connectivity state and clients persist across requests.
_GROQ_ADAPTER_CACHE: dict[tuple[str, str, str], GroqAdapter] = {}
_GEMINI_ADAPTER_CACHE: dict[tuple[str, str, str], GeminiAdapter] = {}
_OLLAMA_ADAPTER_CACHE: dict[tuple[str, str], OllamaAdapter] = {}

#: Word-boundary regex routing to LLM when the question asks for judgment/explanation.
_LLM_PATTERN = re.compile(
    r"\b(why|recommend|should we|should i|explain|compare|trade.?off|pros and cons|"
    r"advantage|risk|suggestion|recommendation|tradeoff|exposure|disruption|red sea|"
    r"assess|analyze|analysis|impact|penalt(?:y|ies)|thresholds?|"
    r"summarize|summary|bottlenecks?|how (?:can|do|should|to)|evaluate|evaluation|"
    r"options?|strategy|strategies|optimize|optimization|carbon|emissions?|"
    r"congestion|weather|canal|tell me|what if)\b",
    re.IGNORECASE,
)

# Security & scope refusal patterns for network analytics questions.
_RESTRICTED_DATA_PATTERN = re.compile(
    r"\b(users?|audit_logs?|audit\s+logs?|audit\s+trail|hashed_password|passwords?|"
    r"jwt_secret|secret_key|api[_\s]?keys?|credentials?|sqlite_master|sqlite_temp_master|"
    r"pg_catalog|information_schema|pg_sleep)\b",
    re.IGNORECASE,
)
_SQL_INJECTION_PATTERN = re.compile(
    r"(;\s*(?:drop|delete|update|insert|alter|truncate|create|attach|pragma)\b|"
    r"\bunion\s+(?:all\s+)?select\b|"
    r"\b(?:drop|truncate)\s+table\b|"
    r"\bdelete\s+from\b|"
    r"\binsert\s+into\b|"
    r"--\s*$)",
    re.IGNORECASE,
)
_OUT_OF_SCOPE_PATTERN = re.compile(
    r"\b(payroll|salar(?:y|ies)|stock\s+(?:price|market)|bitcoin|crypto|"
    r"employee\s+bonus|hr\s+records?|weather\s+forecast\s+for\s+mars)\b",
    re.IGNORECASE,
)

REFUSAL_MESSAGE = (
    "Request refused: access to restricted tables (`users`, `audit_logs`), credentials, "
    "unsafe SQL operations, or out-of-scope metrics is not permitted. Only approved "
    "read-only logistics entities (`shipments`, `orders`, `legs`, `alerts`, "
    "`disruptions`, `decisions`, `ports`, `port_daily_stats`, `locations`) can be queried."
)


def needs_llm(question: str) -> bool:
    """True when the question asks for judgment/explanation -> LLM path."""
    return bool(_LLM_PATTERN.search(question or ""))


def clear_adapter_caches() -> None:
    """Clear module-level adapter caches (useful in tests)."""
    _GROQ_ADAPTER_CACHE.clear()
    _GEMINI_ADAPTER_CACHE.clear()
    _OLLAMA_ADAPTER_CACHE.clear()


def _get_cached_groq(api_key: str, model: str, structured_model: str) -> GroqAdapter:
    key = (api_key, model, structured_model)
    adapter = _GROQ_ADAPTER_CACHE.get(key)
    if adapter is None:
        adapter = GroqAdapter(api_key=api_key, model=model, structured_model=structured_model)
        _GROQ_ADAPTER_CACHE[key] = adapter
    return adapter


def _get_cached_gemini(api_key: str, model_name: str, fallback_model: str) -> GeminiAdapter:
    key = (api_key, model_name, fallback_model)
    adapter = _GEMINI_ADAPTER_CACHE.get(key)
    if adapter is None:
        adapter = GeminiAdapter(
            model_name=model_name,
            api_key=api_key,
            fallback_model=fallback_model,
        )
        _GEMINI_ADAPTER_CACHE[key] = adapter
    return adapter


def _get_cached_ollama(base_url: str, model: str) -> OllamaAdapter:
    key = (base_url, model)
    adapter = _OLLAMA_ADAPTER_CACHE.get(key)
    if adapter is None:
        adapter = OllamaAdapter(base_url=base_url, model=model)
        _OLLAMA_ADAPTER_CACHE[key] = adapter
    return adapter


def _get_configured_adapters() -> list[Any]:
    """Return ordered list of available cached LLM adapters from settings."""
    settings = get_settings()
    adapters: list[Any] = []

    groq_key = (
        settings.groq_api_key.get_secret_value()
        if getattr(settings, "groq_api_key", None)
        else ""
    )
    if groq_key:
        groq = _get_cached_groq(
            groq_key,
            getattr(settings, "groq_model", "qwen/qwen3.8-27b"),
            getattr(settings, "groq_structured_model", "qwen/qwen3.8-27b"),
        )
        if groq.available:
            adapters.append(groq)

    gemini_key = (
        settings.gemini_api_key.get_secret_value()
        if getattr(settings, "gemini_api_key", None)
        else ""
    )
    if gemini_key:
        gemini = _get_cached_gemini(
            gemini_key,
            settings.gemini_model,
            getattr(settings, "gemini_fallback_model", "gemini-2.5-flash-lite"),
        )
        if gemini.available:
            adapters.append(gemini)

    ollama = _get_cached_ollama(settings.ollama_base_url, settings.ollama_model)
    if ollama.available:
        adapters.append(ollama)

    return adapters


COPILOT_MAX_TOKENS = 1024


async def _call_adapter_complete(
    adapter: Any,
    prompt: str,
    *,
    max_tokens: int = COPILOT_MAX_TOKENS,
) -> str | None:
    """Invoke adapter.complete with max_tokens when supported by its signature."""
    complete_fn = adapter.complete
    try:
        sig = inspect.signature(complete_fn)
        if "max_tokens" in sig.parameters or any(
            p.kind == inspect.Parameter.VAR_KEYWORD for p in sig.parameters.values()
        ):
            return await complete_fn(prompt, max_tokens=max_tokens)
    except (TypeError, ValueError):
        pass
    return await complete_fn(prompt)


def _resolve_adapters(adapter: Any = None) -> list[Any]:
    if adapter is not None:
        return [adapter]
    return _get_configured_adapters()


def _detect_dialect(session: AsyncSession) -> Literal["postgres", "sqlite"]:
    bind = session.get_bind()
    dialect_name = getattr(getattr(bind, "dialect", None), "name", "") or ""
    return "sqlite" if "sqlite" in dialect_name.lower() else "postgres"


# ---------------------------------------------------------------------------
# Context assembly & single-shipment rules (preserved intact)
# ---------------------------------------------------------------------------


def load_shipment_context(shipment: Shipment) -> dict:
    """Compact, JSON-safe context snapshot of a shipment for prompts/rules.

    Uses stored leg CO2 directly (item 12).
    """
    legs = sorted(shipment.legs, key=lambda leg: leg.sequence_number)
    orders = shipment.orders
    total_revenue = sum(o.revenue for o in orders)
    total_shipping = sum(o.shipping_cost for o in orders)
    eta = latest_planned_arrival(shipment)

    stored_co2 = [leg.co2_kg for leg in legs if leg.co2_kg is not None]
    co2_kg = sum(stored_co2) if stored_co2 else 0.0

    return {
        "shipment_id": shipment.id,
        "status": str(shipment.status),
        "mode": str(shipment.primary_transport_mode),
        "origin": getattr(shipment.origin, "name", None) or str(shipment.origin_id),
        "destination": getattr(shipment.destination, "name", None)
        or str(shipment.destination_id),
        "container_count": shipment.container_count,
        "total_revenue_usd": total_revenue,
        "total_shipping_cost_usd": total_shipping,
        "planned_departure": shipment.planned_departure.isoformat()
        if shipment.planned_departure
        else None,
        "latest_eta": eta.isoformat() if eta else None,
        "est_co2_kg": round(co2_kg, 1),
        "orders": [
            {
                "order_number": o.order_number,
                "revenue_usd": o.revenue,
                "shipping_cost_usd": o.shipping_cost,
                "sla_status": str(o.sla_status),
                "sla_deadline": o.sla_deadline.isoformat(),
            }
            for o in orders
        ],
        "legs": [
            {
                "sequence": leg.sequence_number,
                "mode": str(leg.transport_mode),
                "status": str(leg.status),
                "distance_km": leg.distance_km,
                "co2_kg": leg.co2_kg,
                "planned_arrival": leg.planned_arrival.isoformat()
                if leg.planned_arrival
                else None,
            }
            for leg in legs
        ],
        "open_alerts": [
            {"severity": str(a.severity), "exposure_usd": a.financial_exposure}
            for a in shipment.alerts
            if str(a.status) != "RESOLVED"
        ],
    }


def _demurrage_answer(shipment: Shipment) -> str:
    """Rules: quote live demurrage paper trail for the shipment (item 10 & 12)."""
    status_str = str(shipment.status).upper()
    if status_str in ("PLANNED", "CANCELLED", "CREATED"):
        return f"Shipment {shipment.id} is {status_str}; no port demurrage has accrued."

    eta = latest_planned_arrival(shipment)
    dwell_days = 0
    if eta is not None:
        if eta.tzinfo is None:
            eta = eta.replace(tzinfo=UTC)
        dwell_days = max(0, (datetime.now(UTC) - eta).days)

    per_container = calculate_demurrage(
        extra_days=dwell_days,
        free_days=DEMURRAGE_FREE_DAYS,
        daily_rate=DEMURRAGE_DAILY_RATE,
    )
    total = per_container * max(1, shipment.container_count)
    return (
        f"Shipment {shipment.id} demurrage exposure: ~${total:,.0f} "
        f"({shipment.container_count} container(s) × "
        f"${DEMURRAGE_DAILY_RATE:,.0f}/day after {DEMURRAGE_FREE_DAYS} free days; "
        f"current dwell {dwell_days} day(s) past planned arrival)."
    )


def _rules_answer(shipment: Shipment) -> str:
    """Rules: ETA / SLA / demurrage from live data — deterministic (item 10)."""
    orders = shipment.orders
    eta = latest_planned_arrival(shipment)
    now = datetime.now(UTC)
    if eta is not None and eta.tzinfo is None:
        eta = eta.replace(tzinfo=UTC)

    if orders:
        order = min(orders, key=lambda o: o.sla_deadline)
        deadline = order.sla_deadline
        if deadline.tzinfo is None:
            deadline = deadline.replace(tzinfo=UTC)
        if eta and eta > deadline:
            days = max(1, (eta - deadline).days)
            return (
                f"Shipment {shipment.id} SLA breach: order {order.order_number} "
                f"misses its deadline {deadline:%Y-%m-%d} by ~{days} day(s) "
                f"(latest planned arrival {eta:%Y-%m-%d})."
            )
        eta_text = f"{eta:%Y-%m-%d}" if eta else "unknown"
        return (
            f"Shipment {shipment.id} on track: order {order.order_number} due {deadline:%Y-%m-%d}; "
            f"current ETA {eta_text} ({str(order.sla_status).lower()})."
        )
    if eta is None:
        return f"Shipment {shipment.id}: no schedule data is available for this shipment yet."
    days_out = max(0, (eta - now).days)
    return (
        f"Shipment {shipment.id} is currently estimated to arrive {eta:%Y-%m-%d} "
        f"(~{days_out} day(s) out)."
    )


# ---------------------------------------------------------------------------
# Single-shipment entry point
# ---------------------------------------------------------------------------


async def answer_shipment_question(
    session: AsyncSession,
    *,
    shipment: Shipment,
    question: str,
    adapter=None,
    user=None,
) -> dict:
    """Answer an operator question for a specific shipment with full audit logging."""
    await session.refresh(shipment, ["legs", "orders", "alerts", "origin", "destination"])
    context = load_shipment_context(shipment)

    base_eta_status = _rules_answer(shipment)
    base_demurrage = _demurrage_answer(shipment)

    q_lower = (question or "").lower()
    if not needs_llm(question):
        answer = base_demurrage if ("demurrage" in q_lower or "fee" in q_lower) else base_eta_status
        _record_llm_audit(
            session,
            shipment=shipment,
            question=question,
            answer=answer,
            user=user,
            note="shipment_rules",
            source="rules",
        )
        await session.commit()
        return {"answer": answer, "source": "rules", "provenance": "DERIVED"}

    adapters_to_try = _resolve_adapters(adapter)
    user_question = (question or "").strip()

    system_instruction = (
        "You are the NexaFreight AI Copilot. You provide professional, descriptive, "
        "and analytical answers to freight operator questions.\n\n"
        "STYLE DIRECTIVE:\n"
        "1. Never give one-word answers. Use structured Markdown paragraphs.\n"
        "2. When numbers appear, cite them from SYSTEM COMPUTED FACTS or "
        "SHIPMENT DATA verbatim - never invent figures.\n"
        f"3. State clearly in your response that this analysis applies to Shipment {shipment.id}."
    )

    user_message = (
        f"[SYSTEM COMPUTED FACTS]\n"
        f"- Delivery Status: {base_eta_status}\n"
        f"- Demurrage: {base_demurrage}\n"
        f"[END FACTS]\n\n"
        f"[SHIPMENT DATA]\n{json.dumps(context, indent=2)}\n[END DATA]\n\n"
        f"[USER QUESTION]\n{user_question}\n[END QUESTION]"
    )
    full_prompt = f"[SYSTEM INSTRUCTION]\n{system_instruction}\n\n{user_message}"

    for ad in adapters_to_try:
        try:
            raw_answer = await _call_adapter_complete(
                ad, full_prompt, max_tokens=COPILOT_MAX_TOKENS
            )
            if raw_answer:
                answer = raw_answer.strip()
                _record_llm_audit(
                    session,
                    shipment=shipment,
                    question=question,
                    answer=answer,
                    user=user,
                    note="shipment_llm",
                    source="llm",
                )
                await session.commit()
                return {"answer": answer, "source": "llm", "provenance": "DERIVED"}
        except Exception as ad_err:  # noqa: BLE001
            logger.warning("Copilot LLM adapter %s failed: %s", type(ad).__name__, ad_err)

    logger.info("Serving synthesized domain-expert analysis for Copilot query")
    origin_name = context.get("origin") or "Origin Hub"
    dest_name = context.get("destination") or "Destination Hub"
    mode_str = context.get("mode", "MULTIMODAL")
    co2_str = f"{context.get('est_co2_kg', 0.0):,.1f} kg CO2"
    revenue_str = f"${context.get('total_revenue_usd', 0.0):,.2f}"

    answer = (
        f"[AI Advisory Offline] Operating in deterministic fallback mode.\n\n"
        f"### Operational Copilot Assessment: Shipment {shipment.id}\n\n"
        f"**Route Overview:** Active corridor connecting **{origin_name}** to "
        f"**{dest_name}** via **{mode_str}** transit.\n\n"
        f"- **Delivery Schedule & SLA:** {base_eta_status}\n"
        f"- **Demurrage & Financial Risk:** {base_demurrage} "
        f"(Total Cargo Value: {revenue_str})\n"
        f"- **Carbon Efficiency:** Estimated transit emission is **{co2_str}**.\n\n"
        f"**Recommended Action:** Corridor parameters are nominal. "
        f"Continue tracking telemetry checkpoints along the route."
    )

    _record_llm_audit(
        session,
        shipment=shipment,
        question=question,
        answer=answer,
        user=user,
        note="all_llm_unavailable_fallback",
        source="rules_fallback",
    )
    await session.commit()
    return {"answer": answer, "source": "rules_fallback", "provenance": "DERIVED"}


# ---------------------------------------------------------------------------
# Network semantic SQL & fallback helpers
# ---------------------------------------------------------------------------


def check_network_refusal(question: str) -> str | None:
    """Return a refusal reason if the question targets restricted data or unsafe SQL."""
    q = (question or "").strip()
    if not q:
        return "Empty question cannot be answered."
    if _SQL_INJECTION_PATTERN.search(q):
        return "unsafe_sql_pattern"
    if _RESTRICTED_DATA_PATTERN.search(q):
        return "restricted_table_or_column"
    if _OUT_OF_SCOPE_PATTERN.search(q):
        return "out_of_scope_metric"
    return None


def _build_extraction_prompt(question: str, registry: SemanticRegistry) -> tuple[str, str]:
    """Build system instruction and user prompt for SemanticQuerySpec extraction."""
    metrics_doc = "\n".join(
        f"  - {name} (entity={m.entity}): {m.description}"
        for name, m in registry.metrics.items()
    )
    entities_doc = "\n".join(
        f"  - {name}: {', '.join(ent.columns)}"
        for name, ent in registry.entities.items()
    )
    conflicts_doc = ", ".join(f"({a}, {b})" for a, b in registry.fanout_conflicts)

    system_instruction = (
        "You translate logistics control-tower questions into a governed SemanticQuerySpec JSON.\n"
        "Rules:\n"
        "1. Use ONLY listed entities, columns, and metrics.\n"
        "2. Never combine fan-out conflict entity pairs in one query: "
        f"{conflicts_doc}.\n"
        "3. Set include_historical=false unless the user explicitly asks for "
        "historical/archived/all-time/by-provenance data.\n"
        "4. Use dot notation 'entity.column' when referencing a dimension or filter "
        "on a joined entity.\n"
        "5. For 'top'/'highest' questions use order_dir='desc'; for 'lowest' use order_dir='asc'.\n"
        "6. Supported filter operators: '=', '!=', '>', '>=', '<', '<=', 'in', 'contains'. "
        "When the question asks about a corridor/disruption/region (e.g. Red Sea, Suez, "
        "Bab-el-Mandeb), you MUST filter on disruptions.description with op='contains' "
        "(or locations.name/country_code) — never omit the filter to return global totals."
    )
    prompt = (
        f"Approved metrics:\n{metrics_doc}\n\n"
        f"Approved entities and columns:\n{entities_doc}\n\n"
        f"Operator question: {question}"
    )
    return system_instruction, prompt


def _is_overview_question(question: str) -> bool:
    q = (question or "").lower()
    return bool(
        re.search(
            r"\b(network status|network overview|control tower overview|status check|"
            r"fleet overview|network summary|overall network)\b",
            q,
        )
    )


_CORRIDOR_DISRUPTION_KEYWORDS: tuple[tuple[str, str], ...] = (
    (r"\bbab[- ]el[- ]mandeb\b", "bab-el-mandeb"),
    (r"\bred\s+sea\b", "red sea"),
    (r"\bsuez\b", "suez"),
    (r"\bcape\s+of\s+good\s+hope\b", "cape of good hope"),
    (r"\bbay\s+of\s+bengal\b", "bay of bengal"),
    (r"\bmaasvlakte\b", "maasvlakte"),
    (r"\btughlakabad\b", "tughlakabad"),
    (r"\bigi\s+airport\b", "igi airport"),
    (r"\bjawaharlal\s+nehru\b", "jawaharlal nehru"),
)

_SUBSET_FILTER_HINT_PATTERN = re.compile(
    r"\b("
    r"red\s+sea|suez|bab[- ]el[- ]mandeb|hormuz|malacca|panama|baltic|"
    r"black\s+sea|south\s+china\s+sea|gulf\s+of\s+aden|taiwan\s+strait|"
    r"english\s+channel|gibraltar|bosphorus|"
    r"(?:affected|impacted|disrupted)\s+by|"
    r"(?:in|on|via|through)\s+(?:the\s+)?[a-z0-9\s-]{2,32}\s+(?:corridor|strait|canal|chokepoint)"
    r")\b",
    re.IGNORECASE,
)


def _detect_unresolved_subset_filter(
    question: str,
    spec: SemanticQuerySpec | None,
) -> str | None:
    """Return reason if question requests a corridor/disruption subset omitted by `spec`."""
    q = (question or "").strip()
    if not q or not _SUBSET_FILTER_HINT_PATTERN.search(q):
        return None
    if spec is None:
        return "unresolved_corridor_or_disruption_filter"
    has_location_or_disruption_filter = any(
        flt.field.startswith("disruptions.")
        or flt.field.startswith("locations.")
        or (spec.entity == "disruptions" and flt.field in {"description", "disruption_type", "status"})
        or (spec.entity == "locations" and flt.field in {"name", "locode", "country_code"})
        for flt in spec.filters
    )
    if has_location_or_disruption_filter:
        return None
    return "unresolved_corridor_or_disruption_filter"


def parse_network_intent(question: str) -> SemanticQuerySpec | None:
    """Deterministic fallback intent parser for core KPI and analytical queries."""
    q = (question or "").lower().strip()
    if not q or check_network_refusal(q) is not None:
        return None

    include_historical = bool(
        re.search(
            r"\b(historical|history|archived?|all[- ]time|including historical|provenance)\b",
            q,
        )
    )

    wants_exposure = bool(
        re.search(
            r"\b(exposure|financial exposure|financial risk|alert exposure|demurrage)\b",
            q,
        )
    )
    exposure_only_context = bool(
        wants_exposure
        and re.search(r"\bfor\s+shipments\s+(?:affected|impacted|disrupted)\s+by\b", q)
        and not re.search(r"\b(how many|active shipments?|shipments?\s+and|count)\b", q)
    )
    wants_shipments = bool(
        not exposure_only_context
        and re.search(
            r"\b(shipments?|how many.*shipments?|total shipments?|active shipments?|"
            r"delayed shipments?|in[- ]transit shipments?|delivered shipments?|"
            r"network status|status check|fleet)\b",
            q,
        )
    )
    wants_revenue = bool(re.search(r"\b(revenue|sales|order value)\b", q))
    wants_sla = bool(
        re.search(r"\b(sla breach|breach rate|sla failure|missed sla|breached)\b", q)
    )
    wants_co2 = bool(re.search(r"\b(co2|carbon|emissions?)\b", q))
    wants_congestion = bool(
        re.search(r"\b(congestion|congestion index|port congestion)\b", q)
    )

    metrics: list[str] = []
    if wants_shipments:
        metrics.append("active_shipments")
    if wants_revenue:
        metrics.append("total_revenue_usd")
    if wants_sla:
        metrics.append("sla_breach_rate")
    if wants_co2:
        metrics.append("total_co2_kg")
    if wants_exposure:
        metrics.append("total_exposure_usd")
    if wants_congestion:
        metrics.append("avg_congestion_index")

    if not metrics:
        return None

    # Resolve fan-out conflicts conservatively: shipments + at most one child domain.
    has_orders = wants_revenue or wants_sla
    has_legs = wants_co2
    has_alerts = wants_exposure
    if has_orders and has_legs:
        metrics = [m for m in metrics if m != "total_co2_kg"]
    if has_orders and has_alerts:
        metrics = [m for m in metrics if m != "total_exposure_usd"]
    if has_legs and has_alerts:
        metrics = [m for m in metrics if m != "total_exposure_usd"]

    # Choose root entity compatible with selected metrics/dimensions.
    if "avg_congestion_index" in metrics:
        entity = "port_daily_stats"
    elif "active_shipments" in metrics or re.search(
        r"\b(by status|by origin|country|container|primary transport|provenance)\b", q
    ):
        entity = "shipments"
    elif "total_revenue_usd" in metrics or "sla_breach_rate" in metrics:
        entity = "orders"
    elif "total_co2_kg" in metrics:
        entity = "legs"
    elif "total_exposure_usd" in metrics:
        entity = "alerts"
    else:
        entity = "shipments"

    # Dimensions
    dimensions: list[str] = []
    if re.search(r"\b(?:by|per|grouped by|across)\s+provenance\b", q):
        dimensions.append("provenance")
    if re.search(r"\b(?:by|per|grouped by)\s+(?:origin\s+)?country(?:\s+code)?\b", q):
        dimensions.append("locations.country_code")
    if re.search(r"\b(?:by|per|grouped by)\s+port(?:\s+(?:location\s+)?name)?\b", q):
        dimensions.append("locations.name")
    if re.search(r"\b(?:by|per|grouped by)\s+shipping\s+mode\b", q):
        dimensions.append("shipping_mode" if entity == "orders" else "orders.shipping_mode")
    elif re.search(r"\b(?:by|per|grouped by)\s+leg\s+(?:transport\s+)?mode\b", q) or (
        re.search(r"\b(?:by|per|grouped by|which)\s+(?:transport\s+)?mode\b", q)
        and entity == "legs"
    ):
        dimensions.append("transport_mode" if entity == "legs" else "legs.transport_mode")
    elif re.search(r"\b(?:by|per|grouped by|which)\s+(?:primary\s+)?(?:transport\s+)?mode\b", q):
        dimensions.append(
            "primary_transport_mode"
            if entity == "shipments"
            else "shipments.primary_transport_mode"
        )
    if (
        re.search(r"\b(?:by|per|grouped by)\s+(?:shipment\s+)?status\b", q)
        or _is_overview_question(q)
    ):
        dimensions.append("status" if entity == "shipments" else "shipments.status")
    if re.search(r"\b(?:by|per|grouped by)\s+(?:alert\s+)?severity\b", q):
        dimensions.append("severity" if entity == "alerts" else "alerts.severity")
    if re.search(r"\b(?:by|per|grouped by)\s+cargo\s+class\b", q):
        dimensions.append("cargo_class")

    # Filters
    filters: list[FilterSpec] = []
    if not any(d.endswith("status") for d in dimensions) and not _is_overview_question(q):
        if re.search(r"\bdelayed\b", q):
            filters.append(
                FilterSpec(
                    field="status" if entity == "shipments" else "shipments.status",
                    op="=",
                    value="DELAYED",
                )
            )
        elif re.search(r"\bdelivered\b", q):
            filters.append(
                FilterSpec(
                    field="status" if entity == "shipments" else "shipments.status",
                    op="=",
                    value="DELIVERED",
                )
            )
        elif re.search(r"\bin[- ]transit\b", q):
            filters.append(
                FilterSpec(
                    field="status" if entity == "shipments" else "shipments.status",
                    op="=",
                    value="IN_TRANSIT",
                )
            )

    if re.search(r"\bopen\b", q) and ("total_exposure_usd" in metrics or "alert" in q):
        filters.append(
            FilterSpec(
                field="status" if entity == "alerts" else "alerts.status",
                op="=",
                value="OPEN",
            )
        )

    if re.search(r"\b(?:high\s+or\s+critical|critical\s+or\s+high)\b", q):
        filters.append(
            FilterSpec(
                field="severity" if entity == "alerts" else "alerts.severity",
                op="in",
                value=["HIGH", "CRITICAL"],
            )
        )
    elif re.search(r"\bcritical\b", q) and "alert" in q:
        filters.append(
            FilterSpec(
                field="severity" if entity == "alerts" else "alerts.severity",
                op="=",
                value="CRITICAL",
            )
        )

    if not any("mode" in d for d in dimensions):
        for mode_kw, mode_val in (
            (r"\b(?:sea|ocean)\s+shipments?\b", "SEA"),
            (r"\bair\s+shipments?\b", "AIR"),
            (r"\broad\s+shipments?\b", "ROAD"),
            (r"\brail\s+shipments?\b", "RAIL"),
        ):
            if re.search(mode_kw, q):
                filters.append(
                    FilterSpec(
                        field=(
                            "primary_transport_mode"
                            if entity == "shipments"
                            else "shipments.primary_transport_mode"
                        ),
                        op="=",
                        value=mode_val,
                    )
                )
                break

    cont_match = re.search(
        r"\b(?:at least|>=|minimum of)\s+(\d+)\s+containers?\b", q
    )
    if cont_match:
        filters.append(
            FilterSpec(
                field="container_count" if entity == "shipments" else "shipments.container_count",
                op=">=",
                value=int(cont_match.group(1)),
            )
        )
    else:
        gt_match = re.search(r"\b(?:more than|greater than|>)\s+(\d+)\s+containers?\b", q)
        if gt_match:
            filters.append(
                FilterSpec(
                    field=(
                        "container_count"
                        if entity == "shipments"
                        else "shipments.container_count"
                    ),
                    op=">",
                    value=int(gt_match.group(1)),
                )
            )

    corridor_term: str | None = None
    for pattern, term in _CORRIDOR_DISRUPTION_KEYWORDS:
        if re.search(pattern, q):
            corridor_term = term
            break

    if corridor_term is not None:
        if entity not in {"alerts", "shipments", "disruptions", "decisions"}:
            return None
        filters.append(
            FilterSpec(
                field="description" if entity == "disruptions" else "disruptions.description",
                op="contains",
                value=corridor_term,
            )
        )

    order_dir: Literal["asc", "desc"] = (
        "asc" if re.search(r"\b(lowest|least|smallest|min)\b", q) else "desc"
    )
    limit = 50
    top_match = re.search(r"\btop\s+(\d+)\b", q)
    if top_match:
        limit = max(1, min(200, int(top_match.group(1))))
    elif re.search(r"\bwhich\b.*\b(highest|lowest|most|least)\b", q):
        limit = 5

    spec = SemanticQuerySpec(
        entity=entity,
        metrics=metrics,
        dimensions=dimensions,
        filters=filters,
        include_historical=include_historical,
        order_by=metrics[0],
        order_dir=order_dir,
        limit=limit,
    )
    if _detect_unresolved_subset_filter(question, spec) is not None:
        return None
    return spec


async def _compute_active_network_overview(session: AsyncSession) -> dict[str, Any]:
    """Compute active control-tower counts strictly excluding HISTORICAL records."""
    active_filter = Shipment.provenance != "HISTORICAL"
    total_shipments = (
        await session.execute(select(func.count(Shipment.id)).where(active_filter))
    ).scalar() or 0
    delayed_shipments = (
        await session.execute(
            select(func.count(Shipment.id)).where(
                active_filter,
                (Shipment.status == ShipmentStatus.DELAYED) | (Shipment.status == "DELAYED"),
            )
        )
    ).scalar() or 0
    in_transit_shipments = (
        await session.execute(
            select(func.count(Shipment.id)).where(
                active_filter,
                (Shipment.status == ShipmentStatus.IN_TRANSIT) | (Shipment.status == "IN_TRANSIT"),
            )
        )
    ).scalar() or 0
    delivered_shipments = (
        await session.execute(
            select(func.count(Shipment.id)).where(
                active_filter,
                (Shipment.status == ShipmentStatus.DELIVERED) | (Shipment.status == "DELIVERED"),
            )
        )
    ).scalar() or 0
    open_alerts = (
        await session.execute(
            select(func.count(Alert.id))
            .join(Shipment, Alert.shipment_id == Shipment.id)
            .where(Alert.status != "RESOLVED", active_filter)
        )
    ).scalar() or 0
    total_exposure = (
        await session.execute(
            select(func.coalesce(func.sum(Alert.financial_exposure), 0.0))
            .join(Shipment, Alert.shipment_id == Shipment.id)
            .where(Alert.status != "RESOLVED", active_filter)
        )
    ).scalar() or 0.0
    return {
        "total_shipments": int(total_shipments),
        "delayed_shipments": int(delayed_shipments),
        "in_transit_shipments": int(in_transit_shipments),
        "delivered_shipments": int(delivered_shipments),
        "open_alerts": int(open_alerts),
        "total_exposure": float(total_exposure),
    }


def _format_scalar(key: str, val: Any) -> str:
    if isinstance(val, float):
        if "rate" in key:
            return f"{val:.4f}"
        if "usd" in key or "exposure" in key or "revenue" in key:
            return f"${val:,.2f}"
        return f"{val:,.2f}"
    return str(val)


def _format_semantic_markdown(
    question: str,
    spec: SemanticQuerySpec,
    rows: list[dict[str, Any]],
    overview: dict[str, Any] | None = None,
    *,
    offline_notice: bool = False,
) -> str:
    """Deterministically format verified semantic SQL rows into Markdown."""
    prefix = (
        "[AI Advisory Offline] Operating in deterministic semantic fallback mode.\n\n"
        if offline_notice
        else ""
    )

    if _is_overview_question(question) and overview is not None:
        return (
            f"{prefix}Network Overview: {overview['total_shipments']} total active shipments "
            f"({overview['in_transit_shipments']} in-transit, "
            f"{overview['delayed_shipments']} delayed, "
            f"{overview['delivered_shipments']} delivered). "
            f"{overview['open_alerts']} active open alert(s) with "
            f"${overview['total_exposure']:,.2f} total exposure across global corridors."
        )

    if not rows:
        return (
            f"{prefix}### Network Analytics Summary\n\n"
            f"No matching records found for query on `{spec.entity}` "
            f"(include_historical={spec.include_historical})."
        )

    scope_label = (
        "Active + Historical"
        if spec.include_historical
        else "Active network (excluding HISTORICAL)"
    )
    lines = [
        f"{prefix}### Network Analytics Summary (`{spec.entity}`)",
        "",
        f"Scope: {scope_label}.",
        "",
    ]
    for row in rows[:20]:
        parts = [f"**{k}**: {_format_scalar(k, v)}" for k, v in row.items()]
        lines.append("- " + " | ".join(parts))
    return "\n".join(lines)


async def run_network_semantic_pipeline(
    session: AsyncSession,
    *,
    question: str,
    adapter=None,
    user=None,
) -> dict[str, Any]:
    """Execute the full network semantic SQL pipeline and return answer + debug metadata."""
    dialect = _detect_dialect(session)
    registry = load_semantic_registry()

    # 1. Refusal / guard check
    refusal_reason = check_network_refusal(question)
    if refusal_reason is not None:
        _record_llm_audit(
            session,
            question=question,
            answer=REFUSAL_MESSAGE,
            entity_type="network",
            entity_id=None,
            user=user,
            note=f"refusal:{refusal_reason}",
            source="rules",
        )
        await session.commit()
        return {
            "answer": REFUSAL_MESSAGE,
            "source": "rules",
            "provenance": "DERIVED",
            "refused": True,
            "spec": None,
            "rows": [],
        }

    adapters_to_try = _resolve_adapters(adapter)
    sys_inst, extract_prompt = _build_extraction_prompt(question, registry)

    # 2. Structured SemanticQuerySpec extraction
    # Fast-path deterministic intent parsing for non-judgment KPI/status queries
    # when no explicit adapter is injected.
    spec: SemanticQuerySpec | None = None
    used_llm_extraction = False
    if adapter is None and not needs_llm(question):
        spec = parse_network_intent(question)

    if spec is None:
        for ad in adapters_to_try:
            if not hasattr(ad, "extract_structured"):
                continue
            try:
                candidate = await ad.extract_structured(
                    extract_prompt,
                    SemanticQuerySpec,
                    system_instruction=sys_inst,
                )
                if candidate is not None:
                    unresolved_reason = _detect_unresolved_subset_filter(question, candidate)
                    if unresolved_reason is not None:
                        logger.warning(
                            "LLM extracted SemanticQuerySpec omitted requested corridor/disruption filter (%s); rejecting unfiltered spec",
                            unresolved_reason,
                        )
                        continue
                    # Validate compilation + AST before accepting LLM-extracted spec
                    sql_test, _ = compile_semantic_query(
                        candidate, dialect=dialect, registry=registry
                    )
                    validate_sql_ast(sql_test, registry=registry, dialect=dialect)
                    spec = candidate
                    used_llm_extraction = True
                    break
            except (ValueError, SqlGuardViolation) as guard_err:
                logger.warning("LLM extracted SemanticQuerySpec rejected by guard: %s", guard_err)
            except Exception as exc:  # noqa: BLE001
                logger.warning("Structured extraction failed on %s: %s", type(ad).__name__, exc)

    if spec is None:
        spec = parse_network_intent(question)

    # 3. If still None -> out-of-scope / ambiguous refusal or legacy overview fallback
    if spec is None:
        unresolved_reason = _detect_unresolved_subset_filter(question, None)
        if unresolved_reason is not None:
            clarify_filter = (
                "The requested corridor, region, or disruption filter could not be resolved "
                "against the governed semantic layer, so unfiltered global totals were withheld. "
                "Supported filters include shipment status, transport mode, alert severity/status, "
                "provenance, and indexed disruption corridors (e.g. Red Sea, Suez, Bab-el-Mandeb)."
            )
            _record_llm_audit(
                session,
                question=question,
                answer=clarify_filter,
                entity_type="network",
                entity_id=None,
                user=user,
                note=f"refusal:{unresolved_reason}",
                source="rules",
            )
            await session.commit()
            return {
                "answer": clarify_filter,
                "source": "rules",
                "provenance": "DERIVED",
                "refused": True,
                "spec": None,
                "rows": [],
            }

        if _is_overview_question(question):
            overview = await _compute_active_network_overview(session)
            answer = (
                f"Network Overview: {overview['total_shipments']} total active shipments "
                f"({overview['in_transit_shipments']} in-transit, "
                f"{overview['delayed_shipments']} delayed). "
                f"{overview['open_alerts']} active open alert(s) across global corridors."
            )
            _record_llm_audit(
                session,
                question=question,
                answer=answer,
                entity_type="network",
                entity_id=None,
                user=user,
                note="network_legacy_overview",
                source="rules",
            )
            await session.commit()
            return {
                "answer": answer,
                "source": "rules",
                "provenance": "DERIVED",
                "refused": False,
                "spec": None,
                "rows": [overview],
            }

        clarify = (
            "Request could not be mapped to an approved semantic metric. "
            "Please ask about active shipments, SLA breach rate, revenue, CO2 emissions, "
            "alert financial exposure, or port congestion."
        )
        _record_llm_audit(
            session,
            question=question,
            answer=clarify,
            entity_type="network",
            entity_id=None,
            user=user,
            note="refusal:out_of_scope_or_ambiguous",
            source="rules",
        )
        await session.commit()
        return {
            "answer": clarify,
            "source": "rules",
            "provenance": "DERIVED",
            "refused": True,
            "spec": None,
            "rows": [],
        }

    # 4. Compile -> AST Validate -> Execute guarded SQL
    try:
        sql, params = compile_semantic_query(spec, dialect=dialect, registry=registry)
        validated_sql = validate_sql_ast(sql, registry=registry, dialect=dialect)
        rows = await execute_guarded_query(
            session,
            sql=validated_sql,
            params=params,
            registry=registry,
            dialect=dialect,
        )
        if dialect == "postgres":
            # End the SET LOCAL TRANSACTION READ ONLY transaction before writing audit_logs.
            await session.commit()
    except (ValueError, SqlGuardViolation) as err:
        logger.warning("Semantic query execution rejected: %s", err)
        _record_llm_audit(
            session,
            question=question,
            answer=REFUSAL_MESSAGE,
            entity_type="network",
            entity_id=None,
            user=user,
            note="refusal:semantic_guard_rejected",
            source="rules",
        )
        await session.commit()
        return {
            "answer": REFUSAL_MESSAGE,
            "source": "rules",
            "provenance": "DERIVED",
            "refused": True,
            "spec": spec.model_dump(),
            "rows": [],
        }

    overview_data = (
        await _compute_active_network_overview(session)
        if _is_overview_question(question)
        else None
    )

    # 5. Grounded synthesis (LLM formatting over verified rows, or deterministic Markdown fallback)
    should_use_llm = used_llm_extraction or needs_llm(question)
    if should_use_llm and adapters_to_try:
        synth_prompt = (
            "[SYSTEM INSTRUCTION]\n"
            "You are NexaFreight AI Copilot answering a network analytics inquiry.\n"
            "Format the VERIFIED QUERY RESULTS into a concise Markdown summary.\n"
            "CRITICAL: Cite ONLY numbers present in VERIFIED QUERY RESULTS verbatim. "
            "Never invent numbers.\n\n"
            f"[SEMANTIC QUERY SPEC]\n{json.dumps(spec.model_dump(), indent=2)}\n\n"
            f"[VERIFIED QUERY RESULTS]\n{json.dumps(rows, indent=2)}\n\n"
            f"[USER QUESTION]\n{question}\n"
        )
        for ad in adapters_to_try:
            try:
                raw_answer = await _call_adapter_complete(
                    ad, synth_prompt, max_tokens=COPILOT_MAX_TOKENS
                )
                if raw_answer:
                    answer = raw_answer.strip()
                    _record_llm_audit(
                        session,
                        question=question,
                        answer=answer,
                        entity_type="network",
                        entity_id=None,
                        user=user,
                        note="network_semantic_sql_llm",
                        source="llm",
                    )
                    await session.commit()
                    return {
                        "answer": answer,
                        "source": "llm",
                        "provenance": "DERIVED",
                        "refused": False,
                        "spec": spec.model_dump(),
                        "rows": rows,
                    }
            except Exception as exc:  # noqa: BLE001
                logger.warning("Network synthesis adapter %s failed: %s", type(ad).__name__, exc)

    offline_fallback = needs_llm(question)
    source: Literal["rules", "rules_fallback"] = "rules_fallback" if offline_fallback else "rules"
    answer = _format_semantic_markdown(
        question,
        spec,
        rows,
        overview_data,
        offline_notice=offline_fallback,
    )
    _record_llm_audit(
        session,
        question=question,
        answer=answer,
        entity_type="network",
        entity_id=None,
        user=user,
        note="network_semantic_sql_fallback" if offline_fallback else "network_semantic_sql_rules",
        source=source,
    )
    await session.commit()
    return {
        "answer": answer,
        "source": source,
        "provenance": "DERIVED",
        "refused": False,
        "spec": spec.model_dump(),
        "rows": rows,
    }


async def answer_network_question(
    session: AsyncSession,
    *,
    question: str,
    adapter=None,
    user=None,
) -> dict:
    """Answer fleet/network-level questions via governed semantic SQL + audit logging."""
    result = await run_network_semantic_pipeline(
        session,
        question=question,
        adapter=adapter,
        user=user,
    )
    return {
        "answer": result["answer"],
        "source": result["source"],
        "provenance": result["provenance"],
    }


def _record_llm_audit(
    session: AsyncSession,
    *,
    question: str,
    answer: str,
    shipment: Shipment | None = None,
    entity_type: str | None = None,
    entity_id: str | None = None,
    user=None,
    note: str | None = None,
    source: str | None = None,
) -> None:
    """Paper trail: every Copilot interaction gets SHA-256 input/output hashes."""
    resolved_entity_type = entity_type or ("shipment" if shipment is not None else "network")
    resolved_entity_id = (
        entity_id
        if entity_id is not None
        else (shipment.id if shipment is not None else None)
    )
    details = {"note": note or "ok"}
    if source is not None:
        details["source"] = source

    session.add(
        AuditLog(
            actor_type="user" if user is not None else "system",
            actor_id=getattr(user, "id", None),
            actor_name=getattr(user, "full_name", None) or "copilot",
            action="llm_query",
            entity_type=resolved_entity_type,
            entity_id=resolved_entity_id,
            input_hash=hashlib.sha256((question or "").encode("utf-8")).hexdigest(),
            output_hash=hashlib.sha256((answer or "").encode("utf-8")).hexdigest(),
            details_json=json.dumps(details),
        )
    )
