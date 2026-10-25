import React, { useEffect, useState, useRef } from 'react';
import html2canvas from 'html2canvas';
import { jsPDF } from 'jspdf';
import { useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useVoice } from '../context/VoiceContext';
import { ArrowLeft, Sliders, Image as ImageIcon, Sparkles, Check, X, FileDown, Activity, AlertCircle, Info, Heart, ZoomIn } from 'lucide-react';
import { LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from 'recharts';
import { doc, updateDoc } from 'firebase/firestore';
import { db } from '../firebase';
import { saveCaseToFirestore } from '../utils/uploadService';
import { analyzeDisease, diseaseTypeToModality, generateUnifiedReport, resultVisualToDataUrl, generateAITreatmentPlan } from '../utils/unifiedApi';
import './AdvancedAnalysis.css';
import MedicalImageModal from '../components/MedicalImageModal';

const LABEL_MAP = {
    'gradcam_plus_plus': 'Grad-CAM++',
    'layer_cam': 'LayerCAM',
    'eigen_cam': 'EigenCAM',
    'occlusion': 'Occlusion Sensitivity',
    'lime_full': 'LIME — Superpixel Explanation',
    'lime_positive': 'LIME — Positive Contribution Regions',
    'geometry_overlay': 'Lesion Geometry'
};

const CARD_META = {
    'original_xray': {
        title: 'Original X-Ray',
        desc: 'Unprocessed chest radiograph as uploaded',
        footer: 'Baseline reference for all AI overlays.'
    },
    'original_lesion': {
        title: 'Original Lesion',
        desc: 'Unprocessed dermatoscopic image as uploaded',
        footer: 'Baseline reference for all AI overlays.'
    },
    'gradcam_plus_plus': {
        title: 'Grad-CAM++',
        desc: 'Gradient-weighted class activation mapping',
        footer: 'Highlights regions most influential to the predicted class.'
    },
    'layer_cam': {
        title: 'LayerCAM',
        desc: 'Layer-wise relevance propagation visualization',
        footer: 'Shows per-layer spatial contributions to the prediction.'
    },
    'eigen_cam': {
        title: 'EigenCAM',
        desc: 'Principal component–based saliency map',
        footer: 'Captures dominant activation patterns across feature maps.'
    },
    'lime_positive': {
        title: 'LIME — Positive Contribution Regions',
        desc: 'Locally-interpretable model explanations',
        footer: ''
    },
    'lime_full': {
        title: 'LIME — Superpixel Explanation',
        desc: 'Full superpixel perturbation analysis',
        footer: ''
    },
    'geometry_overlay': {
        title: 'Lesion Geometry',
        desc: 'Morphological contour and shape analysis',
        footer: 'Outlines lesion boundary, area, circularity & diameter.'
    }
};

// Using the same blue/glassmorphic aesthetic as the rest of the app
const AdvancedAnalysis = () => {
    const { currentUser } = useAuth();
    const navigate = useNavigate();
    const location = useLocation();
    const diseaseType = location.state?.diseaseType || 'Fracture';

    // Image source passed from Detect page or placeholder
    const [imageSrc, setImageSrc] = useState(null);
    const [fileBlob, setFileBlob] = useState(null); // To store the actual file/blob for API
    const [fileName, setFileName] = useState("No file selected");
    const [showFilters, setShowFilters] = useState(false);
    const [isLoading, setIsLoading] = useState(false);

    // Store API results: { brightness: "base64...", clahe: "base64...", ... }
    const [apiResults, setApiResults] = useState({});

    // Filters requested by user
    const FILTERS = [
        { id: 'original', label: 'ORIGINAL' },
        { id: 'brightness', label: 'BRIGHTNESS' },
        { id: 'clahe', label: 'CLAHE' },
        { id: 'jet_colormap', label: 'JET_COLORMAP' },
        { id: 'retinex', label: 'RETINEX' }
    ];


    // State for Tumor Details
    const [tumorDetails, setTumorDetails] = useState(null);
    // State for DR Details
    const [drDetails, setDrDetails] = useState(null);
    // State for ECG Details
    const [ecgDetails, setEcgDetails] = useState(null);
    // State for Pneumonia Details
    const [pneumoniaDetails, setPneumoniaDetails] = useState(null);
    // State for Skin Details
    const [skinDetails, setSkinDetails] = useState(null);
    const [aiInsight, setAiInsight] = useState(null);

    // Smart Detection & Validation State
    const [smartResult, setSmartResult] = useState(null);
    const [smartConfidence, setSmartConfidence] = useState(null);
    const [analysisResult, setAnalysisResult] = useState(null);
    const [activeAnalysisMode, setActiveAnalysisMode] = useState(null);
    const [accepted, setAccepted] = useState(null);
    const [isSaving, setIsSaving] = useState(false);
    const [currentDocId, setCurrentDocId] = useState(null);

    // Doctor Notes & AI Treatment
    const [doctorNotes, setDoctorNotes] = useState('');
    const [treatmentPlan, setTreatmentPlan] = useState('');
    const [generatingPlan, setGeneratingPlan] = useState(false);

    // Analysis Mode Setting
    const [analysisModeSetting, setAnalysisModeSetting] = useState(
        diseaseType === 'Fracture' ? 'advanced' : 'standard'
    );

    // Refs for Waveform Capture
    const ecgChartRef = useRef(null);

    // Image Zoom Lightbox Modal state — uses shared MedicalImageModal component
    const [zoomedImage, setZoomedImage] = useState(null); // { src, title, subtitle }

    const openZoomModal = (src, title, subtitle) => {
        if (!src) return;
        setZoomedImage({ src, title, subtitle });
    };

    const closeZoomModal = () => {
        setZoomedImage(null);
    };

    // ECG Waveform & Processing State
    const [waveformData, setWaveformData] = useState([]);
    const [signalStatus, setSignalStatus] = useState("Pending");
    const [totalSamples, setTotalSamples] = useState(0);

    // Robust ECG Signal Parsing
    const processECGSignal = (file) => {
        if (!file) return;

        const reader = new FileReader();
        reader.onload = (e) => {
            try {
                const text = e.target.result;
                const lines = text.split(/\r?\n/);
                const points = [];
                let numericSamples = [];

                for (let line of lines) {
                    // Try splitting by comma, space, or tab
                    const parts = line.trim().split(/[,\s\t]+/);
                    // Find the first valid numeric column
                    for (let part of parts) {
                        const val = parseFloat(part);
                        if (!isNaN(val)) {
                            numericSamples.push(val);
                            break; // Take the first column per line
                        }
                    }
                }

                if (numericSamples.length === 0) {
                    throw new Error("No valid numeric signal found");
                }

                setTotalSamples(numericSamples.length);

                // Normalization (0 to 1 range)
                const min = Math.min(...numericSamples);
                const max = Math.max(...numericSamples);
                const range = max - min || 1;

                // Smart Sampling: If signal is massive, take 2000 points for performance
                const sampleRate = Math.max(1, Math.floor(numericSamples.length / 2000));

                for (let i = 0; i < numericSamples.length; i += sampleRate) {
                    const normalized = (numericSamples[i] - min) / range;
                    points.push({
                        time: i,
                        amplitude: parseFloat(normalized.toFixed(3))
                    });
                }

                setWaveformData(points);
                setSignalStatus("Processed");
            } catch (err) {
                console.error("ECG Parsing Error:", err);
                setSignalStatus("Invalid File");
                setWaveformData([]);
            }
        };
        reader.readAsText(file);
    };

    // Clinical Logic Mapper
    const getClinicalDetails = (prediction) => {
        const mapping = {
            'Normal': {
                diagnosis: "Normal Sinus Rhythm",
                meaning: "Standard electrical heart activity with regular patterns.",
                recommendation: "Regular monitoring advised. No immediate intervention required.",
                risk: "Low",
                color: "#00d4ff"
            },
            'PVC': {
                diagnosis: "Premature Ventricular Contraction",
                meaning: "Extra heartbeats initiated in the ventricles, disrupting regular rhythm.",
                recommendation: "Consult cardiologist. Further evaluation (Holter monitor) may be advised.",
                risk: "Moderate",
                color: "#00d4ff"
            },
            'Atrial': {
                diagnosis: "Atrial Arrhythmia / Flutter",
                meaning: "Rapid, irregular heart rhythm starting in the top chambers (atria).",
                recommendation: "URGENT evaluation required. Risk of stroke or heart complications.",
                risk: "High",
                color: "#00d4ff"
            },
            'LBBB': {
                diagnosis: "Left Bundle Branch Block",
                meaning: "Delay or blockage of electrical impulses on the left side of the heart.",
                recommendation: "Clinical correlation required. May indicate underlying structural heart disease.",
                risk: "High",
                color: "#00d4ff"
            }
        };
        return mapping[prediction] || mapping['Normal'];
    };

    const handleFileChange = (e) => {
        if (e.target.files && e.target.files[0]) {
            const file = e.target.files[0];
            const url = URL.createObjectURL(file);
            setImageSrc(url);
            setFileBlob(file);
            setFileName(file.name);
            setShowFilters(false);

            setApiResults({});
            setSmartResult(null);
            setTumorDetails(null);
            setDrDetails(null);
            setEcgDetails(null);
            setAnalysisResult(null);
            setActiveAnalysisMode(null);
            setAccepted(null);
            setCurrentDocId(null);
        }
    };

    const handleAnalyze = async (modeOverride = null) => {
        if (!fileBlob) {
            alert("Please select an image first.");
            return;
        }

        setIsLoading(true);
        setShowFilters(false);
        setActiveAnalysisMode('analyze');
        setTumorDetails(null);
        setDrDetails(null);
        setEcgDetails(null);
        setSmartResult(null);
        setSmartConfidence(null);

        try {
            const currentMode = modeOverride || analysisModeSetting;
            const options = diseaseType === 'Fracture'
                ? { analysisMode: 'advanced' }
                : diseaseType === 'Tumor'
                    ? { preferredEngine: 'atlas' }
                    : (diseaseType === 'Skin Lesion')
                        ? { analysisMode: currentMode === 'standard' ? 'standard' : 'advanced' }
                        : { analysisMode: currentMode };

            const resultData = await analyzeDisease(diseaseType, [fileBlob], options);
            if (resultData.results && resultData.results.length > 0) {
                const res = resultData.results[0];
                setAnalysisResult(res);
                setAiInsight(res.ai_insight);
                const visualMap = {};
                (res.visuals || []).forEach((visual) => {
                    visualMap[visual.key] = visual.base64_data;
                });
                setApiResults(visualMap);

                if (diseaseType === 'Diabetic Retinopathy Scan') {
                    const drSeverity = typeof res.ai_insight === 'string'
                        ? res.ai_insight
                        : (res.ai_insight?.interpretations || res.ai_insight?.clinical_significance || res.details?.severity_insight || 'Clinical assessment completed.');
                    setDrDetails({
                        ...res.details,
                        severity_insight: drSeverity
                    });
                }

                if (diseaseType === 'ECG') {
                    const ecgInsight = typeof res.ai_insight === 'string'
                        ? res.ai_insight
                        : (res.ai_insight?.interpretations || res.details?.insight || `Analysis indicates ${res.prediction} rhythm.`);
                    setEcgDetails({
                        prediction: res.prediction,
                        confidence: Math.round((res.confidence || 0) * 1000) / 10,
                        insight: ecgInsight,
                        sample_count: res.details?.sample_count
                    });
                    if (res.details?.waveform) {
                        const waveData = res.details.waveform.map((val, idx) => ({ time: idx, amplitude: val }));
                        setWaveformData(waveData);
                        setTotalSamples(res.details.waveform.length);
                        setSignalStatus("Processed");
                    }
                }
            }
            setShowFilters(true);
        } catch (error) {
            console.error(error);
            alert("Could not connect to AI Engine. Using local preview mode.");
            setShowFilters(true); // Fallback to showing CSS version if any, or just fail gracefully
        } finally {
            setIsLoading(false);
        }
    };

    const handleSmartAnalysis = async (manualFile = null, manualFileName = null) => {
        const fileToUse = manualFile || fileBlob;
        const nameToUse = manualFileName || fileName;

        if (!fileToUse) {
            alert("Please select an image first.");
            return;
        }
        setIsLoading(true);
        setTumorDetails(null); // Reset
        setDrDetails(null); // Reset
        setEcgDetails(null); // Reset
        setSmartResult(null);
        setAnalysisResult(null);
        setShowFilters(false);
        setActiveAnalysisMode('smart');

        try {
            const options = diseaseType === 'Tumor'
                ? { preferredEngine: 'diagno' }
                : diseaseType === 'Fracture'
                    ? { analysisMode: 'smart' }
                    : {};

            const resultData = await analyzeDisease(diseaseType, [fileToUse], options);

            if (resultData.results && resultData.results.length > 0) {
                const res = resultData.results[0];
                setAnalysisResult(res);
                setAiInsight(res.ai_insight);
                setSmartResult(resultVisualToDataUrl(res.visuals?.[0]) || imageSrc);
                setSmartConfidence(Math.round((res.confidence || 0) * 1000) / 10);

                const visualMap = {};
                (res.visuals || []).forEach((visual) => {
                    visualMap[visual.key] = visual.base64_data;
                });
                setApiResults(visualMap);

                if (diseaseType === 'Tumor' && res.details?.tumor_found !== undefined) {
                    setTumorDetails(res.details);
                }

                if (diseaseType === 'Diabetic Retinopathy Scan') {
                    const drSeverity = typeof res.ai_insight === 'string'
                        ? res.ai_insight
                        : (res.ai_insight?.interpretations || res.ai_insight?.clinical_significance || res.details?.severity_insight || 'Clinical assessment completed.');
                    setDrDetails({
                        ...res.details,
                        severity_insight: drSeverity
                    });
                }

                if (diseaseType === 'ECG') {
                    const ecgInsight = typeof res.ai_insight === 'string'
                        ? res.ai_insight
                        : (res.ai_insight?.interpretations || res.details?.insight || `Analysis indicates ${res.prediction} rhythm.`);
                    setEcgDetails({
                        prediction: res.prediction,
                        confidence: Math.round((res.confidence || 0) * 1000) / 10,
                        insight: ecgInsight,
                        sample_count: res.details?.sample_count
                    });
                }
            }
        } catch (error) {
            console.error(error);
            alert("Smart Detection Failed. Please try again.");
        } finally {
            setIsLoading(false);
        }
    };

    const handleDownloadReport = async () => {
        setIsLoading(true);
        try {
            const modality = diseaseTypeToModality(diseaseType);

            let metrics = {};
            let diagnosis = analysisResult?.prediction || diseaseType;
            let confidence = smartConfidence || 0;

            if (tumorDetails) {
                metrics = { size: tumorDetails.tumor_size_pixels, coverage: tumorDetails.brain_coverage_percent };
                diagnosis = tumorDetails.prediction;
                confidence = tumorDetails.confidence;
            } else if (drDetails) {
                metrics = { affected: drDetails.affected_percent, insight: drDetails.severity_insight };
                diagnosis = drDetails.prediction;
                confidence = drDetails.confidence;
            } else if (ecgDetails) {
                metrics = { rhythm: ecgDetails.prediction, interpretation: ecgDetails.insight };
                diagnosis = ecgDetails.prediction;
                confidence = ecgDetails.confidence;
            } else if (analysisResult) {
                metrics = analysisResult.details || {};
                diagnosis = analysisResult.prediction;
                confidence = Math.round((analysisResult.confidence || 0) * 1000) / 10;
            }

            const images = {};
            if (tumorDetails) {
                images.segmentation = tumorDetails.segmented_base64;
                images.heatmap = tumorDetails.heatmap_base64;
                images.crop = tumorDetails.cropped_base64;
            } else if (drDetails) {
                images.segmentation = drDetails.vessel_base64;
                images.heatmap = drDetails.lesion_base64;
                images.original = drDetails.original_base64;
            } else if (diseaseType === 'ECG' && ecgChartRef.current) {
                // Use html2canvas to capture the waveform chart
                try {
                    const canvas = await html2canvas(ecgChartRef.current, {
                        backgroundColor: '#000',
                        scale: 2 // Higher resolution
                    });
                    const b64 = canvas.toDataURL('image/png').split(',')[1];
                    images.original = b64;
                } catch (captureErr) {
                    console.error("Chart Capture Error:", captureErr);
                }
            }
            if (analysisResult?.visuals?.length) {
                analysisResult.visuals.forEach((visual) => {
                    images[visual.key] = visual.base64_data;
                });
            }

            if (!images.original && imageSrc && imageSrc.startsWith('data:')) {
                images.original = imageSrc.split(',')[1];
            } else if (!images.original && imageSrc && imageSrc.startsWith('blob:')) {
                const resp = await fetch(imageSrc);
                const blob = await resp.blob();
                const b64 = await new Promise((resolve) => {
                    const reader = new FileReader();
                    reader.onloadend = () => resolve(reader.result.split(',')[1]);
                    reader.readAsDataURL(blob);
                });
                images.original = b64;
            }

            const reportReq = {
                patient_name: location.state?.formData?.name || "Patient",
                doctor_name: currentUser?.doctor_name || "Dr. User",
                diagnosis: diagnosis,
                confidence: confidence / 100,
                metrics: metrics,
                images: images,
                modality: modality,
                ai_insight: aiInsight
            };

            let blob;
            try {
                blob = await generateUnifiedReport(reportReq);
            } catch (backendErr) {
                console.warn("Backend report generator unavailable, generating client-side PDF:", backendErr);
                
                // Resilient Client-Side PDF Generation using jsPDF
                const doc = new jsPDF('p', 'mm', 'a4');
                const pageWidth = doc.internal.pageSize.getWidth();
                
                // Header Banner
                doc.setFillColor(15, 23, 42); // Dark slate
                doc.rect(0, 0, pageWidth, 30, 'F');
                
                doc.setTextColor(0, 212, 255); // Cyan
                doc.setFontSize(20);
                doc.setFont('helvetica', 'bold');
                doc.text("DIAGNOSCOPE AI", 14, 18);
                
                doc.setTextColor(148, 163, 184); // Slate
                doc.setFontSize(9);
                doc.setFont('helvetica', 'normal');
                doc.text("CLINICAL DIAGNOSTIC REPORT // SECURE HEALTHCARE TELEMETRY", 14, 25);
                
                doc.setTextColor(255, 255, 255);
                doc.setFontSize(9);
                doc.text(`Date: ${new Date().toLocaleDateString()}`, pageWidth - 14, 18, { align: 'right' });
                doc.text(`Modality: ${modality}`, pageWidth - 14, 25, { align: 'right' });

                // Patient & Doctor Information Box
                doc.setDrawColor(226, 232, 240);
                doc.setFillColor(248, 250, 252);
                doc.roundedRect(14, 38, pageWidth - 28, 28, 3, 3, 'FD');
                
                doc.setTextColor(51, 65, 85);
                doc.setFontSize(10);
                doc.setFont('helvetica', 'bold');
                doc.text(`Patient Case ID:`, 20, 48);
                doc.text(`Attending Physician:`, 20, 58);
                
                doc.setFont('helvetica', 'normal');
                doc.text(String(reportReq.patient_name || 'Anonymous'), 65, 48);
                doc.text(String(reportReq.doctor_name || 'Dr. Physician'), 65, 58);
                
                doc.setFont('helvetica', 'bold');
                doc.text(`Primary Diagnosis:`, 115, 48);
                doc.text(`AI Confidence:`, 115, 58);
                
                doc.setFont('helvetica', 'normal');
                doc.setTextColor(2, 132, 199); // Blue
                doc.text(String(diagnosis), 158, 48);
                doc.text(`${(confidence).toFixed(1)}%`, 158, 58);

                let currentY = 74;

                // Add scan image if available
                const scanBase64 = images.original || images.segmentation || images.heatmap;
                if (scanBase64) {
                    try {
                        const imgFormat = scanBase64.startsWith('/9j/') ? 'JPEG' : 'PNG';
                        doc.addImage(`data:image/${imgFormat.toLowerCase()};base64,${scanBase64}`, imgFormat, 14, currentY, 80, 80);
                        
                        // Add metrics box next to image
                        doc.setDrawColor(226, 232, 240);
                        doc.setFillColor(255, 255, 255);
                        doc.roundedRect(100, currentY, pageWidth - 114, 80, 2, 2, 'FD');
                        
                        doc.setTextColor(15, 23, 42);
                        doc.setFont('helvetica', 'bold');
                        doc.setFontSize(10.5);
                        doc.text("Clinical Observations & Metrics", 106, currentY + 10);
                        
                        doc.setFont('helvetica', 'normal');
                        doc.setFontSize(8.5);
                        doc.setTextColor(71, 85, 105);
                        
                        let metricY = currentY + 20;
                        const metricEntries = Object.entries(metrics || {});
                        if (metricEntries.length > 0) {
                            metricEntries.slice(0, 6).forEach(([k, v]) => {
                                if (typeof v !== 'object') {
                                    doc.text(`• ${k.replace(/_/g, ' ')}: ${v}`, 106, metricY);
                                    metricY += 7;
                                }
                            });
                        } else {
                            doc.text("• Scan analysis completed with standardized baseline.", 106, metricY);
                            metricY += 7;
                            doc.text(`• Diagnostic Class: ${diagnosis}`, 106, metricY);
                        }
                        
                        currentY += 88;
                    } catch (imgErr) {
                        console.warn("Could not attach image to PDF:", imgErr);
                    }
                }

                // AI Clinical Insights
                if (aiInsight) {
                    doc.setDrawColor(186, 230, 253);
                    doc.setFillColor(240, 249, 255);
                    doc.roundedRect(14, currentY, pageWidth - 28, 30, 2, 2, 'FD');
                    
                    doc.setTextColor(3, 105, 161);
                    doc.setFont('helvetica', 'bold');
                    doc.setFontSize(10);
                    doc.text("AI Clinical Insights", 20, currentY + 8);
                    
                    doc.setFont('helvetica', 'normal');
                    doc.setTextColor(51, 65, 85);
                    doc.setFontSize(8);
                    const insightText = typeof aiInsight === 'object' ? JSON.stringify(aiInsight) : String(aiInsight);
                    const splitInsight = doc.splitTextToSize(insightText, pageWidth - 42);
                    doc.text(splitInsight.slice(0, 3), 20, currentY + 16);
                    currentY += 36;
                }

                // Doctor Treatment Plan / Review Notes
                if (treatmentPlan || doctorNotes) {
                    doc.setTextColor(15, 23, 42);
                    doc.setFont('helvetica', 'bold');
                    doc.setFontSize(10);
                    doc.text("Attending Physician Notes & Treatment Plan", 14, currentY + 6);
                    
                    doc.setFont('helvetica', 'normal');
                    doc.setTextColor(71, 85, 105);
                    doc.setFontSize(8.5);
                    const notesText = [doctorNotes ? `Notes: ${doctorNotes}` : '', treatmentPlan ? `Treatment: ${treatmentPlan}` : ''].filter(Boolean).join('\n');
                    const splitNotes = doc.splitTextToSize(notesText, pageWidth - 28);
                    doc.text(splitNotes.slice(0, 6), 14, currentY + 14);
                    currentY += 30;
                }

                // Medical Disclaimer
                doc.setFontSize(7);
                doc.setTextColor(148, 163, 184);
                doc.text("DISCLAIMER: AI-generated findings are for clinical decision support only and do not replace professional medical diagnosis.", 14, 285);
                
                blob = doc.output('blob');
            }

            const url = window.URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `Report_${reportReq.patient_name}_${modality.replace(/ /g, "_")}.pdf`;
            document.body.appendChild(a);
            a.click();
            window.URL.revokeObjectURL(url);
            document.body.removeChild(a);

        } catch (error) {
            console.error("Report Error:", error);
            alert("Could not generate report. Please check scan details and try again.");
        } finally {
            setIsLoading(false);
        }
    };

    const handleValidation = async (status) => {
        if (status === null || status === undefined) return;
        if (!fileBlob) {
            alert("No scan file available to save.");
            return;
        }

        setAccepted(status);
        setIsSaving(true);

        try {
            if (currentDocId) {
                const docRef = doc(db, "cases", currentDocId);
                await updateDoc(docRef, { accepted: status, clinician_notes: doctorNotes });
                alert("Status Updated Successfully!");
            } else {
                const metadata = {
                    doctor_id: currentUser?.id || 'unknown',
                    doctor_name: currentUser?.doctor_name || 'Unknown',
                    hospital_name: currentUser?.hospital_name || 'Unknown',
                    report_type: location.state?.formData?.reportType || diseaseTypeToModality(diseaseType),
                    disease: diseaseType,
                    accepted: status,
                    clinician_notes: doctorNotes,
                    ai_prediction: analysisResult?.prediction || diseaseType,
                    ai_confidence: analysisResult?.confidence || smartConfidence || 0,
                    ai_insight: typeof aiInsight === 'object' ? JSON.stringify(aiInsight) : aiInsight,
                    treatment_plan: treatmentPlan
                };

                const result = await saveCaseToFirestore(
                    location.state?.formData?.name || 'Case',
                    metadata,
                    [fileBlob]
                );
                if (result?.id) {
                    setCurrentDocId(result.id);
                    alert("DATA STORED SUCCESSFULLY");
                }
            }
        } catch (error) {
            console.error("Validation Save Error:", error);
            alert("Failed to save data: " + error.message);
        } finally {
            setIsSaving(false);
        }
    };

    const handleGeneratePlan = async () => {
        setGeneratingPlan(true);
        try {
            // Figure out the current prediction Details
            const currentDetails = tumorDetails || drDetails || ecgDetails || pneumoniaDetails || skinDetails || analysisResult || smartResult;

            const req = {
                disease: location.state?.formData?.reportType || diseaseTypeToModality(diseaseType) || diseaseType,
                predicted_class: currentDetails?.prediction || diseaseType,
                confidence: currentDetails?.confidence || smartConfidence || 90.0,
                doctor_notes: doctorNotes
            };
            const response = await generateAITreatmentPlan(req);
            if (response.treatment_plan) {
                const cleanedPlan = String(response.treatment_plan)
                    .replace(/[*_`]+/g, '')
                    .replace(/^[\s>#-]+/gm, '')
                    .replace(/\n{3,}/g, '\n\n')
                    .trim();
                setTreatmentPlan(cleanedPlan);
            }
        } catch (error) {
            console.error("AI Plan Generation Error", error);
            alert(error?.message ? `Failed to generate AI Treatment Plan: ${error.message}` : "Failed to generate AI Treatment Plan.");
        } finally {
            setGeneratingPlan(false);
        }
    };

    const voiceContext = useVoice();
    const { registerHandler, unregisterHandler } = voiceContext || {
        registerHandler: () => { },
        unregisterHandler: () => { }
    };

    useEffect(() => {
        const handleAdvancedVoice = (action, value) => {
            console.log("AdvancedAnalysis Voice Command:", action, value);
            if (action === 'GENERATE_TREATMENT_PLAN') {
                handleGeneratePlan();
            } else if (action === 'SET_AGREEMENT') {
                setAccepted(value);
            } else if (action === 'RUN_ANALYSIS') {
                handleAnalyze();
            }
        };

        registerHandler(handleAdvancedVoice);
        return () => unregisterHandler();
    }, [registerHandler, unregisterHandler, fileBlob, analysisModeSetting, diseaseType]);

    // Initialize from Navigation State
    useEffect(() => {
        if (location.state) {
            if (location.state.image) setImageSrc(location.state.image);
            if (location.state.fileName) setFileName(location.state.fileName);

            if (location.state.fileData) {
                setFileBlob(location.state.fileData);

                // If ECG, start local parsing too
                if (diseaseType === 'ECG') {
                    processECGSignal(location.state.fileData);
                }

                // Only tumor keeps the smart auto-run flow.
                const autoRunTypes = ['Tumor'];
                if (autoRunTypes.includes(diseaseType)) {
                    // Slight delay to ensure UI renders first
                    setTimeout(() => {
                        handleSmartAnalysis(location.state.fileData, location.state.fileName);
                    }, 500);
                }
            }
        }
    }, [location.state, diseaseType]);

    // ... (validation logic) ...

    const renderValidationAndNotes = () => {
        if (!(showFilters || smartResult || tumorDetails || drDetails || ecgDetails || pneumoniaDetails || skinDetails || analysisResult)) return null;

        return (
            <>
                <div className="glass-panel" style={{ marginTop: '30px', padding: '20px' }}>
                <div className="section-label" style={{ marginBottom: '5px', color: 'var(--primary)', fontSize: '1.1rem', fontWeight: 'bold' }}>
                    👨‍⚕️ Clinician Review
                </div>
                <p style={{ color: '#94a3b8', fontSize: '0.9rem', marginBottom: '20px', lineHeight: '1.5' }}>
                    Use the AI output as a second-opinion aid and correlate it with clinical examination, dermoscopic features, patient history, and other relevant evidence.
                </p>

                <div style={{ marginBottom: '15px', color: '#e2e8f0', fontSize: '0.95rem' }}>
                    Clinical interpretation of this AI result:
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '15px', marginBottom: '20px' }}>
                    {[
                        "Agree with AI assessment",
                        "Partially agree",
                        "Needs further investigation",
                        "Disagree with AI assessment"
                    ].map(option => (
                        <button
                            key={option}
                            className={`btn-outline ${accepted === option ? 'active-accept' : ''}`}
                            style={{
                                borderColor: accepted === option ? 'var(--primary)' : 'rgba(255,255,255,0.1)',
                                color: accepted === option ? '#fff' : 'var(--text-secondary)',
                                backgroundColor: accepted === option ? 'rgba(0, 212, 255, 0.1)' : 'transparent',
                                display: 'flex', justifyContent: 'flex-start', alignItems: 'center', padding: '12px 15px',
                                textAlign: 'left', borderRadius: '8px', transition: 'all 0.2s ease'
                            }}
                            onClick={() => setAccepted(option)}
                        >
                            <div style={{
                                width: '18px', height: '18px', borderRadius: '50%',
                                border: `2px solid ${accepted === option ? 'var(--primary)' : '#64748b'}`,
                                marginRight: '10px', display: 'flex', alignItems: 'center', justifyContent: 'center'
                            }}>
                                {accepted === option && <div style={{ width: '10px', height: '10px', borderRadius: '50%', backgroundColor: 'var(--primary)' }} />}
                            </div>
                            {option}
                        </button>
                    ))}
                </div>

                {accepted && accepted !== "Agree with AI assessment" && (
                    <div style={{ marginTop: '20px', animation: 'fadeIn 0.3s ease-in-out' }}>
                        <div className="section-label" style={{ marginBottom: '10px' }}>Clinical Notes & Review</div>
                        <textarea
                            className="form-input"
                            rows="4"
                            placeholder="Detail your findings, required investigations, or reasons for disagreement..."
                            value={doctorNotes}
                            onChange={(e) => setDoctorNotes(e.target.value)}
                            style={{ width: '100%', resize: 'vertical', backgroundColor: 'rgba(0,0,0,0.2)', border: '1px solid rgba(255,255,255,0.1)' }}
                        ></textarea>

                        <div style={{ display: 'flex', gap: '15px', marginTop: '15px' }}>
                                <button
                                    className="btn-primary"
                                    style={{ flex: 1, backgroundColor: 'var(--primary)', color: '#000' }}
                                    onClick={() => !isSaving && handleValidation(accepted)}
                                    disabled={isSaving || !doctorNotes.trim()}
                                >
                                    {isSaving ? "Saving Review..." : "Save Clinical Review"}
                                </button>
                            </div>
                        </div>
                )}

                {accepted === "Agree with AI assessment" && (
                    <div style={{ marginTop: '15px', padding: '15px', backgroundColor: 'rgba(16, 185, 129, 0.1)', borderRadius: '8px', border: '1px solid rgba(16, 185, 129, 0.3)', color: '#10b981', display: 'flex', alignItems: 'center', gap: '10px' }}>
                        <Check size={20} /> Assessment agreed. No further review notes required.
                    </div>
                )}
            </div>

            <div className="glass-panel" style={{ marginTop: '20px', padding: '20px' }}>
                <div className="section-label" style={{ marginBottom: '10px', color: 'var(--primary)', fontSize: '1.1rem', fontWeight: 'bold' }}>
                    🤖 AI Treatment Plan
                </div>
                <p style={{ color: '#94a3b8', fontSize: '0.9rem', marginBottom: '15px', lineHeight: '1.5' }}>
                    Automatically generate an evidence-based clinical treatment plan based on the diagnostic findings.
                </p>
                
                <button
                    className="btn-outline"
                    style={{ width: '100%', borderColor: 'var(--primary)', color: 'var(--primary)', padding: '12px' }}
                    onClick={handleGeneratePlan}
                    disabled={generatingPlan}
                >
                    {generatingPlan ? "Generating Plan..." : "Generate AI Treatment Plan"}
                </button>

                {treatmentPlan && (
                    <div className="treatment-plan-result" style={{ marginTop: '20px', background: 'rgba(0, 0, 0, 0.2)', padding: '20px', borderRadius: '12px', border: '1px solid rgba(0, 212, 255, 0.2)' }}>
                        <div style={{ whiteSpace: 'pre-wrap', fontSize: '0.9rem', color: '#e2e8f0', lineHeight: '1.6' }}>
                            {treatmentPlan}
                        </div>
                        <div style={{ marginTop: '20px', paddingTop: '15px', borderTop: '1px solid rgba(255,255,255,0.05)', fontSize: '0.75rem', color: 'rgba(255,255,255,0.5)', display: 'flex', gap: '10px', alignItems: 'flex-start', background: 'rgba(255, 150, 0, 0.05)', padding: '15px', borderRadius: '8px', border: '1px solid rgba(255, 150, 0, 0.2)' }}>
                            <AlertCircle size={16} color="#ff9900" style={{ flexShrink: 0, marginTop: '2px' }} />
                            <div style={{ lineHeight: '1.5' }}>
                                <strong style={{ color: '#ff9900' }}>Medical AI Disclaimer:</strong> AI-generated findings and insights are provided for clinical decision support only and are not a definitive diagnosis or a substitute for professional medical judgment. Always verify AI findings with orthogonal projections, patient clinical presentation, and professional radiological review.
                            </div>
                        </div>
                    </div>
                )}
            </div>
        </>
    );
    };

    const renderAIInsights = () => {
        if (!aiInsight) return null;

        // Ensure we handle object format from backend
        const insights = typeof aiInsight === 'string' ? { "AI Summary": aiInsight } : aiInsight;

        return (
            <div className="glass-panel ai-insights-container" style={{
                marginTop: '24px',
                padding: '24px',
                borderLeft: '4px solid var(--primary)',
                background: 'linear-gradient(90deg, rgba(0, 212, 255, 0.08) 0%, rgba(0, 0, 0, 0.2) 100%)',
                boxShadow: '0 10px 30px -10px rgba(0,0,0,0.5)',
                borderRadius: '0 12px 12px 0'
            }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '20px' }}>
                    <div style={{ background: 'rgba(0, 212, 255, 0.15)', padding: '10px', borderRadius: '12px', display: 'flex' }}>
                        <Sparkles size={22} color="var(--primary)" />
                    </div>
                    <div>
                        <h3 style={{ margin: 0, fontSize: '1.2rem', letterSpacing: '0.5px', color: '#fff' }}>AI Clinical Insights</h3>
                        <p style={{ margin: 0, fontSize: '0.75rem', color: 'var(--primary)', opacity: 0.8 }}>Advanced Radiological Analysis Pipeline</p>
                    </div>
                    <div style={{ marginLeft: 'auto', display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                        <span style={{ padding: '4px 10px', background: 'rgba(0, 212, 255, 0.1)', borderRadius: '20px', fontSize: '0.65rem', color: 'var(--primary)', border: '1px solid rgba(0, 212, 255, 0.2)', fontWeight: 'bold', textTransform: 'uppercase' }}>
                            Llama 3.2 11B Vision
                        </span>
                        {insights.clinical_significance && (
                            <span style={{
                                padding: '4px 10px',
                                background: typeof insights.clinical_significance === 'string' && insights.clinical_significance.toLowerCase().includes('pathological')
                                    ? 'rgba(255, 77, 77, 0.15)'
                                    : 'rgba(0, 255, 136, 0.1)',
                                borderRadius: '20px',
                                fontSize: '0.65rem',
                                color: typeof insights.clinical_significance === 'string' && insights.clinical_significance.toLowerCase().includes('pathological')
                                    ? '#ff4d4d'
                                    : '#00ff88',
                                border: '1px solid currentColor',
                                fontWeight: 'bold',
                                textTransform: 'uppercase'
                            }}>
                                {typeof insights.clinical_significance === 'string' ? insights.clinical_significance.split(' ')[0] : 'Clinical'} Priority
                            </span>
                        )}
                    </div>
                </div>

                <div className="ai-insight-content">
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: '20px' }}>
                        {Object.entries(insights).map(([key, value]) => {
                            if (key === 'clinical_significance' && typeof value === 'string') return null;

                            const displayValue = typeof value === 'object'
                                ? (Array.isArray(value) ? value.join(', ') : JSON.stringify(value))
                                : String(value ?? '');

                            return (
                                <div key={key} className="insight-block" style={{ background: 'rgba(255,255,255,0.02)', padding: '15px', borderRadius: '10px', border: '1px solid rgba(255,255,255,0.05)' }}>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '10px' }}>
                                        <div style={{ width: '6px', height: '6px', borderRadius: '50%', background: 'var(--primary)' }}></div>
                                        <div style={{ fontSize: '0.7rem', color: 'var(--primary)', textTransform: 'uppercase', fontWeight: '800', letterSpacing: '0.5px' }}>{key.replace(/_/g, ' ')}</div>
                                    </div>
                                    <p style={{ margin: 0, fontSize: '0.95rem', color: 'rgba(255,255,255,0.92)', lineHeight: '1.6', fontWeight: '400' }}>{displayValue}</p>
                                </div>
                            );
                        })}
                    </div>
                </div>

                <div style={{ marginTop: '20px', paddingTop: '15px', borderTop: '1px solid rgba(255,255,255,0.05)', fontSize: '0.75rem', color: 'rgba(255,255,255,0.5)', display: 'flex', gap: '10px', alignItems: 'flex-start', background: 'rgba(255, 150, 0, 0.05)', padding: '15px', borderRadius: '8px', border: '1px solid rgba(255, 150, 0, 0.2)' }}>
                    <AlertCircle size={16} color="#ff9900" style={{ flexShrink: 0, marginTop: '2px' }} />
                    <div style={{ lineHeight: '1.5' }}>
                        <strong style={{ color: '#ff9900' }}>Medical AI Disclaimer:</strong> AI-generated findings and insights are provided for clinical decision support only and are not a definitive diagnosis or a substitute for professional medical judgment. Always verify AI findings with orthogonal projections, patient clinical presentation, and professional radiological review.
                    </div>
                </div>
            </div>
        );
    };

    // renderImageModal is now handled by the shared <MedicalImageModal /> component rendered at the bottom of the page.

    // RENDER LOGIC UPDATE
    // If tumorDetails exists, show specialized Tumor Dashboard instead of generic Grid
    if (tumorDetails) {
        return (
            <div className="advanced-page page-transition container">
                {/* Header & Controls Reuse */}
                <div className="advanced-header">
                    <div>
                        <h1 className="advanced-title"><span style={{ color: 'var(--primary)' }}>NeuroScan AI</span></h1>
                        <p className="advanced-subtitle">Brain Tumor Analysis</p>
                    </div>
                    <button className="btn-outline" onClick={() => navigate('/detect', { state: { formData: location.state?.formData } })}><ArrowLeft size={16} /> Back</button>
                </div>

                <div className="control-bar glass-panel">
                    <div className="control-group"><span className="file-status">{fileName}</span></div>
                    <div className="control-group right">
                        <button className="btn-primary small" onClick={handleDownloadReport} disabled={isLoading} style={{ background: 'var(--primary)', color: '#000' }}>
                            <FileDown size={16} style={{ marginRight: '5px' }} /> Download Report
                        </button>
                        <button className="btn-outline small" onClick={handleAnalyze} disabled={isLoading} style={{ marginLeft: '10px', borderColor: '#60a5fa', color: '#60a5fa' }}>
                            <Sliders size={16} style={{ marginRight: '5px' }} /> Standard Analysis
                        </button>
                    </div>
                </div>

                {/* Tumor Results */}
                <div className="tumor-dashboard" style={{ marginTop: '20px' }}>
                    {/* Metrics Banner */}
                    <div className="glass-panel" style={{ padding: '20px', marginBottom: '20px', display: 'flex', justifyContent: 'space-around', alignItems: 'center' }}>
                        <div style={{ textAlign: 'center' }}>
                            <div style={{ fontSize: '0.9rem', color: '#888' }}>Diagnosis</div>
                            <div style={{ fontSize: '1.5rem', fontWeight: 'bold', color: tumorDetails.tumor_found ? '#ff4d4d' : '#00ff88' }}>{tumorDetails.prediction}</div>
                        </div>
                        <div style={{ textAlign: 'center' }}>
                            <div style={{ fontSize: '0.9rem', color: '#888' }}>Confidence</div>
                            <div style={{ fontSize: '1.5rem', fontWeight: 'bold', color: 'var(--primary)' }}>{tumorDetails.confidence}%</div>
                        </div>
                        {tumorDetails.tumor_found && (
                            <>
                                <div style={{ textAlign: 'center' }}>
                                    <div style={{ fontSize: '0.9rem', color: '#888' }}>Size (px)</div>
                                    <div style={{ fontSize: '1.5rem', fontWeight: 'bold' }}>{tumorDetails.tumor_size_pixels}</div>
                                </div>
                                <div style={{ textAlign: 'center' }}>
                                    <div style={{ fontSize: '0.9rem', color: '#888' }}>Coverage</div>
                                    <div style={{ fontSize: '1.5rem', fontWeight: 'bold' }}>{tumorDetails.brain_coverage_percent}%</div>
                                </div>
                            </>
                        )}
                    </div>

                    {/* Image Grid */}
                    <div className="analysis-grid" style={{ gridTemplateColumns: 'repeat(3, 1fr)' }}>
                        {(() => {
                            // Extract just the Gallery URL images
                            const galleryImages = analysisResult?.visuals?.filter(v => v.url) || [];
                            
                            if (galleryImages.length >= 2) {
                                return (
                                    <>
                                        {/* 1. Original Image */}
                                        {galleryImages[0] && (
                                            <div className="filter-card glass-panel">
                                                <div className="filter-header">Original Image</div>
                                                <div className="filter-image-container image-zoom-trigger" onClick={() => openZoomModal(galleryImages[0].url, 'Original Image', tumorDetails.prediction)}>
                                                    <img src={galleryImages[0].url} className="filter-img" />
                                                    <div className="zoom-overlay-badge"><ZoomIn size={13} /> Click to zoom</div>
                                                </div>
                                            </div>
                                        )}
                                        {/* 2. AI Heatmap */}
                                        {galleryImages[2] && (
                                            <div className="filter-card glass-panel">
                                                <div className="filter-header">AI Heatmap</div>
                                                <div className="filter-image-container image-zoom-trigger" onClick={() => openZoomModal(galleryImages[2].url, 'AI Heatmap', 'Tumor activation map')}>
                                                    <img src={galleryImages[2].url} className="filter-img" />
                                                    <div className="zoom-overlay-badge"><ZoomIn size={13} /> Click to zoom</div>
                                                </div>
                                            </div>
                                        )}
                                        {/* 3. Focused Region */}
                                        {galleryImages[1] && (
                                            <div className="filter-card glass-panel">
                                                <div className="filter-header">Focused Region</div>
                                                <div className="filter-image-container image-zoom-trigger" onClick={() => openZoomModal(galleryImages[1].url, 'Focused Region', 'Extracted tumor area')}>
                                                    <img src={galleryImages[1].url} className="filter-img" style={{ objectFit: 'contain' }} />
                                                    <div className="zoom-overlay-badge"><ZoomIn size={13} /> Click to zoom</div>
                                                </div>
                                            </div>
                                        )}
                                    </>
                                );
                            }

                            // Fallback if gallery isn't formatted properly yet
                            return (
                                <>
                                    {tumorDetails.segmented_base64 && (
                                        <div className="filter-card glass-panel">
                                            <div className="filter-header">Segmentation Analysis</div>
                                            <div className="filter-image-container image-zoom-trigger" onClick={() => openZoomModal(`data:image/png;base64,${tumorDetails.segmented_base64}`, 'Segmentation Analysis', tumorDetails.prediction)}>
                                                <img src={`data:image/png;base64,${tumorDetails.segmented_base64}`} className="filter-img" />
                                                <div className="zoom-overlay-badge"><ZoomIn size={13} /> Click to zoom</div>
                                            </div>
                                        </div>
                                    )}
                                    {(tumorDetails.heatmap_base64 || (analysisResult?.visuals && analysisResult.visuals.length > 0)) && (
                                        <div className="filter-card glass-panel">
                                            <div className="filter-header">AI Heatmap</div>
                                            <div className="filter-image-container image-zoom-trigger" onClick={() => {
                                                const src = tumorDetails.heatmap_base64 ? `data:image/png;base64,${tumorDetails.heatmap_base64}` : resultVisualToDataUrl(analysisResult.visuals.find(v => v.url) || analysisResult.visuals[analysisResult.visuals.length - 1]);
                                                openZoomModal(src, 'AI Heatmap', 'Tumor activation map');
                                            }}>
                                                <img src={tumorDetails.heatmap_base64 ? `data:image/png;base64,${tumorDetails.heatmap_base64}` : resultVisualToDataUrl(analysisResult.visuals.find(v => v.url) || analysisResult.visuals[analysisResult.visuals.length - 1])} className="filter-img" />
                                                <div className="zoom-overlay-badge"><ZoomIn size={13} /> Click to zoom</div>
                                            </div>
                                        </div>
                                    )}
                                </>
                            );
                        })()}
                    </div>
                </div>
                {renderAIInsights()}
                {renderValidationAndNotes()}
                {<MedicalImageModal zoomedImage={zoomedImage} onClose={closeZoomModal} />}
            </div>
        );
    }

    // RENDER LOGIC: DR DASHBOARD
    if (drDetails) {
        return (
            <div className="advanced-page page-transition container">
                <div className="advanced-header">
                    <div>
                        <h1 className="advanced-title"><span style={{ color: 'var(--primary)' }}>NeuroScan AI</span></h1>
                        <p className="advanced-subtitle">Retinopathy Analysis</p>
                    </div>
                    <button className="btn-outline" onClick={() => navigate('/detect', { state: { formData: location.state?.formData } })}><ArrowLeft size={16} /> Back</button>
                </div>

                <div className="control-bar glass-panel">
                    <div className="control-group"><span className="file-status">{fileName}</span></div>
                    <div className="control-group right">
                        <button className="btn-primary small" onClick={handleDownloadReport} disabled={isLoading} style={{ background: 'var(--primary)', color: '#000' }}>
                            <FileDown size={16} style={{ marginRight: '5px' }} /> Download Report
                        </button>
                        <button className="btn-outline small" onClick={handleAnalyze} disabled={isLoading} style={{ marginLeft: '10px', borderColor: 'var(--primary)', color: 'var(--primary)' }}>
                            <Sliders size={16} style={{ marginRight: '5px' }} /> Re-Run Analysis
                        </button>
                    </div>
                </div>

                <div className="tumor-dashboard" style={{ marginTop: '20px' }}>
                    {/* Metrics Banner */}
                    <div className="glass-panel" style={{ padding: '20px', marginBottom: '20px', display: 'flex', justifyContent: 'space-around', alignItems: 'center' }}>
                        <div style={{ textAlign: 'center' }}>
                            <div style={{ fontSize: '0.9rem', color: '#888' }}>Diagnosis</div>
                            <div style={{ fontSize: '1.5rem', fontWeight: 'bold', color: drDetails.is_no_dr ? '#00ff88' : '#ff4d4d' }}>{drDetails.prediction}</div>
                        </div>
                        <div style={{ textAlign: 'center' }}>
                            <div style={{ fontSize: '0.9rem', color: '#888' }}>Confidence</div>
                            <div style={{ fontSize: '1.5rem', fontWeight: 'bold', color: 'var(--primary)' }}>{drDetails.confidence}%</div>
                        </div>
                        <div style={{ textAlign: 'center' }}>
                            <div style={{ fontSize: '0.9rem', color: '#888' }}>Affected Area</div>
                            <div style={{ fontSize: '1.5rem', fontWeight: 'bold' }}>{drDetails.affected_percent}%</div>
                        </div>
                    </div>

                    {/* Severity Insight Banner */}
                    {drDetails.severity_insight && (
                        <div className="glass-panel" style={{ padding: '15px', marginBottom: '20px', textAlign: 'center', background: 'rgba(255, 77, 77, 0.1)', border: '1px solid rgba(255, 77, 77, 0.3)' }}>
                            <span style={{ color: '#aaa', marginRight: '10px', fontWeight: 'bold' }}>CLINICAL INSIGHT:</span>
                            <span style={{ color: '#fff', fontSize: '1.1rem' }}>
                                {typeof drDetails.severity_insight === 'object'
                                    ? (drDetails.severity_insight?.interpretations || drDetails.severity_insight?.clinical_significance || drDetails.severity_insight?.findings || JSON.stringify(drDetails.severity_insight))
                                    : String(drDetails.severity_insight)}
                            </span>
                        </div>
                    )}

                    {/* Image Grid — uses Gallery images from API */}
                    <div className="analysis-grid" style={{ gridTemplateColumns: 'repeat(3, 1fr)' }}>
                        {(() => {
                            const galleryImages = analysisResult?.visuals || [];
                            const drLabels = ['Original', 'Retinal Vessels', 'Lesion Analysis'];
                            const drDescs = ['Unprocessed fundus photograph', 'Blood vessel segmentation overlay', 'Microaneurysms, hemorrhages and exudates'];
                            return drLabels.map((label, idx) => {
                                const visual = galleryImages[idx];
                                const imgSrc = visual?.url || (idx === 0 ? imageSrc : null);
                                if (!imgSrc) return null;
                                return (
                                    <div key={idx} className="filter-card glass-panel">
                                        <div className="filter-header">{label}</div>
                                        <div
                                            className="filter-image-container image-zoom-trigger"
                                            onClick={() => openZoomModal(imgSrc, label, drDescs[idx])}
                                        >
                                            <img src={imgSrc} className="filter-img" />
                                            <div className="zoom-overlay-badge"><ZoomIn size={13} /> Click to zoom</div>
                                        </div>
                                    </div>
                                );
                            });
                        })()}
                    </div>
                </div>
                {renderAIInsights()}
                {renderValidationAndNotes()}
                {<MedicalImageModal zoomedImage={zoomedImage} onClose={closeZoomModal} />}
            </div>
        );
    }

    // RENDER LOGIC: ECG DASHBOARD (CardiacScan AI)
    if (ecgDetails) {
        const clinical = getClinicalDetails(ecgDetails.prediction);

        return (
            <div className="advanced-page page-transition container">
                <div className="advanced-header">
                    <div>
                        <h1 className="advanced-title"><span style={{ color: clinical.color }}>CardiacScan AI</span></h1>
                        <p className="advanced-subtitle">Advanced Clinical ECG Analysis</p>
                    </div>
                    <button className="btn-outline" onClick={() => navigate('/detect', { state: { formData: location.state?.formData } })}><ArrowLeft size={16} /> Back</button>
                </div>

                <div className="control-bar glass-panel">
                    <div className="control-group"><span className="file-status">{fileName}</span></div>
                    <div className="control-group right">
                        <button className="btn-primary small" onClick={handleDownloadReport} disabled={isLoading} style={{ background: clinical.color, color: '#000' }}>
                            <FileDown size={16} style={{ marginRight: '5px' }} /> Download Report
                        </button>
                        <button className="btn-outline small" onClick={handleAnalyze} disabled={isLoading} style={{ marginLeft: '10px', borderColor: clinical.color, color: clinical.color }}>
                            <Sliders size={16} style={{ marginRight: '5px' }} /> Re-Run Analysis
                        </button>
                    </div>
                </div>

                <div className="ecg-dashboard" style={{ marginTop: '20px' }}>

                    {/* Primary Medical Metrics Row */}
                    <div className="metrics-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '15px', marginBottom: '20px' }}>
                        <div className="glass-panel" style={{ padding: '15px', textAlign: 'center' }}>
                            <div style={{ fontSize: '0.8rem', color: '#888', textTransform: 'uppercase' }}>Diagnosis</div>
                            <div style={{ fontSize: '1.1rem', fontWeight: 'bold', color: clinical.color, marginTop: '5px' }}>{clinical.diagnosis}</div>
                        </div>
                        <div className="glass-panel" style={{ padding: '15px', textAlign: 'center' }}>
                            <div style={{ fontSize: '0.8rem', color: '#888', textTransform: 'uppercase' }}>Clinical Risk</div>
                            <div style={{ fontSize: '1.2rem', fontWeight: 'bold', color: clinical.color, marginTop: '5px' }}>{clinical.risk} Risk</div>
                        </div>
                        <div className="glass-panel" style={{ padding: '15px', textAlign: 'center' }}>
                            <div style={{ fontSize: '0.8rem', color: '#888', textTransform: 'uppercase' }}>AI Confidence</div>
                            <div style={{ fontSize: '1.2rem', fontWeight: 'bold', color: '#fff', marginTop: '5px' }}>{ecgDetails.confidence}%</div>
                        </div>
                        <div className="glass-panel" style={{ padding: '15px', textAlign: 'center' }}>
                            <div style={{ fontSize: '0.8rem', color: '#888', textTransform: 'uppercase' }}>Signal Status</div>
                            <div style={{ fontSize: '1.1rem', fontWeight: 'bold', color: signalStatus === 'Processed' ? '#00ff88' : '#ff4d4d', marginTop: '5px' }}>{signalStatus}</div>
                        </div>
                    </div>

                    {/* 1. Original ECG Image Strip - Placed FIRST as requested */}
                    {imageSrc && !fileName.endsWith('.csv') && !fileName.endsWith('.txt') && !fileName.endsWith('.dat') && (
                        <div className="glass-panel" style={{ padding: '20px', marginBottom: '20px', borderRadius: '14px' }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '14px' }}>
                                <div className="filter-header" style={{ color: clinical.color, display: 'flex', alignItems: 'center', gap: '8px' }}>
                                    <ImageIcon size={18} style={{ color: clinical.color }} /> Original ECG Image Strip
                                </div>
                                <div style={{ color: '#888', fontSize: '0.8rem' }}>File: {fileName}</div>
                            </div>
                            <div
                                className="image-zoom-trigger"
                                onClick={() => openZoomModal(imageSrc, 'Original ECG Image Strip', `${clinical.diagnosis} • ${ecgDetails.confidence}% Confidence`)}
                                style={{
                                    display: 'flex',
                                    justifyContent: 'center',
                                    alignItems: 'center',
                                    background: 'rgba(0, 0, 0, 0.4)',
                                    borderRadius: '8px',
                                    padding: '12px',
                                    maxHeight: '380px',
                                    cursor: 'pointer'
                                }}
                            >
                                <img
                                    src={imageSrc}
                                    alt="Original ECG Record"
                                    style={{
                                        maxWidth: '100%',
                                        maxHeight: '350px',
                                        objectFit: 'contain',
                                        display: 'block',
                                        borderRadius: '6px'
                                    }}
                                />
                                <div className="zoom-overlay-badge"><ZoomIn size={13} /> Click to zoom</div>
                            </div>
                        </div>
                    )}

                    {/* 2. ECG Waveform Visualization - Placed AFTER original image */}
                    {waveformData.length > 0 && (
                        <div ref={ecgChartRef} className="glass-panel" style={{ padding: '20px', marginBottom: '20px', background: 'rgba(0,0,0,0.4)', minHeight: '350px' }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '15px' }}>
                                <div className="filter-header" style={{ color: clinical.color, display: 'flex', alignItems: 'center', gap: '8px' }}>
                                    <Heart size={18} className="pulse-icon" style={{ color: clinical.color }} /> Waveform Analysis (Amplitude vs Time)
                                </div>
                                <div style={{ color: '#666', fontSize: '0.8rem' }}>Total Samples: {totalSamples} | Type: {fileName.split('.').pop().toUpperCase()}</div>
                            </div>

                            <ResponsiveContainer width="100%" height={280}>
                                <LineChart data={waveformData}>
                                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.1)" vertical={false} />
                                    <XAxis dataKey="time" hide />
                                    <YAxis domain={['auto', 'auto']} hide />
                                    <Tooltip
                                        contentStyle={{ background: '#111', border: '1px solid #333', borderRadius: '8px', color: '#fff' }}
                                        itemStyle={{ color: clinical.color }}
                                        labelStyle={{ display: 'none' }}
                                    />
                                    <Line
                                        type="monotone"
                                        dataKey="amplitude"
                                        stroke="#00FFA3"
                                        strokeWidth={2}
                                        dot={false}
                                        isAnimationActive={true}
                                        className="ecg-line-glow"
                                    />
                                </LineChart>
                            </ResponsiveContainer>
                        </div>
                    )}

                    {/* Structured Clinical Report */}
                    <div className="report-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '15px' }}>
                        <div className="glass-panel" style={{ padding: '20px', borderLeft: `4px solid ${clinical.color}` }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '10px', color: '#888', fontSize: '0.9rem' }}>
                                <Info size={16} /> CLINICAL MEANING
                            </div>
                            <p style={{ color: '#fff', fontSize: '1.1rem', margin: 0, lineHeight: '1.6' }}>{clinical.meaning}</p>
                        </div>
                        <div className="glass-panel" style={{ padding: '20px', borderLeft: `4px solid #00d4ff` }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '10px', color: '#888', fontSize: '0.9rem' }}>
                                <AlertCircle size={16} /> RECOMMENDATION
                            </div>
                            <p style={{ color: '#fff', fontSize: '1.1rem', margin: 0, lineHeight: '1.6' }}>{clinical.recommendation}</p>
                        </div>
                    </div>
                </div>
                {renderAIInsights()}
                {renderValidationAndNotes()}
                {<MedicalImageModal zoomedImage={zoomedImage} onClose={closeZoomModal} />}
            </div>
        );
    }

    // Default Return (Fracture Mode)
    return (
        <div className="advanced-page page-transition container">
            {/* ... existing generic JSX ... */}
            {/* We will splice this correctly in the file using context */}
            <div className="advanced-header">
                <div>
                    <h1 className="advanced-title">
                        <span style={{ color: 'var(--primary)' }}>
                            {diseaseType === 'Tumor' ? 'NeuroScan AI' :
                                diseaseType === 'Diabetic Retinopathy Scan' ? 'RetinaScan AI' :
                                    diseaseType === 'ECG' ? 'CardiacScan AI' :
                                        diseaseType === 'Pneumonia' ? 'PulmoScan AI' :
                                            diseaseType === 'Skin Lesion' ? 'DermScan AI' :
                                                'Fracture Detection AI'}
                        </span>
                    </h1>
                    {/* ... rest of original render ... */}
                    <p className="advanced-subtitle">
                        {diseaseType === 'Tumor' ? 'Brain Tumor Analysis' :
                            diseaseType === 'Diabetic Retinopathy Scan' ? 'Retinopathy Analysis' :
                                diseaseType === 'ECG' ? 'Heart Rhythm Analysis' :
                                    diseaseType === 'Pneumonia' ? 'Pulmonary Tissue Analysis' :
                                        diseaseType === 'Skin Lesion' ? 'Dermatoscopic Analysis' :
                                            'Advanced Analysis'}
                    </p>
                </div>
                <button className="btn-outline" onClick={() => navigate('/detect', { state: { formData: location.state?.formData } })}>
                    <ArrowLeft size={16} /> Back to Detect
                </button>
            </div>

            {/* Main Control Bar */}
            <div className="control-bar glass-panel">
                <div className="control-group">
                    <span className="file-status" style={{ marginLeft: 0 }}>{fileName}</span>
                </div>

                <div className="control-group right">
                    <button className="btn-primary small" onClick={handleDownloadReport} disabled={isLoading} style={{ background: 'var(--primary)', color: '#000' }}>
                        <FileDown size={16} style={{ marginRight: '5px' }} /> Download Report
                    </button>
                    <button
                        className="btn-primary small"
                        onClick={() => {
                            setAnalysisModeSetting('standard');
                            handleAnalyze('standard');
                        }}
                        disabled={isLoading}
                        style={{ marginLeft: '10px' }}
                    >
                        {isLoading ? "Processing..." : "Analyze"}
                    </button>
                    {(diseaseType === 'Skin Lesion') && (
                        <button
                            className={analysisModeSetting === 'advanced' ? 'btn-primary small' : 'btn-outline small'}
                            onClick={() => {
                                const newMode = analysisModeSetting === 'advanced' ? 'standard' : 'advanced';
                                setAnalysisModeSetting(newMode);
                                if (fileBlob) {
                                    handleAnalyze(newMode);
                                }
                            }}
                            disabled={isLoading}
                            style={{
                                marginLeft: '10px',
                                borderColor: '#a855f7',
                                color: analysisModeSetting === 'advanced' ? '#fff' : '#a855f7',
                                background: analysisModeSetting === 'advanced' ? 'linear-gradient(135deg, #7c3aed, #a855f7)' : 'transparent'
                            }}
                        >
                            <Sliders size={16} style={{ marginRight: '5px' }} />
                            {analysisModeSetting === 'advanced' ? '✓ Advanced (LIME Active)' : '⚙ Advanced Analysis'}
                        </button>
                    )}
                    {diseaseType === 'Fracture' && (
                        <button className="btn-outline small" onClick={() => handleSmartAnalysis()} disabled={isLoading} style={{ marginLeft: '10px', borderColor: 'var(--primary)', color: 'var(--primary)' }}>
                            <Sparkles size={16} style={{ marginRight: '5px' }} /> Smart Auto Detection
                        </button>
                    )}
                </div>
            </div>

            {/* Smart Detection Result Section - Only for non-ECG */}
            {activeAnalysisMode === 'smart' && smartResult && diseaseType !== 'ECG' && (
                <div className="glass-panel" style={{ marginBottom: '20px', padding: '20px', border: '1px solid var(--primary)' }}>
                    <div className="filter-header" style={{ color: 'var(--primary)', display: 'flex', alignItems: 'center', gap: '10px' }}>
                        <Sparkles size={20} /> Smart AI Detection Result {smartConfidence && `(${smartConfidence}% Confidence)`}
                    </div>
                    {diseaseType === 'Fracture' && analysisResult?.details?.method_used && (
                        <div style={{ marginTop: '8px', color: '#94a3b8', fontSize: '0.85rem' }}>
                            Optimal Variant Selected: <strong style={{ color: '#38bdf8' }}>{analysisResult.details.method_used}</strong> • Smart Heuristic: <span style={{ color: '#cbd5e1' }}>Confidence + Canny Edge Density (5%)</span>
                            {analysisResult.details.detection_count !== undefined && (
                                <span style={{ marginLeft: '10px', color: '#34d399', fontWeight: 600 }}>• {analysisResult.details.detection_count} Region(s) Localized</span>
                            )}
                        </div>
                    )}
                    <div style={{ display: 'flex', justifyContent: 'center', marginTop: '15px', marginBottom: '15px' }}>
                        <div
                            className="image-zoom-trigger"
                            onClick={() => openZoomModal(smartResult, 'Smart AI Detection Result', smartConfidence ? `${smartConfidence}% Confidence` : 'Automated lesion identification')}
                            style={{ maxWidth: '100%', maxHeight: '400px', display: 'inline-block' }}
                        >
                            <img src={smartResult} alt="Smart Detection" style={{ maxWidth: '100%', maxHeight: '400px', display: 'block', borderRadius: '8px' }} />
                            <div className="zoom-overlay-badge"><ZoomIn size={13} /> Click to zoom</div>
                        </div>
                    </div>
                    {renderAIInsights()}
                </div>
            )}

            {activeAnalysisMode === 'analyze' && diseaseType === 'Tumor' && analysisResult && (
                <div className="glass-panel" style={{ marginBottom: '20px', padding: '20px' }}>
                    <div className="filter-header" style={{ color: 'var(--primary)', display: 'flex', alignItems: 'center', gap: '10px' }}>
                        <Sliders size={20} /> NeuroScan AI Analysis {analysisResult.confidence ? `(${Math.round(analysisResult.confidence * 1000) / 10}% Confidence)` : ''}
                    </div>
                    <div style={{ color: '#cbd5e1', marginTop: '10px', marginBottom: '16px' }}>
                        Prediction: <strong>{analysisResult.prediction}</strong>
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '20px', marginBottom: '24px' }}>
                        {/* Original uploaded image */}
                        {(() => {
                            return (
                                <div className="glass-panel" style={{ padding: '16px', borderRadius: '12px' }}>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '8px' }}>
                                        <span style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: '28px', height: '28px', borderRadius: '50%', background: 'linear-gradient(135deg, #0ea5e9, #06b6d4)', color: '#fff', fontWeight: 'bold', fontSize: '0.85rem', flexShrink: 0 }}>1</span>
                                        <div>
                                            <div style={{ color: '#fff', fontWeight: 'bold', fontSize: '1rem' }}>Original MRI</div>
                                            <div style={{ color: '#94a3b8', fontSize: '0.8rem' }}>Unprocessed brain scan as uploaded</div>
                                        </div>
                                    </div>
                                    <div
                                        className="image-zoom-trigger"
                                        onClick={() => openZoomModal(imageSrc, 'Original MRI', 'Unprocessed brain scan as uploaded')}
                                        style={{ marginBottom: '10px' }}
                                    >
                                        <img src={imageSrc} alt="Original MRI" style={{ width: '100%', display: 'block', borderRadius: '8px' }} />
                                        <div className="zoom-overlay-badge"><ZoomIn size={13} /> Click to zoom</div>
                                    </div>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px', color: '#64748b', fontSize: '0.8rem' }}>
                                        <ImageIcon size={14} />
                                        <span>Baseline reference for all AI overlays.</span>
                                    </div>
                                </div>
                            );
                        })()}
                        {/* API Gallery visuals — dynamically render all images after original */}
                        {(analysisResult.visuals || []).map((visual, idx) => {
                            if (!visual?.url) return null;
                            const defaultLabels = ['Focused Region', 'AI Heatmap', 'Segmentation'];
                            const label = visual.label || defaultLabels[idx] || `Visualization ${idx + 1}`;
                            const meta = { title: label, desc: 'AI-generated visualization', footer: 'Highlights areas of interest detected by the model.' };
                            return (
                                <div key={idx} className="glass-panel" style={{ padding: '16px', borderRadius: '12px' }}>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '8px' }}>
                                        <span style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: '28px', height: '28px', borderRadius: '50%', background: 'linear-gradient(135deg, #0ea5e9, #06b6d4)', color: '#fff', fontWeight: 'bold', fontSize: '0.85rem', flexShrink: 0 }}>{idx + 2}</span>
                                        <div>
                                            <div style={{ color: '#fff', fontWeight: 'bold', fontSize: '1rem' }}>{meta.title}</div>
                                            <div style={{ color: '#94a3b8', fontSize: '0.8rem' }}>{meta.desc}</div>
                                        </div>
                                    </div>
                                    <div
                                        className="image-zoom-trigger"
                                        onClick={() => openZoomModal(visual.url, meta.title, meta.desc)}
                                        style={{ marginBottom: '10px' }}
                                    >
                                        <img src={visual.url} alt={meta.title} style={{ width: '100%', display: 'block', borderRadius: '8px' }} />
                                        <div className="zoom-overlay-badge"><ZoomIn size={13} /> Click to zoom</div>
                                    </div>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px', color: '#64748b', fontSize: '0.8rem' }}>
                                        <Activity size={14} />
                                        <span>{meta.footer}</span>
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                </div>
            )}

            {activeAnalysisMode === 'analyze' && analysisResult && diseaseType === 'Pneumonia' && (
                <div className="glass-panel" style={{ marginBottom: '20px', padding: '20px' }}>
                    <div className="filter-header" style={{ color: 'var(--primary)', display: 'flex', alignItems: 'center', gap: '10px' }}>
                        <Sliders size={20} /> PulmoScan AI Analysis {analysisResult.confidence ? `(${Math.round(analysisResult.confidence * 1000) / 10}% Confidence)` : ''}
                    </div>

                    {/* Image Grid — 2 columns, rich cards */}
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '20px', marginTop: '20px', marginBottom: '24px' }}>
                        {/* 1. Original Image */}
                        {(() => {
                            const meta = CARD_META['original_xray'];
                            return (
                                <div className="glass-panel" style={{ padding: '16px', borderRadius: '12px' }}>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '8px' }}>
                                        <span style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: '28px', height: '28px', borderRadius: '50%', background: 'linear-gradient(135deg, #0ea5e9, #06b6d4)', color: '#fff', fontWeight: 'bold', fontSize: '0.85rem', flexShrink: 0 }}>1</span>
                                        <div>
                                            <div style={{ color: '#fff', fontWeight: 'bold', fontSize: '1rem' }}>{meta.title}</div>
                                            <div style={{ color: '#94a3b8', fontSize: '0.8rem' }}>{meta.desc}</div>
                                        </div>
                                    </div>
                                    <div
                                        className="image-zoom-trigger"
                                        onClick={() => openZoomModal(imageSrc, meta.title, meta.desc)}
                                        style={{ marginBottom: '10px' }}
                                    >
                                        <img src={imageSrc} alt={meta.title} style={{ width: '100%', display: 'block', borderRadius: '8px' }} />
                                        <div className="zoom-overlay-badge"><ZoomIn size={13} /> Click to zoom</div>
                                    </div>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px', color: '#64748b', fontSize: '0.8rem' }}>
                                        <ImageIcon size={14} />
                                        <span>{meta.footer}</span>
                                    </div>
                                </div>
                            );
                        })()}

                        {/* Map XAI images from Gallery by index (Gallery order: Original, GradCAM++, LayerCAM, EigenCAM) */}
                        {(() => {
                            const galleryImages = analysisResult?.visuals || [];
                            const lungXaiKeys = ['gradcam_plus_plus', 'layer_cam', 'eigen_cam'];
                            const lungXaiLabels = ['Grad-CAM++ Overlay', 'LayerCAM Overlay', 'EigenCAM Overlay'];
                            return lungXaiKeys.map((key, idx) => {
                                // Gallery[0] = original, Gallery[1] = gradcam, Gallery[2] = layercam, Gallery[3] = eigencam
                                const visual = galleryImages[idx + 1];
                                if (!visual?.url) return null;
                                const meta = CARD_META[key] || { title: lungXaiLabels[idx], desc: 'AI-generated saliency overlay', footer: 'Highlights regions driving the model prediction.' };
                                return (
                                    <div key={key} className="glass-panel" style={{ padding: '16px', borderRadius: '12px' }}>
                                        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '8px' }}>
                                            <span style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: '28px', height: '28px', borderRadius: '50%', background: 'linear-gradient(135deg, #0ea5e9, #06b6d4)', color: '#fff', fontWeight: 'bold', fontSize: '0.85rem', flexShrink: 0 }}>{idx + 2}</span>
                                            <div>
                                                <div style={{ color: '#fff', fontWeight: 'bold', fontSize: '1rem' }}>{meta.title}</div>
                                                <div style={{ color: '#94a3b8', fontSize: '0.8rem' }}>{meta.desc}</div>
                                            </div>
                                        </div>
                                        <div
                                            className="image-zoom-trigger"
                                            onClick={() => openZoomModal(visual.url, meta.title, meta.desc)}
                                            style={{ marginBottom: '10px' }}
                                        >
                                            <img src={visual.url} alt={meta.title} style={{ width: '100%', display: 'block', borderRadius: '8px' }} />
                                            <div className="zoom-overlay-badge"><ZoomIn size={13} /> Click to zoom</div>
                                        </div>
                                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', color: '#64748b', fontSize: '0.8rem' }}>
                                            <Activity size={14} />
                                            <span>{meta.footer}</span>
                                        </div>
                                    </div>
                                );
                            });
                        })()}
                    </div>

                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '20px' }}>
                        <div className="glass-panel" style={{ padding: '15px' }}>
                            <h3 style={{ color: 'var(--primary)', fontSize: '1rem', marginTop: 0 }}>Model Prediction Distribution</h3>
                            <div style={{ marginTop: '15px' }}>
                                {(analysisResult.probabilities || []).map((prob, idx) => (
                                    <div key={idx} style={{ marginBottom: '10px' }}>
                                        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.9rem', marginBottom: '4px', fontWeight: prob.label === analysisResult.prediction ? 'bold' : 'normal', color: prob.label === analysisResult.prediction ? '#fff' : '#cbd5e1' }}>
                                            <span>{prob.label}</span>
                                            <span>{(prob.score * 100).toFixed(1)}%</span>
                                        </div>
                                        <div style={{ width: '100%', height: '8px', backgroundColor: 'rgba(255,255,255,0.1)', borderRadius: '4px', overflow: 'hidden' }}>
                                            <div style={{ width: `${prob.score * 100}%`, height: '100%', backgroundColor: prob.label === analysisResult.prediction ? 'var(--primary)' : '#64748b' }} />
                                        </div>
                                    </div>
                                ))}
                            </div>
                        </div>

                        <div className="glass-panel" style={{ padding: '15px' }}>
                            <h3 style={{ color: 'var(--primary)', fontSize: '1rem', marginTop: 0 }}>Explainability Metrics</h3>
                            {analysisResult.details?.saliency_stats && (() => {
                                const stats = analysisResult.details.saliency_stats;
                                const entries = [
                                    { label: 'Grad-CAM++ Salient Area', value: stats.gradcam_salient_area_pct },
                                    { label: 'LayerCAM Salient Area', value: stats.layercam_salient_area_pct },
                                    { label: 'EigenCAM Salient Area', value: stats.eigencam_salient_area_pct },
                                ].filter(e => e.value !== undefined && e.value !== null);
                                return (
                                    <div style={{ marginTop: '15px' }}>
                                        {entries.map((entry, idx) => (
                                            <div key={idx} style={{ marginBottom: '12px' }}>
                                                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.9rem', marginBottom: '4px' }}>
                                                    <span style={{ color: '#cbd5e1' }}>{entry.label}</span>
                                                    <span style={{ color: '#fff', fontWeight: 'bold' }}>{entry.value}%</span>
                                                </div>
                                                <div style={{ width: '100%', height: '8px', backgroundColor: 'rgba(255,255,255,0.1)', borderRadius: '4px', overflow: 'hidden' }}>
                                                    <div style={{ width: `${Math.min(entry.value, 100)}%`, height: '100%', backgroundColor: '#10b981', borderRadius: '4px' }} />
                                                </div>
                                            </div>
                                        ))}
                                    </div>
                                );
                            })()}

                            {analysisResult.details?.explanation_agreement_pct !== undefined && analysisResult.details.explanation_agreement_pct !== null && (
                                <div style={{ marginTop: '8px' }}>
                                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.9rem', marginBottom: '4px' }}>
                                        <span style={{ color: '#cbd5e1' }}>XAI Method Agreement (IoU)</span>
                                        <span style={{ color: '#fff', fontWeight: 'bold' }}>{analysisResult.details.explanation_agreement_pct}%</span>
                                    </div>
                                    <div style={{ width: '100%', height: '8px', backgroundColor: 'rgba(255,255,255,0.1)', borderRadius: '4px', overflow: 'hidden' }}>
                                        <div style={{ width: `${Math.min(analysisResult.details.explanation_agreement_pct, 100)}%`, height: '100%', backgroundColor: '#0ea5e9', borderRadius: '4px' }} />
                                    </div>
                                </div>
                            )}
                        </div>
                    </div>

                    {analysisResult.details?.image_quality?.warnings?.length > 0 && (
                        <div className="glass-panel" style={{ marginTop: '20px', padding: '15px', borderLeft: '4px solid #f59e0b', backgroundColor: 'rgba(245, 158, 11, 0.05)' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: '#f59e0b', marginBottom: '10px', fontWeight: 'bold' }}>
                                <AlertCircle size={18} /> Image Quality Warnings
                            </div>
                            <ul style={{ margin: 0, paddingLeft: '20px', color: '#cbd5e1', fontSize: '0.9rem' }}>
                                {analysisResult.details.image_quality.warnings.map((warning, idx) => (
                                    <li key={idx}>{warning}</li>
                                ))}
                            </ul>
                        </div>
                    )}

                    {analysisResult.details?.interpretation && (
                        <div className="glass-panel" style={{ marginTop: '20px', padding: '15px', borderLeft: '4px solid #10b981', backgroundColor: 'rgba(16, 185, 129, 0.05)' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: '#10b981', marginBottom: '10px', fontWeight: 'bold' }}>
                                <Info size={18} /> AI Interpretation
                            </div>
                            <p style={{ color: '#cbd5e1', margin: 0, lineHeight: '1.5', fontSize: '0.95rem' }}>
                                {analysisResult.details.interpretation}
                            </p>
                        </div>
                    )}
                </div>
            )}

            {activeAnalysisMode === 'analyze' && analysisResult && diseaseType === 'Skin Lesion' && (
                <div className="glass-panel" style={{ marginBottom: '20px', padding: '20px' }}>
                    <div className="filter-header" style={{ color: 'var(--primary)', display: 'flex', alignItems: 'center', gap: '10px' }}>
                        <Sliders size={20} /> DermScan AI Analysis {analysisResult.confidence ? `(${Math.round(analysisResult.confidence * 1000) / 10}% Confidence)` : ''}
                    </div>

                    {/* Primary Image Grid — 4 images when Analyze is clicked:
                        1. Original Lesion
                        2. Grad-CAM++
                        3. EigenCAM
                        4. Lesion Geometry
                    */}
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '20px', marginTop: '20px', marginBottom: '24px' }}>
                        {/* 1. Original Image */}
                        {(() => {
                            const meta = CARD_META['original_lesion'];
                            return (
                                <div className="glass-panel" style={{ padding: '16px', borderRadius: '12px' }}>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '8px' }}>
                                        <span style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: '28px', height: '28px', borderRadius: '50%', background: 'linear-gradient(135deg, #0ea5e9, #06b6d4)', color: '#fff', fontWeight: 'bold', fontSize: '0.85rem', flexShrink: 0 }}>1</span>
                                        <div>
                                            <div style={{ color: '#fff', fontWeight: 'bold', fontSize: '1rem' }}>{meta.title}</div>
                                            <div style={{ color: '#94a3b8', fontSize: '0.8rem' }}>{meta.desc}</div>
                                        </div>
                                    </div>
                                    <div
                                        className="image-zoom-trigger"
                                        onClick={() => openZoomModal(imageSrc, meta.title, meta.desc)}
                                        style={{ marginBottom: '10px' }}
                                    >
                                        <img src={imageSrc} alt={meta.title} style={{ width: '100%', display: 'block', borderRadius: '8px' }} />
                                        <div className="zoom-overlay-badge"><ZoomIn size={13} /> Click to zoom</div>
                                    </div>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px', color: '#64748b', fontSize: '0.8rem' }}>
                                        <ImageIcon size={14} />
                                        <span>{meta.footer}</span>
                                    </div>
                                </div>
                            );
                        })()}

                        {/* 2-N. Skin XAI images from Gallery (Gallery order: Original, GradCAM++, EigenCAM, LIME full, LIME positive, Geometry) */}
                        {(() => {
                            const galleryImages = analysisResult?.visuals || [];
                            const skinXaiKeys = ['gradcam_plus_plus', 'eigen_cam', 'geometry_overlay'];
                            const skinXaiLabels = ['Grad-CAM++ Overlay', 'EigenCAM Overlay', 'Lesion Geometry'];
                            return skinXaiKeys.map((key, idx) => {
                                // Gallery[0] = original, Gallery[1] = gradcam, Gallery[2] = eigencam, ... last = geometry
                                let visual;
                                if (key === 'geometry_overlay') {
                                    visual = galleryImages[galleryImages.length - 1];
                                } else {
                                    visual = galleryImages[idx + 1];
                                }
                                if (!visual?.url) return null;
                                const meta = CARD_META[key] || { title: skinXaiLabels[idx], desc: 'AI-generated visualization', footer: 'Highlights areas of interest detected by the model.' };
                                const isGeom = key === 'geometry_overlay';
                                const badgeGrad = isGeom
                                    ? 'linear-gradient(135deg, #059669, #10b981)'
                                    : 'linear-gradient(135deg, #0ea5e9, #06b6d4)';
                                return (
                                    <div key={key} className="glass-panel" style={{ padding: '16px', borderRadius: '12px' }}>
                                        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '8px' }}>
                                            <span style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: '28px', height: '28px', borderRadius: '50%', background: badgeGrad, color: '#fff', fontWeight: 'bold', fontSize: '0.85rem', flexShrink: 0 }}>{idx + 2}</span>
                                            <div>
                                                <div style={{ color: '#fff', fontWeight: 'bold', fontSize: '1rem' }}>{meta.title}</div>
                                                <div style={{ color: '#94a3b8', fontSize: '0.8rem' }}>{meta.desc}</div>
                                            </div>
                                        </div>
                                        <div
                                            className="image-zoom-trigger"
                                            onClick={() => openZoomModal(visual.url, meta.title, meta.desc)}
                                            style={{ marginBottom: '10px' }}
                                        >
                                            <img src={visual.url} alt={meta.title} style={{ width: '100%', display: 'block', borderRadius: '8px' }} />
                                            <div className="zoom-overlay-badge"><ZoomIn size={13} /> Click to zoom</div>
                                        </div>
                                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', color: '#64748b', fontSize: '0.8rem' }}>
                                            <Activity size={14} />
                                            <span>{meta.footer}</span>
                                        </div>
                                    </div>
                                );
                            });
                        })()}
                    </div>

                    {/* Advanced Analysis Section: Remaining LIME Images (Superpixel Explanation & Positive Regions) */}
                    {analysisModeSetting === 'advanced' && (
                        <div style={{ marginBottom: '24px' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: '#c084fc', marginBottom: '14px', fontWeight: 'bold', fontSize: '1.05rem' }}>
                                <Sparkles size={20} color="#a855f7" /> Advanced Explainability (LIME Superpixel Analysis)
                            </div>
                            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '20px' }}>
                                {/* LIME images from Gallery: index 3 = lime_full, index 4 = lime_positive (for advanced/detailed mode) */}
                                {(() => {
                                    const galleryImages = analysisResult?.visuals || [];
                                    const limeKeys = ['lime_full', 'lime_positive'];
                                    const limeLabels = ['LIME Superpixel Explanation', 'LIME Positive Regions'];
                                    return limeKeys.map((key, idx) => {
                                        // Gallery order: 0=orig, 1=gradcam, 2=eigen, 3=lime_full, 4=lime_positive, 5=geometry
                                        const visual = galleryImages[idx + 3];
                                        if (!visual?.url) return null;
                                        const meta = CARD_META[key] || { title: limeLabels[idx], desc: 'Perturbation-based explanation', footer: 'LIME superpixel analysis highlighting contributing regions.' };
                                        return (
                                            <div key={key} className="glass-panel" style={{ padding: '16px', borderRadius: '12px', border: '1px solid rgba(168, 85, 247, 0.4)', background: 'linear-gradient(135deg, rgba(168, 85, 247, 0.06), rgba(0, 0, 0, 0.2))' }}>
                                                <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '8px' }}>
                                                    <span style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: '28px', height: '28px', borderRadius: '50%', background: 'linear-gradient(135deg, #7c3aed, #a855f7)', color: '#fff', fontWeight: 'bold', fontSize: '0.85rem', flexShrink: 0 }}>{idx + 5}</span>
                                                    <div>
                                                        <div style={{ color: '#fff', fontWeight: 'bold', fontSize: '1rem', display: 'flex', alignItems: 'center', gap: '6px' }}>
                                                            {meta.title}
                                                            <span style={{ fontSize: '0.65rem', background: 'rgba(168, 85, 247, 0.25)', color: '#c084fc', border: '1px solid rgba(168, 85, 247, 0.5)', borderRadius: '10px', padding: '1px 6px', fontWeight: 'bold' }}>ADVANCED</span>
                                                        </div>
                                                        <div style={{ color: '#94a3b8', fontSize: '0.8rem' }}>{meta.desc}</div>
                                                    </div>
                                                </div>
                                                <div
                                                    className="image-zoom-trigger"
                                                    onClick={() => openZoomModal(visual.url, meta.title, meta.desc)}
                                                    style={{ marginBottom: '10px', borderColor: 'rgba(168, 85, 247, 0.4)' }}
                                                >
                                                    <img src={visual.url} alt={meta.title} style={{ width: '100%', display: 'block', borderRadius: '8px' }} />
                                                    <div className="zoom-overlay-badge" style={{ borderColor: 'rgba(168, 85, 247, 0.5)', color: '#c084fc' }}><ZoomIn size={13} /> Click to zoom</div>
                                                </div>
                                                {meta.footer && (
                                                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px', color: '#64748b', fontSize: '0.8rem' }}>
                                                        <Sparkles size={14} color="#a855f7" />
                                                        <span>{meta.footer}</span>
                                                    </div>
                                                )}
                                            </div>
                                        );
                                    });
                                })()}
                            </div>
                        </div>
                    )}

                    {/* Banner to unlock Advanced Analysis if currently in standard 4-image mode */}
                    {analysisModeSetting === 'standard' && (
                        <div className="glass-panel" style={{ padding: '16px 20px', marginBottom: '24px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', border: '1px dashed rgba(168, 85, 247, 0.4)', borderRadius: '12px', background: 'rgba(168, 85, 247, 0.04)' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                                <div style={{ background: 'rgba(168, 85, 247, 0.15)', padding: '8px', borderRadius: '10px' }}>
                                    <Sparkles size={20} color="#c084fc" />
                                </div>
                                <div>
                                    <div style={{ color: '#fff', fontWeight: 'bold', fontSize: '0.95rem' }}>Want deeper perturbation explainability?</div>
                                    <div style={{ color: '#94a3b8', fontSize: '0.8rem' }}>Click Advanced Analysis to generate LIME Superpixel Explanations and Positive Contribution Regions.</div>
                                </div>
                            </div>
                            <button
                                onClick={() => {
                                    setAnalysisModeSetting('advanced');
                                    handleAnalyze('advanced');
                                }}
                                disabled={isLoading}
                                style={{
                                    background: 'linear-gradient(135deg, #7c3aed, #a855f7)',
                                    color: '#fff',
                                    border: 'none',
                                    padding: '8px 16px',
                                    borderRadius: '8px',
                                    fontSize: '0.85rem',
                                    fontWeight: 'bold',
                                    cursor: 'pointer',
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '6px',
                                    whiteSpace: 'nowrap'
                                }}
                            >
                                <Sliders size={15} /> Run Advanced (LIME)
                            </button>
                        </div>
                    )}

                    {analysisResult.details?.interpretation && (
                        <div className="glass-panel" style={{ marginBottom: '20px', padding: '15px', borderLeft: '4px solid #10b981', backgroundColor: 'rgba(16, 185, 129, 0.05)' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: '#10b981', marginBottom: '10px', fontWeight: 'bold' }}>
                                <Info size={18} /> Clinical Interpretation
                            </div>
                            <p style={{ color: '#fff', margin: 0, lineHeight: '1.6', fontSize: '1.05rem' }}>
                                {analysisResult.details.interpretation}
                            </p>
                        </div>
                    )}

                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '20px' }}>
                        <div className="glass-panel" style={{ padding: '15px' }}>
                            <h3 style={{ color: 'var(--primary)', fontSize: '1rem', marginTop: 0 }}>Prediction Ambiguity</h3>
                            {analysisResult.details?.ambiguity && (() => {
                                const amb = analysisResult.details.ambiguity;
                                const colors = {
                                    "Low ambiguity": "#10b981",
                                    "Moderate ambiguity": "#f59e0b",
                                    "High ambiguity": "#ef4444"
                                };
                                const color = colors[amb.level] || "#cbd5e1";
                                return (
                                    <div style={{ marginTop: '15px' }}>
                                        <div style={{ display: 'inline-block', padding: '6px 12px', borderRadius: '4px', backgroundColor: `${color}20`, border: `1px solid ${color}`, color: color, fontWeight: 'bold', marginBottom: '10px' }}>
                                            {amb.level}
                                        </div>
                                        <div style={{ fontSize: '0.85rem', color: '#94a3b8' }}>
                                            <div>Top 1 Confidence: <strong>{(amb.top1 * 100).toFixed(1)}%</strong></div>
                                            <div>Top 2 Confidence: <strong>{(amb.top2 * 100).toFixed(1)}%</strong></div>
                                            <div>Margin: <strong>{(amb.margin * 100).toFixed(1)}%</strong></div>
                                        </div>
                                    </div>
                                );
                            })()}

                            {analysisResult.details?.xai_agreement_pct !== undefined && (
                                <div style={{ marginTop: '20px' }}>
                                    <h3 style={{ color: 'var(--primary)', fontSize: '0.95rem', marginTop: 0, marginBottom: '10px' }}>XAI Method Agreement</h3>
                                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.9rem', marginBottom: '4px' }}>
                                        <span style={{ color: '#cbd5e1' }}>Agreement Score</span>
                                        <span style={{ color: '#fff' }}>{analysisResult.details.xai_agreement_pct}%</span>
                                    </div>
                                    <div style={{ width: '100%', height: '8px', backgroundColor: 'rgba(255,255,255,0.1)', borderRadius: '4px', overflow: 'hidden' }}>
                                        <div style={{ width: `${analysisResult.details.xai_agreement_pct}%`, height: '100%', backgroundColor: '#0ea5e9' }} />
                                    </div>
                                </div>
                            )}
                        </div>

                        <div className="glass-panel" style={{ padding: '15px' }}>
                            <h3 style={{ color: 'var(--primary)', fontSize: '1rem', marginTop: 0 }}>Lesion Geometry</h3>
                            {analysisResult.details?.lesion_geometry ? (
                                <table style={{ width: '100%', marginTop: '10px', fontSize: '0.9rem', color: '#cbd5e1', borderCollapse: 'collapse' }}>
                                    <tbody>
                                        {Object.entries(analysisResult.details.lesion_geometry).map(([key, val], idx) => (
                                            <tr key={key} style={{ borderBottom: idx < 5 ? '1px solid rgba(255,255,255,0.1)' : 'none' }}>
                                                <td style={{ padding: '8px 0', textTransform: 'capitalize' }}>{key.replace('_', ' ')}</td>
                                                <td style={{ padding: '8px 0', textAlign: 'right', color: '#fff', fontWeight: 'bold' }}>
                                                    {typeof val === 'number' && !Number.isInteger(val) ? val.toFixed(2) : val}
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            ) : (
                                <div style={{ color: '#64748b', fontSize: '0.9rem', marginTop: '10px' }}>Geometry data not extracted.</div>
                            )}
                        </div>
                    </div>

                    {analysisResult.details?.image_quality?.warnings?.length > 0 && (
                        <div className="glass-panel" style={{ marginTop: '20px', padding: '15px', borderLeft: '4px solid #f59e0b', backgroundColor: 'rgba(245, 158, 11, 0.05)' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: '#f59e0b', marginBottom: '10px', fontWeight: 'bold' }}>
                                <AlertCircle size={18} /> Image Quality Warnings
                            </div>
                            <ul style={{ margin: 0, paddingLeft: '20px', color: '#cbd5e1', fontSize: '0.9rem' }}>
                                {analysisResult.details.image_quality.warnings.map((warning, idx) => (
                                    <li key={idx}>{warning}</li>
                                ))}
                            </ul>
                        </div>
                    )}
                </div>
            )}

            {activeAnalysisMode === 'analyze' && analysisResult && diseaseType !== 'Fracture' && diseaseType !== 'Tumor' && diseaseType !== 'ECG' && diseaseType !== 'Pneumonia' && diseaseType !== 'Skin Lesion' && (
                <div className="glass-panel" style={{ marginBottom: '20px', padding: '20px' }}>
                    <div className="filter-header" style={{ color: 'var(--primary)', display: 'flex', alignItems: 'center', gap: '10px' }}>
                        <Sliders size={20} /> Analysis Result {analysisResult.confidence ? `(${Math.round(analysisResult.confidence * 1000) / 10}% Confidence)` : ''}
                    </div>
                    <div style={{ color: '#cbd5e1', marginTop: '10px', marginBottom: '16px' }}>
                        Prediction: <strong>{analysisResult.prediction}</strong>
                    </div>
                    {analysisResult.probabilities?.length > 0 && (
                        <div style={{ color: '#94a3b8', marginBottom: '16px' }}>
                            Top scores: {analysisResult.probabilities.slice(0, 3).map((item) => `${item.label} (${Math.round(item.score * 1000) / 10}%)`).join(', ')}
                        </div>
                    )}
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '20px', marginBottom: '24px' }}>
                        {/* Original uploaded image */}
                        {(() => {
                            return (
                                <div className="glass-panel" style={{ padding: '16px', borderRadius: '12px' }}>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '8px' }}>
                                        <span style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: '28px', height: '28px', borderRadius: '50%', background: 'linear-gradient(135deg, #0ea5e9, #06b6d4)', color: '#fff', fontWeight: 'bold', fontSize: '0.85rem', flexShrink: 0 }}>1</span>
                                        <div>
                                            <div style={{ color: '#fff', fontWeight: 'bold', fontSize: '1rem' }}>Original Scan</div>
                                            <div style={{ color: '#94a3b8', fontSize: '0.8rem' }}>Unprocessed medical image as uploaded</div>
                                        </div>
                                    </div>
                                    <div
                                        className="image-zoom-trigger"
                                        onClick={() => openZoomModal(imageSrc, 'Original Scan', 'Unprocessed medical image as uploaded')}
                                        style={{ marginBottom: '10px' }}
                                    >
                                        <img src={imageSrc} alt="Original Scan" style={{ width: '100%', display: 'block', borderRadius: '8px' }} />
                                        <div className="zoom-overlay-badge"><ZoomIn size={13} /> Click to zoom</div>
                                    </div>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px', color: '#64748b', fontSize: '0.8rem' }}>
                                        <ImageIcon size={14} />
                                        <span>Baseline reference for all AI overlays.</span>
                                    </div>
                                </div>
                            );
                        })()}
                        {(analysisResult.visuals || []).map((visual, idx) => {
                            const meta = CARD_META[visual.key] || { title: visual.label, desc: 'AI-generated visualization', footer: 'Highlights areas of interest detected by the model.' };
                            return (
                                <div key={visual.key} className="glass-panel" style={{ padding: '16px', borderRadius: '12px' }}>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '8px' }}>
                                        <span style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: '28px', height: '28px', borderRadius: '50%', background: 'linear-gradient(135deg, #0ea5e9, #06b6d4)', color: '#fff', fontWeight: 'bold', fontSize: '0.85rem', flexShrink: 0 }}>{idx + 2}</span>
                                        <div>
                                            <div style={{ color: '#fff', fontWeight: 'bold', fontSize: '1rem' }}>{meta.title}</div>
                                            <div style={{ color: '#94a3b8', fontSize: '0.8rem' }}>{meta.desc}</div>
                                        </div>
                                    </div>
                                    <div
                                        className="image-zoom-trigger"
                                        onClick={() => openZoomModal(resultVisualToDataUrl(visual), meta.title, meta.desc)}
                                        style={{ marginBottom: '10px' }}
                                    >
                                        <img src={resultVisualToDataUrl(visual)} alt={meta.title} style={{ width: '100%', display: 'block', borderRadius: '8px' }} />
                                        <div className="zoom-overlay-badge"><ZoomIn size={13} /> Click to zoom</div>
                                    </div>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px', color: '#64748b', fontSize: '0.8rem' }}>
                                        <Activity size={14} />
                                        <span>{meta.footer}</span>
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                </div>
            )}

            {activeAnalysisMode === 'analyze' && diseaseType === 'Fracture' && (
                <>
                    {analysisResult && (() => {
                        const details = analysisResult.details || {};
                        const summary = details.detection_summary || {};
                        const primaryDet = details.primary_detection || {};
                        const supportingVars = summary.supporting_variants || [
                            { key: 'brightness', label: 'Brightness', detected: false, confidence: 0, status: '• Brightness — No confident detection' },
                            { key: 'clahe', label: 'CLAHE', detected: false, confidence: 0, status: '• CLAHE — No confident detection' },
                            { key: 'jet_colormap', label: 'Jet Colormap', detected: false, confidence: 0, status: '• Jet Colormap — No confident detection' },
                            { key: 'retinex', label: 'Retinex', detected: false, confidence: 0, status: '• Retinex — No confident detection' },
                        ];
                        const primaryDetected = primaryDet.detected || (analysisResult.confidence > 0 && primaryDet.confidence > 0);
                        const primaryConf = primaryDet.confidence !== undefined ? primaryDet.confidence : Math.round((analysisResult.confidence || 0) * 1000) / 10;
                        const primaryBoxes = primaryDet.boxes || [];
                        const supportingDetectedCount = supportingVars.filter(v => v.detected).length;
                        const totalVariantsChecked = 1 + supportingVars.length;
                        const confirmedCount = (primaryDetected ? 1 : 0) + supportingDetectedCount;

                        return (
                            <div className="glass-panel" style={{ marginBottom: '24px', padding: '24px', borderRadius: '16px', border: '1px solid rgba(0, 212, 255, 0.3)' }}>
                                {/* Header */}
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px', marginBottom: '20px', paddingBottom: '16px', borderBottom: '1px solid rgba(255, 255, 255, 0.08)' }}>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                                        <div style={{ width: '40px', height: '40px', borderRadius: '10px', background: 'rgba(0, 212, 255, 0.15)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#00d4ff' }}>
                                            <Sliders size={22} />
                                        </div>
                                        <div>
                                            <div style={{ color: '#fff', fontWeight: 700, fontSize: '1.2rem', letterSpacing: '-0.01em' }}>
                                                Fracture Advanced AI Analysis
                                            </div>
                                            <div style={{ color: '#94a3b8', fontSize: '0.85rem' }}>
                                                YOLOv8 deep learning localization with multi-filter robustness evidence
                                            </div>
                                        </div>
                                    </div>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                        <span style={{
                                            padding: '6px 14px',
                                            borderRadius: '20px',
                                            fontWeight: 700,
                                            fontSize: '0.88rem',
                                            background: primaryDetected || confirmedCount > 0 ? 'rgba(239, 68, 68, 0.18)' : 'rgba(16, 185, 129, 0.18)',
                                            color: primaryDetected || confirmedCount > 0 ? '#f87171' : '#34d399',
                                            border: primaryDetected || confirmedCount > 0 ? '1px solid rgba(239, 68, 68, 0.4)' : '1px solid rgba(16, 185, 129, 0.4)',
                                            display: 'inline-flex',
                                            alignItems: 'center',
                                            gap: '6px'
                                        }}>
                                            {primaryDetected || confirmedCount > 0 ? <AlertCircle size={15} /> : <Check size={15} />}
                                            {analysisResult.prediction || (primaryDetected ? 'Fracture Detected' : 'No Clear Fracture Detected')}
                                        </span>
                                    </div>
                                </div>

                                {/* Metrics Summary Grid */}
                                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '14px', marginBottom: '20px' }}>
                                    <div style={{ background: 'rgba(255, 255, 255, 0.03)', padding: '14px 16px', borderRadius: '12px', border: '1px solid rgba(255, 255, 255, 0.06)' }}>
                                        <div style={{ color: '#94a3b8', fontSize: '0.78rem', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: '4px' }}>Primary Detection (Original)</div>
                                        <div style={{ color: primaryDetected ? '#38bdf8' : '#cbd5e1', fontSize: '1.25rem', fontWeight: 700 }}>
                                            {primaryDetected ? 'Detected' : 'No confident detection'}
                                        </div>
                                        <div style={{ color: '#64748b', fontSize: '0.78rem', marginTop: '2px' }}>
                                            Confidence: <strong style={{ color: '#e2e8f0' }}>{primaryConf}%</strong>
                                        </div>
                                    </div>

                                    <div style={{ background: 'rgba(255, 255, 255, 0.03)', padding: '14px 16px', borderRadius: '12px', border: '1px solid rgba(255, 255, 255, 0.06)' }}>
                                        <div style={{ color: '#94a3b8', fontSize: '0.78rem', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: '4px' }}>Primary Bounding Boxes</div>
                                        <div style={{ color: '#38bdf8', fontSize: '1.25rem', fontWeight: 700 }}>
                                            {primaryBoxes.length} {primaryBoxes.length === 1 ? 'Region' : 'Regions'}
                                        </div>
                                        <div style={{ color: '#64748b', fontSize: '0.78rem', marginTop: '2px' }}>
                                            YOLOv8 Localization
                                        </div>
                                    </div>

                                    <div style={{ background: 'rgba(255, 255, 255, 0.03)', padding: '14px 16px', borderRadius: '12px', border: '1px solid rgba(255, 255, 255, 0.06)' }}>
                                        <div style={{ color: '#94a3b8', fontSize: '0.78rem', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: '4px' }}>Multi-Filter Consensus</div>
                                        <div style={{ color: confirmedCount > 0 ? '#34d399' : '#94a3b8', fontSize: '1.25rem', fontWeight: 700 }}>
                                            {confirmedCount} of {totalVariantsChecked}
                                        </div>
                                        <div style={{ color: '#64748b', fontSize: '0.78rem', marginTop: '2px' }}>
                                            Filters confirmed presence
                                        </div>
                                    </div>

                                    <div style={{ background: 'rgba(255, 255, 255, 0.03)', padding: '14px 16px', borderRadius: '12px', border: '1px solid rgba(255, 255, 255, 0.06)' }}>
                                        <div style={{ color: '#94a3b8', fontSize: '0.78rem', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: '4px' }}>Clinical Certainty</div>
                                        <div style={{ color: '#cbd5e1', fontSize: '1.25rem', fontWeight: 700 }}>
                                            {Math.round((analysisResult.confidence || 0) * 1000) / 10}%
                                        </div>
                                        <div style={{ color: '#64748b', fontSize: '0.78rem', marginTop: '2px' }}>
                                            Stateless REST Analysis
                                        </div>
                                    </div>
                                </div>

                                {/* Supporting Variants Status Breakdown */}
                                <div style={{ background: 'rgba(0, 0, 0, 0.25)', padding: '14px 18px', borderRadius: '12px', border: '1px solid rgba(255, 255, 255, 0.05)' }}>
                                    <div style={{ color: '#94a3b8', fontSize: '0.8rem', fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: '10px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                                        <Activity size={14} color="#00d4ff" /> Supporting Variants & Robustness Breakdown
                                    </div>
                                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px' }}>
                                        {/* Original scan badge */}
                                        <span style={{
                                            display: 'inline-flex',
                                            alignItems: 'center',
                                            gap: '6px',
                                            padding: '5px 12px',
                                            borderRadius: '8px',
                                            fontSize: '0.82rem',
                                            fontWeight: 500,
                                            background: primaryDetected ? 'rgba(14, 165, 233, 0.15)' : 'rgba(100, 116, 139, 0.15)',
                                            color: primaryDetected ? '#38bdf8' : '#94a3b8',
                                            border: primaryDetected ? '1px solid rgba(14, 165, 233, 0.35)' : '1px solid rgba(148, 163, 184, 0.2)',
                                        }}>
                                            {primaryDetected ? <Check size={14} color="#38bdf8" /> : <span style={{ color: '#64748b' }}>•</span>}
                                            Original {primaryDetected ? `(${primaryConf}%)` : '— No confident detection'}
                                        </span>

                                        {/* Supporting filter badges */}
                                        {supportingVars.map((v) => {
                                            const isDet = v.detected;
                                            return (
                                                <span key={v.key || v.label} style={{
                                                    display: 'inline-flex',
                                                    alignItems: 'center',
                                                    gap: '6px',
                                                    padding: '5px 12px',
                                                    borderRadius: '8px',
                                                    fontSize: '0.82rem',
                                                    fontWeight: 500,
                                                    background: isDet ? 'rgba(52, 211, 153, 0.15)' : 'rgba(100, 116, 139, 0.15)',
                                                    color: isDet ? '#34d399' : '#94a3b8',
                                                    border: isDet ? '1px solid rgba(52, 211, 153, 0.35)' : '1px solid rgba(148, 163, 184, 0.2)',
                                                }}>
                                                    {isDet ? <Check size={14} color="#34d399" /> : <span style={{ color: '#64748b' }}>•</span>}
                                                    {v.label} {isDet ? `(${v.confidence}%)` : '— No confident detection'}
                                                </span>
                                            );
                                        })}
                                    </div>
                                </div>
                            </div>
                        );
                    })()}

                    {/* Advanced Visual Analysis 6-Card Grid */}
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '20px', marginBottom: '24px' }}>
                        {showFilters && FILTERS.map((filter, idx) => {
                            const details = analysisResult?.details || {};
                            const metrics = details.variant_metrics?.[filter.id] || (filter.id === 'original' ? details.primary_detection : null);
                            const isDetected = metrics?.detected;
                            const confScore = metrics?.confidence;
                            const boxCount = metrics?.box_count ?? (metrics?.boxes?.length || 0);

                            const galleryImages = analysisResult?.visuals?.filter(v => v.url) || [];
                            let displaySrc = apiResults[filter.id] 
                                ? `data:image/png;base64,${apiResults[filter.id]}` 
                                : galleryImages[idx]?.url 
                                    ? galleryImages[idx].url 
                                    : imageSrc;
                            
                            let customStyle = {};

                            if (!apiResults[filter.id] && !galleryImages[idx] && filter.id !== 'original') {
                                customStyle = {
                                    filter:
                                        filter.id === 'brightness' ? 'brightness(1.5)' :
                                            filter.id === 'clahe' ? 'contrast(1.5) grayscale(100%)' :
                                                filter.id === 'retinex' ? 'brightness(1.2) contrast(1.1) saturate(1.2)' :
                                                    filter.id === 'jet_colormap' ? 'hue-rotate(180deg) invert(1)' :
                                                        'none'
                                };
                            }

                            const filterMeta = {
                                original: {
                                    title: 'ORIGINAL X-RAY',
                                    desc: 'Primary YOLO Detection Reference',
                                    footer: 'Standard radiograph serving as primary baseline for YOLO bounding box localization.'
                                },
                                brightness: {
                                    title: 'BRIGHTNESS BOOST',
                                    desc: 'Cortical Bone Margin Enhancement',
                                    footer: 'Linear illumination scaling revealing cortical hairline discontinuities in dark regions.'
                                },
                                clahe: {
                                    title: 'CLAHE CONTRAST',
                                    desc: 'Adaptive Histogram Equalization',
                                    footer: 'Local contrast amplification highlighting trabecular micro-fractures.'
                                },
                                jet_colormap: {
                                    title: 'JET COLORMAP',
                                    desc: 'Pseudocolor Density Gradient',
                                    footer: 'Thermal spectrum visualization highlighting density transitions across fracture planes.'
                                },
                                retinex: {
                                    title: 'MULTI-SCALE RETINEX',
                                    desc: 'Illumination-Invariant Filter',
                                    footer: 'Dynamic range compression isolating fracture margins under non-uniform exposure.'
                                },
                            }[filter.id] || { title: filter.label, desc: 'Image enhancement filter', footer: `Enhanced with ${filter.label.toLowerCase()} processing.` };

                            return (
                                <div key={filter.id} className="glass-panel" style={{ padding: '18px', borderRadius: '14px', display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
                                    <div>
                                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '10px' }}>
                                            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                                                <span style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: '28px', height: '28px', borderRadius: '50%', background: 'linear-gradient(135deg, #0ea5e9, #06b6d4)', color: '#fff', fontWeight: 'bold', fontSize: '0.85rem', flexShrink: 0 }}>
                                                    {idx + 1}
                                                </span>
                                                <div>
                                                    <div style={{ color: '#fff', fontWeight: 'bold', fontSize: '1rem' }}>{filterMeta.title}</div>
                                                    <div style={{ color: '#94a3b8', fontSize: '0.78rem' }}>{filterMeta.desc}</div>
                                                </div>
                                            </div>

                                            {/* Detection Status Tag */}
                                            {isDetected ? (
                                                <span style={{
                                                    background: 'rgba(52, 211, 153, 0.15)',
                                                    color: '#34d399',
                                                    border: '1px solid rgba(52, 211, 153, 0.4)',
                                                    padding: '3px 10px',
                                                    borderRadius: '12px',
                                                    fontSize: '0.75rem',
                                                    fontWeight: 600,
                                                    display: 'inline-flex',
                                                    alignItems: 'center',
                                                    gap: '4px'
                                                }}>
                                                    <Check size={12} /> YOLO: {confScore}% ({boxCount} {boxCount === 1 ? 'box' : 'boxes'})
                                                </span>
                                            ) : (
                                                <span style={{
                                                    background: 'rgba(100, 116, 139, 0.15)',
                                                    color: '#94a3b8',
                                                    border: '1px solid rgba(148, 163, 184, 0.25)',
                                                    padding: '3px 10px',
                                                    borderRadius: '12px',
                                                    fontSize: '0.75rem',
                                                    fontWeight: 500
                                                }}>
                                                    No confident detection
                                                </span>
                                            )}
                                        </div>

                                        <div
                                            className={displaySrc ? "image-zoom-trigger" : ""}
                                            onClick={() => displaySrc && openZoomModal(displaySrc, filterMeta.title, isDetected ? `YOLO detected ${boxCount} region(s) with ${confScore}% confidence` : filterMeta.desc)}
                                            style={{ borderRadius: '10px', overflow: 'hidden', border: '1.5px solid rgba(0, 212, 255, 0.3)', marginBottom: '12px' }}
                                        >
                                            {displaySrc ? (
                                                <>
                                                    <img src={displaySrc} alt={filter.label} style={{ width: '100%', display: 'block', borderRadius: '8px', ...customStyle }} />
                                                    <div className="zoom-overlay-badge"><ZoomIn size={13} /> Click to zoom</div>
                                                </>
                                            ) : (
                                                <div style={{ padding: '60px', textAlign: 'center', color: '#64748b' }}>
                                                    <ImageIcon size={48} />
                                                    <p>No Image</p>
                                                </div>
                                            )}
                                        </div>
                                    </div>

                                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px', color: '#64748b', fontSize: '0.8rem', marginTop: '4px' }}>
                                        {filter.id === 'original' ? <ImageIcon size={14} color="#00d4ff" /> : <Activity size={14} color="#00d4ff" />}
                                        <span>{filterMeta.footer}</span>
                                    </div>
                                </div>
                            );
                        })}

                        {/* 6th Slot: Detection Summary & Technical Insights Card */}
                        {showFilters && analysisResult && (
                            <div className="glass-panel" style={{ padding: '20px', borderRadius: '14px', display: 'flex', flexDirection: 'column', justifyContent: 'space-between', border: '1px dashed rgba(0, 212, 255, 0.35)' }}>
                                <div>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '14px' }}>
                                        <span style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: '28px', height: '28px', borderRadius: '50%', background: 'linear-gradient(135deg, #0ea5e9, #06b6d4)', color: '#fff', fontWeight: 'bold', fontSize: '0.85rem', flexShrink: 0 }}>
                                            6
                                        </span>
                                        <div>
                                            <div style={{ color: '#fff', fontWeight: 'bold', fontSize: '1rem' }}>DETECTION SUMMARY</div>
                                            <div style={{ color: '#94a3b8', fontSize: '0.78rem' }}>Multi-filter diagnostic consensus</div>
                                        </div>
                                    </div>

                                    <div style={{ background: 'rgba(0, 0, 0, 0.3)', borderRadius: '10px', padding: '14px', marginBottom: '14px', border: '1px solid rgba(255, 255, 255, 0.05)' }}>
                                        <div style={{ color: '#38bdf8', fontSize: '0.85rem', fontWeight: 600, marginBottom: '8px' }}>
                                            CLINICAL SUMMARY
                                        </div>
                                        <div style={{ color: '#e2e8f0', fontSize: '0.85rem', lineHeight: '1.5' }}>
                                            {analysisResult.details?.primary_detection?.detected ? (
                                                <>Primary YOLO detection confirmed on original radiograph with <strong style={{ color: '#38bdf8' }}>{analysisResult.details?.primary_detection?.confidence}% confidence</strong> across {analysisResult.details?.primary_detection?.box_count || 1} region(s).</>
                                            ) : (
                                                <>No confident fracture localized on the unprocessed baseline radiograph. Filter-enhanced views provide supporting robustness evidence.</>
                                            )}
                                        </div>
                                    </div>

                                    <div style={{ fontSize: '0.82rem', color: '#94a3b8', lineHeight: '1.6' }}>
                                        <div style={{ marginBottom: '6px' }}>
                                            • <strong>Primary Scan:</strong> {analysisResult.details?.primary_detection?.detected ? 'Fracture localized with bounding boxes' : 'No confident detection'}
                                        </div>
                                        <div style={{ marginBottom: '6px' }}>
                                            • <strong>Supporting Evidence:</strong> {analysisResult.details?.detection_summary?.supporting_variants?.filter(v => v.detected).length || 0} enhanced filter(s) detected suspicious regions
                                        </div>
                                        <div>
                                            • <strong>Radiologist Notice:</strong> Cross-reference with orthogonal projections (AP & Lateral) and patient clinical presentation.
                                        </div>
                                    </div>
                                </div>

                                <div style={{ marginTop: '16px', paddingTop: '12px', borderTop: '1px solid rgba(255, 255, 255, 0.06)', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                                    <span style={{ color: '#64748b', fontSize: '0.78rem' }}>DiagnoScope Unified Pipeline</span>
                                    {apiResults['original'] && (
                                        <button
                                            onClick={() => openZoomModal(`data:image/png;base64,${apiResults['original']}`, 'Primary Fracture Detection', 'Full resolution interactive viewer')}
                                            style={{
                                                background: 'rgba(0, 212, 255, 0.12)',
                                                border: '1px solid rgba(0, 212, 255, 0.4)',
                                                color: '#00d4ff',
                                                padding: '5px 12px',
                                                borderRadius: '8px',
                                                fontSize: '0.8rem',
                                                cursor: 'pointer',
                                                display: 'inline-flex',
                                                alignItems: 'center',
                                                gap: '6px'
                                            }}
                                        >
                                            <ZoomIn size={13} /> View Primary YOLO
                                        </button>
                                    )}
                                </div>
                            </div>
                        )}
                    </div>
                </>
            )}

            {diseaseType === 'ECG' && !ecgDetails && !isLoading && (
                <div className="glass-panel" style={{ padding: '60px', textAlign: 'center' }}>
                    <Activity size={64} color="#00d4ff" style={{ marginBottom: '20px', opacity: 0.3 }} />
                    <h3>ECG Signal Ready</h3>
                    <p style={{ color: '#888' }}>Click "Analyze" to analyze the heart rhythm data.</p>
                </div>
            )}

            {isLoading && (
                <div className="glass-panel" style={{ padding: '80px', textAlign: 'center' }}>
                    <div className="heart-loader">
                        <Heart size={64} color="#00d4ff" fill="rgba(0, 212, 255, 0.2)" />
                    </div>
                    <h3 style={{ marginTop: '30px' }}>
                        {diseaseType === 'ECG' ? 'Analyzing ECG Signal...' : 'Analyzing Scan...'}
                    </h3>
                    <p style={{ color: '#888' }}>
                        {diseaseType === 'ECG'
                            ? 'Our AI is detecting rhythm patterns and cardiovascular abnormalities.'
                            : 'Our AI is processing the uploaded scan and preparing detection results.'}
                    </p>
                </div>
            )}


            {activeAnalysisMode !== 'smart' && renderAIInsights()}
            {/* Validation Section */}
            {renderValidationAndNotes()}
            {<MedicalImageModal zoomedImage={zoomedImage} onClose={closeZoomModal} />}
        </div >
    );
};

export default AdvancedAnalysis;
