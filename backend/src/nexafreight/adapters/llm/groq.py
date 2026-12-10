"""Groq LLM adapter for the NexaFreight AI copilot (ultra-fast inference).

Follows the minimal copilot adapter interface:
  adapter.available -> bool
  await adapter.complete(prompt) -> str | None
  await adapter.extract_structured(prompt, response_schema) -> BaseModel | None

NEVER raises — returns None on any error so callers fall back cleanly to
Gemini, Ollama, or deterministic rule-based answers.
"""

from __future__ import annotations

import json
import logging
import os
import re
from typing import Any, TypeVar

import httpx
from pydantic import BaseModel, ValidationError

logger = logging.getLogger(__name__)

DEFAULT_GROQ_MODEL = "qwen/qwen3.8-27b"
STRICT_SCHEMA_MODELS = ("qwen/qwen3.8-27b", "openai/gpt-oss-120b")
FALLBACK_STRUCTURED_MODEL = "qwen/qwen3.8-27b"
CANDIDATE_MODELS = ["qwen/qwen3.8-27b", "openai/gpt-oss-120b", "openai/gpt-oss-20b"]
GROQ_API_URL = "https://api.groq.com/openai/v1/chat/completions"

TModel = TypeVar("TModel", bound=BaseModel)


def _strip_json_fences(raw: str) -> str:
    """Strip optional markdown ```json fences around JSON output."""
    text = raw.strip()
    match = re.match(r"^```(?:json)?\s*(.*?)\s*```$", text, re.DOTALL | re.IGNORECASE)
    return match.group(1).strip() if match else text


def build_strict_json_schema(model_cls: type[BaseModel]) -> dict[str, Any]:
    """Convert a Pydantic JSON schema into an OpenAI/Groq strict-mode schema."""
    schema = model_cls.model_json_schema()

    def _dedupe_numeric_union(items: list[Any]) -> list[Any]:
        # Groq/OpenAI strict mode rejects unions containing both integer and number.
        has_number = any(isinstance(item, dict) and item.get("type") == "number" for item in items)
        if not has_number:
            return items
        return [
            item
            for item in items
            if not (isinstance(item, dict) and item.get("type") == "integer")
        ]

    def _enforce_strict(node: Any) -> Any:
        if isinstance(node, list):
            return [_enforce_strict(item) for item in node]
        if not isinstance(node, dict):
            return node
        out = {k: _enforce_strict(v) for k, v in node.items() if k != "default"}
        for union_key in ("anyOf", "oneOf"):
            if isinstance(out.get(union_key), list):
                out[union_key] = _dedupe_numeric_union(out[union_key])
        if out.get("type") == "object" or "properties" in out:
            props = out.get("properties", {})
            out["type"] = "object"
            out["additionalProperties"] = False
            out["required"] = list(props.keys())
        return out

    return _enforce_strict(schema)


class GroqAdapter:
    """Async adapter calling Groq Cloud's OpenAI-compatible completions API."""

    def __init__(
        self,
        api_key: str | None = None,
        model: str | None = None,
        structured_model: str | None = None,
    ) -> None:
        self._api_key = (api_key or os.getenv("GROQ_API_KEY", "")).strip()
        self._model = (model or os.getenv("GROQ_MODEL", DEFAULT_GROQ_MODEL)).strip()
        self._structured_model = (structured_model or STRICT_SCHEMA_MODELS[0]).strip()

    @property
    def available(self) -> bool:
        """True when a non-empty API key is present."""
        return bool(self._api_key)

    def _headers(self) -> dict[str, str]:
        return {
            "Authorization": f"Bearer {self._api_key}",
            "Content-Type": "application/json",
            "User-Agent": "NexaFreight/1.0",
        }

    async def complete(self, prompt: str, *, max_tokens: int = 1024) -> str | None:
        """Get a completion from Groq. Returns None on any error (never raises)."""
        if not self.available:
            return None

        headers = self._headers()
        models_to_try = [self._model] + [m for m in CANDIDATE_MODELS if m != self._model]

        for current_model in models_to_try:
            payload = {
                "model": current_model,
                "messages": [
                    {
                        "role": "system",
                        "content": (
                            "You are NexaFreight AI Copilot, an expert logistics "
                            "and supply chain assistant."
                        ),
                    },
                    {"role": "user", "content": prompt},
                ],
                "temperature": 0.2,
                "max_tokens": max_tokens,
            }

            try:
                async with httpx.AsyncClient(timeout=15.0) as client:
                    resp = await client.post(GROQ_API_URL, headers=headers, json=payload)
                    if resp.status_code == 200:
                        choices = resp.json().get("choices", [])
                        if choices:
                            ans = choices[0].get("message", {}).get("content", "").strip()
                            if ans:
                                return ans
                    elif resp.status_code == 404:
                        logger.info(
                            "Groq model %s not found (404); attempting fallback model",
                            current_model,
                        )
                        continue
                    else:
                        logger.warning(
                            "Groq API returned status %d: %s",
                            resp.status_code,
                            resp.text[:200],
                        )
                        return None
            except Exception as exc:  # noqa: BLE001
                logger.warning("Groq completion failed with model %s: %s", current_model, exc)
                continue

        return None

    async def _post_chat(self, client: httpx.AsyncClient, payload: dict[str, Any]) -> str | None:
        resp = await client.post(GROQ_API_URL, headers=self._headers(), json=payload)
        if resp.status_code == 200:
            choices = resp.json().get("choices", [])
            if choices:
                content = choices[0].get("message", {}).get("content", "")
                return content.strip() if content else None
            return None
        logger.info(
            "Groq structured request on model %s returned status %d: %s",
            payload.get("model"),
            resp.status_code,
            resp.text[:200],
        )
        return None

    async def extract_structured(
        self,
        prompt: str,
        response_schema: type[TModel],
        *,
        system_instruction: str | None = None,
    ) -> TModel | None:
        """Extract a Pydantic model using strict JSON Schema models with bounded fallback retry."""
        if not self.available:
            return None

        strict_schema = build_strict_json_schema(response_schema)
        sys_msg = system_instruction or (
            "Extract a valid JSON object matching the requested schema. Return JSON only."
        )

        strict_models: list[str] = []
        for m in (self._structured_model, *STRICT_SCHEMA_MODELS):
            if m and m not in strict_models:
                strict_models.append(m)

        try:
            async with httpx.AsyncClient(timeout=15.0) as client:
                # 1. Prioritize strict-schema-capable models
                for model_name in strict_models:
                    payload = {
                        "model": model_name,
                        "messages": [
                            {"role": "system", "content": sys_msg},
                            {"role": "user", "content": prompt},
                        ],
                        "temperature": 0.0,
                        "max_tokens": 1024,
                        "response_format": {
                            "type": "json_schema",
                            "json_schema": {
                                "name": response_schema.__name__,
                                "strict": True,
                                "schema": strict_schema,
                            },
                        },
                    }
                    try:
                        raw = await self._post_chat(client, payload)
                        if raw:
                            return response_schema.model_validate_json(_strip_json_fences(raw))
                    except (ValidationError, json.JSONDecodeError, ValueError) as val_err:
                        logger.warning(
                            "Groq strict schema validation failed on %s: %s", model_name, val_err
                        )
                    except Exception as exc:  # noqa: BLE001
                        logger.warning(
                            "Groq strict request failed on %s: %s", model_name, exc
                        )

                # 2. Fallback to JSON-object mode on available chat models with 1 bounded validation retry
                schema_hint = json.dumps(strict_schema, separators=(",", ":"))
                fallback_models: list[str] = []
                for m in (self._model, FALLBACK_STRUCTURED_MODEL, *CANDIDATE_MODELS):
                    if m and m not in fallback_models:
                        fallback_models.append(m)

                for fallback_model in fallback_models:
                    messages: list[dict[str, str]] = [
                        {
                            "role": "system",
                            "content": (
                                f"{sys_msg}\nYou MUST output valid JSON matching "
                                f"this schema:\n{schema_hint}"
                            ),
                        },
                        {"role": "user", "content": prompt},
                    ]
                    for attempt in range(2):
                        payload = {
                            "model": fallback_model,
                            "messages": messages,
                            "temperature": 0.0,
                            "max_tokens": 1024,
                            "response_format": {"type": "json_object"},
                        }
                        raw = await self._post_chat(client, payload)
                        if not raw:
                            break
                        cleaned = _strip_json_fences(raw)
                        try:
                            return response_schema.model_validate_json(cleaned)
                        except (ValidationError, json.JSONDecodeError, ValueError) as val_err:
                            logger.warning(
                                "Groq fallback structured validation attempt %d on %s failed: %s",
                                attempt + 1,
                                fallback_model,
                                val_err,
                            )
                            if attempt == 0:
                                messages.append({"role": "assistant", "content": cleaned})
                                messages.append(
                                    {
                                        "role": "user",
                                        "content": (
                                            "Your previous JSON failed Pydantic validation: "
                                            f"{val_err}. "
                                            "Fix only the invalid fields and return valid JSON."
                                        ),
                                    }
                                )
        except Exception as exc:  # noqa: BLE001
            logger.warning("Groq extract_structured failed unexpectedly: %s", exc)

        return None
