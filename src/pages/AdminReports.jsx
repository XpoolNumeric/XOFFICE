import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import Layout from '../components/Layout';
import { supabase } from '../lib/supabase';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import {
    Users, Calendar, ChevronLeft, ChevronRight, Search,
    Clock, CheckCircle2, UserCheck, UserX, AlertCircle,
    RotateCw, ArrowLeft, ArrowUpDown, ArrowUp, ArrowDown,
    FileSpreadsheet, FileText, Briefcase, Timer, Coffee, X, ExternalLink
} from 'lucide-react';
import { formatDecimalHours } from '../utils/formatTime';
import { aggregateAttendanceByEmployeeAndDate } from '../utils/attendance';
import { resolveRecordPunctuality } from '../utils/attendancePolicy';
import { normalizeTeamName } from '../utils/teamUtils';
import { fetchEmployeesDirectory } from '../services/employeeDirectoryService';
import {
    autoCheckoutExpiredAttendance,
    getAttendanceRecordDateStr,
    getLocalDateStr,
    resolveRecordWithSixPmAutoCheckout,
} from '../services/autoCheckoutService';
import { exportToExcel, exportToPDF } from '../utils/exportToExcel';
import { isNetworkPaused, logUnexpectedError, onNetworkRecovered } from '../utils/networkGuard';
import './AdminReports.css';

const PAGE_SIZE = 25;

const formatTimeShort = (isoStr) => {
    if (!isoStr) return '--:--';
    const d = new Date(isoStr);
    if (Number.isNaN(d.getTime())) return '--:--';
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
};

const formatDateLabel = (dateStr) => {
    if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return dateStr || '—';
    const [y, m, d] = dateStr.split('-').map(Number);
    const dt = new Date(y, m - 1, d);
    return dt.toLocaleDateString('en-US', { day: '2-digit', month: 'short', year: 'numeric' });
};

const formatWeekdayShort = (dateStr) => {
    if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return '';
    const [y, m, d] = dateStr.split('-').map(Number);
    const dt = new Date(y, m - 1, d);
    return dt.toLocaleDateString('en-US', { weekday: 'short' });
};

const getInitials = (name) => {
    const clean = (name || '').trim();
    if (!clean) return 'U';
    const parts = clean.split(/\s+/);
    if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
    return clean.slice(0, 2).toUpperCase();
};

const formatLateMinutes = (mins) => {
    const total = Math.max(1, Math.round(Number(mins) || 0));
    if (total < 60) return `+${total}m`;
    const h = Math.floor(total / 60);
    const m = total % 60;
    return m > 0 ? `+${h}h ${m}m` : `+${h}h`;
};

export default function AdminReports() {
    const { user } = useAuth();
    const { success: toastSuccess, error: toastError } = useToast();
    const navigate = useNavigate();

    // Date & Period mode: 'day' (single date), 'month' (YYYY-MM), 'all'
    const [periodMode, setPeriodMode] = useState('day');
    const [availableDates, setAvailableDates] = useState([]);
    const [selectedDate, setSelectedDate] = useState(() => getLocalDateStr(new Date()));
    const [selectedMonth, setSelectedMonth] = useState(() => getLocalDateStr(new Date()).slice(0, 7));
    const [showDatePicker, setShowDatePicker] = useState(false);

    // Core data state
    const [attendanceRecords, setAttendanceRecords] = useState([]);
    const [employees, setEmployees] = useState([]);
    const [approvedLeaveIdsOnDay, setApprovedLeaveIdsOnDay] = useState(() => new Set());
    const [loading, setLoading] = useState(true);
    const [refreshing, setRefreshing] = useState(false);
    const [exportingType, setExportingType] = useState(null);

    // Filters & sorting & pagination
    const [searchQuery, setSearchQuery] = useState('');
    const [teamFilter, setTeamFilter] = useState('all');
    const [statusFilter, setStatusFilter] = useState('all');
    const [includeNonPresent, setIncludeNonPresent] = useState(true);
    const [sortConfig, setSortConfig] = useState({ key: 'date', dir: 'desc' });
    const [currentPage, setCurrentPage] = useState(1);

    const datePickerRef = useRef(null);
    const initialDatePickedRef = useRef(false);

    // Admin route guard
    useEffect(() => {
        if (user && (user.role || '').toLowerCase() !== 'admin') {
            navigate('/');
        }
    }, [user, navigate]);

    // Close date popover on outside click
    useEffect(() => {
        if (!showDatePicker) return;
        const handleOutside = (e) => {
            if (datePickerRef.current && !datePickerRef.current.contains(e.target)) {
                setShowDatePicker(false);
            }
        };
        document.addEventListener('mousedown', handleOutside);
        return () => document.removeEventListener('mousedown', handleOutside);
    }, [showDatePicker]);

    const loadAvailableDates = useCallback(async () => {
        if (isNetworkPaused()) return;
        try {
            const { data, error } = await supabase
                .from('attendance')
                .select('date, attendance_date')
                .order('date', { ascending: false })
                .limit(600);

            if (!error && Array.isArray(data)) {
                const uniqueSet = new Set();
                data.forEach((row) => {
                    const ds = getAttendanceRecordDateStr(row);
                    if (ds) uniqueSet.add(ds);
                });
                const unique = Array.from(uniqueSet).sort((a, b) => b.localeCompare(a));
                setAvailableDates(unique);

                if (!initialDatePickedRef.current && unique.length > 0) {
                    initialDatePickedRef.current = true;
                    setSelectedDate(unique[0]);
                    setSelectedMonth(unique[0].slice(0, 7));
                }
            }
        } catch (err) {
            logUnexpectedError('Error loading database dates:', err);
        }
    }, []);

    const fetchReports = useCallback(async (showLoading = true) => {
        if (isNetworkPaused()) {
            if (showLoading) setLoading(false);
            setRefreshing(false);
            return;
        }
        if (showLoading) setLoading(true);

        try {
            await autoCheckoutExpiredAttendance({
                isAdmin: (user?.role || '').toLowerCase() === 'admin',
                employeeId: user?.id,
            });

            // 1. Fetch employee roster cleanly via shared service
            const empList = await fetchEmployeesDirectory({ forceRefresh: true }).catch(() => []);
            setEmployees(empList || []);

            const empMap = {};
            (empList || []).forEach((emp) => {
                if (emp.id) empMap[emp.id] = emp;
                if (emp.employee_id) empMap[String(emp.employee_id).toLowerCase()] = emp;
            });

            // 2. Fetch attendance rows for the selected window
            let query = supabase.from('attendance').select('*');
            if (periodMode === 'day' && selectedDate) {
                query = query.or(`date.eq.${selectedDate},attendance_date.eq.${selectedDate}`);
            } else if (periodMode === 'month' && selectedMonth) {
                const [y, m] = selectedMonth.split('-').map(Number);
                const startDate = `${selectedMonth}-01`;
                const lastDay = new Date(y, m, 0).getDate();
                const endDate = `${selectedMonth}-${String(lastDay).padStart(2, '0')}`;
                query = query.gte('date', startDate).lte('date', endDate);
            }

            query = query
                .order('date', { ascending: false })
                .order('check_in_time', { ascending: true });

            const { data: attData, error: attErr } = await query;
            if (attErr) throw attErr;

            // 3. On single-day mode, also load approved leaves overlapping selectedDate
            if (periodMode === 'day' && selectedDate) {
                try {
                    const { data: leaveRows } = await supabase
                        .from('leaves')
                        .select('employee_id')
                        .eq('status', 'approved')
                        .lte('start_date', selectedDate)
                        .gte('end_date', selectedDate);

                    const leaveSet = new Set();
                    (leaveRows || []).forEach((lr) => {
                        if (lr.employee_id) leaveSet.add(lr.employee_id);
                    });
                    setApprovedLeaveIdsOnDay(leaveSet);
                } catch (leaveErr) {
                    console.warn('Leaves lookup warning:', leaveErr?.message || leaveErr);
                    setApprovedLeaveIdsOnDay(new Set());
                }
            } else {
                setApprovedLeaveIdsOnDay(new Set());
            }

            // 4. Normalize, auto-checkout 6 PM, and aggregate per employee + date
            const formatted = (attData || []).map((rawRow) => {
                const r = resolveRecordWithSixPmAutoCheckout(rawRow);
                const emp = empMap[r.employee_id] || empMap[String(r.employee_id || '').toLowerCase()] || {};
                const cIn = r.check_in_time || r.check_in || r.session_start_time || null;
                const cOut = r.check_out_time || r.check_out || null;
                let hrs = parseFloat(r.total_hours || 0);

                const isTimerShift = r.scan_method === 'timer' || (r.status === 'working' && r.scan_method !== 'manual');
                if ((!hrs || hrs <= 0) && cIn) {
                    const startMs = new Date(cIn).getTime();
                    if (cOut) {
                        const endMs = new Date(cOut).getTime();
                        if (!Number.isNaN(startMs) && !Number.isNaN(endMs) && endMs > startMs) {
                            hrs = (endMs - startMs) / 3600000;
                        }
                    } else if (isTimerShift) {
                        const nowMs = Date.now();
                        if (!Number.isNaN(startMs) && nowMs > startMs) {
                            hrs = (nowMs - startMs) / 3600000;
                        }
                    }
                }

                const recDate = getAttendanceRecordDateStr(r) || selectedDate;
                return {
                    ...r,
                    id: r.id,
                    attendance_id: r.id,
                    employee_id: emp.employee_id || r.employee_id,
                    emp_uuid: emp.id || r.employee_id,
                    name: emp.name || 'Staff Member',
                    job_role: emp.job_role || 'Staff',
                    team: normalizeTeamName(emp.job_role),
                    avatar_url: emp.avatar_url || null,
                    role: emp.role || 'employee',
                    date: recDate,
                    attendance_date: recDate,
                    check_in_time: cIn,
                    check_out_time: cOut,
                    status: r.status,
                    scan_method: r.scan_method,
                    total_hours: parseFloat((hrs || 0).toFixed(2)),
                    break_hours: r.break_hours || 0,
                    overtime: r.overtime || 0,
                };
            });

            const aggregated = aggregateAttendanceByEmployeeAndDate(formatted);

            // Re-attach employee UI metadata after aggregation
            const enriched = aggregated.map((row) => {
                const emp = empMap[row.emp_uuid] || empMap[row.employee_id] || empMap[String(row.employee_id || '').toLowerCase()] || {};
                const punctuality = resolveRecordPunctuality(row);
                const rawStatus = String(row.status || '').toLowerCase();
                const isLeave = rawStatus === 'leave';
                const isAbsent = rawStatus === 'absent';
                const isCompleted = rawStatus === 'completed' || Boolean(row.check_out_time || row.check_out);
                const isLate = !isLeave && !isAbsent && punctuality.isLate;
                const isWorking = !isLeave && !isAbsent && !isCompleted;

                return {
                    ...row,
                    emp_uuid: emp.id || row.emp_uuid || row.employee_id,
                    employee_id: emp.employee_id || row.employee_id,
                    name: emp.name || row.name || 'Staff Member',
                    job_role: emp.job_role || row.job_role || 'Staff',
                    team: normalizeTeamName(emp.job_role || row.job_role),
                    avatar_url: emp.avatar_url || row.avatar_url || null,
                    late_minutes: punctuality.lateMinutes,
                    isLate,
                    isCompleted,
                    isWorking,
                    isLeave,
                    isAbsent,
                };
            });

            setAttendanceRecords(enriched);
        } catch (err) {
            logUnexpectedError('Error fetching admin reports:', err);
        } finally {
            if (showLoading) setLoading(false);
            setRefreshing(false);
        }
    }, [periodMode, selectedDate, selectedMonth, user?.role, user?.id]);

    useEffect(() => {
        loadAvailableDates();
    }, [loadAvailableDates]);

    useEffect(() => {
        fetchReports();
    }, [fetchReports]);

    useEffect(() => {
        const unsub = onNetworkRecovered(() => {
            loadAvailableDates();
            fetchReports(false);
        });
        return unsub;
    }, [loadAvailableDates, fetchReports]);

    useEffect(() => {
        const channel = supabase
            .channel('public:attendance-reports-revamped')
            .on('postgres_changes', { event: '*', schema: 'public', table: 'attendance' }, () => {
                loadAvailableDates();
                fetchReports(false);
            })
            .subscribe();

        return () => {
            supabase.removeChannel(channel);
        };
    }, [loadAvailableDates, fetchReports]);

    // Reset page to 1 when filters change
    useEffect(() => {
        setCurrentPage(1);
    }, [periodMode, selectedDate, selectedMonth, searchQuery, teamFilter, statusFilter, includeNonPresent]);

    const handleRefresh = () => {
        setRefreshing(true);
        loadAvailableDates();
        fetchReports(false);
    };

    const navigateDay = (delta) => {
        if (!selectedDate) return;
        const [y, m, d] = selectedDate.split('-').map(Number);
        const dt = new Date(y, m - 1, d);
        dt.setDate(dt.getDate() + delta);
        setSelectedDate(getLocalDateStr(dt));
    };

    const navigateMonth = (delta) => {
        if (!selectedMonth) return;
        const [y, m] = selectedMonth.split('-').map(Number);
        const dt = new Date(y, m - 1 + delta, 1);
        setSelectedMonth(`${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`);
    };

    // Build combined day roster rows (Attendance + Approved Leave + Unrecorded/Absent) for 'day' mode
    const combinedRows = useMemo(() => {
        if (periodMode !== 'day') {
            return attendanceRecords;
        }

        const recordedEmpUuids = new Set();
        attendanceRecords.forEach((r) => {
            if (r.emp_uuid) recordedEmpUuids.add(r.emp_uuid);
        });

        const syntheticRows = [];
        employees.forEach((emp) => {
            if (!emp?.id || recordedEmpUuids.has(emp.id)) return;
            const onApprovedLeave = approvedLeaveIdsOnDay.has(emp.id);
            syntheticRows.push({
                id: `synthetic-${emp.id}-${selectedDate}`,
                emp_uuid: emp.id,
                employee_id: emp.employee_id,
                name: emp.name || 'Staff Member',
                job_role: emp.job_role || 'Staff',
                team: normalizeTeamName(emp.job_role),
                avatar_url: emp.avatar_url || null,
                date: selectedDate,
                check_in_time: null,
                check_out_time: null,
                total_hours: 0,
                late_minutes: 0,
                status: onApprovedLeave ? 'leave' : 'absent',
                isLate: false,
                isCompleted: false,
                isWorking: false,
                isLeave: onApprovedLeave,
                isAbsent: !onApprovedLeave,
                isSynthetic: true,
            });
        });

        return [...attendanceRecords, ...syntheticRows];
    }, [periodMode, attendanceRecords, employees, approvedLeaveIdsOnDay, selectedDate]);

    // Unique teams for department dropdown
    const teamOptions = useMemo(() => {
        const set = new Set();
        employees.forEach((e) => set.add(normalizeTeamName(e.job_role)));
        combinedRows.forEach((r) => {
            if (r.team) set.add(r.team);
        });
        return Array.from(set).sort((a, b) => a.localeCompare(b));
    }, [employees, combinedRows]);

    // Executive KPI metrics computed strictly from period data (independent of status chip filter so KPIs stay truthful)
    const kpiMetrics = useMemo(() => {
        const teamScoped = teamFilter === 'all'
            ? combinedRows
            : combinedRows.filter((r) => r.team === teamFilter);

        const presentRows = teamScoped.filter((r) => !r.isLeave && !r.isAbsent);
        const onTimeCount = presentRows.filter((r) => !r.isLate).length;
        const lateCount = presentRows.filter((r) => r.isLate).length;
        const workingCount = presentRows.filter((r) => r.isWorking).length;
        const completedCount = presentRows.filter((r) => r.isCompleted).length;
        const leaveCount = teamScoped.filter((r) => r.isLeave).length;
        const absentCount = teamScoped.filter((r) => r.isAbsent).length;

        const totalHours = presentRows.reduce((sum, r) => sum + (Number(r.total_hours) || 0), 0);
        const avgHours = presentRows.length > 0 ? totalHours / presentRows.length : 0;
        const punctualityRate = presentRows.length > 0
            ? Math.round((onTimeCount / presentRows.length) * 100)
            : 100;

        const scopedRosterTotal = teamFilter === 'all'
            ? employees.length
            : employees.filter((e) => normalizeTeamName(e.job_role) === teamFilter).length;

        const attendanceRate = scopedRosterTotal > 0 && periodMode === 'day'
            ? Math.round((presentRows.length / scopedRosterTotal) * 100)
            : null;

        const uniqueActiveStaff = new Set(presentRows.map((r) => r.emp_uuid || r.employee_id)).size;

        return {
            presentCount: presentRows.length,
            onTimeCount,
            lateCount,
            workingCount,
            completedCount,
            leaveCount,
            absentCount,
            totalHours,
            avgHours,
            punctualityRate,
            attendanceRate,
            scopedRosterTotal,
            uniqueActiveStaff,
        };
    }, [combinedRows, teamFilter, employees, periodMode]);

    // Filtered + Sorted records
    const filteredRecords = useMemo(() => {
        const list = combinedRows.filter((row) => {
            if (periodMode === 'day' && !includeNonPresent && row.isSynthetic && statusFilter !== 'leave' && statusFilter !== 'absent') {
                return false;
            }
            if (teamFilter !== 'all' && row.team !== teamFilter) {
                return false;
            }
            if (statusFilter === 'on_time' && (row.isLate || row.isLeave || row.isAbsent)) return false;
            if (statusFilter === 'late' && !row.isLate) return false;
            if (statusFilter === 'working' && !row.isWorking) return false;
            if (statusFilter === 'completed' && !row.isCompleted) return false;
            if (statusFilter === 'leave' && !row.isLeave) return false;
            if (statusFilter === 'absent' && !row.isAbsent) return false;

            if (searchQuery.trim()) {
                const q = searchQuery.trim().toLowerCase();
                const nameMatch = (row.name || '').toLowerCase().includes(q);
                const idMatch = String(row.employee_id || '').toLowerCase().includes(q);
                const roleMatch = (row.job_role || '').toLowerCase().includes(q);
                const teamMatch = (row.team || '').toLowerCase().includes(q);
                if (!nameMatch && !idMatch && !roleMatch && !teamMatch) return false;
            }

            return true;
        });

        const sorted = [...list];
        const { key, dir } = sortConfig;
        const factor = dir === 'asc' ? 1 : -1;

        sorted.sort((a, b) => {
            if (key === 'name') {
                return (a.name || '').localeCompare(b.name || '') * factor;
            }
            if (key === 'date') {
                const cmp = String(a.date || '').localeCompare(String(b.date || ''));
                if (cmp !== 0) return cmp * factor;
                return (a.name || '').localeCompare(b.name || '');
            }
            if (key === 'check_in') {
                const aMs = a.check_in_time ? new Date(a.check_in_time).getTime() : Number.MAX_SAFE_INTEGER;
                const bMs = b.check_in_time ? new Date(b.check_in_time).getTime() : Number.MAX_SAFE_INTEGER;
                return (aMs - bMs) * factor;
            }
            if (key === 'hours') {
                return ((Number(a.total_hours) || 0) - (Number(b.total_hours) || 0)) * factor;
            }
            if (key === 'status') {
                const rank = (r) => (r.isWorking ? 1 : r.isLate ? 2 : r.isCompleted ? 3 : r.isLeave ? 4 : 5);
                return (rank(a) - rank(b)) * factor;
            }
            return 0;
        });

        return sorted;
    }, [combinedRows, periodMode, includeNonPresent, teamFilter, statusFilter, searchQuery, sortConfig]);

    // Pagination slice
    const totalPages = Math.max(1, Math.ceil(filteredRecords.length / PAGE_SIZE));
    const safePage = Math.min(currentPage, totalPages);
    const paginatedRecords = useMemo(() => {
        const start = (safePage - 1) * PAGE_SIZE;
        return filteredRecords.slice(start, start + PAGE_SIZE);
    }, [filteredRecords, safePage]);

    const handleSort = (columnKey) => {
        setSortConfig((prev) => {
            if (prev.key === columnKey) {
                return { key: columnKey, dir: prev.dir === 'asc' ? 'desc' : 'asc' };
            }
            return { key: columnKey, dir: columnKey === 'name' ? 'asc' : 'desc' };
        });
    };

    const renderSortIcon = (columnKey) => {
        if (sortConfig.key !== columnKey) return <ArrowUpDown size={12} className="ar-sort-icon muted" />;
        return sortConfig.dir === 'asc'
            ? <ArrowUp size={12} className="ar-sort-icon active" />
            : <ArrowDown size={12} className="ar-sort-icon active" />;
    };

    const getReadableExportStatus = (row) => {
        if (row.isLeave) return 'Approved Leave';
        if (row.isAbsent) return 'Absent';
        if (row.isWorking && row.isLate) return `Working (Late ${formatLateMinutes(row.late_minutes)})`;
        if (row.isWorking) return 'Working (On Time)';
        if (row.isLate) return `Completed (Late ${formatLateMinutes(row.late_minutes)})`;
        return 'Completed (On Time)';
    };

    const handleExport = async (type) => {
        if (!filteredRecords.length) {
            toastError('No records match your current filter to export.', 'Nothing to Export');
            return;
        }
        setExportingType(type);
        try {
            const periodTag = periodMode === 'day'
                ? selectedDate
                : periodMode === 'month'
                    ? selectedMonth
                    : 'All_Records';

            const payload = filteredRecords.map((r) => ({
                name: r.name,
                employee_id: r.employee_id,
                job_role: r.team || r.job_role,
                date: r.date,
                check_in_time: r.check_in_time,
                check_out_time: r.check_out_time,
                total_hours: r.total_hours,
                status: getReadableExportStatus(r),
            }));

            const filename = `Xoffice_Attendance_Report_${periodTag}`;
            const title = periodMode === 'day'
                ? `Xoffice Attendance Report — ${formatDateLabel(selectedDate)}`
                : periodMode === 'month'
                    ? `Xoffice Monthly Report — ${selectedMonth}`
                    : 'Xoffice Complete Attendance Report';

            if (type === 'excel') {
                await exportToExcel(payload, filename, 'Attendance Report');
                toastSuccess(`Exported ${payload.length} rows to Excel.`, 'Excel Ready');
            } else {
                await exportToPDF(payload, filename, title);
                toastSuccess(`Exported ${payload.length} rows to PDF.`, 'PDF Ready');
            }
        } catch (err) {
            console.error('Export failed:', err);
            toastError(err?.message || 'Unable to generate export file.', 'Export Failed');
        } finally {
            setExportingType(null);
        }
    };

    const renderStatusBadge = (row) => {
        if (row.isLeave) {
            return (
                <span className="ar-status-pill leave">
                    <Coffee size={12} />
                    <span>Approved Leave</span>
                </span>
            );
        }
        if (row.isAbsent) {
            return (
                <span className="ar-status-pill absent">
                    <UserX size={12} />
                    <span>Absent</span>
                </span>
            );
        }
        if (row.isWorking) {
            return (
                <span className={`ar-status-pill ${row.isLate ? 'late' : 'working'}`}>
                    <span className="ar-live-dot" />
                    <span>{row.isLate ? `Late (${formatLateMinutes(row.late_minutes)})` : 'Working'}</span>
                </span>
            );
        }
        return (
            <span className={`ar-status-pill ${row.isLate ? 'completed-late' : 'completed'}`}>
                <CheckCircle2 size={12} />
                <span>{row.isLate ? `Completed • Late` : 'Completed'}</span>
            </span>
        );
    };

    const breakdownTotal = Math.max(
        1,
        kpiMetrics.onTimeCount + kpiMetrics.lateCount + (periodMode === 'day' ? kpiMetrics.leaveCount + kpiMetrics.absentCount : 0)
    );

    const monthLabel = useMemo(() => {
        if (!selectedMonth) return 'This Month';
        const [y, m] = selectedMonth.split('-').map(Number);
        const dt = new Date(y, m - 1, 1);
        return dt.toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
    }, [selectedMonth]);

    return (
        <Layout>
            <div className="ar-page">
                {/* 1. Executive Header & Controls */}
                <header className="ar-header-card">
                    <div className="ar-header-top">
                        <div className="ar-title-cluster">
                            <button
                                type="button"
                                className="ar-back-btn"
                                onClick={() => navigate('/admin')}
                                aria-label="Back to Admin Dashboard"
                            >
                                <ArrowLeft size={18} />
                            </button>
                            <div>
                                <div className="ar-eyebrow-row">
                                    <span className="ar-eyebrow-badge">ANALYTICS & PAYROLL LOGS</span>
                                    <span className="ar-policy-note">On-Time: 9:00 – 9:30 AM</span>
                                </div>
                                <h1 className="ar-page-title">All Reports</h1>
                                <p className="ar-page-subtitle">
                                    Attendance punctuality, hours worked, approved leaves & downloadable exports
                                </p>
                            </div>
                        </div>

                        <div className="ar-export-actions">
                            <button
                                type="button"
                                className="ar-icon-action-btn"
                                onClick={handleRefresh}
                                disabled={refreshing}
                                title="Refresh live records"
                                aria-label="Refresh reports"
                            >
                                <RotateCw size={16} className={refreshing ? 'ar-spin' : ''} />
                            </button>
                            <button
                                type="button"
                                className="ar-export-btn excel"
                                onClick={() => handleExport('excel')}
                                disabled={exportingType !== null || filteredRecords.length === 0}
                            >
                                <FileSpreadsheet size={15} />
                                <span>{exportingType === 'excel' ? 'Exporting...' : 'Excel'}</span>
                            </button>
                            <button
                                type="button"
                                className="ar-export-btn pdf"
                                onClick={() => handleExport('pdf')}
                                disabled={exportingType !== null || filteredRecords.length === 0}
                            >
                                <FileText size={15} />
                                <span>{exportingType === 'pdf' ? 'Exporting...' : 'PDF'}</span>
                            </button>
                        </div>
                    </div>

                    {/* Period Switcher + Date / Month Navigator */}
                    <div className="ar-period-toolbar">
                        <div className="ar-segmented-control" role="tablist" aria-label="Report period">
                            <button
                                type="button"
                                role="tab"
                                aria-selected={periodMode === 'day'}
                                className={`ar-seg-btn ${periodMode === 'day' ? 'active' : ''}`}
                                onClick={() => setPeriodMode('day')}
                            >
                                By Date
                            </button>
                            <button
                                type="button"
                                role="tab"
                                aria-selected={periodMode === 'month'}
                                className={`ar-seg-btn ${periodMode === 'month' ? 'active' : ''}`}
                                onClick={() => setPeriodMode('month')}
                            >
                                Monthly
                            </button>
                            <button
                                type="button"
                                role="tab"
                                aria-selected={periodMode === 'all'}
                                className={`ar-seg-btn ${periodMode === 'all' ? 'active' : ''}`}
                                onClick={() => setPeriodMode('all')}
                            >
                                All Records
                            </button>
                        </div>

                        {periodMode === 'day' && (
                            <div className="ar-date-nav-wrap" ref={datePickerRef}>
                                <button
                                    type="button"
                                    className="ar-nav-step-btn"
                                    onClick={() => navigateDay(-1)}
                                    aria-label="Previous Day"
                                >
                                    <ChevronLeft size={16} />
                                </button>
                                <button
                                    type="button"
                                    className="ar-date-trigger-btn"
                                    onClick={() => setShowDatePicker((prev) => !prev)}
                                >
                                    <Calendar size={14} className="ar-amber-icon" />
                                    <span>
                                        {formatWeekdayShort(selectedDate)}, {formatDateLabel(selectedDate)}
                                    </span>
                                </button>
                                <button
                                    type="button"
                                    className="ar-nav-step-btn"
                                    onClick={() => navigateDay(1)}
                                    aria-label="Next Day"
                                >
                                    <ChevronRight size={16} />
                                </button>

                                {showDatePicker && (
                                    <div className="ar-date-popover">
                                        <div className="ar-popover-head">
                                            <span>Jump to Date</span>
                                            <button
                                                type="button"
                                                className="ar-popover-today"
                                                onClick={() => {
                                                    setSelectedDate(getLocalDateStr(new Date()));
                                                    setShowDatePicker(false);
                                                }}
                                            >
                                                Today
                                            </button>
                                        </div>
                                        <input
                                            type="date"
                                            value={selectedDate}
                                            onChange={(e) => {
                                                if (e.target.value) {
                                                    setSelectedDate(e.target.value);
                                                    setShowDatePicker(false);
                                                }
                                            }}
                                            className="ar-native-date-input"
                                        />
                                        {availableDates.length > 0 && (
                                            <div className="ar-recent-dates-block">
                                                <span className="ar-recent-dates-label">Recent Logs in DB</span>
                                                <div className="ar-recent-dates-grid">
                                                    {availableDates.slice(0, 8).map((dt) => (
                                                        <button
                                                            key={dt}
                                                            type="button"
                                                            className={`ar-recent-date-chip ${dt === selectedDate ? 'active' : ''}`}
                                                            onClick={() => {
                                                                setSelectedDate(dt);
                                                                setShowDatePicker(false);
                                                            }}
                                                        >
                                                            {formatDateLabel(dt).replace(`, ${dt.slice(0, 4)}`, '')}
                                                        </button>
                                                    ))}
                                                </div>
                                            </div>
                                        )}
                                    </div>
                                )}
                            </div>
                        )}

                        {periodMode === 'month' && (
                            <div className="ar-date-nav-wrap">
                                <button
                                    type="button"
                                    className="ar-nav-step-btn"
                                    onClick={() => navigateMonth(-1)}
                                    aria-label="Previous Month"
                                >
                                    <ChevronLeft size={16} />
                                </button>
                                <label className="ar-date-trigger-btn ar-month-label">
                                    <Calendar size={14} className="ar-amber-icon" />
                                    <span>{monthLabel}</span>
                                    <input
                                        type="month"
                                        value={selectedMonth}
                                        onChange={(e) => e.target.value && setSelectedMonth(e.target.value)}
                                        className="ar-hidden-month-input"
                                        aria-label="Choose month"
                                    />
                                </label>
                                <button
                                    type="button"
                                    className="ar-nav-step-btn"
                                    onClick={() => navigateMonth(1)}
                                    aria-label="Next Month"
                                >
                                    <ChevronRight size={16} />
                                </button>
                            </div>
                        )}

                        {periodMode === 'all' && (
                            <div className="ar-all-span-badge">
                                <Users size={14} />
                                <span>{availableDates.length} recorded days • Full history</span>
                            </div>
                        )}
                    </div>
                </header>

                {/* 2. Executive KPI Cards */}
                <section className="ar-kpi-grid" aria-label="Attendance summary metrics">
                    <div className="ar-kpi-card">
                        <div className="ar-kpi-icon emerald">
                            <UserCheck size={18} />
                        </div>
                        <div className="ar-kpi-content">
                            <span className="ar-kpi-label">
                                {periodMode === 'day' ? 'Present Staff' : 'Recorded Shifts'}
                            </span>
                            <div className="ar-kpi-val-row">
                                <strong className="ar-kpi-value">{kpiMetrics.presentCount}</strong>
                                {periodMode === 'day' && kpiMetrics.scopedRosterTotal > 0 ? (
                                    <span className="ar-kpi-subbadge emerald">
                                        {kpiMetrics.attendanceRate}% of {kpiMetrics.scopedRosterTotal}
                                    </span>
                                ) : (
                                    <span className="ar-kpi-subbadge neutral">
                                        {kpiMetrics.uniqueActiveStaff} staff
                                    </span>
                                )}
                            </div>
                        </div>
                    </div>

                    <div className="ar-kpi-card">
                        <div className="ar-kpi-icon blue">
                            <Clock size={18} />
                        </div>
                        <div className="ar-kpi-content">
                            <span className="ar-kpi-label">Punctuality</span>
                            <div className="ar-kpi-val-row">
                                <strong className="ar-kpi-value">{kpiMetrics.punctualityRate}%</strong>
                                <span className={`ar-kpi-subbadge ${kpiMetrics.lateCount > 0 ? 'amber' : 'emerald'}`}>
                                    {kpiMetrics.onTimeCount} on time • {kpiMetrics.lateCount} late
                                </span>
                            </div>
                        </div>
                    </div>

                    <div className="ar-kpi-card">
                        <div className="ar-kpi-icon indigo">
                            <Timer size={18} />
                        </div>
                        <div className="ar-kpi-content">
                            <span className="ar-kpi-label">Hours Logged</span>
                            <div className="ar-kpi-val-row">
                                <strong className="ar-kpi-value">{formatDecimalHours(kpiMetrics.totalHours)}</strong>
                                <span className="ar-kpi-subbadge neutral">
                                    Avg {formatDecimalHours(kpiMetrics.avgHours)}
                                </span>
                            </div>
                        </div>
                    </div>

                    <div className="ar-kpi-card">
                        <div className={`ar-kpi-icon ${periodMode === 'day' ? 'rose' : 'amber'}`}>
                            {periodMode === 'day' ? <UserX size={18} /> : <CheckCircle2 size={18} />}
                        </div>
                        <div className="ar-kpi-content">
                            <span className="ar-kpi-label">
                                {periodMode === 'day' ? 'Leave & Absent' : 'Shift Completion'}
                            </span>
                            <div className="ar-kpi-val-row">
                                {periodMode === 'day' ? (
                                    <>
                                        <strong className="ar-kpi-value">{kpiMetrics.leaveCount + kpiMetrics.absentCount}</strong>
                                        <span className="ar-kpi-subbadge rose">
                                            {kpiMetrics.leaveCount} leave • {kpiMetrics.absentCount} absent
                                        </span>
                                    </>
                                ) : (
                                    <>
                                        <strong className="ar-kpi-value">{kpiMetrics.completedCount}</strong>
                                        <span className="ar-kpi-subbadge amber">
                                            {kpiMetrics.workingCount} active now
                                        </span>
                                    </>
                                )}
                            </div>
                        </div>
                    </div>
                </section>

                {/* 3. Visual Attendance Distribution Bar */}
                <section className="ar-distribution-card" aria-label="Attendance distribution breakdown">
                    <div className="ar-dist-header">
                        <span className="ar-dist-title">Workforce Status Distribution</span>
                        <span className="ar-dist-caption">
                            {filteredRecords.length} shown {teamFilter !== 'all' ? `in ${teamFilter}` : ''}
                        </span>
                    </div>
                    <div className="ar-progress-track">
                        <div
                            className="ar-progress-seg ontime"
                            style={{ width: `${(kpiMetrics.onTimeCount / breakdownTotal) * 100}%` }}
                            title={`On Time: ${kpiMetrics.onTimeCount}`}
                        />
                        <div
                            className="ar-progress-seg late"
                            style={{ width: `${(kpiMetrics.lateCount / breakdownTotal) * 100}%` }}
                            title={`Late Check-In: ${kpiMetrics.lateCount}`}
                        />
                        {periodMode === 'day' && (
                            <>
                                <div
                                    className="ar-progress-seg leave"
                                    style={{ width: `${(kpiMetrics.leaveCount / breakdownTotal) * 100}%` }}
                                    title={`Approved Leave: ${kpiMetrics.leaveCount}`}
                                />
                                <div
                                    className="ar-progress-seg absent"
                                    style={{ width: `${(kpiMetrics.absentCount / breakdownTotal) * 100}%` }}
                                    title={`Absent: ${kpiMetrics.absentCount}`}
                                />
                            </>
                        )}
                    </div>
                    <div className="ar-dist-legend">
                        <span className="ar-legend-item">
                            <i className="ar-dot ontime" /> On Time ({kpiMetrics.onTimeCount})
                        </span>
                        <span className="ar-legend-item">
                            <i className="ar-dot late" /> Late ({kpiMetrics.lateCount})
                        </span>
                        {periodMode === 'day' && (
                            <>
                                <span className="ar-legend-item">
                                    <i className="ar-dot leave" /> Approved Leave ({kpiMetrics.leaveCount})
                                </span>
                                <span className="ar-legend-item">
                                    <i className="ar-dot absent" /> Absent ({kpiMetrics.absentCount})
                                </span>
                            </>
                        )}
                    </div>
                </section>

                {/* 4. Filter & Search Toolbar */}
                <section className="ar-filter-card" aria-label="Filter report records">
                    <div className="ar-filter-top-row">
                        <div className="ar-search-pill">
                            <Search size={16} className="ar-search-icon" />
                            <input
                                type="text"
                                placeholder="Search by employee name, ID, role or team..."
                                value={searchQuery}
                                onChange={(e) => setSearchQuery(e.target.value)}
                                className="ar-search-input"
                            />
                            {searchQuery && (
                                <button
                                    type="button"
                                    className="ar-clear-search-btn"
                                    onClick={() => setSearchQuery('')}
                                    aria-label="Clear search"
                                >
                                    <X size={14} />
                                </button>
                            )}
                        </div>

                        <div className="ar-select-group">
                            <div className="ar-team-select-wrap">
                                <Briefcase size={14} className="ar-select-icon" />
                                <select
                                    value={teamFilter}
                                    onChange={(e) => setTeamFilter(e.target.value)}
                                    className="ar-team-select"
                                    aria-label="Filter by department or team"
                                >
                                    <option value="all">All Teams ({teamOptions.length})</option>
                                    {teamOptions.map((tm) => (
                                        <option key={tm} value={tm}>{tm}</option>
                                    ))}
                                </select>
                            </div>

                            {periodMode === 'day' && (
                                <button
                                    type="button"
                                    className={`ar-toggle-absent-btn ${includeNonPresent ? 'active' : ''}`}
                                    onClick={() => setIncludeNonPresent((prev) => !prev)}
                                >
                                    <span>Leave &amp; Absent</span>
                                </button>
                            )}
                        </div>
                    </div>

                    <div className="ar-status-chips-row">
                        {[
                            { id: 'all', label: 'All' },
                            { id: 'on_time', label: 'On Time' },
                            { id: 'late', label: 'Late' },
                            { id: 'working', label: 'Working' },
                            { id: 'completed', label: 'Completed' },
                            ...(periodMode === 'day'
                                ? [
                                    { id: 'leave', label: 'On Leave' },
                                    { id: 'absent', label: 'Absent' },
                                ]
                                : []),
                        ].map((chip) => (
                            <button
                                key={chip.id}
                                type="button"
                                className={`ar-filter-chip ${statusFilter === chip.id ? 'active' : ''}`}
                                onClick={() => setStatusFilter(chip.id)}
                            >
                                {chip.label}
                            </button>
                        ))}
                    </div>
                </section>

                {/* 5. Records View (Desktop Table + Mobile Cards) */}
                {loading ? (
                    <div className="ar-state-box">
                        <div className="ar-spinner" />
                        <p>Loading attendance & punctuality analytics...</p>
                    </div>
                ) : filteredRecords.length === 0 ? (
                    <div className="ar-state-box">
                        <AlertCircle size={34} className="ar-empty-icon" />
                        <h3>No report rows match these filters</h3>
                        <p>Try switching to Monthly / All Records or resetting your team and status filters.</p>
                        {(searchQuery || teamFilter !== 'all' || statusFilter !== 'all') && (
                            <button
                                type="button"
                                className="ar-reset-btn"
                                onClick={() => {
                                    setSearchQuery('');
                                    setTeamFilter('all');
                                    setStatusFilter('all');
                                }}
                            >
                                Reset All Filters
                            </button>
                        )}
                    </div>
                ) : (
                    <>
                        {/* Desktop & Tablet Table */}
                        <div className="ar-table-card">
                            <div className="ar-table-responsive">
                                <table className="ar-table">
                                    <thead>
                                        <tr>
                                            <th>
                                                <button type="button" className="ar-th-sort-btn" onClick={() => handleSort('name')}>
                                                    <span>Employee</span>
                                                    {renderSortIcon('name')}
                                                </button>
                                            </th>
                                            <th>
                                                <button type="button" className="ar-th-sort-btn" onClick={() => handleSort('date')}>
                                                    <span>Date</span>
                                                    {renderSortIcon('date')}
                                                </button>
                                            </th>
                                            <th>
                                                <button type="button" className="ar-th-sort-btn" onClick={() => handleSort('check_in')}>
                                                    <span>Check In</span>
                                                    {renderSortIcon('check_in')}
                                                </button>
                                            </th>
                                            <th>Check Out</th>
                                            <th>
                                                <button type="button" className="ar-th-sort-btn" onClick={() => handleSort('hours')}>
                                                    <span>Hours</span>
                                                    {renderSortIcon('hours')}
                                                </button>
                                            </th>
                                            <th>
                                                <button type="button" className="ar-th-sort-btn" onClick={() => handleSort('status')}>
                                                    <span>Status</span>
                                                    {renderSortIcon('status')}
                                                </button>
                                            </th>
                                            <th className="ar-th-right">Profile Stats</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {paginatedRecords.map((row) => (
                                            <tr
                                                key={`${row.emp_uuid}-${row.date}-${row.id}`}
                                                className="ar-table-row"
                                                onClick={() => row.emp_uuid && navigate(`/admin/result/${row.emp_uuid}`)}
                                            >
                                                <td>
                                                    <div className="ar-emp-cell">
                                                        {row.avatar_url ? (
                                                            <img src={row.avatar_url} alt={row.name} className="ar-avatar-img" />
                                                        ) : (
                                                            <div className="ar-avatar-fallback">{getInitials(row.name)}</div>
                                                        )}
                                                        <div className="ar-emp-meta">
                                                            <span className="ar-emp-name">{row.name}</span>
                                                            <div className="ar-emp-subline">
                                                                <span className="ar-id-code">{row.employee_id}</span>
                                                                <span className="ar-team-tag">{row.team}</span>
                                                            </div>
                                                        </div>
                                                    </div>
                                                </td>
                                                <td className="ar-date-cell">{formatDateLabel(row.date)}</td>
                                                <td>
                                                    <div className="ar-time-stack">
                                                        <span className="ar-time-main">{formatTimeShort(row.check_in_time)}</span>
                                                        {row.check_in_time && (
                                                            <span className={`ar-punctuality-mini ${row.isLate ? 'late' : 'ontime'}`}>
                                                                {row.isLate ? `Late ${formatLateMinutes(row.late_minutes)}` : 'On Time'}
                                                            </span>
                                                        )}
                                                    </div>
                                                </td>
                                                <td>
                                                    <div className="ar-time-stack">
                                                        <span className="ar-time-main">{formatTimeShort(row.check_out_time)}</span>
                                                        {row.auto_checked_out && (
                                                            <span className="ar-auto-tag">Auto 6 PM</span>
                                                        )}
                                                    </div>
                                                </td>
                                                <td>
                                                    <span className="ar-hours-mono">
                                                        {row.isLeave || row.isAbsent ? '—' : formatDecimalHours(row.total_hours)}
                                                    </span>
                                                </td>
                                                <td>{renderStatusBadge(row)}</td>
                                                <td className="ar-td-right" onClick={(e) => e.stopPropagation()}>
                                                    <button
                                                        type="button"
                                                        className="ar-row-view-btn"
                                                        onClick={() => row.emp_uuid && navigate(`/admin/result/${row.emp_uuid}`)}
                                                        title={`View full performance stats for ${row.name}`}
                                                    >
                                                        <span>Details</span>
                                                        <ExternalLink size={13} />
                                                    </button>
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        </div>

                        {/* Mobile Card Stack (Zero Horizontal Overflow) */}
                        <div className="ar-mobile-cards">
                            {paginatedRecords.map((row) => (
                                <article
                                    key={`mob-${row.emp_uuid}-${row.date}-${row.id}`}
                                    className="ar-mobile-card"
                                    onClick={() => row.emp_uuid && navigate(`/admin/result/${row.emp_uuid}`)}
                                >
                                    <div className="ar-mob-card-top">
                                        <div className="ar-emp-cell">
                                            {row.avatar_url ? (
                                                <img src={row.avatar_url} alt={row.name} className="ar-avatar-img" />
                                            ) : (
                                                <div className="ar-avatar-fallback">{getInitials(row.name)}</div>
                                            )}
                                            <div className="ar-emp-meta">
                                                <span className="ar-emp-name">{row.name}</span>
                                                <div className="ar-emp-subline">
                                                    <span className="ar-id-code">{row.employee_id}</span>
                                                    <span className="ar-team-tag">{row.team}</span>
                                                </div>
                                            </div>
                                        </div>
                                        {renderStatusBadge(row)}
                                    </div>

                                    <div className="ar-mob-metrics-row">
                                        <div className="ar-mob-metric">
                                            <span className="ar-mob-label">Check In</span>
                                            <strong className="ar-mob-val">{formatTimeShort(row.check_in_time)}</strong>
                                            {row.check_in_time && (
                                                <span className={`ar-punctuality-mini ${row.isLate ? 'late' : 'ontime'}`}>
                                                    {row.isLate ? `Late ${formatLateMinutes(row.late_minutes)}` : 'On Time'}
                                                </span>
                                            )}
                                        </div>
                                        <div className="ar-mob-metric">
                                            <span className="ar-mob-label">Check Out</span>
                                            <strong className="ar-mob-val">{formatTimeShort(row.check_out_time)}</strong>
                                            {row.auto_checked_out && <span className="ar-auto-tag">Auto 6 PM</span>}
                                        </div>
                                        <div className="ar-mob-metric">
                                            <span className="ar-mob-label">Total Hours</span>
                                            <strong className="ar-mob-val ar-hours-mono">
                                                {row.isLeave || row.isAbsent ? '—' : formatDecimalHours(row.total_hours)}
                                            </strong>
                                        </div>
                                    </div>

                                    <div className="ar-mob-card-foot">
                                        <span className="ar-mob-date">
                                            <Calendar size={12} />
                                            {formatDateLabel(row.date)}
                                        </span>
                                        <span className="ar-mob-link">
                                            Performance Stats <ChevronRight size={13} />
                                        </span>
                                    </div>
                                </article>
                            ))}
                        </div>

                        {/* Pagination Bar */}
                        {totalPages > 1 && (
                            <nav className="ar-pagination-bar" aria-label="Report pages">
                                <span className="ar-page-info">
                                    Showing {(safePage - 1) * PAGE_SIZE + 1}–{Math.min(safePage * PAGE_SIZE, filteredRecords.length)} of {filteredRecords.length}
                                </span>
                                <div className="ar-page-btns">
                                    <button
                                        type="button"
                                        className="ar-page-btn"
                                        disabled={safePage <= 1}
                                        onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                                    >
                                        <ChevronLeft size={15} />
                                        <span>Prev</span>
                                    </button>
                                    <span className="ar-page-num-pill">
                                        {safePage} / {totalPages}
                                    </span>
                                    <button
                                        type="button"
                                        className="ar-page-btn"
                                        disabled={safePage >= totalPages}
                                        onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                                    >
                                        <span>Next</span>
                                        <ChevronRight size={15} />
                                    </button>
                                </div>
                            </nav>
                        )}
                    </>
                )}
            </div>
        </Layout>
    );
}
