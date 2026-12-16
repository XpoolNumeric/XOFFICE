import { useState } from 'react';
import QRCode from 'qrcode';
import { 
    QrCode, 
    Download, 
    Share2, 
    Copy, 
    Check, 
    RotateCcw
} from 'lucide-react';
import { useToast } from '../context/ToastContext';
import './QRCodeGenerator.css';

export default function QRCodeGenerator() {
    const { success, error, info } = useToast();
    
    // Strict production state: empty input by default, NO mock/sample data
    const [inputText, setInputText] = useState('');
    const [activePayload, setActivePayload] = useState('');
    const [qrDataUrl, setQrDataUrl] = useState('');
    const [isGenerating, setIsGenerating] = useState(false);
    const [copied, setCopied] = useState(false);

    // Explicit generation ONLY when "Generate QR" button is clicked
    const handleGenerateQR = async () => {
        const trimmed = inputText.trim();
        if (!trimmed) {
            error('Please enter text or a URL into the input box first.', 'Input Required');
            return;
        }

        setIsGenerating(true);
        try {
            // Generate QR code using the exact text entered by the user
            const url = await QRCode.toDataURL(trimmed, {
                width: 600,
                margin: 2,
                errorCorrectionLevel: 'H',
                color: {
                    dark: '#0f172a',
                    light: '#ffffff'
                }
            });

            setQrDataUrl(url);
            setActivePayload(trimmed);
            success('QR Code generated successfully!', 'QR Ready');
        } catch (err) {
            console.error('QR Generation failed:', err);
            error('Failed to generate QR code: ' + err.message, 'Generation Error');
        } finally {
            setIsGenerating(false);
        }
    };

    // Reset Generator
    const handleReset = () => {
        setInputText('');
        setQrDataUrl('');
        setActivePayload('');
    };

    // Download QR Code image
    const handleDownload = async () => {
        if (!qrDataUrl) {
            error('Generate a QR code first before downloading.');
            return;
        }

        try {
            const fileName = `xoffice-qr-${Date.now()}.png`;

            // If Capacitor native environment
            if (window.Capacitor?.isNativePlatform()) {
                const { Filesystem, Directory } = await import('@capacitor/filesystem');
                const base64Data = qrDataUrl.replace(/^data:image\/png;base64,/, '');

                await Filesystem.mkdir({
                    path: 'Xoffice QR Codes',
                    directory: Directory.Documents,
                    recursive: true
                }).catch(() => {});

                await Filesystem.writeFile({
                    path: `Xoffice QR Codes/${fileName}`,
                    data: base64Data,
                    directory: Directory.Documents
                });

                success(`QR Code saved in Documents folder! (${fileName})`, 'Download Complete');
                return;
            }

            // Web download
            const link = document.createElement('a');
            link.href = qrDataUrl;
            link.download = fileName;
            document.body.appendChild(link);
            link.click();
            document.body.removeChild(link);
            success('QR code downloaded successfully!', 'Downloaded');
        } catch (err) {
            console.error('Download error:', err);
            error('Failed to download QR code: ' + err.message);
        }
    };

    // Share QR Code
    const handleShare = async () => {
        if (!qrDataUrl) {
            error('No QR code to share yet');
            return;
        }

        try {
            if (window.Capacitor?.isNativePlatform()) {
                const { Filesystem, Directory } = await import('@capacitor/filesystem');
                const { Share } = await import('@capacitor/share');

                const fileName = `qr-share-${Date.now()}.png`;
                const base64Data = qrDataUrl.replace(/^data:image\/png;base64,/, '');

                const writeResult = await Filesystem.writeFile({
                    path: fileName,
                    data: base64Data,
                    directory: Directory.Cache
                });

                await Share.share({
                    title: 'XOFFICE QR Code',
                    text: `QR content: ${activePayload}`,
                    url: writeResult.uri,
                    dialogTitle: 'Share QR Code'
                });
                return;
            }

            if (navigator.share) {
                const res = await fetch(qrDataUrl);
                const blob = await res.blob();
                const file = new File([blob], 'xoffice-qr.png', { type: 'image/png' });

                if (navigator.canShare && navigator.canShare({ files: [file] })) {
                    await navigator.share({
                        title: 'XOFFICE QR Code',
                        text: `Scan for: ${activePayload}`,
                        files: [file]
                    });
                    success('QR code shared successfully!', 'Shared');
                    return;
                } else {
                    await navigator.share({
                        title: 'XOFFICE QR Code',
                        text: activePayload
                    });
                    success('QR content shared successfully!', 'Shared');
                    return;
                }
            }

            // Fallback: Copy to clipboard
            await handleCopyImage();
        } catch (err) {
            if (err.name === 'AbortError') return;
            console.warn('Share error:', err);
            await handleCopyImage();
        }
    };

    // Copy to clipboard
    const handleCopyImage = async () => {
        if (!qrDataUrl) return;
        try {
            const res = await fetch(qrDataUrl);
            const blob = await res.blob();
            if (navigator.clipboard?.write && window.ClipboardItem) {
                await navigator.clipboard.write([
                    new ClipboardItem({ 'image/png': blob })
                ]);
                setCopied(true);
                setTimeout(() => setCopied(false), 2500);
                success('QR code image copied to clipboard!', 'Copied');
            } else if (navigator.clipboard?.writeText) {
                await navigator.clipboard.writeText(activePayload);
                setCopied(true);
                setTimeout(() => setCopied(false), 2500);
                info('Content copied to clipboard!', 'Copied');
            }
        } catch (err) {
            console.warn('Clipboard write failed:', err);
            error('Could not copy automatically. Please use the Download button.');
        }
    };

    return (
        <div className="qr-generator-card glass-card">
            {/* Header */}
            <div className="qr-card-header">
                <div className="qr-header-left">
                    <div className="qr-icon-bubble">
                        <QrCode className="h-5 w-5 text-amber-500" />
                    </div>
                    <div>
                        <h2 className="qr-title">QR Code Generator</h2>
                        <p className="qr-subtitle">Enter any text or complete URL, then click Generate QR</p>
                    </div>
                </div>

                {activePayload && (
                    <button 
                        type="button" 
                        onClick={handleReset} 
                        className="qr-reset-btn"
                        title="Clear and reset"
                    >
                        <RotateCcw className="h-3.5 w-3.5" />
                        <span>New QR</span>
                    </button>
                )}
            </div>

            <div className="qr-generator-body">
                {/* Input Section */}
                <div className="qr-input-section">
                    <label className="qr-input-label" htmlFor="qr-content-input">
                        <span>Input Text Box</span>
                        <span className="qr-char-count">{inputText.length} characters</span>
                    </label>

                    {/* Text Input Box — zero pre-filled mock/sample text */}
                    <div className="qr-input-box-wrapper">
                        <textarea
                            id="qr-content-input"
                            className="qr-textarea"
                            placeholder="Enter normal text, a complete URL/link, or any valid content..."
                            value={inputText}
                            onChange={(e) => setInputText(e.target.value)}
                            rows={3}
                        />
                    </div>

                    {/* Generate QR Button — placed directly below the input */}
                    <button
                        type="button"
                        className="qr-generate-action-btn"
                        onClick={handleGenerateQR}
                        disabled={isGenerating || !inputText.trim()}
                    >
                        {isGenerating ? (
                            <>
                                <span className="qr-btn-spinner" />
                                <span>Generating QR Code...</span>
                            </>
                        ) : (
                            <>
                                <QrCode className="h-4 w-4" />
                                <span>Generate QR</span>
                            </>
                        )}
                    </button>
                </div>

                {/* QR Code Display Section (Below the button on mobile, side-by-side on wide screens) */}
                <div className="qr-preview-section">
                    <div className="qr-canvas-card">
                        {isGenerating ? (
                            <div className="qr-skeleton">
                                <div className="qr-spinner" />
                                <p>Generating high-resolution QR...</p>
                            </div>
                        ) : qrDataUrl ? (
                            <div className="qr-image-container group">
                                <img 
                                    src={qrDataUrl} 
                                    alt="Generated QR Code" 
                                    className="qr-img" 
                                />
                            </div>
                        ) : (
                            <div className="qr-empty-state">
                                <QrCode className="h-12 w-12 text-muted-foreground opacity-30 mb-1" />
                                <p className="font-semibold text-foreground">No QR Code Generated Yet</p>
                                <p className="text-xs text-muted-foreground">
                                    Enter text or URL above and click "Generate QR" to create your code
                                </p>
                            </div>
                        )}
                    </div>

                    {/* Action buttons (only shown when QR code exists) */}
                    {qrDataUrl && (
                        <div className="qr-actions-row">
                            <button
                                type="button"
                                className="qr-action-btn qr-btn-download"
                                onClick={handleDownload}
                            >
                                <Download className="h-4 w-4" />
                                <span>Download</span>
                            </button>

                            <button
                                type="button"
                                className="qr-action-btn qr-btn-share"
                                onClick={handleShare}
                            >
                                <Share2 className="h-4 w-4" />
                                <span>Share</span>
                            </button>

                            <button
                                type="button"
                                className="qr-action-btn qr-btn-copy"
                                onClick={handleCopyImage}
                                title="Copy"
                            >
                                {copied ? <Check className="h-4 w-4 text-emerald-500" /> : <Copy className="h-4 w-4" />}
                                <span>{copied ? 'Copied' : 'Copy'}</span>
                            </button>
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
}
