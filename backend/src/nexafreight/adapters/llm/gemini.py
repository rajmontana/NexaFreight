"""Gemini LLM adapter for the AI copilot powered by `google-genai`.

NEVER raises — returns None on any error so callers fall back to
other providers or deterministic rule-based answers.
"""

from __future__ import annotations

import asyncio
import logging
import os
from typing import Any, TypeVar

from pydantic import BaseModel

logger = logging.getLogger(__name__)

DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite"
CANDIDATE_GEMINI_MODELS = [
    "gemini-3.5-flash-lite",
    "gemini-3.5-flash",
]
_DEPRECATED_GEMINI_ALIASES = frozenset({
    "gemini-1.5-flash",
    "gemini-1.5-flash-latest",
    "gemini-2.5-flash",
    "gemini-2.5-flash-lite",
})

TModel = TypeVar("TModel", bound=BaseModel)


def _normalize_gemini_model(raw: str | None, fallback: str) -> str:
    candidate = (raw or fallback).strip()
    if not candidate or candidate in _DEPRECATED_GEMINI_ALIASES:
        return fallback
    return candidate


class GeminiAdapter:
    """Thin async adapter over `google-genai` (`from google import genai`).

    Available when both the `google-genai` package and an API key are present.
    """

    def __init__(
        self,
        model_name: str | None = None,
        api_key: str | None = None,
        fallback_model: str | None = None,
    ) -> None:
        """Create adapter from explicit or environment config; client created lazily."""
        self._api_key = (api_key or os.getenv("GEMINI_API_KEY", "")).strip()
        self._model_name = _normalize_gemini_model(
            model_name or os.getenv("GEMINI_MODEL"),
            DEFAULT_GEMINI_MODEL,
        )
        self._fallback_model = _normalize_gemini_model(
            fallback_model or os.getenv("GEMINI_FALLBACK_MODEL"),
            CANDIDATE_GEMINI_MODELS[-1],
        )
        self._client: Any = None

    @property
    def available(self) -> bool:
        """True when an API key is configured and `google.genai` is importable."""
        if not self._api_key:
            return False
        try:
            from google import genai  # noqa: F401

            return True
        except ImportError:
            logger.debug("google-genai not installed; Gemini adapter unavailable")
            return False

    def _get_client(self) -> Any:
        if self._client is None:
            from google import genai

            self._client = genai.Client(api_key=self._api_key)
        return self._client

    def _candidate_models(self) -> list[str]:
        candidates = [self._model_name, self._fallback_model, *CANDIDATE_GEMINI_MODELS]
        deduped: list[str] = []
        for m in candidates:
            if m and m not in deduped:
                deduped.append(m)
        return deduped

    async def complete(self, prompt: str, *, max_tokens: int = 1024) -> str | None:
        """Get a text completion with candidate model fallback. Never raises."""
        if not self.available:
            return None

        try:
            from google.genai import types

            client = self._get_client()
        except Exception as cfg_err:  # noqa: BLE001
            logger.warning("Gemini configuration failed: %s", cfg_err)
            return None

        config = types.GenerateContentConfig(temperature=0.1, max_output_tokens=max_tokens)
        for m_name in self._candidate_models():
            try:
                response = await asyncio.wait_for(
                    asyncio.to_thread(
                        client.models.generate_content,
                        model=m_name,
                        contents=prompt,
                        config=config,
                    ),
                    timeout=30.0,
                )
                text = getattr(response, "text", None)
                if text:
                    return str(text).strip()
            except Exception as exc:  # noqa: BLE001
                logger.warning("Gemini complete with model %s failed: %s", m_name, exc)
                continue

        return None

    async def extract_structured(
        self,
        prompt: str,
        response_schema: type[TModel],
        *,
        system_instruction: str | None = None,
    ) -> TModel | None:
        """Extract a Pydantic model using native Gemini structured JSON output. Never raises."""
        if not self.available:
            return None

        try:
            from google.genai import types

            client = self._get_client()
        except Exception as cfg_err:  # noqa: BLE001
            logger.warning("Gemini structured client init failed: %s", cfg_err)
            return None

        config = types.GenerateContentConfig(
            temperature=0.0,
            max_output_tokens=1024,
            response_mime_type="application/json",
            response_schema=response_schema,
            system_instruction=system_instruction,
        )

        for m_name in self._candidate_models():
            try:
                response = await asyncio.wait_for(
                    asyncio.to_thread(
                        client.models.generate_content,
                        model=m_name,
                        contents=prompt,
                        config=config,
                    ),
                    timeout=30.0,
                )
                parsed = getattr(response, "parsed", None)
                if isinstance(parsed, response_schema):
                    return parsed
                text = getattr(response, "text", None)
                if text:
                    return response_schema.model_validate_json(str(text).strip())
            except Exception as exc:  # noqa: BLE001
                logger.warning("Gemini structured extraction with %s failed: %s", m_name, exc)
                continue

        return None
