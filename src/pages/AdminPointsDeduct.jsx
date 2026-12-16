import { useEffect, useState, useCallback } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
    ArrowLeft,
    ShieldAlert,
    AlertTriangle,
    Calendar,
    CreditCard,
    Briefcase,
    UserX,
    CalendarMinus,
    Gavel,
    Lock,
    Loader2,
} from 'lucide-react';
import Layout from '../components/Layout';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { fetchEmployeePublicProfile } from '../services/employeeDirectoryService';
import {
    BASE_MONTHLY_POINTS,
    POINT_RULE_LIST,
    POINT_RULES,
    canManageEmployeePoints,
    computeMonthlyPointsSummary,
    deductPoints,
    fetchEmployeeMonthlyPoints,
    formatMonthLabel,
    getCurrentIstDateKey,
    getMonthKey,
} from '../services/pointsService';
import './AdminPoints.css';

const RULE_ICONS = {
    ID_CARD: CreditCard,
    LACK_OF_WORK: Briefcase,
    UNINFORMED_LEAVE: UserX,
    INFORMED_LEAVE_EXCESS: CalendarMinus,
    UNOBEY_ORDER: Gavel,
};

const getInitials = (name) => {
    if (!name) return 'EMP';
    const parts = name.trim().split(/\s+/);
    if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
    return name.slice(0, 2).toUpperCase();
};

/**
 * Dedicated full-page form for Admins (Employees) and CEO (Admins & Employees)
 * to manually decrease discipline points without cramped modal overlays.
 */
export default function AdminPointsDeduct() {
    const { employeeId } = useParams();
    const [searchParams] = useSearchParams();
    const navigate = useNavigate();
    const { user } = useAuth();
    const { success, error: toastError } = useToast();

    const initialRule = String(searchParams.get('rule') || 'ID_CARD').toUpperCase();
    const validInitialRule = POINT_RULES[initialRule] ? initialRule : 'ID_CARD';
    const initialDateParam = searchParams.get('date');
    const initialMonthParam = searchParams.get('month');

    const [targetEmployee, setTargetEmployee] = useState(null);
    const [summary, setSummary] = useState(() =>
        computeMonthlyPointsSummary([], 0, initialMonthParam || getMonthKey())
    );
    const [loading, setLoading] = useState(true);

    const [selectedRule, setSelectedRule] = useState(validInitialRule);
    const [violationDate, setViolationDate] = useState(() => {
        if (initialDateParam && /^\d{4}-\d{2}-\d{2}$/.test(initialDateParam)) {
            return initialDateParam;
        }
        const todayKey = getCurrentIstDateKey();
        if (initialMonthParam && /^\d{4}-\d{2}$/.test(initialMonthParam) && initialMonthParam !== todayKey.slice(0, 7)) {
            return `${initialMonthParam}-01`;
        }
        return todayKey;
    });
    const [reason, setReason] = useState('');
    const [submitting, setSubmitting] = useState(false);
    const [errorMsg, setErrorMsg] = useState('');

    const isAdmin = (user?.role || '').toLowerCase() === 'admin';
    const selectedMonthKey = getMonthKey(violationDate);

    const loadTargetData = useCallback(async () => {
        if (!employeeId) return;
        try {
            setLoading(true);
            const [emp, ptsSummary] = await Promise.all([
                fetchEmployeePublicProfile(employeeId, { forceRefresh: false }),
                fetchEmployeeMonthlyPoints(employeeId, { monthKey: selectedMonthKey, forceRefresh: true }),
            ]);
            setTargetEmployee(emp);
            setSummary(ptsSummary);
        } catch (err) {
            console.error('Error loading member for point deduction:', err);
            toastError(err.message || 'Could not load member details.', 'Load Error');
        } finally {
            setLoading(false);
        }
    }, [employeeId, selectedMonthKey, toastError]);

    useEffect(() => {
        if (!user) return;
        if (!isAdmin) {
            navigate('/', { replace: true });
            return;
        }
        loadTargetData();
    }, [user, isAdmin, navigate, loadTargetData]);

    const goBack = () => {
        if (window.history.length > 1) {
            navigate(-1);
        } else {
            navigate('/admin/points');
        }
    };

    const activeRule = POINT_RULES[selectedRule] || POINT_RULES.ID_CARD;
    const currentPoints = summary?.currentPoints ?? BASE_MONTHLY_POINTS;
    const previewPoints = Math.max(0, currentPoints + activeRule.points);
    const canManageTarget = targetEmployee ? canManageEmployeePoints(user, targetEmployee) : false;

    const handleSubmit = async (e) => {
        e.preventDefault();
        setErrorMsg('');

        if (!targetEmployee) return;

        if (!canManageTarget) {
            setErrorMsg(`Only the CEO can decrease points for Administrator ${targetEmployee.name}.`);
            return;
        }

        if (activeRule.requiresReason && !reason.trim()) {
            setErrorMsg(`Please enter a clear reason for "${activeRule.label}".`);
            return;
        }

        try {
            setSubmitting(true);
            const result = await deductPoints({
                actorUser: user,
                targetEmployee,
                ruleCode: selectedRule,
                violationDate,
                reason: reason.trim(),
                allowManualExcessLeave: true,
            });
            success(
                `${Math.abs(activeRule.points)} pt(s) deducted from ${targetEmployee.name}. Remaining: ${result.remainingPoints}/100.`,
                'Points Updated & Alerted'
            );
            goBack();
        } catch (err) {
            setErrorMsg(err.message || 'Could not deduct points.');
        } finally {
            setSubmitting(false);
        }
    };

    if (!user || !isAdmin) return null;

    return (
        <Layout>
            <div className="pts-page-container pts-subpage-container animate-fade-in">
                <div className="pts-subpage-topbar">
                    <button type="button" className="pts-back-btn" onClick={goBack}>
                        <ArrowLeft size={16} />
                        <span>Back</span>
                    </button>
                </div>

                {loading ? (
                    <div className="pts-state-box">
                        <div className="pts-spinner" />
                        <p className="pts-state-title">Loading member details...</p>
                    </div>
                ) : !targetEmployee ? (
                    <div className="pts-state-box">
                        <AlertTriangle size={28} className="text-rose-500" />
                        <p className="pts-state-title">Member not found</p>
                        <button type="button" className="pts-btn-secondary" onClick={() => navigate('/admin/points')}>
                            Return to Points Manager
                        </button>
                    </div>
                ) : !canManageTarget ? (
                    <div className="pts-state-box">
                        <Lock size={30} className="text-amber-500" />
                        <p className="pts-state-title">CEO Authorization Required</p>
                        <p className="pts-state-sub">
                            Only the CEO can decrease points for Administrator {targetEmployee.name}.
                        </p>
                        <button type="button" className="pts-btn-secondary" onClick={goBack}>
                            Go Back
                        </button>
                    </div>
                ) : (
                    <div className="pts-deduct-page-card">
                        {/* Target Header */}
                        <div className="pts-deduct-page-header">
                            <div className="pts-modal-title-wrap">
                                <div className="pts-avatar">
                                    {targetEmployee.avatar_url ? (
                                        <img src={targetEmployee.avatar_url} alt={targetEmployee.name} className="pts-avatar-img" />
                                    ) : (
                                        <span>{getInitials(targetEmployee.name)}</span>
                                    )}
                                </div>
                                <div>
                                    <h1 className="pts-modal-title">Decrease Discipline Points</h1>
                                    <p className="pts-modal-sub">
                                        {targetEmployee.name} ({targetEmployee.employee_id}) •{' '}
                                        {(targetEmployee.role || '').toLowerCase() === 'admin'
                                            ? 'Admin (CEO Control)'
                                            : targetEmployee.job_role || 'Staff'}
                                    </p>
                                </div>
                            </div>
                        </div>

                        <form onSubmit={handleSubmit} className="pts-deduct-page-form">
                            {/* Live Score Preview Bar */}
                            <div className="pts-score-preview-bar">
                                <div className="pts-preview-col">
                                    <span className="pts-preview-label">
                                        CURRENT ({formatMonthLabel(selectedMonthKey)})
                                    </span>
                                    <span className="pts-preview-num">{currentPoints} / 100</span>
                                </div>
                                <div className="pts-preview-delta">{activeRule.points}</div>
                                <div className="pts-preview-col right">
                                    <span className="pts-preview-label">AFTER DEDUCTION</span>
                                    <span
                                        className={`pts-preview-num ${
                                            previewPoints < 50 ? 'danger' : previewPoints < 80 ? 'warn' : 'ok'
                                        }`}
                                    >
                                        {previewPoints} / 100
                                    </span>
                                </div>
                            </div>

                            {/* Condition Selection Grid */}
                            <div className="pts-field-group">
                                <label className="pts-field-label">Select Violation Condition</label>
                                <div className="pts-rule-grid">
                                    {POINT_RULE_LIST.map((rule) => {
                                        const Icon = RULE_ICONS[rule.code] || AlertTriangle;
                                        const active = selectedRule === rule.code;
                                        return (
                                            <button
                                                key={rule.code}
                                                type="button"
                                                className={`pts-rule-btn ${active ? 'active' : ''}`}
                                                onClick={() => {
                                                    setSelectedRule(rule.code);
                                                    setErrorMsg('');
                                                }}
                                            >
                                                <div className="pts-rule-btn-top">
                                                    <span className="pts-rule-btn-icon">
                                                        <Icon size={15} />
                                                    </span>
                                                    <span className="pts-rule-btn-pts">{rule.points} pt</span>
                                                </div>
                                                <span className="pts-rule-btn-name">{rule.label}</span>
                                                <span className="pts-rule-btn-desc">{rule.description}</span>
                                            </button>
                                        );
                                    })}
                                </div>
                            </div>

                            {/* Date & Reason Fields */}
                            <div className="pts-field-group">
                                <label className="pts-field-label" htmlFor="pts-page-violation-date">
                                    <Calendar size={14} />
                                    <span>Incident Date</span>
                                </label>
                                <input
                                    id="pts-page-violation-date"
                                    type="date"
                                    className="pts-input"
                                    value={violationDate}
                                    max={getCurrentIstDateKey()}
                                    onChange={(e) => setViolationDate(e.target.value)}
                                    required
                                />
                            </div>

                            <div className="pts-field-group">
                                <label className="pts-field-label" htmlFor="pts-page-deduct-reason">
                                    <span>Reason / Remarks {activeRule.requiresReason ? '(Required)' : '(Optional)'}</span>
                                </label>
                                <textarea
                                    id="pts-page-deduct-reason"
                                    rows={3}
                                    className="pts-textarea"
                                    placeholder={`Enter details for ${activeRule.label}...`}
                                    value={reason}
                                    onChange={(e) => setReason(e.target.value)}
                                />
                            </div>

                            {errorMsg && (
                                <div className="pts-error-banner">
                                    <AlertTriangle size={16} />
                                    <span>{errorMsg}</span>
                                </div>
                            )}

                            <div className="pts-modal-footer">
                                <button
                                    type="button"
                                    className="pts-btn-secondary"
                                    onClick={goBack}
                                    disabled={submitting}
                                >
                                    Cancel
                                </button>
                                <button type="submit" className="pts-btn-danger" disabled={submitting}>
                                    {submitting ? (
                                        <>
                                            <Loader2 size={16} className="animate-spin" />
                                            <span>Updating...</span>
                                        </>
                                    ) : (
                                        <>
                                            <ShieldAlert size={16} />
                                            <span>
                                                Deduct {Math.abs(activeRule.points)} Point
                                                {Math.abs(activeRule.points) > 1 ? 's' : ''} &amp; Alert
                                            </span>
                                        </>
                                    )}
                                </button>
                            </div>
                        </form>
                    </div>
                )}
            </div>
        </Layout>
    );
}
