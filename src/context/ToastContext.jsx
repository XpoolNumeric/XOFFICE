import { useContext, useState, useCallback } from 'react';
import { CheckCircle2, AlertCircle, AlertTriangle, Info, X } from 'lucide-react';
import { getSharedContext } from './contextRegistry';
import './Toast.css';

const DEFAULT_TOAST_CONTEXT = {
    addToast: () => null,
    removeToast: () => {},
    success: () => null,
    error: () => null,
    warning: () => null,
    info: () => null,
    showToast: () => null,
};

const ToastContext = getSharedContext('ToastContext', DEFAULT_TOAST_CONTEXT);

export const ToastProvider = ({ children }) => {
    const [toasts, setToasts] = useState([]);

    const removeToast = useCallback((id) => {
        setToasts(prev => prev.filter(t => t.id !== id));
    }, []);

    const addToast = useCallback((type, message, title, duration = 4000) => {
        // Prevent duplicate toasts with identical message from stacking up
        let isDuplicate = false;
        setToasts(prev => {
            if (prev.some(t => t.message === message)) {
                isDuplicate = true;
                return prev;
            }
            const id = `${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
            const newToast = { id, type, message, title, duration };

            if (duration > 0) {
                setTimeout(() => {
                    removeToast(id);
                }, duration);
            }

            // Keep at most 2 toasts visible to prevent blocking screen
            const updated = [...prev, newToast];
            return updated.length > 2 ? updated.slice(-2) : updated;
        });

        if (isDuplicate) return null;
    }, [removeToast]);

    const success = useCallback((message, title = 'Success') => {
        return addToast('success', message, title);
    }, [addToast]);

    const error = useCallback((message, title = 'Error') => {
        return addToast('error', message, title, 5000);
    }, [addToast]);

    const warning = useCallback((message, title = 'Attention') => {
        return addToast('warning', message, title);
    }, [addToast]);

    const info = useCallback((message, title = 'Information') => {
        return addToast('info', message, title);
    }, [addToast]);

    const showToast = useCallback((message, type = 'info', title) => {
        const resolvedTitle = title || (type === 'error' ? 'Error' : type === 'success' ? 'Success' : type === 'warning' ? 'Warning' : 'Information');
        return addToast(type, message, resolvedTitle);
    }, [addToast]);

    const renderIcon = (type) => {
        switch (type) {
            case 'success':
                return <CheckCircle2 size={18} />;
            case 'error':
                return <AlertCircle size={18} />;
            case 'warning':
                return <AlertTriangle size={18} />;
            case 'info':
            default:
                return <Info size={18} />;
        }
    };

    return (
        <ToastContext.Provider value={{ addToast, removeToast, success, error, warning, info, showToast }}>
            {children}
            <div className="toast-container" aria-live="polite" aria-atomic="true">
                {toasts.map((toast) => (
                    <div key={toast.id} className={`toast-item ${toast.type}`}>
                        <div className="toast-icon-wrapper">
                            {renderIcon(toast.type)}
                        </div>
                        <div className="toast-content">
                            {toast.title && <h4 className="toast-title">{toast.title}</h4>}
                            <p className="toast-message">{toast.message}</p>
                        </div>
                        <button
                            onClick={() => removeToast(toast.id)}
                            className="toast-close-btn"
                            aria-label="Close notification"
                        >
                            <X size={16} />
                        </button>
                        {toast.duration > 0 && (
                            <div
                                className="toast-progress-bar"
                                style={{ animationDuration: `${toast.duration}ms` }}
                            />
                        )}
                    </div>
                ))}
            </div>
        </ToastContext.Provider>
    );
};

// eslint-disable-next-line react-refresh/only-export-components
export const useToast = () => useContext(ToastContext) ?? DEFAULT_TOAST_CONTEXT;
