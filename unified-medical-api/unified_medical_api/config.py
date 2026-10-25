from __future__ import annotations

from pathlib import Path


PACKAGE_DIR = Path(__file__).resolve().parent
PROJECT_ROOT = PACKAGE_DIR.parent.parent
UNIFIED_API_ROOT = PROJECT_ROOT / "unified-medical-api"

# Atlas inference code lives inside this repo under unified-medical-api/engines/atlas
ATLAS_DIR = UNIFIED_API_ROOT / "engines" / "atlas"
WEIGHTS_DIR = UNIFIED_API_ROOT / "weights"

# Prefer the original external Diagno backend if it exists, otherwise use the in-repo engine package.
_external_diag_backend = PROJECT_ROOT / "diagonoscope" / "hackovium" / "backend"
DIAGNO_BACKEND_DIR = (
	_external_diag_backend if _external_diag_backend.exists() else UNIFIED_API_ROOT / "engines" / "diagno"
)

REPORT_OUTPUT_DIR = UNIFIED_API_ROOT / "generated_reports"

REPORT_OUTPUT_DIR.mkdir(parents=True, exist_ok=True)

import os
from dotenv import load_dotenv

# Ensure environment variables from unified-medical-api/.env are loaded
load_dotenv(UNIFIED_API_ROOT / ".env")
GROQ_API_KEY = os.getenv("GROQ_API_KEY")
GROQ_MODEL = os.getenv("GROQ_MODEL", "groq/compound-mini")

