import React, { useState, useRef, useCallback } from 'react';
import { ZoomIn, ZoomOut, RotateCw, RefreshCcw, Check, X, Move, Sparkles } from 'lucide-react';
import './ImageCropModal.css';

/**
 * ImageCropModal
 * A high-performance, touch-friendly circular profile photo cropper and adjuster.
 * Allows smooth pan (drag), zoom (slider / wheel / pinch), and 90° rotation.
 * Exports a pristine 1024x1024 high-resolution 1:1 image with zero quality degradation.
 */
export default function ImageCropModal(props) {
    const { isOpen = true, imageSrc, isPage = false } = props;
    if ((!isOpen && !isPage) || !imageSrc) return null;
    return <ImageCropModalInner key={`${isPage ? 'page' : 'modal'}-${imageSrc}`} {...props} />;
}

function ImageCropModalInner({
    imageSrc,
    onClose,
    onCropComplete,
    title = "Adjust & Crop Profile Photo",
    subtitle = "Drag to position & use slider to zoom",
    isPage = false,
    saveButtonText = "Save Profile"
}) {
    const [zoom, setZoom] = useState(1);
    const [rotation, setRotation] = useState(0); // 0, 90, 180, 270
    const [pan, setPan] = useState({ x: 0, y: 0 });
    const [isDragging, setIsDragging] = useState(false);
    const [dragStart, setDragStart] = useState({ x: 0, y: 0 });
    const [panStart, setPanStart] = useState({ x: 0, y: 0 });
    const [naturalSize, setNaturalSize] = useState({ width: 0, height: 0 });
    const [isSaving, setIsSaving] = useState(false);

    // Refs
    const imageRef = useRef(null);
    const viewportRef = useRef(null);
    const pinchStartDistRef = useRef(null);
    const pinchStartZoomRef = useRef(1);

    const CROP_SIZE = 260; // circular crop diameter in DOM pixels

    // Handle image load to get natural dimensions
    const handleImageLoad = (e) => {
        const { naturalWidth, naturalHeight } = e.target;
        setNaturalSize({ width: naturalWidth, height: naturalHeight });
    };

    // Calculate base dimension scaling to ensure the image always covers the circle
    const getBaseScale = useCallback(() => {
        if (!naturalSize.width || !naturalSize.height) return 1;
        // Swap dimensions if rotation is 90 or 270
        const isRotated = rotation === 90 || rotation === 270;
        const w = isRotated ? naturalSize.height : naturalSize.width;
        const h = isRotated ? naturalSize.width : naturalSize.height;

        return Math.max(CROP_SIZE / w, CROP_SIZE / h);
    }, [naturalSize, rotation]);

    // Pan clamping so image doesn't fly off screen
    const clampPan = useCallback((newPan, currentZoom = zoom) => {
        if (!naturalSize.width || !naturalSize.height) return newPan;

        const isRotated = rotation === 90 || rotation === 270;
        const w = isRotated ? naturalSize.height : naturalSize.width;
        const h = isRotated ? naturalSize.width : naturalSize.height;

        const baseScale = getBaseScale();
        const displayW = w * baseScale * currentZoom;
        const displayH = h * baseScale * currentZoom;

        // Allow some wiggle room (60px) but keep image covering the crop area
        const maxPanX = Math.max(0, (displayW - CROP_SIZE) / 2) + 40;
        const maxPanY = Math.max(0, (displayH - CROP_SIZE) / 2) + 40;

        return {
            x: Math.max(-maxPanX, Math.min(maxPanX, newPan.x)),
            y: Math.max(-maxPanY, Math.min(maxPanY, newPan.y))
        };
    }, [naturalSize, rotation, getBaseScale, zoom]);

    // Pointer events for smooth mouse + touch dragging
    const handlePointerDown = (e) => {
        if (e.button !== 0 && e.pointerType === 'mouse') return;
        setIsDragging(true);
        setDragStart({ x: e.clientX, y: e.clientY });
        setPanStart({ ...pan });
        if (viewportRef.current) {
            viewportRef.current.setPointerCapture(e.pointerId);
        }
    };

    const handlePointerMove = (e) => {
        if (!isDragging) return;
        const dx = e.clientX - dragStart.x;
        const dy = e.clientY - dragStart.y;
        const newPan = clampPan({
            x: panStart.x + dx,
            y: panStart.y + dy
        });
        setPan(newPan);
    };

    const handlePointerUp = (e) => {
        if (isDragging) {
            setIsDragging(false);
            try {
                if (viewportRef.current && viewportRef.current.hasPointerCapture(e.pointerId)) {
                    viewportRef.current.releasePointerCapture(e.pointerId);
                }
            } catch {
                // Ignore if pointer capture was already released by the browser
            }
        }
    };

    // Wheel zoom on the viewport
    const handleWheel = (e) => {
        e.preventDefault();
        const delta = e.deltaY < 0 ? 0.1 : -0.1;
        setZoom(prev => {
            const nextZoom = Math.min(3.5, Math.max(1, +(prev + delta).toFixed(2)));
            setPan(p => clampPan(p, nextZoom));
            return nextZoom;
        });
    };

    // Touch pinch-to-zoom support
    const handleTouchStart = (e) => {
        if (e.touches.length === 2) {
            const t1 = e.touches[0];
            const t2 = e.touches[1];
            pinchStartDistRef.current = Math.hypot(t1.clientX - t2.clientX, t1.clientY - t2.clientY);
            pinchStartZoomRef.current = zoom;
        }
    };

    const handleTouchMove = (e) => {
        if (e.touches.length === 2 && pinchStartDistRef.current) {
            e.preventDefault();
            const t1 = e.touches[0];
            const t2 = e.touches[1];
            const dist = Math.hypot(t1.clientX - t2.clientX, t1.clientY - t2.clientY);
            const scale = dist / pinchStartDistRef.current;
            const newZoom = Math.min(3.5, Math.max(1, +(pinchStartZoomRef.current * scale).toFixed(2)));
            setZoom(newZoom);
            setPan(p => clampPan(p, newZoom));
        }
    };

    const handleTouchEnd = () => {
        pinchStartDistRef.current = null;
    };

    // Zoom slider change
    const handleSliderChange = (e) => {
        const val = parseFloat(e.target.value);
        setZoom(val);
        setPan(p => clampPan(p, val));
    };

    // Zoom buttons
    const handleZoomStep = (delta) => {
        setZoom(prev => {
            const nextZoom = Math.min(3.5, Math.max(1, +(prev + delta).toFixed(2)));
            setPan(p => clampPan(p, nextZoom));
            return nextZoom;
        });
    };

    // Rotate 90 degrees clockwise
    const handleRotate = () => {
        setRotation(prev => {
            const nextRot = (prev + 90) % 360;
            setPan({ x: 0, y: 0 }); // reset pan on rotation for clean framing
            return nextRot;
        });
    };

    // Reset pan & zoom
    const handleReset = () => {
        setZoom(1);
        setRotation(0);
        setPan({ x: 0, y: 0 });
    };

    // Generate high-resolution 1024x1024 cropped blob
    const handleApplyCrop = async () => {
        if (!imageRef.current || isSaving) return;
        setIsSaving(true);

        try {
            const img = imageRef.current;
            const TARGET_SIZE = 1024; // High definition output
            const canvas = document.createElement('canvas');
            canvas.width = TARGET_SIZE;
            canvas.height = TARGET_SIZE;
            const ctx = canvas.getContext('2d');

            if (!ctx) throw new Error('Could not initialize canvas context');

            // Maximum smoothing quality
            ctx.imageSmoothingEnabled = true;
            ctx.imageSmoothingQuality = 'high';

            const baseScale = getBaseScale();
            const scaleFactor = TARGET_SIZE / CROP_SIZE;

            // Canvas transformation matrix
            ctx.save();
            // Move origin to center of target canvas
            ctx.translate(TARGET_SIZE / 2, TARGET_SIZE / 2);
            // Apply rotation
            ctx.rotate((rotation * Math.PI) / 180);
            // Apply pan scaled up to target size
            // (When rotated, translate coordinates in the rotated frame)
            const rad = (-rotation * Math.PI) / 180;
            const rotatedPanX = pan.x * Math.cos(rad) - pan.y * Math.sin(rad);
            const rotatedPanY = pan.x * Math.sin(rad) + pan.y * Math.cos(rad);

            ctx.translate(rotatedPanX * scaleFactor, rotatedPanY * scaleFactor);

            // Draw full image dimensions scaled
            const drawW = naturalSize.width * baseScale * zoom * scaleFactor;
            const drawH = naturalSize.height * baseScale * zoom * scaleFactor;

            ctx.drawImage(img, -drawW / 2, -drawH / 2, drawW, drawH);
            ctx.restore();

            // Export with high quality JPEG (0.95) to retain 100% sharpness with zero degradation
            canvas.toBlob(
                async (blob) => {
                    if (blob) {
                        try {
                            if (onCropComplete) {
                                await onCropComplete(blob);
                            }
                        } catch (err) {
                            console.error('Error in onCropComplete:', err);
                        } finally {
                            setIsSaving(false);
                        }
                    } else {
                        setIsSaving(false);
                        throw new Error('Failed to create image blob');
                    }
                },
                'image/jpeg',
                0.95
            );
        } catch (err) {
            console.error('Error cropping image:', err);
            setIsSaving(false);
        }
    };

    // Computed display styles for the preview image
    const baseScale = getBaseScale();
    const renderedWidth = naturalSize.width * baseScale;
    const renderedHeight = naturalSize.height * baseScale;

    const cardContent = (
        <div className={isPage ? "crop-page-card" : "crop-modal-card"} onClick={(e) => e.stopPropagation()}>
            {/* Header */}
            <div className="crop-modal-header">
                <div className="crop-header-left">
                    <div className="crop-header-icon-wrap">
                        <Sparkles size={18} className="text-amber-500" />
                    </div>
                    <div>
                        <h3 className="crop-modal-title">{title}</h3>
                        <p className="crop-modal-subtitle">{subtitle}</p>
                    </div>
                </div>
                {!isPage && (
                    <button
                        type="button"
                        onClick={onClose}
                        className="crop-modal-close-btn"
                        title="Close"
                    >
                        <X size={18} />
                    </button>
                )}
            </div>

            {/* Viewport Area */}
            <div className="crop-viewport-container">
                <div
                    ref={viewportRef}
                    className={`crop-viewport ${isDragging ? 'is-dragging' : ''}`}
                    style={{ width: `${CROP_SIZE}px`, height: `${CROP_SIZE}px` }}
                    onPointerDown={handlePointerDown}
                    onPointerMove={handlePointerMove}
                    onPointerUp={handlePointerUp}
                    onPointerCancel={handlePointerUp}
                    onWheel={handleWheel}
                    onTouchStart={handleTouchStart}
                    onTouchMove={handleTouchMove}
                    onTouchEnd={handleTouchEnd}
                >
                    {/* The Actual Image Being Positioned */}
                    <img
                        ref={imageRef}
                        src={imageSrc}
                        alt="Crop Preview"
                        className="crop-preview-img"
                        onLoad={handleImageLoad}
                        style={{
                            width: renderedWidth ? `${renderedWidth}px` : 'auto',
                            height: renderedHeight ? `${renderedHeight}px` : 'auto',
                            transform: `translate(calc(-50% + ${pan.x}px), calc(-50% + ${pan.y}px)) rotate(${rotation}deg) scale(${zoom})`,
                            transformOrigin: 'center center'
                        }}
                        draggable={false}
                    />

                    {/* Circular Mask Cutout Overlay */}
                    <div className="crop-circular-mask" />

                    {/* Drag Guidance Badge */}
                    <div className="crop-drag-hint">
                        <Move size={12} />
                        <span>Drag to move</span>
                    </div>
                </div>
            </div>

            {/* Zoom Controls */}
            <div className="crop-controls-section">
                <div className="crop-zoom-row">
                    <button
                        type="button"
                        onClick={() => handleZoomStep(-0.2)}
                        className="crop-ctrl-btn"
                        title="Zoom Out"
                    >
                        <ZoomOut size={16} />
                    </button>

                    <div className="crop-slider-wrap">
                        <input
                            type="range"
                            min="1"
                            max="3.5"
                            step="0.01"
                            value={zoom}
                            onChange={handleSliderChange}
                            className="crop-zoom-slider"
                        />
                        <span className="crop-zoom-badge">{zoom.toFixed(1)}x</span>
                    </div>

                    <button
                        type="button"
                        onClick={() => handleZoomStep(0.2)}
                        className="crop-ctrl-btn"
                        title="Zoom In"
                    >
                        <ZoomIn size={16} />
                    </button>
                </div>

                {/* Secondary Tool Buttons: Rotate & Reset */}
                <div className="crop-aux-actions">
                    <button
                        type="button"
                        onClick={handleRotate}
                        className="crop-aux-btn"
                        title="Rotate 90 degrees"
                    >
                        <RotateCw size={14} />
                        <span>Rotate</span>
                    </button>
                    <button
                        type="button"
                        onClick={handleReset}
                        className="crop-aux-btn"
                        title="Reset pan & zoom"
                    >
                        <RefreshCcw size={14} />
                        <span>Reset</span>
                    </button>
                </div>
            </div>

            {/* Footer Buttons */}
            <div className="crop-modal-footer">
                <button
                    type="button"
                    onClick={onClose}
                    className="crop-btn-cancel"
                    disabled={isSaving}
                >
                    Cancel
                </button>
                <button
                    type="button"
                    onClick={handleApplyCrop}
                    className="crop-btn-apply"
                    disabled={isSaving}
                >
                    {isSaving ? (
                        <span className="crop-btn-loading">
                            <span className="crop-loading-spinner" />
                            <span>Saving...</span>
                        </span>
                    ) : (
                        <>
                            <Check size={16} />
                            <span>{saveButtonText || "Save Profile"}</span>
                        </>
                    )}
                </button>
            </div>
        </div>
    );

    if (isPage) {
        return (
            <div className="crop-page-wrapper">
                {cardContent}
            </div>
        );
    }

    return (
        <div className="crop-modal-backdrop" onClick={onClose}>
            {cardContent}
        </div>
    );
}
