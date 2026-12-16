import { useEffect, useState, useMemo } from 'react';
import Layout from '../components/Layout';
import { supabase } from '../lib/supabase';
import { useAuth } from '../context/AuthContext';
import { 
    Users, 
    Calendar, 
    ChevronLeft, 
    ChevronRight, 
    UserCheck, 
    UserX, 
    Clock, 
    CheckCircle2, 
    AlertCircle, 
    TrendingUp, 
    Percent, 
    Search, 
    Scan, 
    Download, 
    ArrowUpRight,
    Briefcase,
    Megaphone
} from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { formatDecimalHours } from '../utils/formatTime';
import { aggregateAttendanceByEmployeeAndDate } from '../utils/attendance';
import { autoCheckoutExpiredAttendance, getLocalDateStr, resolveRecordWithSixPmAutoCheckout } from '../services/autoCheckoutService';
import { resolveRecordPunctuality } from '../utils/attendancePolicy';
import { 
    ResponsiveContainer, 
    AreaChart, 
    Area, 
    BarChart, 
    Bar, 
    XAxis, 
    YAxis, 
    Tooltip, 
    Cell 
} from 'recharts';
import './AdminDashboard.css';
import WfhPermissionSection from '../components/WfhPermissionSection';
import QRCodeGenerator from '../components/QRCodeGenerator';
import { isNetworkPaused, logUnexpectedError, onNetworkRecovered } from '../utils/networkGuard';

export default function AdminDashboard() {
    const { user } = useAuth();
    const navigate = useNavigate();

    // Data States
    const [reports, setReports] = useState([]);
    const [employees, setEmployees] = useState([]);
    const [leaves, setLeaves] = useState([]);
    const [weeklyTrend, setWeeklyTrend] = useState([]);
    const [loading, setLoading] = useState(true);

    // Filters & Pagination
    const [selectedDate, setSelectedDate] = useState(new Date().toISOString().split('T')[0]);
    const [showCalendar, setShowCalendar] = useState(false);
    const [searchQuery, setSearchQuery] = useState('');
    const [statusFilter, setStatusFilter] = useState('all');
    const [currentPage, setCurrentPage] = useState(1);
    const itemsPerPage = 10;

    // Protect Admin Route
    useEffect(() => {
        if (user && user.role !== 'admin') {
            navigate('/');
        }
    }, [user, navigate]);

    // Fetch All Dashboard Data
    const fetchDashboardData = async () => {
        if (isNetworkPaused()) {
            setLoading(false);
            return;
        }
        try {
            setLoading(true);
            await autoCheckoutExpiredAttendance({ isAdmin: user?.role === 'admin', employeeId: user?.id });

            // 1. Fetch Employees
            const { data: empData } = await supabase
                .from('employees')
                .select('*');

            setEmployees(empData || []);

            // 2. Fetch Attendance Records
            const { data: attData, error: attErr } = await supabase
                .from('attendance')
                .select(`
                    *,
                    employees!employee_id ( name, employee_id, job_role )
                `)
                .order('date', { ascending: false });

            if (attErr) throw attErr;

            const resolvedAttData = (attData || []).map((row) => resolveRecordWithSixPmAutoCheckout(row));
            const aggregatedList = aggregateAttendanceByEmployeeAndDate(resolvedAttData);
            setReports(aggregatedList);

            // 3. Fetch Leaves
            const { data: leaveData } = await supabase
                .from('leaves')
                .select('*');

            setLeaves(leaveData || []);

            // 4. Calculate 7-day Weekly Trend
            const sevenDays = [];
            for (let i = 6; i >= 0; i--) {
                const d = new Date();
                d.setDate(d.getDate() - i);
                const dStr = d.toISOString().split('T')[0];
                const dayLabel = d.toLocaleDateString('en-US', { weekday: 'short' });

                const dayRecords = (attData || []).filter(r => r.date === dStr);
                const uniqueEmps = new Set(dayRecords.map(r => r.employee_id)).size;

                sevenDays.push({
                    day: dayLabel,
                    date: dStr,
                    present: uniqueEmps
                });
            }
            setWeeklyTrend(sevenDays);

        } catch (error) {
            logUnexpectedError('Error fetching admin dashboard data:', error);
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        fetchDashboardData();

        // Real-time synchronization for Admin Dashboard KPIs & Attendance
        const channel = supabase
            .channel('admin-dashboard-attendance-realtime')
            .on(
                'postgres_changes',
                { event: '*', schema: 'public', table: 'attendance' },
                () => {
                    fetchDashboardData();
                }
            )
            .subscribe();

        const handleLocalUpdate = () => {
            fetchDashboardData();
        };
        window.addEventListener('attendance_updated', handleLocalUpdate);

        const unsubRecover = onNetworkRecovered(() => {
            fetchDashboardData();
        });

        return () => {
            supabase.removeChannel(channel);
            unsubRecover();
            window.removeEventListener('attendance_updated', handleLocalUpdate);
        };
    }, []);

    // Filter by selected date
    const dayReports = useMemo(() => {
        return reports.filter(r => r.date === selectedDate);
    }, [reports, selectedDate]);

    // Executive KPI Calculations
    const kpis = useMemo(() => {
        const total = employees.length || 0;
        const presentReports = dayReports.filter(
            r => r.status !== 'absent' && r.status !== 'leave' && (r.check_in_time || r.check_in || r.status === 'completed' || r.status === 'working' || r.status === 'late')
        );
        const presentToday = presentReports.length;

        // Pending leaves
        const pendingLeavesCount = leaves.filter(l => l.status === 'pending').length;

        // On leave today (approved and selectedDate falls within start and end date)
        const approvedLeaveEmpIds = new Set(
            leaves
                .filter(l => l.status === 'approved' && l.start_date <= selectedDate && (l.end_date || l.start_date) >= selectedDate)
                .map(l => l.employee_id)
        );
        dayReports.forEach(r => {
            if (r.status === 'leave' && r.employee_id) approvedLeaveEmpIds.add(r.employee_id);
        });
        const onLeaveTodayCount = approvedLeaveEmpIds.size;

        const coveredEmpIds = new Set([
            ...presentReports.map(r => r.employee_id),
            ...approvedLeaveEmpIds
        ]);
        const absentToday = Math.max(0, total - coveredEmpIds.size);

        // Currently working (only open sessions on today's date that are not completed/absent/leave)
        const todayStr = getLocalDateStr();
        const workingCount = presentReports.filter(
            r => r.date === todayStr && !r.check_out_time && r.status !== 'completed'
        ).length;

        // Late arrivals (09:00 AM start, 09:00 AM - 09:30 AM on time, strictly after 9:30 AM is late)
        const lateCount = presentReports.filter(r => resolveRecordPunctuality(r).isLate).length;

        const attendancePct = total > 0 ? Math.round((presentToday / total) * 100) : 0;

        return {
            total,
            presentToday,
            absentToday,
            lateCount,
            workingCount,
            pendingLeavesCount,
            onLeaveTodayCount,
            attendancePct
        };
    }, [employees, dayReports, leaves, selectedDate]);

    // Department Distribution
    const departmentData = useMemo(() => {
        const counts = {};
        employees.forEach(emp => {
            const role = emp.job_role || 'General';
            counts[role] = (counts[role] || 0) + 1;
        });
        return Object.entries(counts).map(([name, count]) => ({
            name: name.length > 12 ? `${name.substring(0, 10)}...` : name,
            fullName: name,
            count
        }));
    }, [employees]);

    // Filtered Table Data
    const filteredReports = useMemo(() => {
        let result = dayReports;

        if (searchQuery.trim()) {
            const q = searchQuery.toLowerCase();
            result = result.filter(r => 
                (r.name && r.name.toLowerCase().includes(q)) ||
                (r.employee_id && r.employee_id.toLowerCase().includes(q)) ||
                (r.job_role && r.job_role.toLowerCase().includes(q))
            );
        }

        if (statusFilter !== 'all') {
            result = result.filter(r => r.status === statusFilter);
        }

        return result;
    }, [dayReports, searchQuery, statusFilter]);

    // Pagination slice
    const paginatedReports = useMemo(() => {
        const startIndex = (currentPage - 1) * itemsPerPage;
        return filteredReports.slice(startIndex, startIndex + itemsPerPage);
    }, [filteredReports, currentPage]);

    const totalPages = Math.ceil(filteredReports.length / itemsPerPage) || 1;

    const goToPreviousDay = () => {
        const current = new Date(selectedDate);
        current.setDate(current.getDate() - 1);
        setSelectedDate(current.toISOString().split('T')[0]);
        setCurrentPage(1);
    };

    const goToNextDay = () => {
        const current = new Date(selectedDate);
        const today = new Date();
        current.setDate(current.getDate() + 1);
        if (current <= today) {
            setSelectedDate(current.toISOString().split('T')[0]);
            setCurrentPage(1);
        }
    };

    const goToToday = () => {
        setSelectedDate(new Date().toISOString().split('T')[0]);
        setCurrentPage(1);
    };

    if (!user || user.role !== 'admin') return null;

    return (
        <Layout>
            <div className="dashboard-container animate-fade-in">
                {/* Header Section */}
                <div className="dashboard-header">
                    <div>
                        <h1 className="page-title">
                            <Briefcase className="title-icon" />
                            Workforce Management Console
                        </h1>
                        <p className="date-text" style={{ margin: '0.25rem 0 0 0' }}>
                            Live employee roster, daily attendance metrics, and operational performance.
                        </p>
                    </div>

                    {/* Date Navigation & Calendar */}
                    <div className="controls-section">
                        <button
                            onClick={goToPreviousDay}
                            className="nav-button"
                            title="Previous Day"
                        >
                            <ChevronLeft className="nav-icon" />
                        </button>

                        <div className="date-picker-container">
                            <button
                                onClick={() => setShowCalendar(!showCalendar)}
                                className="calendar-btn"
                            >
                                <Calendar className="calendar-icon text-amber-500" />
                                <span className="date-display">
                                    {new Date(selectedDate).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })}
                                </span>
                            </button>

                            {showCalendar && (
                                <div className="calendar-popup">
                                    <input
                                        type="date"
                                        value={selectedDate}
                                        onChange={(e) => {
                                            setSelectedDate(e.target.value);
                                            setShowCalendar(false);
                                            setCurrentPage(1);
                                        }}
                                        className="date-input"
                                        max={new Date().toISOString().split('T')[0]}
                                    />
                                    <button
                                        onClick={() => {
                                            goToToday();
                                            setShowCalendar(false);
                                        }}
                                        className="today-btn"
                                    >
                                        Today
                                    </button>
                                </div>
                            )}
                        </div>

                        <button
                            onClick={goToNextDay}
                            className="nav-button"
                            title="Next Day"
                            disabled={selectedDate === new Date().toISOString().split('T')[0]}
                        >
                            <ChevronRight className="nav-icon" />
                        </button>
                    </div>
                </div>

                {/* Quick Navigation Action Strip */}
                <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap' }}>
                    <Link to="/admin/broadcast" className="quick-action-link-btn" style={{ borderColor: '#fde68a', background: '#fffbeb' }}>
                        <Megaphone size={16} className="text-amber-500" />
                        <span style={{ color: '#b45309', fontWeight: 600 }}>Announcement Center</span>
                    </Link>
                    <Link to="/admin/scanner" className="quick-action-link-btn">
                        <Scan size={16} className="text-amber-500" />
                        <span>Attendance Scanner</span>
                    </Link>
                    <Link to="/admin/gps-attendance" className="quick-action-link-btn">
                        <Clock size={16} className="text-emerald-600" />
                        <span>GPS Geofence</span>
                    </Link>
                    <Link to="/admin/employees" className="quick-action-link-btn">
                        <Users size={16} className="text-blue-500" />
                        <span>Staff Directory</span>
                    </Link>
                    <Link to="/admin/leaves" className="quick-action-link-btn">
                        <Calendar size={16} className="text-emerald-500" />
                        <span>Review Leaves {kpis.pendingLeavesCount > 0 && `(${kpis.pendingLeavesCount})`}</span>
                    </Link>
                    <Link to="/admin/export" className="quick-action-link-btn">
                        <Download size={16} className="text-purple-500" />
                        <span>Export Excel/PDF</span>
                    </Link>
                </div>

                {/* Executive 8-Card KPI Overview */}
                <div className="kpi-metrics-grid">
                    <div className="kpi-card glass-card">
                        <div className="kpi-card-header">
                            <span className="kpi-title">Total Staff</span>
                            <div className="kpi-card-icon blue">
                                <Users size={16} />
                            </div>
                        </div>
                        <p className="kpi-number">{kpis.total}</p>
                        <span className="kpi-subtitle">Registered</span>
                    </div>

                    <div className="kpi-card glass-card">
                        <div className="kpi-card-header">
                            <span className="kpi-title">Present</span>
                            <div className="kpi-card-icon emerald">
                                <UserCheck size={16} />
                            </div>
                        </div>
                        <p className="kpi-number text-emerald-500">{kpis.presentToday}</p>
                        <span className="kpi-subtitle">Clocked In Today</span>
                    </div>

                    <div className="kpi-card glass-card">
                        <div className="kpi-card-header">
                            <span className="kpi-title">Absent</span>
                            <div className="kpi-card-icon red">
                                <UserX size={16} />
                            </div>
                        </div>
                        <p className="kpi-number text-red-500">{kpis.absentToday}</p>
                        <span className="kpi-subtitle">Not clocked in</span>
                    </div>

                    <div className="kpi-card glass-card">
                        <div className="kpi-card-header">
                            <span className="kpi-title">Late Today</span>
                            <div className="kpi-card-icon amber">
                                <Clock size={16} />
                            </div>
                        </div>
                        <p className="kpi-number text-amber-500">{kpis.lateCount}</p>
                        <span className="kpi-subtitle">After 9:30 AM</span>
                    </div>

                    <div className="kpi-card glass-card">
                        <div className="kpi-card-header">
                            <span className="kpi-title">Working Now</span>
                            <div className="kpi-card-icon emerald">
                                <CheckCircle2 size={16} />
                            </div>
                        </div>
                        <p className="kpi-number text-emerald-600">{kpis.workingCount}</p>
                        <span className="kpi-subtitle">Active Sessions</span>
                    </div>

                    <div className="kpi-card glass-card">
                        <div className="kpi-card-header">
                            <span className="kpi-title">Pending Leaves</span>
                            <div className="kpi-card-icon amber">
                                <AlertCircle size={16} />
                            </div>
                        </div>
                        <p className="kpi-number text-amber-600">{kpis.pendingLeavesCount}</p>
                        <span className="kpi-subtitle">Needs Action</span>
                    </div>

                    <div className="kpi-card glass-card">
                        <div className="kpi-card-header">
                            <span className="kpi-title">On Leave</span>
                            <div className="kpi-card-icon purple">
                                <Calendar size={16} />
                            </div>
                        </div>
                        <p className="kpi-number text-purple-500">{kpis.onLeaveTodayCount}</p>
                        <span className="kpi-subtitle">Approved Away</span>
                    </div>

                    <div className="kpi-card glass-card">
                        <div className="kpi-card-header">
                            <span className="kpi-title">Attendance</span>
                            <div className="kpi-card-icon emerald">
                                <Percent size={16} />
                            </div>
                        </div>
                        <p className="kpi-number">{kpis.attendancePct}%</p>
                        <span className="kpi-subtitle">Daily Turnout</span>
                    </div>
                </div>

                {/* Analytics Charts Overview */}
                <div className="charts-overview-grid">
                    {/* Weekly Turnout Trend */}
                    <div className="chart-panel glass-card">
                        <div className="chart-panel-header">
                            <h3 className="chart-panel-title">
                                <TrendingUp size={18} className="text-amber-500" />
                                7-Day Attendance Trend
                            </h3>
                            <span className="text-xs text-muted-foreground">Unique Check-ins</span>
                        </div>
                        <div style={{ height: '220px', width: '100%' }}>
                            <ResponsiveContainer width="100%" height={220} minWidth={0}>
                                <AreaChart data={weeklyTrend} margin={{ top: 10, right: 10, left: -25, bottom: 0 }}>
                                    <defs>
                                        <linearGradient id="amberGradient" x1="0" y1="0" x2="0" y2="1">
                                            <stop offset="5%" stopColor="#FFC107" stopOpacity={0.4}/>
                                            <stop offset="95%" stopColor="#FFC107" stopOpacity={0.0}/>
                                        </linearGradient>
                                    </defs>
                                    <XAxis dataKey="day" tick={{ fontSize: 12, fill: 'var(--muted-foreground)' }} axisLine={false} tickLine={false} />
                                    <YAxis tick={{ fontSize: 12, fill: 'var(--muted-foreground)' }} axisLine={false} tickLine={false} allowDecimals={false} />
                                    <Tooltip 
                                        contentStyle={{ 
                                            backgroundColor: 'var(--card)',
                                            backdropFilter: 'blur(16px)',
                                            borderRadius: '12px',
                                            border: '1px solid var(--border)',
                                            color: 'var(--foreground)'
                                        }}
                                        itemStyle={{ color: 'var(--primary)' }}
                                        labelStyle={{ color: 'var(--muted-foreground)' }}
                                        formatter={(val) => [`${val} Staff Present`, 'Attendance']}
                                    />
                                    <Area type="monotone" dataKey="present" stroke="#FFC107" strokeWidth={3} fillOpacity={1} fill="url(#amberGradient)" />
                                </AreaChart>
                            </ResponsiveContainer>
                        </div>
                    </div>

                    {/* Department Roster Breakdown */}
                    <div className="chart-panel glass-card">
                        <div className="chart-panel-header">
                            <h3 className="chart-panel-title">
                                <Users size={18} className="text-blue-500" />
                                Department Staffing
                            </h3>
                            <span className="text-xs text-muted-foreground">{employees.length} Staff</span>
                        </div>
                        <div style={{ height: '220px', width: '100%' }}>
                            <ResponsiveContainer width="100%" height={220} minWidth={0}>
                                <BarChart data={departmentData} layout="vertical" margin={{ top: 5, right: 20, left: 20, bottom: 5 }}>
                                    <XAxis type="number" hide />
                                    <YAxis type="category" dataKey="name" tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }} axisLine={false} tickLine={false} width={80} />
                                    <Tooltip 
                                        contentStyle={{ 
                                            backgroundColor: 'var(--card)',
                                            backdropFilter: 'blur(16px)',
                                            borderRadius: '12px',
                                            border: '1px solid var(--border)',
                                            color: 'var(--foreground)'
                                        }}
                                        itemStyle={{ color: 'var(--primary)' }}
                                        labelStyle={{ color: 'var(--muted-foreground)' }}
                                        formatter={(val, name, item) => [`${val} Employees`, item.payload.fullName]}
                                    />
                                    <Bar dataKey="count" fill="#3B82F6" radius={[0, 6, 6, 0]} barSize={16}>
                                        {departmentData.map((_, i) => (
                                            <Cell key={`cell-${i}`} fill={i % 2 === 0 ? '#FFC107' : '#D97706'} />
                                        ))}
                                    </Bar>
                                </BarChart>
                            </ResponsiveContainer>
                        </div>
                    </div>
                </div>

                {/* Daily Attendance Records Section */}
                <div className="desktop-table-card glass-card" style={{ padding: '1.5rem' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.25rem', flexWrap: 'wrap', gap: '1rem' }}>
                        <div>
                            <h2 style={{ fontSize: '1.125rem', fontWeight: '700', margin: 0 }}>
                                Attendance Roster for {selectedDate}
                            </h2>
                            <p style={{ fontSize: '0.8rem', color: 'var(--muted-foreground)', margin: '0.2rem 0 0 0' }}>
                                Showing {filteredReports.length} recorded shift{filteredReports.length === 1 ? '' : 's'}
                            </p>
                        </div>

                        {/* Search & Status Filter Bar */}
                        <div className="table-filter-bar" style={{ margin: 0 }}>
                            <div className="search-input-box">
                                <Search size={16} className="text-muted-foreground" />
                                <input 
                                    type="text" 
                                    placeholder="Search employee name, ID..." 
                                    value={searchQuery}
                                    onChange={(e) => {
                                        setSearchQuery(e.target.value);
                                        setCurrentPage(1);
                                    }}
                                />
                            </div>

                            <select 
                                value={statusFilter}
                                onChange={(e) => {
                                    setStatusFilter(e.target.value);
                                    setCurrentPage(1);
                                }}
                                style={{
                                    padding: '0.5rem 0.875rem',
                                    borderRadius: '12px',
                                    border: '1px solid var(--border)',
                                    background: 'var(--card)',
                                    color: 'var(--foreground)',
                                    fontSize: '0.85rem',
                                    fontWeight: '500',
                                    outline: 'none'
                                }}
                            >
                                <option value="all">All Statuses</option>
                                <option value="working">Currently Working</option>
                                <option value="completed">Completed Shifts</option>
                            </select>
                        </div>
                    </div>

                    {/* Table View */}
                    <div className="table-responsive">
                        <table className="reports-table">
                            <thead>
                                <tr>
                                    <th className="table-header-cell">Employee</th>
                                    <th className="table-header-cell">Employee ID</th>
                                    <th className="table-header-cell">Department / Role</th>
                                    <th className="table-header-cell">Check In</th>
                                    <th className="table-header-cell">Check Out</th>
                                    <th className="table-header-cell">Working Hours</th>
                                    <th className="table-header-cell">Status</th>
                                </tr>
                            </thead>
                            <tbody>
                                {loading ? (
                                    <tr><td colSpan="7" className="loading-cell">Loading attendance data...</td></tr>
                                ) : paginatedReports.length === 0 ? (
                                    <tr>
                                        <td colSpan="7" className="empty-cell" style={{ padding: '3rem 1rem' }}>
                                            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '0.5rem' }}>
                                                <UserX size={36} className="text-muted-foreground opacity-50" />
                                                <span style={{ fontWeight: 600 }}>No attendance records found for this date.</span>
                                                <span style={{ fontSize: '0.8rem', color: 'var(--muted-foreground)' }}>Use the date navigator above to inspect past records.</span>
                                            </div>
                                        </td>
                                    </tr>
                                ) : (
                                    paginatedReports.map((record, index) => (
                                        <tr key={record.id || index}>
                                            <td className="table-cell employee-name">{record.name}</td>
                                            <td className="table-cell">
                                                <span className="employee-id-badge">{record.employee_id}</span>
                                            </td>
                                            <td className="table-cell job-role">{record.job_role || 'Staff'}</td>
                                            <td className="table-cell time-cell">
                                                {record.check_in_time ? new Date(record.check_in_time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '--:--'}
                                            </td>
                                            <td className="table-cell time-cell">
                                                {record.check_out_time ? new Date(record.check_out_time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '--:--'}
                                            </td>
                                            <td className="table-cell total-hours">
                                                {formatDecimalHours(record.total_hours)}
                                            </td>
                                            <td className="table-cell">
                                                {(() => {
                                                    const isRowWorking = !record.check_out_time && record.status !== 'completed' && record.status !== 'absent' && record.date === getLocalDateStr();
                                                    return (
                                                        <span className={`status-badge ${isRowWorking ? 'working' : record.status === 'absent' ? 'absent' : 'completed'}`}>
                                                            {isRowWorking ? 'Working' : record.status === 'absent' ? 'Absent' : 'Completed'}
                                                        </span>
                                                    );
                                                })()}
                                            </td>
                                        </tr>
                                    ))
                                )}
                            </tbody>
                        </table>
                    </div>

                    {/* Pagination Controls */}
                    {totalPages > 1 && (
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: '1.25rem', paddingTop: '1rem', borderTop: '1px solid var(--border)' }}>
                            <span style={{ fontSize: '0.8rem', color: 'var(--muted-foreground)' }}>
                                Page {currentPage} of {totalPages} ({filteredReports.length} records)
                            </span>
                            <div style={{ display: 'flex', gap: '0.5rem' }}>
                                <button
                                    onClick={() => setCurrentPage(p => Math.max(1, p - 1))}
                                    disabled={currentPage === 1}
                                    className="nav-button"
                                    style={{ borderRadius: '8px', padding: '0.4rem 0.75rem', fontSize: '0.8rem' }}
                                >
                                    Previous
                                </button>
                                <button
                                    onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))}
                                    disabled={currentPage === totalPages}
                                    className="nav-button"
                                    style={{ borderRadius: '8px', padding: '0.4rem 0.75rem', fontSize: '0.8rem' }}
                                >
                                    Next
                                </button>
                            </div>
                        </div>
                    )}
                </div>

                {/* Instant QR Code Generator (Production Ready, No Mock Data) */}
                <QRCodeGenerator />

                {/* Work From Home & Dashboard Permissions Management */}
                <WfhPermissionSection 
                    employees={employees} 
                    onPermissionChanged={fetchDashboardData} 
                />
            </div>
        </Layout>
    );
}
