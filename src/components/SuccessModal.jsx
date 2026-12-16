import React from 'react';
import { CheckCircle2, X } from 'lucide-react';
import './ConfirmModal.css';

export default function SuccessModal({
    isOpen,
    title = 'Success!',
    message = 'Your operation was completed successfully.',
    details = null,
    buttonText = 'Continue',
    onClose
}) {
    if (!isOpen) return null;

    return (
        <div className="modal-backdrop-custom" onClick={onClose}>
            <div className="confirm-modal-box" onClick={(e) => e.stopPropagation()}>
                <div className="confirm-modal-icon-badge" style={{ background: 'rgba(16, 185, 129, 0.12)', color: '#10B981', border: '1px solid rgba(16, 185, 129, 0.25)' }}>
                    <CheckCircle2 size={30} />
                </div>
                <h3 className="confirm-modal-title">{title}</h3>
                <p className="confirm-modal-description">{message}</p>
                {details && (
                    <div style={{
                        background: 'rgba(0, 0, 0, 0.03)',
                        border: '1px solid rgba(0, 0, 0, 0.06)',
                        borderRadius: '0.75rem',
                        padding: '0.875rem',
                        marginBottom: '1.5rem',
                        fontSize: '0.85rem',
                        textAlign: 'left'
                    }}>
                        {details}
                    </div>
                )}
                <button
                    type="button"
                    onClick={onClose}
                    className="confirm-btn-action primary"
                    style={{ width: '100%' }}
                >
                    {buttonText}
                </button>
            </div>
        </div>
    );
}
