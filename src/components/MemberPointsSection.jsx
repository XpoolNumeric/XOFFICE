import { useEffect, useState, useCallback } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
    Award,
    History,
    MinusCircle,
    Shield,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import {
    BASE_MONTHLY_POINTS,
    canManageEmployeePoints,
    computeMonthlyPointsSummary,
    fetchEmployeeMonthlyPoints,
    formatMonthLabel,
    getMonthKey,
} from '../services/pointsService';
import './PointsWidget.css';

/**
 * Compact Discipline Points summary widget displaying monthly 100-point score,
 * informed leave quota, and a direct History button linking to the full log page.
 */
export default function MemberPointsSection({
    targetUser,
    compact = false,
    allowInspectActions = false,
    showLinkToManager = false,
}) {
    const { user: currentUser } = useAuth();
    const navigate = useNavigate();

    const [selectedMonth, setSelectedMonth] = useState(() => getMonthKey());
    const [summary, setSummary] = useState(() =>
        computeMonthlyPointsSummary([], 0, getMonthKey())
    );
    const [loading, setLoading] = useState(true);

    const loadPoints = useCallback(
        async (forceRefresh = false) => {
            if (!targetUser?.id) return;
            try {
                setLoading(true);
                const isOwnCurrentMonth =
                    currentUser?.id === targetUser.id && selectedMonth === getMonthKey();
                const res = await fetchEmployeeMonthlyPoints(targetUser.id, {
                    monthKey: selectedMonth,
                    forceRefresh,
                    ensureAllotmentForUser: isOwnCurrentMonth ? targetUser : null,
                });
                setSummary(res);
            } catch (err) {
                console.warn('Could not load member points:', err?.message || err);
            } finally {
                setLoading(false);
            }
        },
        [targetUser, currentUser?.id, selectedMonth]
    );

    useEffect(() => {
        loadPoints(false);
    }, [loadPoints]);

    if (!targetUser?.id) return null;

    const pct = Math.max(0, Math.min(100, summary.currentPoints));
    const canDeductThisMember =
        allowInspectActions && canManageEmployeePoints(currentUser, targetUser);
    const isAdminViewer = (currentUser?.role || '').toLowerCase() === 'admin';
    const historyPath =
        allowInspectActions && isAdminViewer
            ? `/admin/points/history/${targetUser.id}?month=${selectedMonth}`
            : `/points-history?month=${selectedMonth}`;

    return (
        <div id="discipline-points-section" className={`mp-card ${compact ? 'compact' : ''}`}>
            <div className="mp-header">
                <div className="mp-header-left">
                    <div className={`mp-icon-box ${summary.tier}`}>
                        <Award size={19} />
                    </div>
                    <div>
                        <h3 className="mp-title">Monthly Discipline Points</h3>
                        <p className="mp-subtitle">
                            {formatMonthLabel(selectedMonth)} • Resets to 100 every month
                        </p>
                    </div>
                </div>

                <div className="mp-header-right">
                    {!compact && (
                        <input
                            type="month"
                            value={selectedMonth}
                            onChange={(e) => e.target.value && setSelectedMonth(e.target.value)}
                            className="mp-month-input"
                            aria-label="Filter points month"
                        />
                    )}
                    <div className={`mp-score-pill ${summary.tier}`}>
                        <span className="mp-score-num">
                            {loading ? '—' : summary.currentPoints}
                        </span>
                        <span className="mp-score-den">/ {BASE_MONTHLY_POINTS}</span>
                    </div>
                </div>
            </div>

            <div className="mp-progress-track">
                <div
                    className={`mp-progress-fill ${summary.tier}`}
                    style={{ width: `${pct}%` }}
                />
            </div>

            <div className="mp-meta-strip">
                <span>
                    Informed Leaves: <strong>{summary.leaveQuota.approvedDays}</strong> day(s) ({summary.leaveQuota.freeRemaining}/2 free remaining)
                </span>
                <div className="mp-actions-row">
                    <button
                        type="button"
                        className="mp-history-btn"
                        onClick={() => navigate(historyPath)}
                    >
                        <History size={14} />
                        <span>
                            History{summary.transactions.length > 0 ? ` (${summary.transactions.length})` : ''}
                        </span>
                    </button>

                    {canDeductThisMember && (
                        <button
                            type="button"
                            className="mp-deduct-btn"
                            onClick={() =>
                                navigate(`/admin/points/deduct/${targetUser.id}?month=${selectedMonth}`)
                            }
                        >
                            <MinusCircle size={14} />
                            <span>Decrease Points</span>
                        </button>
                    )}

                    {showLinkToManager && isAdminViewer && (
                        <Link to="/admin/points" className="mp-link-btn">
                            <Shield size={13} />
                            <span>Points Center</span>
                        </Link>
                    )}
                </div>
            </div>
        </div>
    );
}
