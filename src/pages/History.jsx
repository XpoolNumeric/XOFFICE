import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Layout from '../components/Layout';
import { supabase } from '../lib/supabase';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import {
    Calendar,
    ChevronLeft,
    ChevronRight,
    Clock,
    CheckCircle2,
    AlertCircle,
    Laptop,
    Building2,
    Search,
    FileSpreadsheet,
    FileText,
    X,
    CalendarCheck,
    Timer,
    UserX
} from 'lucide-react';
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, Cell } from 'recharts';
import { aggregateAttendanceByDate } from '../utils/attendance';
import { resolveRecordPunctuality } from '../utils/attendancePolicy';
import { isNetworkPaused, logUnexpectedError, onNetworkRecovered } from '../utils/networkGuard';
import {
    autoCheckoutExpiredAttendance,
    getAttendanceRecordDateStr,
    getLocalDateStr,
    resolveRecordWithSixPmAutoCheckout,
} from '../services/autoCheckoutService';
import './History.css';

const renderAutoTable = (targetDoc, options, autoTableFn) => {
    if (typeof autoTableFn === 'function') return autoTableFn(targetDoc, options);
    if (autoTableFn && typeof autoTableFn.default === 'function') return autoTableFn.default(targetDoc, options);
    if (typeof targetDoc.autoTable === 'function') return targetDoc.autoTable(options);
    throw new Error('autoTable library function is not loaded');
};

const formatStatementDate = (dateKey) => {
    if (!dateKey) return '-';
    const clean = String(dateKey).split('T')[0].trim();
    const parts = clean.split('-');
    if (parts.length !== 3) return clean;
    return `${parts[2]}-${parts[1]}-${parts[0]}`;
};

const WEEKDAY_NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

const STATUS_FILTERS = [
    { id: 'all', label: 'All' },
    { id: 'completed', label: 'Completed' },
    { id: 'on_time', label: 'On-Time' },
    { id: 'late', label: 'Late' },
    { id: 'working', label: 'Working' },
    { id: 'wfh', label: 'WFH' },
    { id: 'leave', label: 'Leave' },
    { id: 'absent', label: 'Absent' },
];

const parseLocalDateKey = (dateStr) => {
    if (!dateStr) return null;
    const clean = String(dateStr).split('T')[0].trim();
    const parts = clean.split('-');
    if (parts.length !== 3) return null;
    const [y, m, d] = parts.map(Number);
    if (!y || !m || !d) return null;
    const parsed = new Date(y, m - 1, d);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
};

const formatCleanDuration = (decimalHours) => {
    if (decimalHours === null || decimalHours === undefined || Number.isNaN(Number(decimalHours))) {
        return '0h 00m';
    }
    const totalMinutes = Math.max(0, Math.round(Number(decimalHours) * 60));
    const hours = Math.floor(totalMinutes / 60);
    const minutes = totalMinutes % 60;
    return `${hours}h ${String(minutes).padStart(2, '0')}m`;
};

const formatTimeShort = (ts) => {
    if (!ts) return '--:--';
    const d = new Date(ts);
    if (Number.isNaN(d.getTime())) return '--:--';
    return d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true });
};

const getRecordStatusInfo = (record) => {
    const rawStatus = (record?.status || '').toLowerCase();
    const hasOut = Boolean(record?.check_out_time || record?.check_out);
    if (rawStatus === 'absent') return { key: 'absent', label: 'Absent' };
    if (rawStatus === 'leave') return { key: 'leave', label: 'On Leave' };
    if (rawStatus === 'completed' || hasOut) return { key: 'completed', label: 'Completed' };
    if (resolveRecordPunctuality(record).isLate) return { key: 'working', label: 'Working' };
    if (rawStatus === 'working' || record?.check_in_time || record?.check_in) return { key: 'working', label: 'Working' };
    return { key: 'completed', label: rawStatus || 'Logged' };
};

const getRecordSourceLabel = (record) => {
    const rawStatus = (record?.status || '').toLowerCase();
    if (rawStatus === 'absent') return 'No Check-In';
    if (rawStatus === 'leave') return record?.leave_type || 'Approved Leave';
    if (record?.source === 'GPS_AUTO' || record?.scan_method === 'GPS_AUTO') return 'GPS Auto';
    if (record?.scan_method === 'qr') return 'QR Scan';
    if (record?.scan_method === 'manual') return 'Manual';
    if (record?.scan_method === 'timer') return 'Timer';
    if (record?.attendance_type === 'wfh') return 'WFH Log';
    return 'Shift Log';
};

const getRecordModeInfo = (record) => {
    const rawStatus = (record?.status || '').toLowerCase();
    if (rawStatus === 'absent') return { label: 'Absent', className: 'absent', icon: 'absent' };
    if (rawStatus === 'leave') return { label: 'Leave', className: 'leave', icon: 'leave' };
    if (record?.attendance_type === 'wfh') return { label: 'WFH', className: 'wfh', icon: 'wfh' };
    return { label: 'Office', className: '', icon: 'office' };
};

export default function History() {
    const { user, loading: authLoading } = useAuth();
    const { success, error, warning } = useToast();

    const [history, setHistory] = useState([]);
    const [allLeaves, setAllLeaves] = useState([]);
    const [employeeJoinedDate, setEmployeeJoinedDate] = useState(null);
    const [loading, setLoading] = useState(true);
    const [exporting, setExporting] = useState(false);
    const [exportFormat, setExportFormat] = useState(null); // 'excel' | 'pdf' | null
    const [statementPeriod, setStatementPeriod] = useState('thisMonth'); // 'thisMonth' | 'lastMonth' | 'custom'
    const [customStartDate, setCustomStartDate] = useState(() => {
        const now = new Date();
        return getLocalDateStr(new Date(now.getFullYear(), now.getMonth(), 1));
    });
    const [customEndDate, setCustomEndDate] = useState(() => getLocalDateStr(new Date()));

    // Chart / Period State
    const [view, setView] = useState('weekly'); // 'daily' | 'weekly' | 'monthly'
    const [selectedDate, setSelectedDate] = useState(() => new Date());
    const [showCalendar, setShowCalendar] = useState(false);
    const chartScrollRef = useRef(null);

    // Logbook Filters
    const [logScope, setLogScope] = useState('month'); // 'month' | 'all'
    const [logStatusFilter, setLogStatusFilter] = useState('all');
    const [logSearchQuery, setLogSearchQuery] = useState('');

    // Shift Detail Modal State
    const [detailModalDay, setDetailModalDay] = useState(null);

    const fetchHistory = async (isInitial = false) => {
        if (!user?.id || isNetworkPaused()) {
            if (!authLoading) setLoading(false);
            return;
        }
        if (isInitial) setLoading(true);
        try {
            await autoCheckoutExpiredAttendance({ employeeId: user.id, isAdmin: user.role === 'admin' });

            const [attRes, leaveRes, empRes] = await Promise.all([
                supabase
                    .from('attendance')
                    .select('*')
                    .eq('employee_id', user.id)
                    .order('date', { ascending: false }),
                supabase
                    .from('leaves')
                    .select('id, start_date, end_date, leave_type, status, reason')
                    .eq('employee_id', user.id),
                supabase
                    .from('employees')
                    .select('created_at')
                    .eq('id', user.id)
                    .maybeSingle(),
            ]);

            if (attRes.error) throw attRes.error;

            const resolvedList = (attRes.data || []).map((row) => resolveRecordWithSixPmAutoCheckout(row));
            const aggregatedList = aggregateAttendanceByDate(resolvedList);
            aggregatedList.sort((a, b) => {
                const da = getAttendanceRecordDateStr(a) || '';
                const db = getAttendanceRecordDateStr(b) || '';
                return db.localeCompare(da);
            });
            setHistory(aggregatedList);
            if (!leaveRes.error) {
                setAllLeaves(leaveRes.data || []);
            }
            if (!empRes?.error && empRes?.data?.created_at) {
                const createdParsed = new Date(empRes.data.created_at);
                if (!Number.isNaN(createdParsed.getTime())) {
                    setEmployeeJoinedDate(getLocalDateStr(createdParsed));
                }
            }
        } catch (err) {
            logUnexpectedError('Error fetching history:', err);
            if (!isNetworkPaused()) {
                error('Failed to load attendance history: ' + (err.message || 'Unknown error'));
            }
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        if (user?.id) {
            fetchHistory(true);

            const channel = supabase
                .channel(`employee_history_${user.id}`)
                .on(
                    'postgres_changes',
                    {
                        event: '*',
                        schema: 'public',
                        table: 'attendance',
                        filter: `employee_id=eq.${user.id}`,
                    },
                    () => {
                        fetchHistory(false);
                    }
                )
                .on(
                    'postgres_changes',
                    {
                        event: '*',
                        schema: 'public',
                        table: 'leaves',
                        filter: `employee_id=eq.${user.id}`,
                    },
                    () => {
                        fetchHistory(false);
                    }
                )
                .subscribe();

            const unsubRecover = onNetworkRecovered(() => {
                fetchHistory(false);
            });

            return () => {
                supabase.removeChannel(channel);
                unsubRecover();
            };
        } else if (!authLoading) {
            setLoading(false);
        }
    }, [user?.id, authLoading]);

    useEffect(() => {
        if (view === 'daily' && chartScrollRef.current) {
            setTimeout(() => {
                if (chartScrollRef.current) {
                    const maxScroll = chartScrollRef.current.scrollWidth - chartScrollRef.current.clientWidth;
                    if (maxScroll > 0) {
                        chartScrollRef.current.scrollLeft = Math.round((maxScroll * 8.5) / 24);
                    }
                }
            }, 100);
        }
    }, [view, selectedDate]);

    // Map records by YYYY-MM-DD for fast calendar & spotlight lookup
    const rawRecordsByDate = useMemo(() => {
        const map = {};
        history.forEach((rec) => {
            const key = getAttendanceRecordDateStr(rec) || (rec.date || '').split('T')[0];
            if (key) map[key] = rec;
        });
        return map;
    }, [history]);

    // Map approved leaves AND non-approved leaves separately by YYYY-MM-DD
    const { leaveMapByDate, unapprovedLeaveByDate } = useMemo(() => {
        const approvedMap = {};
        const otherMap = {};
        allLeaves.forEach((lv) => {
            const start = parseLocalDateKey(lv.start_date);
            const end = parseLocalDateKey(lv.end_date || lv.start_date);
            if (!start || !end) return;
            const isApproved = String(lv.status || '').toLowerCase() === 'approved';
            const cur = new Date(start);
            let guard = 0;
            while (cur <= end && guard < 90) {
                const key = getLocalDateStr(cur);
                if (isApproved) {
                    approvedMap[key] = lv;
                } else if (!approvedMap[key]) {
                    otherMap[key] = lv;
                }
                cur.setDate(cur.getDate() + 1);
                guard++;
            }
        });
        return { leaveMapByDate: approvedMap, unapprovedLeaveByDate: otherMap };
    }, [allLeaves]);

    // Earliest date employee tracking begins (earliest attendance, approved leave, or employee creation date)
    const effectiveTrackingStart = useMemo(() => {
        const candidates = [];
        history.forEach((rec) => {
            const k = getAttendanceRecordDateStr(rec) || (rec.date || '').split('T')[0];
            if (k && /^\d{4}-\d{2}-\d{2}$/.test(k)) candidates.push(k);
        });
        Object.keys(leaveMapByDate).forEach((k) => {
            if (k && /^\d{4}-\d{2}-\d{2}$/.test(k)) candidates.push(k);
        });
        if (employeeJoinedDate && /^\d{4}-\d{2}-\d{2}$/.test(employeeJoinedDate)) {
            candidates.push(employeeJoinedDate);
        }
        if (candidates.length === 0) return null;
        candidates.sort();
        return candidates[0];
    }, [history, leaveMapByDate, employeeJoinedDate]);

    // Unified Attendance Timeline:
    // 1. Checked-in / worked attendance row -> Present (On Time <= 09:30 AM, Late > 09:30 AM)
    // 2. Approved leave (even if an empty 'absent' placeholder exists) -> Approved Leave
    // 3. No attendance & no approved leave on Mon-Sat since tracking start (past days, or today after 6 PM) -> Absent
    const { recordsByDate, unifiedHistory } = useMemo(() => {
        const now = new Date();
        const todayStr = getLocalDateStr(now);
        const isPastSixPmToday = now.getHours() >= 18;
        const resolvedMap = {};

        Object.entries(rawRecordsByDate).forEach(([dateKey, rec]) => {
            const hasWorked = Boolean(rec.check_in_time || rec.check_in || parseFloat(rec.total_hours || 0) > 0);
            const approvedLv = leaveMapByDate[dateKey];

            if (!hasWorked && rec.status === 'absent' && approvedLv) {
                resolvedMap[dateKey] = {
                    ...rec,
                    status: 'leave',
                    leave_type: approvedLv.leave_type || 'Approved Leave',
                    notes: approvedLv.reason || `Approved ${approvedLv.leave_type || 'Leave'}`,
                    late_minutes: 0,
                };
            } else {
                resolvedMap[dateKey] = rec;
            }
        });

        // Add any approved leave days lacking attendance rows
        Object.entries(leaveMapByDate).forEach(([dateKey, lv]) => {
            if (!resolvedMap[dateKey]) {
                resolvedMap[dateKey] = {
                    id: `leave-${dateKey}`,
                    date: dateKey,
                    attendance_date: dateKey,
                    status: 'leave',
                    leave_type: lv.leave_type || 'Approved Leave',
                    notes: lv.reason || `Approved ${lv.leave_type || 'Leave'}`,
                    total_hours: 0,
                    late_minutes: 0,
                    scan_method: 'leave',
                    isSyntheticLeave: true,
                };
            }
        });

        // Infer Absent on tracked working days (Mon-Sat) with neither attendance nor approved leave
        if (effectiveTrackingStart) {
            const startObj = parseLocalDateKey(effectiveTrackingStart);
            const endObj = parseLocalDateKey(todayStr);
            if (startObj && endObj && startObj <= endObj) {
                const diffDays = Math.round((endObj - startObj) / 86400000);
                // Guard window to recent 366 days to stay fast even on old accounts
                const cur = diffDays > 366 ? new Date(endObj.getFullYear(), endObj.getMonth(), endObj.getDate() - 366) : new Date(startObj);
                while (cur <= endObj) {
                    const key = getLocalDateStr(cur);
                    const isSunday = cur.getDay() === 0;
                    const isDayClosed = key < todayStr || (key === todayStr && isPastSixPmToday);
                    if (isDayClosed && !isSunday && !resolvedMap[key]) {
                        const unapprovedLv = unapprovedLeaveByDate[key];
                        resolvedMap[key] = {
                            id: `absent-${key}`,
                            date: key,
                            attendance_date: key,
                            status: 'absent',
                            notes: unapprovedLv
                                ? `Leave status: ${unapprovedLv.status} (no attendance — counted as Absent)`
                                : 'No attendance check-in and no approved leave',
                            total_hours: 0,
                            late_minutes: 0,
                            scan_method: 'absent',
                            isSyntheticAbsent: true,
                        };
                    }
                    cur.setDate(cur.getDate() + 1);
                }
            }
        }

        const list = Object.values(resolvedMap).sort((a, b) => {
            const da = getAttendanceRecordDateStr(a) || (a.date || '').split('T')[0];
            const db = getAttendanceRecordDateStr(b) || (b.date || '').split('T')[0];
            return db.localeCompare(da);
        });

        return { recordsByDate: resolvedMap, unifiedHistory: list };
    }, [rawRecordsByDate, leaveMapByDate, unapprovedLeaveByDate, effectiveTrackingStart]);

    // Active Month Summary Metrics (based on selectedDate's month/year)
    const activeMonthSummary = useMemo(() => {
        const targetYear = selectedDate.getFullYear();
        const targetMonth = selectedDate.getMonth();
        const monthPrefix = `${targetYear}-${String(targetMonth + 1).padStart(2, '0')}`;

        let workedHours = 0;
        let presentDays = 0;
        let onTimeDays = 0;
        let lateDays = 0;
        let officeDays = 0;
        let wfhDays = 0;
        let absentDays = 0;
        let approvedLeaveDays = 0;

        unifiedHistory.forEach((rec) => {
            const key = getAttendanceRecordDateStr(rec) || (rec.date || '').split('T')[0];
            if (!key.startsWith(monthPrefix)) return;

            const hrs = parseFloat(rec.total_hours || 0);
            if (rec.status === 'absent') {
                absentDays++;
                return;
            }
            if (rec.status === 'leave') {
                approvedLeaveDays++;
                return;
            }

            if (rec.check_in_time || rec.check_in || hrs > 0) {
                presentDays++;
                workedHours += hrs;

                if (resolveRecordPunctuality(rec).isLate) {
                    lateDays++;
                } else {
                    onTimeDays++;
                }

                if (rec.attendance_type === 'wfh') {
                    wfhDays++;
                } else {
                    officeDays++;
                }
            }
        });

        const avgDailyHours = presentDays > 0 ? workedHours / presentDays : 0;
        const punctualityPct = presentDays > 0 ? Math.round((onTimeDays / presentDays) * 100) : 0;

        return {
            monthPrefix,
            monthTitle: selectedDate.toLocaleDateString('en-US', { month: 'short', year: 'numeric' }),
            workedHours,
            presentDays,
            avgDailyHours,
            onTimeDays,
            lateDays,
            punctualityPct,
            officeDays,
            wfhDays,
            absentDays,
            approvedLeaveDays,
        };
    }, [unifiedHistory, selectedDate]);

    // Monthly Calendar Grid Data (Monday-first standard office week)
    const calendarCells = useMemo(() => {
        const year = selectedDate.getFullYear();
        const month = selectedDate.getMonth();
        const firstDay = new Date(year, month, 1);
        const daysInMonth = new Date(year, month + 1, 0).getDate();
        // Monday = 0 ... Sunday = 6
        const leadingBlanks = (firstDay.getDay() + 6) % 7;
        const todayStr = getLocalDateStr(new Date());
        const selectedKey = getLocalDateStr(selectedDate);

        const cells = [];
        for (let i = 0; i < leadingBlanks; i++) {
            cells.push({ type: 'empty', key: `blank-${i}` });
        }

        for (let day = 1; day <= daysInMonth; day++) {
            const d = new Date(year, month, day);
            const dateKey = getLocalDateStr(d);
            const rec = recordsByDate[dateKey] || null;
            const lv = leaveMapByDate[dateKey] || null;

            let visualState = 'off';
            if (rec) {
                if (rec.status === 'absent') visualState = 'absent';
                else if (rec.status === 'leave') visualState = 'leave';
                else if (rec.attendance_type === 'wfh') visualState = 'wfh';
                else if (resolveRecordPunctuality(rec).isLate) visualState = 'late';
                else if (getRecordStatusInfo(rec).key === 'working') visualState = 'working';
                else visualState = 'completed';
            } else if (lv) {
                visualState = 'leave';
            }

            cells.push({
                type: 'day',
                key: dateKey,
                day,
                dateObj: d,
                dateKey,
                record: rec,
                leave: lv,
                visualState,
                isToday: dateKey === todayStr,
                isSelected: dateKey === selectedKey,
            });
        }

        return cells;
    }, [selectedDate, recordsByDate, leaveMapByDate]);

    // Selected Day Spotlight Record
    const selectedDayKey = getLocalDateStr(selectedDate);
    const selectedDayRecord = recordsByDate[selectedDayKey] || null;
    const selectedDayLeave = leaveMapByDate[selectedDayKey] || null;
    const selectedDayUnapprovedLeave = unapprovedLeaveByDate[selectedDayKey] || null;

    // Hours Timeline Chart Data (Daily 24h / Weekly 7d / Monthly 6m)
    const chartData = useMemo(() => {
        const processed = [];

        if (view === 'daily') {
            const dateStr = getLocalDateStr(selectedDate);
            const record = recordsByDate[dateStr] || null;

            let checkInDate = null;
            let checkOutDate = null;
            if (record?.check_in_time || record?.check_in) {
                checkInDate = new Date(record.check_in_time || record.check_in);
            }
            if (record?.check_out_time || record?.check_out) {
                checkOutDate = new Date(record.check_out_time || record.check_out);
            } else if (checkInDate && dateStr === getLocalDateStr(new Date())) {
                checkOutDate = new Date();
            }

            for (let h = 0; h < 24; h++) {
                const slotStart = new Date(selectedDate);
                slotStart.setHours(h, 0, 0, 0);
                const slotEnd = new Date(selectedDate);
                slotEnd.setHours(h + 1, 0, 0, 0);

                let hourHours = 0;
                if (checkInDate && checkOutDate) {
                    if (checkInDate < slotEnd && checkOutDate > slotStart) {
                        const start = Math.max(checkInDate.getTime(), slotStart.getTime());
                        const end = Math.min(checkOutDate.getTime(), slotEnd.getTime());
                        if (end > start) {
                            hourHours = (end - start) / 3600000;
                        }
                    }
                } else if (record && record.status !== 'absent' && parseFloat(record.total_hours || 0) > 0) {
                    const total = parseFloat(record.total_hours);
                    const startH = checkInDate ? checkInDate.getHours() : 9;
                    const slotIdx = h - startH;
                    if (slotIdx >= 0 && slotIdx < Math.floor(total)) {
                        hourHours = 1;
                    } else if (slotIdx >= 0 && slotIdx === Math.floor(total)) {
                        hourHours = total - Math.floor(total);
                    }
                }

                const display12 = h === 0 ? '12 AM' : h === 12 ? '12 PM' : h > 12 ? `${h - 12} PM` : `${h} AM`;
                processed.push({
                    name: display12,
                    shortName: display12,
                    hours: parseFloat(hourHours.toFixed(2)),
                    fullDate: `${display12} • ${selectedDate.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })}`,
                });
            }
        } else if (view === 'weekly') {
            for (let i = 6; i >= 0; i--) {
                const d = new Date(selectedDate);
                d.setDate(selectedDate.getDate() - i);
                const dateStr = getLocalDateStr(d);
                const record = recordsByDate[dateStr];
                const hoursVal = record ? parseFloat(record.total_hours || 0) : 0;
                const weekday = d.toLocaleDateString('en-US', { weekday: 'short' });
                const dayNum = d.getDate();
                processed.push({
                    name: `${weekday} ${dayNum}`,
                    shortName: `${weekday} ${dayNum}`,
                    hours: parseFloat(hoursVal.toFixed(2)),
                    date: dateStr,
                    fullDate: d.toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric', year: 'numeric' }),
                });
            }
        } else {
            for (let i = 5; i >= 0; i--) {
                const mDate = new Date(selectedDate.getFullYear(), selectedDate.getMonth() - i, 1);
                const targetYear = mDate.getFullYear();
                const targetMonth = mDate.getMonth();
                const monthShort = mDate.toLocaleDateString('en-US', { month: 'short' });
                const monthLong = mDate.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });

                let totalMonthHours = 0;
                let daysPresentCount = 0;

                history.forEach((h) => {
                    const recDateStr = getAttendanceRecordDateStr(h) || (h.date || '').split('T')[0];
                    if (!recDateStr) return;
                    const [y, m] = recDateStr.split('-').map(Number);
                    if (y === targetYear && (m - 1) === targetMonth) {
                        const hrs = parseFloat(h.total_hours || 0);
                        totalMonthHours += hrs;
                        if (h.status !== 'absent' && h.status !== 'leave' && (h.check_in_time || h.check_in || hrs > 0)) {
                            daysPresentCount++;
                        }
                    }
                });

                processed.push({
                    name: monthShort,
                    shortName: monthShort,
                    monthLabel: monthLong,
                    hours: parseFloat(totalMonthHours.toFixed(2)),
                    daysPresent: daysPresentCount,
                    fullDate: `${monthLong} (${daysPresentCount} days present)`,
                });
            }
        }

        return processed;
    }, [history, view, selectedDate, recordsByDate]);

    // Scoped Logbook records before status filter
    const scopedHistory = useMemo(() => {
        if (logScope === 'all') return unifiedHistory;
        return unifiedHistory.filter((rec) => {
            const key = getAttendanceRecordDateStr(rec) || (rec.date || '').split('T')[0];
            return key.startsWith(activeMonthSummary.monthPrefix);
        });
    }, [unifiedHistory, logScope, activeMonthSummary.monthPrefix]);

    const logStatusCounts = useMemo(() => {
        const counts = { all: scopedHistory.length, completed: 0, on_time: 0, late: 0, working: 0, wfh: 0, leave: 0, absent: 0 };
        scopedHistory.forEach((rec) => {
            const st = getRecordStatusInfo(rec);
            if (st.key === 'completed') counts.completed++;
            if (st.key === 'working') counts.working++;
            if (st.key === 'leave') {
                counts.leave++;
            } else if (st.key === 'absent') {
                counts.absent++;
            } else if (resolveRecordPunctuality(rec).isLate) {
                counts.late++;
            } else {
                counts.on_time++;
            }
            if (rec.attendance_type === 'wfh' && st.key !== 'absent' && st.key !== 'leave') counts.wfh++;
        });
        return counts;
    }, [scopedHistory]);

    const filteredLogs = useMemo(() => {
        return scopedHistory.filter((rec) => {
            const st = getRecordStatusInfo(rec);
            const isLate = st.key !== 'absent' && st.key !== 'leave' && resolveRecordPunctuality(rec).isLate;

            if (logStatusFilter === 'completed' && st.key !== 'completed') return false;
            if (logStatusFilter === 'working' && st.key !== 'working') return false;
            if (logStatusFilter === 'leave' && st.key !== 'leave') return false;
            if (logStatusFilter === 'absent' && st.key !== 'absent') return false;
            if (logStatusFilter === 'late' && !isLate) return false;
            if (logStatusFilter === 'on_time' && (isLate || st.key === 'absent' || st.key === 'leave')) return false;
            if (logStatusFilter === 'wfh' && (rec.attendance_type !== 'wfh' || st.key === 'absent' || st.key === 'leave')) return false;

            if (logSearchQuery.trim()) {
                const q = logSearchQuery.trim().toLowerCase();
                const dateKey = getAttendanceRecordDateStr(rec) || (rec.date || '').split('T')[0];
                const parsed = parseLocalDateKey(dateKey);
                const readableDate = parsed
                    ? parsed.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }).toLowerCase()
                    : '';
                const sourceText = getRecordSourceLabel(rec).toLowerCase();
                const modeInfo = getRecordModeInfo(rec).label.toLowerCase();
                const notesText = (rec.notes || '').toLowerCase();
                return (
                    dateKey.includes(q) ||
                    readableDate.includes(q) ||
                    st.label.toLowerCase().includes(q) ||
                    sourceText.includes(q) ||
                    modeInfo.includes(q) ||
                    notesText.includes(q)
                );
            }
            return true;
        });
    }, [scopedHistory, logStatusFilter, logSearchQuery]);

    const canGoNextMonth = useMemo(() => {
        const today = new Date();
        return (
            selectedDate.getFullYear() < today.getFullYear() ||
            (selectedDate.getFullYear() === today.getFullYear() && selectedDate.getMonth() < today.getMonth())
        );
    }, [selectedDate]);

    const stepCalendarMonth = (direction) => {
        const delta = direction === 'prev' ? -1 : 1;
        const today = new Date();
        const target = new Date(selectedDate.getFullYear(), selectedDate.getMonth() + delta, 1);
        if (direction === 'next' && target > today) return;
        const isCurrentMonth =
            target.getFullYear() === today.getFullYear() && target.getMonth() === today.getMonth();
        setSelectedDate(isCurrentMonth ? today : target);
    };

    // Check if Next period arrow goes past today
    const canGoNextPeriod = useMemo(() => {
        const nextDate = new Date(selectedDate);
        if (view === 'daily') nextDate.setDate(nextDate.getDate() + 1);
        else if (view === 'weekly') nextDate.setDate(nextDate.getDate() + 7);
        else nextDate.setMonth(nextDate.getMonth() + 1);
        return getLocalDateStr(nextDate) <= getLocalDateStr(new Date());
    }, [selectedDate, view]);

    const stepPeriod = (direction) => {
        const nextDate = new Date(selectedDate);
        const delta = direction === 'prev' ? -1 : 1;
        if (view === 'daily') nextDate.setDate(nextDate.getDate() + delta);
        else if (view === 'weekly') nextDate.setDate(nextDate.getDate() + delta * 7);
        else nextDate.setMonth(nextDate.getMonth() + delta);

        const today = new Date();
        if (direction === 'next' && getLocalDateStr(nextDate) > getLocalDateStr(today)) {
            setSelectedDate(today);
            return;
        }
        setSelectedDate(nextDate);
    };

    const getStatementDateRange = () => {
        const now = new Date();
        if (statementPeriod === 'thisMonth') {
            const start = new Date(now.getFullYear(), now.getMonth(), 1);
            const end = new Date(now.getFullYear(), now.getMonth() + 1, 0);
            const monthSlug = now.toLocaleString('en-US', { month: 'short', year: 'numeric' }).replace(/\s+/g, '_');
            return {
                start: getLocalDateStr(start),
                end: getLocalDateStr(end),
                label: `Month_${monthSlug}`,
            };
        }
        if (statementPeriod === 'lastMonth') {
            const start = new Date(now.getFullYear(), now.getMonth() - 1, 1);
            const end = new Date(now.getFullYear(), now.getMonth(), 0);
            const monthSlug = start.toLocaleString('en-US', { month: 'short', year: 'numeric' }).replace(/\s+/g, '_');
            return {
                start: getLocalDateStr(start),
                end: getLocalDateStr(end),
                label: `LastMonth_${monthSlug}`,
            };
        }
        return {
            start: customStartDate,
            end: customEndDate,
            label: `${customStartDate}_to_${customEndDate}`,
        };
    };

    const getStatementRecords = () => {
        const { start, end, label } = getStatementDateRange();
        if (!start || !end) {
            return { errorMsg: 'Please select both start and end dates.' };
        }
        if (start > end) {
            return { errorMsg: 'Start date cannot be after end date.' };
        }

        const filtered = unifiedHistory
            .filter((rec) => {
                const key = getAttendanceRecordDateStr(rec) || (rec.date || '').split('T')[0];
                return Boolean(key && key >= start && key <= end);
            })
            .sort((a, b) => {
                const da = getAttendanceRecordDateStr(a) || (a.date || '').split('T')[0];
                const db = getAttendanceRecordDateStr(b) || (b.date || '').split('T')[0];
                return da.localeCompare(db);
            });

        let presentCount = 0;
        let onTimeCount = 0;
        let lateCount = 0;
        let leaveCount = 0;
        let absentCount = 0;
        let totalHours = 0;

        filtered.forEach((rec) => {
            const st = getRecordStatusInfo(rec);
            if (st.key === 'leave') {
                leaveCount++;
            } else if (st.key === 'absent') {
                absentCount++;
            } else {
                presentCount++;
                totalHours += parseFloat(rec.total_hours || 0);
                if (resolveRecordPunctuality(rec).isLate) {
                    lateCount++;
                } else {
                    onTimeCount++;
                }
            }
        });

        return {
            records: filtered,
            start,
            end,
            label,
            presentCount,
            onTimeCount,
            lateCount,
            leaveCount,
            absentCount,
            totalHours,
        };
    };

    const getAttendancePunctualityText = (rec, stInfo) => {
        if (stInfo.key === 'absent') return 'Absent';
        if (stInfo.key === 'leave') return 'Approved Leave';
        return resolveRecordPunctuality(rec).isLate ? 'Late' : 'On Time';
    };

    const getExportFilenamePrefix = (label) => {
        const empCode = String(user?.employee_id || user?.name || 'staff')
            .toLowerCase()
            .replace(/[^a-z0-9_-]+/g, '_')
            .replace(/^_+|_+$/g, '');
        return `xoffice_attendance_${empCode || 'staff'}_${label}`;
    };

    const handleExportExcel = async () => {
        setExporting(true);
        setExportFormat('excel');
        try {
            const stmt = getStatementRecords();
            if (stmt.errorMsg) {
                warning(stmt.errorMsg);
                return;
            }
            if (stmt.records.length === 0) {
                warning('No attendance records found for the selected period.');
                return;
            }

            const formatted = stmt.records.map((rec) => {
                const key = getAttendanceRecordDateStr(rec) || (rec.date || '').split('T')[0];
                const dObj = parseLocalDateKey(key);
                const dayName = dObj ? dObj.toLocaleDateString('en-US', { weekday: 'short' }) : '-';
                const stInfo = getRecordStatusInfo(rec);
                const isNonWorking = stInfo.key === 'absent' || stInfo.key === 'leave';
                const punctuality = resolveRecordPunctuality(rec);
                return {
                    'Date': formatStatementDate(key),
                    'Day': dayName,
                    'Work Mode': getRecordModeInfo(rec).label,
                    'Source': getRecordSourceLabel(rec),
                    'Check In': isNonWorking ? '--:--' : formatTimeShort(rec.check_in_time || rec.check_in),
                    'Check Out': isNonWorking ? '--:--' : formatTimeShort(rec.check_out_time || rec.check_out),
                    'Total Hours': isNonWorking ? '0h 00m' : formatCleanDuration(rec.total_hours),
                    'Late (Mins)': isNonWorking ? 0 : punctuality.lateMinutes,
                    'Punctuality': getAttendancePunctualityText(rec, stInfo),
                    'Status': stInfo.label,
                    'Notes': rec.notes || '-',
                };
            });

            const summaryRows = [
                { Metric: 'Employee Name', Value: user?.name || '-' },
                { Metric: 'Employee ID', Value: user?.employee_id || '-' },
                { Metric: 'Role', Value: user?.job_role || user?.role || '-' },
                { Metric: 'Statement Period', Value: `${formatStatementDate(stmt.start)} to ${formatStatementDate(stmt.end)}` },
                { Metric: 'Generated On', Value: new Date().toLocaleString('en-IN') },
                { Metric: 'Total Logged Days', Value: stmt.records.length },
                { Metric: 'Days Present', Value: stmt.presentCount },
                { Metric: 'On-Time (9:00-9:30 AM)', Value: stmt.onTimeCount },
                { Metric: 'Late (>9:30 AM)', Value: stmt.lateCount },
                { Metric: 'Approved Leave Days', Value: stmt.leaveCount },
                { Metric: 'Absent Days', Value: stmt.absentCount },
                { Metric: 'Total Hours Worked', Value: formatCleanDuration(stmt.totalHours) },
            ];

            const XLSX = await import('xlsx');
            const ws = XLSX.utils.json_to_sheet(formatted);
            ws['!cols'] = [
                { wch: 14 }, // Date
                { wch: 10 }, // Day
                { wch: 12 }, // Work Mode
                { wch: 16 }, // Source
                { wch: 13 }, // Check In
                { wch: 13 }, // Check Out
                { wch: 13 }, // Total Hours
                { wch: 12 }, // Late (Mins)
                { wch: 16 }, // Punctuality
                { wch: 14 }, // Status
                { wch: 30 }, // Notes
            ];

            const summaryWs = XLSX.utils.json_to_sheet(summaryRows);
            summaryWs['!cols'] = [{ wch: 24 }, { wch: 34 }];

            const wb = XLSX.utils.book_new();
            XLSX.utils.book_append_sheet(wb, ws, 'Attendance Statement');
            XLSX.utils.book_append_sheet(wb, summaryWs, 'Summary');

            const filename = getExportFilenamePrefix(stmt.label);

            if (window.Capacitor?.isNativePlatform()) {
                const { Filesystem, Directory } = await import('@capacitor/filesystem');
                const { Share } = await import('@capacitor/share');
                const base64Data = XLSX.write(wb, { bookType: 'xlsx', type: 'base64' });

                await Filesystem.mkdir({ path: 'Xoffice Documents', directory: Directory.Documents, recursive: true }).catch(() => {});
                const writeResult = await Filesystem.writeFile({
                    path: `Xoffice Documents/${filename}.xlsx`,
                    data: base64Data,
                    directory: Directory.Documents,
                });

                await Share.share({
                    title: filename,
                    text: 'Xoffice Attendance Statement (Excel)',
                    url: writeResult.uri,
                    dialogTitle: 'Share Attendance Excel',
                });
            } else {
                XLSX.writeFile(wb, `${filename}.xlsx`);
            }

            success('Excel statement exported successfully!', 'Export Completed');
        } catch (err) {
            console.error('Attendance Excel export error:', err);
            error(`Could not export Excel statement: ${err?.message || 'Unknown error'}`);
        } finally {
            setExporting(false);
            setExportFormat(null);
        }
    };

    const handleExportPDF = async () => {
        setExporting(true);
        setExportFormat('pdf');
        try {
            const stmt = getStatementRecords();
            if (stmt.errorMsg) {
                warning(stmt.errorMsg);
                return;
            }
            if (stmt.records.length === 0) {
                warning('No attendance records found for the selected period.');
                return;
            }

            const [{ jsPDF }, autoTableMod] = await Promise.all([
                import('jspdf'),
                import('jspdf-autotable'),
            ]);
            const autoTableFn = autoTableMod?.default || autoTableMod?.autoTable || autoTableMod;
            const doc = new jsPDF();

            // Header Banner
            doc.setFillColor(245, 158, 11);
            doc.rect(0, 0, 210, 24, 'F');
            doc.setTextColor(0, 0, 0);
            doc.setFontSize(15);
            doc.setFont('helvetica', 'bold');
            doc.text('XPOOL OFFICE - ATTENDANCE STATEMENT', 14, 15);

            const empName = user?.name || 'Employee';
            const empId = user?.employee_id || '-';
            const empRole = user?.job_role || user?.role || 'Staff';

            doc.setFontSize(9);
            doc.setFont('helvetica', 'normal');
            doc.setTextColor(65, 65, 65);
            doc.text(`Employee: ${empName} (${empId}) | Role: ${empRole}`, 14, 31);
            doc.text(`Period: ${formatStatementDate(stmt.start)} to ${formatStatementDate(stmt.end)} | Generated: ${new Date().toLocaleString('en-IN')}`, 14, 36.5);

            doc.setFontSize(9.5);
            doc.setFont('helvetica', 'bold');
            doc.setTextColor(0, 0, 0);
            doc.text(
                `Records: ${stmt.records.length} | Present: ${stmt.presentCount} (On-Time: ${stmt.onTimeCount}, Late: ${stmt.lateCount}) | Leave: ${stmt.leaveCount} | Absent: ${stmt.absentCount} | Hours: ${formatCleanDuration(stmt.totalHours)}`,
                14,
                43
            );

            const tableHeaders = [['Date', 'Day', 'Mode', 'Source', 'Check In', 'Check Out', 'Hours', 'Late', 'Punctuality', 'Status']];
            const tableRows = stmt.records.map((rec) => {
                const key = getAttendanceRecordDateStr(rec) || (rec.date || '').split('T')[0];
                const dObj = parseLocalDateKey(key);
                const dayName = dObj ? dObj.toLocaleDateString('en-US', { weekday: 'short' }) : '-';
                const stInfo = getRecordStatusInfo(rec);
                const isNonWorking = stInfo.key === 'absent' || stInfo.key === 'leave';
                const punctuality = resolveRecordPunctuality(rec);
                return [
                    formatStatementDate(key),
                    dayName,
                    getRecordModeInfo(rec).label,
                    getRecordSourceLabel(rec),
                    isNonWorking ? '--:--' : formatTimeShort(rec.check_in_time || rec.check_in),
                    isNonWorking ? '--:--' : formatTimeShort(rec.check_out_time || rec.check_out),
                    isNonWorking ? '0h 00m' : formatCleanDuration(rec.total_hours),
                    isNonWorking ? '0m' : `${punctuality.lateMinutes}m`,
                    getAttendancePunctualityText(rec, stInfo),
                    stInfo.label,
                ];
            });

            renderAutoTable(doc, {
                head: tableHeaders,
                body: tableRows,
                startY: 48,
                theme: 'striped',
                headStyles: { fillColor: [245, 158, 11], textColor: [0, 0, 0], fontStyle: 'bold' },
                styles: { fontSize: 7.5, cellPadding: 2.2 },
                columnStyles: {
                    0: { cellWidth: 21 },
                    1: { cellWidth: 12 },
                    2: { cellWidth: 15 },
                    3: { cellWidth: 22 },
                    4: { cellWidth: 19 },
                    5: { cellWidth: 19 },
                    6: { cellWidth: 17 },
                    7: { cellWidth: 12, halign: 'right' },
                    8: { cellWidth: 23 },
                    9: { cellWidth: 22 },
                },
            }, autoTableFn);

            const filename = getExportFilenamePrefix(stmt.label);

            if (window.Capacitor?.isNativePlatform()) {
                const { Filesystem, Directory } = await import('@capacitor/filesystem');
                const { Share } = await import('@capacitor/share');
                const pdfBase64 = doc.output('datauristring').split(',')[1];

                await Filesystem.mkdir({ path: 'Xoffice Documents', directory: Directory.Documents, recursive: true }).catch(() => {});
                const writeResult = await Filesystem.writeFile({
                    path: `Xoffice Documents/${filename}.pdf`,
                    data: pdfBase64,
                    directory: Directory.Documents,
                });

                await Share.share({
                    title: filename,
                    text: 'Xoffice Attendance Statement (PDF)',
                    url: writeResult.uri,
                    dialogTitle: 'Share Attendance PDF',
                });
            } else {
                doc.save(`${filename}.pdf`);
            }

            success('PDF statement exported successfully!', 'PDF Exported');
        } catch (err) {
            console.error('Attendance PDF export error:', err);
            error(`Could not generate PDF statement: ${err?.message || 'Unknown error'}`);
        } finally {
            setExporting(false);
            setExportFormat(null);
        }
    };

    const totalPeriodHours = useMemo(
        () => chartData.reduce((acc, curr) => acc + (curr.hours || 0), 0),
        [chartData]
    );

    return (
        <Layout>
            <div className="history-container">
                {/* Header */}
                <div className="history-header">
                    <div className="history-title-group">
                        <div className="history-title-row">
                            <div className="history-title-icon-badge">
                                <Calendar size={20} />
                            </div>
                            <h1 className="history-page-title">My Attendance</h1>
                        </div>
                        <p className="history-page-subtitle">
                            Track daily check-ins, work hours timeline, punctuality, and monthly calendar.
                        </p>
                    </div>
                </div>

                {/* 4-Card Monthly Scorecard */}
                <div className="history-kpi-grid">
                    <div className="history-kpi-card">
                        <div className="history-kpi-top">
                            <span className="history-kpi-label">{activeMonthSummary.monthTitle} Hours</span>
                            <div className="history-kpi-icon amber">
                                <Clock size={18} />
                            </div>
                        </div>
                        <div className="history-kpi-value font-mono">
                            {formatCleanDuration(activeMonthSummary.workedHours)}
                        </div>
                        <span className="history-kpi-sub">
                            {activeMonthSummary.presentDays} {activeMonthSummary.presentDays === 1 ? 'day' : 'days'} • Avg {formatCleanDuration(activeMonthSummary.avgDailyHours)}/day
                        </span>
                    </div>

                    <div className="history-kpi-card">
                        <div className="history-kpi-top">
                            <span className="history-kpi-label">Punctuality</span>
                            <div className="history-kpi-icon green">
                                <CheckCircle2 size={18} />
                            </div>
                        </div>
                        <div className="history-kpi-value font-mono">
                            {activeMonthSummary.punctualityPct}%
                        </div>
                        <span className="history-kpi-sub">
                            {activeMonthSummary.onTimeDays} On-Time • {activeMonthSummary.lateDays} Late
                        </span>
                    </div>

                    <div className="history-kpi-card">
                        <div className="history-kpi-top">
                            <span className="history-kpi-label">Work Mode Split</span>
                            <div className="history-kpi-icon violet">
                                <Building2 size={18} />
                            </div>
                        </div>
                        <div className="history-kpi-value font-mono">
                            {activeMonthSummary.officeDays} / {activeMonthSummary.wfhDays}
                        </div>
                        <span className="history-kpi-sub">
                            {activeMonthSummary.officeDays} Office • {activeMonthSummary.wfhDays} WFH
                        </span>
                    </div>

                    <div className="history-kpi-card">
                        <div className="history-kpi-top">
                            <span className="history-kpi-label">Leaves &amp; Absent</span>
                            <div className="history-kpi-icon blue">
                                <CalendarCheck size={18} />
                            </div>
                        </div>
                        <div className="history-kpi-value font-mono">
                            {activeMonthSummary.approvedLeaveDays} / {activeMonthSummary.absentDays}
                        </div>
                        <span className="history-kpi-sub">
                            {activeMonthSummary.approvedLeaveDays} Approved Leave • {activeMonthSummary.absentDays} Absent
                        </span>
                    </div>
                </div>

                {/* Middle Row: Monthly Calendar + Selected Day Spotlight & Hours Timeline Chart */}
                <div className="history-analytics-layout">
                    {/* Monthly Attendance Calendar Heatmap */}
                    <div className="history-calendar-card">
                        <div className="history-card-header">
                            <div>
                                <h3 className="history-section-title">Monthly Calendar</h3>
                                <p className="history-section-sub">Tap any date to inspect shift details</p>
                            </div>
                            <div className="cal-month-nav">
                                <button
                                    type="button"
                                    className="cal-month-nav-btn"
                                    onClick={() => stepCalendarMonth('prev')}
                                    aria-label="Previous Month"
                                    title="Previous Month"
                                >
                                    <ChevronLeft size={15} />
                                </button>
                                <span className="cal-month-nav-label">{activeMonthSummary.monthTitle}</span>
                                <button
                                    type="button"
                                    className="cal-month-nav-btn"
                                    onClick={() => stepCalendarMonth('next')}
                                    disabled={!canGoNextMonth}
                                    aria-label="Next Month"
                                    title="Next Month"
                                >
                                    <ChevronRight size={15} />
                                </button>
                            </div>
                        </div>

                        <div className="cal-weekdays-row">
                            {WEEKDAY_NAMES.map((wd) => (
                                <span key={wd} className="cal-weekday-label">{wd}</span>
                            ))}
                        </div>

                        <div className="cal-days-grid">
                            {calendarCells.map((cell) => {
                                if (cell.type === 'empty') {
                                    return <div key={cell.key} className="cal-day-empty" />;
                                }
                                return (
                                    <button
                                        key={cell.key}
                                        type="button"
                                        onClick={() => setSelectedDate(cell.dateObj)}
                                        className={`cal-day-btn state-${cell.visualState} ${cell.isSelected ? 'selected' : ''} ${cell.isToday ? 'is-today' : ''}`}
                                        aria-label={`${cell.dateKey}: ${cell.visualState}`}
                                    >
                                        <span>{cell.day}</span>
                                        {cell.visualState !== 'off' && <span className="cal-day-dot" />}
                                    </button>
                                );
                            })}
                        </div>

                        <div className="cal-legend-row">
                            <span className="cal-legend-item">
                                <span className="cal-legend-swatch" style={{ background: '#10b981' }} />
                                On-Time
                            </span>
                            <span className="cal-legend-item">
                                <span className="cal-legend-swatch" style={{ background: '#f59e0b' }} />
                                Late / Active
                            </span>
                            <span className="cal-legend-item">
                                <span className="cal-legend-swatch" style={{ background: '#8b5cf6' }} />
                                WFH
                            </span>
                            <span className="cal-legend-item">
                                <span className="cal-legend-swatch" style={{ background: '#3b82f6' }} />
                                Leave
                            </span>
                            <span className="cal-legend-item">
                                <span className="cal-legend-swatch" style={{ background: '#ef4444' }} />
                                Absent
                            </span>
                        </div>

                        {/* Selected Day Spotlight */}
                        <div className="day-spotlight-box">
                            <div className="day-spotlight-top">
                                <span className="day-spotlight-date">
                                    {selectedDate.toLocaleDateString('en-US', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })}
                                </span>
                                <div className="mobile-history-tags">
                                    {selectedDayRecord && getRecordStatusInfo(selectedDayRecord).key !== 'absent' && getRecordStatusInfo(selectedDayRecord).key !== 'leave' && (
                                        resolveRecordPunctuality(selectedDayRecord).isLate ? (
                                            <span className="punctuality-pill late-min">
                                                Late {resolveRecordPunctuality(selectedDayRecord).lateMinutes}m
                                            </span>
                                        ) : (
                                            <span className="punctuality-pill on-time">On Time</span>
                                        )
                                    )}
                                    {selectedDayRecord ? (
                                        <span className={`status-badge ${getRecordStatusInfo(selectedDayRecord).key}`}>
                                            {getRecordStatusInfo(selectedDayRecord).label}
                                        </span>
                                    ) : selectedDayLeave ? (
                                        <span className="status-badge leave">
                                            {selectedDayLeave.leave_type || 'Approved Leave'}
                                        </span>
                                    ) : (
                                        <span className="month-pill-tag">
                                            {selectedDate.getDay() === 0 ? 'Sunday Off' : 'No Check-In'}
                                        </span>
                                    )}
                                </div>
                            </div>

                            {selectedDayRecord && getRecordStatusInfo(selectedDayRecord).key !== 'absent' && getRecordStatusInfo(selectedDayRecord).key !== 'leave' ? (
                                <div className="day-spotlight-grid">
                                    <div className="day-spotlight-stat">
                                        <span className="day-spotlight-lbl">Check In</span>
                                        <span className="day-spotlight-val">
                                            {formatTimeShort(selectedDayRecord.check_in_time || selectedDayRecord.check_in)}
                                        </span>
                                    </div>
                                    <div className="day-spotlight-stat">
                                        <span className="day-spotlight-lbl">Check Out</span>
                                        <span className="day-spotlight-val">
                                            {formatTimeShort(selectedDayRecord.check_out_time || selectedDayRecord.check_out)}
                                        </span>
                                    </div>
                                    <div className="day-spotlight-stat">
                                        <span className="day-spotlight-lbl">Worked</span>
                                        <span className="day-spotlight-val font-mono">
                                            {formatCleanDuration(selectedDayRecord.total_hours)}
                                        </span>
                                    </div>
                                </div>
                            ) : (
                                <span className="history-section-sub">
                                    {selectedDayRecord?.status === 'leave' || selectedDayLeave
                                        ? `Approved ${(selectedDayRecord?.leave_type || selectedDayLeave?.leave_type || 'leave')} — marked On Leave.`
                                        : selectedDayRecord?.status === 'absent'
                                            ? (selectedDayUnapprovedLeave
                                                ? `Leave request (${selectedDayUnapprovedLeave.status}) is not approved & no attendance recorded — marked Absent.`
                                                : 'No attendance check-in and no approved leave permission — marked Absent.')
                                            : selectedDate.getDay() === 0
                                                ? 'Weekly Sunday off.'
                                                : 'No shift attendance recorded for this date yet.'}
                                </span>
                            )}
                        </div>
                    </div>

                    {/* Right Column: Timeline Controls Directly Above Hours Timeline Chart */}
                    <div className="history-timeline-column">
                        <div className="history-controls-card">
                            <div className="view-selector" role="tablist" aria-label="Attendance timeline granularity">
                                {['daily', 'weekly', 'monthly'].map((v) => (
                                    <button
                                        key={v}
                                        type="button"
                                        role="tab"
                                        aria-selected={view === v}
                                        onClick={() => setView(v)}
                                        className={`view-btn ${view === v ? 'active' : ''}`}
                                    >
                                        {v.charAt(0).toUpperCase() + v.slice(1)}
                                    </button>
                                ))}
                            </div>

                            <div className="date-controls">
                                <button
                                    type="button"
                                    onClick={() => stepPeriod('prev')}
                                    className="nav-arrow-btn"
                                    title="Previous Period"
                                    aria-label="Previous Period"
                                >
                                    <ChevronLeft size={18} />
                                </button>

                                <div className="date-picker-wrapper">
                                    <button
                                        type="button"
                                        onClick={() => setShowCalendar((prev) => !prev)}
                                        className="date-picker-btn"
                                    >
                                        <Calendar className="calendar-icon" />
                                        <span className="date-text">
                                            {view === 'daily'
                                                ? selectedDate.toLocaleDateString('en-US', { day: 'numeric', month: 'short', year: 'numeric' })
                                                : view === 'weekly'
                                                    ? `7 Days to ${selectedDate.toLocaleDateString('en-US', { day: 'numeric', month: 'short' })}`
                                                    : `6 Months to ${selectedDate.toLocaleDateString('en-US', { month: 'short', year: 'numeric' })}`}
                                        </span>
                                    </button>

                                    {showCalendar && (
                                        <div className="date-popup">
                                            <input
                                                type="date"
                                                value={getLocalDateStr(selectedDate)}
                                                max={getLocalDateStr(new Date())}
                                                onChange={(e) => {
                                                    const picked = parseLocalDateKey(e.target.value);
                                                    if (picked) {
                                                        setSelectedDate(picked);
                                                        setShowCalendar(false);
                                                    }
                                                }}
                                                className="date-input"
                                            />
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    setSelectedDate(new Date());
                                                    setShowCalendar(false);
                                                }}
                                                className="today-btn"
                                            >
                                                Jump to Today
                                            </button>
                                        </div>
                                    )}
                                </div>

                                <button
                                    type="button"
                                    disabled={!canGoNextPeriod}
                                    onClick={() => stepPeriod('next')}
                                    className="nav-arrow-btn"
                                    title="Next Period"
                                    aria-label="Next Period"
                                >
                                    <ChevronRight size={18} />
                                </button>
                            </div>
                        </div>

                        {/* Hours Timeline Chart */}
                        <div className="charts-card">
                        <div className="chart-header-top">
                            <div>
                                <h3 className="history-section-title">Hours Timeline</h3>
                                <p className="history-section-sub">
                                    {view === 'daily'
                                        ? `24h Shift Activity • ${selectedDate.toLocaleDateString('en-US', { day: 'numeric', month: 'short', year: 'numeric' })}`
                                        : view === 'weekly'
                                            ? 'Last 7 Days Working Hours'
                                            : 'Last 6 Months Working Hours Overview'}
                                </p>
                            </div>
                            <div className="chart-stat-chip">
                                <span className="chart-stat-num font-mono">{formatCleanDuration(totalPeriodHours)}</span>
                                <span className="chart-stat-lbl">Total Period Hours</span>
                            </div>
                        </div>

                        <div className="chart-scroll-wrapper" ref={chartScrollRef}>
                            <div
                                className="chart-container"
                                tabIndex={-1}
                                style={{
                                    outline: 'none',
                                    minWidth: view === 'daily' ? '820px' : '100%',
                                    width: view === 'daily' ? '820px' : '100%',
                                }}
                            >
                                <ResponsiveContainer width="100%" height={248} minWidth={0}>
                                    <BarChart data={chartData} margin={{ top: 10, right: 10, left: -20, bottom: 0 }} style={{ outline: 'none' }}>
                                        <XAxis
                                            dataKey="shortName"
                                            axisLine={false}
                                            tickLine={false}
                                            tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }}
                                            dy={8}
                                            interval={view === 'daily' ? 1 : 0}
                                        />
                                        <YAxis
                                            axisLine={false}
                                            tickLine={false}
                                            tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }}
                                        />
                                        <Tooltip
                                            cursor={{ fill: 'rgba(245, 158, 11, 0.08)', radius: 8 }}
                                            contentStyle={{
                                                backgroundColor: 'var(--card)',
                                                border: '1px solid var(--border)',
                                                borderRadius: '12px',
                                                boxShadow: 'var(--shadow-lg)',
                                                color: 'var(--foreground)',
                                                padding: '8px 12px',
                                            }}
                                            itemStyle={{ color: '#F59E0B', fontWeight: 700 }}
                                            labelStyle={{ color: 'var(--muted-foreground)', fontSize: '0.75rem', marginBottom: '4px' }}
                                            formatter={(value, _name, item) => [
                                                formatCleanDuration(value),
                                                view === 'daily'
                                                    ? 'Hour Active'
                                                    : view === 'monthly' && item?.payload?.daysPresent
                                                        ? `Total (${item.payload.daysPresent} days)`
                                                        : 'Work Duration',
                                            ]}
                                        />
                                        <Bar dataKey="hours" radius={[6, 6, 0, 0]} barSize={view === 'daily' ? 16 : 26}>
                                            {chartData.map((entry, index) => (
                                                <Cell
                                                    key={`cell-${index}`}
                                                    fill={
                                                        entry.hours >= (view === 'daily' ? 0.95 : view === 'weekly' ? 8 : 120)
                                                            ? '#10B981'
                                                            : entry.hours > 0
                                                                ? '#F59E0B'
                                                                : '#94A3B833'
                                                    }
                                                />
                                            ))}
                                        </Bar>
                                    </BarChart>
                                </ResponsiveContainer>
                            </div>
                        </div>

                        <div className="chart-legend-row">
                            <span className="cal-legend-item">
                                <span className="cal-legend-swatch" style={{ background: '#10B981' }} />
                                Target Hours Met
                            </span>
                            <span className="cal-legend-item">
                                <span className="cal-legend-swatch" style={{ background: '#F59E0B' }} />
                                Logged / Partial Hours
                            </span>
                        </div>
                    </div>
                    </div>
                </div>

                {/* Enterprise Attendance Logbook */}
                <div className="history-logbook-section">
                    <div className="history-log-toolbar">
                        <div className="history-toolbar-top">
                            <div className="history-search-box">
                                <Search size={16} className="text-muted-foreground flex-shrink-0" />
                                <input
                                    type="text"
                                    placeholder="Search by date, mode (Office/WFH), or source..."
                                    value={logSearchQuery}
                                    onChange={(e) => setLogSearchQuery(e.target.value)}
                                    className="history-search-input"
                                />
                                {logSearchQuery && (
                                    <button
                                        type="button"
                                        onClick={() => setLogSearchQuery('')}
                                        className="history-search-clear"
                                        aria-label="Clear attendance search"
                                    >
                                        <X size={14} />
                                    </button>
                                )}
                            </div>

                            <div className="history-scope-toggle" role="group" aria-label="Filter log scope">
                                <button
                                    type="button"
                                    onClick={() => setLogScope('month')}
                                    className={`history-scope-btn ${logScope === 'month' ? 'active' : ''}`}
                                >
                                    {activeMonthSummary.monthTitle}
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setLogScope('all')}
                                    className={`history-scope-btn ${logScope === 'all' ? 'active' : ''}`}
                                >
                                    All Logs ({unifiedHistory.length})
                                </button>
                            </div>
                        </div>

                        <div className="history-filter-pills" role="tablist" aria-label="Filter attendance logs by status">
                            {STATUS_FILTERS.map((f) => (
                                <button
                                    key={f.id}
                                    type="button"
                                    role="tab"
                                    aria-selected={logStatusFilter === f.id}
                                    onClick={() => setLogStatusFilter(f.id)}
                                    className={`history-filter-pill ${logStatusFilter === f.id ? 'active' : ''}`}
                                >
                                    <span>{f.label}</span>
                                    <span className="history-pill-count">{logStatusCounts[f.id] || 0}</span>
                                </button>
                            ))}
                        </div>
                    </div>

                    <div className="history-table-card">
                        {loading ? (
                            <div className="history-empty-box">
                                <Timer size={28} className="text-amber-500" />
                                <span className="history-section-sub">Loading your attendance logs...</span>
                            </div>
                        ) : filteredLogs.length === 0 ? (
                            <div className="history-empty-box">
                                <Calendar size={32} className="text-amber-500" />
                                <h4 className="history-section-title">No Attendance Logs Found</h4>
                                <span className="history-section-sub">
                                    {logScope === 'month'
                                        ? `No attendance logs in ${activeMonthSummary.monthTitle} match this filter.`
                                        : 'No attendance records match the current filter.'}
                                </span>
                            </div>
                        ) : (
                            <>
                                {/* Desktop Table */}
                                <div className="desktop-history-table-wrapper">
                                    <table className="history-table">
                                        <thead>
                                            <tr>
                                                <th className="table-header">Date</th>
                                                <th className="table-header">Mode &amp; Source</th>
                                                <th className="table-header">Check In</th>
                                                <th className="table-header">Check Out</th>
                                                <th className="table-header">Worked Hours</th>
                                                <th className="table-header">Punctuality</th>
                                                <th className="table-header">Status</th>
                                            </tr>
                                        </thead>
                                        <tbody>
                                            {filteredLogs.map((record) => {
                                                const key = getAttendanceRecordDateStr(record) || (record.date || '').split('T')[0];
                                                const dObj = parseLocalDateKey(key);
                                                const st = getRecordStatusInfo(record);
                                                const modeInfo = getRecordModeInfo(record);
                                                const { isLate: isLateRow, lateMinutes: lateMins } = resolveRecordPunctuality(record);

                                                return (
                                                    <tr
                                                        key={record.id || key}
                                                        onClick={() => setDetailModalDay(record)}
                                                        title="Click to inspect shift details"
                                                    >
                                                        <td className="table-cell">
                                                            <div className="date-cell-main">
                                                                {dObj
                                                                    ? dObj.toLocaleDateString('en-US', { day: 'numeric', month: 'short', year: 'numeric' })
                                                                    : key}
                                                            </div>
                                                            {dObj && (
                                                                <div className="date-cell-sub">
                                                                    {dObj.toLocaleDateString('en-US', { weekday: 'long' })}
                                                                </div>
                                                            )}
                                                        </td>
                                                        <td className="table-cell">
                                                            <div className="mobile-history-tags">
                                                                <span className={`mode-tag ${modeInfo.className}`}>
                                                                    {modeInfo.icon === 'wfh' ? <Laptop size={12} /> : modeInfo.icon === 'leave' ? <CalendarCheck size={12} /> : modeInfo.icon === 'absent' ? <UserX size={12} /> : <Building2 size={12} />}
                                                                    {modeInfo.label}
                                                                </span>
                                                                <span className="mode-tag">{getRecordSourceLabel(record)}</span>
                                                            </div>
                                                        </td>
                                                        <td className="table-cell">
                                                            {formatTimeShort(record.check_in_time || record.check_in)}
                                                        </td>
                                                        <td className="table-cell">
                                                            {formatTimeShort(record.check_out_time || record.check_out)}
                                                        </td>
                                                        <td className="table-cell hours-cell">
                                                            {formatCleanDuration(record.total_hours)}
                                                        </td>
                                                        <td className="table-cell">
                                                            {st.key === 'absent' || st.key === 'leave' ? (
                                                                <span className="date-cell-sub">—</span>
                                                            ) : isLateRow ? (
                                                                <span className="punctuality-pill late-min">Late {lateMins}m</span>
                                                            ) : (
                                                                <span className="punctuality-pill on-time">On Time</span>
                                                            )}
                                                        </td>
                                                        <td className="table-cell">
                                                            <span className={`status-badge ${st.key}`}>{st.label}</span>
                                                        </td>
                                                    </tr>
                                                );
                                            })}
                                        </tbody>
                                    </table>
                                </div>

                                {/* Mobile Cards (< 768px) */}
                                <div className="mobile-history-cards">
                                    {filteredLogs.map((record) => {
                                        const key = getAttendanceRecordDateStr(record) || (record.date || '').split('T')[0];
                                        const dObj = parseLocalDateKey(key);
                                        const st = getRecordStatusInfo(record);
                                        const modeInfo = getRecordModeInfo(record);
                                        const { isLate: isLateCard, lateMinutes: lateMins } = resolveRecordPunctuality(record);

                                        return (
                                            <div
                                                key={record.id || key}
                                                onClick={() => setDetailModalDay(record)}
                                                className="mobile-history-card"
                                            >
                                                <div className="mobile-history-top">
                                                    <div className="mobile-history-date-group">
                                                        <div className="mobile-date-tile">
                                                            <span className="mobile-date-tile-day">
                                                                {dObj ? String(dObj.getDate()).padStart(2, '0') : '--'}
                                                            </span>
                                                            <span className="mobile-date-tile-mon">
                                                                {dObj ? dObj.toLocaleDateString('en-US', { month: 'short' }) : ''}
                                                            </span>
                                                        </div>

                                                        <div className="mobile-history-times-box">
                                                            <span className="mobile-history-day-title">
                                                                {dObj ? dObj.toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' }) : key}
                                                            </span>
                                                            <div className="mobile-history-clock-row">
                                                                <Clock size={12} />
                                                                <span>
                                                                    {formatTimeShort(record.check_in_time || record.check_in)} → {formatTimeShort(record.check_out_time || record.check_out)}
                                                                </span>
                                                            </div>
                                                        </div>
                                                    </div>

                                                    <span className="mobile-history-hours">
                                                        {formatCleanDuration(record.total_hours)}
                                                    </span>
                                                </div>

                                                <div className="mobile-history-footer">
                                                    <div className="mobile-history-tags">
                                                        <span className={`mode-tag ${modeInfo.className}`}>
                                                            {modeInfo.icon === 'wfh' ? <Laptop size={12} /> : modeInfo.icon === 'leave' ? <CalendarCheck size={12} /> : modeInfo.icon === 'absent' ? <UserX size={12} /> : <Building2 size={12} />}
                                                            {modeInfo.label}
                                                        </span>
                                                        <span className="mode-tag">{getRecordSourceLabel(record)}</span>
                                                        {st.key !== 'absent' && st.key !== 'leave' && (
                                                            isLateCard ? (
                                                                <span className="punctuality-pill late-min">Late {lateMins}m</span>
                                                            ) : (
                                                                <span className="punctuality-pill on-time">On Time</span>
                                                            )
                                                        )}
                                                    </div>
                                                    <span className={`status-badge ${st.key}`}>{st.label}</span>
                                                </div>
                                            </div>
                                        );
                                    })}
                                </div>
                            </>
                        )}
                    </div>
                </div>

                {/* Download Attendance Statements Panel */}
                <section className="attendance-export-panel" aria-label="Download Attendance Statements">
                    <div className="attendance-export-header">
                        <h3 className="attendance-export-title">Download Attendance Statements</h3>
                        <p className="attendance-export-subtitle">
                            Generate formal attendance audit reports in Excel (.xlsx) or branded PDF format.
                        </p>
                    </div>

                    <div className="attendance-export-period-section">
                        <span className="attendance-export-label">PERIOD</span>
                        <div className="attendance-export-presets">
                            <button
                                type="button"
                                onClick={() => setStatementPeriod('thisMonth')}
                                className={`attendance-preset-btn ${statementPeriod === 'thisMonth' ? 'active' : ''}`}
                            >
                                This Month
                            </button>
                            <button
                                type="button"
                                onClick={() => setStatementPeriod('lastMonth')}
                                className={`attendance-preset-btn ${statementPeriod === 'lastMonth' ? 'active' : ''}`}
                            >
                                Last Month
                            </button>
                            <button
                                type="button"
                                onClick={() => setStatementPeriod('custom')}
                                className={`attendance-preset-btn ${statementPeriod === 'custom' ? 'active' : ''}`}
                            >
                                Custom Range
                            </button>
                        </div>

                        {statementPeriod === 'custom' && (
                            <div className="attendance-export-range-grid">
                                <div className="attendance-export-field">
                                    <label htmlFor="attendance-export-start" className="attendance-export-label">
                                        Start Date
                                    </label>
                                    <input
                                        id="attendance-export-start"
                                        type="date"
                                        value={customStartDate}
                                        max={getLocalDateStr(new Date())}
                                        onChange={(e) => setCustomStartDate(e.target.value)}
                                        className="attendance-export-date-input"
                                    />
                                </div>
                                <div className="attendance-export-field">
                                    <label htmlFor="attendance-export-end" className="attendance-export-label">
                                        End Date
                                    </label>
                                    <input
                                        id="attendance-export-end"
                                        type="date"
                                        value={customEndDate}
                                        max={getLocalDateStr(new Date())}
                                        onChange={(e) => setCustomEndDate(e.target.value)}
                                        className="attendance-export-date-input"
                                    />
                                </div>
                            </div>
                        )}
                    </div>

                    <div className="attendance-export-actions">
                        <button
                            type="button"
                            onClick={handleExportExcel}
                            disabled={exporting}
                            className="btn-attendance-excel"
                        >
                            <FileSpreadsheet size={18} />
                            <span>{exporting && exportFormat === 'excel' ? 'Generating Excel...' : 'Download Excel (.xlsx)'}</span>
                        </button>

                        <button
                            type="button"
                            onClick={handleExportPDF}
                            disabled={exporting}
                            className="btn-attendance-pdf"
                        >
                            <FileText size={18} />
                            <span>{exporting && exportFormat === 'pdf' ? 'Generating PDF...' : 'Download PDF (.pdf)'}</span>
                        </button>
                    </div>
                </section>

                {/* Shift Detail Modal */}
                {detailModalDay && typeof document !== 'undefined' && createPortal(
                    <div className="shift-modal-backdrop" onClick={() => setDetailModalDay(null)}>
                        <div className="shift-detail-dialog" onClick={(e) => e.stopPropagation()}>
                            <div className="shift-detail-header">
                                <div>
                                    <h3 className="shift-detail-title">
                                        {(() => {
                                            const k = getAttendanceRecordDateStr(detailModalDay) || (detailModalDay.date || '').split('T')[0];
                                            const d = parseLocalDateKey(k);
                                            return d ? d.toLocaleDateString('en-US', { weekday: 'long', day: 'numeric', month: 'short', year: 'numeric' }) : k;
                                        })()}
                                    </h3>
                                </div>
                                <button
                                    type="button"
                                    onClick={() => setDetailModalDay(null)}
                                    className="shift-detail-close"
                                    aria-label="Close shift details"
                                >
                                    <X size={18} />
                                </button>
                            </div>

                            <div className="shift-detail-body">
                                <div className="shift-detail-grid">
                                    <div className="shift-detail-cell">
                                        <span className="shift-detail-cell-lbl">Check In</span>
                                        <span className="shift-detail-cell-val">
                                            {formatTimeShort(detailModalDay.check_in_time || detailModalDay.check_in)}
                                        </span>
                                    </div>
                                    <div className="shift-detail-cell">
                                        <span className="shift-detail-cell-lbl">Check Out</span>
                                        <span className="shift-detail-cell-val">
                                            {formatTimeShort(detailModalDay.check_out_time || detailModalDay.check_out)}
                                        </span>
                                    </div>
                                    <div className="shift-detail-cell">
                                        <span className="shift-detail-cell-lbl">Net Worked</span>
                                        <span className="shift-detail-cell-val font-mono">
                                            {formatCleanDuration(detailModalDay.total_hours)}
                                        </span>
                                    </div>
                                    <div className="shift-detail-cell">
                                        <span className="shift-detail-cell-lbl">Work Mode &amp; Source</span>
                                        <span className="shift-detail-cell-val">
                                            {getRecordModeInfo(detailModalDay).label} • {getRecordSourceLabel(detailModalDay)}
                                        </span>
                                    </div>
                                    <div className="shift-detail-cell">
                                        <span className="shift-detail-cell-lbl">Punctuality</span>
                                        <span className="shift-detail-cell-val">
                                            {getRecordStatusInfo(detailModalDay).key === 'absent' || getRecordStatusInfo(detailModalDay).key === 'leave'
                                                ? '—'
                                                : resolveRecordPunctuality(detailModalDay).isLate
                                                    ? `Late by ${resolveRecordPunctuality(detailModalDay).lateMinutes} min`
                                                    : 'On Time'}
                                        </span>
                                    </div>
                                    <div className="shift-detail-cell">
                                        <span className="shift-detail-cell-lbl">Status</span>
                                        <span className="shift-detail-cell-val">
                                            {getRecordStatusInfo(detailModalDay).label}
                                        </span>
                                    </div>
                                </div>

                                {detailModalDay.notes && (
                                    <div className="shift-notes-box">
                                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', marginBottom: '0.25rem', fontWeight: 700 }}>
                                            <AlertCircle size={14} />
                                            <span>Shift Notes</span>
                                        </div>
                                        <div>{detailModalDay.notes}</div>
                                    </div>
                                )}
                            </div>
                        </div>
                    </div>,
                    document.body
                )}
            </div>
        </Layout>
    );
}
