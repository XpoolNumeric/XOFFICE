import { useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { useNavigate } from 'react-router-dom';
import { User, Lock, Loader2, ArrowRight, Eye, EyeOff, ShieldAlert } from 'lucide-react';
import './Login.css';

export default function Login() {
    const [employeeId, setEmployeeId] = useState('');
    const [password, setPassword] = useState('');
    const [error, setError] = useState('');
    const { login } = useAuth();
    const navigate = useNavigate();
    const [submitting, setSubmitting] = useState(false);
    const [showPassword, setShowPassword] = useState(false);

    const handleSubmit = async (e) => {
        e.preventDefault();
        setError('');
        setSubmitting(true);
        // Add a slight artificial delay for loading micro-interaction feel
        await new Promise(r => setTimeout(r, 600));
        const result = await login(employeeId, password);
        if (result.success) {
            navigate('/');
        } else {
            setError(result.error || 'Login failed');
        }
        setSubmitting(false);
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
                <div className="login-form-card animate-scale-in">
                    <div className="login-form-header">
                        <h1>Welcome Back</h1>
                        <p>Enter your credentials to access the workspace</p>
                    </div>

                    <form onSubmit={handleSubmit} className="login-form">
                        {error && (
                            <div className="login-error-box animate-fade-in">
                                <ShieldAlert className="h-4 w-4 shrink-0" />
                                <span>{error}</span>
                            </div>
                        )}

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
                                    autoFocus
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
                                    aria-label={showPassword ? "Hide password" : "Show password"}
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
                                    alert("Contact your HR administrator to reset your password.");
                                }} 
                                className="forgot-password-link"
                            >
                                Forgot password?
                            </a>
                        </div>

                        {/* Submit Button */}
                        <button 
                            type="submit" 
                            disabled={submitting} 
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
                </div>
            </div>
        </div>
    );
}
