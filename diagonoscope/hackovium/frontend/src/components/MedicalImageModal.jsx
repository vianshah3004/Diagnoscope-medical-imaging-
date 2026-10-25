import React, { useEffect, useRef, useState, useCallback } from 'react';
import { ZoomIn, ZoomOut, RotateCcw, Contrast, Sun, X, Maximize2 } from 'lucide-react';
import './MedicalImageViewer.css';

/**
 * MedicalImageModal — Universal, reusable medical-image viewer.
 *
 * Props:
 *   zoomedImage  — { src, title?, subtitle? } or null/falsy to hide.
 *   onClose      — callback to close the modal.
 *
 * Features:
 *   - Zoom: wheel, +/−, presets (100 / 150 / 200 / 300), max 500 %
 *   - Double-click toggles 100 ↔ 200 %
 *   - Fit-to-Screen
 *   - Click-and-drag panning when zoomed
 *   - Image enhancement filters (invert, contrast, brightness) — presentation-layer only
 *   - Keyboard shortcuts: Esc, +/=, -, 0
 *   - Accessible: aria-labels, role="dialog", focus-trap-aware close
 *   - Does NOT modify the original image source
 */
const MedicalImageModal = ({ zoomedImage, onClose }) => {
    const [zoomScale, setZoomScale] = useState(1);
    const [panPosition, setPanPosition] = useState({ x: 0, y: 0 });
    const [isDragging, setIsDragging] = useState(false);
    const [dragStart, setDragStart] = useState({ x: 0, y: 0 });
    const [isInverted, setIsInverted] = useState(false);
    const [isHighContrast, setIsHighContrast] = useState(false);
    const [isBright, setIsBright] = useState(false);
    const modalViewerRef = useRef(null);
    const backdropRef = useRef(null);

    // Min / Max zoom
    const MIN_ZOOM = 0.25;
    const MAX_ZOOM = 5; // 500 %

    // Reset all state when image changes
    useEffect(() => {
        if (zoomedImage) {
            setZoomScale(1);
            setPanPosition({ x: 0, y: 0 });
            setIsInverted(false);
            setIsHighContrast(false);
            setIsBright(false);
            setIsDragging(false);
            document.body.style.overflow = 'hidden';
            // Focus the backdrop for keyboard handling
            requestAnimationFrame(() => backdropRef.current?.focus());
        } else {
            document.body.style.overflow = 'unset';
        }
        return () => {
            document.body.style.overflow = 'unset';
        };
    }, [zoomedImage]);

    // Keyboard shortcuts — scoped to open modal
    useEffect(() => {
        const handleKeyDown = (e) => {
            if (!zoomedImage) return;
            // Don't capture when user is inside a text input elsewhere
            const tag = e.target.tagName;
            if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

            if (e.key === 'Escape') { onClose(); return; }
            if (e.key === '+' || e.key === '=') {
                e.preventDefault();
                setZoomScale(prev => Math.min(Math.round((prev + 0.25) * 100) / 100, MAX_ZOOM));
            }
            if (e.key === '-' || e.key === '_') {
                e.preventDefault();
                setZoomScale(prev => Math.max(Math.round((prev - 0.25) * 100) / 100, MIN_ZOOM));
            }
            if (e.key === '0') {
                setZoomScale(1);
                setPanPosition({ x: 0, y: 0 });
            }
        };
        window.addEventListener('keydown', handleKeyDown);
        return () => window.removeEventListener('keydown', handleKeyDown);
    }, [zoomedImage, onClose]);

    // Mouse-wheel zoom (non-passive)
    useEffect(() => {
        const viewer = modalViewerRef.current;
        if (!viewer || !zoomedImage) return;
        const onWheel = (e) => {
            e.preventDefault();
            const delta = e.deltaY < 0 ? 0.2 : -0.2;
            setZoomScale(prev => Math.min(Math.max(MIN_ZOOM, Math.round((prev + delta) * 100) / 100), MAX_ZOOM));
        };
        viewer.addEventListener('wheel', onWheel, { passive: false });
        return () => viewer.removeEventListener('wheel', onWheel);
    }, [zoomedImage]);

    const resetAll = useCallback(() => {
        setZoomScale(1);
        setPanPosition({ x: 0, y: 0 });
        setIsInverted(false);
        setIsHighContrast(false);
        setIsBright(false);
    }, []);

    const fitToScreen = useCallback(() => {
        setZoomScale(1);
        setPanPosition({ x: 0, y: 0 });
    }, []);

    if (!zoomedImage) return null;

    // Build CSS filter string
    let filterEffects = [];
    if (isInverted) filterEffects.push('invert(1)');
    if (isHighContrast) filterEffects.push('contrast(1.65)');
    if (isBright) filterEffects.push('brightness(1.3)');
    const imageFilter = filterEffects.length > 0 ? filterEffects.join(' ') : 'none';

    const handleMouseDown = (e) => {
        if (e.button !== 0) return;
        setIsDragging(true);
        setDragStart({
            x: e.clientX - panPosition.x,
            y: e.clientY - panPosition.y
        });
    };

    const handleMouseMove = (e) => {
        if (!isDragging) return;
        setPanPosition({
            x: e.clientX - dragStart.x,
            y: e.clientY - dragStart.y
        });
    };

    const handleMouseUp = () => {
        setIsDragging(false);
    };

    // Touch handlers for mobile panning
    const handleTouchStart = (e) => {
        if (e.touches.length !== 1) return;
        const touch = e.touches[0];
        setIsDragging(true);
        setDragStart({
            x: touch.clientX - panPosition.x,
            y: touch.clientY - panPosition.y
        });
    };

    const handleTouchMove = (e) => {
        if (!isDragging || e.touches.length !== 1) return;
        const touch = e.touches[0];
        setPanPosition({
            x: touch.clientX - dragStart.x,
            y: touch.clientY - dragStart.y
        });
    };

    const handleTouchEnd = () => {
        setIsDragging(false);
    };

    const handleDoubleClick = () => {
        if (zoomScale > 1.2) {
            setZoomScale(1);
            setPanPosition({ x: 0, y: 0 });
        } else {
            setZoomScale(2);
        }
    };

    const zoomPercent = Math.round(zoomScale * 100);
    const hasEnhancements = isInverted || isHighContrast || isBright;

    return (
        <div
            ref={backdropRef}
            className="medical-zoom-modal-backdrop"
            onClick={onClose}
            role="dialog"
            aria-modal="true"
            aria-label={`Medical Image Viewer — ${zoomedImage.title || 'Diagnostic Scan'}`}
            tabIndex={-1}
        >
            {/* Header Toolbar */}
            <div className="medical-zoom-modal-header" onClick={e => e.stopPropagation()}>
                <div className="medical-zoom-modal-title">
                    <span style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        width: '32px',
                        height: '32px',
                        borderRadius: '50%',
                        background: 'linear-gradient(135deg, #0ea5e9, #06b6d4)',
                        color: '#fff',
                        flexShrink: 0
                    }}>
                        <ZoomIn size={18} />
                    </span>
                    <div>
                        <div style={{ color: '#fff', fontWeight: 'bold', fontSize: '1.05rem', display: 'flex', alignItems: 'center', gap: '8px' }}>
                            <span>{zoomedImage.title || 'Diagnostic Scan View'}</span>
                            <span style={{
                                fontSize: '0.75rem',
                                fontWeight: 'bold',
                                padding: '2px 8px',
                                borderRadius: '12px',
                                background: 'rgba(0, 212, 255, 0.15)',
                                color: '#00d4ff',
                                border: '1px solid rgba(0, 212, 255, 0.3)'
                            }}>
                                {zoomPercent}%
                            </span>
                        </div>
                        {zoomedImage.subtitle && (
                            <div style={{ color: '#94a3b8', fontSize: '0.8rem' }}>{zoomedImage.subtitle}</div>
                        )}
                    </div>
                </div>

                {/* Controls Toolbar */}
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                    {/* Zoom in/out */}
                    <div className="medical-zoom-modal-toolbar">
                        <button
                            className="medical-zoom-btn"
                            onClick={() => setZoomScale(prev => Math.max(MIN_ZOOM, Math.round((prev - 0.25) * 100) / 100))}
                            title="Zoom Out (−)"
                            aria-label="Zoom out"
                        >
                            <ZoomOut size={16} />
                        </button>
                        <span style={{ color: '#00d4ff', fontWeight: '600', fontSize: '0.85rem', minWidth: '46px', textAlign: 'center' }}>
                            {zoomPercent}%
                        </span>
                        <button
                            className="medical-zoom-btn"
                            onClick={() => setZoomScale(prev => Math.min(MAX_ZOOM, Math.round((prev + 0.25) * 100) / 100))}
                            title="Zoom In (+)"
                            aria-label="Zoom in"
                        >
                            <ZoomIn size={16} />
                        </button>
                        <button
                            className="medical-zoom-btn"
                            onClick={fitToScreen}
                            title="Fit to Screen"
                            aria-label="Fit image to screen"
                            style={{ borderLeft: '1px solid rgba(255,255,255,0.1)', paddingLeft: '8px' }}
                        >
                            <Maximize2 size={15} /> Fit
                        </button>
                        <button
                            className="medical-zoom-btn"
                            onClick={resetAll}
                            title="Reset All (Zoom + Enhancements)"
                            aria-label="Reset zoom and enhancements"
                        >
                            <RotateCcw size={15} /> Reset
                        </button>
                    </div>

                    {/* Quick scale presets */}
                    <div className="medical-zoom-modal-toolbar">
                        {[1, 1.5, 2, 3].map(lvl => (
                            <button
                                key={lvl}
                                className={`medical-zoom-btn ${Math.round(zoomScale * 10) === Math.round(lvl * 10) ? 'active' : ''}`}
                                onClick={() => { setZoomScale(lvl); if (lvl === 1) setPanPosition({ x: 0, y: 0 }); }}
                                style={{ padding: '4px 8px', fontSize: '0.8rem' }}
                                aria-label={`Set zoom to ${lvl * 100} percent`}
                            >
                                {lvl * 100}%
                            </button>
                        ))}
                    </div>

                    {/* Medical Diagnostic Enhancement Filters */}
                    <div className="medical-zoom-modal-toolbar">
                        <button
                            className={`medical-zoom-btn ${isInverted ? 'active' : ''}`}
                            onClick={() => setIsInverted(v => !v)}
                            title="Invert / Negative View — visualization aid only"
                            aria-label="Toggle invert filter"
                            aria-pressed={isInverted}
                        >
                            Invert
                        </button>
                        <button
                            className={`medical-zoom-btn ${isHighContrast ? 'active' : ''}`}
                            onClick={() => setIsHighContrast(v => !v)}
                            title="High Contrast — visualization aid only"
                            aria-label="Toggle high contrast filter"
                            aria-pressed={isHighContrast}
                        >
                            <Contrast size={15} /> Contrast
                        </button>
                        <button
                            className={`medical-zoom-btn ${isBright ? 'active' : ''}`}
                            onClick={() => setIsBright(v => !v)}
                            title="Brightness Boost — visualization aid only"
                            aria-label="Toggle brightness boost"
                            aria-pressed={isBright}
                        >
                            <Sun size={15} /> Bright
                        </button>
                        {hasEnhancements && (
                            <button
                                className="medical-zoom-btn"
                                onClick={() => { setIsInverted(false); setIsHighContrast(false); setIsBright(false); }}
                                title="Reset Enhancements"
                                aria-label="Reset all image enhancements"
                                style={{ borderLeft: '1px solid rgba(255,255,255,0.1)', paddingLeft: '8px', color: '#f59e0b' }}
                            >
                                Reset Filters
                            </button>
                        )}
                    </div>

                    {/* Close button */}
                    <button
                        className="medical-zoom-btn"
                        onClick={onClose}
                        style={{
                            background: 'rgba(239, 68, 68, 0.15)',
                            color: '#ef4444',
                            border: '1px solid rgba(239, 68, 68, 0.3)',
                            padding: '6px 12px',
                            fontWeight: 'bold'
                        }}
                        title="Close (Esc)"
                        aria-label="Close medical image viewer"
                    >
                        <X size={18} /> Close
                    </button>
                </div>
            </div>

            {/* Canvas Viewer Area */}
            <div
                ref={modalViewerRef}
                className="medical-zoom-canvas-area"
                onClick={onClose}
                onMouseDown={handleMouseDown}
                onMouseMove={handleMouseMove}
                onMouseUp={handleMouseUp}
                onMouseLeave={handleMouseUp}
                onTouchStart={handleTouchStart}
                onTouchMove={handleTouchMove}
                onTouchEnd={handleTouchEnd}
                style={{
                    cursor: zoomScale > 1 ? (isDragging ? 'grabbing' : 'grab') : 'zoom-in'
                }}
            >
                <div
                    onClick={e => e.stopPropagation()}
                    onDoubleClick={handleDoubleClick}
                    style={{
                        display: 'inline-block',
                        transformOrigin: 'center center',
                        transform: `translate3d(${panPosition.x}px, ${panPosition.y}px, 0px) scale(${zoomScale})`,
                        transition: isDragging ? 'none' : 'transform 0.15s cubic-bezier(0.2, 0, 0, 1)',
                        userSelect: 'none',
                        willChange: 'transform'
                    }}
                >
                    <img
                        src={zoomedImage.src}
                        alt={zoomedImage.title || 'Medical diagnostic scan — zoomed view'}
                        draggable={false}
                        style={{
                            display: 'block',
                            maxWidth: '85vw',
                            maxHeight: '78vh',
                            objectFit: 'contain',
                            borderRadius: '8px',
                            border: '1.5px solid rgba(0, 212, 255, 0.4)',
                            boxShadow: '0 25px 60px rgba(0, 0, 0, 0.8), 0 0 40px rgba(0, 212, 255, 0.15)',
                            filter: imageFilter,
                            pointerEvents: 'none'
                        }}
                    />
                </div>
            </div>

            {/* Footer / Helper bar */}
            <div className="medical-zoom-footer" onClick={e => e.stopPropagation()}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '16px', color: '#94a3b8', flexWrap: 'wrap' }}>
                    <span>💡 <strong>Scroll wheel</strong> or <strong>+/−</strong> to zoom</span>
                    <span>• <strong>Click & drag</strong> to pan when zoomed</span>
                    <span>• <strong>Double-click</strong> to toggle 200%</span>
                    <span>• <strong>Esc</strong> to close</span>
                </div>
                <div>
                    {zoomScale > 1 && (
                        <span style={{ color: '#00d4ff' }}>Panning active ({Math.round(panPosition.x)}, {Math.round(panPosition.y)})</span>
                    )}
                    {hasEnhancements && (
                        <span style={{ color: '#f59e0b', marginLeft: '12px' }}>⚡ Enhancements active (visualization only)</span>
                    )}
                </div>
            </div>
        </div>
    );
};

export default MedicalImageModal;
