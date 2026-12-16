import { useState, useEffect, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import Layout from '../components/Layout';
import { supabase } from '../lib/supabase';
import { isNetworkPaused, logUnexpectedError, onNetworkRecovered } from '../utils/networkGuard';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { createMultipleNotifications, NOTIFICATION_TYPES } from '../services/notificationService';
import ConfirmModal from '../components/ConfirmModal';
import ReceiptModal from '../components/ReceiptModal';
import { 
    EXPENSE_CATEGORIES, 
    PAYMENT_METHODS, 
    getCategoryMeta, 
    uploadReceipt 
} from '../utils/expenseCategories';
import { 
    Receipt, 
    Plus, 
    Search, 
    Calendar, 
    CreditCard, 
    Clock, 
    CheckCircle2, 
    AlertCircle, 
    Trash2, 
    Edit3, 
    Upload, 
    X, 
    Eye,
    TrendingUp,
    ShieldAlert,
    RotateCw,
    ArrowLeft
} from 'lucide-react';
import './Expenses.css';

const STATUS_TABS = [
    { id: 'all', label: 'All' },
    { id: 'pending', label: 'Pending' },
    { id: 'approved', label: 'Approved' },
    { id: 'settled', label: 'Reimbursed' },
    { id: 'rejected', label: 'Rejected' }
];

const getStatusLabel = (status) => {
    if (status === 'settled') return 'Reimbursed';
    if (status === 'approved') return 'Approved';
    if (status === 'rejected') return 'Rejected';
    return 'Pending';
};

// Safe local date formatting (immune to UTC midnight / DST boundary shifts)
const getTodayDateString = () => {
    const d = new Date();
    const year = d.getFullYear();
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
};

const formatExpenseDate = (dateStr) => {
    if (!dateStr) return 'N/A';
    const parts = dateStr.split('-');
    if (parts.length === 3) {
        const [y, m, d] = parts.map(Number);
        const dateObj = new Date(y, m - 1, d);
        return dateObj.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
    }
    return dateStr;
};

export default function Expenses() {
    const { user, loading: authLoading } = useAuth();
    const { success, error, info } = useToast();

    // Data state
    const [expenses, setExpenses] = useState([]);
    const [loading, setLoading] = useState(true);

    // View mode: 'list' (claims list page) | 'form' (dedicated new/edit claim page)
    const [viewMode, setViewMode] = useState('list');

    // Filters state
    const [statusFilter, setStatusFilter] = useState('all');
    const [categoryFilter, setCategoryFilter] = useState('all');
    const [searchQuery, setSearchQuery] = useState('');

    // Form state
    const [modalMode, setModalMode] = useState('create'); // 'create' or 'edit'
    const [submitting, setSubmitting] = useState(false);
    const [editingExpenseId, setEditingExpenseId] = useState(null);
    const [editingOriginalStatus, setEditingOriginalStatus] = useState('pending');

    // Form state
    const [formData, setFormData] = useState({
        title: '',
        amount: '',
        category: 'food',
        expense_date: getTodayDateString(),
        payment_method: 'upi',
        notes: '',
        receipt_url: ''
    });

    const [selectedReceiptFile, setSelectedReceiptFile] = useState(null);
    const [receiptPreview, setReceiptPreview] = useState(null);
    const fileInputRef = useRef(null);

    // Delete Confirmation
    const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
    const [deleteTargetExpense, setDeleteTargetExpense] = useState(null);
    const [deleting, setDeleting] = useState(false);

    // Rejection Reason Modal
    const [rejectionModalInfo, setRejectionModalInfo] = useState(null);

    // Lightbox Modal state
    const [lightboxExpense, setLightboxExpense] = useState(null);

    useEffect(() => {
        if (user?.id) {
            fetchExpenses(true);

            const channel = supabase
                .channel(`employee_expenses_${user.id}`)
                .on(
                    'postgres_changes',
                    {
                        event: '*',
                        schema: 'public',
                        table: 'expenses',
                        filter: `employee_id=eq.${user.id}`
                    },
                    () => {
                        fetchExpenses(false);
                    }
                )
                .subscribe();

            const unsubRecover = onNetworkRecovered(() => {
                fetchExpenses(false);
            });

            return () => {
                supabase.removeChannel(channel);
                unsubRecover();
            };
        } else if (!authLoading) {
            setLoading(false);
        }
    }, [user?.id, authLoading]);

    const fetchExpenses = async (isInitial = false) => {
        if (!user?.id || isNetworkPaused()) {
            setLoading(false);
            return;
        }
        try {
            if (isInitial || expenses.length === 0) {
                setLoading(true);
            }
            const { data, error: err } = await supabase
                .from('expenses')
                .select('*')
                .eq('employee_id', user.id)
                .neq('expense_type', 'office')
                .order('expense_date', { ascending: false })
                .order('created_at', { ascending: false });

            if (err) throw err;
            setExpenses(data || []);
        } catch (err) {
            logUnexpectedError('Failed to load expenses:', err);
            if (!isNetworkPaused()) {
                error('Failed to load reimbursement claims: ' + err.message);
            }
        } finally {
            setLoading(false);
        }
    };

    // Calculate Summary Stats cleanly (Month Claimed + Live All-Time Pending / Approved / Reimbursed)
    const stats = useMemo(() => {
        const now = new Date();
        const currentMonth = now.getMonth();
        const currentYear = now.getFullYear();

        let totalClaimedThisMonth = 0;
        let monthCount = 0;
        let pendingTotal = 0;
        let pendingCount = 0;
        let approvedTotal = 0;
        let approvedCount = 0;
        let settledTotal = 0;
        let settledCount = 0;
        let rejectedCount = 0;

        expenses.forEach(item => {
            if (!item.expense_date) return;
            const [y, m] = item.expense_date.split('-').map(Number);
            const isThisMonth = (m - 1) === currentMonth && y === currentYear;
            const amt = parseFloat(item.amount) || 0;

            if (isThisMonth) {
                totalClaimedThisMonth += amt;
                monthCount++;
            }

            if (item.status === 'pending') {
                pendingTotal += amt;
                pendingCount++;
            } else if (item.status === 'approved') {
                approvedTotal += amt;
                approvedCount++;
            } else if (item.status === 'settled') {
                settledTotal += amt;
                settledCount++;
            } else if (item.status === 'rejected') {
                rejectedCount++;
            }
        });

        return {
            totalClaimedThisMonth,
            monthCount,
            pendingTotal,
            pendingCount,
            approvedTotal,
            approvedCount,
            settledTotal,
            settledCount,
            rejectedCount,
            totalRecords: expenses.length
        };
    }, [expenses]);

    const statusCounts = useMemo(() => ({
        all: stats.totalRecords,
        pending: stats.pendingCount,
        approved: stats.approvedCount,
        settled: stats.settledCount,
        rejected: stats.rejectedCount
    }), [stats]);

    // Filtered Expenses
    const filteredExpenses = useMemo(() => {
        return expenses.filter(item => {
            // Status filter
            if (statusFilter !== 'all' && item.status !== statusFilter) {
                return false;
            }
            // Category filter
            if (categoryFilter !== 'all' && item.category !== categoryFilter) {
                return false;
            }
            // Search query
            if (searchQuery.trim()) {
                const query = searchQuery.toLowerCase();
                const matchTitle = item.title?.toLowerCase().includes(query);
                const matchNotes = item.notes?.toLowerCase().includes(query);
                const matchAmount = item.amount?.toString().includes(query);
                return matchTitle || matchNotes || matchAmount;
            }
            return true;
        });
    }, [expenses, statusFilter, categoryFilter, searchQuery]);

    // Handle Open New Claim Form
    const handleOpenCreateModal = () => {
        setModalMode('create');
        setEditingExpenseId(null);
        setEditingOriginalStatus('pending');
        setFormData({
            title: '',
            amount: '',
            category: 'food',
            expense_date: getTodayDateString(),
            payment_method: 'upi',
            notes: '',
            receipt_url: ''
        });
        setSelectedReceiptFile(null);
        setReceiptPreview(null);
        if (fileInputRef.current) {
            fileInputRef.current.value = '';
        }
        setViewMode('form');
    };

    // Handle Open Edit Claim Form (allows pending or rejected to re-submit)
    const handleOpenEditModal = (expense) => {
        if (expense.status !== 'pending' && expense.status !== 'rejected') {
            info('Approved or reimbursed claims are locked and cannot be edited.');
            return;
        }
        setModalMode('edit');
        setEditingExpenseId(expense.id);
        setEditingOriginalStatus(expense.status);
        setFormData({
            title: expense.title || '',
            amount: expense.amount || '',
            category: expense.category || 'food',
            expense_date: expense.expense_date || getTodayDateString(),
            payment_method: expense.payment_method || 'upi',
            notes: expense.notes || '',
            receipt_url: expense.receipt_url || ''
        });
        setSelectedReceiptFile(null);
        setReceiptPreview(expense.receipt_url || null);
        if (fileInputRef.current) {
            fileInputRef.current.value = '';
        }
        setViewMode('form');
    };

    // Handle File Selection
    const handleFileChange = (e) => {
        const file = e.target.files?.[0];
        if (!file) return;

        if (!file.type.startsWith('image/')) {
            error('Please select a valid image file (PNG, JPG, JPEG, WebP)');
            return;
        }

        if (file.size > 8 * 1024 * 1024) {
            error('File is too large. Please select an image under 8MB.');
            return;
        }

        setSelectedReceiptFile(file);
        const reader = new FileReader();
        reader.onload = () => {
            setReceiptPreview(reader.result);
        };
        reader.readAsDataURL(file);
    };

    const handleClearReceipt = () => {
        setSelectedReceiptFile(null);
        setReceiptPreview(null);
        setFormData(prev => ({ ...prev, receipt_url: '' }));
        if (fileInputRef.current) {
            fileInputRef.current.value = '';
        }
    };

    // Form Submit (Create / Update)
    const handleSubmitClaim = async (e) => {
        e.preventDefault();

        if (!user?.id) {
            error('Session expired. Please log in again.');
            return;
        }

        const amountNum = parseFloat(formData.amount);
        if (!formData.title.trim()) {
            error('Please enter a claim title / reason');
            return;
        }
        if (isNaN(amountNum) || amountNum <= 0) {
            error('Please enter a valid expense amount greater than ₹0');
            return;
        }
        if (amountNum > 1000000) {
            error('Amount exceeds single-claim limit (₹10,00,000). Please split or verify the entry.');
            return;
        }
        if (!formData.expense_date) {
            error('Please choose the expense date');
            return;
        }
        if (formData.expense_date > getTodayDateString()) {
            error('Expense date cannot be in the future.');
            return;
        }

        const roundedAmount = Math.round(amountNum * 100) / 100;

        setSubmitting(true);
        try {
            let finalReceiptUrl = formData.receipt_url;

            // Upload image if a new file was chosen
            if (selectedReceiptFile) {
                finalReceiptUrl = await uploadReceipt(selectedReceiptFile, user.employee_id || user.id);
            }

            if (modalMode === 'create') {
                const newClaim = {
                    employee_id: user.id,
                    title: formData.title.trim(),
                    amount: roundedAmount,
                    category: formData.category,
                    expense_type: 'claim',
                    expense_date: formData.expense_date,
                    payment_method: formData.payment_method,
                    receipt_url: finalReceiptUrl || null,
                    status: 'pending',
                    notes: formData.notes?.trim() || null
                };

                const { data, error: insertError } = await supabase
                    .from('expenses')
                    .insert([newClaim])
                    .select()
                    .single();

                if (insertError) throw insertError;

                // Notify Admins of the new expense claim
                (async () => {
                    try {
                        const { data: admins } = await supabase
                            .from('employees')
                            .select('id')
                            .eq('role', 'admin');

                        if (admins && admins.length > 0) {
                            await createMultipleNotifications(admins, {
                                senderUserId: user.id,
                                type: NOTIFICATION_TYPES.EXPENSE,
                                title: 'Expense Submitted',
                                message: `${user.name} submitted an expense claim of ₹${roundedAmount} for "${formData.title.trim()}".`,
                                data: { screen: '/admin/expenses', expenseId: data?.id }
                            });
                        }
                    } catch (e) {
                        console.warn('Expense notif error:', e);
                    }
                })();

                setExpenses(prev => [data, ...prev]);
                success('Reimbursement claim submitted successfully!', 'Claim Filed');
            } else {
                // Update mode (if previously rejected, resets to pending for admin re-evaluation)
                const updatePayload = {
                    title: formData.title.trim(),
                    amount: roundedAmount,
                    category: formData.category,
                    expense_date: formData.expense_date,
                    payment_method: formData.payment_method,
                    receipt_url: finalReceiptUrl || null,
                    status: 'pending',
                    rejection_reason: null,
                    notes: formData.notes?.trim() || null
                };

                const { data, error: updateError } = await supabase
                    .from('expenses')
                    .update(updatePayload)
                    .eq('id', editingExpenseId)
                    .eq('employee_id', user.id)
                    .select()
                    .single();

                if (updateError) throw updateError;

                if (editingOriginalStatus === 'rejected') {
                    (async () => {
                        try {
                            const { data: admins } = await supabase
                                .from('employees')
                                .select('id')
                                .eq('role', 'admin');

                            if (admins && admins.length > 0) {
                                await createMultipleNotifications(admins, {
                                    senderUserId: user.id,
                                    type: NOTIFICATION_TYPES.EXPENSE,
                                    title: 'Expense Claim Resubmitted',
                                    message: `${user.name} updated and resubmitted claim "${formData.title.trim()}" (₹${roundedAmount}).`,
                                    data: { screen: '/admin/expenses', expenseId: data?.id }
                                });
                            }
                        } catch (e) {
                            console.warn('Expense resubmit notif error:', e);
                        }
                    })();
                }

                setExpenses(prev => prev.map(item => item.id === editingExpenseId ? data : item));
                success(
                    editingOriginalStatus === 'rejected'
                        ? 'Claim corrected and resubmitted for Admin approval!'
                        : 'Claim updated successfully!',
                    'Claim Updated'
                );
            }

            setViewMode('list');
        } catch (err) {
            console.error('Error saving claim:', err);
            error(err.message || 'Failed to submit claim. Please try again.');
        } finally {
            setSubmitting(false);
        }
    };

    // Delete claim (pending or rejected allowed)
    const handleConfirmDelete = async () => {
        if (!deleteTargetExpense || !user?.id) return;
        setDeleting(true);
        try {
            const { error: delError } = await supabase
                .from('expenses')
                .delete()
                .eq('id', deleteTargetExpense.id)
                .eq('employee_id', user.id);

            if (delError) throw delError;

            setExpenses(prev => prev.filter(item => item.id !== deleteTargetExpense.id));
            success('Claim deleted successfully', 'Claim Removed');
            setShowDeleteConfirm(false);
            setDeleteTargetExpense(null);
        } catch (err) {
            console.error('Delete error:', err);
            error('Failed to delete claim: ' + err.message);
        } finally {
            setDeleting(false);
        }
    };

    // ============================================================
    // DEDICATED FULL-PAGE VIEW: NEW / EDIT REIMBURSEMENT CLAIM
    // ============================================================
    if (viewMode === 'form') {
        return (
            <Layout>
                <div className="expenses-page-container">
                    {/* Top Header with Back to Claims Button */}
                    <div className="expenses-form-page-header mb-6">
                        <button
                            type="button"
                            onClick={() => setViewMode('list')}
                            className="btn-back-to-claims"
                        >
                            <ArrowLeft size={16} />
                            <span>Back to Claims</span>
                        </button>
                        <div className="expenses-form-page-title-box mt-3">
                            <h1 className="expenses-main-title">
                                {modalMode === 'create' ? 'New Reimbursement Claim' : 'Edit Reimbursement Claim'}
                            </h1>
                            <p className="expenses-subtitle">
                                Fill in your expense details, select payment method, and upload receipt proof.
                            </p>
                        </div>
                    </div>

                    {/* Dedicated Full Page Form Card */}
                    <div className="expense-form-page-card">
                        <form onSubmit={handleSubmitClaim} className="expense-modal-body">
                            {/* Title */}
                            <div className="form-group">
                                <label className="form-label">
                                    Claim Title / Purpose <span className="text-rose-500">*</span>
                                </label>
                                <input
                                    type="text"
                                    placeholder="e.g., Client meeting coffee & snacks, Petrol for site visit"
                                    value={formData.title}
                                    onChange={(e) => setFormData(prev => ({ ...prev, title: e.target.value }))}
                                    className="form-input"
                                    required
                                />
                            </div>

                            {/* Amount & Date Row */}
                            <div className="form-grid-2">
                                <div className="form-group">
                                    <label className="form-label">
                                        Amount (₹) <span className="text-rose-500">*</span>
                                    </label>
                                    <div className="amount-input-wrapper">
                                        <span className="currency-prefix">₹</span>
                                        <input
                                            type="number"
                                            step="0.01"
                                            min="1"
                                            placeholder="0.00"
                                            value={formData.amount}
                                            onChange={(e) => setFormData(prev => ({ ...prev, amount: e.target.value }))}
                                            className="form-input font-mono font-semibold"
                                            style={{ paddingLeft: '2.25rem' }}
                                            required
                                        />
                                    </div>
                                </div>

                                <div className="form-group">
                                    <label className="form-label">
                                        Expense Date <span className="text-rose-500">*</span>
                                    </label>
                                    <input
                                        type="date"
                                        value={formData.expense_date}
                                        onChange={(e) => setFormData(prev => ({ ...prev, expense_date: e.target.value }))}
                                        className="form-input"
                                        max={getTodayDateString()}
                                        required
                                    />
                                </div>
                            </div>

                            {/* Category Selection */}
                            <div className="form-group">
                                <label className="form-label">Expense Category <span className="text-rose-500">*</span></label>
                                <div className="category-chips-grid">
                                    {EXPENSE_CATEGORIES.map(cat => {
                                        const Icon = cat.icon;
                                        const isSelected = formData.category === cat.id;

                                        return (
                                            <button
                                                key={cat.id}
                                                type="button"
                                                onClick={() => setFormData(prev => ({ ...prev, category: cat.id }))}
                                                className={`category-chip-btn ${isSelected ? 'selected' : ''}`}
                                                style={{
                                                    '--chip-color': cat.color,
                                                    '--chip-bg': cat.bgLight,
                                                    '--chip-border': cat.borderColor
                                                }}
                                            >
                                                <Icon size={16} />
                                                <span>{cat.label}</span>
                                            </button>
                                        );
                                    })}
                                </div>
                            </div>

                            {/* Payment Method */}
                            <div className="form-group">
                                <label className="form-label">How was this paid?</label>
                                <div className="payment-method-selector">
                                    {PAYMENT_METHODS.map(method => {
                                        const Icon = method.icon;
                                        const isSelected = formData.payment_method === method.id;

                                        return (
                                            <button
                                                key={method.id}
                                                type="button"
                                                onClick={() => setFormData(prev => ({ ...prev, payment_method: method.id }))}
                                                className={`payment-select-btn ${isSelected ? 'selected' : ''}`}
                                            >
                                                <Icon size={15} />
                                                <span>{method.label}</span>
                                            </button>
                                        );
                                    })}
                                </div>
                            </div>

                            {/* Receipt Upload */}
                            <div className="form-group">
                                <label className="form-label">Receipt / Bill Attachment</label>
                                <input
                                    type="file"
                                    ref={fileInputRef}
                                    accept="image/*"
                                    onChange={handleFileChange}
                                    className="hidden"
                                    id="receipt-file-input-page"
                                />

                                {receiptPreview ? (
                                    <div className="receipt-preview-box">
                                        <img src={receiptPreview} alt="Receipt Preview" className="preview-img" />
                                        <div className="preview-details">
                                            <span className="text-sm font-semibold truncate">Receipt Photo Attached</span>
                                            <span className="text-xs text-muted-foreground">Ready to upload with claim</span>
                                            <button
                                                type="button"
                                                onClick={handleClearReceipt}
                                                className="btn-clear-receipt"
                                            >
                                                <Trash2 size={13} className="mr-1" />
                                                Remove Photo
                                            </button>
                                        </div>
                                    </div>
                                ) : (
                                    <label htmlFor="receipt-file-input-page" className="receipt-upload-dropzone">
                                        <Upload size={22} className="text-amber-500 mb-1.5" />
                                        <span className="text-sm font-semibold">Upload Receipt / Bill Photo</span>
                                        <span className="text-xs text-muted-foreground">Tap to select photo (PNG, JPG, WebP up to 8MB)</span>
                                    </label>
                                )}
                            </div>

                            {/* Notes */}
                            <div className="form-group">
                                <label className="form-label">Additional Notes (Optional)</label>
                                <textarea
                                    rows={3}
                                    placeholder="Vendor name, bill number, or any helpful context for the admin..."
                                    value={formData.notes}
                                    onChange={(e) => setFormData(prev => ({ ...prev, notes: e.target.value }))}
                                    className="form-textarea"
                                />
                            </div>

                            <div className="expense-form-page-actions">
                                <button
                                    type="button"
                                    onClick={() => setViewMode('list')}
                                    className="btn-secondary"
                                    disabled={submitting}
                                >
                                    Cancel
                                </button>
                                <button
                                    type="submit"
                                    className="btn-primary"
                                    disabled={submitting}
                                >
                                    {submitting ? (
                                        <>
                                            <RotateCw size={16} className="spinning mr-2" />
                                            Submitting Claim...
                                        </>
                                    ) : modalMode === 'create' ? (
                                        'Submit Claim'
                                    ) : (
                                        'Save Changes'
                                    )}
                                </button>
                            </div>
                        </form>
                    </div>
                </div>
            </Layout>
        );
    }

    return (
        <Layout>
            <div className="expenses-page-container">
                {/* Top Header & Action */}
                <div className="expenses-header-row">
                    <div>
                        <h1 className="expenses-main-title">Reimbursement Claims</h1>
                        <p className="expenses-subtitle">
                            Log your out-of-pocket office expenses, upload bills, and track reimbursement approval.
                        </p>
                    </div>
                    <div className="expenses-header-actions">
                        <button 
                            type="button"
                            onClick={handleOpenCreateModal}
                            className="btn-new-claim"
                        >
                            <Plus size={18} />
                            <span>New Claim</span>
                        </button>
                    </div>
                </div>

                {/* Stat Cards */}
                <div className="expense-stats-grid">
                    <div className="expense-stat-card stat-total">
                        <div className="stat-card-top">
                            <span className="stat-label">Claimed This Month</span>
                            <div className="stat-icon-wrapper amber">
                                <TrendingUp size={20} />
                            </div>
                        </div>
                        <div className="stat-value font-mono">
                            ₹{stats.totalClaimedThisMonth.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                        </div>
                        <div className="stat-meta">
                            <span>{stats.monthCount} {stats.monthCount === 1 ? 'claim' : 'claims'} logged this month</span>
                        </div>
                    </div>

                    <div className="expense-stat-card stat-pending">
                        <div className="stat-card-top">
                            <span className="stat-label">Pending Review</span>
                            <div className="stat-icon-wrapper yellow">
                                <Clock size={20} />
                            </div>
                        </div>
                        <div className="stat-value font-mono text-amber-500">
                            ₹{stats.pendingTotal.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                        </div>
                        <div className="stat-meta">
                            <span>{stats.pendingCount} {stats.pendingCount === 1 ? 'claim' : 'claims'} awaiting Admin check</span>
                        </div>
                    </div>

                    <div className="expense-stat-card stat-settled">
                        <div className="stat-card-top">
                            <span className="stat-label">Approved &amp; Reimbursed</span>
                            <div className="stat-icon-wrapper green">
                                <CheckCircle2 size={20} />
                            </div>
                        </div>
                        <div className="stat-value font-mono text-emerald-500">
                            ₹{(stats.approvedTotal + stats.settledTotal).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                        </div>
                        <div className="stat-meta">
                            <span>
                                {stats.approvedCount > 0
                                    ? `₹${stats.approvedTotal.toLocaleString('en-IN')} approved • ₹${stats.settledTotal.toLocaleString('en-IN')} paid`
                                    : `${stats.settledCount} reimbursed (${stats.totalRecords} total)`}
                            </span>
                        </div>
                    </div>

                    <div className="expense-stat-card stat-total-claims">
                        <div className="stat-card-top">
                            <span className="stat-label">All-time Claims</span>
                            <div className="stat-icon-wrapper blue">
                                <Receipt size={20} />
                            </div>
                        </div>
                        <div className="stat-value font-mono text-sky-400">
                            {stats.totalRecords}
                        </div>
                        <div className="stat-meta">
                            <span>
                                {stats.settledCount} paid • {stats.approvedCount} approved • {stats.rejectedCount} rejected
                            </span>
                        </div>
                    </div>
                </div>

                {/* Search & Filter Toolbar */}
                <div className="expense-toolbar glass-card">
                    <div className="expense-toolbar-top">
                        {/* Search */}
                        <div className="expense-search-wrapper">
                            <Search size={17} className="text-muted-foreground flex-shrink-0" />
                            <input
                                type="text"
                                placeholder="Search by title, notes, or amount..."
                                value={searchQuery}
                                onChange={(e) => setSearchQuery(e.target.value)}
                                className="expense-search-input"
                            />
                            {searchQuery && (
                                <button
                                    type="button"
                                    onClick={() => setSearchQuery('')}
                                    className="search-clear-btn"
                                    aria-label="Clear search"
                                >
                                    <X size={14} />
                                </button>
                            )}
                        </div>

                        {/* Category Filter */}
                        <div className="expense-filter-select-wrapper">
                            <select
                                value={categoryFilter}
                                onChange={(e) => setCategoryFilter(e.target.value)}
                                className="expense-category-select"
                                aria-label="Filter claims by category"
                            >
                                <option value="all">All Categories</option>
                                {EXPENSE_CATEGORIES.map(cat => (
                                    <option key={cat.id} value={cat.id}>{cat.label}</option>
                                ))}
                            </select>
                        </div>
                    </div>

                    {/* Status Tabs on dedicated full-width bottom bar */}
                    <div className="expense-status-tabs" role="tablist" aria-label="Filter claims by status">
                        {STATUS_TABS.map(tab => (
                            <button
                                key={tab.id}
                                type="button"
                                role="tab"
                                aria-selected={statusFilter === tab.id}
                                onClick={() => setStatusFilter(tab.id)}
                                className={`status-tab-btn ${statusFilter === tab.id ? 'active' : ''} tab-${tab.id}`}
                            >
                                <span>{tab.label}</span>
                                <span className="status-tab-count">{statusCounts[tab.id] || 0}</span>
                            </button>
                        ))}
                    </div>
                </div>

                {/* Claims Content: Table / Cards */}
                <div className="expenses-list-container">
                    {loading ? (
                        <div className="expenses-loading-box">
                            <RotateCw size={28} className="spinning text-amber-500 mb-3" />
                            <p className="text-sm text-muted-foreground">Loading your claims...</p>
                        </div>
                    ) : filteredExpenses.length === 0 ? (
                        <div className="expenses-empty-card glass-card">
                            <div className="empty-icon-circle">
                                <Receipt size={36} className="text-amber-500" />
                            </div>
                            <h3 className="text-lg font-bold mt-3">No Claims Found</h3>
                            <p className="text-sm text-muted-foreground max-w-md text-center mt-1">
                                {searchQuery || statusFilter !== 'all' || categoryFilter !== 'all'
                                    ? "No claims match your selected filters. Try resetting the filters."
                                    : "You haven't submitted any reimbursement claims yet. Click '+ New Claim' to log an expense."}
                            </p>
                            {(searchQuery || statusFilter !== 'all' || categoryFilter !== 'all') && (
                                <button
                                    onClick={() => {
                                        setStatusFilter('all');
                                        setCategoryFilter('all');
                                        setSearchQuery('');
                                    }}
                                    className="btn-reset-filters mt-4"
                                >
                                    Reset Filters
                                </button>
                            )}
                        </div>
                    ) : (
                        <div className="claims-table-card glass-card">
                            {/* Desktop Table View */}
                            <div className="desktop-claims-table-wrapper">
                                <table className="claims-table">
                                    <thead>
                                        <tr>
                                            <th>Category & Title</th>
                                            <th>Date</th>
                                            <th>Amount</th>
                                            <th>Payment Method</th>
                                            <th>Receipt</th>
                                            <th>Status</th>
                                            <th className="text-right">Actions</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {filteredExpenses.map(item => {
                                            const cat = getCategoryMeta(item.category);
                                            const CatIcon = cat.icon;
                                            const canModify = item.status === 'pending' || item.status === 'rejected';

                                            return (
                                                <tr key={item.id} className="claim-row">
                                                    <td>
                                                        <div className="claim-item-main">
                                                            <div 
                                                                className="category-icon-box"
                                                                style={{ backgroundColor: cat.bgLight, color: cat.color, borderColor: cat.borderColor }}
                                                            >
                                                                <CatIcon size={18} />
                                                            </div>
                                                            <div className="claim-info">
                                                                <span className="claim-title">{item.title}</span>
                                                                <span className="claim-category-tag">{cat.label}</span>
                                                                {item.notes && (
                                                                    <p className="claim-notes truncate">{item.notes}</p>
                                                                )}
                                                            </div>
                                                        </div>
                                                    </td>
                                                    <td>
                                                        <div className="claim-date-cell">
                                                            <Calendar size={13} className="text-muted-foreground mr-1.5" />
                                                            <span>{formatExpenseDate(item.expense_date)}</span>
                                                        </div>
                                                    </td>
                                                    <td>
                                                        <span className="claim-amount-badge font-mono">
                                                            ₹{parseFloat(item.amount).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                                                        </span>
                                                    </td>
                                                    <td>
                                                        <span className="payment-pill capitalize">
                                                            <CreditCard size={12} className="mr-1 inline" />
                                                            {item.payment_method?.replace('_', ' ')}
                                                        </span>
                                                    </td>
                                                    <td>
                                                        {item.receipt_url ? (
                                                            <button
                                                                type="button"
                                                                onClick={() => setLightboxExpense({
                                                                    ...item,
                                                                    employeeName: user?.name || user?.employee_id || 'Employee'
                                                                })}
                                                                className="btn-receipt-thumb"
                                                                title="Click to view bill"
                                                             >
                                                                <img 
                                                                    src={item.receipt_url} 
                                                                    alt="receipt" 
                                                                    className="receipt-tiny-thumb" 
                                                                />
                                                                <Eye size={12} className="thumb-eye-icon" />
                                                            </button>
                                                        ) : (
                                                            <span className="no-receipt-text">No bill</span>
                                                        )}
                                                    </td>
                                                    <td>
                                                        <span 
                                                            className={`claim-status-badge status-${item.status} ${item.status === 'rejected' ? 'cursor-pointer' : ''}`}
                                                            onClick={() => {
                                                                if (item.status === 'rejected') {
                                                                    setRejectionModalInfo(item);
                                                                }
                                                            }}
                                                            title={item.status === 'rejected' ? 'Click to view rejection reason' : ''}
                                                        >
                                                            {item.status === 'pending' && <Clock size={12} />}
                                                            {item.status === 'approved' && <CheckCircle2 size={12} />}
                                                            {item.status === 'settled' && <CheckCircle2 size={12} />}
                                                            {item.status === 'rejected' && <AlertCircle size={12} />}
                                                            <span>{getStatusLabel(item.status)}</span>
                                                        </span>
                                                        {item.status === 'approved' && (
                                                            <span className="claim-status-subnote">Awaiting payout</span>
                                                        )}
                                                        {item.status === 'settled' && item.settled_at && (
                                                            <span className="claim-status-subnote">
                                                                Paid {new Date(item.settled_at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}
                                                            </span>
                                                        )}
                                                    </td>
                                                    <td className="text-right">
                                                        <div className="claim-actions-cell">
                                                            {canModify ? (
                                                                <>
                                                                    <button
                                                                        type="button"
                                                                        onClick={() => handleOpenEditModal(item)}
                                                                        className="claim-action-btn edit"
                                                                        title={item.status === 'rejected' ? 'Edit & Resubmit' : 'Edit Claim'}
                                                                    >
                                                                        <Edit3 size={15} />
                                                                    </button>
                                                                    <button
                                                                        type="button"
                                                                        onClick={() => {
                                                                            setDeleteTargetExpense(item);
                                                                            setShowDeleteConfirm(true);
                                                                        }}
                                                                        className="claim-action-btn delete"
                                                                        title="Delete Claim"
                                                                    >
                                                                        <Trash2 size={15} />
                                                                    </button>
                                                                </>
                                                            ) : (
                                                                <span className="locked-text" title="Locked once reviewed and approved by Admin">Locked</span>
                                                            )}
                                                        </div>
                                                    </td>
                                                </tr>
                                            );
                                        })}
                                    </tbody>
                                </table>
                            </div>

                            {/* Mobile Card List View */}
                            <div className="mobile-claims-list">
                                {filteredExpenses.map(item => {
                                    const cat = getCategoryMeta(item.category);
                                    const CatIcon = cat.icon;
                                    const canModify = item.status === 'pending' || item.status === 'rejected';

                                    return (
                                        <div key={item.id} className="mobile-claim-card">
                                            <div className="mobile-claim-top">
                                                <div className="mobile-claim-main">
                                                    <div 
                                                        className="category-icon-box"
                                                        style={{ backgroundColor: cat.bgLight, color: cat.color, borderColor: cat.borderColor }}
                                                    >
                                                        <CatIcon size={18} />
                                                    </div>
                                                    <div className="mobile-claim-text">
                                                        <h4 className="mobile-claim-title">{item.title}</h4>
                                                        <span className="mobile-claim-category">{cat.label}</span>
                                                    </div>
                                                </div>
                                                <span className="mobile-claim-amount font-mono">
                                                    ₹{parseFloat(item.amount).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                                </span>
                                            </div>

                                            {item.notes && (
                                                <p className="mobile-claim-notes">{item.notes}</p>
                                            )}

                                            {item.status === 'rejected' && item.rejection_reason && (
                                                <div
                                                    className="mobile-claim-rejection-banner"
                                                    onClick={() => setRejectionModalInfo(item)}
                                                >
                                                    <AlertCircle size={14} className="flex-shrink-0" />
                                                    <span><strong>Rejected:</strong> {item.rejection_reason}</span>
                                                </div>
                                            )}

                                            <div className="mobile-claim-meta-row">
                                                <div className="mobile-claim-date">
                                                    <Calendar size={12} />
                                                    <span>{formatExpenseDate(item.expense_date)}</span>
                                                </div>
                                                <span className="payment-pill-sm capitalize">
                                                    {item.payment_method?.replace('_', ' ')}
                                                </span>
                                                {item.receipt_url && (
                                                    <button
                                                        type="button"
                                                        onClick={() => setLightboxExpense({ ...item, employeeName: user?.name || user?.employee_id || 'Employee' })}
                                                        className="btn-view-bill-sm"
                                                    >
                                                        <Eye size={12} />
                                                        <span>View Bill</span>
                                                    </button>
                                                )}
                                            </div>

                                            <div className="mobile-claim-footer">
                                                <div className="mobile-claim-status-wrap">
                                                    <span 
                                                        className={`claim-status-badge status-${item.status} ${item.status === 'rejected' ? 'cursor-pointer' : ''}`}
                                                        onClick={() => {
                                                            if (item.status === 'rejected') setRejectionModalInfo(item);
                                                        }}
                                                    >
                                                        {item.status === 'pending' && <Clock size={12} />}
                                                        {item.status === 'approved' && <CheckCircle2 size={12} />}
                                                        {item.status === 'settled' && <CheckCircle2 size={12} />}
                                                        {item.status === 'rejected' && <AlertCircle size={12} />}
                                                        <span>{getStatusLabel(item.status)}</span>
                                                    </span>
                                                    {item.status === 'approved' && (
                                                        <span className="claim-status-subnote">Awaiting Finance payout</span>
                                                    )}
                                                    {item.status === 'settled' && item.settled_at && (
                                                        <span className="claim-status-subnote">
                                                            Paid on {new Date(item.settled_at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}
                                                        </span>
                                                    )}
                                                </div>

                                                {canModify && (
                                                    <div className="mobile-claim-actions">
                                                        <button
                                                            type="button"
                                                            onClick={() => handleOpenEditModal(item)}
                                                            className="mobile-action-btn edit"
                                                        >
                                                            <Edit3 size={14} />
                                                            <span>{item.status === 'rejected' ? 'Fix & Resubmit' : 'Edit'}</span>
                                                        </button>
                                                        <button
                                                            type="button"
                                                            onClick={() => {
                                                                setDeleteTargetExpense(item);
                                                                setShowDeleteConfirm(true);
                                                            }}
                                                            className="mobile-action-btn delete"
                                                        >
                                                            <Trash2 size={14} />
                                                            <span>Delete</span>
                                                        </button>
                                                    </div>
                                                )}
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>
                        </div>
                    )}
                </div>

                {/* Rejection Reason Modal */}
                {rejectionModalInfo && typeof document !== 'undefined' && createPortal(
                    <div className="modal-backdrop" onClick={() => setRejectionModalInfo(null)}>
                        <div className="rejection-reason-dialog" onClick={e => e.stopPropagation()}>
                            <div className="dialog-header-danger">
                                <div className="flex items-center gap-2">
                                    <ShieldAlert size={20} className="text-rose-500" />
                                    <h3 className="font-bold text-rose-500">Claim Rejected</h3>
                                </div>
                                <button 
                                    type="button"
                                    onClick={() => setRejectionModalInfo(null)} 
                                    className="modal-close-btn"
                                    aria-label="Close rejection details"
                                >
                                    <X size={18} />
                                </button>
                            </div>
                            <div className="dialog-body p-4">
                                <p className="text-xs text-muted-foreground mb-2">
                                    Reason provided by Finance / Admin for rejecting <strong>"{rejectionModalInfo.title}"</strong>:
                                </p>
                                <div className="rejection-reason-quote">
                                    {rejectionModalInfo.rejection_reason || 'No specific reason was entered by the administrator.'}
                                </div>
                            </div>
                            <div className="rejection-dialog-footer">
                                <button 
                                    type="button"
                                    onClick={() => setRejectionModalInfo(null)} 
                                    className="btn-secondary"
                                >
                                    Close
                                </button>
                                <button
                                    type="button"
                                    onClick={() => {
                                        const itemToEdit = rejectionModalInfo;
                                        setRejectionModalInfo(null);
                                        handleOpenEditModal(itemToEdit);
                                    }}
                                    className="btn-primary"
                                >
                                    <Edit3 size={14} className="mr-1.5" />
                                    Edit &amp; Re-submit
                                </button>
                            </div>
                        </div>
                    </div>,
                    document.body
                )}

                {/* Delete Confirmation Modal */}
                <ConfirmModal
                    isOpen={showDeleteConfirm}
                    title="Delete Reimbursement Claim"
                    message={`Are you sure you want to delete "${deleteTargetExpense?.title}"? This cannot be undone.`}
                    confirmText="Delete Claim"
                    cancelText="Cancel"
                    variant="danger"
                    loading={deleting}
                    onConfirm={handleConfirmDelete}
                    onCancel={() => {
                        setShowDeleteConfirm(false);
                        setDeleteTargetExpense(null);
                    }}
                />

                {/* Receipt Lightbox Modal */}
                {lightboxExpense && (
                    <ReceiptModal
                        isOpen={!!lightboxExpense}
                        onClose={() => setLightboxExpense(null)}
                        receiptUrl={lightboxExpense.receipt_url}
                        title={lightboxExpense.title}
                        amount={lightboxExpense.amount}
                        category={lightboxExpense.category}
                        date={lightboxExpense.expense_date}
                        employeeName={lightboxExpense.employeeName || user?.name || user?.employee_id || 'Employee'}
                        paymentMethod={lightboxExpense.payment_method}
                        status={lightboxExpense.status}
                    />
                )}
            </div>
        </Layout>
    );
}
