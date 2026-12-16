import { useEffect, useState, useMemo } from 'react';
import Layout from '../components/Layout';
import { supabase } from '../lib/supabase';
import { isNetworkPaused, logUnexpectedError, onNetworkRecovered } from '../utils/networkGuard';
import { useAuth } from '../context/AuthContext';
import { createMultipleNotifications, NOTIFICATION_TYPES } from '../services/notificationService';
import { useToast } from '../context/ToastContext';
import ConfirmModal from '../components/ConfirmModal';
import { formatLocalDate } from '../utils/dateUtils';
import { 
    Calendar, 
    PlusCircle, 
    History, 
    Trash2, 
    Clock, 
    CheckCircle2, 
    AlertCircle, 
    Sparkles, 
    Shield, 
    TrendingUp, 
    FileText 
} from 'lucide-react';
import './EmployeeLeaves.css';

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

export default function EmployeeLeaves() {
    const { user } = useAuth();
    const { success, error } = useToast();

    const [leaves, setLeaves] = useState([]);
    const [activeTab, setActiveTab] = useState('request');
    const [loading, setLoading] = useState(false);
    const [leaveType, setLeaveType] = useState('Casual Leave');
    const [formData, setFormData] = useState({
        start_date: '',
        end_date: '',
        reason: ''
    });

    const [showDeleteModal, setShowDeleteModal] = useState(false);
    const [deleteTargetId, setDeleteTargetId] = useState(null);

    useEffect(() => {
        if (!user) return undefined;
        fetchMyLeaves();
        return onNetworkRecovered(() => {
            fetchMyLeaves();
        });
    }, [user]);

    const fetchMyLeaves = async () => {
        if (!user?.id || isNetworkPaused()) return;
        try {
            const { data, error: err } = await supabase
                .from('leaves')
                .select('*')
                .eq('employee_id', user.id)
                .order('created_at', { ascending: false });

            if (err) throw err;
            setLeaves(data || []);
        } catch (err) {
            logUnexpectedError('Error fetching leaves:', err);
        }
    };

    // Calculate requested duration safely
    const requestedDuration = useMemo(() => {
        return calculateDays(formData.start_date, formData.end_date);
    }, [formData.start_date, formData.end_date]);

    // Leave summary stats
    const stats = useMemo(() => {
        let approved = 0;
        let pending = 0;

        leaves.forEach(l => {
            const days = calculateDays(l.start_date, l.end_date);
            if (l.status === 'approved') approved += days;
            if (l.status === 'pending') pending += days;
        });

        const totalAllowance = 18;
        return {
            available: Math.max(0, totalAllowance - approved),
            approved,
            pending
        };
    }, [leaves]);

    // Live 2-hour advance notice warning based on 09:00 AM shift start
    const twoHourWarning = useMemo(() => {
        if (!formData.start_date || leaveType === 'Emergency Leave') return null;

        const [y, m, d] = formData.start_date.split('-').map(Number);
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
    }, [formData.start_date, leaveType]);

    const handleSubmit = async (e) => {
        e.preventDefault();
        setLoading(true);
        try {
            if (!formData.start_date || !formData.end_date) {
                throw new Error('Please select both start and end dates.');
            }

            if (new Date(formData.end_date) < new Date(formData.start_date)) {
                throw new Error('End date cannot be earlier than start date.');
            }

            if (!formData.reason.trim()) {
                throw new Error('Please provide a reason for your leave request.');
            }

            // ── 2-Hour Advance Notice Check (Exempt for Emergency Leave) ──────
            if (leaveType !== 'Emergency Leave') {
                const [y, m, d] = formData.start_date.split('-').map(Number);
                const shiftStart = new Date(y, m - 1, d, 9, 0, 0);
                const now = new Date();
                const diffHours = (shiftStart.getTime() - now.getTime()) / (1000 * 60 * 60);

                if (diffHours < 2) {
                    throw new Error(
                        'Standard leave requests must be submitted at least 2 hours before the start of the workday (09:00 AM). ' +
                        'For urgent same-day leaves, please select "Emergency Leave" or contact your manager directly.'
                    );
                }
            }
            // ─────────────────────────────────────────────────────────────────

            // Check for date overlap with existing active leaves
            const hasOverlap = leaves.some(l => {
                if (l.status === 'rejected') return false;
                return (formData.start_date <= l.end_date && formData.end_date >= l.start_date);
            });

            if (hasOverlap) {
                throw new Error('You already have a pending or approved leave request covering these dates.');
            }

            // Check if requested duration exceeds available days (except Emergency Leave which allows HR override)
            if (leaveType !== 'Emergency Leave' && requestedDuration > stats.available) {
                throw new Error(`Requested duration (${requestedDuration} days) exceeds your available balance (${stats.available} days).`);
            }

            const formattedReason = `[${leaveType}] ${formData.reason.trim()}`;

            const { error: err } = await supabase
                .from('leaves')
                .insert([{
                    employee_id: user.id,
                    start_date: formData.start_date,
                    end_date: formData.end_date,
                    reason: formattedReason,
                    status: 'pending'
                }]);

            if (err) throw err;

            // Notify Admins about the new leave request
            (async () => {
                try {
                    const { data: admins } = await supabase
                        .from('employees')
                        .select('id, employee_id')
                        .eq('role', 'admin');

                    if (admins && admins.length > 0) {
                        await createMultipleNotifications(admins, {
                            senderUserId: user.id,
                            type: NOTIFICATION_TYPES.LEAVE,
                            title: 'Leave Request',
                            message: `${user.name} has submitted a new leave request (${formData.start_date} to ${formData.end_date}).`,
                            data: { screen: '/admin/leaves' }
                        });
                    }
                } catch (notifErr) {
                    console.warn('Leave request notif error:', notifErr);
                }
            })();

            success('Your leave request has been submitted for management review.', 'Leave Submitted');
            setFormData({ start_date: '', end_date: '', reason: '' });
            fetchMyLeaves();
            setActiveTab('history');
        } catch (err) {
            console.error('Leave submit error:', err);
            error(err.message, 'Submission Failed');
        } finally {
            setLoading(false);
        }
    };

    const handleDelete = (id) => {
        setDeleteTargetId(id);
        setShowDeleteModal(true);
    };

    const confirmDelete = async () => {
        if (!deleteTargetId) return;

        try {
            const { error: err } = await supabase
                .from('leaves')
                .delete()
                .eq('id', deleteTargetId);

            if (err) throw err;

            success('Pending leave request cancelled.', 'Request Withdrawn');
            fetchMyLeaves();
            setShowDeleteModal(false);
            setDeleteTargetId(null);
        } catch (err) {
            console.error('Delete error:', err);
            error(err.message || 'Failed to delete request', 'Error');
        }
    };

    const getStatusClass = (status) => {
        switch (status) {
            case 'approved': return 'approved';
            case 'rejected': return 'rejected';
            default: return 'pending';
        }
    };

    const getStatusIcon = (status) => {
        switch (status) {
            case 'approved': return <CheckCircle2 size={13} />;
            case 'rejected': return <AlertCircle size={13} />;
            default: return <Clock size={13} />;
        }
    };

    const isSubmitDisabled = loading || (!!twoHourWarning && leaveType !== 'Emergency Leave');

    return (
        <Layout>
            <div className="el-root animate-fade-in">
                <ConfirmModal
                    isOpen={showDeleteModal}
                    title="Cancel Leave Request?"
                    message="Are you sure you want to withdraw this pending leave request?"
                    confirmText="Cancel Request"
                    cancelText="Keep"
                    variant="danger"
                    onConfirm={confirmDelete}
                    onCancel={() => {
                        setShowDeleteModal(false);
                        setDeleteTargetId(null);
                    }}
                />

                {/* Page Header */}
                <div className="el-header">
                    <div className="el-header-left">
                        <div className="el-header-icon">
                            <Calendar size={22} />
                        </div>
                        <div>
                            <h1 className="el-title">Leave Applications &amp; Balance</h1>
                            <p className="el-subtitle">Request planned time off or view your active balance and status history.</p>
                        </div>
                    </div>

                    <div className="el-tabs">
                        <button
                            type="button"
                            onClick={() => setActiveTab('request')}
                            className={`el-tab ${activeTab === 'request' ? 'active' : ''}`}
                        >
                            <PlusCircle size={15} />
                            Apply Leave
                        </button>
                        <button
                            type="button"
                            onClick={() => setActiveTab('history')}
                            className={`el-tab ${activeTab === 'history' ? 'active' : ''}`}
                        >
                            <History size={15} />
                            My History ({leaves.length})
                        </button>
                    </div>
                </div>

                {/* Stats Strip */}
                <div className="el-stats-strip">
                    <div className="el-stat-card el-stat-green">
                        <div className="el-stat-icon"><TrendingUp size={20} /></div>
                        <div className="el-stat-body">
                            <span className="el-stat-label">Available Days</span>
                            <span className="el-stat-value">{stats.available}</span>
                            <span className="el-stat-sub">Annual balance</span>
                        </div>
                    </div>

                    <div className="el-stat-card el-stat-blue">
                        <div className="el-stat-icon"><CheckCircle2 size={20} /></div>
                        <div className="el-stat-body">
                            <span className="el-stat-label">Approved Days</span>
                            <span className="el-stat-value">{stats.approved}</span>
                            <span className="el-stat-sub">Consumed to date</span>
                        </div>
                    </div>

                    <div className="el-stat-card el-stat-amber">
                        <div className="el-stat-icon"><Clock size={20} /></div>
                        <div className="el-stat-body">
                            <span className="el-stat-label">Pending Days</span>
                            <span className="el-stat-value">{stats.pending}</span>
                            <span className="el-stat-sub">Awaiting review</span>
                        </div>
                    </div>
                </div>

                {/* Policy Notice */}
                <div className="el-policy-notice">
                    <Shield size={16} className="el-policy-icon" />
                    <span>
                        <strong>Policy:</strong> All standard leave requests must be submitted at least <strong>2 hours before</strong> shift start (09:00 AM). For sudden emergencies, choose <em>Emergency Leave</em>.
                    </span>
                </div>

                {/* Main Content */}
                {activeTab === 'request' ? (
                    <div className="el-form-wrap">
                        <div className="el-form-card">
                            <div className="el-form-header">
                                <Sparkles size={18} className="el-sparkle" />
                                <h2 className="el-form-title">Apply Leave Application</h2>
                            </div>

                            <form onSubmit={handleSubmit} className="el-form">
                                {/* Leave Category */}
                                <div className="el-field">
                                    <label className="el-label">
                                        <FileText size={13} />
                                        Leave Category
                                    </label>
                                    <select
                                        value={leaveType}
                                        onChange={(e) => setLeaveType(e.target.value)}
                                        className="el-input"
                                    >
                                        <option value="Casual Leave">Casual Leave (Personal / Family)</option>
                                        <option value="Sick Leave">Sick Leave (Medical Emergency)</option>
                                        <option value="Paid Time Off">Paid Time Off (Annual Vacation)</option>
                                        <option value="Work From Home">Work From Home (Remote Work)</option>
                                        <option value="Emergency Leave">Emergency Leave (Immediate Notice)</option>
                                    </select>
                                </div>

                                {/* Date Row */}
                                <div className="el-date-row">
                                    <div className="el-field">
                                        <label className="el-label">
                                            <Calendar size={13} />
                                            Start Date
                                        </label>
                                        <input
                                            type="date"
                                            value={formData.start_date}
                                            onChange={(e) => setFormData({ ...formData, start_date: e.target.value })}
                                            className={`el-input ${twoHourWarning ? 'el-input-warn' : ''}`}
                                            min={formatLocalDate()}
                                            required
                                        />
                                    </div>
                                    <div className="el-field">
                                        <label className="el-label">
                                            <Calendar size={13} />
                                            End Date
                                        </label>
                                        <input
                                            type="date"
                                            value={formData.end_date}
                                            onChange={(e) => setFormData({ ...formData, end_date: e.target.value })}
                                            className="el-input"
                                            min={formData.start_date || formatLocalDate()}
                                            required
                                        />
                                    </div>
                                </div>

                                {/* 2-hour live warning banner */}
                                {twoHourWarning && (
                                    <div className="el-warn-banner">
                                        <AlertCircle size={16} />
                                        <span>{twoHourWarning}</span>
                                    </div>
                                )}

                                {/* Duration chip */}
                                {requestedDuration > 0 && (
                                    <div className="el-duration-chip">
                                        <Clock size={14} />
                                        <span>Duration: <strong>{requestedDuration} {requestedDuration === 1 ? 'Working Day' : 'Working Days'}</strong></span>
                                    </div>
                                )}

                                {/* Reason */}
                                <div className="el-field">
                                    <label className="el-label">
                                        <FileText size={13} />
                                        Reason / Context
                                    </label>
                                    <textarea
                                        value={formData.reason}
                                        onChange={(e) => setFormData({ ...formData, reason: e.target.value })}
                                        className="el-textarea"
                                        rows="4"
                                        placeholder="Provide brief details for your supervisor and HR..."
                                        required
                                    />
                                </div>

                                <button
                                    type="submit"
                                    disabled={isSubmitDisabled}
                                    className="el-submit-btn"
                                >
                                    {loading ? (
                                        <span className="el-spinner-wrap">
                                            <span className="el-spinner" />
                                            Submitting…
                                        </span>
                                    ) : (
                                        <>
                                            <PlusCircle size={16} />
                                            Submit Request
                                        </>
                                    )}
                                </button>
                            </form>
                        </div>

                        {/* Side info panel */}
                        <div className="el-info-panel">
                            <div className="el-info-card">
                                <h3 className="el-info-heading">Leave Policy</h3>
                                <ul className="el-policy-list">
                                    <li><CheckCircle2 size={13} className="el-check" /> Submit at least <strong>2 hours before</strong> shift start (09:00 AM)</li>
                                    <li><CheckCircle2 size={13} className="el-check" /> Emergency leaves permitted with manager approval</li>
                                    <li><CheckCircle2 size={13} className="el-check" /> No overlapping leave requests</li>
                                    <li><CheckCircle2 size={13} className="el-check" /> Duration cannot exceed available balance</li>
                                    <li><CheckCircle2 size={13} className="el-check" /> Total annual allowance: <strong>18 days</strong></li>
                                </ul>
                            </div>

                            <div className="el-balance-panel">
                                <span className="el-balance-label">Remaining Balance</span>
                                <div className="el-balance-ring">
                                    <span className="el-balance-num">{stats.available}</span>
                                    <span className="el-balance-unit">days</span>
                                </div>
                                <div className="el-balance-track">
                                    <div
                                        className="el-balance-fill"
                                        style={{ width: `${Math.min(100, (stats.available / 18) * 100)}%` }}
                                    />
                                </div>
                                <span className="el-balance-caption">{stats.approved} used of 18 annual days</span>
                            </div>
                        </div>
                    </div>
                ) : (
                    <div className="el-history-section">
                        {leaves.length === 0 ? (
                            <div className="el-empty-state">
                                <div className="el-empty-icon"><AlertCircle size={36} /></div>
                                <h3 className="el-empty-title">No Leave History</h3>
                                <p className="el-empty-desc">You haven't submitted any leave applications yet.</p>
                                <button
                                    type="button"
                                    onClick={() => setActiveTab('request')}
                                    className="el-empty-cta"
                                >
                                    <PlusCircle size={15} />
                                    Apply for Leave
                                </button>
                            </div>
                        ) : (
                            <div className="el-leaves-grid">
                                {leaves.map((leave) => {
                                    const days = calculateDays(leave.start_date, leave.end_date);

                                    return (
                                        <div key={leave.id} className={`el-leave-card el-leave-${getStatusClass(leave.status)}`}>
                                            <div className="el-leave-top">
                                                <div className="el-leave-dates">
                                                    <Calendar size={14} className="el-leave-cal-icon" />
                                                    <span className="el-leave-range">
                                                        {leave.start_date} — {leave.end_date}
                                                    </span>
                                                    <span className="el-leave-days-chip">{days} {days === 1 ? 'day' : 'days'}</span>
                                                </div>
                                                <span className={`el-status-badge ${getStatusClass(leave.status)}`}>
                                                    {getStatusIcon(leave.status)}
                                                    {leave.status}
                                                </span>
                                            </div>

                                            <p className="el-leave-reason">{leave.reason}</p>

                                            <div className="el-leave-footer">
                                                <span className="el-applied-date">
                                                    <Clock size={12} />
                                                    Applied {new Date(leave.created_at).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' })}
                                                </span>
                                                {leave.status === 'pending' && (
                                                    <button
                                                        type="button"
                                                        onClick={() => handleDelete(leave.id)}
                                                        className="el-delete-btn"
                                                        title="Cancel request"
                                                    >
                                                        <Trash2 size={14} />
                                                        Withdraw
                                                    </button>
                                                )}
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>
                        )}
                    </div>
                )}
            </div>
        </Layout>
    );
}
