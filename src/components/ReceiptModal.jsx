import { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { 
    X, 
    ZoomIn, 
    ZoomOut, 
    RotateCw, 
    Download, 
    ExternalLink, 
    Receipt as ReceiptIcon,
    Calendar,
    User,
    CreditCard,
    AlertCircle
} from 'lucide-react';
import './ReceiptModal.css';

const formatReceiptDate = (dateStr) => {
    if (!dateStr) return 'N/A';
    const parts = String(dateStr).split('-');
    if (parts.length === 3) {
        const [y, m, d] = parts.map(Number);
        const parsed = new Date(y, m - 1, d);
        if (!Number.isNaN(parsed.getTime())) {
            return parsed.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
        }
    }
    const fallback = new Date(dateStr);
    return Number.isNaN(fallback.getTime())
        ? String(dateStr)
        : fallback.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
};

const getReceiptStatusLabel = (status) => {
    if (!status) return '';
    if (status === 'settled') return 'REIMBURSED';
    return status.toUpperCase();
};

export default function ReceiptModal({
    isOpen,
    onClose,
    receiptUrl,
    title = 'Expense Receipt',
    amount = 0,
    date = '',
    employeeName = '',
    paymentMethod = '',
    status = ''
}) {
    const [zoom, setZoom] = useState(1);
    const [rotation, setRotation] = useState(0);
    const [imgError, setImgError] = useState(false);

    // Reset zoom, rotation, and image error when modal opens or url changes
    useEffect(() => {
        if (isOpen) {
            setZoom(1);
            setRotation(0);
            setImgError(false);
        }
    }, [isOpen, receiptUrl]);

    // Handle ESC key to close modal
    useEffect(() => {
        const handleKeyDown = (e) => {
            if (e.key === 'Escape' && isOpen) {
                onClose();
            }
        };
        window.addEventListener('keydown', handleKeyDown);
        return () => window.removeEventListener('keydown', handleKeyDown);
    }, [isOpen, onClose]);

    if (!isOpen) return null;

    const handleZoomIn = () => {
        setZoom(prev => Math.min(prev + 0.25, 3));
    };

    const handleZoomOut = () => {
        setZoom(prev => Math.max(prev - 0.25, 0.5));
    };

    const handleRotate = () => {
        setRotation(prev => (prev + 90) % 360);
    };

    const handleReset = () => {
        setZoom(1);
        setRotation(0);
    };

    const handleDownload = async () => {
        if (!receiptUrl) return;
        const safeName = `receipt_${title.toLowerCase().replace(/[^a-z0-9]+/gi, '_')}_${Date.now()}.png`;
        try {
            if (window.Capacitor?.isNativePlatform() && /^https?:\/\//i.test(receiptUrl)) {
                const { Share } = await import('@capacitor/share');
                await Share.share({
                    title: `${title} Receipt`,
                    url: receiptUrl,
                    dialogTitle: 'Save or Share Receipt'
                });
                return;
            }
            const res = await fetch(receiptUrl);
            const blob = await res.blob();
            const blobUrl = URL.createObjectURL(blob);
            const link = document.createElement('a');
            link.href = blobUrl;
            link.download = safeName;
            document.body.appendChild(link);
            link.click();
            document.body.removeChild(link);
            setTimeout(() => URL.revokeObjectURL(blobUrl), 2500);
        } catch {
            const link = document.createElement('a');
            link.href = receiptUrl;
            link.download = safeName;
            link.target = '_blank';
            link.rel = 'noreferrer';
            document.body.appendChild(link);
            link.click();
            document.body.removeChild(link);
        }
    };

    const modalContent = (
        <div className="receipt-modal-backdrop" onClick={onClose}>
            <div className="receipt-modal-container" onClick={e => e.stopPropagation()}>
                {/* Header Bar */}
                <div className="receipt-modal-header">
                    <div className="receipt-header-top-row">
                        <div className="receipt-header-info">
                            <div className="receipt-icon-badge">
                                <ReceiptIcon size={20} className="text-amber-500" />
                            </div>
                            <div className="receipt-header-text">
                                <h3 className="receipt-title" title={title}>{title}</h3>
                                <div className="receipt-subtitle-row">
                                    <span className="receipt-amount font-mono">
                                        ₹{parseFloat(amount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                    </span>
                                    {status && (
                                        <span className={`receipt-status-pill status-${status}`}>
                                            {getReceiptStatusLabel(status)}
                                        </span>
                                    )}
                                </div>
                            </div>
                        </div>

                        <button
                            type="button"
                            onClick={onClose}
                            className="receipt-close-btn receipt-close-mobile-top"
                            title="Close (Esc)"
                            aria-label="Close modal"
                        >
                            <X size={20} />
                        </button>
                    </div>

                    {/* Toolbar Controls */}
                    <div className="receipt-toolbar" role="toolbar" aria-label="Receipt image controls">
                        <button
                            type="button"
                            onClick={handleZoomIn}
                            className="receipt-tool-btn"
                            title="Zoom In"
                            aria-label="Zoom In"
                        >
                            <ZoomIn size={18} />
                        </button>
                        <button
                            type="button"
                            onClick={handleZoomOut}
                            className="receipt-tool-btn"
                            title="Zoom Out"
                            aria-label="Zoom Out"
                        >
                            <ZoomOut size={18} />
                        </button>
                        <button
                            type="button"
                            onClick={handleRotate}
                            className="receipt-tool-btn"
                            title="Rotate 90°"
                            aria-label="Rotate"
                        >
                            <RotateCw size={18} />
                        </button>
                        {receiptUrl && (
                            <>
                                <button
                                    type="button"
                                    onClick={handleDownload}
                                    className="receipt-tool-btn"
                                    title="Download Receipt"
                                    aria-label="Download Receipt"
                                >
                                    <Download size={18} />
                                </button>
                                <a
                                    href={receiptUrl}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="receipt-tool-btn"
                                    title="Open in new tab"
                                    aria-label="Open in new tab"
                                >
                                    <ExternalLink size={18} />
                                </a>
                            </>
                        )}
                        <button
                            type="button"
                            onClick={onClose}
                            className="receipt-close-btn receipt-close-desktop-end"
                            title="Close (Esc)"
                            aria-label="Close modal"
                        >
                            <X size={20} />
                        </button>
                    </div>
                </div>

                {/* Viewport & Image Container */}
                <div className="receipt-viewport">
                    {receiptUrl && !imgError ? (
                        <div className="receipt-image-stage">
                            <img
                                src={receiptUrl}
                                alt={title}
                                className="receipt-image"
                                style={{
                                    transform: `scale(${zoom}) rotate(${rotation}deg)`,
                                    transition: 'transform 0.2s cubic-bezier(0.2, 0, 0, 1)'
                                }}
                                onError={() => setImgError(true)}
                            />
                        </div>
                    ) : receiptUrl && imgError ? (
                        <div className="receipt-fallback-box">
                            <AlertCircle size={40} className="text-amber-500 mb-2" />
                            <p className="text-sm font-medium">Unable to load receipt image</p>
                            <span className="text-xs text-muted-foreground">The file might be corrupted or inaccessible.</span>
                        </div>
                    ) : (
                        <div className="receipt-empty-state">
                            <ReceiptIcon size={48} className="text-gray-400 mb-3" />
                            <p className="text-base font-semibold">No Receipt Attached</p>
                            <span className="text-xs text-muted-foreground">This expense was logged without a receipt attachment.</span>
                        </div>
                    )}
                </div>

                {/* Footer Metadata */}
                <div className="receipt-modal-footer">
                    <div className="receipt-meta-item">
                        <Calendar size={14} className="text-muted-foreground" />
                        <span>{formatReceiptDate(date)}</span>
                    </div>
                    {employeeName && (
                        <div className="receipt-meta-item">
                            <User size={14} className="text-muted-foreground" />
                            <span>{employeeName}</span>
                        </div>
                    )}
                    {paymentMethod && (
                        <div className="receipt-meta-item">
                            <CreditCard size={14} className="text-muted-foreground" />
                            <span className="capitalize">{paymentMethod.replace('_', ' ')}</span>
                        </div>
                    )}
                    {zoom !== 1 || rotation !== 0 ? (
                        <button onClick={handleReset} className="receipt-reset-btn ml-auto">
                            Reset View
                        </button>
                    ) : null}
                </div>
            </div>
        </div>
    );

    return typeof document !== 'undefined' ? createPortal(modalContent, document.body) : modalContent;
}
