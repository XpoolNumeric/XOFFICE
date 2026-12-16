import { useState, useEffect } from 'react';
import { useAuth } from '../context/AuthContext';
import { useNavigate } from 'react-router-dom';
import { User, Lock, Loader2, ArrowRight, Eye, EyeOff, ShieldAlert } from 'lucide-react';
import { ThemeToggleButton } from '../components/ThemeSwitcher';
import './Login.css';

function GoogleLogoIcon() {
    return (
        <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
            <path
                fill="#4285F4"
                d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
            />
            <path
                fill="#34A853"
                d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
            />
            <path
                fill="#FBBC05"
                d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
            />
            <path
                fill="#EA4335"
                d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
            />
        </svg>
    );
}

export default function Login() {
    const [employeeId, setEmployeeId] = useState('');
    const [password, setPassword] = useState('');
    const [error, setError] = useState('');
    const { user, loading: authLoading, login, loginWithGoogle, authError, clearAuthError } = useAuth();
    const navigate = useNavigate();
    const [submitting, setSubmitting] = useState(false);
    const [googleSubmitting, setGoogleSubmitting] = useState(false);
    const [showPassword, setShowPassword] = useState(false);

    useEffect(() => {
        if (user) {
            navigate('/', { replace: true });
        }
    }, [user, navigate]);

    const displayedError = error || authError;
    const isCompletingGoogleRedirect =
        typeof window !== 'undefined' &&
        authLoading &&
        !displayedError &&
        new URLSearchParams(window.location.search).has('code');
    const isGoogleBusy = googleSubmitting || isCompletingGoogleRedirect;

    const handleSubmit = async (e) => {
        e.preventDefault();
        setError('');
        clearAuthError();
        if (!employeeId.trim() || !password) {
            setError('Invalid Data');
            return;
        }
        setSubmitting(true);
        await new Promise(r => setTimeout(r, 350));
        const result = await login(employeeId, password);
        if (result.success) {
            navigate('/');
        } else {
            setError('Invalid Data');
        }
        setSubmitting(false);
    };

    const handleGoogleSignIn = async () => {
        setError('');
        clearAuthError();
        setGoogleSubmitting(true);
        const result = await loginWithGoogle();
        if (result.success && result.mode === 'native') {
            navigate('/');
        } else if (!result.success) {
            setError(result.error || 'Google Sign-In failed');
            setGoogleSubmitting(false);
        } else {
            // Browser OAuth redirect in progress; reset spinner cleanly if navigation cancels
            setTimeout(() => setGoogleSubmitting(false), 6000);
        }
    };

    return (
        <div className="login-page-wrapper">
            {/* Left Hero Panel (Desktop only) */}
            <div className="login-hero-panel">
                <div className="login-hero-header">
                    <img src="/LOGOOFFICE.png" alt="Logo" className="login-hero-logo" />
                    <span className="login-hero-brand">Xpool Sync</span>
                </div>

                <div className="login-hero-body animate-slide-up">
                    <h2 className="login-hero-title">
                        The workspace for <span>smart teams</span>.
                    </h2>
                    <p className="login-hero-text">
                        Clock in, apply for leaves, access team channels, and manage your weekly schedules on a single, unified enterprise dashboard.
                    </p>
                </div>

                <div className="login-hero-footer">
                    <p>© 2026 Xpool Office. Protected System.</p>
                </div>
            </div>

            {/* Right Form Panel */}
            <div className="login-form-panel">
                <div className="login-theme-corner">
                    <ThemeToggleButton size={16} />
                </div>
                <div className="login-form-card animate-scale-in">
                    <div className="login-form-header">
                        <h1>Welcome Back</h1>
                        <p>Sign in with your Employee ID or authorized Google account</p>
                    </div>

                    {displayedError && (
                        <div className="login-error-box animate-fade-in">
                            <ShieldAlert className="h-4 w-4 shrink-0" />
                            <span>{displayedError}</span>
                        </div>
                    )}

                    <form onSubmit={handleSubmit} noValidate className="login-form">
                        <div className="login-form-inputs">
                            {/* Employee ID Input */}
                            <div className="login-input-group">
                                <User className="login-input-icon" />
                                <input
                                    type="text"
                                    placeholder="Employee ID"
                                    value={employeeId}
                                    onChange={(e) => setEmployeeId(e.target.value)}
                                    className="login-input-field"
                                    required
                                />
                            </div>

                            {/* Password Input */}
                            <div className="login-input-group">
                                <Lock className="login-input-icon" />
                                <input
                                    type={showPassword ? 'text' : 'password'}
                                    placeholder="Password"
                                    value={password}
                                    onChange={(e) => setPassword(e.target.value)}
                                    className="login-input-field"
                                    required
                                />
                                <button
                                    type="button"
                                    onClick={() => setShowPassword(!showPassword)}
                                    className="login-password-toggle"
                                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                                >
                                    {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                                </button>
                            </div>
                        </div>

                        {/* Actions Row */}
                        <div className="login-actions-row">
                            <label className="remember-me-checkbox">
                                <input type="checkbox" defaultChecked />
                                <span>Remember me</span>
                            </label>
                            <a
                                href="#forgot"
                                onClick={(e) => {
                                    e.preventDefault();
                                    alert('Contact your HR administrator to reset your password.');
                                }}
                                className="forgot-password-link"
                            >
                                Forgot password?
                            </a>
                        </div>

                        {/* Employee ID + Password Submit Button */}
                        <button
                            type="submit"
                            disabled={submitting || isGoogleBusy}
                            className="btn-login-submit"
                        >
                            {submitting ? (
                                <Loader2 className="login-spinner" />
                            ) : (
                                <>
                                    <span>Sign In</span>
                                    <ArrowRight size={16} />
                                </>
                            )}
                        </button>
                    </form>

                    <div className="login-divider">
                        <span>or</span>
                    </div>

                    {/* Google Authentication CTA */}
                    <button
                        type="button"
                        onClick={handleGoogleSignIn}
                        disabled={isGoogleBusy || submitting}
                        className="btn-google-signin"
                    >
                        {isGoogleBusy ? (
                            <Loader2 className="login-spinner" />
                        ) : (
                            <GoogleLogoIcon />
                        )}
                        <span>{isGoogleBusy ? 'Completing Google sign-in...' : 'Continue with Google'}</span>
                    </button>
                </div>
            </div>
        </div>
    );
}
