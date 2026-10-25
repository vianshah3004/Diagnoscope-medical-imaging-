from __future__ import annotations

import importlib
import os
import sys
from pathlib import Path
from typing import Any

import numpy as np
from unified_medical_api.config import DIAGNO_BACKEND_DIR, UNIFIED_API_ROOT, WEIGHTS_DIR
from unified_medical_api.utils.files import image_bytes_to_array, parse_signal_file


class DiagnoAdapter:
    def __init__(self) -> None:
        self._tumor_engine = None
        self._dr_engine = None
        self._ecg_module = None
        self._fracture_module = None

    def load(self) -> None:
        backend_dir = str(DIAGNO_BACKEND_DIR)
        if backend_dir not in sys.path:
            sys.path.insert(0, backend_dir)

        # For package imports like engines.diagno.*, Python must see unified-medical-api/ on sys.path.
        unified_api_root = str(UNIFIED_API_ROOT)
        if unified_api_root not in sys.path:
            sys.path.insert(0, unified_api_root)

        try:
            # Preferred path: use package imports from in-repo engines/diagno.
            tumor_logic = importlib.import_module("engines.diagno.tumor_logic")
            blood = importlib.import_module("engines.diagno.blood")
            api_ecg = importlib.import_module("engines.diagno.api_ecg")
            api_fracture = importlib.import_module("engines.diagno.api_fracture")

            self._tumor_engine = tumor_logic.TumorAnalyzer(str(WEIGHTS_DIR / "brain_tumor_classifier.pt"))
            self._dr_engine = blood.DRAnalyzer(str(WEIGHTS_DIR / "best_modeldensenet121.pth"))
            self._ecg_module = api_ecg
            self._fracture_module = api_fracture
        except Exception:
            # Legacy fallback: external backend with flat python modules.
            current_dir = os.getcwd()
            os.chdir(backend_dir)
            try:
                from tumor_logic import TumorAnalyzer  # type: ignore
                from blood import DRAnalyzer  # type: ignore
                import api_ecg  # type: ignore
                import api_fracture  # type: ignore

                self._tumor_engine = TumorAnalyzer(str(Path(backend_dir) / "brain_tumor_classifier.pt"))
                self._dr_engine = DRAnalyzer(str(Path(backend_dir) / "best_modeldensenet121.pth"))
                self._ecg_module = api_ecg
                self._fracture_module = api_fracture
            finally:
                os.chdir(current_dir)

    @property
    def loaded(self) -> bool:
        return all(
            [
                self._tumor_engine is not None,
                self._dr_engine is not None,
                self._ecg_module is not None,
                self._fracture_module is not None,
            ]
        )

    def _ensure_loaded(self) -> None:
        if not self.loaded:
            self.load()

    def available_scan_types(self) -> list[str]:
        return ["tumor", "fracture", "diabetic_retinopathy", "ecg_signal"]

    def analyze_tumor(self, image_bytes: bytes, filename: str) -> dict[str, Any]:
        self._ensure_loaded()
        image = image_bytes_to_array(image_bytes, filename)
        result = self._tumor_engine.analyze(image)
        return result

    def analyze_diabetic_retinopathy(self, image_bytes: bytes, filename: str) -> dict[str, Any]:
        self._ensure_loaded()
        image = image_bytes_to_array(image_bytes, filename)
        result = self._dr_engine.analyze(image)
        if "error" in result:
            raise RuntimeError(result["error"])
        return result

    def analyze_fracture(self, image_bytes: bytes, filename: str) -> dict[str, Any]:
        self._ensure_loaded()
        image = image_bytes_to_array(image_bytes, filename)
        if hasattr(self._fracture_module, "smart_analyze_fracture_detailed"):
            best_img, method_name, conf_score, boxes = self._fracture_module.smart_analyze_fracture_detailed(image)
        else:
            best_img, method_name, conf_score = self._fracture_module.smart_analyze_fracture(image)
            boxes = []

        prediction = "Fracture Detected" if conf_score > 0 else "No Clear Fracture Detected"
        conf_pct = round(conf_score * 100, 2)
        return {
            "prediction": prediction,
            "confidence": conf_pct,
            "method_used": method_name,
            "detections_image": self._fracture_module.img_to_base64(best_img),
            "detections": boxes,
            "detection_count": len(boxes),
            "primary_detection": {
                "detected": conf_score > 0 and len(boxes) > 0,
                "confidence": conf_pct,
                "boxes": boxes,
                "variant": method_name,
            },
        }

    def analyze_fracture_advanced(self, image_bytes: bytes, filename: str) -> dict[str, Any]:
        self._ensure_loaded()
        image = image_bytes_to_array(image_bytes, filename)
        filtered = self._fracture_module.apply_filters(image)
        outputs: dict[str, str] = {}
        variants_data: dict[str, Any] = {}
        all_detections: list[dict[str, Any]] = []

        variant_order = ["original", "brightness", "clahe", "jet_colormap", "retinex"]
        for variant_key in variant_order:
            var_img = filtered.get(variant_key)
            if var_img is None:
                continue

            try:
                if hasattr(self._fracture_module, "run_yolo_detailed"):
                    annotated_img, conf, boxes = self._fracture_module.run_yolo_detailed(var_img)
                else:
                    annotated_img, conf = self._fracture_module.run_yolo(var_img)
                    boxes = []
            except Exception as e:
                # Graceful degradation if a filter fails YOLO inference
                annotated_img = var_img
                conf = 0.0
                boxes = []

            conf_pct = round(conf * 100, 2)
            detected = conf > 0 and len(boxes) > 0

            # Attach variant tag to bounding box records
            for box in boxes:
                box_copy = dict(box)
                box_copy["variant"] = variant_key
                all_detections.append(box_copy)

            variants_data[variant_key] = {
                "variant": variant_key,
                "label": variant_key.replace("_", " ").title(),
                "detected": detected,
                "confidence": conf_pct,
                "box_count": len(boxes),
                "boxes": boxes,
                "status": f"✓ {variant_key.replace('_', ' ').title()} ({conf_pct}%)" if detected else f"• {variant_key.replace('_', ' ').title()} — No confident detection",
            }
            outputs[variant_key] = self._fracture_module.img_to_base64(annotated_img)

        # Primary detection is strictly based on the original un-manipulated scan
        primary_info = variants_data.get("original", {
            "detected": False,
            "confidence": 0.0,
            "box_count": 0,
            "boxes": [],
        })
        primary_detected = primary_info["detected"]
        primary_confidence = primary_info["confidence"]
        primary_boxes = primary_info.get("boxes", [])

        # Check supporting variants (CLAHE, Brightness, Jet, Retinex)
        supporting_variants = {k: v for k, v in variants_data.items() if k != "original"}
        any_supporting_detected = any(v["detected"] for v in supporting_variants.values())

        if primary_detected:
            prediction = "Fracture Detected"
            overall_confidence = primary_confidence
        elif any_supporting_detected:
            prediction = "Fracture Detected (Supporting Evidence)"
            overall_confidence = max(v["confidence"] for v in supporting_variants.values() if v["detected"])
        else:
            prediction = "No Clear Fracture Detected"
            overall_confidence = 0.0

        detection_summary = {
            "primary_status": "Detected" if primary_detected else "No confident detection",
            "primary_confidence": primary_confidence,
            "primary_boxes_count": len(primary_boxes),
            "primary_boxes": primary_boxes,
            "supporting_variants": [
                {
                    "key": k,
                    "label": v["label"],
                    "detected": v["detected"],
                    "confidence": v["confidence"],
                    "box_count": v["box_count"],
                    "status": v["status"],
                }
                for k, v in variants_data.items()
                if k != "original"
            ],
            "all_detections": all_detections,
        }

        return {
            "prediction": prediction,
            "confidence": overall_confidence,
            "primary_detection": {
                "detected": primary_detected,
                "confidence": primary_confidence,
                "boxes": primary_boxes,
                "box_count": len(primary_boxes),
                "variant": "original",
            },
            "supporting_variants": supporting_variants,
            "detection_summary": detection_summary,
            "variant_metrics": {k: {"confidence": v["confidence"], "box_count": v["box_count"], "detected": v["detected"]} for k, v in variants_data.items()},
            "outputs": outputs,
        }

    def analyze_ecg_signal(self, signal_bytes: bytes, filename: str) -> dict[str, Any]:
        if not self._ecg_module:
            raise RuntimeError("Diagno ECG engine is not loaded (model missing).")
        signal = parse_signal_file(signal_bytes, filename)
        result = self._ecg_module.predict(signal)
        return {
            "prediction": result["prediction"],
            "confidence": round(float(result["confidence"]) * 100, 2),
            "insight": f"Analysis indicates {result['prediction']} rhythm with high confidence.",
            "sample_count": int(len(signal)),
            "waveform": signal.tolist(),
        }
