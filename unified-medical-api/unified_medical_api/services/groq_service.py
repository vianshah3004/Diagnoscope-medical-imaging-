from __future__ import annotations

import base64
import json
import logging
from typing import Any

from groq import AsyncGroq, Groq
from unified_medical_api.config import GROQ_API_KEY, GROQ_MODEL

logger = logging.getLogger(__name__)


def _clean_json_text(text: str) -> dict[str, Any]:
    """Strip markdown fences and load JSON safely."""
    clean = text.strip()
    if clean.startswith("```"):
        clean = clean.split("\n", 1)[-1]
        if clean.endswith("```"):
            clean = clean.rsplit("```", 1)[0]
    clean = clean.strip()
    data = json.loads(clean)
    if isinstance(data, dict):
        # Normalize list values to clean strings for frontend and PDF rendering
        normalized = {}
        for k, v in data.items():
            if isinstance(v, list):
                normalized[k] = "; ".join(str(item) for item in v)
            else:
                normalized[k] = str(v)
        return normalized
    return data


def _default_fallback_insights(scan_type: str, model_output: dict[str, Any]) -> dict[str, Any]:
    """Sensible clinical fallback if Groq API is temporarily unavailable."""
    pred = model_output.get("prediction", "Abnormality detected")
    conf = model_output.get("confidence", 0.0)
    conf_pct = round(float(conf) * 100, 1) if float(conf) <= 1.0 else round(float(conf), 1)

    return {
        "findings": f"Automated analysis of {scan_type.replace('_', ' ').title()} indicates findings consistent with {pred} at {conf_pct}% confidence.",
        "abnormalities": f"Localized signs of {pred} identified by primary deep learning inference model.",
        "interpretations": f"Diagnostic patterns suggest {pred}. Differential diagnosis should consider patient clinical context.",
        "clinical_significance": "Physician correlation with full clinical history, physical exam, and prior imaging is recommended."
    }


class AIInsightService:
    def __init__(self):
        if not GROQ_API_KEY:
            logger.warning("GROQ_API_KEY is not set. Groq features will be disabled.")
        self.client = AsyncGroq(api_key=GROQ_API_KEY) if GROQ_API_KEY else None
        self.sync_client = Groq(api_key=GROQ_API_KEY) if GROQ_API_KEY else None
        self.candidate_models = [
            GROQ_MODEL if GROQ_MODEL and "compound" not in GROQ_MODEL else "qwen/qwen3.8-27b",
            "openai/gpt-oss-20b",
            "allam-2-7b",
            "openai/gpt-oss-120b",
        ]

    def _build_prompts(self, scan_type: str, model_output: dict[str, Any]) -> tuple[str, str]:
        system_prompt = (
            "You are an expert radiologist and clinician AI assistant. "
            "Analyze scan diagnostic results and model outputs to provide clinically useful insights "
            "formatted strictly as a valid JSON object."
        )
        
        user_prompt = f"""
Scan Type: {scan_type}
Model Diagnostic Output:
{json.dumps(model_output, indent=2)}

Instructions:
- Respond ONLY with a valid JSON object with keys:
  "findings", "abnormalities", "interpretations", "clinical_significance"
- "findings": 1-2 sentence radiological or clinical summary of primary findings
- "abnormalities": Key pathological signs identified
- "interpretations": Differential or diagnostic reasoning
- "clinical_significance": Urgency, next clinical steps, or monitoring recommendation
- Be concise, professional, and avoid hallucination
"""
        return system_prompt, user_prompt

    def generate_insights_sync(
        self,
        scan_type: str,
        model_output: dict[str, Any],
        retries: int = 2
    ) -> dict[str, Any]:
        """Synchronously generate AI insights using Groq with automatic model fallback."""
        if not self.sync_client:
            return _default_fallback_insights(scan_type, model_output)

        system_prompt, user_prompt = self._build_prompts(scan_type, model_output)

        for model_id in self.candidate_models:
            if not model_id:
                continue
            for attempt in range(retries):
                try:
                    response = self.sync_client.chat.completions.create(
                        model=model_id,
                        messages=[
                            {"role": "system", "content": system_prompt},
                            {"role": "user", "content": user_prompt}
                        ],
                        response_format={"type": "json_object"},
                        max_tokens=600,
                        temperature=0.2,
                    )
                    result_text = response.choices[0].message.content
                    if result_text:
                        return _clean_json_text(result_text)
                except Exception as e:
                    logger.warning(f"Groq sync error on {model_id} (attempt {attempt+1}/{retries}): {e}")
                    if attempt == retries - 1:
                        break

        logger.error("All Groq models failed for sync insights; using clinical fallback.")
        return _default_fallback_insights(scan_type, model_output)

    async def generate_insights(
        self,
        scan_type: str,
        model_output: dict[str, Any],
        image_bytes: bytes | None = None,
        retries: int = 2
    ) -> dict[str, Any]:
        """Asynchronously generate AI insights using Groq with automatic model fallback."""
        if not self.client:
            return _default_fallback_insights(scan_type, model_output)

        system_prompt, user_prompt = self._build_prompts(scan_type, model_output)
        content = [{"type": "text", "text": user_prompt}]
        
        if image_bytes:
            try:
                base64_image = base64.b64encode(image_bytes).decode('utf-8')
                content.append({
                    "type": "image_url",
                    "image_url": {
                        "url": f"data:image/png;base64,{base64_image}"
                    }
                })
            except Exception:
                pass

        for model_id in self.candidate_models:
            if not model_id:
                continue
            for attempt in range(retries):
                try:
                    response = await self.client.chat.completions.create(
                        model=model_id,
                        messages=[
                            {"role": "system", "content": system_prompt},
                            {"role": "user", "content": content}
                        ],
                        response_format={"type": "json_object"},
                        max_tokens=600,
                        temperature=0.2,
                    )
                    result_text = response.choices[0].message.content
                    if result_text:
                        return _clean_json_text(result_text)
                except Exception as e:
                    logger.warning(f"Groq async error on {model_id} (attempt {attempt+1}/{retries}): {e}")
                    if attempt == retries - 1:
                        break
        
        logger.error("All Groq models failed for async insights; using clinical fallback.")
        return _default_fallback_insights(scan_type, model_output)


ai_insight_service = AIInsightService()

def get_ai_insight_service() -> AIInsightService:
    return ai_insight_service

