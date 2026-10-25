from __future__ import annotations
import base64
import io
import warnings
from typing import Any
import cv2
import numpy as np
import torch
import torch.nn.functional as F
from PIL import Image
from pytorch_grad_cam import EigenCAM, GradCAMPlusPlus
from pytorch_grad_cam.utils.image import show_cam_on_image
from skimage.segmentation import mark_boundaries
from lime import lime_image

warnings.filterwarnings("ignore")
CLASS_NAMES = [
    "Actinic Keratosis",
    "Atopic Dermatitis",
    "Benign Keratosis",
    "Dermatofibroma",
    "Melanocytic Nevus",
    "Melanoma",
    "SCC (Squamous Cell)",
    "Tinea Ringworm",
    "Vascular Lesion"
]
NUM_CLASSES = len(CLASS_NAMES)

def analyze_image_quality(image: Image.Image) -> dict[str, Any]:
    img = np.array(image.convert("RGB"))
    gray = cv2.cvtColor(img, cv2.COLOR_RGB2GRAY)
    laplacian_variance = cv2.Laplacian(gray, cv2.CV_64F).var()
    brightness = float(np.mean(gray))
    contrast = float(np.std(gray))
    checks = {
        "sharp": bool(laplacian_variance >= 50),
        "brightness": bool(35 <= brightness <= 225),
        "contrast": bool(contrast >= 20)
    }
    issues = []
    if laplacian_variance < 50:
        issues.append("Image may be blurry.")
    if brightness < 35:
        issues.append("Image may be underexposed.")
    if brightness > 225:
        issues.append("Image may be overexposed.")
    if contrast < 20:
        issues.append("Image has relatively low contrast.")
    return {
        "sharpness": round(laplacian_variance, 2),
        "brightness": round(brightness, 2),
        "contrast": round(contrast, 2),
        "checks": checks,
        "issues": issues
    }

# ============================================================
# LESION GEOMETRY
# ============================================================
def analyze_lesion_geometry(image: Image.Image) -> tuple[dict[str, Any] | None, Image.Image]:
    img = np.array(image.convert("RGB"))
    img = cv2.resize(img, (224, 224))
    gray = cv2.cvtColor(img, cv2.COLOR_RGB2GRAY)
    blur = cv2.GaussianBlur(gray, (5, 5), 0)
    threshold = cv2.threshold(blur, 0, 255, cv2.THRESH_BINARY_INV + cv2.THRESH_OTSU)[1]
    contours, _ = cv2.findContours(threshold, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    if not contours:
        return None, Image.fromarray(img)
    contour = max(contours, key=cv2.contourArea)
    area = cv2.contourArea(contour)
    perimeter = cv2.arcLength(contour, True)
    circularity = (4 * np.pi * area) / (perimeter ** 2) if perimeter > 0 else 0
    x, y, w, h = cv2.boundingRect(contour)
    diameter_pixels = max(w, h)
    overlay = img.copy()
    cv2.drawContours(overlay, [contour], -1, (255, 255, 255), 2)
    cv2.rectangle(overlay, (x, y), (x + w, y + h), (255, 255, 255), 1)
    geometry = {
        "area_pixels": float(area),
        "perimeter_pixels": float(perimeter),
        "circularity": float(circularity),
        "diameter_pixels": int(diameter_pixels),
        "bounding_width": int(w),
        "bounding_height": int(h)
    }
    return geometry, Image.fromarray(overlay)

# ============================================================
# PREDICTION
# ============================================================
def predict(model: torch.nn.Module, input_tensor: torch.Tensor):
    with torch.no_grad():
        logits = model(input_tensor)
        probabilities = F.softmax(logits, dim=1)[0]
    predicted_index = int(torch.argmax(probabilities))
    return probabilities.cpu().numpy(), predicted_index

# ============================================================
# CAM TARGET
# ============================================================
class ClassifierOutputTarget:
    def __init__(self, category):
        self.category = int(category)
    def __call__(self, model_output):
        if model_output.ndim == 1:
            model_output = model_output.unsqueeze(0)
        return model_output[0, self.category]

def prepare_cam_image(image: Image.Image) -> np.ndarray:
    rgb = image.convert("RGB").resize((224, 224))
    return np.asarray(rgb).astype(np.float32) / 255.0

def generate_gradcam(model, input_tensor, rgb_image, target_class):
    target_layers = [model.backbone.layer4[-1]]
    targets = [ClassifierOutputTarget(target_class)]
    cam = GradCAMPlusPlus(model=model, target_layers=target_layers)
    grayscale_cam = cam(input_tensor=input_tensor, targets=targets)[0]
    visualization = show_cam_on_image(rgb_image, grayscale_cam, use_rgb=True)
    return Image.fromarray(visualization), grayscale_cam

def generate_eigencam(model, input_tensor, rgb_image):
    target_layers = [model.backbone.layer4[-1]]
    cam = EigenCAM(model=model, target_layers=target_layers)
    grayscale_cam = cam(input_tensor=input_tensor, targets=None)[0]
    visualization = show_cam_on_image(rgb_image, grayscale_cam, use_rgb=True)
    return Image.fromarray(visualization), grayscale_cam

# ============================================================
# LIME
# ============================================================
def lime_predict(images, model, transform, device):
    batch = []
    for img in images:
        pil_img = Image.fromarray(img.astype(np.uint8)).convert("RGB")
        tensor = transform(pil_img)
        batch.append(tensor)
    batch = torch.stack(batch).to(device)
    with torch.no_grad():
        logits = model(batch)
        probs = F.softmax(logits, dim=1)
    return probs.cpu().numpy()

def generate_lime(model, image, target_class, transform, device, num_samples=150):
    explainer = lime_image.LimeImageExplainer()
    rgb = np.array(image.convert("RGB").resize((224, 224)))
    explanation = explainer.explain_instance(
        rgb,
        classifier_fn=lambda x: lime_predict(x, model, transform, device),
        top_labels=NUM_CLASSES,
        hide_color=0,
        num_samples=num_samples
    )
    temp, mask = explanation.get_image_and_mask(
        target_class, positive_only=False, num_features=12, hide_rest=False
    )
    lime_full = mark_boundaries(temp / 255.0, mask)
    lime_full = (lime_full * 255).astype(np.uint8)
    positive_temp, positive_mask = explanation.get_image_and_mask(
        target_class, positive_only=True, num_features=10, hide_rest=False
    )
    lime_pos = mark_boundaries(positive_temp / 255.0, positive_mask)
    lime_pos = (lime_pos * 255).astype(np.uint8)
    return Image.fromarray(lime_full), Image.fromarray(lime_pos)

# ============================================================
# AGREEMENT & AMBIGUITY
# ============================================================
def calculate_xai_agreement(gradcam, eigencam) -> float:
    cam1 = cv2.resize(gradcam, (224, 224))
    cam2 = cv2.resize(eigencam, (224, 224))
    
    cam1 = (cam1 - cam1.min()) / (cam1.max() - cam1.min() + 1e-8)
    cam2 = (cam2 - cam2.min()) / (cam2.max() - cam2.min() + 1e-8)
    threshold1 = np.percentile(cam1, 75)
    threshold2 = np.percentile(cam2, 75)
    mask1 = cam1 >= threshold1
    mask2 = cam2 >= threshold2
    intersection = np.logical_and(mask1, mask2).sum()
    union = np.logical_or(mask1, mask2).sum()
    if union == 0:
        return 0.0
    return float((intersection / union) * 100)

def analyze_prediction_ambiguity(probabilities) -> dict[str, Any]:
    sorted_probs = np.sort(probabilities)[::-1]
    top1 = sorted_probs[0]
    top2 = sorted_probs[1]
    margin = top1 - top2
    if top1 >= 0.80 and margin >= 0.30:
        level = "Low ambiguity"
    elif top1 >= 0.60 and margin >= 0.15:
        level = "Moderate ambiguity"
    else:
        level = "High ambiguity"
    return {
        "top1": float(top1),
        "top2": float(top2),
        "margin": float(margin),
        "level": level
    }

def get_model_interpretation(predicted_class, confidence, ambiguity, image_quality) -> str:
    text = []
    text.append(f"The model's highest probability prediction is **{predicted_class}** with a confidence of **{confidence:.1f}%**.")
    
    if ambiguity["level"] == "High ambiguity":
        text.append("The prediction has relatively close competing class probabilities. Additional clinical assessment is recommended.")
    elif ambiguity["level"] == "Moderate ambiguity":
        text.append("There is some competition between the leading predictions. The result should be interpreted alongside clinical examination.")
    else:
        text.append("The model shows a relatively clear preference for the leading class.")
        
    if image_quality["issues"]:
        text.append("Image-quality limitations were detected and may affect model interpretation.")
        
    return " ".join(text)

def image_to_base64(image: Image.Image) -> str:
    buf = io.BytesIO()
    image.save(buf, format="PNG")
    return base64.b64encode(buf.getvalue()).decode("utf-8")

# ============================================================
# MAIN ORCHESTRATOR
# ============================================================
def run_skin_analysis(
    model: torch.nn.Module, image: Image.Image, transform: Any, device: torch.device, run_lime: bool = False
) -> dict[str, Any]:
    # 1. Quality & Geometry
    quality = analyze_image_quality(image)
    geometry, geometry_overlay = analyze_lesion_geometry(image)
    # 2. Predict
    input_tensor = transform(image).unsqueeze(0).to(device)
    probabilities, predicted_index = predict(model, input_tensor)
    
    predicted_class = CLASS_NAMES[predicted_index]
    confidence = float(probabilities[predicted_index])
    
    prob_list = [
        {"label": CLASS_NAMES[i], "score": round(float(probabilities[i]), 6)}
        for i in range(len(CLASS_NAMES))
    ]
    prob_list.sort(key=lambda item: item["score"], reverse=True)
    ambiguity = analyze_prediction_ambiguity(probabilities)
    interpretation = get_model_interpretation(predicted_class, confidence * 100, ambiguity, quality)
    
    # 3. CAMs
    rgb_image = prepare_cam_image(image)
    gradcam_img, gradcam_map = generate_gradcam(model, input_tensor, rgb_image, predicted_index)
    eigencam_img, eigencam_map = generate_eigencam(model, input_tensor, rgb_image)
    
    agreement = calculate_xai_agreement(gradcam_map, eigencam_map)
    
    # 4. LIME
    lime_full_b64 = None
    lime_pos_b64 = None
    if run_lime:
        lime_full, lime_pos = generate_lime(
            model, image, predicted_index, transform, device, num_samples=150
        )
        lime_full_b64 = image_to_base64(lime_full)
        lime_pos_b64 = image_to_base64(lime_pos)
        
    # 5. Build Result
    return {
        "model_used": "skin_expert",
        "predicted_label": predicted_class,
        "predicted_index": predicted_index,
        "confidence": round(confidence, 6),
        "probabilities": prob_list,
        "image_quality": quality,
        "ambiguity": ambiguity,
        "xai": {
            "gradcam_plus_plus": {"overlay_base64": image_to_base64(gradcam_img)},
            "eigen_cam": {"overlay_base64": image_to_base64(eigencam_img)},
            **({"lime_full": {"overlay_base64": lime_full_b64}} if lime_full_b64 else {}),
            **({"lime_positive": {"overlay_base64": lime_pos_b64}} if lime_pos_b64 else {}),
        },
        "xai_agreement_pct": round(agreement, 2),
        "lesion_geometry": geometry,
        "geometry_overlay_base64": image_to_base64(geometry_overlay) if geometry_overlay else None,
        "interpretation": interpretation,
    }
