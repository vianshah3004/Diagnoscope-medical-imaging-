from __future__ import annotations

import logging
import uuid
from typing import Any

from unified_medical_api.models.schemas import (
    AnalysisResult,
    AnalyzeResponse,
    ImagePayload,
    SourceInfo,
)
from unified_medical_api.services.groq_service import get_ai_insight_service
from unified_medical_api.services.registry import registry
from unified_medical_api.utils.files import detect_ecg_input_type

logger = logging.getLogger(__name__)


class AnalysisService:
    def scan_types(self) -> list[dict[str, object]]:
        return [
            {
                "scan_type": "brain",
                "label": "Brain MRI",
                "primary_engine": "atlas",
                "fallback_engine": "diagno_tumor",
                "input_types": ["image", "dicom"],
            },
            {
                "scan_type": "lung",
                "label": "Lung Scan",
                "primary_engine": "atlas",
                "fallback_engine": None,
                "input_types": ["image", "dicom"],
            },
            {
                "scan_type": "fracture",
                "label": "Fracture",
                "primary_engine": "diagno",
                "fallback_engine": None,
                "input_types": ["image", "dicom"],
            },
            {
                "scan_type": "skin",
                "label": "Skin Lesion",
                "primary_engine": "atlas",
                "fallback_engine": None,
                "input_types": ["image"],
            },
            {
                "scan_type": "diabetic_retinopathy",
                "label": "Diabetic Retinopathy",
                "primary_engine": "diagno",
                "fallback_engine": None,
                "input_types": ["image"],
            },
            {
                "scan_type": "ecg_signal",
                "label": "ECG Signal",
                "primary_engine": "diagno",
                "fallback_engine": None,
                "input_types": ["csv", "dat"],
            },
            {
                "scan_type": "ecg_image",
                "label": "ECG Image",
                "primary_engine": "atlas",
                "fallback_engine": None,
                "input_types": ["image"],
            },
            {
                "scan_type": "ecg",
                "label": "ECG (Auto)",
                "primary_engine": "atlas",
                "fallback_engine": None,
                "input_types": ["text", "csv"],
            },
        ]

    def analyze_files(
        self,
        scan_type: str,
        files: list[tuple[str, bytes]],
        mc_samples: int = 1,
        analysis_mode: str = "standard",
        preferred_engine: str | None = None,
    ) -> AnalyzeResponse:
        normalized = self._normalize_scan_type(scan_type)
        results = []
        insight_service = get_ai_insight_service()
        for filename, contents in files:
            res = self._analyze_one(
                normalized,
                filename,
                contents,
                mc_samples,
                analysis_mode=analysis_mode,
                preferred_engine=preferred_engine,
            )
            try:
                res.ai_insight = insight_service.generate_insights_sync(
                    scan_type=normalized,
                    model_output={
                        "prediction": res.prediction,
                        "confidence": res.confidence,
                        "details": res.details,
                    }
                )
            except Exception as e:
                logger.warning(f"Failed to generate AI insight for {filename}: {e}")
            results.append(res)

        return AnalyzeResponse(
            request_id=str(uuid.uuid4()),
            scan_type=normalized,
            results=results,
        )

    def analyze_ecg_file(self, filename: str, contents: bytes) -> AnalyzeResponse:
        detected = detect_ecg_input_type(filename, contents)
        result = self._analyze_one(detected, filename, contents, 1)
        try:
            insight_service = get_ai_insight_service()
            result.ai_insight = insight_service.generate_insights_sync(
                scan_type="ecg",
                model_output={
                    "prediction": result.prediction,
                    "confidence": result.confidence,
                    "details": result.details,
                }
            )
        except Exception as e:
            logger.warning(f"Failed to generate AI insight for ECG {filename}: {e}")

        return AnalyzeResponse(
            request_id=str(uuid.uuid4()),
            scan_type="ecg",
            results=[result],
        )

    def _normalize_scan_type(self, scan_type: str) -> str:
        value = scan_type.strip().lower().replace(" ", "_").replace("-", "_")
        aliases = {
            "tumor": "brain",
            "brainscan": "brain",
            "lungs": "lung",
            "pneumonia": "lung",
            "dr": "diabetic_retinopathy",
            "retinopathy": "diabetic_retinopathy",
            "skin_lesion": "skin",
            "ecg": "ecg_image",
            "fracture_scan": "fracture",
        }
        return aliases.get(value, value)

    def _analyze_one(
        self,
        scan_type: str,
        filename: str,
        contents: bytes,
        mc_samples: int,
        analysis_mode: str = "standard",
        preferred_engine: str | None = None,
    ) -> AnalysisResult:
        atlas = registry.atlas
        diagno = registry.diagno

        if scan_type in {"brain", "lung", "skin", "ecg_image"}:
            fallback_available = scan_type == "brain"
            if scan_type == "brain" and preferred_engine == "diagno":
                tumor_result = diagno.analyze_tumor(contents, filename)
                atlas_result = None
                try:
                    atlas_result = atlas.analyze(scan_type, contents, mc_samples=mc_samples)
                except Exception:
                    atlas_result = None
                return self._from_diagno_tumor(
                    filename,
                    tumor_result,
                    fallback_reason="Preferred Diagno tumor pipeline requested.",
                    atlas_payload=atlas_result,
                )
            try:
                atlas_result = atlas.analyze(scan_type, contents, mc_samples=mc_samples, analysis_mode=analysis_mode)
                return self._from_atlas(filename, scan_type, atlas_result, fallback_available)
            except Exception as exc:
                if scan_type != "brain":
                    raise RuntimeError(f"Atlas analysis failed for '{scan_type}': {exc}") from exc
                tumor_result = diagno.analyze_tumor(contents, filename)
                return self._from_diagno_tumor(filename, tumor_result, fallback_reason=str(exc))

        if scan_type == "fracture":
            if analysis_mode in {"advanced", "full"}:
                return self._from_diagno_fracture_advanced(
                    filename,
                    diagno.analyze_fracture_advanced(contents, filename),
                )
            return self._from_diagno_fracture(filename, diagno.analyze_fracture(contents, filename))

        if scan_type == "diabetic_retinopathy":
            return self._from_diagno_dr(filename, diagno.analyze_diabetic_retinopathy(contents, filename))

        if scan_type == "ecg_signal":
            return self._from_diagno_ecg_signal(filename, diagno.analyze_ecg_signal(contents, filename))

        raise ValueError(f"Unsupported scan_type '{scan_type}'.")

    def _from_atlas(
        self,
        filename: str,
        scan_type: str,
        payload: dict[str, Any],
        fallback_available: bool,
    ) -> AnalysisResult:
        prediction = payload.get("prediction", payload)
        
        visuals: list[ImagePayload] = []
        xai = prediction.get("xai", {})
        xai_label_map = {
            "gradcam_plus_plus": "Grad-CAM++",
            "layer_cam": "LayerCAM",
            "eigen_cam": "EigenCAM",
            "occlusion": "Occlusion Sensitivity",
            "lime_full": "LIME (Full)",
            "lime_positive": "LIME (Positive)",
        }
        for key, label in xai_label_map.items():
            xai_data = xai.get(key, {})
            b64 = xai_data.get("overlay_base64") or xai_data.get("heatmap_base64")
            if b64:
                visuals.append(ImagePayload(key=key, label=label, base64_data=b64))

        geom_b64 = prediction.get("geometry_overlay_base64")
        if geom_b64:
            visuals.append(ImagePayload(key="geometry_overlay", label="Lesion Geometry", base64_data=geom_b64))

        if not visuals:
            gradcam = prediction.get("gradcam", {})
            if gradcam.get("overlay_base64"):
                visuals.append(
                    ImagePayload(
                        key="overlay",
                        label="GradCAM Overlay",
                        base64_data=gradcam["overlay_base64"],
                    )
                )

        details = {
            "model_used": prediction.get("model_used"),
            "router": payload.get("router"),
            "predicted_index": prediction.get("predicted_index"),
            "image_quality": prediction.get("image_quality"),
            "saliency_stats": prediction.get("saliency_stats"),
            "explanation_agreement_pct": prediction.get("explanation_agreement_pct"),
            "xai_agreement_pct": prediction.get("xai_agreement_pct"),
            "ambiguity": prediction.get("ambiguity"),
            "lesion_geometry": prediction.get("lesion_geometry"),
            "interpretation": prediction.get("interpretation"),
        }
        return AnalysisResult(
            file_name=filename,
            scan_type=scan_type,
            input_type="image",
            prediction=prediction["predicted_label"],
            confidence=prediction["confidence"],
            probabilities=prediction.get("probabilities", []),
            visuals=visuals,
            details=details,
            source=SourceInfo(
                primary_engine="atlas",
                selected_engine="atlas",
                fallback_available=fallback_available,
                fallback_used=False,
            ),
        )

    def _from_diagno_tumor(
        self,
        filename: str,
        payload: dict[str, Any],
        fallback_reason: str,
        atlas_payload: dict[str, Any] | None = None,
    ) -> AnalysisResult:
        atlas_prediction = None
        atlas_probabilities: list[dict[str, Any]] = []
        if atlas_payload:
            atlas_prediction = atlas_payload.get("prediction", atlas_payload)
            atlas_probabilities = atlas_prediction.get("probabilities", [])

        prediction_label = atlas_prediction["predicted_label"] if atlas_prediction else payload["prediction"]
        prediction_confidence = atlas_prediction["confidence"] if atlas_prediction else float(payload["confidence"]) / 100.0

        merged_details = dict(payload)
        if atlas_prediction:
            merged_details["tumor_type_prediction"] = atlas_prediction["predicted_label"]
            merged_details["tumor_type_confidence"] = round(atlas_prediction["confidence"] * 100, 2)
            merged_details["atlas_probabilities"] = atlas_probabilities
            merged_details["prediction"] = atlas_prediction["predicted_label"]
            merged_details["confidence"] = round(atlas_prediction["confidence"] * 100, 2)

        visuals = self._visuals_from_map(
            {
                "segmentation": ("Segmentation", payload.get("segmented_base64")),
                "heatmap": ("AI Heatmap", payload.get("heatmap_base64")),
                "crop": ("Focused Region", payload.get("cropped_base64")),
            }
        )
        return AnalysisResult(
            file_name=filename,
            scan_type="brain",
            input_type="image",
            prediction=prediction_label,
            confidence=prediction_confidence,
            probabilities=atlas_probabilities,
            visuals=visuals,
            details=merged_details,
            source=SourceInfo(
                primary_engine="atlas",
                selected_engine="diagno_tumor",
                fallback_available=True,
                fallback_used=True,
                fallback_reason=fallback_reason,
            ),
        )

    def _from_diagno_fracture(self, filename: str, payload: dict[str, Any]) -> AnalysisResult:
        visuals = self._visuals_from_map({"detection": ("Detection", payload.get("detections_image"))})
        return AnalysisResult(
            file_name=filename,
            scan_type="fracture",
            input_type="image",
            prediction=payload.get("prediction", "Fracture Detected"),
            confidence=float(payload.get("confidence", 0.0)) / 100.0,
            visuals=visuals,
            details=payload,
            source=SourceInfo(
                primary_engine="diagno",
                selected_engine="diagno",
                fallback_available=False,
                fallback_used=False,
            ),
        )

    def _from_diagno_fracture_advanced(self, filename: str, payload: dict[str, Any]) -> AnalysisResult:
        visuals = self._visuals_from_map(
            {
                "original": ("Original", payload.get("outputs", {}).get("original")),
                "brightness": ("Brightness", payload.get("outputs", {}).get("brightness")),
                "clahe": ("CLAHE", payload.get("outputs", {}).get("clahe")),
                "jet_colormap": ("Jet Colormap", payload.get("outputs", {}).get("jet_colormap")),
                "retinex": ("Retinex", payload.get("outputs", {}).get("retinex")),
            }
        )
        return AnalysisResult(
            file_name=filename,
            scan_type="fracture",
            input_type="image",
            prediction=payload.get("prediction", "Fracture Detected"),
            confidence=float(payload.get("confidence", 0.0)) / 100.0,
            visuals=visuals,
            details=payload,
            source=SourceInfo(
                primary_engine="diagno",
                selected_engine="diagno_advanced",
                fallback_available=False,
                fallback_used=False,
            ),
        )

    def _from_diagno_dr(self, filename: str, payload: dict[str, Any]) -> AnalysisResult:
        visuals = self._visuals_from_map(
            {
                "original": ("Original", payload.get("original_base64")),
                "vessels": ("Retinal Vessels", payload.get("vessel_base64")),
                "lesions": ("Lesion Analysis", payload.get("lesion_base64")),
            }
        )
        return AnalysisResult(
            file_name=filename,
            scan_type="diabetic_retinopathy",
            input_type="image",
            prediction=payload["prediction"],
            confidence=float(payload["confidence"]) / 100.0,
            visuals=visuals,
            details=payload,
            source=SourceInfo(
                primary_engine="diagno",
                selected_engine="diagno",
                fallback_available=False,
                fallback_used=False,
            ),
        )

    def _from_diagno_ecg_signal(self, filename: str, payload: dict[str, Any]) -> AnalysisResult:
        return AnalysisResult(
            file_name=filename,
            scan_type="ecg_signal",
            input_type="signal",
            prediction=payload["prediction"],
            confidence=float(payload["confidence"]) / 100.0,
            details=payload,
            source=SourceInfo(
                primary_engine="diagno",
                selected_engine="diagno",
                fallback_available=False,
                fallback_used=False,
            ),
        )

    def _visuals_from_map(self, values: dict[str, tuple[str, str | None]]) -> list[ImagePayload]:
        visuals: list[ImagePayload] = []
        for key, (label, base64_data) in values.items():
            if base64_data:
                visuals.append(
                    ImagePayload(
                        key=key,
                        label=label,
                        base64_data=base64_data,
                    )
                )
        return visuals


analysis_service = AnalysisService()

def get_analysis_service() -> AnalysisService:
    return analysis_service
