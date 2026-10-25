# ============================================================
# DERMASCAN AI
# Explainable AI Skin Lesion Classification
# ============================================================

import os
import io
import warnings

warnings.filterwarnings("ignore")

import cv2
import numpy as np
import streamlit as st
import torch
import torch.nn as nn
import torch.nn.functional as F

from PIL import Image, ImageStat
from torchvision import models, transforms

from pytorch_grad_cam import GradCAMPlusPlus
from pytorch_grad_cam import EigenCAM
from pytorch_grad_cam.utils.image import show_cam_on_image

from lime import lime_image
from skimage.segmentation import mark_boundaries


# ============================================================
# PAGE CONFIGURATION
# ============================================================

st.set_page_config(
    page_title="DermaScan AI",
    page_icon="🔬",
    layout="wide",
    initial_sidebar_state="expanded"
)


# ============================================================
# CUSTOM CSS
# ============================================================

st.markdown(
    """
    <style>

    .main-title {
        font-size: 42px;
        font-weight: 800;
        margin-bottom: 0px;
    }

    .subtitle {
        font-size: 18px;
        color: #666;
        margin-bottom: 25px;
    }

    .prediction-card {
        padding: 22px;
        border-radius: 14px;
        background: #f5f7fa;
        border: 1px solid #e1e5ea;
        margin-bottom: 15px;
    }

    .prediction-title {
        font-size: 28px;
        font-weight: 700;
    }

    .metric-card {
        padding: 16px;
        border-radius: 12px;
        background: #f8f9fb;
        border: 1px solid #e4e7eb;
        text-align: center;
    }

    .small-text {
        color: #666;
        font-size: 14px;
    }

    .warning-box {
        padding: 15px;
        border-radius: 10px;
        background: #fff7e6;
        border: 1px solid #f0c36d;
        margin-top: 10px;
    }

    .success-box {
        padding: 15px;
        border-radius: 10px;
        background: #eef8f1;
        border: 1px solid #9ad1a6;
        margin-top: 10px;
    }

    .info-box {
        padding: 15px;
        border-radius: 10px;
        background: #eef5ff;
        border: 1px solid #a9c7ef;
        margin-top: 10px;
    }

    </style>
    """,
    unsafe_allow_html=True
)


# ============================================================
# CONSTANTS
# ============================================================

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

DEVICE = torch.device(
    "cuda" if torch.cuda.is_available() else "cpu"
)

# Change this path if your checkpoint is elsewhere.
DEFAULT_MODEL_PATH = (
    "/Users/vineetkumarshah/Hackathon/atlas/"
    "unified-medical-api/weights/best_SkinExpert.pth"
)


# ============================================================
# IMAGE TRANSFORM
# ============================================================

transform = transforms.Compose([
    transforms.Resize((224, 224)),
    transforms.ToTensor(),
    transforms.Normalize(
        mean=[0.485, 0.456, 0.406],
        std=[0.229, 0.224, 0.225]
    )
])


# ============================================================
# MODEL
# ============================================================

class SkinExpertResNet50(nn.Module):

    def __init__(self, num_classes=9):
        super().__init__()

        backbone = models.resnet50(weights=None)

        # Remove standard ResNet classifier
        backbone.fc = nn.Identity()

        self.backbone = backbone

        # Custom classification head matching the original model
        self.head = nn.Sequential(
            nn.Linear(2048, 512),
            nn.BatchNorm1d(512),
            nn.ReLU(inplace=True),
            nn.Dropout(0.5),
            nn.Linear(512, num_classes)
        )

    def forward(self, x):

        x = self.backbone.conv1(x)
        x = self.backbone.bn1(x)
        x = self.backbone.relu(x)
        x = self.backbone.maxpool(x)

        x = self.backbone.layer1(x)
        x = self.backbone.layer2(x)
        x = self.backbone.layer3(x)
        x = self.backbone.layer4(x)

        x = self.backbone.avgpool(x)
        x = torch.flatten(x, 1)

        x = self.head(x)

        return x


# ============================================================
# LOAD MODEL
# ============================================================

@st.cache_resource
def load_model(model_path):

    if not os.path.exists(model_path):
        raise FileNotFoundError(
            f"Model checkpoint not found:\n{model_path}"
        )

    model = SkinExpertResNet50(
        num_classes=NUM_CLASSES
    )

    checkpoint = torch.load(
        model_path,
        map_location=DEVICE
    )

    # --------------------------------------------------------
    # Handle different checkpoint formats
    # --------------------------------------------------------

    if isinstance(checkpoint, dict):

        if "state_dict" in checkpoint:
            state_dict = checkpoint["state_dict"]

        elif "model_state_dict" in checkpoint:
            state_dict = checkpoint["model_state_dict"]

        else:
            state_dict = checkpoint

    else:
        state_dict = checkpoint

    # Remove common prefixes
    cleaned_state_dict = {}

    for key, value in state_dict.items():

        new_key = key

        if new_key.startswith("module."):
            new_key = new_key[7:]

        if new_key.startswith("backbone."):
            new_key = new_key[9:]

            # Backbone parameters
            cleaned_state_dict[
                "backbone." + new_key
            ] = value

        elif new_key.startswith("head."):
            cleaned_state_dict[new_key] = value

        elif new_key.startswith("fc."):
            # Ignore old FC if present
            continue

        else:
            # Try to identify ResNet backbone parameters
            if (
                new_key.startswith("conv1.")
                or new_key.startswith("bn1.")
                or new_key.startswith("layer")
                or new_key.startswith("maxpool.")
                or new_key.startswith("avgpool.")
            ):
                cleaned_state_dict[
                    "backbone." + new_key
                ] = value
            else:
                cleaned_state_dict[new_key] = value

    # --------------------------------------------------------
    # Load weights
    # --------------------------------------------------------

    missing, unexpected = model.load_state_dict(
        cleaned_state_dict,
        strict=False
    )

    if missing:
        st.warning(
            f"Missing model parameters: {len(missing)}"
        )

    if unexpected:
        st.warning(
            f"Unexpected model parameters: {len(unexpected)}"
        )

    model.to(DEVICE)
    model.eval()

    return model


# ============================================================
# IMAGE QUALITY ANALYSIS
# ============================================================

def analyze_image_quality(image):

    img = np.array(image.convert("RGB"))

    gray = cv2.cvtColor(
        img,
        cv2.COLOR_RGB2GRAY
    )

    # Blur estimation
    laplacian_variance = cv2.Laplacian(
        gray,
        cv2.CV_64F
    ).var()

    # Brightness
    brightness = float(np.mean(gray))

    # Contrast
    contrast = float(np.std(gray))

    checks = {
        "sharp": laplacian_variance >= 50,
        "brightness": 35 <= brightness <= 225,
        "contrast": contrast >= 20
    }

    issues = []

    if laplacian_variance < 50:
        issues.append(
            "Image may be blurry."
        )

    if brightness < 35:
        issues.append(
            "Image may be underexposed."
        )

    if brightness > 225:
        issues.append(
            "Image may be overexposed."
        )

    if contrast < 20:
        issues.append(
            "Image has relatively low contrast."
        )

    return {
        "sharpness": laplacian_variance,
        "brightness": brightness,
        "contrast": contrast,
        "checks": checks,
        "issues": issues
    }


# ============================================================
# LESION GEOMETRY
# ============================================================

def analyze_lesion_geometry(image):

    img = np.array(image.convert("RGB"))

    # Resize for consistent analysis
    img = cv2.resize(
        img,
        (224, 224)
    )

    gray = cv2.cvtColor(
        img,
        cv2.COLOR_RGB2GRAY
    )

    # Mild smoothing
    blur = cv2.GaussianBlur(
        gray,
        (5, 5),
        0
    )

    # Adaptive threshold
    threshold = cv2.threshold(
        blur,
        0,
        255,
        cv2.THRESH_BINARY_INV + cv2.THRESH_OTSU
    )[1]

    contours, _ = cv2.findContours(
        threshold,
        cv2.RETR_EXTERNAL,
        cv2.CHAIN_APPROX_SIMPLE
    )

    if not contours:
        return None, img

    # Select largest contour
    contour = max(
        contours,
        key=cv2.contourArea
    )

    area = cv2.contourArea(contour)
    perimeter = cv2.arcLength(
        contour,
        True
    )

    if perimeter == 0:
        circularity = 0
    else:
        circularity = (
            4 * np.pi * area
        ) / (perimeter ** 2)

    x, y, w, h = cv2.boundingRect(
        contour
    )

    diameter_pixels = max(
        w,
        h
    )

    overlay = img.copy()

    cv2.drawContours(
        overlay,
        [contour],
        -1,
        (255, 255, 255),
        2
    )

    cv2.rectangle(
        overlay,
        (x, y),
        (x + w, y + h),
        (255, 255, 255),
        1
    )

    geometry = {
        "area_pixels": area,
        "perimeter_pixels": perimeter,
        "circularity": circularity,
        "diameter_pixels": diameter_pixels,
        "bounding_width": w,
        "bounding_height": h
    }

    return geometry, overlay


# ============================================================
# MODEL PREDICTION
# ============================================================

def predict(model, image):

    tensor = transform(image).unsqueeze(0)
    tensor = tensor.to(DEVICE)

    with torch.no_grad():

        logits = model(tensor)

        probabilities = F.softmax(
            logits,
            dim=1
        )[0]

    predicted_index = int(
        torch.argmax(probabilities)
    )

    return (
        probabilities.cpu().numpy(),
        predicted_index,
        tensor
    )


# ============================================================
# EXPLICIT XAI TARGET
# ============================================================

class ClassifierOutputTarget:

    def __init__(self, category):
        self.category = int(category)

    def __call__(self, model_output):

        if model_output.ndim == 1:
            model_output = model_output.unsqueeze(0)

        return model_output[
            0,
            self.category
        ]


# ============================================================
# PREPARE IMAGE FOR CAM
# ============================================================

def prepare_cam_image(image):

    rgb = image.convert("RGB").resize(
        (224, 224)
    )

    rgb_array = np.asarray(
        rgb
    ).astype(np.float32) / 255.0

    return rgb_array


# ============================================================
# GRAD-CAM++
# ============================================================

def generate_gradcam(
    model,
    input_tensor,
    rgb_image,
    target_class
):

    target_layers = [
        model.backbone.layer4[-1]
    ]

    targets = [
        ClassifierOutputTarget(
            target_class
        )
    ]

    cam = GradCAMPlusPlus(
        model=model,
        target_layers=target_layers
    )

    grayscale_cam = cam(
        input_tensor=input_tensor,
        targets=targets
    )

    grayscale_cam = grayscale_cam[0]

    visualization = show_cam_on_image(
        rgb_image,
        grayscale_cam,
        use_rgb=True
    )

    return visualization, grayscale_cam


# ============================================================
# EIGEN-CAM
# ============================================================

def generate_eigencam(
    model,
    input_tensor,
    rgb_image
):

    target_layers = [
        model.backbone.layer4[-1]
    ]

    cam = EigenCAM(
        model=model,
        target_layers=target_layers
    )

    grayscale_cam = cam(
        input_tensor=input_tensor,
        targets=None
    )

    grayscale_cam = grayscale_cam[0]

    visualization = show_cam_on_image(
        rgb_image,
        grayscale_cam,
        use_rgb=True
    )

    return visualization, grayscale_cam


# ============================================================
# LIME
# ============================================================

@st.cache_resource
def create_lime_explainer():

    return lime_image.LimeImageExplainer()


def lime_predict(
    images,
    model
):

    batch = []

    for img in images:

        pil_img = Image.fromarray(
            img.astype(np.uint8)
        ).convert("RGB")

        tensor = transform(
            pil_img
        )

        batch.append(tensor)

    batch = torch.stack(
        batch
    ).to(DEVICE)

    with torch.no_grad():

        logits = model(batch)

        probs = F.softmax(
            logits,
            dim=1
        )

    return probs.cpu().numpy()


def generate_lime(
    model,
    image,
    target_class,
    num_samples=150
):

    explainer = create_lime_explainer()

    rgb = np.array(
        image.convert("RGB").resize(
            (224, 224)
        )
    )

    explanation = explainer.explain_instance(
        rgb,
        classifier_fn=lambda x:
            lime_predict(x, model),
        top_labels=NUM_CLASSES,
        hide_color=0,
        num_samples=num_samples
    )

    label = target_class

    temp, mask = explanation.get_image_and_mask(
        label,
        positive_only=False,
        num_features=12,
        hide_rest=False
    )

    lime_image_result = mark_boundaries(
        temp / 255.0,
        mask
    )

    lime_image_result = (
        lime_image_result * 255
    ).astype(np.uint8)

    # Positive-only explanation
    positive_temp, positive_mask = (
        explanation.get_image_and_mask(
            label,
            positive_only=True,
            num_features=10,
            hide_rest=False
        )
    )

    positive_result = mark_boundaries(
        positive_temp / 255.0,
        positive_mask
    )

    positive_result = (
        positive_result * 255
    ).astype(np.uint8)

    return (
        lime_image_result,
        positive_result
    )


# ============================================================
# XAI SPATIAL AGREEMENT
# ============================================================

def calculate_xai_agreement(
    gradcam,
    eigencam
):

    cam1 = cv2.resize(
        gradcam,
        (224, 224)
    )

    cam2 = cv2.resize(
        eigencam,
        (224, 224)
    )

    cam1 = (
        cam1 - cam1.min()
    ) / (
        cam1.max() - cam1.min() + 1e-8
    )

    cam2 = (
        cam2 - cam2.min()
    ) / (
        cam2.max() - cam2.min() + 1e-8
    )

    # Focus on high activation regions
    threshold1 = np.percentile(
        cam1,
        75
    )

    threshold2 = np.percentile(
        cam2,
        75
    )

    mask1 = cam1 >= threshold1
    mask2 = cam2 >= threshold2

    intersection = np.logical_and(
        mask1,
        mask2
    ).sum()

    union = np.logical_or(
        mask1,
        mask2
    ).sum()

    if union == 0:
        return 0.0

    agreement = (
        intersection / union
    ) * 100

    return float(agreement)


# ============================================================
# UNCERTAINTY / AMBIGUITY
# ============================================================

def analyze_prediction_ambiguity(
    probabilities
):

    sorted_probs = np.sort(
        probabilities
    )[::-1]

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


# ============================================================
# CLINICAL-STYLE MODEL SUMMARY
# ============================================================

def get_model_interpretation(
    predicted_class,
    confidence,
    ambiguity,
    image_quality
):

    text = []

    text.append(
        f"The model's highest probability prediction is "
        f"**{predicted_class}** with a confidence of "
        f"**{confidence:.1f}%**."
    )

    if ambiguity["level"] == "High ambiguity":

        text.append(
            "The prediction has relatively close competing "
            "class probabilities. Additional clinical "
            "assessment is recommended."
        )

    elif ambiguity["level"] == "Moderate ambiguity":

        text.append(
            "There is some competition between the leading "
            "predictions. The result should be interpreted "
            "alongside clinical examination."
        )

    else:

        text.append(
            "The model shows a relatively clear preference "
            "for the leading class."
        )

    if image_quality["issues"]:

        text.append(
            "Image-quality limitations were detected and "
            "may affect model interpretation."
        )

    return " ".join(text)


# ============================================================
# REPORT GENERATION
# ============================================================

def generate_report(
    predicted_class,
    probabilities,
    ambiguity,
    image_quality,
    geometry,
    agreement
):

    lines = []

    lines.append(
        "DERMASCAN AI — MODEL ASSISTED ASSESSMENT"
    )

    lines.append("=" * 55)

    lines.append(
        f"Primary model prediction: {predicted_class}"
    )

    lines.append(
        f"Model confidence: "
        f"{probabilities.max() * 100:.2f}%"
    )

    lines.append("")

    lines.append(
        "CLASS PROBABILITIES"
    )

    for i in np.argsort(
        probabilities
    )[::-1]:

        lines.append(
            f"{CLASS_NAMES[i]}: "
            f"{probabilities[i] * 100:.2f}%"
        )

    lines.append("")

    lines.append(
        "PREDICTION AMBIGUITY"
    )

    lines.append(
        ambiguity["level"]
    )

    lines.append(
        f"Top-two probability margin: "
        f"{ambiguity['margin'] * 100:.2f}%"
    )

    lines.append("")

    lines.append(
        "IMAGE QUALITY"
    )

    if image_quality["issues"]:

        for issue in image_quality["issues"]:
            lines.append(
                f"- {issue}"
            )

    else:

        lines.append(
            "- No major basic image-quality issue detected."
        )

    lines.append("")

    lines.append(
        "XAI SPATIAL AGREEMENT"
    )

    lines.append(
        f"{agreement:.1f}%"
    )

    lines.append("")

    if geometry:

        lines.append(
            "IMAGE-DERIVED GEOMETRY"
        )

        lines.append(
            f"Area: "
            f"{geometry['area_pixels']:.1f} pixels"
        )

        lines.append(
            f"Perimeter: "
            f"{geometry['perimeter_pixels']:.1f} pixels"
        )

        lines.append(
            f"Circularity: "
            f"{geometry['circularity']:.3f}"
        )

        lines.append(
            f"Bounding-box width: "
            f"{geometry['bounding_width']} pixels"
        )

        lines.append(
            f"Bounding-box height: "
            f"{geometry['bounding_height']} pixels"
        )

    lines.append("")

    lines.append(
        "IMPORTANT"
    )

    lines.append(
        "This output is an AI-assisted classification and "
        "explainability result. It is not a biopsy result, "
        "definitive diagnosis, or substitute for clinical "
        "assessment."
    )

    return "\n".join(lines)


# ============================================================
# HEADER
# ============================================================

st.markdown(
    '<div class="main-title">DERMASCAN AI</div>',
    unsafe_allow_html=True
)

st.markdown(
    '<div class="subtitle">'
    'Explainable AI for Skin Lesion Classification'
    '</div>',
    unsafe_allow_html=True
)


# ============================================================
# SIDEBAR
# ============================================================

with st.sidebar:

    st.header("⚙️ Configuration")

    model_path = st.text_input(
        "Model checkpoint",
        value=DEFAULT_MODEL_PATH
    )

    st.markdown("---")

    st.markdown(
        "**Model**  \n"
        "ResNet-50"
    )

    st.markdown(
        "**Classes**  \n"
        "9 skin lesion categories"
    )

    st.markdown(
        "**XAI**  \n"
        "Grad-CAM++ + EigenCAM + LIME"
    )

    st.markdown("---")

    st.info(
        "DermaScan AI provides model-assisted analysis "
        "for clinician review. It should not be used as "
        "a standalone diagnostic system."
    )


# ============================================================
# LOAD MODEL
# ============================================================

try:

    model = load_model(
        model_path
    )

except Exception as e:

    st.error(
        "Unable to load the DermaScan model."
    )

    st.code(
        str(e)
    )

    st.stop()


# ============================================================
# IMAGE UPLOAD
# ============================================================

st.subheader(
    "📷 Upload Dermoscopic Image"
)

uploaded_file = st.file_uploader(
    "Upload a skin lesion image",
    type=[
        "jpg",
        "jpeg",
        "png",
        "webp"
    ]
)


if uploaded_file is None:

    st.info(
        "Upload a dermoscopic image to begin analysis."
    )

    st.stop()


# ============================================================
# OPEN IMAGE
# ============================================================

try:

    image = Image.open(
        uploaded_file
    ).convert("RGB")

except Exception:

    st.error(
        "The uploaded image could not be read."
    )

    st.stop()


# ============================================================
# BASIC IMAGE INFORMATION
# ============================================================

st.caption(
    f"Image size: {image.width} × {image.height} pixels"
)


# ============================================================
# IMAGE QUALITY
# ============================================================

quality = analyze_image_quality(
    image
)


# ============================================================
# PREDICTION
# ============================================================

with st.spinner(
    "Running DermaScan AI analysis..."
):

    probabilities, predicted_index, input_tensor = (
        predict(
            model,
            image
        )
    )

predicted_class = CLASS_NAMES[
    predicted_index
]

confidence = (
    probabilities[predicted_index] * 100
)


# ============================================================
# AMBIGUITY
# ============================================================

ambiguity = analyze_prediction_ambiguity(
    probabilities
)


# ============================================================
# MAIN RESULT
# ============================================================

st.markdown("---")

st.subheader(
    "🧠 AI Assessment"
)

col1, col2 = st.columns(
    [1, 1]
)

with col1:

    st.markdown(
        '<div class="prediction-card">',
        unsafe_allow_html=True
    )

    st.markdown(
        "### Primary Prediction"
    )

    st.markdown(
        f'<div class="prediction-title">'
        f'{predicted_class}'
        f'</div>',
        unsafe_allow_html=True
    )

    st.progress(
        float(confidence / 100)
    )

    st.write(
        f"Model confidence: **{confidence:.2f}%**"
    )

    st.markdown(
        '</div>',
        unsafe_allow_html=True
    )


with col2:

    st.markdown(
        '<div class="prediction-card">',
        unsafe_allow_html=True
    )

    st.markdown(
        "### Prediction Ambiguity"
    )

    st.write(
        f"**{ambiguity['level']}**"
    )

    st.write(
        f"Top-two probability margin: "
        f"**{ambiguity['margin'] * 100:.2f}%**"
    )

    if ambiguity["level"] == "High ambiguity":

        st.warning(
            "The model has competing predictions. "
            "Clinical correlation is particularly important."
        )

    else:

        st.info(
            "Probability distribution should be reviewed "
            "alongside the XAI visualizations."
        )

    st.markdown(
        '</div>',
        unsafe_allow_html=True
    )


# ============================================================
# DIFFERENTIAL DIAGNOSIS
# ============================================================

st.subheader(
    "📊 Model Probability Distribution"
)

sorted_indices = np.argsort(
    probabilities
)[::-1]

for index in sorted_indices:

    percentage = (
        probabilities[index] * 100
    )

    st.write(
        f"**{CLASS_NAMES[index]}** — "
        f"{percentage:.2f}%"
    )

    st.progress(
        float(percentage / 100)
    )


# ============================================================
# IMAGE QUALITY
# ============================================================

st.markdown("---")

st.subheader(
    "🔎 Image Quality"
)

quality_cols = st.columns(3)

with quality_cols[0]:

    if quality["checks"]["sharp"]:

        st.success("✓ Sharpness acceptable")

    else:

        st.warning("⚠ Possible blur")


with quality_cols[1]:

    if quality["checks"]["brightness"]:

        st.success("✓ Exposure acceptable")

    else:

        st.warning("⚠ Exposure issue")


with quality_cols[2]:

    if quality["checks"]["contrast"]:

        st.success("✓ Contrast acceptable")

    else:

        st.warning("⚠ Low contrast")


if quality["issues"]:

    for issue in quality["issues"]:

        st.warning(issue)


# ============================================================
# LESION GEOMETRY
# ============================================================

geometry, geometry_overlay = (
    analyze_lesion_geometry(
        image
    )
)

st.markdown("---")

st.subheader(
    "📐 Lesion Shape Visualization"
)

geometry_col1, geometry_col2 = st.columns(2)

with geometry_col1:

    st.image(
        image,
        caption="Original Image",
        use_container_width=True
    )

with geometry_col2:

    st.image(
        geometry_overlay,
        caption="Image-Derived Contour",
        use_container_width=True
    )


if geometry:

    metric_cols = st.columns(4)

    with metric_cols[0]:

        st.metric(
            "Area",
            f"{geometry['area_pixels']:.0f} px²"
        )

    with metric_cols[1]:

        st.metric(
            "Perimeter",
            f"{geometry['perimeter_pixels']:.0f} px"
        )

    with metric_cols[2]:

        st.metric(
            "Circularity",
            f"{geometry['circularity']:.3f}"
        )

    with metric_cols[3]:

        st.metric(
            "Max Diameter",
            f"{geometry['diameter_pixels']} px"
        )

    st.caption(
        "These are image-derived pixel measurements only. "
        "They are not calibrated physical measurements."
    )


# ============================================================
# XAI
# ============================================================

st.markdown("---")

st.subheader(
    "🔬 Explainable AI"
)

st.write(
    "The following visualizations show regions that "
    "contributed to the model's prediction. They should "
    "be interpreted as model explanations, not as "
    "segmentation or definitive clinical evidence."
)


rgb_image = prepare_cam_image(
    image
)


# ------------------------------------------------------------
# Grad-CAM++
# ------------------------------------------------------------

with st.spinner(
    "Generating Grad-CAM++ explanation..."
):

    gradcam_visualization, gradcam_map = (
        generate_gradcam(
            model,
            input_tensor,
            rgb_image,
            predicted_index
        )
    )


# ------------------------------------------------------------
# EigenCAM
# ------------------------------------------------------------

with st.spinner(
    "Generating complementary CAM explanation..."
):

    eigencam_visualization, eigencam_map = (
        generate_eigencam(
            model,
            input_tensor,
            rgb_image
        )
    )


# ------------------------------------------------------------
# LIME
# ------------------------------------------------------------

with st.spinner(
    "Generating LIME explanation..."
):

    lime_visualization, lime_positive = (
        generate_lime(
            model,
            image,
            predicted_index,
            num_samples=150
        )
    )


# ============================================================
# XAI DISPLAY
# ============================================================

xai1, xai2 = st.columns(2)

with xai1:

    st.image(
        gradcam_visualization,
        caption="Grad-CAM++ — Class-Specific Attention",
        use_container_width=True
    )

    st.caption(
        "Highlights image regions that strongly influence "
        "the selected prediction."
    )


with xai2:

    st.image(
        eigencam_visualization,
        caption="EigenCAM — Complementary Activation Map",
        use_container_width=True
    )

    st.caption(
        "Provides a complementary visualization of "
        "important activation regions."
    )


lime1, lime2 = st.columns(2)

with lime1:

    st.image(
        lime_visualization,
        caption="LIME — Superpixel Explanation",
        use_container_width=True
    )

    st.caption(
        "Shows superpixel regions associated with the "
        "model's prediction."
    )


with lime2:

    st.image(
        lime_positive,
        caption="LIME — Positive Contribution Regions",
        use_container_width=True
    )

    st.caption(
        "Highlights regions contributing positively to "
        "the selected class."
    )


# ============================================================
# XAI AGREEMENT
# ============================================================

agreement = calculate_xai_agreement(
    gradcam_map,
    eigencam_map
)

st.markdown("---")

st.subheader(
    "🎯 XAI Spatial Agreement"
)

st.progress(
    agreement / 100
)

st.metric(
    "Grad-CAM++ / EigenCAM High-Activation Overlap",
    f"{agreement:.1f}%"
)

st.caption(
    "This measures overlap between high-activation regions "
    "from two visualization methods. It is NOT a diagnostic "
    "confidence score."
)


# ============================================================
# WHY THE MODEL CHOSE THIS CLASS
# ============================================================

st.markdown("---")

st.subheader(
    "💡 Model Interpretation"
)

interpretation = get_model_interpretation(
    predicted_class,
    confidence,
    ambiguity,
    quality
)

st.markdown(
    interpretation
)

st.info(
    "The explanation maps indicate where the model "
    "focused its computation. They do not prove that "
    "a specific clinical feature is present."
)


# ============================================================
# CLINICIAN REVIEW
# ============================================================

st.markdown("---")

st.subheader(
    "👨‍⚕️ Clinician Review"
)

st.write(
    "Use the AI output as a second-opinion aid and "
    "correlate it with clinical examination, dermoscopic "
    "features, patient history, and other relevant evidence."
)

review = st.radio(
    "Clinical interpretation of this AI result:",
    [
        "Agree with AI assessment",
        "Partially agree",
        "Needs further investigation",
        "Disagree with AI assessment"
    ]
)

clinical_notes = st.text_area(
    "Clinician notes",
    placeholder=(
        "Enter observations, differential diagnosis, "
        "or follow-up recommendations..."
    )
)


# ============================================================
# REPORT
# ============================================================

report = generate_report(
    predicted_class,
    probabilities,
    ambiguity,
    quality,
    geometry,
    agreement
)

report += "\n\n"
report += "CLINICIAN REVIEW\n"
report += "-" * 55 + "\n"
report += f"Review: {review}\n"

if clinical_notes.strip():

    report += (
        f"Notes: {clinical_notes.strip()}\n"
    )


st.markdown("---")

st.subheader(
    "📄 AI Assessment Report"
)

st.download_button(
    label="⬇️ Download Assessment Report",
    data=report,
    file_name="dermascan_ai_report.txt",
    mime="text/plain"
)

with st.expander(
    "View Report"
):

    st.text(
        report
    )


# ============================================================
# DISCLAIMER
# ============================================================

st.markdown("---")

st.warning(
    """
    **Clinical Disclaimer**

    DermaScan AI is an AI-assisted skin lesion classification
    and explainability system. The model prediction and
    visualization outputs are not a definitive medical
    diagnosis, biopsy result, or substitute for evaluation by
    a qualified healthcare professional.

    Model confidence represents the model's predicted class
    probability and should not be interpreted as the
    probability that the patient has the disease.
    """
)


# ============================================================
# FOOTER
# ============================================================

st.markdown(
    """
    <div style="text-align:center; color:#777; padding:25px;">
        DermaScan AI • Explainable Skin Lesion Analysis
    </div>
    """,
    unsafe_allow_html=True
)