
import React, { useState, useEffect } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { getScans } from '../utils/storage';
import { saveCaseToFirestore } from '../utils/uploadService';
import { Upload, FileText, Image as ImageIcon, ArrowLeft, Calendar, File, ZoomIn, Sparkles, AlertCircle } from 'lucide-react';
import { doc, getDoc } from "firebase/firestore";
import { db } from "../firebase";
import MedicalImageModal from '../components/MedicalImageModal';
import './CaseDetails.css';

const CaseDetails = () => {
    const { id } = useParams();
    const navigate = useNavigate();
    const { currentUser } = useAuth();

    const [caseData, setCaseData] = useState(null);
    const [uploading, setUploading] = useState(false);
    const [files, setFiles] = useState([]);
    const [zoomedImage, setZoomedImage] = useState(null);


    useEffect(() => {
        const fetchCase = async () => {
            // 1. Try Local Storage first (for speed/legacy)
            const allScans = getScans();
            const localFound = allScans.find(s => s.id == id);

            if (localFound) {
                setCaseData({
                    ...localFound,
                    image_urls: localFound.image_urls || []
                });
                return;
            }

            // 2. If not local, try Firestore
            try {
                const docRef = doc(db, "cases", id);
                const docSnap = await getDoc(docRef);

                if (docSnap.exists()) {
                    const data = docSnap.data();
                    setCaseData({
                        id: docSnap.id,
                        patient: data.case_id || data.name || 'Unknown',
                        date: data.created_at?.toDate ? data.created_at.toDate().toLocaleDateString() : (data.date || 'Recent'),
                        status: (data.accepted !== undefined && data.accepted !== null) ? 'Completed' : 'Pending',
                        image_urls: data.Image_urls || [], // Note: capitalization from uploadService
                        ...data
                    });
                } else {
                    console.error("No such document in Firestore!");
                }
            } catch (error) {
                console.error("Error fetching case details:", error);
            }
        };

        fetchCase();
    }, [id]);

    const handleFileSelect = (e) => {
        if (e.target.files) {
            setFiles(Array.from(e.target.files));
        }
    };

    const handleUpload = async () => {
        if (files.length === 0) return;

        setUploading(true);
        try {
            // Unified Save: Uploads AND Updates Firestore
            // We pass {} as metadata so we don't overwrite existing fields unless necessary
            const uploadedUrls = await saveCaseToFirestore(String(id), {}, files);

            if (uploadedUrls && uploadedUrls.length > 0) {
                alert("Files uploaded to Cloudinary and linked in Firestore successfully!");

                // 3. Update Local State to show the new images immediately
                setCaseData(prev => ({
                    ...prev,
                    image_urls: [...(prev.image_urls || []), ...uploadedUrls]
                }));
                setFiles([]);
            } else {
                alert("Upload completed but no URLs returned. (Check permissions/network)");
            }

        } catch (error) {
            console.error("Upload failed", error);
            alert("Upload failed. Check console for details.");
        } finally {
            setUploading(false);
        }
    };

    if (!caseData) return <div className="container" style={{ paddingTop: 100 }}>Loading or Case Not Found...</div>;

    return (
        <div className="case-details-page container page-transition">
            <button className="btn-text" onClick={() => navigate('/dashboard')} style={{ marginBottom: 20 }}>
                <ArrowLeft size={16} style={{ marginRight: 6 }} /> Back to Dashboard
            </button>

            <div className="glass-panel case-content-wrapper">
                <header className="case-header-detailed">
                    <div className="header-left">
                        <h1 className="case-id-title">{caseData.patient || `Case #${caseData.id}`}</h1>
                        <div className="case-meta-row">
                            <span className="meta-pill"><Calendar size={14} /> {caseData.date}</span>
                            <span className={`status-pill status-${caseData.status?.toLowerCase() || 'pending'}`}>
                                {caseData.status}
                            </span>
                            {caseData.disease && (
                                <span className="meta-pill" style={{ textTransform: 'capitalize' }}>
                                    {caseData.disease} Analysis
                                </span>
                            )}
                        </div>
                    </div>
                </header>

                {/* AI Insights and Treatment Plan Section */}
                {(caseData.ai_insight || caseData.treatment_plan || caseData.ai_prediction) && (
                    <div className="case-section" style={{ marginTop: '20px', padding: '20px', background: 'rgba(0, 212, 255, 0.05)', borderRadius: '12px', border: '1px solid rgba(0, 212, 255, 0.2)' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '15px' }}>
                            <Sparkles size={20} color="var(--primary)" />
                            <h3 className="section-title" style={{ margin: 0, color: 'var(--primary)' }}>AI Clinical Analysis</h3>
                        </div>

                        {caseData.ai_prediction && (
                            <div style={{ marginBottom: '15px' }}>
                                <div style={{ fontSize: '0.85rem', color: '#888', textTransform: 'uppercase', marginBottom: '5px' }}>Primary Finding</div>
                                <div style={{ fontSize: '1.2rem', fontWeight: 'bold', color: '#fff' }}>
                                    {caseData.ai_prediction} {caseData.ai_confidence ? `(${caseData.ai_confidence}%)` : ''}
                                </div>
                            </div>
                        )}

                        {caseData.ai_insight && (
                            <div style={{ marginBottom: '15px' }}>
                                <div style={{ fontSize: '0.85rem', color: '#888', textTransform: 'uppercase', marginBottom: '5px' }}>AI Insights</div>
                                <div style={{ fontSize: '0.95rem', color: '#e2e8f0', lineHeight: '1.6', background: 'rgba(255,255,255,0.03)', padding: '12px', borderRadius: '8px' }}>
                                    {typeof caseData.ai_insight === 'string' 
                                        ? (caseData.ai_insight.startsWith('{') ? (
                                            Object.entries(JSON.parse(caseData.ai_insight)).map(([k, v]) => (
                                                <div key={k} style={{ marginBottom: '8px' }}>
                                                    <strong style={{ color: 'var(--primary)', textTransform: 'capitalize' }}>{k.replace(/_/g, ' ')}: </strong>
                                                    <span>{Array.isArray(v) ? v.join(', ') : (typeof v === 'object' ? JSON.stringify(v) : String(v))}</span>
                                                </div>
                                            ))
                                        ) : caseData.ai_insight)
                                        : Object.entries(caseData.ai_insight).map(([k, v]) => (
                                            <div key={k} style={{ marginBottom: '8px' }}>
                                                <strong style={{ color: 'var(--primary)', textTransform: 'capitalize' }}>{k.replace(/_/g, ' ')}: </strong>
                                                <span>{Array.isArray(v) ? v.join(', ') : (typeof v === 'object' ? JSON.stringify(v) : String(v))}</span>
                                            </div>
                                        ))
                                    }
                                </div>
                            </div>
                        )}

                        {caseData.treatment_plan && (
                            <div style={{ marginBottom: '15px' }}>
                                <div style={{ fontSize: '0.85rem', color: '#888', textTransform: 'uppercase', marginBottom: '5px' }}>Suggested Treatment Plan</div>
                                <div style={{ fontSize: '0.95rem', color: '#e2e8f0', lineHeight: '1.6', background: 'rgba(255,255,255,0.03)', padding: '12px', borderRadius: '8px', whiteSpace: 'pre-wrap' }}>
                                    {caseData.treatment_plan}
                                </div>
                            </div>
                        )}

                        {caseData.clinician_notes && (
                            <div style={{ marginBottom: '15px' }}>
                                <div style={{ fontSize: '0.85rem', color: '#888', textTransform: 'uppercase', marginBottom: '5px' }}>Clinician Notes</div>
                                <div style={{ fontSize: '0.95rem', color: '#e2e8f0', lineHeight: '1.6', background: 'rgba(16, 185, 129, 0.05)', padding: '12px', borderRadius: '8px', borderLeft: '3px solid #10b981' }}>
                                    {caseData.clinician_notes}
                                </div>
                            </div>
                        )}

                        <div style={{ marginTop: '20px', paddingTop: '15px', borderTop: '1px solid rgba(255,255,255,0.05)', fontSize: '0.75rem', color: 'rgba(255,255,255,0.5)', display: 'flex', gap: '10px', alignItems: 'flex-start', background: 'rgba(255, 150, 0, 0.05)', padding: '15px', borderRadius: '8px', border: '1px solid rgba(255, 150, 0, 0.2)' }}>
                            <AlertCircle size={16} color="#ff9900" style={{ flexShrink: 0, marginTop: '2px' }} />
                            <div style={{ lineHeight: '1.5' }}>
                                <strong style={{ color: '#ff9900' }}>Medical AI Disclaimer:</strong> AI-generated findings and insights are provided for clinical decision support only and are not a definitive diagnosis or a substitute for professional medical judgment. Always verify AI findings with orthogonal projections, patient clinical presentation, and professional radiological review.
                            </div>
                        </div>
                    </div>
                )}

                <div className="case-section">
                    <h3 className="section-title">Diagnostic Scans</h3>
                    <div className="gallery-grid">
                        {/* Existing or New Cloudinary Images */}
                        {caseData.image_urls && caseData.image_urls.map((url, idx) => (
                            <div
                                key={idx}
                                className={`gallery-item ${!(url.includes('/raw/') || url.endsWith('.dcm')) ? 'image-zoom-trigger' : ''}`}
                                onClick={() => !(url.includes('/raw/') || url.endsWith('.dcm')) && setZoomedImage({ src: url, title: `Diagnostic Scan #${idx + 1}`, subtitle: `${caseData.diagnosis || caseData.patient_name || 'Archived Clinical Scan'}` })}
                                style={{ position: 'relative', cursor: !(url.includes('/raw/') || url.endsWith('.dcm')) ? 'zoom-in' : 'default' }}
                            >
                                {url.includes('/raw/') || url.endsWith('.dcm') ? (
                                    <div className="dicom-placeholder">
                                        <FileText size={32} />
                                        <span className="dicom-label">DICOM FILE</span>
                                    </div>
                                ) : (
                                    <>
                                        <img
                                            src={url}
                                            alt={`Scan ${idx}`}
                                            className="gallery-img"
                                            onError={(e) => { e.target.style.display = 'none'; e.target.nextSibling.style.display = 'flex' }}
                                        />
                                        <div className="zoom-overlay-badge"><ZoomIn size={13} /> Click to zoom</div>
                                    </>
                                )}
                                <div className="img-fallback" style={{ display: 'none' }}>
                                    <ImageIcon size={24} />
                                    <span>Image Error</span>
                                </div>
                            </div>
                        ))}
                        {(!caseData.image_urls || caseData.image_urls.length === 0) && (
                            <div className="empty-state">
                                <div className="empty-icon"><ImageIcon size={40} /></div>
                                <p>No scans uploaded for this case yet.</p>
                            </div>
                        )}
                    </div>
                </div>

                <div className="case-divider"></div>

                <div className="case-section upload-section-refined">
                    <h4 className="section-title center-text">Upload Additional Scans</h4>
                    <p className="text-muted center-text small-text">Supported formats: JPG, PNG, DICOM (.dcm)</p>

                    <input
                        type="file"
                        multiple
                        accept=".jpg,.jpeg,.png,.dcm"
                        onChange={handleFileSelect}
                        id="case-file-upload"
                        style={{ display: 'none' }}
                    />

                    {!files.length ? (
                        <label htmlFor="case-file-upload" className="btn-secondary upload-btn-refined">
                            <Upload size={16} /> Select Files
                        </label>
                    ) : (
                        <div className="file-selected-area">
                            <span className="file-count-badge">{files.length} ready to upload</span>
                            <button
                                className="btn-primary upload-confirm-btn"
                                onClick={handleUpload}
                                disabled={uploading}
                            >
                                {uploading ? 'Uploading...' : 'Upload Now'}
                            </button>
                        </div>
                    )}
                </div>
            </div>
            <MedicalImageModal zoomedImage={zoomedImage} onClose={() => setZoomedImage(null)} />
        </div>
    );
};

export default CaseDetails;
