from fastapi import FastAPI, UploadFile, File, Form, HTTPException
from fastapi.responses import JSONResponse
from fastapi.middleware.cors import CORSMiddleware
from typing import List, Dict
import cv2
import numpy as np
import base64
import io
import uuid
import pydicom
import os

from ultralytics import YOLO
from PIL import Image
from fastapi.responses import FileResponse
from pydantic import BaseModel
from .report_generator import ReportGenerator
from unified_medical_api.config import WEIGHTS_DIR

# ================= APP =================
app = FastAPI(title="Fracture Detection API")

# Enable CORS
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# ================= REPORT MODELS =================
class ReportRequest(BaseModel):
    patient_name: str
    doctor_name: str
    diagnosis: str
    confidence: float
    metrics: dict
    images: dict
    modality: str

# ================= STORAGE =================
results_db: Dict[str, dict] = {}

# ================= MODEL =================
model = YOLO(str(WEIGHTS_DIR / "fracture_yolov8.pt"))

# ================= HELPERS =================
def img_to_base64(img):
    _, buffer = cv2.imencode(".png", cv2.cvtColor(img, cv2.COLOR_RGB2BGR))
    return base64.b64encode(buffer).decode("utf-8")

def process_image_file(file_content: bytes, filename: str) -> np.ndarray:
    try:
        if filename.lower().endswith(".dcm"):
            dicom_data = pydicom.dcmread(io.BytesIO(file_content))
            img = dicom_data.pixel_array
            
            if img.max() > 255:
                img = cv2.normalize(img, None, 0, 255, cv2.NORM_MINMAX)
            img = img.astype(np.uint8)
            
            if len(img.shape) == 2:
                img = cv2.cvtColor(img, cv2.COLOR_GRAY2RGB)
            return img
        else:
            return np.array(Image.open(io.BytesIO(file_content)).convert("RGB"))
            
    except Exception as e:
        print(f"Error processing file {filename}: {e}")
        return None

# ================= FILTERS =================
def apply_filters(img):
    A = cv2.normalize(img, None, 0, 255, cv2.NORM_MINMAX)
    gray = cv2.cvtColor(A, cv2.COLOR_RGB2GRAY)
    clahe = cv2.createCLAHE(2.0, (8,8))
    B = cv2.cvtColor(clahe.apply(gray), cv2.COLOR_GRAY2RGB)
    D = cv2.applyColorMap(B[:,:,0], cv2.COLORMAP_JET)

    def retinex(img):
        sigmas = [15, 80, 250]
        r = np.zeros_like(img, dtype=np.float32)
        for s in sigmas:
            r += np.log1p(img) - np.log1p(cv2.GaussianBlur(img, (0,0), s))
        return cv2.normalize(r, None, 0, 255, cv2.NORM_MINMAX).astype(np.uint8)

    F = cv2.cvtColor(retinex(B[:,:,0]), cv2.COLOR_GRAY2RGB)

    return {
        "original": img,
        "brightness": A,
        "clahe": B,
        "jet_colormap": D,
        "retinex": F
    }

# ================= SMART DETECTION LOGIC =================
def apply_bone_mask(img):
    gray = cv2.cvtColor(img, cv2.COLOR_RGB2GRAY)
    _, mask = cv2.threshold(gray, 20, 255, cv2.THRESH_BINARY)
    kernel = np.ones((5,5), np.uint8)
    mask = cv2.morphologyEx(mask, cv2.MORPH_OPEN, kernel)
    mask = cv2.morphologyEx(mask, cv2.MORPH_CLOSE, kernel)
    masked_img = cv2.bitwise_and(img, img, mask=mask)
    return masked_img

def run_yolo_detailed(img, conf=0.15):
    results = model(img, conf=conf)
    r = results[0]
    annotated = r.plot()
    
    boxes = []
    max_conf = 0.0
    if len(r.boxes) > 0:
        for box in r.boxes:
            xyxy = [round(float(c), 1) for c in box.xyxy[0].tolist()]
            c = float(box.conf[0].item())
            cls_id = int(box.cls[0].item())
            cls_name = r.names.get(cls_id, "fracture") if hasattr(r, "names") and r.names else "fracture"
            boxes.append({
                "class_name": cls_name,
                "class_id": cls_id,
                "confidence": round(c * 100, 1),
                "bbox": xyxy
            })
        max_conf = float(r.boxes.conf.max().item())
        
    return annotated, max_conf, boxes

def run_yolo(img):
    annotated, max_conf, _ = run_yolo_detailed(img)
    return annotated, max_conf

def smart_analyze_fracture_detailed(img):
    variants = {}
    variants['Raw Model (Standard)'] = img
    img_masked = apply_bone_mask(img)
    variants['Masked (Background Removed)'] = img_masked
    gray = cv2.cvtColor(img_masked, cv2.COLOR_RGB2GRAY)
    clahe = cv2.createCLAHE(clipLimit=3.0, tileGridSize=(8,8))
    img_clahe = cv2.cvtColor(clahe.apply(gray), cv2.COLOR_GRAY2RGB)
    variants['CLAHE (Enhanced Contrast)'] = img_clahe
    kernel = np.array([[0, -1, 0], [-1, 5,-1], [0, -1, 0]])
    img_sharp = cv2.filter2D(img_masked, -1, kernel)
    variants['Sharpened'] = img_sharp
    img_bright = cv2.convertScaleAbs(img_masked, alpha=1.2, beta=10)
    variants['Brightness Boost'] = img_bright

    best_variant = None
    best_conf = -1.0
    best_img = None
    best_boxes = []
    
    for name, var_img in variants.items():
        res_img, conf, boxes = run_yolo_detailed(var_img)
        combined_score = conf
        if conf > 0:
            edges = cv2.Canny(var_img, 100, 200)
            edge_density = np.count_nonzero(edges) / edges.size
            combined_score += (edge_density * 0.05) 

        if combined_score > best_conf:
            best_conf = combined_score
            best_variant = name
            best_img = res_img
            best_boxes = boxes

    if best_img is None:
        best_img, _, best_boxes = run_yolo_detailed(img)
        best_variant = "Raw Model (Standard)"
        best_conf = 0.0

    return best_img, best_variant, best_conf, best_boxes

def smart_analyze_fracture(img):
    best_img, best_variant, best_conf, _ = smart_analyze_fracture_detailed(img)
    return best_img, best_variant, best_conf
   
@app.post("/analyze")
async def analyze(
    analysis_type: str = Form(...),
    files: List[UploadFile] = File(...)
):
    job_id = str(uuid.uuid4())
    responses = []

    for file in files:
        img_bytes = await file.read()
        img = process_image_file(img_bytes, file.filename)
        
        if img is None:
            responses.append({
                "filename": file.filename,
                "error": "Could not process image"
            })
            continue

        if analysis_type == "normal":
            yolo_img, conf = run_yolo(img)
            responses.append({
                "filename": file.filename,
                "detections_image": img_to_base64(yolo_img),
                "confidence": round(conf * 100, 1)
            })

        elif analysis_type == "advanced":
            filtered = apply_filters(img)
            outputs = {}
            for name, im in filtered.items():
                res_img, _ = run_yolo(im)
                outputs[name] = img_to_base64(res_img)
            responses.append({
                "filename": file.filename,
                "outputs": outputs
            })
            
        elif analysis_type == "smart":
            best_img, method_name, conf_score = smart_analyze_fracture(img)
            responses.append({
                "filename": file.filename,
                "detections_image": img_to_base64(best_img),
                "confidence": round(conf_score * 100, 1), 
                "method_used": method_name,
                "smart_mode": True
            })

    results_db[job_id] = {
        "status": "completed",
        "analysis_type": analysis_type,
        "results": responses
    }

    return {
        "job_id": job_id,
        "message": "Analysis complete. Use GET /result/{job_id} to fetch results."
    }

@app.get("/result/{job_id}")
async def get_result(job_id: str):
    if job_id not in results_db:
        raise HTTPException(status_code=404, detail="Job ID not found")
    
    return results_db[job_id]

@app.post("/generate_report")
async def generate_report(req: ReportRequest):
    processed_images = {}
    for key, b64 in req.images.items():
        try:
            if "," in b64: b64 = b64.split(",")[1]
            b64 += "=" * ((4 - len(b64) % 4) % 4)
            img_data = base64.b64decode(b64)
            processed_images[key] = Image.open(io.BytesIO(img_data))
        except Exception as e:
            print(f"Image decode error {key}: {e}")
            processed_images[key] = None

    safe_name = "".join([c for c in req.patient_name if c.isalnum() or c in "._- "]).strip()
    pdf_filename = f"Report_{safe_name}.pdf"
    
    gen = ReportGenerator(pdf_filename)
    
    patient_data = {"name": req.patient_name, "doctor": req.doctor_name}
    analysis_data = {
        "diagnosis": req.diagnosis,
        "confidence": req.confidence,
        "metrics": req.metrics,
        "images": processed_images
    }
    
    pdf_path = gen.generate_report(patient_data, analysis_data, modality=req.modality)
    return FileResponse(pdf_path, media_type='application/pdf', filename=pdf_filename)
