import { Client } from "@gradio/client";

const API_ROOT = import.meta.env.VITE_UNIFIED_API_BASE_URL || 'http://127.0.0.1:8010/api/v1';
const HF_TOKEN = import.meta.env.VITE_HF_TOKEN;
const SPACE_ID = "vianshah/diagnoscope-ai";

const SCAN_TYPE_MAP = {
    'Tumor': 'brain',
    'Fracture': 'fracture',
    'Diabetic Retinopathy Scan': 'diabetic_retinopathy',
    'ECG': 'ecg',
    'Pneumonia': 'lung',
    'Skin Lesion': 'skin'
};

const MODALITY_MAP = {
    'Tumor': 'MRI - Brain',
    'Fracture': 'X-Ray',
    'Diabetic Retinopathy Scan': 'Retinal Scan',
    'ECG': 'ECG',
    'Pneumonia': 'Lung Scan',
    'Skin Lesion': 'Skin Analysis'
};

export function diseaseTypeToScanType(diseaseType) {
    return SCAN_TYPE_MAP[diseaseType] || 'fracture';
}

export function diseaseTypeToModality(diseaseType) {
    return MODALITY_MAP[diseaseType] || 'Medical Scan';
}

export function resultVisualToDataUrl(visual) {
    if (!visual) return null;
    if (visual.url) return visual.url;
    if (!visual.base64_data) return null;
    return `data:${visual.media_type || 'image/png'};base64,${visual.base64_data}`;
}

/**
 * Extract images ONLY from the Gradio Gallery array (result.data[1]).
 * The Gallery items are objects like: { image: { url, path, ... }, caption: "..." }
 * We ignore the JSON payload (result.data[0]) entirely for image extraction
 * because the backend replaces base64 strings with "[Image Extracted]".
 */
function extractGalleryImages(galleryData) {
    if (!Array.isArray(galleryData)) return [];
    const images = [];

    for (let i = 0; i < galleryData.length; i++) {
        const item = galleryData[i];
        if (!item || typeof item !== 'object') continue;

        let url = null;
        let label = item.caption || null;

        // Gradio Gallery format: { image: { url: "https://...", path: "...", ... }, caption: "..." }
        if (item.image && typeof item.image === 'object' && item.image.url) {
            url = item.image.url;
        }
        // Alternative: direct url on the item
        else if (item.url && typeof item.url === 'string' && item.url.startsWith('http')) {
            url = item.url;
        }
        // Alternative: path-based
        else if (item.path && typeof item.path === 'string' && item.path.startsWith('http')) {
            url = item.path;
        }

        if (url) {
            images.push({ url, label: label || `Image ${i + 1}`, index: i });
        }
    }
    return images;
}

/**
 * Fallback: extract base64 images from a JSON object (only used when Gallery is empty).
 */
function extractBase64FromJson(data) {
    if (!data || typeof data !== 'object') return [];
    const images = [];

    function walk(obj) {
        if (typeof obj === 'string' && obj.length > 200) {
            const raw = obj.includes(',') ? obj.split(',')[1] : obj;
            if (raw.startsWith('iVBOR') || raw.startsWith('/9j/')) {
                const mime = raw.startsWith('/9j/') ? 'image/jpeg' : 'image/png';
                images.push({ base64_data: raw, media_type: mime });
            }
        } else if (Array.isArray(obj)) {
            for (const item of obj) walk(item);
        } else if (typeof obj === 'object' && obj !== null) {
            for (const key in obj) {
                walk(obj[key]);
            }
        }
    }
    walk(data);
    return images;
}

export async function analyzeDisease(
    diseaseType,
    files,
    { mcSamples = 1, analysisMode = 'standard', preferredEngine = null } = {}
) {
    if (!files || files.length === 0) {
        throw new Error('No files selected for analysis.');
    }

    const firstFile = files[0];
    const scanType = diseaseTypeToScanType(diseaseType);
    const client = await Client.connect(SPACE_ID, { hf_token: HF_TOKEN });

    const isEcgText = scanType === 'ecg' && (firstFile.name.endsWith('.csv') || firstFile.name.endsWith('.txt') || firstFile.name.endsWith('.dat'));

    if (isEcgText) {
        const result = await client.predict("/predict_ecg", {
            file_path: files[0]
        });
        const data = result.data[0];

        const confidenceVal = data.confidence !== undefined ? data.confidence : 0.9;
        const finalConfidence = confidenceVal > 1 ? confidenceVal / 100 : confidenceVal;
        const predictionVal = data.prediction || data.predicted_label || "Unknown";

        // Extract images from Gallery (data[1]) only
        let foundImages = extractGalleryImages(result.data[1]);
        // Fallback: if Gallery was empty, try extracting from JSON
        if (foundImages.length === 0) {
            foundImages = extractBase64FromJson(data);
        }

        return {
            results: [
                {
                    file_name: files[0].name,
                    prediction: predictionVal,
                    confidence: finalConfidence,
                    probabilities: data.probabilities || null,
                    source: { selected_engine: 'hf-space' },
                    visuals: foundImages,
                    details: data,
                    ai_insight: data.ai_insight || data.insights || null
                }
            ]
        };
    }

    let apiEndpoint = "/predict_atlas";
    let args = {};

    if (scanType === 'brain') {
        apiEndpoint = "/predict_tumor";
        args = { image_path: files[0] };
    } else if (scanType === 'lung') {
        apiEndpoint = "/predict_atlas";
        args = { scan_type: "lung", mode: "detailed", mc_samples: mcSamples, image_path: files[0] };
    } else if (scanType === 'skin') {
        apiEndpoint = "/predict_atlas";
        args = { scan_type: "skin", mode: "detailed", mc_samples: mcSamples, image_path: files[0] };
    } else if (scanType === 'diabetic_retinopathy') {
        apiEndpoint = "/predict_dr";
        args = { image_path: files[0] };
    } else if (scanType === 'fracture') {
        apiEndpoint = "/predict_fracture";
        args = { image_path: files[0] };
    } else if (scanType === 'ecg') {
        apiEndpoint = "/predict_atlas";
        args = { scan_type: "ecg_image", mode: "detailed", mc_samples: mcSamples, image_path: files[0] };
    } else {
        apiEndpoint = "/predict_atlas";
        args = { scan_type: "auto", mode: "detailed", mc_samples: mcSamples, image_path: files[0] };
    }

    const result = await client.predict(apiEndpoint, args);

    // data[0] = JSON analysis, data[1] = Gallery of generated images
    const data = result.data[0];
    // Parse JSON if it comes as a string
    const jsonData = typeof data === 'string' ? JSON.parse(data) : data;

    const confidenceVal = jsonData.confidence !== undefined ? jsonData.confidence : 0.9;
    const finalConfidence = confidenceVal > 1 ? confidenceVal / 100 : confidenceVal;
    const predictionVal = jsonData.prediction || jsonData.predicted_label || "Unknown";

    // Extract images ONLY from Gallery array (data[1])
    let foundImages = extractGalleryImages(result.data[1]);
    // Fallback: if Gallery was empty, try base64 from JSON
    if (foundImages.length === 0) {
        foundImages = extractBase64FromJson(jsonData);
    }

    console.log(`[unifiedApi] ${diseaseType}: ${foundImages.length} images extracted from Gallery`);

    return {
        results: [
            {
                file_name: files[0].name,
                prediction: predictionVal,
                confidence: finalConfidence,
                probabilities: jsonData.probabilities || null,
                source: { selected_engine: 'hf-space' },
                visuals: foundImages,
                details: jsonData,
                ai_insight: jsonData.ai_insight || jsonData.insights || null
            }
        ]
    };
}

export async function generateUnifiedReport(reportReq) {
    const response = await fetch(`${API_ROOT}/reports/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(reportReq)
    });

    if (!response.ok) {
        const detail = await safeError(response);
        throw new Error(detail);
    }

    return response.blob();
}

async function safeError(response) {
    try {
        const payload = await response.json();
        return payload.detail || 'Request failed.';
    } catch {
        return `Request failed with status ${response.status}.`;
    }
}

export async function generateAITreatmentPlan(req) {
    const client = await Client.connect(SPACE_ID, { hf_token: HF_TOKEN });
    const result = await client.predict("/fetch_treatment_plan", {
        result_data: req
    });
    return { treatment_plan: result.data[0] };
}
