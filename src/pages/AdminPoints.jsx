import { useEffect, useState, useMemo, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import {
    Award,
    Search,
    Crown,
    MinusCircle,
    History,
    Users,
    AlertTriangle,
    Calendar,
    SlidersHorizontal,
    Check,
    Lock,
    CreditCard,
    Briefcase,
    UserX,
    CalendarMinus,
    Gavel,
} from 'lucide-react';
import Layout from '../components/Layout';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { fetchEmployeesDirectory } from '../services/employeeDirectoryService';
import {
    BASE_MONTHLY_POINTS,
    POINT_RULE_LIST,
    canManageEmployeePoints,
    computeMonthlyPointsSummary,
    countApprovedLeaveDaysInMonth,
    fetchAllMonthlyPointsOverview,
    getMonthKey,
    isCeoUser,
} from '../services/pointsService';
import './AdminPoints.css';

const getInitials = (name) => {
    if (!name) return 'EMP';
    const parts = name.trim().split(/\s+/);
    if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
    return name.slice(0, 2).toUpperCase();
};

const RULE_ICONS = {
    ID_CARD: CreditCard,
    LACK_OF_WORK: Briefcase,
    UNINFORMED_LEAVE: UserX,
    INFORMED_LEAVE_EXCESS: CalendarMinus,
    UNOBEY_ORDER: Gavel,
};

export default function AdminPoints() {
    const { user } = useAuth();
    const { error: toastError } = useToast();
    const navigate = useNavigate();

    const isAdmin = (user?.role || '').toLowerCase() === 'admin';

    const [selectedMonth, setSelectedMonth] = useState(() => getMonthKey());
    const [employees, setEmployees] = useState([]);
    const [overview, setOverview] = useState({
        byEmployeeId: {},
        leavesByEmployeeId: {},
        transactions: [],
    });
    const [loading, setLoading] = useState(true);

    // Filters & sorting
    const [searchQuery, setSearchQuery] = useState('');
    const [activeFilter, setActiveFilter] = useState('all'); // 'all' | 'staff' | 'admins' | 'deducted' | 'low'
    const [sortBy, setSortBy] = useState('lowest'); // 'lowest' | 'highest' | 'name_asc' | 'most_deductions'
    const [showSortMenu, setShowSortMenu] = useState(false);

    const loadData = useCallback(
        async (forceRefresh = false) => {
            try {
                setLoading(true);
                const [empList, ptsOverview] = await Promise.all([
                    fetchEmployeesDirectory({ forceRefresh }),
                    fetchAllMonthlyPointsOverview({ monthKey: selectedMonth, forceRefresh }),
                ]);
                setEmployees(empList || []);
                setOverview(ptsOverview);
            } catch (err) {
                console.error('Error loading points center:', err);
                toastError(err.message || 'Failed to load discipline points manager.', 'Load Error');
            } finally {
                setLoading(false);
            }
        },
        [selectedMonth, toastError]
    );

    useEffect(() => {
        if (!user) return;
        if (!isAdmin) {
            navigate('/', { replace: true });
            return;
        }
        loadData(false);
    }, [user, isAdmin, navigate, loadData]);

    const memberRows = useMemo(() => {
        return employees.map((emp) => {
            const tx = overview.byEmployeeId[emp.id] || [];
            const leaves = overview.leavesByEmployeeId[emp.id] || [];
            const approvedDays = countApprovedLeaveDaysInMonth(leaves, selectedMonth);
            const summary = computeMonthlyPointsSummary(tx, approvedDays, selectedMonth);
            const isTargetAdmin = (emp.role || '').toLowerCase() === 'admin';
            const canDeduct = canManageEmployeePoints(user, emp);

            return {
                employee: emp,
                summary,
                isTargetAdmin,
                targetIsCeo: isCeoUser(emp),
                canDeduct,
            };
        });
    }, [employees, overview, selectedMonth, user]);

    const stats = useMemo(() => {
        const totalMembers = memberRows.length;
        const staffCount = memberRows.filter((r) => !r.isTargetAdmin).length;
        const adminCount = memberRows.filter((r) => r.isTargetAdmin).length;
        const deductedMembers = memberRows.filter((r) => r.summary.totalDeducted > 0).length;
        const lowScoreMembers = memberRows.filter((r) => r.summary.currentPoints < 80).length;
        const avgScore =
            totalMembers > 0
                ? Math.round(memberRows.reduce((s, r) => s + r.summary.currentPoints, 0) / totalMembers)
                : BASE_MONTHLY_POINTS;

        return {
            totalMembers,
            staffCount,
            adminCount,
            deductedMembers,
            lowScoreMembers,
            avgScore,
        };
    }, [memberRows]);

    const filteredRows = useMemo(() => {
        let list = [...memberRows];

        if (searchQuery.trim()) {
            const q = searchQuery.toLowerCase();
            list = list.filter(
                ({ employee }) =>
                    (employee.name && employee.name.toLowerCase().includes(q)) ||
                    (employee.employee_id && employee.employee_id.toLowerCase().includes(q)) ||
                    (employee.job_role && employee.job_role.toLowerCase().includes(q)) ||
                    (employee.email && employee.email.toLowerCase().includes(q))
            );
        }

        if (activeFilter === 'staff') {
            list = list.filter((r) => !r.isTargetAdmin);
        } else if (activeFilter === 'admins') {
            list = list.filter((r) => r.isTargetAdmin);
        } else if (activeFilter === 'deducted') {
            list = list.filter((r) => r.summary.totalDeducted > 0);
        } else if (activeFilter === 'low') {
            list = list.filter((r) => r.summary.currentPoints < 80);
        }

        if (sortBy === 'lowest') {
            list.sort(
                (a, b) =>
                    a.summary.currentPoints - b.summary.currentPoints ||
                    (a.employee.name || '').localeCompare(b.employee.name || '')
            );
        } else if (sortBy === 'highest') {
            list.sort(
                (a, b) =>
                    b.summary.currentPoints - a.summary.currentPoints ||
                    (a.employee.name || '').localeCompare(b.employee.name || '')
            );
        } else if (sortBy === 'most_deductions') {
            list.sort((a, b) => b.summary.deductionCount - a.summary.deductionCount);
        } else {
            list.sort((a, b) => (a.employee.name || '').localeCompare(b.employee.name || ''));
        }

        return list;
    }, [memberRows, searchQuery, activeFilter, sortBy]);

    if (!user || !isAdmin) return null;

    const filterTabs = [
        { id: 'all', label: `All (${stats.totalMembers})` },
        { id: 'staff', label: `Staff (${stats.staffCount})` },
        { id: 'admins', label: `Admins (${stats.adminCount})` },
        { id: 'deducted', label: `Deducted (${stats.deductedMembers})` },
        { id: 'low', label: `Below 80 (${stats.lowScoreMembers})` },
    ];

    return (
        <Layout>
            <div className="pts-page-container animate-fade-in">
                {/* 1. HEADER WITH MONTH PICKER */}
                <div className="pts-header-card">
                    <div className="pts-title-wrap pts-title-center-row">
                        <div className="pts-header-icon">
                            <Award size={22} />
                        </div>
                        <h1 className="pts-main-title">Discipline Points Manager</h1>
                    </div>

                    <div className="pts-header-controls">
                        <div className="pts-month-wrap">
                            <Calendar size={15} className="pts-month-icon" />
                            <input
                                type="month"
                                value={selectedMonth}
                                onChange={(e) => e.target.value && setSelectedMonth(e.target.value)}
                                className="pts-month-input"
                                aria-label="Select month"
                            />
                        </div>
                    </div>
                </div>

                {/* 2. SUMMARY METRICS */}
                <div className="pts-stats-row">
                    <div className="pts-stat-card">
                        <span className="pts-stat-label">TOTAL MEMBERS</span>
                        <span className="pts-stat-value">{stats.totalMembers}</span>
                    </div>
                    <div className="pts-stat-card highlight">
                        <span className="pts-stat-label">AVG MONTHLY SCORE</span>
                        <span className="pts-stat-value">{stats.avgScore}/100</span>
                    </div>
                </div>

                {/* 3. RULES REFERENCE STRIP */}
                <div className="pts-rules-strip">
                    {POINT_RULE_LIST.map((rule) => {
                        const Icon = RULE_ICONS[rule.code] || AlertTriangle;
                        return (
                            <div key={rule.code} className="pts-rule-chip">
                                <Icon size={14} />
                                <span className="pts-rule-chip-name">{rule.shortLabel}</span>
                                <span className="pts-rule-chip-pts">{rule.points} pt</span>
                            </div>
                        );
                    })}
                </div>

                {/* 4. SEARCH, SORT & FILTER TABS */}
                <div className="pts-toolbar">
                    <div className="pts-search-box">
                        <Search size={16} className="pts-search-icon" />
                        <input
                            type="text"
                            className="pts-search-input"
                            placeholder="Search by employee/admin name, ID, role..."
                            value={searchQuery}
                            onChange={(e) => setSearchQuery(e.target.value)}
                        />
                    </div>

                    <div className="pts-sort-wrapper">
                        <button
                            type="button"
                            className="pts-sort-toggle-btn"
                            onClick={() => setShowSortMenu((v) => !v)}
                        >
                            <SlidersHorizontal size={15} />
                            <span>Sort</span>
                        </button>
                        {showSortMenu && (
                            <div className="pts-sort-dropdown">
                                {[
                                    { id: 'lowest', label: 'Lowest Points First' },
                                    { id: 'highest', label: 'Highest Points First' },
                                    { id: 'most_deductions', label: 'Most Deductions' },
                                    { id: 'name_asc', label: 'Name (A-Z)' },
                                ].map((opt) => (
                                    <button
                                        key={opt.id}
                                        type="button"
                                        className={`pts-sort-option ${sortBy === opt.id ? 'selected' : ''}`}
                                        onClick={() => {
                                            setSortBy(opt.id);
                                            setShowSortMenu(false);
                                        }}
                                    >
                                        <span>{opt.label}</span>
                                        {sortBy === opt.id && <Check size={14} />}
                                    </button>
                                ))}
                            </div>
                        )}
                    </div>
                </div>

                <div className="pts-filter-tabs">
                    {filterTabs.map((tab) => (
                        <button
                            key={tab.id}
                            type="button"
                            className={`pts-tab-pill ${activeFilter === tab.id ? 'active' : ''}`}
                            onClick={() => setActiveFilter(tab.id)}
                        >
                            {tab.label}
                        </button>
                    ))}
                </div>

                {/* 5. EMPLOYEE & ADMIN SCORE CARDS */}
                {loading ? (
                    <div className="pts-state-box">
                        <div className="pts-spinner" />
                        <p className="pts-state-title">Loading monthly discipline scores...</p>
                    </div>
                ) : filteredRows.length === 0 ? (
                    <div className="pts-state-box">
                        <Users size={30} className="text-slate-400" />
                        <p className="pts-state-title">No matching members found</p>
                        <p className="pts-state-sub">Adjust search text or switch filter tab.</p>
                    </div>
                ) : (
                    <div className="pts-cards-grid">
                        {filteredRows.map((row) => {
                            const { employee, summary, isTargetAdmin, targetIsCeo, canDeduct } = row;
                            const pct = Math.max(0, Math.min(100, summary.currentPoints));

                            return (
                                <div key={employee.id} className={`pts-member-card ${summary.tier}`}>
                                    {/* Top Profile Header */}
                                    <div className="pts-member-top">
                                        <div className="pts-member-identity">
                                            <div className="pts-avatar">
                                                {employee.avatar_url ? (
                                                    <img src={employee.avatar_url} alt={employee.name} className="pts-avatar-img" />
                                                ) : (
                                                    <span>{getInitials(employee.name)}</span>
                                                )}
                                            </div>
                                            <div className="pts-member-meta">
                                                <div className="pts-name-row">
                                                    <h3 className="pts-emp-name">{employee.name}</h3>
                                                    {targetIsCeo ? (
                                                        <span className="pts-role-pill ceo">
                                                            <Crown size={11} /> CEO
                                                        </span>
                                                    ) : isTargetAdmin ? (
                                                        <span className="pts-role-pill admin">Admin</span>
                                                    ) : (
                                                        <span className="pts-role-pill staff">Staff</span>
                                                    )}
                                                </div>
                                                <div className="pts-sub-row">
                                                    <span className="pts-id-tag">{employee.employee_id}</span>
                                                    <span className="pts-job-tag">{employee.job_role || 'Member'}</span>
                                                </div>
                                            </div>
                                        </div>

                                        <div className={`pts-score-badge ${summary.tier}`}>
                                            <span className="pts-score-val">{summary.currentPoints}</span>
                                            <span className="pts-score-max">/100</span>
                                        </div>
                                    </div>

                                    {/* Progress Bar */}
                                    <div className="pts-progress-track">
                                        <div
                                            className={`pts-progress-fill ${summary.tier}`}
                                            style={{ width: `${pct}%` }}
                                        />
                                    </div>

                                    {/* Monthly Informed Leave Quota + Deductions Info */}
                                    <div className="pts-quota-line">
                                        <span>
                                            Informed Leaves: <strong>{summary.leaveQuota.approvedDays}</strong> day(s)
                                            {' • '}
                                            {summary.leaveQuota.freeRemaining > 0
                                                ? `${summary.leaveQuota.freeRemaining}/2 Free Left`
                                                : summary.leaveQuota.pendingExcessToDeduct > 0
                                                    ? `${summary.leaveQuota.pendingExcessToDeduct} Extra Day Eligible (-1 pt)`
                                                    : '2 Free Days Used'}
                                        </span>
                                    </div>

                                    {summary.deductionCount > 0 ? (
                                        <div className="pts-deduction-pills">
                                            {POINT_RULE_LIST.map((rule) => {
                                                const infoRule = summary.byRule[rule.code];
                                                if (!infoRule || infoRule.count === 0) return null;
                                                return (
                                                    <span key={rule.code} className="pts-mini-loss-tag">
                                                        {rule.shortLabel}: -{infoRule.pointsLost}
                                                    </span>
                                                );
                                            })}
                                        </div>
                                    ) : (
                                        <div className="pts-clean-record">Clean monthly record — 100/100 intact</div>
                                    )}

                                    {/* Footer Actions: Navigate cleanly to dedicated pages */}
                                    <div className="pts-card-actions">
                                        {canDeduct ? (
                                            <button
                                                type="button"
                                                className="pts-deduct-action-btn"
                                                onClick={() => {
                                                    const defaultRule =
                                                        summary.leaveQuota.pendingExcessToDeduct > 0
                                                            ? 'INFORMED_LEAVE_EXCESS'
                                                            : 'ID_CARD';
                                                    navigate(
                                                        `/admin/points/deduct/${employee.id}?rule=${defaultRule}&month=${selectedMonth}`
                                                    );
                                                }}
                                            >
                                                <MinusCircle size={15} />
                                                <span>Decrease Points</span>
                                            </button>
                                        ) : (
                                            <span className="pts-locked-badge" title="Only the CEO can decrease points for Admins">
                                                <Lock size={13} />
                                                <span>CEO Only (Admin)</span>
                                            </span>
                                        )}

                                        <button
                                            type="button"
                                            className="pts-history-btn"
                                            onClick={() =>
                                                navigate(`/admin/points/history/${employee.id}?month=${selectedMonth}`)
                                            }
                                        >
                                            <History size={15} />
                                            <span>Log ({summary.transactions.length})</span>
                                        </button>
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                )}
            </div>
        </Layout>
    );
}
