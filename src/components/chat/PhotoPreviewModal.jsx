import React, { useState, useEffect, useRef } from 'react';
import { 
    X, Trash2, Send, Plus, ChevronLeft, ChevronRight, 
    Image as ImageIcon, Loader2, List, LayoutGrid
} from 'lucide-react';

/**
 * Modern Multi-Photo Preview Modal (Light Theme)
 * Matching User Request (Image 3: Scrollable photo feed & Image 2: Multi-photo review)
 */
export default function PhotoPreviewModal({
    isOpen,
    photos = [], // Array of { file, previewUrl, id }
    recipientName = 'Chat',
    onClose,
    onSend, // (caption, photos) => void
    onAddMore, // () => void
    onRemovePhoto, // (index) => void
    isUploading = false
}) {
    if (!isOpen || !photos || photos.length === 0) return null;

    return (
        <PhotoPreviewDialog
            photos={photos}
            recipientName={recipientName}
            onClose={onClose}
            onSend={onSend}
            onAddMore={onAddMore}
            onRemovePhoto={onRemovePhoto}
            isUploading={isUploading}
        />
    );
}

function PhotoPreviewDialog({
    photos,
    recipientName,
    onClose,
    onSend,
    onAddMore,
    onRemovePhoto,
    isUploading
}) {
    const [currentIndex, setCurrentIndex] = useState(0);
    const [caption, setCaption] = useState('');
    // Mode: 'scroll' (Image 3 vertical scrollable list) vs 'single' (focused stage)
    const [viewMode, setViewMode] = useState(() => (photos.length > 1 ? 'scroll' : 'single'));
    const inputRef = useRef(null);

    useEffect(() => {
        const focusTimer = setTimeout(() => inputRef.current?.focus(), 150);
        return () => clearTimeout(focusTimer);
    }, []);

    const safeIndex = Math.min(currentIndex, Math.max(0, photos.length - 1));
    const currentPhoto = photos[safeIndex] || photos[0];

    const handlePrev = () => {
        setCurrentIndex(prev => (prev > 0 ? prev - 1 : photos.length - 1));
    };

    const handleNext = () => {
        setCurrentIndex(prev => (prev < photos.length - 1 ? prev + 1 : 0));
    };

    const handleKeyDown = (e) => {
        if (e.key === 'Escape') {
            onClose();
        } else if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            if (!isUploading) {
                onSend(caption, photos);
            }
        }
    };

    return (
        <div className="wa-photo-preview-overlay" onKeyDown={handleKeyDown} tabIndex={-1}>
            {/* 1. Top Header Bar (Clean Light Style) */}
            <div className="wa-photo-preview-topbar">
                <button
                    type="button"
                    onClick={onClose}
                    className="wa-photo-top-btn"
                    title="Close preview"
                    aria-label="Close"
                >
                    <X size={20} />
                </button>

                <div className="wa-photo-counter">
                    <span className="wa-photo-counter-bold">
                        {photos.length > 1 ? `${photos.length} Photos Selected` : (currentPhoto.file?.name || 'Photo')}
                    </span>
                    <span className="wa-photo-counter-sub">Review before sending</span>
                </div>

                <div className="wa-photo-top-actions">
                    {photos.length > 1 && (
                        <button
                            type="button"
                            onClick={() => setViewMode(prev => prev === 'scroll' ? 'single' : 'scroll')}
                            className="wa-photo-view-toggle-btn"
                            title={viewMode === 'scroll' ? "Switch to single view" : "Switch to scroll list"}
                        >
                            {viewMode === 'scroll' ? <LayoutGrid size={18} /> : <List size={18} />}
                            <span>{viewMode === 'scroll' ? 'Focus View' : 'Scroll All'}</span>
                        </button>
                    )}

                    {onAddMore && (
                        <button
                            type="button"
                            onClick={onAddMore}
                            className="wa-photo-top-add-btn"
                            title="Add more photos"
                        >
                            <Plus size={18} />
                            <span>Add</span>
                        </button>
                    )}
                </div>
            </div>

            {/* 2. Main Stage: Either Vertical Scrollable Feed (Image 3) OR Single Focused Stage */}
            {viewMode === 'scroll' && photos.length > 1 ? (
                /* Scrollable Photos Feed matching Image 3 */
                <div className="wa-photo-scroll-feed-container">
                    <div className="wa-photo-scroll-feed">
                        {photos.map((photo, idx) => (
                            <div key={photo.id || idx} className="wa-photo-feed-card">
                                <div className="wa-photo-feed-card-header">
                                    <span className="wa-photo-feed-number">Photo {idx + 1} of {photos.length}</span>
                                    {onRemovePhoto && (
                                        <button
                                            type="button"
                                            onClick={() => onRemovePhoto(idx)}
                                            className="wa-photo-feed-remove-btn"
                                            title="Remove photo"
                                        >
                                            <Trash2 size={16} />
                                        </button>
                                    )}
                                </div>
                                <div className="wa-photo-feed-img-wrap">
                                    <img src={photo.previewUrl} alt={`Photo ${idx + 1}`} loading="lazy" />
                                </div>
                            </div>
                        ))}
                    </div>
                </div>
            ) : (
                /* Single Image Stage with Prev/Next */
                <div className="wa-photo-stage">
                    {photos.length > 1 && (
                        <button
                            type="button"
                            onClick={handlePrev}
                            className="wa-photo-nav-btn left"
                            title="Previous photo"
                        >
                            <ChevronLeft size={24} />
                        </button>
                    )}

                    <div className="wa-photo-img-wrapper">
                        <img
                            src={currentPhoto.previewUrl}
                            alt={`Photo ${safeIndex + 1}`}
                            className="wa-photo-main-img"
                        />
                    </div>

                    {photos.length > 1 && (
                        <button
                            type="button"
                            onClick={handleNext}
                            className="wa-photo-nav-btn right"
                            title="Next photo"
                        >
                            <ChevronRight size={24} />
                        </button>
                    )}
                </div>
            )}

            {/* 3. Bottom Multi-Photo Thumbnail Strip */}
            {photos.length > 1 && (
                <div className="wa-photo-thumbnails-reel">
                    {photos.map((item, idx) => (
                        <div
                            key={item.id || idx}
                            onClick={() => {
                                setCurrentIndex(idx);
                                setViewMode('single');
                            }}
                            className={`wa-photo-thumb-box ${idx === safeIndex ? 'active' : ''}`}
                        >
                            <img src={item.previewUrl} alt={`Thumb ${idx + 1}`} />
                            <span className="wa-photo-thumb-order-badge">
                                {idx + 1}
                            </span>
                        </div>
                    ))}
                </div>
            )}

            {/* 4. Bottom Caption & Send Bar */}
            <div className="wa-photo-bottom-bar">
                <div className="wa-photo-caption-container">
                    <div className="wa-photo-caption-input-box">
                        <ImageIcon size={18} className="wa-photo-caption-icon" />
                        <input
                            ref={inputRef}
                            type="text"
                            value={caption}
                            onChange={(e) => setCaption(e.target.value)}
                            placeholder="Add a caption..."
                            className="wa-photo-caption-input"
                            disabled={isUploading}
                        />
                    </div>
                </div>

                <div className="wa-photo-bottom-actions-row">
                    <div className="wa-photo-recipient-pill">
                        <span>{recipientName}</span>
                    </div>

                    <button
                        type="button"
                        onClick={() => onSend(caption, photos)}
                        className="wa-photo-send-fab"
                        disabled={isUploading}
                        title="Send photos"
                    >
                        {isUploading ? (
                            <Loader2 size={20} className="animate-spin text-white" />
                        ) : (
                            <Send size={18} className="text-white" />
                        )}
                    </button>
                </div>
            </div>
        </div>
    );
}
