import { useEffect, useState, useMemo } from 'react';
import Layout from '../components/Layout';
import { supabase } from '../lib/supabase';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import ConfirmModal from '../components/ConfirmModal';
import {
    canManageEmployeePoints,
    countApprovedLeaveDaysInMonth,
    formatMonthLabel,
    getMonthKey,
} from '../services/pointsService';
import { 
    createNotification, 
    createMultipleNotifications, 
    NOTIFICATION_TYPES 
} from '../services/notificationService';
import { 
    Calendar, 
    Check, 
    X, 
    Search, 
    Filter, 
    ChevronRight,
    Clock,
    CheckCircle2,
    AlertCircle,
    CalendarRange,
    FileText,
    Users,
    Crown,
    Shield,
    Sparkles,
    Send,
    PlusCircle,
    History,
    Trash2,
    RotateCw,
    Briefcase
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { isNetworkPaused, logUnexpectedError, onNetworkRecovered } from '../utils/networkGuard';
import './AdminLeaves.css';

// Safe date difference calculation immune to UTC / DST timezone shifts
const calculateDays = (startDate, endDate) => {
    if (!startDate || !endDate) return 0;
    const [sy, sm, sd] = startDate.split('-').map(Number);
    const [ey, em, ed] = endDate.split('-').map(Number);
    const s = new Date(sy, sm - 1, sd);
    const e = new Date(ey, em - 1, ed);
    if (e < s) return 0;
    return Math.round((e - s) / (1000 * 60 * 60 * 24)) + 1;
};

const calculateDuration = (start, end) => {
    return calculateDays(start, end) || 1;
};

export default function AdminLeaves() {
    const { user } = useAuth();
    const { success, error, info } = useToast();
    const navigate = useNavigate();

    // Top Master Navigation: 'employees' | 'my-leave'
    const [adminLeaveView, setAdminLeaveView] = useState('employees');

    // General Leave Data
    const [leaves, setLeaves] = useState([]);
    const [loading, setLoading] = useState(true);

    // Tab 1: Employees Leave Filters & Actions
    const [statusFilter, setStatusFilter] = useState('pending');
    const [searchQuery, setSearchQuery] = useState('');
    const [selectedLeave, setSelectedLeave] = useState(null);
    const [actionLoading, setActionLoading] = useState(false);

    // Tab 2: My Leave State (for Admin / HR / EA self-leave)
    const [myLeaveSubTab, setMyLeaveSubTab] = useState('apply'); // 'apply' | 'history'
    const [myLeaveType, setMyLeaveType] = useState('Casual Leave');
    const [myLeaveFormData, setMyLeaveFormData] = useState({
        start_date: '',
        end_date: '',
        reason: ''
    });
    const [myLeaveSubmitting, setMyLeaveSubmitting] = useState(false);

    // Delete / Cancel Personal Leave Modal
    const [deleteModalOpen, setDeleteModalOpen] = useState(false);
    const [deleteTargetId, setDeleteTargetId] = useState(null);
    const [deleteLoading, setDeleteLoading] = useState(false);

    const openExtraLeavePointsPage = (leave) => {
        if (!leave?.employee_id) return;
        const leaveDate = String(leave.end_date || leave.start_date || '').slice(0, 10);
        const query = leaveDate
            ? `rule=INFORMED_LEAVE_EXCESS&date=${encodeURIComponent(leaveDate)}`
            : 'rule=INFORMED_LEAVE_EXCESS';
        navigate(`/admin/points/deduct/${leave.employee_id}?${query}`);
    };

    useEffect(() => {
        if (user && user.role !== 'admin') {
            navigate('/');
        } else {
            fetchLeaves();
            return onNetworkRecovered(() => {
                fetchLeaves();
            });
        }
    }, [user, navigate]);

    // Check if the currently logged-in user is the CEO
    const isCurrentUserCeo = useMemo(() => {
        if (!user) return false;
        const jobRole = (user.job_role || '').toLowerCase();
        const empId = (user.employee_id || '').toLowerCase();
        const name = (user.name || '').toLowerCase();
        return jobRole.includes('ceo') || empId.includes('ceo') || name.includes('jagan');
    }, [user]);

    // Check if a leave request was submitted by an Executive (HR, EA, or Admin)
    const isExecutiveRequester = (leave) => {
        if (!leave) return false;
        const jobRole = (leave.employees?.job_role || '').toLowerCase();
        const empId = (leave.employees?.employee_id || '').toLowerCase();
        const role = (leave.employees?.role || '').toLowerCase();
        return (
            role === 'admin' ||
            jobRole.includes('hr') ||
            jobRole.includes('human resource') ||
            jobRole.includes('ea') ||
            jobRole.includes('executive assistant') ||
            empId.includes('hr') ||
            empId.includes('ea')
        );
    };

    // Real Supabase data fetching only - No mock data
    const fetchLeaves = async () => {
        if (isNetworkPaused()) {
            setLoading(false);
            return;
        }
        try {
            setLoading(true);
            const { data, error: err } = await supabase
                .from('leaves')
                .select(`
                    *,
                    employees!employee_id ( name, employee_id, job_role, avatar_url, role )
                `)
                .order('created_at', { ascending: false });

            if (err) throw err;
            setLeaves(data || []);
        } catch (err) {
            logUnexpectedError('Error fetching leaves:', err);
            if (!isNetworkPaused()) {
                error('Failed to load leave requests', 'Database Error');
            }
        } finally {
            setLoading(false);
        }
    };

    // ============================================================
    // EMPLOYEES LEAVE STATS & FILTERING
    // ============================================================
    const stats = useMemo(() => {
        const pending = leaves.filter(l => l.status === 'pending').length;
        const approved = leaves.filter(l => l.status === 'approved').length;
        const rejected = leaves.filter(l => l.status === 'rejected').length;
        return {
            pending,
            approved,
            rejected,
            total: leaves.length
        };
    }, [leaves]);

    const filteredLeaves = useMemo(() => {
        let result = leaves;

        if (statusFilter !== 'all') {
            result = result.filter(l => l.status === statusFilter);
        }

        if (searchQuery.trim()) {
            const q = searchQuery.toLowerCase();
            result = result.filter(l => 
                (l.employees?.name && l.employees.name.toLowerCase().includes(q)) ||
                (l.employees?.employee_id && l.employees.employee_id.toLowerCase().includes(q)) ||
                (l.reason && l.reason.toLowerCase().includes(q))
            );
        }

        return result;
    }, [leaves, statusFilter, searchQuery]);

    // Handle approving/rejecting a leave request
    const handleStatusUpdate = async (id, status, empName) => {
        setActionLoading(true);
        try {
            const { error: err } = await supabase
                .from('leaves')
                .update({ status })
                .eq('id', id);

            if (err) throw err;

            setLeaves(prev => prev.map(leave =>
                leave.id === id ? { ...leave, status } : leave
            ));

            const isApproved = status === 'approved';
            const targetLeave = leaves.find(l => l.id === id);

            if (isApproved) {
                success(`Leave request for ${empName || 'Employee'} approved.`, 'Leave Approved');
                if (targetLeave?.employee_id) {
                    const monthKey = getMonthKey(targetLeave.start_date || new Date());
                    const updatedLeavesList = leaves.map(l => (l.id === id ? { ...l, status: 'approved' } : l));
                    const empMonthLeaves = updatedLeavesList.filter(l => l.employee_id === targetLeave.employee_id);
                    const totalApprovedInMonth = countApprovedLeaveDaysInMonth(empMonthLeaves, monthKey);
                    if (totalApprovedInMonth > 2) {
                        info(
                            `${empName || 'Employee'} now has ${totalApprovedInMonth} approved leave days in ${formatMonthLabel(monthKey)} (2 free/mo exceeded). You can deduct -1 pt/extra day manually.`,
                            'Extra Informed Leave Alert'
                        );
                    }
                }
            } else {
                info(`Leave request for ${empName || 'Employee'} rejected.`, 'Leave Rejected');
            }

            // Notify requester of approval/rejection
            if (targetLeave && targetLeave.employee_id) {
                const approverLabel = isCurrentUserCeo ? 'CEO' : 'Management';
                createNotification({
                    recipientUserId: targetLeave.employee_id,
                    senderUserId: user.id,
                    type: NOTIFICATION_TYPES.LEAVE,
                    title: isApproved ? `Leave Approved by ${approverLabel}` : `Leave Rejected by ${approverLabel}`,
                    message: isApproved
                        ? `Your leave request has been approved by ${approverLabel}.`
                        : `Your leave request has been rejected by ${approverLabel}.`,
                    data: { screen: '/leaves', leaveId: id }
                }).catch(e => console.warn('Leave notif error:', e));
            }

            if (selectedLeave?.id === id) {
                setSelectedLeave(prev => prev ? { ...prev, status } : null);
            }
        } catch (err) {
            console.error('Update leave error:', err);
            error(err.message || 'Error updating leave status', 'Update Failed');
        } finally {
            setActionLoading(false);
        }
    };

    // ============================================================
    // MY LEAVE: COMPUTED STATS, VALIDATION & SUBMISSION TO CEO
    // ============================================================
    const myLeaves = useMemo(() => {
        if (!user) return [];
        return leaves.filter(l => l.employee_id === user.id);
    }, [leaves, user]);

    const myRequestedDuration = useMemo(() => {
        return calculateDays(myLeaveFormData.start_date, myLeaveFormData.end_date);
    }, [myLeaveFormData.start_date, myLeaveFormData.end_date]);

    const myStats = useMemo(() => {
        let approved = 0;
        let pending = 0;

        myLeaves.forEach(l => {
            const days = calculateDays(l.start_date, l.end_date);
            if (l.status === 'approved') approved += days;
            if (l.status === 'pending') pending += days;
        });

        const totalAllowance = 18;
        return {
            available: Math.max(0, totalAllowance - approved),
            approved,
            pending,
            total: myLeaves.length
        };
    }, [myLeaves]);

    // Live 2-hour advance notice warning based on 09:00 AM shift start
    const twoHourWarning = useMemo(() => {
        if (!myLeaveFormData.start_date || myLeaveType === 'Emergency Leave') return null;

        const [y, m, d] = myLeaveFormData.start_date.split('-').map(Number);
        const shiftStart = new Date(y, m - 1, d, 9, 0, 0); // 09:00 AM shift start
        const now = new Date();
        const diffHours = (shiftStart.getTime() - now.getTime()) / (1000 * 60 * 60);

        if (diffHours < 0) {
            return "Today's shift has already started (09:00 AM). Standard leave requires 2 hours advance notice. Please select 'Emergency Leave' if this is an urgent matter.";
        }
        if (diffHours < 2) {
            const minsLeft = Math.max(0, Math.ceil(diffHours * 60));
            return `Only ${minsLeft} minute(s) before shift start (09:00 AM) — standard leaves require at least 2 hours advance notice. Please select 'Emergency Leave' for urgent requests.`;
        }
        return null;
    }, [myLeaveFormData.start_date, myLeaveType]);

    // Submit My Leave Request -> FORWARDED DIRECTLY TO CEO
    const handleMyLeaveSubmit = async (e) => {
        e.preventDefault();
        setMyLeaveSubmitting(true);
        try {
            if (!myLeaveFormData.start_date || !myLeaveFormData.end_date) {
                throw new Error('Please select both start and end dates.');
            }

            if (new Date(myLeaveFormData.end_date) < new Date(myLeaveFormData.start_date)) {
                throw new Error('End date cannot be earlier than start date.');
            }

            if (!myLeaveFormData.reason.trim()) {
                throw new Error('Please provide a reason for your leave request.');
            }

            // 2-Hour Advance Notice Check (Exempt for Emergency Leave)
            if (myLeaveType !== 'Emergency Leave') {
                const [y, m, d] = myLeaveFormData.start_date.split('-').map(Number);
                const shiftStart = new Date(y, m - 1, d, 9, 0, 0);
                const now = new Date();
                const diffHours = (shiftStart.getTime() - now.getTime()) / (1000 * 60 * 60);

                if (diffHours < 2) {
                    throw new Error(
                        'Standard leave requests must be submitted at least 2 hours before the start of the workday (09:00 AM). ' +
                        'For urgent same-day leaves, please select "Emergency Leave".'
                    );
                }
            }

            // Check for date overlap with user's existing active leaves
            const hasOverlap = myLeaves.some(l => {
                if (l.status === 'rejected') return false;
                return (myLeaveFormData.start_date <= l.end_date && myLeaveFormData.end_date >= l.start_date);
            });

            if (hasOverlap) {
                throw new Error('You already have a pending or approved leave request covering these dates.');
            }

            // Check allowance (except Emergency Leave)
            if (myLeaveType !== 'Emergency Leave' && myRequestedDuration > myStats.available) {
                throw new Error(`Requested duration (${myRequestedDuration} days) exceeds your available balance (${myStats.available} days).`);
            }

            const formattedReason = `[${myLeaveType}] ${myLeaveFormData.reason.trim()}`;

            // Insert into leaves table
            const { data: newLeave, error: insertErr } = await supabase
                .from('leaves')
                .insert([{
                    employee_id: user.id,
                    start_date: myLeaveFormData.start_date,
                    end_date: myLeaveFormData.end_date,
                    reason: formattedReason,
                    status: 'pending'
                }])
                .select(`
                    *,
                    employees!employee_id ( name, employee_id, job_role, avatar_url, role )
                `)
                .single();

            if (insertErr) throw insertErr;

            // Update local leaves state immediately
            if (newLeave) {
                setLeaves(prev => [newLeave, ...prev]);
            }

            // ─────────────────────────────────────────────────────────────
            // ROUTE NOTIFICATION DIRECTLY TO CEO (Jagan / CEO role)
            // ─────────────────────────────────────────────────────────────
            (async () => {
                try {
                    // Query CEO from employees table
                    const { data: ceoUsers } = await supabase
                        .from('employees')
                        .select('id, employee_id, name, job_role')
                        .or('job_role.ilike.%ceo%,employee_id.ilike.%ceo%,name.ilike.%jagan%');

                    let recipients = ceoUsers && ceoUsers.length > 0 ? ceoUsers : [];
                    
                    // Fallback to all other admins if CEO record is not explicitly matched
                    if (recipients.length === 0) {
                        const { data: adminUsers } = await supabase
                            .from('employees')
                            .select('id, employee_id, name, job_role')
                            .eq('role', 'admin')
                            .neq('id', user.id);
                        recipients = adminUsers || [];
                    }

                    if (recipients.length > 0) {
                        await createMultipleNotifications(recipients, {
                            senderUserId: user.id,
                            type: NOTIFICATION_TYPES.LEAVE,
                            title: 'Executive Leave Request (CEO Action Required)',
                            message: `${user.name} (${user.job_role || 'HR / EA'}) has submitted an executive leave request (${myLeaveFormData.start_date} to ${myLeaveFormData.end_date}) for your approval.`,
                            data: { screen: '/admin/leaves', view: 'employees' },
                            priority: 'high'
                        });
                    }
                } catch (notifErr) {
                    console.warn('Executive leave CEO notification note:', notifErr);
                }
            })();

            success('Your leave request has been submitted and forwarded to the CEO for approval.', 'Request Sent to CEO');
            setMyLeaveFormData({ start_date: '', end_date: '', reason: '' });
            setMyLeaveSubTab('history');
            fetchLeaves();
        } catch (err) {
            console.error('My leave submit error:', err);
            error(err.message, 'Submission Failed');
        } finally {
            setMyLeaveSubmitting(false);
        }
    };

    // Prompt delete / withdraw pending personal leave
    const promptDeleteMyLeave = (id) => {
        setDeleteTargetId(id);
        setDeleteModalOpen(true);
    };

    // Confirm cancel personal leave
    const confirmDeleteMyLeave = async () => {
        if (!deleteTargetId) return;
        setDeleteLoading(true);
        try {
            const { error: err } = await supabase
                .from('leaves')
                .delete()
                .eq('id', deleteTargetId);

            if (err) throw err;

            setLeaves(prev => prev.filter(l => l.id !== deleteTargetId));
            success('Your leave application has been cancelled.', 'Request Cancelled');
            setDeleteModalOpen(false);
            setDeleteTargetId(null);
        } catch (err) {
            console.error('Delete leave error:', err);
            error('Failed to cancel leave request: ' + err.message);
        } finally {
            setDeleteLoading(false);
        }
    };

    const formattedTodayBadge = useMemo(() => {
        return new Date().toLocaleDateString('en-US', {
            weekday: 'short',
            day: 'numeric',
            month: 'short'
        });
    }, []);

    if (!user || user.role !== 'admin') return null;

    return (
        <Layout>
            <div className="admin-leaves-container animate-fade-in">

                {/* ============================================================ */}
                {/* 1. MASTER TOP-LEVEL SWITCH: EMPLOYEES LEAVE vs MY LEAVE      */}
                {/* ============================================================ */}
                <div className="admin-leave-main-nav">
                    <button
                        type="button"
                        onClick={() => setAdminLeaveView('employees')}
                        className={`admin-leave-nav-btn ${adminLeaveView === 'employees' ? 'active' : ''}`}
                    >
                        <Users size={17} />
                        <span>Employees Leave</span>
                        {stats.pending > 0 && (
                            <span className="admin-leave-nav-badge">{stats.pending}</span>
                        )}
                    </button>

                    <button
                        type="button"
                        onClick={() => setAdminLeaveView('my-leave')}
                        className={`admin-leave-nav-btn ${adminLeaveView === 'my-leave' ? 'active' : ''}`}
                    >
                        <Calendar size={17} />
                        <span>My Leave</span>
                        {myStats.pending > 0 && (
                            <span className="admin-leave-nav-badge my">{myStats.pending}</span>
                        )}
                    </button>
                </div>

                {/* ============================================================ */}
                {/* VIEW A: EMPLOYEES LEAVE (Staff Leave Approvals Table / Cards) */}
                {/* ============================================================ */}
                {adminLeaveView === 'employees' && (
                    <div className="admin-leave-view-pane animate-fade-in">
                        {/* Header */}
                        <div className="leave-approvals-header">
                            <div className="leave-header-main">
                                <div className="leave-header-icon-box">
                                    📁
                                </div>
                                <div>
                                    <h1 className="leave-approvals-title">Leave Approvals</h1>
                                    <p className="leave-approvals-sub">Review, validate & take quick action on team requests</p>
                                </div>
                            </div>

                            <div className="leave-date-badge">
                                {formattedTodayBadge}
                            </div>
                        </div>

                        {/* Three Metric Stat Cards */}
                        <div className="leave-stats-row">
                            <div className="leave-stat-card pending" onClick={() => setStatusFilter('pending')} style={{ cursor: 'pointer' }}>
                                <span className="leave-stat-header">PENDING</span>
                                <div className="leave-stat-value">{stats.pending}</div>
                                <span className="leave-stat-footer">Requires Action</span>
                            </div>

                            <div className="leave-stat-card approved" onClick={() => setStatusFilter('approved')} style={{ cursor: 'pointer' }}>
                                <span className="leave-stat-header">APPROVED</span>
                                <div className="leave-stat-value">{stats.approved}</div>
                                <span className="leave-stat-footer">This Month</span>
                            </div>

                            <div className="leave-stat-card rejected" onClick={() => setStatusFilter('rejected')} style={{ cursor: 'pointer' }}>
                                <span className="leave-stat-header">REJECTED</span>
                                <div className="leave-stat-value">{stats.rejected}</div>
                                <span className="leave-stat-footer">Declined</span>
                            </div>
                        </div>

                        {/* Filter Tabs */}
                        <div className="leave-tabs-pill-row">
                            <button
                                type="button"
                                onClick={() => setStatusFilter('pending')}
                                className={`leave-tab-pill ${statusFilter === 'pending' ? 'active' : ''}`}
                            >
                                Pending ({stats.pending})
                            </button>
                            <button
                                type="button"
                                onClick={() => setStatusFilter('all')}
                                className={`leave-tab-pill ${statusFilter === 'all' ? 'active' : ''}`}
                            >
                                All ({stats.total})
                            </button>
                            <button
                                type="button"
                                onClick={() => setStatusFilter('approved')}
                                className={`leave-tab-pill ${statusFilter === 'approved' ? 'active' : ''}`}
                            >
                                Approved
                            </button>
                            <button
                                type="button"
                                onClick={() => setStatusFilter('rejected')}
                                className={`leave-tab-pill ${statusFilter === 'rejected' ? 'active' : ''}`}
                            >
                                Rejected
                            </button>
                        </div>

                        {/* Search and Filter Bar */}
                        <div className="leave-search-row">
                            <div className="leave-search-input-box">
                                <Search size={16} className="text-muted-foreground" />
                                <input
                                    type="text"
                                    placeholder="Search employee, ID, reason..."
                                    value={searchQuery}
                                    onChange={(e) => setSearchQuery(e.target.value)}
                                />
                                {searchQuery && (
                                    <button 
                                        type="button" 
                                        onClick={() => setSearchQuery('')}
                                        style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--muted-foreground)' }}
                                    >
                                        <X size={14} />
                                    </button>
                                )}
                            </div>
                            <button 
                                type="button" 
                                className="leave-filter-btn" 
                                title="Filter"
                                onClick={() => setStatusFilter(prev => prev === 'all' ? 'pending' : 'all')}
                            >
                                <Filter size={16} />
                            </button>
                        </div>

                        {/* Leave Cards List */}
                        <div className="leave-cards-list">
                            {loading ? (
                                <div style={{ textAlign: 'center', padding: '2.5rem', color: 'var(--muted-foreground)' }}>
                                    <RotateCw size={24} className="spinning text-amber-500 mb-2" />
                                    <p>Loading leave requests from database...</p>
                                </div>
                            ) : filteredLeaves.length === 0 ? (
                                <div style={{ textAlign: 'center', padding: '2.5rem', color: 'var(--muted-foreground)' }}>
                                    No {statusFilter !== 'all' ? statusFilter : ''} leave requests found.
                                </div>
                            ) : (
                                filteredLeaves.map((leave) => {
                                    const empName = leave.employees?.name || 'Employee';
                                    const empId = leave.employees?.employee_id || 'ID N/A';
                                    const empRole = leave.employees?.job_role || '';
                                    const duration = calculateDuration(leave.start_date, leave.end_date);
                                    const isPending = leave.status === 'pending';
                                    const isApproved = leave.status === 'approved';
                                    const isRejected = leave.status === 'rejected';

                                    const isExec = isExecutiveRequester(leave);
                                    const isSelf = leave.employee_id === user.id;

                                    // Authority rules:
                                    // - CEO can approve all leaves (employees, HR, EA, etc.)
                                    // - Non-CEO admins cannot approve other executives or themselves (must go to CEO)
                                    const canApprove = isCurrentUserCeo || (!isExec && !isSelf);

                                    return (
                                        <div 
                                            key={leave.id} 
                                            className={`leave-item-card ${isPending ? 'is-pending' : ''} ${isExec ? 'is-executive' : ''}`}
                                        >
                                            {/* Top Row: Avatar + Name + Role + Status Pill */}
                                            <div className="leave-card-top-row">
                                                <div className="leave-user-info-cluster">
                                                    <div className="leave-user-avatar">
                                                        {leave.employees?.avatar_url ? (
                                                            <img src={leave.employees.avatar_url} alt={empName} />
                                                        ) : (
                                                            empName.charAt(0).toUpperCase()
                                                        )}
                                                    </div>
                                                    <div className="leave-user-meta">
                                                        <div className="flex items-center gap-1.5 flex-wrap">
                                                            <h3 className="leave-emp-name">{empName}</h3>
                                                            {isExec && (
                                                                <span className="executive-badge-pill" title="Executive leave request forwarded to CEO">
                                                                    <Crown size={11} />
                                                                    <span>{empRole || 'HR / EA'}</span>
                                                                </span>
                                                            )}
                                                        </div>
                                                        <span className="leave-emp-id">{empId}</span>
                                                    </div>
                                                </div>

                                                <span className={`leave-status-pill ${leave.status}`}>
                                                    {isPending && '● PENDING'}
                                                    {isApproved && '✓ APPROVED'}
                                                    {isRejected && '⊘ REJECTED'}
                                                </span>
                                            </div>

                                            {/* Date Range Box */}
                                            <div className="leave-period-box">
                                                <div className="leave-period-dates">
                                                    <Calendar size={14} className="text-muted-foreground" />
                                                    <span>{leave.start_date}</span>
                                                    <span className="leave-period-arrow">➔</span>
                                                    <span>{leave.end_date}</span>
                                                </div>
                                                <span className="leave-duration-badge">
                                                    {duration} {duration === 1 ? 'Day' : 'Days'}
                                                </span>
                                            </div>

                                            {/* Leave Type Tag */}
                                            <span className="leave-type-tag">
                                                {leave.leave_type || (leave.reason?.startsWith('[') ? leave.reason.split(']')[0].replace('[', '') : 'Time Off')}
                                            </span>

                                            {/* Reason Text */}
                                            {leave.reason && (
                                                <p className="leave-reason-text">
                                                    {leave.reason.startsWith('[') 
                                                        ? leave.reason.substring(leave.reason.indexOf(']') + 1).trim()
                                                        : leave.reason}
                                                </p>
                                            )}

                                            {/* Action Buttons or Status Footer */}
                                            {isPending ? (
                                                canApprove ? (
                                                    <div className="leave-actions-row">
                                                        <button
                                                            type="button"
                                                            onClick={() => handleStatusUpdate(leave.id, 'approved', empName)}
                                                            disabled={actionLoading}
                                                            className="btn-leave-approve"
                                                        >
                                                            <Check size={16} /> 
                                                            <span>{isCurrentUserCeo && isExec ? 'Approve (CEO)' : 'Approve'}</span>
                                                        </button>
                                                        <button
                                                            type="button"
                                                            onClick={() => handleStatusUpdate(leave.id, 'rejected', empName)}
                                                            disabled={actionLoading}
                                                            className="btn-leave-reject"
                                                        >
                                                            <X size={16} /> 
                                                            <span>Reject</span>
                                                        </button>
                                                    </div>
                                                ) : (
                                                    <div className="leave-executive-waiting-bar">
                                                        <Shield size={14} className="text-amber-500" />
                                                        <span>
                                                            {isSelf 
                                                                ? 'Your application is awaiting CEO approval.' 
                                                                : 'Executive Leave — Requires CEO Approval.'}
                                                        </span>
                                                    </div>
                                                )
                                            ) : isApproved ? (
                                                <div className="leave-card-completed-bar">
                                                    <span className="leave-manager-note">
                                                        {isExec ? 'Approved by CEO' : 'Approved by Management'}
                                                    </span>
                                                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                                                        {(() => {
                                                            const leaveMonth = getMonthKey(leave.start_date || new Date());
                                                            const empMonthDays = countApprovedLeaveDaysInMonth(
                                                                leaves.filter((l) => l.employee_id === leave.employee_id),
                                                                leaveMonth
                                                            );
                                                            const targetObj = {
                                                                id: leave.employee_id,
                                                                role: leave.employees?.role || (isExec ? 'admin' : 'employee'),
                                                            };
                                                            if (empMonthDays > 2 && canManageEmployeePoints(user, targetObj)) {
                                                                return (
                                                                    <button
                                                                        type="button"
                                                                        onClick={() => openExtraLeavePointsPage(leave)}
                                                                        style={{
                                                                            padding: '0.28rem 0.6rem',
                                                                            borderRadius: '8px',
                                                                            border: '1px solid #fecaca',
                                                                            background: '#fef2f2',
                                                                            color: '#b91c1c',
                                                                            fontSize: '0.72rem',
                                                                            fontWeight: 700,
                                                                            cursor: 'pointer',
                                                                        }}
                                                                    >
                                                                        Extra Leave (-1 pt)
                                                                    </button>
                                                                );
                                                            }
                                                            return null;
                                                        })()}
                                                        <button
                                                            type="button"
                                                            onClick={() => setSelectedLeave(leave)}
                                                            className="btn-view-details-link"
                                                        >
                                                            View Details <ChevronRight size={14} />
                                                        </button>
                                                    </div>
                                                </div>
                                            ) : (
                                                <div className="leave-card-completed-bar">
                                                    <span className="leave-rejection-note" title={leave.reason}>
                                                        Declined
                                                    </span>
                                                    <button
                                                        type="button"
                                                        onClick={() => setSelectedLeave(leave)}
                                                        className="btn-view-details-link"
                                                    >
                                                        View Log <ChevronRight size={14} />
                                                    </button>
                                                </div>
                                            )}
                                        </div>
                                    );
                                })
                            )}
                        </div>

                        {/* Footer Counter */}
                        <div className="leave-footer-counter">
                            Showing {filteredLeaves.length} of {stats.total} time-off requests
                        </div>
                    </div>
                )}

                {/* ============================================================ */}
                {/* VIEW B: MY LEAVE (Admin / HR / EA Personal Leave Portal)      */}
                {/* ============================================================ */}
                {adminLeaveView === 'my-leave' && (
                    <div className="admin-leave-view-pane animate-fade-in">
                        
                        {/* Executive Notice Banner: Explains that HR/EA leave goes to CEO */}
                        <div className="executive-routing-notice">
                            <div className="notice-icon-box">
                                <Crown size={22} />
                            </div>
                            <div className="notice-text-content">
                                <h4 className="notice-title">Executive Leave Routing to CEO</h4>
                                <p className="notice-desc">
                                    As an administrative officer ({user.job_role || 'HR / EA / Admin'}), your leave requests are routed directly to the CEO for review and approval.
                                </p>
                            </div>
                        </div>

                        {/* My Leave Allowance KPI Cards */}
                        <div className="my-leave-stats-grid">
                            <div className="my-leave-kpi-card available">
                                <span className="kpi-label">Available Balance</span>
                                <div className="kpi-value-row">
                                    <span className="kpi-num text-emerald-500">{myStats.available}</span>
                                    <span className="kpi-unit">/ 18 Days</span>
                                </div>
                                <span className="kpi-sub">Annual Time-Off Allowance</span>
                            </div>

                            <div className="my-leave-kpi-card approved">
                                <span className="kpi-label">Approved by CEO</span>
                                <div className="kpi-value-row">
                                    <span className="kpi-num text-blue-500">{myStats.approved}</span>
                                    <span className="kpi-unit">Days</span>
                                </div>
                                <span className="kpi-sub">Officially Sanctioned</span>
                            </div>

                            <div className="my-leave-kpi-card pending">
                                <span className="kpi-label">Pending with CEO</span>
                                <div className="kpi-value-row">
                                    <span className="kpi-num text-amber-500">{myStats.pending}</span>
                                    <span className="kpi-unit">Days</span>
                                </div>
                                <span className="kpi-sub">Awaiting Executive Decision</span>
                            </div>
                        </div>

                        {/* Internal Subtabs: Apply Leave vs My Leave History */}
                        <div className="my-leave-subnav-row">
                            <button
                                type="button"
                                onClick={() => setMyLeaveSubTab('apply')}
                                className={`my-leave-subnav-btn ${myLeaveSubTab === 'apply' ? 'active' : ''}`}
                            >
                                <PlusCircle size={15} />
                                <span>Apply for Leave</span>
                            </button>
                            <button
                                type="button"
                                onClick={() => setMyLeaveSubTab('history')}
                                className={`my-leave-subnav-btn ${myLeaveSubTab === 'history' ? 'active' : ''}`}
                            >
                                <History size={15} />
                                <span>My Leave History ({myLeaves.length})</span>
                            </button>
                        </div>

                        {/* Subtab 1: Apply for Leave Form */}
                        {myLeaveSubTab === 'apply' && (
                            <div className="my-leave-form-card animate-fade-in">
                                <div className="my-leave-form-header">
                                    <div className="my-leave-form-title-group">
                                        <div className="my-leave-sparkle-badge">
                                            <Sparkles size={18} />
                                        </div>
                                        <div>
                                            <h3 className="form-card-title">Apply for Personal Leave</h3>
                                            <p className="form-card-subtitle">Submit your time-off dates for CEO review</p>
                                        </div>
                                    </div>
                                    {myRequestedDuration > 0 && (
                                        <span className="duration-pill">
                                            {myRequestedDuration} {myRequestedDuration === 1 ? 'Day' : 'Days'} Requested
                                        </span>
                                    )}
                                </div>

                                <form onSubmit={handleMyLeaveSubmit} className="my-leave-form">
                                    {/* Leave Category Dropdown */}
                                    <div className="form-group">
                                        <label htmlFor="admin-leave-category" className="form-label">
                                            <FileText size={14} className="form-label-icon" />
                                            <span>Leave Category</span>
                                            <span className="required-star">*</span>
                                        </label>
                                        <select
                                            id="admin-leave-category"
                                            value={myLeaveType}
                                            onChange={(e) => setMyLeaveType(e.target.value)}
                                            className="form-input category-select-dropdown"
                                        >
                                            <option value="Casual Leave">Casual Leave (Personal / Family)</option>
                                            <option value="Sick Leave">Sick Leave (Medical Emergency)</option>
                                            <option value="Paid Time Off">Paid Time Off (Annual Vacation)</option>
                                            <option value="Work From Home">Work From Home (Remote Work)</option>
                                            <option value="Emergency Leave">Emergency Leave (Immediate Notice)</option>
                                        </select>
                                    </div>

                                    {/* Date Range Inputs */}
                                    <div className="form-grid-2">
                                        <div className="form-group">
                                            <label htmlFor="admin-leave-start-date" className="form-label">
                                                <span>Start Date</span>
                                                <span className="required-star">*</span>
                                            </label>
                                            <input
                                                id="admin-leave-start-date"
                                                type="date"
                                                value={myLeaveFormData.start_date}
                                                onChange={(e) => setMyLeaveFormData(prev => ({ ...prev, start_date: e.target.value }))}
                                                className={`form-input ${twoHourWarning ? 'input-warning' : ''}`}
                                                required
                                            />
                                        </div>

                                        <div className="form-group">
                                            <label htmlFor="admin-leave-end-date" className="form-label">
                                                <span>End Date</span>
                                                <span className="required-star">*</span>
                                            </label>
                                            <input
                                                id="admin-leave-end-date"
                                                type="date"
                                                value={myLeaveFormData.end_date}
                                                min={myLeaveFormData.start_date || undefined}
                                                onChange={(e) => setMyLeaveFormData(prev => ({ ...prev, end_date: e.target.value }))}
                                                className="form-input"
                                                required
                                            />
                                        </div>
                                    </div>

                                    {/* 2-Hour Advance Notice Warning */}
                                    {twoHourWarning && (
                                        <div className="my-leave-warning-banner">
                                            <AlertCircle size={18} className="my-leave-warning-icon" />
                                            <div className="my-leave-warning-text">
                                                {twoHourWarning}
                                            </div>
                                        </div>
                                    )}

                                    {/* Reason Textarea */}
                                    <div className="form-group">
                                        <label htmlFor="admin-leave-reason" className="form-label">
                                            <span>Reason / Remarks for CEO</span>
                                            <span className="required-star">*</span>
                                        </label>
                                        <textarea
                                            id="admin-leave-reason"
                                            rows={4}
                                            placeholder="Please provide the purpose or details of your leave request..."
                                            value={myLeaveFormData.reason}
                                            onChange={(e) => setMyLeaveFormData(prev => ({ ...prev, reason: e.target.value }))}
                                            className="form-textarea"
                                            required
                                        />
                                    </div>

                                    {/* Actions */}
                                    <div className="my-leave-form-actions">
                                        <button
                                            type="button"
                                            onClick={() => setMyLeaveFormData({ start_date: '', end_date: '', reason: '' })}
                                            className="btn-secondary"
                                            disabled={myLeaveSubmitting}
                                        >
                                            Clear Form
                                        </button>
                                        <button
                                            type="submit"
                                            className="btn-submit-to-ceo"
                                            disabled={myLeaveSubmitting}
                                        >
                                            {myLeaveSubmitting ? (
                                                <>
                                                    <RotateCw size={16} className="spinning" />
                                                    <span>Routing to CEO...</span>
                                                </>
                                            ) : (
                                                <>
                                                    <Send size={15} />
                                                    <span>Submit Request to CEO</span>
                                                </>
                                            )}
                                        </button>
                                    </div>
                                </form>
                            </div>
                        )}

                        {/* Subtab 2: My Leave History */}
                        {myLeaveSubTab === 'history' && (
                            <div className="my-leave-history-pane animate-fade-in">
                                {myLeaves.length === 0 ? (
                                    <div className="my-leave-empty-box">
                                        <Calendar size={36} className="text-amber-500 mb-2" />
                                        <h4 className="font-bold">No Leave Applications Found</h4>
                                        <p className="text-xs text-muted-foreground mt-1 mb-3">
                                            You haven't submitted any leave requests yet.
                                        </p>
                                        <button
                                            type="button"
                                            onClick={() => setMyLeaveSubTab('apply')}
                                            className="btn-submit-to-ceo"
                                        >
                                            <PlusCircle size={15} />
                                            <span>Apply for Leave</span>
                                        </button>
                                    </div>
                                ) : (
                                    <div className="my-leave-history-list">
                                        {myLeaves.map(leave => {
                                            const duration = calculateDuration(leave.start_date, leave.end_date);
                                            const isPending = leave.status === 'pending';
                                            const isApproved = leave.status === 'approved';
                                            const isRejected = leave.status === 'rejected';

                                            return (
                                                <div key={leave.id} className={`my-history-card ${isPending ? 'pending' : ''}`}>
                                                    <div className="my-history-top-row">
                                                        <div className="flex items-center gap-2">
                                                            <Calendar size={15} className="text-amber-500" />
                                                            <span className="font-mono font-semibold text-sm">
                                                                {leave.start_date} ➔ {leave.end_date}
                                                            </span>
                                                            <span className="duration-pill sm">
                                                                {duration} {duration === 1 ? 'Day' : 'Days'}
                                                            </span>
                                                        </div>

                                                        <span className={`leave-status-pill ${leave.status}`}>
                                                            {isPending && '● PENDING CEO'}
                                                            {isApproved && '✓ APPROVED BY CEO'}
                                                            {isRejected && '⊘ DECLINED'}
                                                        </span>
                                                    </div>

                                                    <div className="my-history-body">
                                                        <span className="leave-type-tag">
                                                            {leave.leave_type || (leave.reason?.startsWith('[') ? leave.reason.split(']')[0].replace('[', '') : 'Personal Leave')}
                                                        </span>
                                                        <p className="my-history-reason">
                                                            {leave.reason?.startsWith('[') 
                                                                ? leave.reason.substring(leave.reason.indexOf(']') + 1).trim()
                                                                : leave.reason}
                                                        </p>
                                                    </div>

                                                    {isPending && (
                                                        <div className="my-history-actions">
                                                            <button
                                                                type="button"
                                                                onClick={() => promptDeleteMyLeave(leave.id)}
                                                                className="btn-withdraw-leave"
                                                            >
                                                                <Trash2 size={13} />
                                                                <span>Withdraw Application</span>
                                                            </button>
                                                        </div>
                                                    )}
                                                </div>
                                            );
                                        })}
                                    </div>
                                )}
                            </div>
                        )}
                    </div>
                )}

                {/* ============================================================ */}
                {/* 3. MODAL: Detailed Review Modal                              */}
                {/* ============================================================ */}
                {selectedLeave && (
                    <div className="modal-backdrop-custom" onClick={() => setSelectedLeave(null)}>
                        <div className="leave-modal-dialog" onClick={(e) => e.stopPropagation()}>
                            {/* Modal Header */}
                            <div className="leave-modal-header">
                                <div className="leave-modal-title-group">
                                    <div className="leave-modal-icon-badge">
                                        <CalendarRange size={20} />
                                    </div>
                                    <div>
                                        <h3 className="leave-modal-title">Leave Application Review</h3>
                                        <span className="leave-modal-subtitle">Official Time-Off Record</span>
                                    </div>
                                </div>
                                <button 
                                    onClick={() => setSelectedLeave(null)} 
                                    className="leave-modal-close-btn"
                                    title="Close Dialog"
                                >
                                    <X size={18} />
                                </button>
                            </div>

                            {/* Modal Content */}
                            <div className="leave-modal-body">
                                <div className="leave-modal-emp-card">
                                    <div className="leave-modal-avatar">
                                        {selectedLeave.employees?.avatar_url ? (
                                            <img src={selectedLeave.employees.avatar_url} alt="Profile" />
                                        ) : (
                                            <span>{selectedLeave.employees?.name?.charAt(0) || 'E'}</span>
                                        )}
                                    </div>
                                    <div className="leave-modal-emp-info">
                                        <div className="leave-modal-emp-top">
                                            <h4 className="leave-modal-emp-name">{selectedLeave.employees?.name}</h4>
                                            <span className={`leave-status-chip ${selectedLeave.status}`}>
                                                {selectedLeave.status === 'approved' && <CheckCircle2 size={12} />}
                                                {selectedLeave.status === 'rejected' && <AlertCircle size={12} />}
                                                {selectedLeave.status === 'pending' && <Clock size={12} />}
                                                {selectedLeave.status}
                                            </span>
                                        </div>
                                        <div className="leave-modal-emp-meta">
                                            <span className="meta-pill id">{selectedLeave.employees?.employee_id || 'ID-Pending'}</span>
                                            <span className="meta-pill role">{selectedLeave.employees?.job_role || 'Staff Member'}</span>
                                        </div>
                                    </div>
                                </div>

                                <div className="leave-modal-metrics-grid">
                                    <div className="leave-metric-card">
                                        <div className="metric-header">
                                            <Calendar size={13} className="text-amber-500" />
                                            <span>DATES APPLIED</span>
                                        </div>
                                        <div className="metric-value dates">
                                            <span>{selectedLeave.start_date}</span>
                                            <span className="date-arrow">→</span>
                                            <span>{selectedLeave.end_date}</span>
                                        </div>
                                    </div>

                                    <div className="leave-metric-card">
                                        <div className="metric-header">
                                            <Clock size={13} className="text-blue-500" />
                                            <span>TOTAL DURATION</span>
                                        </div>
                                        <div className="metric-value duration">
                                            <strong>{calculateDuration(selectedLeave.start_date, selectedLeave.end_date)}</strong>
                                            <span>Day(s)</span>
                                        </div>
                                    </div>
                                </div>

                                <div className="leave-modal-reason-box">
                                    <div className="reason-box-header">
                                        <FileText size={13} className="text-muted-foreground" />
                                        <span>STATED REASON</span>
                                    </div>
                                    <p className="reason-box-text">
                                        {selectedLeave.reason || 'No specific explanation provided.'}
                                    </p>
                                </div>
                            </div>

                            {/* Modal Footer */}
                            <div className="leave-modal-footer">
                                <button
                                    type="button"
                                    onClick={() => setSelectedLeave(null)}
                                    className="leave-modal-dismiss-btn"
                                >
                                    Close
                                </button>

                                {selectedLeave.status === 'pending' && (isCurrentUserCeo || !isExecutiveRequester(selectedLeave)) && (
                                    <div className="leave-modal-action-btns">
                                        <button
                                            onClick={() => handleStatusUpdate(selectedLeave.id, 'rejected', selectedLeave.employees?.name)}
                                            className="btn-leave-modal-reject"
                                            disabled={actionLoading}
                                        >
                                            <X size={15} />
                                            <span>Reject</span>
                                        </button>
                                        <button
                                            onClick={() => handleStatusUpdate(selectedLeave.id, 'approved', selectedLeave.employees?.name)}
                                            className="btn-leave-modal-approve"
                                            disabled={actionLoading}
                                        >
                                            <Check size={15} />
                                            <span>Approve</span>
                                        </button>
                                    </div>
                                )}
                            </div>
                        </div>
                    </div>
                )}

                {/* ============================================================ */}
                {/* 4. MODAL: Confirm Delete / Cancel Personal Leave Application */}
                {/* ============================================================ */}
                <ConfirmModal
                    isOpen={deleteModalOpen}
                    title="Withdraw Leave Request?"
                    message="Are you sure you want to withdraw this leave application? This request will be permanently cancelled."
                    confirmText="Withdraw Request"
                    cancelText="Keep Request"
                    variant="danger"
                    loading={deleteLoading}
                    onConfirm={confirmDeleteMyLeave}
                    onCancel={() => {
                        setDeleteModalOpen(false);
                        setDeleteTargetId(null);
                    }}
                />

            </div>
        </Layout>
    );
}
