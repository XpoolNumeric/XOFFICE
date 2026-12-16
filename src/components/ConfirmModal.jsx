import React from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, Trash2, Check, X } from 'lucide-react';
import './ConfirmModal.css';

export default function ConfirmModal({
    isOpen,
    title = 'Are you sure?',
    message = 'This action cannot be undone.',
    confirmText = 'Confirm',
    cancelText = 'Cancel',
    variant = 'danger', // 'danger' | 'warning' | 'primary'
    onConfirm,
    onCancel,
    loading = false
}) {
    if (!isOpen) return null;

    const renderIcon = () => {
        if (variant === 'danger') {
            return <Trash2 size={26} />;
        }
        return <AlertTriangle size={26} />;
    };

    const modalContent = (
        <div className="modal-backdrop-custom" onClick={onCancel}>
            <div className="confirm-modal-box" onClick={(e) => e.stopPropagation()}>
                <div className={`confirm-modal-icon-badge ${variant}`}>
                    {renderIcon()}
                </div>
                <h3 className="confirm-modal-title">{title}</h3>
                <p className="confirm-modal-description">{message}</p>
                <div className="confirm-modal-actions">
                    <button
                        type="button"
                        onClick={onCancel}
                        disabled={loading}
                        className="confirm-btn-cancel"
                    >
                        {cancelText}
                    </button>
                    <button
                        type="button"
                        onClick={onConfirm}
                        disabled={loading}
                        className={`confirm-btn-action ${variant}`}
                    >
                        {loading ? (
                            <span className="inline-block w-4 h-4 border-2 border-current border-t-transparent rounded-full animate-spin"></span>
                        ) : (
                            confirmText
                        )}
                    </button>
                </div>
            </div>
        </div>
    );

    return typeof document !== 'undefined' ? createPortal(modalContent, document.body) : modalContent;
}
