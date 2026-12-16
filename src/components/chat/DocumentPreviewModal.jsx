import React, { useState, useEffect, useRef } from 'react';
import { 
    X, ArrowLeft, Send, FileText, FileSpreadsheet, 
    FileArchive, Plus, Trash2, Loader2, File as FileIcon
} from 'lucide-react';
import { formatBytes, getDocumentMeta } from '../../services/chat/chatService';

/**
 * Modern Multi-Document Preview Modal (Light Theme)
 * Allows selecting, previewing, and sending multiple documents at once.
 */
export default function DocumentPreviewModal({
    isOpen,
    files = [], // Array of File objects or single File
    recipientName = 'Chat',
    onClose,
    onSend, // (caption, files) => void
    onAddMore, // () => void
    onRemoveFile, // (index) => void
    isUploading = false
}) {
    // Normalize to array
    const fileList = Array.isArray(files) ? files : (files ? [files] : []);

    if (!isOpen || fileList.length === 0) return null;

    return (
        <DocumentPreviewDialog
            fileList={fileList}
            recipientName={recipientName}
            onClose={onClose}
            onSend={onSend}
            onAddMore={onAddMore}
            onRemoveFile={onRemoveFile}
            isUploading={isUploading}
        />
    );
}

function DocumentPreviewDialog({
    fileList,
    recipientName,
    onClose,
    onSend,
    onAddMore,
    onRemoveFile,
    isUploading
}) {
    const [caption, setCaption] = useState('');
    const inputRef = useRef(null);

    useEffect(() => {
        const focusTimer = setTimeout(() => inputRef.current?.focus(), 150);
        return () => clearTimeout(focusTimer);
    }, []);

    const handleKeyDown = (e) => {
        if (e.key === 'Escape') {
            onClose();
        } else if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            if (!isUploading) {
                onSend(caption, fileList);
            }
        }
    };

    return (
        <div className="wa-doc-preview-overlay" onKeyDown={handleKeyDown} tabIndex={-1}>
            {/* Top Header */}
            <div className="wa-doc-preview-topbar">
                <button
                    type="button"
                    onClick={onClose}
                    className="wa-doc-top-btn"
                    title="Close"
                    aria-label="Close"
                >
                    <ArrowLeft size={20} />
                </button>
                <div className="wa-doc-top-title">
                    {fileList.length > 1 ? `${fileList.length} Documents Selected` : 'Document Preview'}
                </div>
                {onAddMore ? (
                    <button
                        type="button"
                        onClick={onAddMore}
                        className="wa-doc-add-btn"
                        title="Add more files"
                    >
                        <Plus size={18} />
                        <span>Add</span>
                    </button>
                ) : (
                    <div style={{ width: 40 }} />
                )}
            </div>

            {/* Center Stage: Scrollable Document Cards */}
            <div className="wa-doc-preview-stage">
                <div className="wa-doc-preview-list-scroll">
                    {fileList.map((file, idx) => {
                        const meta = getDocumentMeta(file.name, file.type);
                        const formattedSize = formatBytes(file.size);
                        return (
                            <div key={`${file.name}-${idx}`} className="wa-doc-card-view-item">
                                <div 
                                    className="wa-doc-big-icon-wrap" 
                                    style={{ backgroundColor: meta.bgColor, color: meta.color }}
                                >
                                    {meta.iconType === 'archive' ? (
                                        <FileArchive size={42} />
                                    ) : meta.iconType === 'excel' ? (
                                        <FileSpreadsheet size={42} />
                                    ) : (
                                        <FileText size={42} />
                                    )}
                                    <span 
                                        className="wa-doc-ext-badge"
                                        style={{ backgroundColor: meta.color }}
                                    >
                                        {meta.ext}
                                    </span>
                                </div>

                                <div className="wa-doc-card-details">
                                    <h3 className="wa-doc-card-filename" title={file.name}>
                                        {file.name}
                                    </h3>
                                    <div className="wa-doc-card-info">
                                        <span className="wa-doc-card-size">{formattedSize}</span>
                                        <span className="wa-doc-card-dot">&bull;</span>
                                        <span className="wa-doc-card-type">{meta.typeLabel}</span>
                                    </div>
                                </div>

                                {onRemoveFile && fileList.length > 1 && (
                                    <button
                                        type="button"
                                        className="wa-doc-remove-item-btn"
                                        onClick={() => onRemoveFile(idx)}
                                        title="Remove document"
                                    >
                                        <Trash2 size={16} />
                                    </button>
                                )}
                            </div>
                        );
                    })}
                </div>
            </div>

            {/* Bottom Caption & Send Bar */}
            <div className="wa-doc-bottom-bar">
                <div className="wa-doc-caption-container">
                    <input
                        ref={inputRef}
                        type="text"
                        value={caption}
                        onChange={(e) => setCaption(e.target.value)}
                        placeholder="Add a caption..."
                        className="wa-doc-caption-input"
                        disabled={isUploading}
                    />
                </div>

                <div className="wa-doc-bottom-actions-row">
                    <div className="wa-doc-recipient-pill">
                        <span>{recipientName}</span>
                    </div>

                    <button
                        type="button"
                        onClick={() => onSend(caption, fileList)}
                        className="wa-doc-send-fab"
                        disabled={isUploading}
                        title="Send documents"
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
