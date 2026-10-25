from __future__ import annotations

import os
import tempfile
import uuid
from typing import Any
import requests
from gradio_client import Client, handle_file

from unified_medical_api.config import UNIFIED_API_ROOT

class HuggingFaceService:
    def __init__(self):
        self.space_id = os.getenv("HF_SPACE_ID", "vianshah/diagnoscope-ai")
        self.token = os.getenv("HF_TOKEN")
        self.client = None

    def _ensure_client(self):
        if not self.client:
            if not self.token:
                raise ValueError("HF_TOKEN is not configured for HuggingFaceService.")
            self.client = Client(self.space_id, hf_token=self.token)

    def analyze_atlas(self, scan_type: str, image_bytes: bytes, mc_samples: int = 1, mode: str = "standard") -> dict[str, Any]:
        self._ensure_client()
        with tempfile.NamedTemporaryFile(suffix=".png", delete=False) as tf:
            tf.write(image_bytes)
            tf.flush()
            try:
                result = self.client.predict(
                    scan_type=scan_type,
                    mode=mode,
                    mc_samples=mc_samples,
                    image_path=handle_file(tf.name),
                    api_name="/predict_atlas"
                )
                if isinstance(result, str):
                    import json
                    try:
                        return json.loads(result)
                    except:
                        pass
                return result
            finally:
                os.remove(tf.name)

    def analyze_tumor(self, image_bytes: bytes) -> dict[str, Any]:
        self._ensure_client()
        with tempfile.NamedTemporaryFile(suffix=".png", delete=False) as tf:
            tf.write(image_bytes)
            tf.flush()
            try:
                result = self.client.predict(
                    image_path=handle_file(tf.name),
                    api_name="/predict_tumor"
                )
                return result
            finally:
                os.remove(tf.name)

    def analyze_dr(self, image_bytes: bytes) -> dict[str, Any]:
        self._ensure_client()
        with tempfile.NamedTemporaryFile(suffix=".png", delete=False) as tf:
            tf.write(image_bytes)
            tf.flush()
            try:
                result = self.client.predict(
                    image_path=handle_file(tf.name),
                    api_name="/predict_dr"
                )
                return result
            finally:
                os.remove(tf.name)
                
    def analyze_fracture(self, image_bytes: bytes) -> dict[str, Any]:
        self._ensure_client()
        with tempfile.NamedTemporaryFile(suffix=".png", delete=False) as tf:
            tf.write(image_bytes)
            tf.flush()
            try:
                result = self.client.predict(
                    image_path=handle_file(tf.name),
                    api_name="/predict_fracture"
                )
                return result
            finally:
                os.remove(tf.name)
                
    def analyze_fracture_advanced(self, image_bytes: bytes) -> dict[str, Any]:
        self._ensure_client()
        with tempfile.NamedTemporaryFile(suffix=".png", delete=False) as tf:
            tf.write(image_bytes)
            tf.flush()
            try:
                result = self.client.predict(
                    image_path=handle_file(tf.name),
                    api_name="/predict_fracture_advanced"
                )
                return result
            finally:
                os.remove(tf.name)

    def analyze_ecg(self, file_bytes: bytes, filename: str) -> dict[str, Any]:
        self._ensure_client()
        ext = os.path.splitext(filename)[1] or ".dat"
        with tempfile.NamedTemporaryFile(suffix=ext, delete=False) as tf:
            tf.write(file_bytes)
            tf.flush()
            try:
                result = self.client.predict(
                    file_path=handle_file(tf.name),
                    api_name="/predict_ecg"
                )
                return result
            finally:
                os.remove(tf.name)

hf_service = HuggingFaceService()
