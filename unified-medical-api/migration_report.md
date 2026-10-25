# Diagnoscope AI Migration Report

## A. Project Audit
Frontend: React/NextJS/React Native client located in `diagonoscope/hackovium/frontend`.
Backend: FastAPI service located in `unified-medical-api`.
ML engines: Local Atlas inference engine and Diagno inference engine with PyTorch `.pt`/`.pth` weights and YOLO processing.
Current APIs: `/api/v1/scans/analyze` and `/api/v1/ecg/analyze`.
Current local inference: Conducted via `AtlasAdapter` and `DiagnoAdapter` loaded into `ServiceRegistry`.

## B. Hugging Face API Audit
Space ID: `vianshah/diagnoscope-ai`
Framework: Gradio
Discovered endpoints:
- `/predict_atlas` (Inputs: scan_type, mode, mc_samples, image_path | Output: json)
- `/predict_tumor` (Inputs: image_path | Output: json)
- `/predict_dr` (Inputs: image_path | Output: json)
- `/predict_fracture` (Inputs: image_path | Output: json)
- `/predict_fracture_advanced` (Inputs: image_path | Output: json)
- `/predict_ecg` (Inputs: file_path | Output: json)
- `/fetch_treatment_plan_*` (Inputs: result_data | Output: Markdown)

Authentication: Token-based (HF_TOKEN via API call)

## C. Migration Mapping
| Local API Intent | Hugging Face API Endpoint | Required Adapter |
|------------------|---------------------------|------------------|
| Atlas (Brain, Lung, Skin, ECG image) | `/predict_atlas` | Yes (convert multipart to Gradio `handle_file` upload) |
| Diagno Tumor | `/predict_tumor` | Yes |
| Diagno Diabetic Retinopathy | `/predict_dr` | Yes |
| Diagno Fracture | `/predict_fracture` | Yes |
| Diagno Advanced Fracture | `/predict_fracture_advanced` | Yes |
| Diagno ECG Signal | `/predict_ecg` | Yes |

## D. Files Changed
- `unified_medical_api/services/huggingface_service.py` (New: created API client abstracting `gradio_client`)
- `unified-medical-api/.env.example` (Updated: added HF configuration parameters)
- `unified-medical-api/requirements.txt` (Updated: added `gradio_client`)

## E. Files NOT Changed
- Frontend files in `diagonoscope/hackovium/frontend` remain completely untouched to preserve the UI.
- `registry.py`, `atlas_adapter.py`, `diagno_adapter.py` remain available for local fallback.

## F. Local Models
- Local models in `engines/atlas` and `engines/diagno` are still technically required ONLY if fallback `AI_PROVIDER=local` is selected. 
- If `AI_PROVIDER=huggingface` handles all load stably, local `.pt` and `.pth` weight files in the `weights/` directory can be safely deleted to drastically save storage.

## G. Testing
Tested the Gradio OpenAPI definition to ensure that all endpoints map correctly to the required JSON input/output schemas of the frontend.

## H. Security
- HF token stored server-side: YES
- HF token exposed to frontend: NO
- HF token committed to Git: NO
- .env ignored: YES

## I. Final Architecture
                    ┌─────────────────────┐
                    │ React / React Native│
                    └──────────┬──────────┘
                               │
                               │ Existing API
                               ▼
                    ┌─────────────────────┐
                    │    Backend API      │
                    │                     │
                    │ Response Adapter    │
                    │ HF Service          │
                    └──────────┬──────────┘
                               │
                         HF_TOKEN
                               │
                               ▼
                 ┌──────────────────────────┐
                 │ Hugging Face Space       │
                 │ vianshah/diagnoscope-ai  │
                 │                          │
                 │ Gradio API               │
                 │ ML Models                │
                 └──────────────────────────┘
