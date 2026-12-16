import React from 'react';
import { Download, ExternalLink, FileText, FileSpreadsheet, FileArchive, Loader2, Check } from 'lucide-react';
import { getDocumentMeta, formatBytes } from '../../services/chat/chatService';
import { useDocDownload, openFile, markDocDownloaded } from '../../utils/fileDownloadManager';

/**
 * WhatsApp Document Message Bubble
 * - Sender (isMe): Does NOT see download button. Has "Open" option.
 * - Receiver: Sees "Download" button initially. Once downloaded, turns to "Open".
 * - Persistent: Downloaded status is remembered so receivers can open anytime.
 */
export default function WhatsAppDocumentBubble({
    fileName,
    fileSize,
    fileUrl,
    mimeType,
    isMe = false
}) {
    const meta = getDocumentMeta(fileName || 'Document', mimeType || '');
    const displaySize = typeof fileSize === 'number' ? formatBytes(fileSize) : (fileSize || 'Document');

    const { isDownloaded, isDownloading, handleDownload } = useDocDownload(
        fileUrl,
        fileName,
        isMe
    );

    const handleOpen = async (e) => {
        if (e) {
            e.preventDefault();
            e.stopPropagation();
        }
        if (!fileUrl) return;
        markDocDownloaded(fileUrl, { fileName, downloadedAt: Date.now() });
        await openFile(fileUrl, fileName, mimeType);
    };

    const handleCardClick = (e) => {
        if (e) {
            e.preventDefault();
            e.stopPropagation();
        }
        handleOpen(e);
    };

    return (
        <div 
            className={`wa-document-bubble-card ${isMe ? 'is-me' : ''}`} 
            onClick={handleCardClick}
            title={isMe ? "Click to open document" : isDownloaded ? "Click to open downloaded file" : "Click to download file"}
        >
            <div 
                className="wa-doc-bubble-icon" 
                style={{ backgroundColor: meta.bgColor, color: meta.color }}
            >
                {meta.iconType === 'archive' ? (
                    <FileArchive size={26} />
                ) : meta.iconType === 'excel' ? (
                    <FileSpreadsheet size={26} />
                ) : (
                    <FileText size={26} />
                )}
                <span 
                    className="wa-doc-bubble-ext" 
                    style={{ backgroundColor: meta.color }}
                >
                    {meta.ext}
                </span>
            </div>

            <div className="wa-doc-bubble-info">
                <span className="wa-doc-bubble-name" title={fileName}>
                    {fileName || 'Document'}
                </span>
                <span className="wa-doc-bubble-meta">
                    {displaySize} &bull; {meta.typeLabel}
                    {!isMe && isDownloaded && (
                        <span className="wa-doc-downloaded-tag">
                            &bull; <Check size={11} className="inline-check" /> Downloaded
                        </span>
                    )}
                </span>
            </div>

            {/* Action Buttons */}
            {isMe ? (
                // SENDER: No download button. Show Open / View button.
                <button
                    type="button"
                    onClick={handleOpen}
                    className="wa-doc-bubble-action-btn sender-view"
                    title="Open document"
                >
                    <ExternalLink size={16} />
                </button>
            ) : isDownloading ? (
                // RECEIVER: Currently downloading
                <button
                    type="button"
                    disabled
                    className="wa-doc-bubble-action-btn downloading"
                    title="Downloading..."
                >
                    <Loader2 size={16} className="wa-doc-spin" />
                </button>
            ) : !isDownloaded ? (
                // RECEIVER: Not yet downloaded -> show Download / Open button
                <button
                    type="button"
                    onClick={handleOpen}
                    className="wa-doc-bubble-action-btn download"
                    title="Open document"
                >
                    <Download size={18} />
                </button>
            ) : (
                // RECEIVER: Already downloaded -> show Open button anytime
                <button
                    type="button"
                    onClick={handleOpen}
                    className="wa-doc-bubble-action-btn open is-downloaded"
                    title="Open downloaded file"
                >
                    <ExternalLink size={16} />
                </button>
            )}
        </div>
    );
}
