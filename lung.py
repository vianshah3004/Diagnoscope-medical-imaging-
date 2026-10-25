import os
import io
import base64
import warnings

import cv2
import numpy as np
import streamlit as st

import torch
import torch.nn as nn
import torch.nn.functional as F
import torchvision.transforms as transforms

from PIL import Image

from torchvision.models import densenet121

from pytorch_grad_cam import (
    GradCAMPlusPlus,
    LayerCAM,
    EigenCAM
)

from pytorch_grad_cam.utils.image import (
    show_cam_on_image
)


# ============================================================
# 1. APPLICATION CONFIGURATION
# ============================================================

st.set_page_config(
    page_title="PulmoScan AI",
    page_icon="🫁",
    layout="wide",
    initial_sidebar_state="expanded"
)

warnings.filterwarnings("ignore")


# ============================================================
# 2. CONSTANTS
# ============================================================

CLASS_LABELS = [
    "Bacterial Pneumonia",
    "COVID-19",
    "Normal",
    "Tuberculosis (TB)",
    "Viral Pneumonia"
]

MODEL_INPUT_SIZE = 224

# ------------------------------------------------------------
# IMPORTANT:
# Change this path if your .pth file is stored elsewhere.
# ------------------------------------------------------------

MODEL_PATH = "/Users/vineetkumarshah/Hackathon/atlas/unified-medical-api/weights/best_LungExpert.pth"


# ============================================================
# 3. CUSTOM CSS
# ============================================================

st.markdown(
    """
    <style>

    .main-title {
        font-size: 38px;
        font-weight: 700;
        margin-bottom: 0px;
    }

    .subtitle {
        font-size: 17px;
        color: #666;
        margin-bottom: 25px;
    }

    .prediction-card {
        padding: 22px;
        border-radius: 14px;
        border: 1px solid #ddd;
        margin-bottom: 15px;
    }

    .xai-card {
        padding: 15px;
        border-radius: 12px;
        border: 1px solid #ddd;
        margin-bottom: 10px;
    }

    .warning-box {
        padding: 15px;
        border-radius: 10px;
        border: 1px solid #e0a800;
        background-color: #fff8e1;
    }

    .disclaimer {
        padding: 15px;
        border-radius: 10px;
        border: 1px solid #ccc;
        background-color: #f5f5f5;
        font-size: 13px;
    }

    </style>
    """,
    unsafe_allow_html=True
)


# ============================================================
# 4. PAGE HEADER
# ============================================================

st.markdown(
    '<div class="main-title">🫁 PulmoScan AI</div>',
    unsafe_allow_html=True
)

st.markdown(
    '<div class="subtitle">'
    'Explainable AI for Chest X-Ray Classification'
    '</div>',
    unsafe_allow_html=True
)

st.markdown(
    """
    PulmoScan analyzes chest X-rays across five model classes and
    provides visual explanations of regions that influenced the model's
    prediction.
    """
)

st.divider()


# ============================================================
# 5. SIDEBAR
# ============================================================

st.sidebar.title("🫁 PulmoScan")

st.sidebar.markdown("### Patient Information")

patient_id = st.sidebar.text_input(
    "Patient Reference ID",
    value="PT-001"
)

patient_age = st.sidebar.number_input(
    "Age",
    min_value=0,
    max_value=120,
    value=40
)

patient_sex = st.sidebar.selectbox(
    "Sex",
    ["Male", "Female", "Other / Not specified"]
)

clinical_notes = st.sidebar.text_area(
    "Clinical Notes",
    placeholder="Optional clinical information..."
)

st.sidebar.divider()

st.sidebar.markdown("### XAI Settings")

occlusion_patch = st.sidebar.slider(
    "Occlusion Patch Size",
    min_value=16,
    max_value=64,
    value=32,
    step=8
)

occlusion_stride = st.sidebar.slider(
    "Occlusion Stride",
    min_value=8,
    max_value=32,
    value=16,
    step=8
)

confidence_threshold = st.sidebar.slider(
    "Low Confidence Threshold",
    min_value=0.40,
    max_value=0.90,
    value=0.60,
    step=0.05
)


# ============================================================
# 6. MODEL ARCHITECTURE
# ============================================================

class PulmoScanDenseNet(nn.Module):

    def __init__(self, num_classes=5):

        super().__init__()

        backbone = densenet121(
            weights=None
        )

        # Remove original classifier
        backbone.classifier = nn.Identity()

        self.features = backbone.features

        self.head = nn.Sequential(
            nn.Linear(1024, 512),
            nn.BatchNorm1d(512),
            nn.ReLU(inplace=True),
            nn.Dropout(0.5),
            nn.Linear(512, num_classes)
        )

    def forward(self, x):

        features = self.features(x)

        features = F.relu(
            features,
            inplace=True
        )

        features = F.adaptive_avg_pool2d(
            features,
            (1, 1)
        )

        features = torch.flatten(
            features,
            1
        )

        output = self.head(features)

        return output


# ============================================================
# 7. LOAD MODEL
# ============================================================

@st.cache_resource
def load_model():

    if not os.path.exists(MODEL_PATH):

        raise FileNotFoundError(
            f"Model file not found: {MODEL_PATH}"
        )

    checkpoint = torch.load(
        MODEL_PATH,
        map_location="cpu"
    )

    # --------------------------------------------------------
    # Your checkpoint uses:
    #
    # backbone.features....
    # head....
    #
    # Remove "backbone." from DenseNet feature keys.
    # --------------------------------------------------------

    cleaned_state_dict = {}

    for key, value in checkpoint.items():

        if key.startswith("backbone."):

            new_key = key.replace(
                "backbone.",
                "",
                1
            )

        else:

            new_key = key

        cleaned_state_dict[new_key] = value

    model = PulmoScanDenseNet(
        num_classes=5
    )

    # --------------------------------------------------------
    # The checkpoint has:
    #
    # features.*
    # head.*
    #
    # which matches our architecture.
    # --------------------------------------------------------

    model.load_state_dict(
        cleaned_state_dict,
        strict=True
    )

    model.eval()

    return model


# ============================================================
# 8. LOAD MODEL SAFELY
# ============================================================

try:

    model = load_model()

    st.sidebar.success(
        "✅ Model loaded successfully"
    )

except Exception as error:

    st.error(
        f"❌ Model initialization failed:\n\n{error}"
    )

    st.stop()


# ============================================================
# 9. IMAGE TRANSFORMATION
# ============================================================

transform = transforms.Compose([

    transforms.Resize(
        (MODEL_INPUT_SIZE, MODEL_INPUT_SIZE)
    ),

    transforms.ToTensor(),

    transforms.Normalize(
        mean=[
            0.485,
            0.456,
            0.406
        ],

        std=[
            0.229,
            0.224,
            0.225
        ]
    )
])


# ============================================================
# 10. IMAGE QUALITY CHECK
# ============================================================

def analyze_image_quality(image):

    gray = np.array(
        image.convert("L")
    )

    mean_intensity = float(
        np.mean(gray)
    )

    std_intensity = float(
        np.std(gray)
    )

    # Blur estimate
    laplacian = cv2.Laplacian(
        gray,
        cv2.CV_64F
    )

    sharpness = float(
        laplacian.var()
    )

    warnings_list = []

    # Extremely dark
    if mean_intensity < 25:

        warnings_list.append(
            "Image appears very dark."
        )

    # Extremely bright
    if mean_intensity > 230:

        warnings_list.append(
            "Image appears very bright."
        )

    # Very low contrast
    if std_intensity < 20:

        warnings_list.append(
            "Image has low contrast."
        )

    # Very blurry
    if sharpness < 50:

        warnings_list.append(
            "Image may be blurry."
        )

    if len(warnings_list) == 0:

        status = "Suitable"

    else:

        status = "Review Recommended"

    return {
        "status": status,
        "mean_intensity": mean_intensity,
        "contrast": std_intensity,
        "sharpness": sharpness,
        "warnings": warnings_list
    }


# ============================================================
# 11. PREDICTION
# ============================================================

def predict(model, input_tensor):

    model.eval()

    with torch.no_grad():

        logits = model(
            input_tensor
        )

        probabilities = F.softmax(
            logits,
            dim=1
        )

    confidence, class_index = torch.max(
        probabilities,
        dim=1
    )

    class_index = class_index.item()

    confidence = confidence.item()

    return (
        logits,
        probabilities[0].cpu().numpy(),
        class_index,
        confidence
    )


# ============================================================
# 12. CLASS-SPECIFIC CAM TARGET
# ============================================================

# ============================================================
# CLASS-SPECIFIC CAM TARGET
# ============================================================

class ClassifierOutputTarget:
    """
    Target used by pytorch-grad-cam.

    Ensures the selected class score is returned as a scalar
    from a [batch, num_classes] model output.
    """

    def __init__(self, category):
        self.category = int(category)

    def __call__(self, model_output):

        # Make sure output is at least 2D
        if model_output.dim() == 1:
            model_output = model_output.unsqueeze(0)

        # Expected shape:
        # [batch_size, num_classes]

        return model_output[0, self.category]


# ============================================================
# GENERATE CAM
# ============================================================

def generate_cam(
    cam_class,
    model,
    target_layer,
    input_tensor,
    target_class
):

    model.eval()

    targets = [
        ClassifierOutputTarget(
            target_class
        )
    ]

    cam = cam_class(
        model=model,
        target_layers=[target_layer]
    )

    grayscale_cam = cam(
        input_tensor=input_tensor,
        targets=targets
    )

    # pytorch-grad-cam returns:
    #
    # [batch, height, width]
    #
    grayscale_cam = grayscale_cam[0]

    return grayscale_cam
# ============================================================
# 14. CONVERT CAM TO DISPLAY IMAGE
# ============================================================

def cam_to_image(
    original_image,
    grayscale_cam
):

    resized_image = original_image.resize(
        (
            MODEL_INPUT_SIZE,
            MODEL_INPUT_SIZE
        )
    )

    rgb = np.array(
        resized_image
    ).astype(
        np.float32
    ) / 255.0

    visualization = show_cam_on_image(
        rgb,
        grayscale_cam,
        use_rgb=True
    )

    return visualization


# ============================================================
# 15. OCCLUSION SENSITIVITY
# ============================================================

def calculate_occlusion_map(
    model,
    input_tensor,
    target_class,
    patch_size=32,
    stride=16
):

    model.eval()

    _, _, height, width = input_tensor.shape

    with torch.no_grad():

        baseline_logits = model(
            input_tensor
        )

        baseline_probabilities = F.softmax(
            baseline_logits,
            dim=1
        )

        baseline_score = (
            baseline_probabilities[
                0,
                target_class
            ].item()
        )

    heatmap = np.zeros(
        (height, width),
        dtype=np.float32
    )

    counts = np.zeros(
        (height, width),
        dtype=np.float32
    )

    # --------------------------------------------------------
    # Slide a masking patch across the image.
    # --------------------------------------------------------

    for y in range(
        0,
        height,
        stride
    ):

        for x in range(
            0,
            width,
            stride
        ):

            y2 = min(
                y + patch_size,
                height
            )

            x2 = min(
                x + patch_size,
                width
            )

            occluded = input_tensor.clone()

            # ------------------------------------------------
            # Use zero in normalized space as a neutral
            # replacement approximation.
            # ------------------------------------------------

            occluded[
                :,
                :,
                y:y2,
                x:x2
            ] = 0.0

            with torch.no_grad():

                logits = model(
                    occluded
                )

                probability = F.softmax(
                    logits,
                    dim=1
                )[0, target_class].item()

            # ------------------------------------------------
            # Drop in target-class probability.
            # ------------------------------------------------

            drop = max(
                0.0,
                baseline_score - probability
            )

            heatmap[
                y:y2,
                x:x2
            ] += drop

            counts[
                y:y2,
                x:x2
            ] += 1

    counts[counts == 0] = 1

    heatmap /= counts

    max_value = heatmap.max()

    if max_value > 0:

        heatmap /= max_value

    return heatmap


# ============================================================
# 16. SALIENCY STATISTICS
# ============================================================

def calculate_saliency_statistics(
    cam_map,
    threshold=0.60
):

    binary = (
        cam_map >= threshold
    ).astype(
        np.uint8
    )

    salient_pixels = int(
        np.sum(binary)
    )

    total_pixels = binary.size

    percentage = (
        salient_pixels /
        total_pixels
    ) * 100

    return percentage


# ============================================================
# 17. EXPLANATION AGREEMENT
# ============================================================

def calculate_explanation_agreement(
    cam_maps
):

    if len(cam_maps) < 2:

        return 0.0

    binary_maps = []

    for cam in cam_maps:

        threshold = np.percentile(
            cam,
            75
        )

        binary = (
            cam >= threshold
        ).astype(
            np.float32
        )

        binary_maps.append(
            binary
        )

    agreements = []

    for i in range(
        len(binary_maps)
    ):

        for j in range(
            i + 1,
            len(binary_maps)
        ):

            a = binary_maps[i]
            b = binary_maps[j]

            intersection = np.sum(
                a * b
            )

            union = np.sum(
                np.maximum(a, b)
            )

            if union == 0:

                score = 0

            else:

                score = (
                    intersection /
                    union
                )

            agreements.append(
                score
            )

    if len(agreements) == 0:

        return 0.0

    return float(
        np.mean(agreements) * 100
    )


# ============================================================
# 18. UPLOAD IMAGE
# ============================================================

uploaded_file = st.file_uploader(
    "Upload Chest X-Ray",
    type=[
        "png",
        "jpg",
        "jpeg"
    ]
)


# ============================================================
# 19. MAIN ANALYSIS
# ============================================================

if uploaded_file is not None:

    try:

        original_image = Image.open(
            uploaded_file
        ).convert("RGB")

    except Exception as error:

        st.error(
            f"Could not read image: {error}"
        )

        st.stop()

    # --------------------------------------------------------
    # Prepare image
    # --------------------------------------------------------

    display_image = original_image.resize(
        (
            MODEL_INPUT_SIZE,
            MODEL_INPUT_SIZE
        )
    )

    input_tensor = transform(
        original_image
    ).unsqueeze(0)

    # ========================================================
    # IMAGE QUALITY
    # ========================================================

    quality = analyze_image_quality(
        original_image
    )

    st.markdown(
        "## 1️⃣ Image Quality"
    )

    q1, q2, q3, q4 = st.columns(4)

    q1.metric(
        "Status",
        quality["status"]
    )

    q2.metric(
        "Mean Intensity",
        f"{quality['mean_intensity']:.1f}"
    )

    q3.metric(
        "Contrast",
        f"{quality['contrast']:.1f}"
    )

    q4.metric(
        "Sharpness",
        f"{quality['sharpness']:.1f}"
    )

    if quality["warnings"]:

        for warning in quality["warnings"]:

            st.warning(
                warning
            )

    else:

        st.success(
            "No basic image-quality warning detected."
        )


    # ========================================================
    # PREDICTION
    # ========================================================

    st.markdown(
        "## 2️⃣ AI Classification"
    )

    (
        logits,
        probabilities,
        predicted_index,
        confidence
    ) = predict(
        model,
        input_tensor
    )

    predicted_label = CLASS_LABELS[
        predicted_index
    ]

    confidence_percent = (
        confidence * 100
    )


    # --------------------------------------------------------
    # Prediction card
    # --------------------------------------------------------

    st.markdown(
        f"""
        <div class="prediction-card">

        <h2>Primary Model Prediction</h2>

        <h1>{predicted_label}</h1>

        <p>
        Model score:
        <strong>{confidence_percent:.2f}%</strong>
        </p>

        </div>
        """,
        unsafe_allow_html=True
    )


    # ========================================================
    # RELIABILITY WARNING
    # ========================================================

    if confidence < confidence_threshold:

        st.warning(
            "⚠️ The leading class does not have a strong "
            "separation from the configured confidence threshold. "
            "Review the alternative predictions and XAI maps."
        )

    else:

        st.info(
            "The model assigns a relatively high score to the "
            "leading class. This is a model confidence score, "
            "not a clinical certainty."
        )


    # ========================================================
    # DIFFERENTIAL DISTRIBUTION
    # ========================================================

    st.markdown(
        "### Model Prediction Distribution"
    )

    sorted_indices = np.argsort(
        probabilities
    )[::-1]

    for index in sorted_indices:

        label = CLASS_LABELS[
            index
        ]

        probability = probabilities[
            index
        ]

        percentage = probability * 100

        st.write(
            f"**{label} — {percentage:.2f}%**"
        )

        st.progress(
            float(probability)
        )


    # ========================================================
    # XAI ANALYSIS
    # ========================================================

    st.divider()

    st.markdown(
        "## 3️⃣ Explainable AI Analysis"
    )

    st.write(
        f"""
        The following maps explain which image regions
        influenced the prediction **{predicted_label}**.
        """
    )


    # --------------------------------------------------------
    # TARGET LAYER
    #
    # DenseNet-121 final convolutional feature layer
    # --------------------------------------------------------

    target_layer = model.features[-1]


    # ========================================================
    # GRAD-CAM++
    # ========================================================

    with st.spinner(
        "Generating Grad-CAM++ explanation..."
    ):

        gradcam_map = generate_cam(
            GradCAMPlusPlus,
            model,
            target_layer,
            input_tensor,
            predicted_index
        )


    # ========================================================
    # LAYERCAM
    # ========================================================

    with st.spinner(
        "Generating LayerCAM explanation..."
    ):

        layercam_map = generate_cam(
            LayerCAM,
            model,
            target_layer,
            input_tensor,
            predicted_index
        )


    # ========================================================
    # EIGEN-CAM
    # ========================================================

    with st.spinner(
        "Generating EigenCAM explanation..."
    ):

        eigencam_map = generate_cam(
            EigenCAM,
            model,
            target_layer,
            input_tensor,
            predicted_index
        )


    # ========================================================
    # OCCLUSION
    # ========================================================

    with st.spinner(
        "Running occlusion sensitivity analysis..."
    ):

        occlusion_map = calculate_occlusion_map(
            model=model,
            input_tensor=input_tensor,
            target_class=predicted_index,
            patch_size=occlusion_patch,
            stride=occlusion_stride
        )


    # ========================================================
    # CREATE DISPLAY MAPS
    # ========================================================

    gradcam_image = cam_to_image(
        display_image,
        gradcam_map
    )

    layercam_image = cam_to_image(
        display_image,
        layercam_map
    )

    eigencam_image = cam_to_image(
        display_image,
        eigencam_map
    )

    occlusion_image = cam_to_image(
        display_image,
        occlusion_map
    )


    # ========================================================
    # XAI VISUALIZATION
    # ========================================================

    st.markdown(
        "### 🔬 Explanation Comparison"
    )

    c1, c2 = st.columns(2)

    with c1:

        st.image(
            display_image,
            caption="Original Chest X-Ray",
            use_container_width=True
        )

        st.image(
            gradcam_image,
            caption="Grad-CAM++ — Class-specific attention",
            use_container_width=True
        )

    with c2:

        st.image(
            layercam_image,
            caption="LayerCAM — Fine-grained activation",
            use_container_width=True
        )

        st.image(
            eigencam_image,
            caption="EigenCAM — Activation-based explanation",
            use_container_width=True
        )


    st.markdown(
        "### 🎯 Occlusion Sensitivity"
    )

    st.image(
        occlusion_image,
        caption=(
            "Regions where masking caused a reduction "
            "in the target-class score"
        ),
        use_container_width=True
    )


    # ========================================================
    # XAI STATISTICS
    # ========================================================

    st.markdown(
        "### 📊 Explainability Metrics"
    )

    gradcam_saliency = (
        calculate_saliency_statistics(
            gradcam_map
        )
    )

    layercam_saliency = (
        calculate_saliency_statistics(
            layercam_map
        )
    )

    eigencam_saliency = (
        calculate_saliency_statistics(
            eigencam_map
        )
    )

    agreement = calculate_explanation_agreement(
        [
            gradcam_map,
            layercam_map,
            eigencam_map
        ]
    )

    x1, x2, x3, x4 = st.columns(4)

    x1.metric(
        "Grad-CAM++ Salient Area",
        f"{gradcam_saliency:.1f}%"
    )

    x2.metric(
        "LayerCAM Salient Area",
        f"{layercam_saliency:.1f}%"
    )

    x3.metric(
        "EigenCAM Salient Area",
        f"{eigencam_saliency:.1f}%"
    )

    x4.metric(
        "Explanation Agreement",
        f"{agreement:.1f}%"
    )


    st.caption(
        "The salient-area values describe the proportion of "
        "the displayed CAM above a chosen activation threshold. "
        "They are not validated disease-severity measurements."
    )


    # ========================================================
    # INTERPRETATION
    # ========================================================

    st.markdown(
        "### 🧠 How to Interpret the XAI"
    )

    st.info(
        f"""
        **Prediction:** {predicted_label}

        The highlighted regions indicate image areas that
        contributed to the model's prediction for the selected
        class.

        When Grad-CAM++, LayerCAM and EigenCAM highlight similar
        regions, the explanations show greater spatial agreement.

        Occlusion sensitivity provides a different test: it masks
        image regions and measures whether the target-class score
        decreases.
        """
    )


    # ========================================================
    # TOP ALTERNATIVES
    # ========================================================

    st.markdown(
        "## 4️⃣ Differential Model Output"
    )

    top_n = min(
        3,
        len(CLASS_LABELS)
    )

    top_classes = sorted_indices[
        :top_n
    ]

    cols = st.columns(
        top_n
    )

    for position, index in enumerate(
        top_classes
    ):

        with cols[position]:

            st.metric(
                CLASS_LABELS[index],
                f"{probabilities[index] * 100:.2f}%"
            )


    # ========================================================
    # MODEL / CLINICAL DISAGREEMENT
    # ========================================================

    st.markdown(
        "## 5️⃣ Clinical Context"
    )

    if clinical_notes.strip():

        st.write(
            "**Entered clinical notes:**"
        )

        st.info(
            clinical_notes
        )

        st.warning(
            "Clinical notes are displayed as context only. "
            "They are not automatically incorporated into the "
            "image classifier unless the model was specifically "
            "trained as a multimodal model."
        )

    else:

        st.info(
            "No clinical notes were entered."
        )


    # ========================================================
    # SECOND OPINION SECTION
    # ========================================================

    st.markdown(
        "## 6️⃣ Second-Opinion Review"
    )

    st.markdown(
        f"""
        **Patient Reference:** {patient_id}

        **Age:** {patient_age}

        **Sex:** {patient_sex}

        **AI-supported image classification:**  
        **{predicted_label}**

        **Model score:**  
        **{confidence_percent:.2f}%**
        """
    )

    st.warning(
        """
        PulmoScan is an AI decision-support prototype.
        The model output and visual explanations should be
        reviewed by a qualified clinician together with the
        original image and other relevant clinical information.
        The AI result should not be treated as a definitive
        diagnosis or treatment recommendation.
        """
    )


    # ========================================================
    # REPORT GENERATION
    # ========================================================

    st.divider()

    st.markdown(
        "## 7️⃣ Export Report"
    )

    # --------------------------------------------------------
    # Convert XAI image to base64
    # --------------------------------------------------------

    def image_to_base64(
        image_array
    ):

        image = Image.fromarray(
            image_array
        )

        buffer = io.BytesIO()

        image.save(
            buffer,
            format="PNG"
        )

        encoded = base64.b64encode(
            buffer.getvalue()
        ).decode()

        return encoded


    gradcam_b64 = image_to_base64(
        gradcam_image
    )

    layercam_b64 = image_to_base64(
        layercam_image
    )

    eigencam_b64 = image_to_base64(
        eigencam_image
    )

    occlusion_b64 = image_to_base64(
        occlusion_image
    )


    probability_rows = ""

    for index in sorted_indices:

        probability_rows += f"""
        <tr>
            <td>{CLASS_LABELS[index]}</td>
            <td>{probabilities[index] * 100:.2f}%</td>
        </tr>
        """


    html_report = f"""
    <!DOCTYPE html>

    <html>

    <head>

    <meta charset="UTF-8">

    <title>
        PulmoScan AI Report
    </title>

    <style>

    body {{
        font-family: Arial, sans-serif;
        margin: 40px;
        color: #222;
    }}

    h1 {{
        text-align: center;
    }}

    h2 {{
        border-bottom: 1px solid #ddd;
        padding-bottom: 8px;
    }}

    table {{
        border-collapse: collapse;
        width: 100%;
    }}

    th, td {{
        border: 1px solid #ddd;
        padding: 10px;
        text-align: left;
    }}

    img {{
        max-width: 600px;
        display: block;
        margin: 10px auto;
    }}

    .warning {{
        border: 1px solid #e0a800;
        padding: 15px;
        background: #fff8e1;
    }}

    </style>

    </head>

    <body>

    <h1>
        PulmoScan AI
    </h1>

    <p>
        Explainable Chest X-Ray Decision-Support Report
    </p>

    <hr>

    <h2>
        Patient Information
    </h2>

    <p>
        <strong>Patient Reference:</strong>
        {patient_id}
    </p>

    <p>
        <strong>Age:</strong>
        {patient_age}
    </p>

    <p>
        <strong>Sex:</strong>
        {patient_sex}
    </p>

    <p>
        <strong>Clinical Notes:</strong>
        {clinical_notes}
    </p>


    <h2>
        AI Classification
    </h2>

    <p>
        <strong>Primary Model Prediction:</strong>
        {predicted_label}
    </p>

    <p>
        <strong>Model Score:</strong>
        {confidence_percent:.2f}%
    </p>


    <h2>
        Prediction Distribution
    </h2>

    <table>

    <tr>
        <th>Class</th>
        <th>Model Score</th>
    </tr>

    {probability_rows}

    </table>


    <h2>
        Explainable AI
    </h2>

    <h3>
        Grad-CAM++
    </h3>

    <img src="data:image/png;base64,{gradcam_b64}">


    <h3>
        LayerCAM
    </h3>

    <img src="data:image/png;base64,{layercam_b64}">


    <h3>
        EigenCAM
    </h3>

    <img src="data:image/png;base64,{eigencam_b64}">


    <h3>
        Occlusion Sensitivity
    </h3>

    <img src="data:image/png;base64,{occlusion_b64}">


    <h2>
        Explainability Metrics
    </h2>

    <p>
        Grad-CAM++ salient area:
        {gradcam_saliency:.2f}%
    </p>

    <p>
        LayerCAM salient area:
        {layercam_saliency:.2f}%
    </p>

    <p>
        EigenCAM salient area:
        {eigencam_saliency:.2f}%
    </p>

    <p>
        Explanation agreement:
        {agreement:.2f}%
    </p>


    <div class="warning">

    <strong>
        Important:
    </strong>

    PulmoScan is an AI decision-support prototype.
    Model scores and XAI visualizations should be interpreted
    by an appropriately qualified healthcare professional.
    They do not constitute a definitive diagnosis,
    treatment recommendation, or substitute for clinical
    evaluation and other appropriate diagnostic evidence.

    </div>

    </body>

    </html>
    """


    st.download_button(
        label="📥 Download HTML Clinical Report",
        data=html_report,
        file_name=(
            f"PulmoScan_{patient_id}_Report.html"
        ),
        mime="text/html"
    )


# ============================================================
# 20. FOOTER
# ============================================================

st.divider()

st.markdown(
    """
    <div class="disclaimer">

    <strong>PulmoScan AI — Research / Decision-Support Prototype</strong>

    <br><br>

    This system provides machine-learning predictions and
    explanatory visualizations from chest X-ray images.
    It is not a substitute for professional medical judgment,
    radiological interpretation, laboratory testing, or other
    clinically appropriate evaluation.

    </div>
    """,
    unsafe_allow_html=True
)