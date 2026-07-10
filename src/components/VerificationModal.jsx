import { ShieldCheck, Loader2 } from 'lucide-react';
import './VerificationModal.css';

export default function VerificationModal({ isOpen, timeLeft, onVerify }) {
    if (!isOpen) return null;

    const formatTime = (seconds) => {
        const mins = Math.floor(seconds / 60);
        const secs = (seconds % 60).toString().padStart(2, '0');
        return `${mins}:${secs}`;
    };

    return (
        <div className="verification-overlay animate-fade-in">
            <div className="verification-card">
                <div className="verification-icon-wrapper">
                    <ShieldCheck className="verification-icon" />
                </div>

                <h2 className="verification-title">Security Verification</h2>
                <p className="verification-subtitle">Please verify you are still working to continue your session.</p>

                <div className="verification-timer">
                    {formatTime(timeLeft)}
                </div>

                {timeLeft < 60 && (
                    <p className="verification-alert">
                        Session expiring soon!
                    </p>
                )}

                <button
                    onClick={onVerify}
                    className="verify-btn"
                >
                    <ShieldCheck size={20} />
                    I'm Still Here
                </button>
            </div>
        </div>
    );
}
