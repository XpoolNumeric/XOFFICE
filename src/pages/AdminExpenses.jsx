import { useState, useEffect, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import Layout from '../components/Layout';
import { supabase } from '../lib/supabase';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import ConfirmModal from '../components/ConfirmModal';
import ReceiptModal from '../components/ReceiptModal';
import { isNetworkError, isNetworkPaused, logUnexpectedError, onNetworkRecovered } from '../utils/networkGuard';
import { createNotification, createMultipleNotifications, NOTIFICATION_TYPES } from '../services/notificationService';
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
    Clock, 
    CheckCircle2, 
    AlertCircle, 
    Trash2, 
    Check, 
    X, 
    TrendingUp, 
    Building2, 
    Users, 
    ShieldCheck,
    DollarSign, 
    Download, 
    FileSpreadsheet, 
    FileText, 
    Eye, 
    RotateCw, 
    Upload, 
    PieChart as PieChartIcon, 
    BarChart3,
    CheckCheck,
    ArrowLeft
} from 'lucide-react';
import { 
    BarChart, 
    Bar, 
    PieChart, 
    Pie, 
    Cell, 
    XAxis, 
    YAxis, 
    Tooltip, 
    Legend, 
    ResponsiveContainer 
} from 'recharts';
import './AdminExpenses.css';

const renderAutoTable = (targetDoc, options, autoTableFn) => {
    if (typeof autoTableFn === 'function') {
        return autoTableFn(targetDoc, options);
    }
    if (autoTableFn && typeof autoTableFn.default === 'function') {
        return autoTableFn.default(targetDoc, options);
    }
    if (typeof targetDoc.autoTable === 'function') {
        return targetDoc.autoTable(options);
    }
    throw new Error('autoTable library function is not loaded');
};

const CHART_COLORS = ['#f59e0b', '#3b82f6', '#8b5cf6', '#eab308', '#f97316', '#06b6d4', '#10b981', '#64748b'];

const ADMIN_STATUS_TABS = [
    { id: 'all', label: 'All' },
    { id: 'pending', label: 'Pending' },
    { id: 'approved', label: 'Approved' },
    { id: 'settled', label: 'Reimbursed' },
    { id: 'rejected', label: 'Rejected' }
];

const getLocalDateString = (d = new Date()) => {
    const year = d.getFullYear();
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
};

const parseLocalDate = (dateStr) => {
    if (!dateStr) return null;
    const parts = dateStr.split('-');
    if (parts.length === 3) {
        const [y, m, d] = parts.map(Number);
        return new Date(y, m - 1, d);
    }
    const parsed = new Date(dateStr);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
};

const formatLocalExpenseDate = (dateStr, includeYear = false) => {
    const parsed = parseLocalDate(dateStr);
    if (!parsed) return 'N/A';
    return parsed.toLocaleDateString('en-IN', includeYear
        ? { day: 'numeric', month: 'short', year: 'numeric' }
        : { day: 'numeric', month: 'short' }
    );
};

const getClaimStatusLabel = (status) => {
    if (status === 'settled') return 'Reimbursed';
    if (status === 'approved') return 'Approved';
    if (status === 'rejected') return 'Rejected';
    return 'Pending';
};

const isAdminClaimRecord = (item) => (item?.employees?.role || '').toLowerCase() === 'admin';

const buildStatusCounts = (items) => {
    const counts = { all: items.length, pending: 0, approved: 0, settled: 0, rejected: 0 };
    items.forEach(item => {
        if (counts[item.status] !== undefined) counts[item.status]++;
    });
    return counts;
};

const filterClaimsList = (items, statusFilter, categoryFilter, searchQuery) => {
    return items.filter(item => {
        if (statusFilter !== 'all' && item.status !== statusFilter) {
            return false;
        }
        if (categoryFilter !== 'all' && item.category !== categoryFilter) {
            return false;
        }
        if (searchQuery.trim()) {
            const q = searchQuery.toLowerCase();
            const matchEmpName = item.employees?.name?.toLowerCase().includes(q);
            const matchEmpId = item.employees?.employee_id?.toLowerCase().includes(q);
            const matchTitle = item.title?.toLowerCase().includes(q);
            const matchNotes = item.notes?.toLowerCase().includes(q);
            const matchAmount = item.amount?.toString().includes(q);
            return matchEmpName || matchEmpId || matchTitle || matchNotes || matchAmount;
        }
        return true;
    });
};

export default function AdminExpenses() {
    const { user } = useAuth();
    const { success, error, info, warning } = useToast();

    // Active Navigation Tab: 'approvals' | 'adminClaims' | 'office' | 'analytics' | 'export'
    const [activeTab, setActiveTab] = useState('approvals');

    // View mode: 'list' (main admin expenses) | 'office-form' (dedicated full-page form)
    const [viewMode, setViewMode] = useState('list');

    // Data State
    const [expenses, setExpenses] = useState([]);
    const [employees, setEmployees] = useState([]);
    const [loading, setLoading] = useState(true);
    const [actionLoadingId, setActionLoadingId] = useState(null);

    // Tab 1: Staff Claims Approvals Filters
    const [approvalStatusFilter, setApprovalStatusFilter] = useState('all');
    const [approvalCategoryFilter, setApprovalCategoryFilter] = useState('all');
    const [approvalSearchQuery, setApprovalSearchQuery] = useState('');

    // Tab 2: Admin Claims Approvals Filters
    const [adminClaimStatusFilter, setAdminClaimStatusFilter] = useState('all');
    const [adminClaimCategoryFilter, setAdminClaimCategoryFilter] = useState('all');
    const [adminClaimSearchQuery, setAdminClaimSearchQuery] = useState('');
    // Tab 2: Direct Office Expenses Filters
    const [officeSearchQuery, setOfficeSearchQuery] = useState('');
    const [officeCategoryFilter, setOfficeCategoryFilter] = useState('all');
    const [officeFormSubmitting, setOfficeFormSubmitting] = useState(false);
    const [officeFormData, setOfficeFormData] = useState({
        expense_type: 'office',
        title: '',
        amount: '',
        category: 'utilities',
        expense_date: getLocalDateString(),
        payment_method: 'upi',
        notes: '',
        receipt_url: ''
    });
    const [officeReceiptFile, setOfficeReceiptFile] = useState(null);
    const [officeReceiptPreview, setOfficeReceiptPreview] = useState(null);
    const officeFileInputRef = useRef(null);

    // Settlement Modal State
    const [settleTargetExpense, setSettleTargetExpense] = useState(null);
    const [payoutRefInput, setPayoutRefInput] = useState('');
    const [settleSubmitting, setSettleSubmitting] = useState(false);

    // Rejection Modal State
    const [rejectionTargetExpense, setRejectionTargetExpense] = useState(null);
    const [rejectionReasonInput, setRejectionReasonInput] = useState('');
    const [rejectionSubmitting, setRejectionSubmitting] = useState(false);

    // Lightbox Modal State
    const [lightboxExpense, setLightboxExpense] = useState(null);

    // Delete Modal State
    const [deleteTargetExpense, setDeleteTargetExpense] = useState(null);
    const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);

    // Tab 4: Export Configuration
    const [exportRangeType, setExportRangeType] = useState('thisMonth'); // 'thisMonth' | 'lastMonth' | 'custom'
    const [customStartDate, setCustomStartDate] = useState(() => {
        const d = new Date();
        d.setDate(1);
        return getLocalDateString(d);
    });
    const [customEndDate, setCustomEndDate] = useState(() => getLocalDateString());
    const [exportCategoryFilter, setExportCategoryFilter] = useState('all');
    const [exportEmployeeFilter, setExportEmployeeFilter] = useState('all');
    const [exportTypeFilter, setExportTypeFilter] = useState('all'); // 'all' | 'claim' | 'office'
    const [exportLoading, setExportLoading] = useState(false);

    useEffect(() => {
        if (user?.id) {
            fetchAllData(true);

            const channel = supabase
                .channel('admin_expenses_live')
                .on(
                    'postgres_changes',
                    {
                        event: '*',
                        schema: 'public',
                        table: 'expenses'
                    },
                    () => {
                        fetchAllData(false);
                    }
                )
                .subscribe();

            const unsubRecover = onNetworkRecovered(() => {
                fetchAllData(false);
            });

            return () => {
                supabase.removeChannel(channel);
                unsubRecover();
            };
        }
    }, [user?.id]);

    const fetchAllData = async (isInitial = false) => {
        if (isNetworkPaused()) {
            setLoading(false);
            return;
        }
        try {
            if (isInitial || expenses.length === 0) {
                setLoading(true);
            }
            let [expensesRes, employeesRes] = await Promise.all([
                supabase
                    .from('expenses')
                    .select(`
                        *,
                        employees!employee_id ( id, name, employee_id, job_role, role, avatar_url )
                    `)
                    .order('expense_date', { ascending: false })
                    .order('created_at', { ascending: false }),
                supabase
                    .from('employees')
                    .select('id, name, employee_id, job_role, role, avatar_url')
                    .order('name', { ascending: true })
            ]);

            if (expensesRes.error) {
                if (isNetworkError(expensesRes.error) || isNetworkPaused()) {
                    throw expensesRes.error;
                }
                console.warn('Expenses join query warning, falling back to flat select:', expensesRes.error);
                expensesRes = await supabase
                    .from('expenses')
                    .select('*')
                    .order('expense_date', { ascending: false })
                    .order('created_at', { ascending: false });
            }

            const empList = employeesRes.data || [];
            const empMap = {};
            empList.forEach(e => { empMap[e.id] = e; });

            const formattedExpenses = (expensesRes.data || []).map(exp => ({
                ...exp,
                employees: exp.employees || empMap[exp.employee_id] || null
            }));

            setExpenses(formattedExpenses);
            setEmployees(empList);
        } catch (err) {
            logUnexpectedError('Failed to load expenses data:', err);
            if (!isNetworkPaused()) {
                error('Failed to load expense records: ' + err.message);
            }
        } finally {
            setLoading(false);
        }
    };

    // Calculate Master Header Metrics safely using local dates + open liabilities across all months
    const masterMetrics = useMemo(() => {
        const now = new Date();
        const curMonth = now.getMonth();
        const curYear = now.getFullYear();

        let monthTotalSpend = 0;
        let pendingClaimsTotal = 0;
        let pendingClaimsCount = 0;
        let approvedUnpaidTotal = 0;
        let approvedUnpaidCount = 0;
        let directOfficeTotal = 0;
        let settledClaimsTotal = 0;

        expenses.forEach(item => {
            const d = parseLocalDate(item.expense_date);
            const isThisMonth = d ? (d.getMonth() === curMonth && d.getFullYear() === curYear) : false;
            const amt = parseFloat(item.amount) || 0;

            if (item.expense_type === 'office' && isThisMonth) {
                directOfficeTotal += amt;
                monthTotalSpend += amt;
            } else if (item.expense_type === 'claim') {
                if (item.status === 'pending') {
                    pendingClaimsTotal += amt;
                    pendingClaimsCount++;
                } else if (item.status === 'approved') {
                    approvedUnpaidTotal += amt;
                    approvedUnpaidCount++;
                } else if (item.status === 'settled' && isThisMonth) {
                    settledClaimsTotal += amt;
                    monthTotalSpend += amt;
                }
            }
        });

        return {
            monthTotalSpend,
            pendingClaimsTotal,
            pendingClaimsCount,
            approvedUnpaidTotal,
            approvedUnpaidCount,
            directOfficeTotal,
            settledClaimsTotal
        };
    }, [expenses]);

    // ==========================================
    // TAB 1 & TAB 2: STAFF & ADMIN CLAIMS QUEUES
    // ==========================================
    const staffClaims = useMemo(() => {
        return expenses.filter(item => item.expense_type === 'claim' && !isAdminClaimRecord(item));
    }, [expenses]);

    const adminClaims = useMemo(() => {
        return expenses.filter(item => item.expense_type === 'claim' && isAdminClaimRecord(item));
    }, [expenses]);

    const claimStatusCounts = useMemo(() => buildStatusCounts(staffClaims), [staffClaims]);
    const adminClaimStatusCounts = useMemo(() => buildStatusCounts(adminClaims), [adminClaims]);

    const filteredClaims = useMemo(
        () => filterClaimsList(staffClaims, approvalStatusFilter, approvalCategoryFilter, approvalSearchQuery),
        [staffClaims, approvalStatusFilter, approvalCategoryFilter, approvalSearchQuery]
    );

    const filteredAdminClaims = useMemo(
        () => filterClaimsList(adminClaims, adminClaimStatusFilter, adminClaimCategoryFilter, adminClaimSearchQuery),
        [adminClaims, adminClaimStatusFilter, adminClaimCategoryFilter, adminClaimSearchQuery]
    );

    // Action: Approve Claim
    const handleApproveClaim = async (claim) => {
        if (!claim?.id || actionLoadingId === claim.id) return;
        setActionLoadingId(claim.id);
        try {
            const { error: updateError } = await supabase
                .from('expenses')
                .update({ 
                    status: 'approved',
                    rejection_reason: null
                })
                .eq('id', claim.id);

            if (updateError) throw updateError;

            setExpenses(prev => prev.map(item => 
                item.id === claim.id ? { ...item, status: 'approved', rejection_reason: null } : item
            ));
            success(`Claim for ₹${parseFloat(claim.amount).toLocaleString('en-IN')} approved!`, 'Claim Approved');

            // Dispatch notification to employee
            if (claim.employee_id) {
                createNotification({
                    recipientUserId: claim.employee_id,
                    type: NOTIFICATION_TYPES.EXPENSE,
                    title: 'Expense Claim Approved ✅',
                    message: `Your reimbursement claim for ₹${claim.amount} (${claim.title || 'Expense'}) has been approved and queued for payout.`,
                    data: { screen: '/expenses', expense_id: claim.id, amount: claim.amount, status: 'approved' }
                }).catch(e => console.warn('Expense approval notif warning:', e));
            }
        } catch (err) {
            console.error('Approval error:', err);
            error('Failed to approve claim: ' + err.message);
        } finally {
            setActionLoadingId(null);
        }
    };

    // Action: Open Settle / Payout Confirmation Modal
    const handleOpenSettleModal = (claim) => {
        setSettleTargetExpense(claim);
        setPayoutRefInput('');
    };

    // Action: Confirm Mark as Reimbursed / Settled
    const handleConfirmSettleClaim = async (e) => {
        e.preventDefault();
        if (!settleTargetExpense?.id || settleSubmitting) return;
        setSettleSubmitting(true);
        const settledAtIso = new Date().toISOString();
        const trimmedRef = payoutRefInput.trim();
        const updatedNotes = trimmedRef
            ? (settleTargetExpense.notes ? `${settleTargetExpense.notes} | Payout Ref: ${trimmedRef}` : `Payout Ref: ${trimmedRef}`)
            : settleTargetExpense.notes;

        try {
            const updatePayload = {
                status: 'settled',
                settled_at: settledAtIso,
                settled_by: user.id
            };
            if (trimmedRef) {
                updatePayload.notes = updatedNotes;
            }

            const { error: updateError } = await supabase
                .from('expenses')
                .update(updatePayload)
                .eq('id', settleTargetExpense.id);

            if (updateError) throw updateError;

            setExpenses(prev => prev.map(item => 
                item.id === settleTargetExpense.id ? { 
                    ...item, 
                    status: 'settled', 
                    settled_at: settledAtIso, 
                    settled_by: user.id,
                    ...(trimmedRef ? { notes: updatedNotes } : {})
                } : item
            ));
            success(`Reimbursement of ₹${parseFloat(settleTargetExpense.amount).toLocaleString('en-IN')} marked as Reimbursed!`, 'Payment Settled');

            // Dispatch notification to employee
            if (settleTargetExpense.employee_id) {
                createNotification({
                    recipientUserId: settleTargetExpense.employee_id,
                    type: NOTIFICATION_TYPES.EXPENSE,
                    title: 'Reimbursement Paid 💰',
                    message: `Your reimbursement of ₹${settleTargetExpense.amount} (${settleTargetExpense.title || 'Expense'}) has been reimbursed${trimmedRef ? ` (Ref: ${trimmedRef})` : ''}.`,
                    data: { screen: '/expenses', expense_id: settleTargetExpense.id, amount: settleTargetExpense.amount, status: 'settled' }
                }).catch(e => console.warn('Expense settlement notif warning:', e));
            }
            setSettleTargetExpense(null);
            setPayoutRefInput('');
        } catch (err) {
            console.error('Settle error:', err);
            error('Failed to mark claim as reimbursed: ' + err.message);
        } finally {
            setSettleSubmitting(false);
        }
    };

    // Action: Open Rejection Modal
    const handleOpenRejectModal = (claim) => {
        setRejectionTargetExpense(claim);
        setRejectionReasonInput('');
    };

    // Action: Confirm Rejection with Reason
    const handleConfirmRejection = async (e) => {
        e.preventDefault();
        if (!rejectionTargetExpense) return;
        if (!rejectionReasonInput.trim()) {
            warning('Please specify a rejection reason for the employee.');
            return;
        }

        setRejectionSubmitting(true);
        try {
            const { error: updateError } = await supabase
                .from('expenses')
                .update({
                    status: 'rejected',
                    rejection_reason: rejectionReasonInput.trim()
                })
                .eq('id', rejectionTargetExpense.id);

            if (updateError) throw updateError;

            setExpenses(prev => prev.map(item => 
                item.id === rejectionTargetExpense.id 
                    ? { ...item, status: 'rejected', rejection_reason: rejectionReasonInput.trim() } 
                    : item
            ));
            info(`Claim rejected and feedback sent to ${rejectionTargetExpense.employees?.name || 'employee'}.`, 'Claim Rejected');

            // Dispatch notification to employee
            if (rejectionTargetExpense.employee_id) {
                createNotification({
                    recipientUserId: rejectionTargetExpense.employee_id,
                    type: NOTIFICATION_TYPES.EXPENSE,
                    title: 'Expense Claim Rejected ❌',
                    message: `Your reimbursement claim for ₹${rejectionTargetExpense.amount} was rejected: "${rejectionReasonInput.trim()}".`,
                    data: { 
                        screen: '/expenses', 
                        expense_id: rejectionTargetExpense.id, 
                        amount: rejectionTargetExpense.amount, 
                        status: 'rejected', 
                        reason: rejectionReasonInput.trim() 
                    }
                }).catch(e => console.warn('Expense rejection notif warning:', e));
            }

            setRejectionTargetExpense(null);
        } catch (err) {
            console.error('Rejection error:', err);
            error('Failed to reject claim: ' + err.message);
        } finally {
            setRejectionSubmitting(false);
        }
    };

    // ==========================================
    // TAB 2: DIRECT OFFICE EXPENSES ACTIONS
    // ==========================================
    const directOfficeExpenses = useMemo(() => {
        return expenses.filter(item => item.expense_type === 'office');
    }, [expenses]);

    const filteredOfficeExpenses = useMemo(() => {
        return directOfficeExpenses.filter(item => {
            if (officeCategoryFilter !== 'all' && item.category !== officeCategoryFilter) {
                return false;
            }
            if (officeSearchQuery.trim()) {
                const q = officeSearchQuery.toLowerCase();
                const matchTitle = item.title?.toLowerCase().includes(q);
                const matchNotes = item.notes?.toLowerCase().includes(q);
                const matchAmount = item.amount?.toString().includes(q);
                return matchTitle || matchNotes || matchAmount;
            }
            return true;
        });
    }, [directOfficeExpenses, officeCategoryFilter, officeSearchQuery]);

    const handleOpenOfficeModal = (defaultType = 'office') => {
        setOfficeFormData({
            expense_type: defaultType,
            title: '',
            amount: '',
            category: defaultType === 'claim' ? 'food' : 'utilities',
            expense_date: getLocalDateString(),
            payment_method: 'upi',
            notes: '',
            receipt_url: ''
        });
        setOfficeReceiptFile(null);
        setOfficeReceiptPreview(null);
        if (officeFileInputRef.current) {
            officeFileInputRef.current.value = '';
        }
        setViewMode('office-form');
    };

    const handleOfficeFileChange = (e) => {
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

        setOfficeReceiptFile(file);
        const reader = new FileReader();
        reader.onload = () => setOfficeReceiptPreview(reader.result);
        reader.readAsDataURL(file);
    };

    const handleClearOfficeReceipt = () => {
        setOfficeReceiptFile(null);
        setOfficeReceiptPreview(null);
        setOfficeFormData(prev => ({ ...prev, receipt_url: '' }));
        if (officeFileInputRef.current) {
            officeFileInputRef.current.value = '';
        }
    };

    const handleSubmitOfficeExpense = async (e) => {
        e.preventDefault();
        if (!user?.id) {
            error('Session expired. Please log in again.');
            return;
        }
        const amt = parseFloat(officeFormData.amount);
        if (!officeFormData.title.trim()) {
            error('Please enter the expense title / vendor name');
            return;
        }
        if (isNaN(amt) || amt <= 0) {
            error('Please enter an amount greater than ₹0');
            return;
        }
        if (amt > 1000000) {
            error('Amount exceeds ₹10,00,000 single-entry limit. Please verify.');
            return;
        }
        if (!officeFormData.expense_date) {
            error('Please choose a valid payment date');
            return;
        }

        const isPersonalClaim = officeFormData.expense_type === 'claim';
        const roundedAmount = Math.round(amt * 100) / 100;

        setOfficeFormSubmitting(true);
        try {
            let uploadedUrl = null;
            if (officeReceiptFile) {
                uploadedUrl = await uploadReceipt(
                    officeReceiptFile,
                    isPersonalClaim ? (user.employee_id || user.id) : 'office_overhead'
                );
            }

            const newRecord = isPersonalClaim
                ? {
                    employee_id: user.id,
                    title: officeFormData.title.trim(),
                    amount: roundedAmount,
                    category: officeFormData.category,
                    expense_type: 'claim',
                    expense_date: officeFormData.expense_date,
                    payment_method: officeFormData.payment_method,
                    receipt_url: uploadedUrl || null,
                    status: 'pending',
                    notes: officeFormData.notes?.trim() || null
                }
                : {
                    employee_id: user.id,
                    title: officeFormData.title.trim(),
                    amount: roundedAmount,
                    category: officeFormData.category,
                    expense_type: 'office',
                    expense_date: officeFormData.expense_date,
                    payment_method: officeFormData.payment_method,
                    receipt_url: uploadedUrl || null,
                    status: 'settled',
                    settled_at: new Date().toISOString(),
                    settled_by: user.id,
                    notes: officeFormData.notes?.trim() || null
                };

            const { data, error: insertError } = await supabase
                .from('expenses')
                .insert([newRecord])
                .select(`
                    *,
                    employees!employee_id ( id, name, employee_id, job_role, role, avatar_url )
                `)
                .single();

            if (insertError) throw insertError;

            if (isPersonalClaim) {
                (async () => {
                    try {
                        const { data: admins } = await supabase
                            .from('employees')
                            .select('id')
                            .eq('role', 'admin');
                        const reviewers = (admins || []).filter(a => a.id !== user.id);
                        if (reviewers.length > 0) {
                            await createMultipleNotifications(reviewers, {
                                senderUserId: user.id,
                                type: NOTIFICATION_TYPES.EXPENSE,
                                title: 'Admin Expense Claim Submitted',
                                message: `${user.name} submitted a reimbursement claim of ₹${roundedAmount} for "${officeFormData.title.trim()}".`,
                                data: { screen: '/admin/expenses', expenseId: data?.id }
                            });
                        }
                    } catch (errNotif) {
                        console.warn('Admin claim notif warning:', errNotif);
                    }
                })();
            }

            setExpenses(prev => [data, ...prev]);
            setActiveTab(isPersonalClaim ? 'adminClaims' : 'office');
            success(
                isPersonalClaim
                    ? 'Personal reimbursement claim submitted for review!'
                    : 'Direct office expense logged successfully!',
                isPersonalClaim ? 'Claim Submitted' : 'Expense Recorded'
            );
            setViewMode('list');
        } catch (err) {
            console.error('Office expense log error:', err);
            error('Failed to record expense: ' + err.message);
        } finally {
            setOfficeFormSubmitting(false);
        }
    };

    // Delete any expense (admin authority)
    const handleConfirmDelete = async () => {
        if (!deleteTargetExpense) return;
        try {
            const { error: delError } = await supabase
                .from('expenses')
                .delete()
                .eq('id', deleteTargetExpense.id);

            if (delError) throw delError;

            setExpenses(prev => prev.filter(item => item.id !== deleteTargetExpense.id));
            success('Expense record deleted successfully', 'Record Removed');
        } catch (err) {
            console.error('Delete error:', err);
            error('Failed to delete expense: ' + err.message);
        } finally {
            setShowDeleteConfirm(false);
            setDeleteTargetExpense(null);
        }
    };

    // ==========================================
    // TAB 3: RECHARTS ANALYTICS DATA
    // ==========================================
    const analyticsData = useMemo(() => {
        // 1. Monthly Trend (last 6 months, month-only display labels on chart axis)
        const monthlyMap = {};
        const now = new Date();
        for (let i = 5; i >= 0; i--) {
            const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
            const bucketKey = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
            const monthLabel = d.toLocaleDateString('en-US', { month: 'short' });
            monthlyMap[bucketKey] = { month: monthLabel, claims: 0, office: 0, total: 0 };
        }

        // 2. Category Breakdown
        const categoryMap = {};

        expenses.forEach(item => {
            const amt = parseFloat(item.amount) || 0;
            // Only count settled or approved claims and office expenses in spend analytics
            const isSpend = item.expense_type === 'office' || item.status === 'settled' || item.status === 'approved';
            if (!isSpend) return;

            const expDate = parseLocalDate(item.expense_date);
            if (!expDate) return;
            const mKey = `${expDate.getFullYear()}-${String(expDate.getMonth() + 1).padStart(2, '0')}`;

            if (monthlyMap[mKey]) {
                if (item.expense_type === 'claim') {
                    monthlyMap[mKey].claims += amt;
                } else {
                    monthlyMap[mKey].office += amt;
                }
                monthlyMap[mKey].total += amt;
            }

            // Category breakdown
            const catMeta = getCategoryMeta(item.category);
            if (!categoryMap[item.category]) {
                categoryMap[item.category] = {
                    id: item.category,
                    name: catMeta.label,
                    value: 0,
                    color: catMeta.color
                };
            }
            categoryMap[item.category].value += amt;
        });

        const trendList = Object.values(monthlyMap);
        const categoryList = Object.values(categoryMap).sort((a, b) => b.value - a.value);
        const totalCategorized = categoryList.reduce((acc, curr) => acc + curr.value, 0);

        return {
            trendList,
            categoryList,
            totalCategorized
        };
    }, [expenses]);

    // ==========================================
    // TAB 4: EXPORT LOGIC (EXCEL & PDF)
    // ==========================================
    const getExportDateRange = () => {
        const now = new Date();
        if (exportRangeType === 'thisMonth') {
            const start = new Date(now.getFullYear(), now.getMonth(), 1);
            const end = new Date(now.getFullYear(), now.getMonth() + 1, 0);
            return {
                start: getLocalDateString(start),
                end: getLocalDateString(end),
                label: `Month_${now.toLocaleString('default', { month: 'short', year: 'numeric' })}`
            };
        } else if (exportRangeType === 'lastMonth') {
            const start = new Date(now.getFullYear(), now.getMonth() - 1, 1);
            const end = new Date(now.getFullYear(), now.getMonth(), 0);
            return {
                start: getLocalDateString(start),
                end: getLocalDateString(end),
                label: `LastMonth_${start.toLocaleString('default', { month: 'short', year: 'numeric' })}`
            };
        } else {
            return {
                start: customStartDate,
                end: customEndDate,
                label: `${customStartDate}_to_${customEndDate}`
            };
        }
    };

    const getFilteredExportRecords = () => {
        const { start, end } = getExportDateRange();
        return expenses.filter(item => {
            // Date bounds
            if (item.expense_date < start || item.expense_date > end) return false;
            // Type filter
            if (exportTypeFilter !== 'all' && item.expense_type !== exportTypeFilter) return false;
            // Category filter
            if (exportCategoryFilter !== 'all' && item.category !== exportCategoryFilter) return false;
            // Employee filter
            if (exportEmployeeFilter !== 'all' && item.employee_id !== exportEmployeeFilter) return false;

            return true;
        });
    };

    const handleExportExcel = async () => {
        setExportLoading(true);
        try {
            const records = getFilteredExportRecords();
            if (records.length === 0) {
                warning('No expense records found for the selected export filters.');
                return;
            }

            const { label } = getExportDateRange();
            const formatted = records.map(r => ({
                'Date': r.expense_date,
                'Type': r.expense_type === 'office' ? 'Direct Office Overhead' : 'Staff Reimbursement Claim',
                'Title / Purpose': r.title,
                'Category': getCategoryMeta(r.category).label,
                'Amount (INR)': parseFloat(r.amount),
                'Payment Method': r.payment_method?.toUpperCase(),
                'Logged By': r.employees?.name || 'Admin',
                'Employee ID': r.employees?.employee_id || '-',
                'Status': r.status?.toUpperCase(),
                'Notes': r.notes || '-'
            }));

            const XLSX = await import('xlsx');
            const ws = XLSX.utils.json_to_sheet(formatted);
            ws['!cols'] = [
                { wch: 12 }, // Date
                { wch: 24 }, // Type
                { wch: 28 }, // Title
                { wch: 20 }, // Category
                { wch: 14 }, // Amount
                { wch: 16 }, // Payment Method
                { wch: 20 }, // Logged By
                { wch: 14 }, // Employee ID
                { wch: 14 }, // Status
                { wch: 25 }  // Notes
            ];

            const wb = XLSX.utils.book_new();
            XLSX.utils.book_append_sheet(wb, ws, 'Expense Records');

            const filename = `xoffice_expenses_${label}`;

            if (window.Capacitor?.isNativePlatform()) {
                const { Filesystem, Directory } = await import('@capacitor/filesystem');
                const { Share } = await import('@capacitor/share');
                const base64Data = XLSX.write(wb, { bookType: 'xlsx', type: 'base64' });

                await Filesystem.mkdir({ path: 'Xoffice Documents', directory: Directory.Documents, recursive: true }).catch(() => {});
                const writeResult = await Filesystem.writeFile({
                    path: `Xoffice Documents/${filename}.xlsx`,
                    data: base64Data,
                    directory: Directory.Documents
                });

                await Share.share({
                    title: filename,
                    text: 'Xoffice Expense Statement',
                    url: writeResult.uri,
                    dialogTitle: 'Share Expense Sheet'
                });
            } else {
                XLSX.writeFile(wb, `${filename}.xlsx`);
            }

            success('Excel file exported successfully!', 'Export Completed');
        } catch (err) {
            console.error('Excel export error:', err);
            error('Failed to export Excel: ' + err.message);
        } finally {
            setExportLoading(false);
        }
    };

    const handleExportPDF = async () => {
        setExportLoading(true);
        try {
            const records = getFilteredExportRecords();
            if (records.length === 0) {
                warning('No expense records found for the selected export filters.');
                return;
            }

            const { start, end, label } = getExportDateRange();
            const [{ jsPDF }, autoTableMod] = await Promise.all([
                import('jspdf'),
                import('jspdf-autotable'),
            ]);
            const autoTableFn = autoTableMod?.default || autoTableMod?.autoTable || autoTableMod;
            const doc = new jsPDF();

            // Header Banner
            doc.setFillColor(245, 158, 11); // Amber
            doc.rect(0, 0, 210, 24, 'F');
            doc.setTextColor(0, 0, 0);
            doc.setFontSize(16);
            doc.setFont('helvetica', 'bold');
            doc.text('XPOOL OFFICE - EXPENSE & REIMBURSEMENT STATEMENT', 14, 15);

            doc.setFontSize(9);
            doc.setFont('helvetica', 'normal');
            doc.setTextColor(70, 70, 70);
            doc.text(`Period: ${start} to ${end} | Generated on: ${new Date().toLocaleString()}`, 14, 32);

            // Calculate total in export
            const totalAmount = records.reduce((acc, curr) => acc + (parseFloat(curr.amount) || 0), 0);
            doc.setFontSize(10);
            doc.setFont('helvetica', 'bold');
            doc.setTextColor(0, 0, 0);
            doc.text(`Total Records: ${records.length} | Grand Total: Rs. ${totalAmount.toLocaleString('en-IN', { minimumFractionDigits: 2 })}`, 14, 39);

            const tableHeaders = [['Date', 'Type', 'Title / Vendor', 'Category', 'Amount (Rs.)', 'Employee', 'Status']];
            const tableRows = records.map(r => [
                r.expense_date,
                r.expense_type === 'office' ? 'Office Overhead' : 'Staff Claim',
                r.title,
                getCategoryMeta(r.category).label,
                parseFloat(r.amount).toLocaleString('en-IN', { minimumFractionDigits: 2 }),
                r.employees?.name || 'Company Direct',
                r.status?.toUpperCase()
            ]);

            renderAutoTable(doc, {
                head: tableHeaders,
                body: tableRows,
                startY: 44,
                theme: 'striped',
                headStyles: { fillColor: [245, 158, 11], textColor: [0, 0, 0], fontStyle: 'bold' },
                styles: { fontSize: 8 },
                columnStyles: {
                    0: { cellWidth: 22 },
                    1: { cellWidth: 26 },
                    2: { cellWidth: 42 },
                    3: { cellWidth: 30 },
                    4: { cellWidth: 26, halign: 'right' },
                    5: { cellWidth: 32 },
                    6: { cellWidth: 20 }
                }
            }, autoTableFn);

            const filename = `xoffice_expenses_${label}`;

            if (window.Capacitor?.isNativePlatform()) {
                const { Filesystem, Directory } = await import('@capacitor/filesystem');
                const { Share } = await import('@capacitor/share');
                const pdfBase64 = doc.output('datauristring').split(',')[1];

                await Filesystem.mkdir({ path: 'Xoffice Documents', directory: Directory.Documents, recursive: true }).catch(() => {});
                const writeResult = await Filesystem.writeFile({
                    path: `Xoffice Documents/${filename}.pdf`,
                    data: pdfBase64,
                    directory: Directory.Documents
                });

                await Share.share({
                    title: filename,
                    text: 'Xoffice Expense PDF Statement',
                    url: writeResult.uri,
                    dialogTitle: 'Share PDF Statement'
                });
            } else {
                doc.save(`${filename}.pdf`);
            }

            success('PDF Statement exported successfully!', 'PDF Exported');
        } catch (err) {
            console.error('PDF export error:', err);
            error('Failed to export PDF: ' + err.message);
        } finally {
            setExportLoading(false);
        }
    };

    // ============================================================
    // DEDICATED FULL-PAGE VIEW: LOG DIRECT OFFICE EXPENSE
    // ============================================================
    if (viewMode === 'office-form') {
        return (
            <Layout>
                <div className="admin-expenses-container">
                    {/* Top Header with Back to Expenses Button */}
                    <div className="expenses-form-page-header mb-6">
                        <button
                            type="button"
                            onClick={() => setViewMode('list')}
                            className="btn-back-to-claims"
                        >
                            <ArrowLeft size={16} />
                            <span>Back to Expenses</span>
                        </button>
                        <div className="expenses-form-page-title-box mt-3">
                            <div className="flex items-center gap-2 mb-1">
                                <div className="p-2 rounded-lg bg-cyan-500/10 text-cyan-500 border border-cyan-500/20">
                                    <Building2 size={20} />
                                </div>
                                <h1 className="admin-expenses-title">
                                    {officeFormData.expense_type === 'claim' ? 'Submit Reimbursement Claim' : 'Log Direct Office Expense'}
                                </h1>
                            </div>
                            <p className="admin-expenses-subtitle">
                                {officeFormData.expense_type === 'claim'
                                    ? 'Log an out-of-pocket spend you paid personally so it routes through approval & reimbursement.'
                                    : 'Record company operational overheads, utilities, vendor bills, and supplies on this dedicated page.'}
                            </p>
                        </div>
                    </div>

                    {/* Dedicated Full Page Form Card */}
                    <div className="expense-form-page-card">
                        <form onSubmit={handleSubmitOfficeExpense} className="expense-modal-body">
                            <div className="form-group">
                                <label className="form-label">Expense Entry Type <span className="text-rose-500">*</span></label>
                                <div className="admin-entry-mode-tabs">
                                    <button
                                        type="button"
                                        onClick={() => setOfficeFormData(prev => ({ ...prev, expense_type: 'office', category: 'utilities' }))}
                                        className={`admin-entry-mode-btn office-mode ${officeFormData.expense_type === 'office' ? 'active' : ''}`}
                                    >
                                        <span className="admin-entry-mode-title">
                                            <Building2 size={15} />
                                            Company Direct Overhead
                                        </span>
                                        <span className="admin-entry-mode-sub">Paid directly by company account / cash</span>
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => setOfficeFormData(prev => ({ ...prev, expense_type: 'claim', category: 'food' }))}
                                        className={`admin-entry-mode-btn ${officeFormData.expense_type === 'claim' ? 'active' : ''}`}
                                    >
                                        <span className="admin-entry-mode-title">
                                            <Receipt size={15} />
                                            My Reimbursement Claim
                                        </span>
                                        <span className="admin-entry-mode-sub">Paid out-of-pocket, claim back later</span>
                                    </button>
                                </div>
                            </div>

                            <div className="form-group">
                                <label className="form-label">
                                    {officeFormData.expense_type === 'claim' ? 'Claim Title / Purpose' : 'Overhead Purpose / Vendor'} <span className="text-rose-500">*</span>
                                </label>
                                <input
                                    type="text"
                                    placeholder={officeFormData.expense_type === 'claim'
                                        ? 'e.g., Client visit fuel, Office stationery bought urgently'
                                        : 'e.g., Office Wi-Fi Bill, Tea/Coffee Vendor, A4 Paper Boxes'}
                                    value={officeFormData.title}
                                    onChange={(e) => setOfficeFormData(prev => ({ ...prev, title: e.target.value }))}
                                    className="form-input"
                                    required
                                />
                            </div>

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
                                            value={officeFormData.amount}
                                            onChange={(e) => setOfficeFormData(prev => ({ ...prev, amount: e.target.value }))}
                                            className="form-input font-mono font-semibold"
                                            style={{ paddingLeft: '2.25rem' }}
                                            required
                                        />
                                    </div>
                                </div>

                                <div className="form-group">
                                    <label className="form-label">
                                        Payment Date <span className="text-rose-500">*</span>
                                    </label>
                                    <input
                                        type="date"
                                        value={officeFormData.expense_date}
                                        onChange={(e) => setOfficeFormData(prev => ({ ...prev, expense_date: e.target.value }))}
                                        className="form-input"
                                        max={getLocalDateString()}
                                        required
                                    />
                                </div>
                            </div>

                            <div className="form-group">
                                <label className="form-label">Category <span className="text-rose-500">*</span></label>
                                <div className="category-chips-grid">
                                    {EXPENSE_CATEGORIES.map(cat => {
                                        const Icon = cat.icon;
                                        const isSelected = officeFormData.category === cat.id;

                                        return (
                                            <button
                                                key={cat.id}
                                                type="button"
                                                onClick={() => setOfficeFormData(prev => ({ ...prev, category: cat.id }))}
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

                            <div className="form-group">
                                <label className="form-label">Payment Mode</label>
                                <div className="payment-method-selector">
                                    {PAYMENT_METHODS.map(method => {
                                        const Icon = method.icon;
                                        const isSelected = officeFormData.payment_method === method.id;

                                        return (
                                            <button
                                                key={method.id}
                                                type="button"
                                                onClick={() => setOfficeFormData(prev => ({ ...prev, payment_method: method.id }))}
                                                className={`payment-select-btn ${isSelected ? 'selected' : ''}`}
                                            >
                                                <Icon size={15} />
                                                <span>{method.label}</span>
                                            </button>
                                        );
                                    })}
                                </div>
                            </div>

                            <div className="form-group">
                                <label className="form-label">Bill / Invoice Attachment</label>
                                <input
                                    type="file"
                                    ref={officeFileInputRef}
                                    accept="image/*"
                                    onChange={handleOfficeFileChange}
                                    className="hidden"
                                    id="office-receipt-file-input-page"
                                />

                                {officeReceiptPreview ? (
                                    <div className="receipt-preview-box">
                                        <img src={officeReceiptPreview} alt="Receipt Preview" className="preview-img" />
                                        <div className="preview-details">
                                            <span className="text-sm font-semibold truncate">Bill Photo Attached</span>
                                            <button
                                                type="button"
                                                onClick={handleClearOfficeReceipt}
                                                className="btn-clear-receipt"
                                            >
                                                <Trash2 size={13} className="mr-1" />
                                                Remove Photo
                                            </button>
                                        </div>
                                    </div>
                                ) : (
                                    <label htmlFor="office-receipt-file-input-page" className="receipt-upload-dropzone">
                                        <Upload size={22} className="text-amber-500 mb-1.5" />
                                        <span className="text-sm font-semibold">Upload Invoice / Receipt Photo</span>
                                        <span className="text-xs text-muted-foreground">Tap to select photo (PNG, JPG, WebP)</span>
                                    </label>
                                )}
                            </div>

                            <div className="form-group">
                                <label className="form-label">Notes / Vendor Remarks</label>
                                <textarea
                                    rows={2}
                                    placeholder="Vendor phone, invoice number, or remarks..."
                                    value={officeFormData.notes}
                                    onChange={(e) => setOfficeFormData(prev => ({ ...prev, notes: e.target.value }))}
                                    className="form-textarea"
                                />
                            </div>

                            <div className="expense-modal-footer">
                                <button
                                    type="button"
                                    onClick={() => setViewMode('list')}
                                    className="btn-secondary"
                                    disabled={officeFormSubmitting}
                                >
                                    Cancel
                                </button>
                                <button
                                    type="submit"
                                    className="btn-primary"
                                    disabled={officeFormSubmitting}
                                >
                                    {officeFormSubmitting ? (
                                        <>
                                            <RotateCw size={16} className="spinning mr-2" />
                                            Recording...
                                        </>
                                    ) : (
                                        officeFormData.expense_type === 'claim' ? 'Submit My Claim' : 'Log Overhead'
                                    )}
                                </button>
                            </div>
                        </form>
                    </div>
                </div>
            </Layout>
        );
    }

    const renderClaimsQueuePane = ({
        claims,
        statusCounts,
        statusFilter,
        setStatusFilter,
        categoryFilter,
        setCategoryFilter,
        searchQuery,
        setSearchQuery,
        searchPlaceholder,
        memberHeader,
        emptyTitle,
        emptyDescription,
        defaultRoleLabel
    }) => (
        <div className="tab-pane animate-fade-in">
            {/* Filter Toolbar */}
            <div className="admin-tab-toolbar glass-card">
                <div className="admin-toolbar-top">
                    <div className="admin-search-box">
                        <Search size={16} className="text-muted-foreground flex-shrink-0" />
                        <input
                            type="text"
                            placeholder={searchPlaceholder}
                            value={searchQuery}
                            onChange={(e) => setSearchQuery(e.target.value)}
                            className="admin-search-input"
                        />
                        {searchQuery && (
                            <button type="button" onClick={() => setSearchQuery('')} className="search-clear-btn" aria-label="Clear search">
                                <X size={14} />
                            </button>
                        )}
                    </div>

                    <div className="admin-filters-row">
                        <select
                            value={categoryFilter}
                            onChange={(e) => setCategoryFilter(e.target.value)}
                            className="admin-select-filter"
                            aria-label="Filter claims by category"
                        >
                            <option value="all">All Categories</option>
                            {EXPENSE_CATEGORIES.map(c => (
                                <option key={c.id} value={c.id}>{c.label}</option>
                            ))}
                        </select>
                    </div>
                </div>

                <div className="status-chips-wrap" role="tablist" aria-label="Filter claims by status">
                    {ADMIN_STATUS_TABS.map(tab => (
                        <button
                            key={tab.id}
                            type="button"
                            role="tab"
                            aria-selected={statusFilter === tab.id}
                            onClick={() => setStatusFilter(tab.id)}
                            className={`status-filter-chip ${statusFilter === tab.id ? 'active' : ''} chip-${tab.id}`}
                        >
                            <span>{tab.label}</span>
                            <span className="status-chip-count">{statusCounts[tab.id] || 0}</span>
                        </button>
                    ))}
                </div>
            </div>

            {/* Claims Queue Table / Cards */}
            <div className="claims-table-card glass-card">
                {loading ? (
                    <div className="admin-loading-box">
                        <RotateCw size={26} className="spinning text-amber-500 mb-2" />
                        <p className="text-sm text-muted-foreground">Loading claim requests...</p>
                    </div>
                ) : claims.length === 0 ? (
                    <div className="admin-empty-box">
                        <Receipt size={36} className="text-amber-500 mb-2" />
                        <h4 className="font-bold">{emptyTitle}</h4>
                        <p className="text-xs text-muted-foreground mt-1">
                            {emptyDescription}
                        </p>
                    </div>
                ) : (
                    <>
                        <div className="desktop-claims-table-wrapper">
                            <table className="claims-table">
                                <thead>
                                    <tr>
                                        <th>{memberHeader}</th>
                                        <th>Title & Category</th>
                                        <th>Amount</th>
                                        <th>Date</th>
                                        <th>Payment Mode</th>
                                        <th>Bill Attachment</th>
                                        <th>Status</th>
                                        <th className="text-right">Approval Actions</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {claims.map(claim => {
                                        const cat = getCategoryMeta(claim.category);
                                        const CatIcon = cat.icon;
                                        const member = claim.employees;

                                        return (
                                            <tr key={claim.id} className="claim-row">
                                                <td>
                                                    <div className="staff-cell">
                                                        <div className="staff-avatar">
                                                            {member?.avatar_url ? (
                                                                <img src={member.avatar_url} alt={member.name} />
                                                            ) : (
                                                                <span>{member?.name?.charAt(0) || 'U'}</span>
                                                            )}
                                                        </div>
                                                        <div className="staff-meta">
                                                            <span className="staff-name">{member?.name || 'Unknown Member'}</span>
                                                            <span className="staff-sub">{member?.employee_id || '-'} • {member?.job_role || defaultRoleLabel}</span>
                                                        </div>
                                                    </div>
                                                </td>

                                                <td>
                                                    <div className="claim-item-main">
                                                        <div 
                                                            className="category-icon-box"
                                                            style={{ backgroundColor: cat.bgLight, color: cat.color, borderColor: cat.borderColor }}
                                                        >
                                                            <CatIcon size={16} />
                                                        </div>
                                                        <div className="claim-info">
                                                            <span className="claim-title">{claim.title}</span>
                                                            <span className="claim-category-tag">{cat.label}</span>
                                                            {claim.notes && (
                                                                <p className="claim-notes truncate">{claim.notes}</p>
                                                            )}
                                                        </div>
                                                    </div>
                                                </td>

                                                <td>
                                                    <span className="claim-amount-badge font-mono">
                                                        ₹{parseFloat(claim.amount).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                                                    </span>
                                                </td>

                                                <td>
                                                    <div className="claim-date-cell">
                                                        <Calendar size={13} className="text-muted-foreground" />
                                                        <span>{formatLocalExpenseDate(claim.expense_date)}</span>
                                                    </div>
                                                </td>

                                                <td>
                                                    <span className="payment-pill capitalize">
                                                        {claim.payment_method?.replace('_', ' ')}
                                                    </span>
                                                </td>

                                                <td>
                                                    {claim.receipt_url ? (
                                                        <button
                                                            type="button"
                                                            onClick={() => setLightboxExpense({
                                                                ...claim,
                                                                employeeName: member?.name
                                                            })}
                                                            className="btn-receipt-thumb"
                                                            title="Click to view bill"
                                                        >
                                                            <img src={claim.receipt_url} alt="Receipt" className="receipt-tiny-thumb" />
                                                            <Eye size={12} className="thumb-eye-icon" />
                                                        </button>
                                                    ) : (
                                                        <span className="no-receipt-text">No bill</span>
                                                    )}
                                                </td>

                                                <td>
                                                    <span className={`claim-status-badge status-${claim.status}`}>
                                                        <span>{getClaimStatusLabel(claim.status)}</span>
                                                    </span>
                                                    {claim.status === 'rejected' && claim.rejection_reason && (
                                                        <p className="text-[11px] text-rose-500 mt-1 max-w-[140px] truncate" title={claim.rejection_reason}>
                                                            Reason: {claim.rejection_reason}
                                                        </p>
                                                    )}
                                                </td>

                                                <td className="text-right">
                                                    <div className="admin-actions-cell">
                                                        {claim.status === 'pending' && (
                                                            <>
                                                                <button
                                                                    type="button"
                                                                    disabled={actionLoadingId === claim.id}
                                                                    onClick={() => handleApproveClaim(claim)}
                                                                    className="btn-action-pill approve"
                                                                    title="Approve Claim"
                                                                >
                                                                    <Check size={13} />
                                                                    <span>Approve</span>
                                                                </button>
                                                                <button
                                                                    type="button"
                                                                    disabled={actionLoadingId === claim.id}
                                                                    onClick={() => handleOpenRejectModal(claim)}
                                                                    className="btn-action-pill reject"
                                                                    title="Reject Claim"
                                                                >
                                                                    <X size={13} />
                                                                    <span>Reject</span>
                                                                </button>
                                                            </>
                                                        )}

                                                        {claim.status === 'approved' && (
                                                            <button
                                                                type="button"
                                                                disabled={actionLoadingId === claim.id}
                                                                onClick={() => handleOpenSettleModal(claim)}
                                                                className="btn-action-pill settle"
                                                                title="Mark as Reimbursed / Paid out"
                                                            >
                                                                <CheckCheck size={13} />
                                                                <span>Mark Reimbursed</span>
                                                            </button>
                                                        )}

                                                        {claim.status === 'settled' && (
                                                            <span className="settled-pill">
                                                                <CheckCircle2 size={12} />
                                                                Paid
                                                            </span>
                                                        )}

                                                        <button
                                                            type="button"
                                                            disabled={actionLoadingId === claim.id}
                                                            onClick={() => {
                                                                setDeleteTargetExpense(claim);
                                                                setShowDeleteConfirm(true);
                                                            }}
                                                            className="claim-action-btn delete"
                                                            title="Delete record"
                                                        >
                                                            <Trash2 size={13} />
                                                        </button>
                                                    </div>
                                                </td>
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                        </div>

                        {/* Mobile Cards View (< 768px) */}
                        <div className="admin-mobile-cards-list">
                            {claims.map(claim => {
                                const cat = getCategoryMeta(claim.category);
                                const CatIcon = cat.icon;
                                const member = claim.employees;

                                return (
                                    <div key={claim.id} className="admin-mobile-card">
                                        <div className="admin-mobile-card-header">
                                            <div className="staff-cell">
                                                <div className="staff-avatar">
                                                    {member?.avatar_url ? (
                                                        <img src={member.avatar_url} alt={member.name} />
                                                    ) : (
                                                        <span>{member?.name?.charAt(0) || 'U'}</span>
                                                    )}
                                                </div>
                                                <div className="staff-meta">
                                                    <span className="staff-name">{member?.name || 'Unknown Member'}</span>
                                                    <span className="staff-sub">{member?.employee_id || '-'} • {member?.job_role || defaultRoleLabel}</span>
                                                </div>
                                            </div>
                                            <span className="admin-mobile-card-amount font-mono">
                                                ₹{parseFloat(claim.amount).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                            </span>
                                        </div>

                                        <div className="admin-mobile-claim-item">
                                            <div
                                                className="category-icon-box"
                                                style={{ backgroundColor: cat.bgLight, color: cat.color, borderColor: cat.borderColor }}
                                            >
                                                <CatIcon size={17} />
                                            </div>
                                            <div className="admin-mobile-claim-text">
                                                <h4 className="admin-mobile-claim-title">{claim.title}</h4>
                                                <span className="admin-mobile-claim-category">{cat.label}</span>
                                            </div>
                                        </div>

                                        {claim.notes && (
                                            <p className="admin-mobile-claim-notes">{claim.notes}</p>
                                        )}

                                        {claim.status === 'rejected' && claim.rejection_reason && (
                                            <div className="admin-mobile-rejection-banner">
                                                <AlertCircle size={14} className="flex-shrink-0" />
                                                <span><strong>Rejected:</strong> {claim.rejection_reason}</span>
                                            </div>
                                        )}

                                        <div className="admin-mobile-meta-row">
                                            <span className="admin-mobile-date">
                                                <Calendar size={12} />
                                                <span>{formatLocalExpenseDate(claim.expense_date, true)}</span>
                                            </span>
                                            <span className="admin-payment-pill-sm capitalize">
                                                {claim.payment_method?.replace('_', ' ')}
                                            </span>
                                            {claim.receipt_url && (
                                                <button
                                                    type="button"
                                                    onClick={() => setLightboxExpense({
                                                        ...claim,
                                                        employeeName: member?.name
                                                    })}
                                                    className="admin-btn-view-bill-sm"
                                                >
                                                    <Eye size={12} />
                                                    <span>View Bill</span>
                                                </button>
                                            )}
                                        </div>

                                        <div className="admin-mobile-actions-footer">
                                            <div>
                                                <span className={`claim-status-badge status-${claim.status}`}>
                                                    <span>{getClaimStatusLabel(claim.status)}</span>
                                                </span>
                                                {claim.status === 'settled' && claim.settled_at && (
                                                    <span className="admin-status-subnote">
                                                        Paid {new Date(claim.settled_at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}
                                                    </span>
                                                )}
                                            </div>

                                            <div className="admin-mobile-action-btns">
                                                {claim.status === 'pending' && (
                                                    <>
                                                        <button
                                                            type="button"
                                                            disabled={actionLoadingId === claim.id}
                                                            onClick={() => handleApproveClaim(claim)}
                                                            className="btn-action-pill approve"
                                                        >
                                                            <Check size={14} />
                                                            <span>Approve</span>
                                                        </button>
                                                        <button
                                                            type="button"
                                                            disabled={actionLoadingId === claim.id}
                                                            onClick={() => handleOpenRejectModal(claim)}
                                                            className="btn-action-pill reject"
                                                        >
                                                            <X size={14} />
                                                            <span>Reject</span>
                                                        </button>
                                                    </>
                                                )}

                                                {claim.status === 'approved' && (
                                                    <button
                                                        type="button"
                                                        disabled={actionLoadingId === claim.id}
                                                        onClick={() => handleOpenSettleModal(claim)}
                                                        className="btn-action-pill settle"
                                                    >
                                                        <CheckCheck size={14} />
                                                        <span>Mark Reimbursed</span>
                                                    </button>
                                                )}

                                                <button
                                                    type="button"
                                                    disabled={actionLoadingId === claim.id}
                                                    onClick={() => {
                                                        setDeleteTargetExpense(claim);
                                                        setShowDeleteConfirm(true);
                                                    }}
                                                    className="claim-action-btn delete"
                                                    aria-label="Delete claim record"
                                                >
                                                    <Trash2 size={14} />
                                                </button>
                                            </div>
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    </>
                )}
            </div>
        </div>
    );

    return (
        <Layout>
            <div className="admin-expenses-container">
                {/* Master Header */}
                <div className="admin-expenses-header">
                    <div>
                        <h1 className="admin-expenses-title">Expense & Reimbursement Manager</h1>
                        <p className="admin-expenses-subtitle">
                            Review staff claims, log direct operational overheads, inspect financial analytics, and export statements.
                        </p>
                    </div>

                    <div className="admin-header-actions">
                        <button
                            type="button"
                            onClick={() => handleOpenOfficeModal('claim')}
                            className="btn-log-claim-admin"
                        >
                            <Plus size={17} />
                            <span>My Claim</span>
                        </button>
                        <button
                            type="button"
                            onClick={() => handleOpenOfficeModal('office')}
                            className="btn-log-office"
                        >
                            <Plus size={18} />
                            <span>Log Office Expense</span>
                        </button>
                    </div>
                </div>

                {/* Master Metric Cards */}
                <div className="admin-kpi-grid">
                    <div className="admin-kpi-card kpi-total">
                        <div className="kpi-top-row">
                            <span className="kpi-label">Month's Total Outflow</span>
                            <div className="kpi-icon-badge amber">
                                <DollarSign size={20} />
                            </div>
                        </div>
                        <div className="kpi-value font-mono">
                            ₹{masterMetrics.monthTotalSpend.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                        </div>
                        <span className="kpi-subtext">Direct Overheads + Settled Claims</span>
                    </div>

                    <div className="admin-kpi-card kpi-pending">
                        <div className="kpi-top-row">
                            <span className="kpi-label">Pending Approval</span>
                            <div className="kpi-icon-badge yellow">
                                <Clock size={20} />
                            </div>
                        </div>
                        <div className="kpi-value font-mono text-amber-500">
                            ₹{masterMetrics.pendingClaimsTotal.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                        </div>
                        <span className="kpi-subtext">{masterMetrics.pendingClaimsCount} claims awaiting review</span>
                    </div>

                    <div className="admin-kpi-card kpi-office">
                        <div className="kpi-top-row">
                            <span className="kpi-label">Approved • Ready Payout</span>
                            <div className="kpi-icon-badge cyan">
                                <Building2 size={20} />
                            </div>
                        </div>
                        <div className="kpi-value font-mono text-cyan-400">
                            ₹{masterMetrics.approvedUnpaidTotal.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                        </div>
                        <span className="kpi-subtext">
                            {masterMetrics.approvedUnpaidCount} approved • Direct Month: ₹{masterMetrics.directOfficeTotal.toLocaleString('en-IN')}
                        </span>
                    </div>

                    <div className="admin-kpi-card kpi-settled">
                        <div className="kpi-top-row">
                            <span className="kpi-label">Reimbursed This Month</span>
                            <div className="kpi-icon-badge green">
                                <CheckCircle2 size={20} />
                            </div>
                        </div>
                        <div className="kpi-value font-mono text-emerald-500">
                            ₹{masterMetrics.settledClaimsTotal.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                        </div>
                        <span className="kpi-subtext">Paid out to staff this month</span>
                    </div>
                </div>

                {/* Tabbed Navigation Bar */}
                <div className="admin-tabs-nav-bar">
                    <button
                        type="button"
                        onClick={() => setActiveTab('approvals')}
                        className={`admin-nav-tab ${activeTab === 'approvals' ? 'active' : ''}`}
                    >
                        <Users size={16} />
                        <span>Staff Claims Approvals</span>
                        {claimStatusCounts.pending > 0 && (
                            <span className="admin-tab-count-badge">
                                {claimStatusCounts.pending}
                            </span>
                        )}
                    </button>

                    <button
                        type="button"
                        onClick={() => setActiveTab('adminClaims')}
                        className={`admin-nav-tab ${activeTab === 'adminClaims' ? 'active' : ''}`}
                    >
                        <ShieldCheck size={16} />
                        <span>Admin Claims Approvals</span>
                        {adminClaimStatusCounts.pending > 0 && (
                            <span className="admin-tab-count-badge">
                                {adminClaimStatusCounts.pending}
                            </span>
                        )}
                    </button>

                    <button
                        type="button"
                        onClick={() => setActiveTab('office')}
                        className={`admin-nav-tab ${activeTab === 'office' ? 'active' : ''}`}
                    >
                        <Building2 size={16} />
                        <span>Direct Office Expenses</span>
                    </button>

                    <button
                        type="button"
                        onClick={() => setActiveTab('analytics')}
                        className={`admin-nav-tab ${activeTab === 'analytics' ? 'active' : ''}`}
                    >
                        <BarChart3 size={16} />
                        <span>Visual Analytics</span>
                    </button>

                    <button
                        type="button"
                        onClick={() => setActiveTab('export')}
                        className={`admin-nav-tab ${activeTab === 'export' ? 'active' : ''}`}
                    >
                        <Download size={16} />
                        <span>Export Statements</span>
                    </button>
                </div>

                {/* TAB 1: STAFF REIMBURSEMENTS APPROVAL QUEUE */}
                {activeTab === 'approvals' && renderClaimsQueuePane({
                    claims: filteredClaims,
                    statusCounts: claimStatusCounts,
                    statusFilter: approvalStatusFilter,
                    setStatusFilter: setApprovalStatusFilter,
                    categoryFilter: approvalCategoryFilter,
                    setCategoryFilter: setApprovalCategoryFilter,
                    searchQuery: approvalSearchQuery,
                    setSearchQuery: setApprovalSearchQuery,
                    searchPlaceholder: 'Search by staff name, ID, claim title, or amount...',
                    memberHeader: 'Staff Member',
                    emptyTitle: 'No Staff Claims Found',
                    emptyDescription: 'No employee reimbursement claims match the selected filters.',
                    defaultRoleLabel: 'Staff'
                })}

                {/* TAB 2: ADMIN REIMBURSEMENTS APPROVAL QUEUE */}
                {activeTab === 'adminClaims' && renderClaimsQueuePane({
                    claims: filteredAdminClaims,
                    statusCounts: adminClaimStatusCounts,
                    statusFilter: adminClaimStatusFilter,
                    setStatusFilter: setAdminClaimStatusFilter,
                    categoryFilter: adminClaimCategoryFilter,
                    setCategoryFilter: setAdminClaimCategoryFilter,
                    searchQuery: adminClaimSearchQuery,
                    setSearchQuery: setAdminClaimSearchQuery,
                    searchPlaceholder: 'Search by admin name, ID, claim title, or amount...',
                    memberHeader: 'Admin Member',
                    emptyTitle: 'No Admin Claims Found',
                    emptyDescription: 'Admin reimbursement requests submitted via My Claim appear here.',
                    defaultRoleLabel: 'Admin'
                })}

                {/* TAB 2: DIRECT OFFICE EXPENSES (PETTY CASH) */}
                {activeTab === 'office' && (
                    <div className="tab-pane animate-fade-in">
                        <div className="admin-tab-toolbar glass-card">
                            <div className="admin-toolbar-top">
                                <div className="admin-search-box">
                                    <Search size={16} className="text-muted-foreground flex-shrink-0" />
                                    <input
                                        type="text"
                                        placeholder="Search office expenses (Rent, EB, Wi-Fi, Tea...)"
                                        value={officeSearchQuery}
                                        onChange={(e) => setOfficeSearchQuery(e.target.value)}
                                        className="admin-search-input"
                                    />
                                    {officeSearchQuery && (
                                        <button type="button" onClick={() => setOfficeSearchQuery('')} className="search-clear-btn" aria-label="Clear search">
                                            <X size={14} />
                                        </button>
                                    )}
                                </div>

                                <div className="admin-filters-row">
                                    <select
                                        value={officeCategoryFilter}
                                        onChange={(e) => setOfficeCategoryFilter(e.target.value)}
                                        className="admin-select-filter"
                                        aria-label="Filter office expenses by category"
                                    >
                                        <option value="all">All Overhead Categories</option>
                                        {EXPENSE_CATEGORIES.map(c => (
                                            <option key={c.id} value={c.id}>{c.label}</option>
                                        ))}
                                    </select>

                                    <button type="button" onClick={() => handleOpenOfficeModal('office')} className="btn-log-office-sm">
                                        <Plus size={16} />
                                        <span>Log Expense</span>
                                    </button>
                                </div>
                            </div>
                        </div>

                        <div className="claims-table-card glass-card">
                            {loading ? (
                                <div className="admin-loading-box">
                                    <RotateCw size={26} className="spinning text-amber-500 mb-2" />
                                    <p className="text-sm text-muted-foreground">Loading direct expenses...</p>
                                </div>
                            ) : filteredOfficeExpenses.length === 0 ? (
                                <div className="admin-empty-box">
                                    <Building2 size={36} className="text-amber-500 mb-2" />
                                    <h4 className="font-bold">No Direct Office Expenses Logged</h4>
                                    <p className="text-xs text-muted-foreground mt-1">
                                        Click "Log Office Expense" to record company overheads like rent, bills, or pantry supplies.
                                    </p>
                                    <button
                                        type="button"
                                        onClick={() => handleOpenOfficeModal('office')}
                                        className="btn-log-office mt-3"
                                    >
                                        <Plus size={16} />
                                        <span>Log Office Expense</span>
                                    </button>
                                </div>
                            ) : (
                                <>
                                <div className="desktop-claims-table-wrapper">
                                    <table className="claims-table">
                                        <thead>
                                            <tr>
                                                <th>Expense / Vendor</th>
                                                <th>Category</th>
                                                <th>Amount</th>
                                                <th>Date</th>
                                                <th>Payment Mode</th>
                                                <th>Receipt / Invoice</th>
                                                <th>Logged By</th>
                                                <th className="text-right">Action</th>
                                            </tr>
                                        </thead>
                                        <tbody>
                                            {filteredOfficeExpenses.map(item => {
                                                const cat = getCategoryMeta(item.category);
                                                const CatIcon = cat.icon;

                                                return (
                                                    <tr key={item.id} className="claim-row">
                                                        <td>
                                                            <div className="claim-item-main">
                                                                <div 
                                                                    className="category-icon-box"
                                                                    style={{ backgroundColor: cat.bgLight, color: cat.color, borderColor: cat.borderColor }}
                                                                >
                                                                    <CatIcon size={16} />
                                                                </div>
                                                                <div className="claim-info">
                                                                    <span className="claim-title">{item.title}</span>
                                                                    {item.notes && <p className="claim-notes truncate">{item.notes}</p>}
                                                                </div>
                                                            </div>
                                                        </td>

                                                        <td>
                                                            <span className="claim-category-tag">{cat.label}</span>
                                                        </td>

                                                        <td>
                                                            <span className="claim-amount-badge font-mono">
                                                                ₹{parseFloat(item.amount).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                                                            </span>
                                                        </td>

                                                        <td>
                                                            <div className="claim-date-cell">
                                                                <Calendar size={13} className="text-muted-foreground" />
                                                                <span>{formatLocalExpenseDate(item.expense_date, true)}</span>
                                                            </div>
                                                        </td>

                                                        <td>
                                                            <span className="payment-pill capitalize">
                                                                {item.payment_method?.replace('_', ' ')}
                                                            </span>
                                                        </td>

                                                        <td>
                                                            {item.receipt_url ? (
                                                                <button
                                                                    type="button"
                                                                    onClick={() => setLightboxExpense({
                                                                        ...item,
                                                                        employeeName: 'Company Overhead'
                                                                    })}
                                                                    className="btn-receipt-thumb"
                                                                    title="View Invoice"
                                                                >
                                                                    <img src={item.receipt_url} alt="Bill" className="receipt-tiny-thumb" />
                                                                    <Eye size={12} className="thumb-eye-icon" />
                                                                </button>
                                                            ) : (
                                                                <span className="no-receipt-text">No invoice</span>
                                                            )}
                                                        </td>

                                                        <td>
                                                            <span className="text-xs text-muted-foreground">
                                                                {item.employees?.name || 'Admin'}
                                                            </span>
                                                        </td>

                                                        <td className="text-right">
                                                            <button
                                                                type="button"
                                                                onClick={() => {
                                                                    setDeleteTargetExpense(item);
                                                                    setShowDeleteConfirm(true);
                                                                }}
                                                                className="claim-action-btn delete ml-auto"
                                                                title="Delete overhead record"
                                                            >
                                                                <Trash2 size={14} />
                                                            </button>
                                                        </td>
                                                    </tr>
                                                );
                                            })}
                                        </tbody>
                                    </table>
                                </div>

                                {/* Mobile Cards View for Office Overheads */}
                                <div className="admin-mobile-cards-list">
                                    {filteredOfficeExpenses.map(item => {
                                        const cat = getCategoryMeta(item.category);
                                        const CatIcon = cat.icon;

                                        return (
                                            <div key={item.id} className="admin-mobile-card">
                                                <div className="admin-mobile-card-header">
                                                    <div className="admin-mobile-claim-item">
                                                        <div
                                                            className="category-icon-box"
                                                            style={{ backgroundColor: cat.bgLight, color: cat.color, borderColor: cat.borderColor }}
                                                        >
                                                            <CatIcon size={17} />
                                                        </div>
                                                        <div className="admin-mobile-claim-text">
                                                            <h4 className="admin-mobile-claim-title">{item.title}</h4>
                                                            <span className="admin-mobile-claim-category">{cat.label}</span>
                                                        </div>
                                                    </div>
                                                    <span className="admin-mobile-card-amount font-mono">
                                                        ₹{parseFloat(item.amount).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                                    </span>
                                                </div>

                                                {item.notes && (
                                                    <p className="admin-mobile-claim-notes">{item.notes}</p>
                                                )}

                                                <div className="admin-mobile-meta-row">
                                                    <span className="admin-mobile-date">
                                                        <Calendar size={12} />
                                                        <span>{formatLocalExpenseDate(item.expense_date, true)}</span>
                                                    </span>
                                                    <span className="admin-payment-pill-sm capitalize">
                                                        {item.payment_method?.replace('_', ' ')}
                                                    </span>
                                                    {item.receipt_url && (
                                                        <button
                                                            type="button"
                                                            onClick={() => setLightboxExpense({
                                                                ...item,
                                                                employeeName: 'Company Overhead'
                                                            })}
                                                            className="admin-btn-view-bill-sm"
                                                        >
                                                            <Eye size={12} />
                                                            <span>View Invoice</span>
                                                        </button>
                                                    )}
                                                </div>

                                                <div className="admin-mobile-actions-footer">
                                                    <span className="text-xs text-muted-foreground">
                                                        Logged by {item.employees?.name || 'Admin'}
                                                    </span>
                                                    <div className="admin-mobile-action-btns">
                                                        <button
                                                            type="button"
                                                            onClick={() => {
                                                                setDeleteTargetExpense(item);
                                                                setShowDeleteConfirm(true);
                                                            }}
                                                            className="claim-action-btn delete"
                                                            aria-label="Delete overhead record"
                                                        >
                                                            <Trash2 size={14} />
                                                        </button>
                                                    </div>
                                                </div>
                                            </div>
                                        );
                                    })}
                                </div>
                                </>
                            )}
                        </div>
                    </div>
                )}

                {/* TAB 3: VISUAL ANALYTICS (RECHARTS) */}
                {activeTab === 'analytics' && (
                    <div className="tab-pane animate-fade-in">
                        <div className="analytics-grid">
                            {/* Monthly Spend Trend Bar Chart */}
                            <div className="chart-card glass-card">
                                <div className="chart-header">
                                    <div className="flex items-center gap-2">
                                        <BarChart3 size={18} className="text-amber-500" />
                                        <h3 className="chart-title">Expense Trend (Last 6 Months)</h3>
                                    </div>
                                    <span className="text-xs text-muted-foreground">Claims vs Direct Overheads</span>
                                </div>

                                <div className="chart-wrapper">
                                    <ResponsiveContainer width="100%" height={295}>
                                        <BarChart data={analyticsData.trendList} margin={{ top: 18, right: 12, left: -10, bottom: 12 }}>
                                            <XAxis dataKey="month" stroke="var(--muted-foreground)" fontSize={11} tickLine={false} interval={0} height={30} />
                                            <YAxis stroke="var(--muted-foreground)" fontSize={11} tickLine={false} tickFormatter={(v) => `₹${v >= 1000 ? `${(v/1000).toFixed(0)}k` : v}`} />
                                            <Tooltip
                                                contentStyle={{
                                                    backgroundColor: 'var(--card)',
                                                    borderColor: 'var(--border)',
                                                    borderRadius: '0.75rem',
                                                    color: 'var(--foreground)'
                                                }}
                                                formatter={(value) => [`₹${value.toLocaleString('en-IN')}`, '']}
                                            />
                                            <Legend verticalAlign="bottom" height={32} wrapperStyle={{ fontSize: '12px', paddingTop: '6px' }} />
                                            <Bar dataKey="claims" name="Staff Claims (₹)" fill="#f59e0b" radius={[4, 4, 0, 0]} />
                                            <Bar dataKey="office" name="Direct Office (₹)" fill="#06b6d4" radius={[4, 4, 0, 0]} />
                                        </BarChart>
                                    </ResponsiveContainer>
                                </div>
                            </div>

                            {/* Category Distribution Donut Chart */}
                            <div className="chart-card glass-card">
                                <div className="chart-header">
                                    <div className="flex items-center gap-2">
                                        <PieChartIcon size={18} className="text-amber-500" />
                                        <h3 className="chart-title">Category Distribution</h3>
                                    </div>
                                    <span className="text-xs text-muted-foreground">
                                        Total: ₹{analyticsData.totalCategorized.toLocaleString('en-IN')}
                                    </span>
                                </div>

                                <div className="chart-wrapper">
                                    {analyticsData.categoryList.length === 0 ? (
                                        <div className="flex items-center justify-center h-full text-xs text-muted-foreground">
                                            No expense data to analyze yet
                                        </div>
                                    ) : (
                                        <ResponsiveContainer width="100%" height={280}>
                                            <PieChart>
                                                <Pie
                                                    data={analyticsData.categoryList}
                                                    cx="50%"
                                                    cy="50%"
                                                    innerRadius={65}
                                                    outerRadius={95}
                                                    paddingAngle={3}
                                                    dataKey="value"
                                                >
                                                    {analyticsData.categoryList.map((entry, index) => (
                                                        <Cell key={`cell-${index}`} fill={CHART_COLORS[index % CHART_COLORS.length]} />
                                                    ))}
                                                </Pie>
                                                <Tooltip
                                                    contentStyle={{
                                                        backgroundColor: 'var(--card)',
                                                        borderColor: 'var(--border)',
                                                        borderRadius: '0.75rem',
                                                        color: 'var(--foreground)'
                                                    }}
                                                    formatter={(value) => [`₹${value.toLocaleString('en-IN')}`, 'Amount']}
                                                />
                                                <Legend wrapperStyle={{ fontSize: '12px' }} />
                                            </PieChart>
                                        </ResponsiveContainer>
                                    )}
                                </div>
                            </div>
                        </div>

                        {/* Top Category Summary Cards */}
                        <div className="top-categories-section glass-card">
                            <h4 className="text-sm font-bold text-muted-foreground uppercase tracking-wider mb-3">
                                Category Spend Summary
                            </h4>
                            <div className="category-stats-pills-grid">
                                {analyticsData.categoryList.map((cat, idx) => {
                                    const percentage = analyticsData.totalCategorized > 0
                                        ? ((cat.value / analyticsData.totalCategorized) * 100).toFixed(1)
                                        : 0;

                                    return (
                                        <div key={cat.id} className="category-stat-pill">
                                            <div className="flex items-center justify-between mb-1">
                                                <div className="flex items-center gap-1.5">
                                                    <span 
                                                        className="w-2.5 h-2.5 rounded-full" 
                                                        style={{ backgroundColor: CHART_COLORS[idx % CHART_COLORS.length] }}
                                                    />
                                                    <span className="text-xs font-bold text-foreground">{cat.name}</span>
                                                </div>
                                                <span className="text-xs font-semibold text-muted-foreground">{percentage}%</span>
                                            </div>
                                            <span className="text-sm font-extrabold font-mono text-amber-500">
                                                ₹{cat.value.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                                            </span>
                                        </div>
                                    );
                                })}
                            </div>
                        </div>
                    </div>
                )}

                {/* TAB 4: EXPORT STATEMENTS (PDF & EXCEL) */}
                {activeTab === 'export' && (
                    <div className="tab-pane animate-fade-in">
                        <div className="export-panel glass-card">
                            <div className="export-panel-header">
                                <div>
                                    <h3 className="text-lg font-bold">Download Expense Statements</h3>
                                    <p className="text-xs text-muted-foreground mt-0.5">
                                        Generate formal accounts audit reports in Excel (.xlsx) or branded PDF format.
                                    </p>
                                </div>
                            </div>

                            <div className="export-filter-grid">
                                {/* Date Range Preset */}
                                <div className="form-group">
                                    <label className="form-label">Period</label>
                                    <div className="flex items-center gap-2">
                                        <button
                                            type="button"
                                            onClick={() => setExportRangeType('thisMonth')}
                                            className={`export-preset-btn ${exportRangeType === 'thisMonth' ? 'active' : ''}`}
                                        >
                                            This Month
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => setExportRangeType('lastMonth')}
                                            className={`export-preset-btn ${exportRangeType === 'lastMonth' ? 'active' : ''}`}
                                        >
                                            Last Month
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => setExportRangeType('custom')}
                                            className={`export-preset-btn ${exportRangeType === 'custom' ? 'active' : ''}`}
                                        >
                                            Custom Range
                                        </button>
                                    </div>
                                </div>

                                {/* Custom Dates (if custom) */}
                                {exportRangeType === 'custom' && (
                                    <div className="form-grid-2">
                                        <div className="form-group">
                                            <label className="form-label">Start Date</label>
                                            <input
                                                type="date"
                                                value={customStartDate}
                                                onChange={(e) => setCustomStartDate(e.target.value)}
                                                className="form-input"
                                            />
                                        </div>
                                        <div className="form-group">
                                            <label className="form-label">End Date</label>
                                            <input
                                                type="date"
                                                value={customEndDate}
                                                onChange={(e) => setCustomEndDate(e.target.value)}
                                                className="form-input"
                                            />
                                        </div>
                                    </div>
                                )}

                                {/* Filter Controls */}
                                <div className="form-grid-3">
                                    <div className="form-group">
                                        <label className="form-label">Expense Type</label>
                                        <select
                                            value={exportTypeFilter}
                                            onChange={(e) => setExportTypeFilter(e.target.value)}
                                            className="form-input"
                                        >
                                            <option value="all">All Types (Claims & Office)</option>
                                            <option value="claim">Staff Claims Only</option>
                                            <option value="office">Direct Office Overheads Only</option>
                                        </select>
                                    </div>

                                    <div className="form-group">
                                        <label className="form-label">Category Filter</label>
                                        <select
                                            value={exportCategoryFilter}
                                            onChange={(e) => setExportCategoryFilter(e.target.value)}
                                            className="form-input"
                                        >
                                            <option value="all">All Categories</option>
                                            {EXPENSE_CATEGORIES.map(c => (
                                                <option key={c.id} value={c.id}>{c.label}</option>
                                            ))}
                                        </select>
                                    </div>

                                    <div className="form-group">
                                        <label className="form-label">Employee Filter</label>
                                        <select
                                            value={exportEmployeeFilter}
                                            onChange={(e) => setExportEmployeeFilter(e.target.value)}
                                            className="form-input"
                                        >
                                            <option value="all">All Employees</option>
                                            {employees.map(emp => (
                                                <option key={emp.id} value={emp.id}>{emp.name} ({emp.employee_id})</option>
                                            ))}
                                        </select>
                                    </div>
                                </div>
                            </div>

                            {/* Export Buttons */}
                            <div className="export-action-buttons">
                                <button
                                    type="button"
                                    onClick={handleExportExcel}
                                    disabled={exportLoading}
                                    className="btn-export-excel"
                                >
                                    <FileSpreadsheet size={18} />
                                    <span>Download Excel (.xlsx)</span>
                                </button>

                                <button
                                    type="button"
                                    onClick={handleExportPDF}
                                    disabled={exportLoading}
                                    className="btn-export-pdf"
                                >
                                    <FileText size={18} />
                                    <span>Download PDF (.pdf)</span>
                                </button>
                            </div>
                        </div>
                    </div>
                )}

                {/* MODAL: SETTLE / MARK REIMBURSED DIALOG */}
                {settleTargetExpense && typeof document !== 'undefined' && createPortal(
                    <div className="modal-backdrop" onClick={() => setSettleTargetExpense(null)}>
                        <div className="rejection-reason-dialog" onClick={e => e.stopPropagation()}>
                            <div className="dialog-header-primary">
                                <div className="flex items-center gap-2">
                                    <CheckCheck size={20} className="text-blue-500" />
                                    <h3 className="font-bold text-blue-500">Confirm Reimbursement Payout</h3>
                                </div>
                                <button type="button" onClick={() => setSettleTargetExpense(null)} className="modal-close-btn" aria-label="Close modal">
                                    <X size={18} />
                                </button>
                            </div>

                            <form onSubmit={handleConfirmSettleClaim} className="dialog-body p-4">
                                <p className="text-sm text-foreground mb-3">
                                    Confirm payout of <strong>₹{parseFloat(settleTargetExpense.amount).toLocaleString('en-IN', { minimumFractionDigits: 2 })}</strong> to{' '}
                                    <strong>{settleTargetExpense.employees?.name || 'Employee'}</strong> for <strong>"{settleTargetExpense.title}"</strong>.
                                </p>

                                <div className="form-group">
                                    <label className="form-label">
                                        Payout Reference / Transaction ID (Optional)
                                    </label>
                                    <input
                                        type="text"
                                        placeholder="e.g., UPI Ref 419822019 / NEFT Batch #14"
                                        value={payoutRefInput}
                                        onChange={(e) => setPayoutRefInput(e.target.value)}
                                        className="form-input"
                                        autoFocus
                                    />
                                </div>

                                <div className="flex items-center justify-end gap-2 mt-4">
                                    <button
                                        type="button"
                                        onClick={() => setSettleTargetExpense(null)}
                                        className="btn-secondary"
                                        disabled={settleSubmitting}
                                    >
                                        Cancel
                                    </button>
                                    <button
                                        type="submit"
                                        className="btn-primary"
                                        disabled={settleSubmitting}
                                    >
                                        {settleSubmitting ? 'Marking Paid...' : 'Confirm Reimbursed'}
                                    </button>
                                </div>
                            </form>
                        </div>
                    </div>,
                    document.body
                )}

                {/* MODAL: REJECTION REASON DIALOG */}
                {rejectionTargetExpense && typeof document !== 'undefined' && createPortal(
                    <div className="modal-backdrop" onClick={() => setRejectionTargetExpense(null)}>
                        <div className="rejection-reason-dialog" onClick={e => e.stopPropagation()}>
                            <div className="dialog-header-danger">
                                <div className="flex items-center gap-2">
                                    <AlertCircle size={20} className="text-rose-500" />
                                    <h3 className="font-bold text-rose-500">Reject Reimbursement Claim</h3>
                                </div>
                                <button onClick={() => setRejectionTargetExpense(null)} className="modal-close-btn" aria-label="Close modal">
                                    <X size={18} />
                                </button>
                            </div>

                            <form onSubmit={handleConfirmRejection} className="dialog-body p-4">
                                <p className="text-sm text-foreground mb-3">
                                    You are rejecting <strong>"{rejectionTargetExpense.title}"</strong> for ₹{rejectionTargetExpense.amount} submitted by <strong>{rejectionTargetExpense.employees?.name}</strong>.
                                </p>

                                <div className="form-group">
                                    <label className="form-label">
                                        Rejection Reason <span className="text-rose-500">*</span>
                                    </label>
                                    <textarea
                                        rows={3}
                                        placeholder="Explain why this claim cannot be approved (e.g., Missing valid GST bill, expense was outside approved policy)..."
                                        value={rejectionReasonInput}
                                        onChange={(e) => setRejectionReasonInput(e.target.value)}
                                        className="form-textarea"
                                        required
                                        autoFocus
                                    />
                                </div>

                                <div className="flex items-center justify-end gap-2 mt-4">
                                    <button
                                        type="button"
                                        onClick={() => setRejectionTargetExpense(null)}
                                        className="btn-secondary"
                                        disabled={rejectionSubmitting}
                                    >
                                        Cancel
                                    </button>
                                    <button
                                        type="submit"
                                        className="btn-danger"
                                        disabled={rejectionSubmitting}
                                    >
                                        {rejectionSubmitting ? 'Rejecting...' : 'Confirm Rejection'}
                                    </button>
                                </div>
                            </form>
                        </div>
                    </div>,
                    document.body
                )}

                {/* Confirm Delete Record */}
                <ConfirmModal
                    isOpen={showDeleteConfirm}
                    title="Delete Expense Record"
                    message={`Are you sure you want to permanently delete "${deleteTargetExpense?.title}"? This cannot be undone.`}
                    confirmText="Delete Record"
                    cancelText="Cancel"
                    variant="danger"
                    onConfirm={handleConfirmDelete}
                    onCancel={() => {
                        setShowDeleteConfirm(false);
                        setDeleteTargetExpense(null);
                    }}
                />

                {/* Lightbox Modal */}
                {lightboxExpense && (
                    <ReceiptModal
                        isOpen={!!lightboxExpense}
                        onClose={() => setLightboxExpense(null)}
                        receiptUrl={lightboxExpense.receipt_url}
                        title={lightboxExpense.title}
                        amount={lightboxExpense.amount}
                        category={lightboxExpense.category}
                        date={lightboxExpense.expense_date}
                        employeeName={lightboxExpense.employeeName}
                        paymentMethod={lightboxExpense.payment_method}
                        status={lightboxExpense.status}
                    />
                )}
            </div>
        </Layout>
    );
}
