import base64
import cv2
import numpy as np
import torch
import torch.nn.functional as F
from PIL import Image
from pytorch_grad_cam import EigenCAM, GradCAMPlusPlus, LayerCAM
from pytorch_grad_cam.utils.image import show_cam_on_image
import io
import warnings

warnings.filterwarnings("ignore")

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

def img_to_base64(img):
    if isinstance(img, Image.Image):
        buf = io.BytesIO()
        img.save(buf, format="PNG")
        return base64.b64encode(buf.getvalue()).decode("utf-8")
    
    if len(img.shape) == 3 and img.shape[2] == 3:
        img = cv2.cvtColor(img, cv2.COLOR_RGB2BGR)
    _, buffer = cv2.imencode(".png", img)
    return base64.b64encode(buffer).decode("utf-8")

def get_salient_area_pct(grayscale_cam) -> float:
    if grayscale_cam is None:
        return 0.0
    cam = (grayscale_cam - grayscale_cam.min()) / (grayscale_cam.max() - grayscale_cam.min() + 1e-8)
    threshold = np.percentile(cam, 75)
    mask = cam >= threshold
    return float(mask.mean() * 100)

def calculate_xai_agreement(cam1, cam2) -> float:
    if cam1 is None or cam2 is None:
        return 0.0
    c1 = (cam1 - cam1.min()) / (cam1.max() - cam1.min() + 1e-8)
    c2 = (cam2 - cam2.min()) / (cam2.max() - cam2.min() + 1e-8)
    t1 = np.percentile(c1, 75)
    t2 = np.percentile(c2, 75)
    m1 = c1 >= t1
    m2 = c2 >= t2
    intersection = np.logical_and(m1, m2).sum()
    union = np.logical_or(m1, m2).sum()
    if union == 0:
        return 0.0
    return float((intersection / union) * 100)

def predict(model: torch.nn.Module, input_tensor: torch.Tensor):
    with torch.no_grad():
        logits = model(input_tensor)
        probabilities = F.softmax(logits, dim=1)[0]
    predicted_index = int(torch.argmax(probabilities))
    return probabilities.cpu().numpy(), predicted_index

def run_lung_analysis(model, image, transform, device, run_occlusion: bool = False):
    """
    Generate Advanced AI insights for PulmoScan.
    Returns base64 images for gradcam_plus_plus, layer_cam, and eigen_cam.
    """
    img_cv = np.array(image.convert("RGB"))
    
    input_tensor = transform(image).unsqueeze(0).to(device)
    probabilities, predicted_index = predict(model, input_tensor)
    
    target_layers = [model.features.norm5]
    targets = [ClassifierOutputTarget(predicted_index)]
    rgb_image = prepare_cam_image(image)
    
    # 1. Grad-CAM++
    gradcam_map = None
    try:
        cam = GradCAMPlusPlus(model=model, target_layers=target_layers)
        gradcam_map = cam(input_tensor=input_tensor, targets=targets)[0]
        gradcam_plus_plus = show_cam_on_image(rgb_image, gradcam_map, use_rgb=True)
    except Exception as e:
        print("GradCAM++ failed:", e)
        gradcam_plus_plus = img_cv
        
    # 2. LayerCAM
    layercam_map = None
    try:
        cam = LayerCAM(model=model, target_layers=target_layers)
        layercam_map = cam(input_tensor=input_tensor, targets=targets)[0]
        layer_cam = show_cam_on_image(rgb_image, layercam_map, use_rgb=True)
    except Exception as e:
        print("LayerCAM failed:", e)
        layer_cam = img_cv

    # 3. EigenCAM
    eigencam_map = None
    try:
        cam = EigenCAM(model=model, target_layers=target_layers)
        eigencam_map = cam(input_tensor=input_tensor, targets=None)[0]
        eigen_cam = show_cam_on_image(rgb_image, eigencam_map, use_rgb=True)
    except Exception as e:
        print("EigenCAM failed:", e)
        eigen_cam = img_cv
        
    confidence = float(probabilities[predicted_index])
    classes = [
        "Bacterial Pneumonia",
        "COVID-19",
        "Normal",
        "Tuberculosis (TB)",
        "Viral Pneumonia",
    ]
    predicted_label = classes[predicted_index]
    probs_list = [
        {"label": classes[i], "score": round(float(probabilities[i]), 6)}
        for i in range(len(classes))
    ]
    probs_list.sort(key=lambda x: x["score"], reverse=True)

    saliency_stats = {
        "gradcam_salient_area_pct": round(get_salient_area_pct(gradcam_map), 2),
        "layercam_salient_area_pct": round(get_salient_area_pct(layercam_map), 2),
        "eigencam_salient_area_pct": round(get_salient_area_pct(eigencam_map), 2),
    }
    explanation_agreement_pct = round(calculate_xai_agreement(gradcam_map, eigencam_map), 2)

    return {
        "model_used": "lung_expert",
        "predicted_label": predicted_label,
        "predicted_index": predicted_index,
        "confidence": confidence,
        "probabilities": probs_list,
        "saliency_stats": saliency_stats,
        "explanation_agreement_pct": explanation_agreement_pct,
        "original_xray": img_to_base64(img_cv),
        "xai": {
            "gradcam_plus_plus": {"overlay_base64": img_to_base64(gradcam_plus_plus)},
            "layer_cam": {"overlay_base64": img_to_base64(layer_cam)},
            "eigen_cam": {"overlay_base64": img_to_base64(eigen_cam)},
        }
    }
