import { useEffect, useState, useCallback } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
    ArrowLeft,
    History,
    MinusCircle,
    RotateCcw,
    Calendar,
    AlertTriangle,
    CheckCircle2,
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
    fetchEmployeeMonthlyPoints,
    formatMonthLabel,
    getMonthKey,
    revertPointTransaction,
} from '../services/pointsService';
import './AdminPoints.css';
import '../components/PointsWidget.css';

const getInitials = (name) => {
    if (!name) return 'EMP';
    const parts = name.trim().split(/\s+/);
    if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
    return name.slice(0, 2).toUpperCase();
};

/**
 * Dedicated full-page Discipline Points History view for both Employees (own log)
 * and Admins/CEO (with Restore & Decrease actions when managing permitted members).
 */
export default function AdminPointsHistory() {
    const { employeeId: paramEmployeeId } = useParams();
    const [searchParams] = useSearchParams();
    const navigate = useNavigate();
    const { user } = useAuth();
    const { success, error: toastError } = useToast();

    const [selectedMonth, setSelectedMonth] = useState(() => {
        const param = searchParams.get('month');
        return param && /^\d{4}-\d{2}$/.test(param) ? param : getMonthKey();
    });
    const [targetEmployee, setTargetEmployee] = useState(null);
    const [summary, setSummary] = useState(() =>
        computeMonthlyPointsSummary([], 0, getMonthKey())
    );
    const [loading, setLoading] = useState(true);
    const [revertingId, setRevertingId] = useState(null);

    const isAdmin = (user?.role || '').toLowerCase() === 'admin';
    const effectiveEmployeeId = paramEmployeeId || user?.id;
    const isAdminManageMode = Boolean(paramEmployeeId && isAdmin);

    const loadHistory = useCallback(async () => {
        if (!effectiveEmployeeId) return;
        try {
            setLoading(true);
            const [emp, ptsSummary] = await Promise.all([
                paramEmployeeId
                    ? fetchEmployeePublicProfile(effectiveEmployeeId, { forceRefresh: false })
                    : Promise.resolve(user),
                fetchEmployeeMonthlyPoints(effectiveEmployeeId, {
                    monthKey: selectedMonth,
                    forceRefresh: true,
                    ensureAllotmentForUser: effectiveEmployeeId === user?.id ? user : null,
                }),
            ]);
            setTargetEmployee(emp || user);
            setSummary(ptsSummary);
        } catch (err) {
            console.error('Error loading points history:', err);
            toastError(err.message || 'Could not load points history.', 'Load Error');
        } finally {
            setLoading(false);
        }
    }, [effectiveEmployeeId, paramEmployeeId, user, selectedMonth, toastError]);

    useEffect(() => {
        if (!user) return;
        if (paramEmployeeId && paramEmployeeId !== user.id && !isAdmin) {
            navigate('/', { replace: true });
            return;
        }
        loadHistory();
    }, [user, paramEmployeeId, isAdmin, navigate, loadHistory]);

    const goBack = () => {
        if (window.history.length > 1) {
            navigate(-1);
        } else {
            navigate(isAdminManageMode ? '/admin/points' : '/profile');
        }
    };

    const handleRevert = async (tx) => {
        if (!targetEmployee) return;
        try {
            setRevertingId(tx.id);
            const res = await revertPointTransaction({
                actorUser: user,
                targetEmployee,
                transaction: tx,
                revertReason: `Reverted by ${user?.name || 'Admin'}`,
            });
            success(
                `Restored ${Math.abs(tx.points_delta)} pt(s) for ${targetEmployee.name}. Score: ${res.remainingPoints}/100.`,
                'Points Restored'
            );
            loadHistory();
        } catch (err) {
            toastError(err.message || 'Failed to revert deduction.', 'Revert Failed');
        } finally {
            setRevertingId(null);
        }
    };

    if (!user) return null;

    const canManageTarget =
        isAdminManageMode &&
        targetEmployee &&
        canManageEmployeePoints(user, targetEmployee);

    return (
        <Layout>
            <div className="pts-page-container pts-subpage-container animate-fade-in">
                <div className="pts-subpage-topbar">
                    <button type="button" className="pts-back-btn" onClick={goBack}>
                        <ArrowLeft size={16} />
                        <span>Back</span>
                    </button>

                    <div className="pts-month-wrap">
                        <Calendar size={15} className="pts-month-icon" />
                        <input
                            type="month"
                            value={selectedMonth}
                            onChange={(e) => e.target.value && setSelectedMonth(e.target.value)}
                            className="pts-month-input"
                            aria-label="Select history month"
                        />
                    </div>
                </div>

                {loading ? (
                    <div className="pts-state-box">
                        <div className="pts-spinner" />
                        <p className="pts-state-title">Loading points history...</p>
                    </div>
                ) : !targetEmployee ? (
                    <div className="pts-state-box">
                        <AlertTriangle size={28} className="text-rose-500" />
                        <p className="pts-state-title">Member not found</p>
                    </div>
                ) : (
                    <div className="pts-deduct-page-card">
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
                                    <h1 className="pts-modal-title">{targetEmployee.name} — Points History</h1>
                                    <p className="pts-modal-sub">
                                        {formatMonthLabel(selectedMonth)} • Score: {summary.currentPoints} / {BASE_MONTHLY_POINTS}
                                    </p>
                                </div>
                            </div>

                            {canManageTarget && (
                                <button
                                    type="button"
                                    className="pts-deduct-action-btn"
                                    onClick={() =>
                                        navigate(`/admin/points/deduct/${targetEmployee.id}?month=${selectedMonth}`)
                                    }
                                >
                                    <MinusCircle size={15} />
                                    <span>Decrease Points</span>
                                </button>
                            )}
                        </div>

                        <div className="pts-deduct-page-form">
                            {/* Rule Breakdown Cards */}
                            <div className="mp-rules-mini-grid">
                                {POINT_RULE_LIST.map((rule) => {
                                    const stat = summary.byRule[rule.code] || { count: 0, pointsLost: 0 };
                                    return (
                                        <div key={rule.code} className="mp-rule-stat">
                                            <span className="mp-rule-stat-name">{rule.shortLabel} ({rule.points})</span>
                                            <span className={`mp-rule-stat-val ${stat.pointsLost > 0 ? 'loss' : ''}`}>
                                                {stat.pointsLost > 0 ? `-${stat.pointsLost} pts` : '0 pts'}
                                            </span>
                                        </div>
                                    );
                                })}
                            </div>

                            {summary.transactions.length === 0 ? (
                                <div className="mp-clean-banner">
                                    <CheckCircle2 size={16} />
                                    <span>Full 100 / 100 discipline score in {formatMonthLabel(selectedMonth)} — no deductions recorded.</span>
                                </div>
                            ) : (
                                <div className="pts-tx-list">
                                    {summary.transactions.map((tx) => {
                                        const rule = POINT_RULES[tx.rule_code];
                                        return (
                                            <div key={tx.id} className={`pts-tx-item ${tx.is_reverted ? 'reverted' : ''}`}>
                                                <div className="pts-tx-main">
                                                    <div className="pts-tx-top">
                                                        <span className="pts-tx-rule">
                                                            {rule?.label || tx.rule_code}
                                                        </span>
                                                        <span className={`pts-tx-delta ${tx.is_reverted ? 'reverted' : ''}`}>
                                                            {tx.is_reverted ? 'Reverted' : `${tx.points_delta} pts`}
                                                        </span>
                                                    </div>
                                                    <p className="pts-tx-reason">{tx.reason}</p>
                                                    <div className="pts-tx-meta">
                                                        <span>Date: {tx.violation_date}</span>
                                                        <span>•</span>
                                                        <span>By: {tx.actor?.name || 'Admin'}</span>
                                                        {tx.is_reverted && (
                                                            <>
                                                                <span>•</span>
                                                                <span className="pts-tx-revert-note">Reverted</span>
                                                            </>
                                                        )}
                                                    </div>
                                                </div>

                                                {!tx.is_reverted && canManageTarget && (
                                                    <button
                                                        type="button"
                                                        className="pts-revert-btn"
                                                        onClick={() => handleRevert(tx)}
                                                        disabled={revertingId === tx.id}
                                                        title="Restore deducted points"
                                                    >
                                                        <RotateCcw size={14} />
                                                        <span>{revertingId === tx.id ? '...' : 'Restore'}</span>
                                                    </button>
                                                )}
                                            </div>
                                        );
                                    })}
                                </div>
                            )}
                        </div>
                    </div>
                )}
            </div>
        </Layout>
    );
}
