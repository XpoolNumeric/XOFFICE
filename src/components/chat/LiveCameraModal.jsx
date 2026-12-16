import React, { useState, useEffect, useRef } from 'react';
import { X, RefreshCw, Send, RotateCcw, Camera, AlertCircle, Loader2 } from 'lucide-react';
import './LiveCameraModal.css';

/**
 * LiveCameraModal - Full live viewfinder camera modal for instant photo capture and direct sending.
 */
export default function LiveCameraModal({
    isOpen,
    onClose,
    onSend,
    onFallbackFileInput
}) {
    if (!isOpen) return null;

    return (
        <LiveCameraDialog
            onClose={onClose}
            onSend={onSend}
            onFallbackFileInput={onFallbackFileInput}
        />
    );
}

function LiveCameraDialog({
    onClose,
    onSend,
    onFallbackFileInput
}) {
    const videoRef = useRef(null);
    const streamRef = useRef(null);
    const previewUrlRef = useRef(null);
    const [facingMode, setFacingMode] = useState('environment'); // 'environment' | 'user'
    const [isStarting, setIsStarting] = useState(true);
    const [cameraError, setCameraError] = useState(null);
    const [capturedImage, setCapturedImage] = useState(null); // { blob, previewUrl }
    const [caption, setCaption] = useState('');
    const [isSending, setIsSending] = useState(false);

    // Stop active camera stream helper
    const stopStream = () => {
        if (streamRef.current) {
            try {
                streamRef.current.getTracks().forEach(track => {
                    track.stop();
                });
            } catch (err) {
                console.warn('Error stopping camera tracks:', err);
            }
            streamRef.current = null;
        }
    };

    // Initialize or switch camera
    const startCamera = async (mode = facingMode) => {
        setIsStarting(true);
        setCameraError(null);
        stopStream();

        if (!navigator?.mediaDevices?.getUserMedia) {
            setCameraError('Live camera is not supported in this browser.');
            setIsStarting(false);
            return;
        }

        try {
            const constraints = {
                video: {
                    facingMode: mode,
                    width: { ideal: 1920 },
                    height: { ideal: 1080 }
                },
                audio: false
            };

            let stream;
            try {
                stream = await navigator.mediaDevices.getUserMedia(constraints);
            } catch (strictErr) {
                // Fallback to basic video constraint if exact facingMode fails
                console.warn('Strict camera constraints failed, attempting fallback:', strictErr);
                stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
            }

            streamRef.current = stream;
            if (videoRef.current) {
                videoRef.current.srcObject = stream;
                await videoRef.current.play().catch(playErr => {
                    console.warn('Video play error:', playErr);
                });
            }
            setIsStarting(false);
        } catch (err) {
            console.error('Camera access error:', err);
            let msg = 'Camera access was denied or no camera device is available.';
            if (err.name === 'NotAllowedError') {
                msg = 'Camera permission denied. Please allow camera access in your browser settings.';
            } else if (err.name === 'NotFoundError' || err.name === 'DevicesNotFoundError') {
                msg = 'No camera device found on this system.';
            }
            setCameraError(msg);
            setIsStarting(false);
        }
    };

    // Open/close lifecycle (camera initializes after mount without synchronous setState in effect)
    useEffect(() => {
        let cancelled = false;
        const initTimer = setTimeout(() => {
            if (!cancelled) {
                startCamera('environment');
            }
        }, 0);

        return () => {
            cancelled = true;
            clearTimeout(initTimer);
            stopStream();
            if (previewUrlRef.current) {
                URL.revokeObjectURL(previewUrlRef.current);
                previewUrlRef.current = null;
            }
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // Flip Camera between Rear and Front
    const handleFlipCamera = () => {
        const nextMode = facingMode === 'environment' ? 'user' : 'environment';
        setFacingMode(nextMode);
        startCamera(nextMode);
    };

    // Take snapshot from live video feed
    const handleCaptureSnapshot = () => {
        const video = videoRef.current;
        if (!video) return;

        const width = video.videoWidth || 1280;
        const height = video.videoHeight || 720;

        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');

        // Mirror front camera if user mode
        if (facingMode === 'user') {
            ctx.translate(width, 0);
            ctx.scale(-1, 1);
        }

        ctx.drawImage(video, 0, 0, width, height);

        canvas.toBlob((blob) => {
            if (!blob) {
                console.error('Canvas toBlob returned null');
                return;
            }
            const previewUrl = URL.createObjectURL(blob);
            previewUrlRef.current = previewUrl;
            setCapturedImage({ blob, previewUrl });
            // Pause video stream while previewing
            if (videoRef.current) {
                videoRef.current.pause();
            }
        }, 'image/jpeg', 0.92);
    };

    const handleRetake = () => {
        if (capturedImage?.previewUrl) {
            URL.revokeObjectURL(capturedImage.previewUrl);
        }
        previewUrlRef.current = null;
        setCapturedImage(null);
        if (videoRef.current && streamRef.current) {
            videoRef.current.play().catch(() => {});
        } else {
            startCamera(facingMode);
        }
    };

    // Direct Send Captured Photo
    const handleSendPhoto = async () => {
        if (!capturedImage?.blob || isSending) return;
        setIsSending(true);
        try {
            await onSend(capturedImage.blob, caption);
            handleClose();
        } catch (err) {
            console.error('Failed to direct-send photo:', err);
            setIsSending(false);
        }
    };

    const handleClose = () => {
        stopStream();
        if (capturedImage?.previewUrl) {
            URL.revokeObjectURL(capturedImage.previewUrl);
        }
        previewUrlRef.current = null;
        setCapturedImage(null);
        onClose();
    };

    return (
        <div className="wa-camera-modal-overlay" onClick={handleClose}>
            <div 
                className="wa-camera-modal-container"
                onClick={(e) => e.stopPropagation()}
            >
                {/* 1. Header Bar */}
                <div className="wa-camera-topbar">
                    <button 
                        type="button" 
                        onClick={handleClose} 
                        className="wa-camera-control-btn"
                        title="Close camera"
                    >
                        <X size={22} />
                    </button>

                    <div className="wa-camera-badge">
                        <span className="wa-camera-live-pulse" />
                        <span>{capturedImage ? 'Preview' : (facingMode === 'user' ? 'Front Camera' : 'Camera')}</span>
                    </div>

                    {!capturedImage && !cameraError && (
                        <button 
                            type="button" 
                            onClick={handleFlipCamera} 
                            className="wa-camera-control-btn"
                            title="Flip camera"
                        >
                            <RefreshCw size={20} />
                        </button>
                    )}
                    {(capturedImage || cameraError) && <div style={{ width: 44 }} />}
                </div>

                {/* 2. Video Viewfinder or Captured Image Viewport */}
                <div className="wa-camera-viewport">
                    {cameraError ? (
                        <div className="wa-camera-error-container">
                            <div className="wa-camera-error-icon">
                                <AlertCircle size={32} />
                            </div>
                            <h3 className="font-semibold text-lg">Camera Access Issue</h3>
                            <p className="text-sm text-slate-300">{cameraError}</p>
                            
                            {onFallbackFileInput && (
                                <button 
                                    type="button" 
                                    className="wa-camera-fallback-btn"
                                    onClick={() => {
                                        handleClose();
                                        onFallbackFileInput();
                                    }}
                                >
                                    <Camera size={18} />
                                    <span>Take or Select from Device</span>
                                </button>
                            )}
                        </div>
                    ) : capturedImage ? (
                        <img 
                            src={capturedImage.previewUrl} 
                            alt="Captured snapshot" 
                            className="wa-camera-preview-img"
                        />
                    ) : (
                        <>
                            <video 
                                ref={videoRef} 
                                autoPlay 
                                playsInline 
                                muted 
                                className={`wa-camera-video ${facingMode === 'user' ? 'mirrored' : ''}`}
                            />
                            <div className="wa-camera-frame-guide" />
                            {isStarting && (
                                <div className="absolute inset-0 flex items-center justify-center bg-black/60 z-10 text-white gap-2">
                                    <Loader2 size={28} className="animate-spin text-emerald-400" />
                                    <span>Starting camera...</span>
                                </div>
                            )}
                        </>
                    )}
                </div>

                {/* 3. Bottom Controls Panel */}
                {!cameraError && (
                    <div className="wa-camera-bottom-panel">
                        {capturedImage ? (
                            <>
                                {/* Caption Input */}
                                <div className="wa-camera-caption-row">
                                    <input 
                                        type="text"
                                        value={caption}
                                        onChange={(e) => setCaption(e.target.value)}
                                        onKeyDown={(e) => {
                                            if (e.key === 'Enter' && !isSending) {
                                                e.preventDefault();
                                                handleSendPhoto();
                                            }
                                        }}
                                        placeholder="Add a caption... (optional)"
                                        className="wa-camera-caption-input"
                                        autoFocus
                                    />
                                </div>

                                {/* Retake & Send Action Row */}
                                <div className="wa-camera-actions-row">
                                    <button 
                                        type="button" 
                                        onClick={handleRetake} 
                                        className="wa-camera-retake-btn"
                                        disabled={isSending}
                                    >
                                        <RotateCcw size={18} />
                                        <span>Retake</span>
                                    </button>

                                    <button 
                                        type="button" 
                                        onClick={handleSendPhoto} 
                                        className="wa-camera-send-btn"
                                        disabled={isSending}
                                    >
                                        {isSending ? (
                                            <>
                                                <Loader2 size={18} className="animate-spin" />
                                                <span>Sending...</span>
                                            </>
                                        ) : (
                                            <>
                                                <span>Send Photo</span>
                                                <Send size={18} />
                                            </>
                                        )}
                                    </button>
                                </div>
                            </>
                        ) : (
                            /* Live Viewfinder: Shutter Button */
                            <div className="wa-camera-shutter-row">
                                <button 
                                    type="button" 
                                    onClick={handleCaptureSnapshot} 
                                    className="wa-camera-shutter-btn"
                                    title="Take photo"
                                    disabled={isStarting}
                                >
                                    <div className="wa-camera-shutter-inner" />
                                </button>
                            </div>
                        )}
                    </div>
                )}
            </div>
        </div>
    );
}
