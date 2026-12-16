import { useEffect, useState, useMemo, useCallback } from 'react';
import Layout from '../components/Layout';
import { supabase } from '../lib/supabase';
import { useAuth } from '../context/AuthContext';
import { 
    Download, 
    Calendar, 
    FileSpreadsheet, 
    FileText, 
    Clock, 
    Users, 
    ChevronLeft, 
    ChevronRight,
    CalendarRange,
    CheckCircle2,
    Filter,
    Layers,
    AlertCircle,
    Eye
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { exportToExcel, exportToPDF } from '../utils/exportToExcel';
import { aggregateAttendanceByEmployeeAndDate } from '../utils/attendance';
import { formatDecimalHours } from '../utils/formatTime';
import { autoCheckoutExpiredAttendance, getLocalDateStr } from '../services/autoCheckoutService';
import { addLocalDays, formatLocalDate } from '../utils/dateUtils';
import './AdminExport.css';

export default function AdminExport() {
    const { user } = useAuth();
    const navigate = useNavigate();

    const todayStr = useMemo(() => getLocalDateStr(), []);

    // Export Mode: 'daily' | 'weekly' | 'monthly' | 'custom'
    const [exportMode, setExportMode] = useState('weekly');

    // Date Range states
    const [startDate, setStartDate] = useState(() => {
        return addLocalDays(new Date(), -6); // Default 7 days back
    });
    const [endDate, setEndDate] = useState(todayStr);

    const [loading, setLoading] = useState(false);
    const [fetchingData, setFetchingData] = useState(false);
    const [records, setRecords] = useState([]);
    const [totalCount, setTotalCount] = useState(0);

    // Employee Selection Filter: 'all' | employeeId (UUID)
    const [selectedEmployeeId, setSelectedEmployeeId] = useState('all');
    const [employees, setEmployees] = useState([]);

    // Redirect if not admin
    useEffect(() => {
        if (user && user.role !== 'admin') {
            navigate('/');
        }
    }, [user, navigate]);

    // Fetch real employees list from database
    useEffect(() => {
        const fetchEmployeesList = async () => {
            try {
                const { data, error } = await supabase
                    .from('employees')
                    .select('id, name, employee_id, job_role')
                    .order('name');
                if (!error && data) {
                    setEmployees(data);
                }
            } catch (err) {
                console.error('Failed to load employees for export filter:', err);
            }
        };
        fetchEmployeesList();
    }, []);

    // Handle Quick Presets
    const applyPreset = (type) => {
        const end = new Date();

        if (type === 'today') {
            setExportMode('daily');
            setStartDate(todayStr);
            setEndDate(todayStr);
        } else if (type === 'last7days') {
            setExportMode('weekly');
            setStartDate(addLocalDays(end, -6));
            setEndDate(formatLocalDate(end));
        } else if (type === 'last30days') {
            setExportMode('monthly');
            setStartDate(addLocalDays(end, -29));
            setEndDate(formatLocalDate(end));
        } else if (type === 'thisMonth') {
            setExportMode('monthly');
            const monthStart = new Date(end.getFullYear(), end.getMonth(), 1);
            setStartDate(formatLocalDate(monthStart));
            setEndDate(formatLocalDate(end));
        }
    };

    // When mode changes, set logical default ranges
    const handleModeChange = (mode) => {
        setExportMode(mode);
        const end = new Date();

        if (mode === 'daily') {
            setStartDate(todayStr);
            setEndDate(todayStr);
        } else if (mode === 'weekly') {
            setStartDate(addLocalDays(end, -6));
            setEndDate(formatLocalDate(end));
        } else if (mode === 'monthly') {
            setStartDate(addLocalDays(end, -29));
            setEndDate(formatLocalDate(end));
        }
    };

    // When startDate changes in weekly or monthly mode, auto-align endDate
    const handleStartDateChange = (val) => {
        setStartDate(val);
        if (exportMode === 'weekly') {
            setEndDate(addLocalDays(val, 6));
        } else if (exportMode === 'monthly') {
            setEndDate(addLocalDays(val, 29));
        } else if (exportMode === 'daily') {
            setEndDate(val);
        }
    };

    // Fetch real attendance records for the selected range from Supabase
    const fetchRangeData = useCallback(async () => {
        if (!startDate || !endDate) return;
        setFetchingData(true);
        try {
            await autoCheckoutExpiredAttendance({ isAdmin: user?.role === 'admin', employeeId: user?.id });
            let query = supabase
                .from('attendance')
                .select(`
                    *,
                    employees!attendance_employee_id_fkey ( name, employee_id, job_role )
                `)
                .gte('date', startDate)
                .lte('date', endDate);

            if (selectedEmployeeId !== 'all') {
                query = query.eq('employee_id', selectedEmployeeId);
            }

            let { data, error } = await query
                .order('date', { ascending: false })
                .order('check_in_time', { ascending: true });

            if (error) {
                // Fallback join
                let fallbackQuery = supabase
                    .from('attendance')
                    .select(`
                        *,
                        employees!employee_id ( name, employee_id, job_role )
                    `)
                    .gte('date', startDate)
                    .lte('date', endDate);

                if (selectedEmployeeId !== 'all') {
                    fallbackQuery = fallbackQuery.eq('employee_id', selectedEmployeeId);
                }

                const fallback = await fallbackQuery
                    .order('date', { ascending: false })
                    .order('check_in_time', { ascending: true });
                data = fallback.data;
            }

            let aggregatedList = aggregateAttendanceByEmployeeAndDate(data || []);
            if (selectedEmployeeId !== 'all') {
                aggregatedList = aggregatedList.filter(r => r.employee_id === selectedEmployeeId);
            }
            setRecords(aggregatedList);
            setTotalCount(aggregatedList.length);
        } catch (err) {
            console.error('Error fetching export attendance data:', err);
        } finally {
            setFetchingData(false);
        }
    }, [startDate, endDate, selectedEmployeeId, user?.id, user?.role]);

    useEffect(() => {
        fetchRangeData();
    }, [fetchRangeData]);

    // Export handler (Excel & PDF for All or Specific Employee)
    const handleExport = async (format = 'excel') => {
        if (records.length === 0) {
            alert('No attendance records found for the selected date range and employee filter.');
            return;
        }

        setLoading(true);
        try {
            const selectedEmployee = employees.find(e => e.id === selectedEmployeeId);
            const empName = selectedEmployee ? selectedEmployee.name : '';
            const cleanEmpName = empName ? empName.replace(/[^a-zA-Z0-9_-]/g, '_') : '';

            const rangeLabel = startDate === endDate ? startDate : `${startDate}_to_${endDate}`;
            const filename = selectedEmployeeId !== 'all' && cleanEmpName
                ? `attendance_${cleanEmpName}_${rangeLabel}`
                : `attendance_${exportMode}_${rangeLabel}`;

            const reportTitle = selectedEmployeeId !== 'all' && empName
                ? `${empName} - Attendance Report (${startDate} to ${endDate})`
                : `${exportMode.toUpperCase()} Attendance Report (${startDate} to ${endDate})`;

            const sheetName = selectedEmployeeId !== 'all' && empName
                ? `${empName.slice(0, 28)} Report`
                : `${exportMode.charAt(0).toUpperCase() + exportMode.slice(1)} Report`;

            if (format === 'pdf') {
                await exportToPDF(records, filename, reportTitle);
            } else {
                await exportToExcel(records, filename, sheetName);
            }
        } catch (error) {
            console.error('Export error:', error);
            alert('Failed to export report: ' + error.message);
        } finally {
            setLoading(false);
        }
    };

    // Calculate duration in days between startDate and endDate
    const durationDays = useMemo(() => {
        if (!startDate || !endDate) return 1;
        const s = new Date(startDate);
        const e = new Date(endDate);
        const diff = Math.round((e - s) / (1000 * 60 * 60 * 24)) + 1;
        return diff > 0 ? diff : 1;
    }, [startDate, endDate]);

    const totalHoursFiltered = useMemo(() => {
        return records.reduce((sum, r) => sum + (parseFloat(r.total_hours) || 0), 0);
    }, [records]);

    if (!user || user.role !== 'admin') return null;

    return (
        <Layout>
            <div className="export-container">
                {/* Header */}
                <div className="export-header">
                    <div className="export-header-title-row">
                        <div className="export-header-icon-box">
                            <Download size={22} />
                        </div>
                        <div>
                            <h1 className="page-title">Export Reports</h1>
                            <p className="page-subtitle">Download official organization attendance data in Excel or PDF</p>
                        </div>
                    </div>
                </div>

                {/* Period Selector Tabs */}
                <div className="export-mode-tabs-bar">
                    <button
                        type="button"
                        onClick={() => handleModeChange('daily')}
                        className={`export-tab-btn ${exportMode === 'daily' ? 'active' : ''}`}
                    >
                        <Clock size={16} />
                        <span>Daily Report (1 Day)</span>
                    </button>
                    <button
                        type="button"
                        onClick={() => handleModeChange('weekly')}
                        className={`export-tab-btn ${exportMode === 'weekly' ? 'active' : ''}`}
                    >
                        <Calendar size={16} />
                        <span>Weekly Report (7 Days)</span>
                    </button>
                    <button
                        type="button"
                        onClick={() => handleModeChange('monthly')}
                        className={`export-tab-btn ${exportMode === 'monthly' ? 'active' : ''}`}
                    >
                        <CalendarRange size={16} />
                        <span>Monthly Report (30 Days)</span>
                    </button>
                    <button
                        type="button"
                        onClick={() => handleModeChange('custom')}
                        className={`export-tab-btn ${exportMode === 'custom' ? 'active' : ''}`}
                    >
                        <Layers size={16} />
                        <span>Custom Date Range</span>
                    </button>
                </div>

                {/* Range Selector & Quick Presets Card */}
                <div className="date-selector-card glass-card">
                    <div className="range-controls-header">
                        <div className="range-title-group">
                            <Calendar className="h-5 w-5 text-amber-500" />
                            <span className="range-title">
                                {exportMode === 'daily' && 'Select Single Date'}
                                {exportMode === 'weekly' && 'Selected 7-Day Window'}
                                {exportMode === 'monthly' && 'Selected 30-Day Window'}
                                {exportMode === 'custom' && 'Select Any Custom Date Range'}
                            </span>
                            <span className="range-duration-badge">
                                {durationDays} {durationDays === 1 ? 'Day' : 'Days'} Selected
                            </span>
                        </div>

                        {/* Quick Preset Buttons */}
                        <div className="range-presets-row">
                            <button 
                                type="button" 
                                onClick={() => applyPreset('today')} 
                                className="range-preset-pill"
                            >
                                Today
                            </button>
                            <button 
                                type="button" 
                                onClick={() => applyPreset('last7days')} 
                                className={`range-preset-pill ${exportMode === 'weekly' ? 'highlight' : ''}`}
                            >
                                Last 7 Days
                            </button>
                            <button 
                                type="button" 
                                onClick={() => applyPreset('last30days')} 
                                className={`range-preset-pill ${exportMode === 'monthly' ? 'highlight' : ''}`}
                            >
                                Last 30 Days
                            </button>
                        </div>
                    </div>

                    {/* Inputs */}
                    <div className="date-inputs-row">
                        <div className="date-input-field">
                            <label className="date-field-label">From Date</label>
                            <input
                                type="date"
                                value={startDate}
                                onChange={(e) => handleStartDateChange(e.target.value)}
                                className="date-input"
                                max={todayStr}
                            />
                        </div>

                        {exportMode !== 'daily' && (
                            <div className="date-input-field">
                                <label className="date-field-label">To Date</label>
                                <input
                                    type="date"
                                    value={endDate}
                                    onChange={(e) => setEndDate(e.target.value)}
                                    className="date-input"
                                    min={startDate}
                                    max={todayStr}
                                />
                            </div>
                        )}

                        <div className="date-input-field date-employee-field">
                            <label className="date-field-label">Employees</label>
                            <div className="employee-select-wrapper">
                                <select
                                    value={selectedEmployeeId}
                                    onChange={(e) => setSelectedEmployeeId(e.target.value)}
                                    className="date-input employee-select"
                                >
                                    <option value="all">All</option>
                                    {employees.map((emp) => (
                                        <option key={emp.id} value={emp.id}>
                                            {emp.name} {emp.employee_id ? `(${emp.employee_id})` : ''}
                                        </option>
                                    ))}
                                </select>
                            </div>
                        </div>
                    </div>
                </div>

                {/* Export Action Cards Grid */}
                <div className="export-action-cards-grid">
                    {/* Excel Export Card */}
                    <div className="export-action-card excel-card">
                        <div className="card-top-row">
                            <div className="card-format-badge excel">
                                <FileSpreadsheet size={24} />
                            </div>
                            <span className="card-file-type">.XLSX FORMAT</span>
                        </div>
                        <h3 className="card-heading">Microsoft Excel Report</h3>
                        <p className="card-desc">
                            Full spreadsheet containing employee details, check-in/out timestamps, status, and calculated work hours.
                        </p>
                        <div className="card-records-chip">
                            <Users size={14} />
                            <span>{totalCount} Active Records Ready</span>
                        </div>
                        <button
                            type="button"
                            onClick={() => handleExport('excel')}
                            className="btn-download-export excel"
                            disabled={loading || fetchingData || totalCount === 0}
                        >
                            <Download size={16} />
                            <span>{loading ? 'Generating Excel...' : 'Download Excel (.xlsx)'}</span>
                        </button>
                    </div>

                    {/* PDF Export Card */}
                    <div className="export-action-card pdf-card">
                        <div className="card-top-row">
                            <div className="card-format-badge pdf">
                                <FileText size={24} />
                            </div>
                            <span className="card-file-type">.PDF FORMAT</span>
                        </div>
                        <h3 className="card-heading">Executive PDF Document</h3>
                        <p className="card-desc">
                            Professional, print-ready document with official headers, summary statistics, and structured tables.
                        </p>
                        <div className="card-records-chip">
                            <Users size={14} />
                            <span>{totalCount} Active Records Ready</span>
                        </div>
                        <button
                            type="button"
                            onClick={() => handleExport('pdf')}
                            className="btn-download-export pdf"
                            disabled={loading || fetchingData || totalCount === 0}
                        >
                            <Download size={16} />
                            <span>{loading ? 'Generating PDF...' : 'Download PDF (.pdf)'}</span>
                        </button>
                    </div>
                </div>

                {/* Real Data Preview Section */}
                <div className="export-preview-card glass-card">
                    <div className="preview-header">
                        <div className="preview-title-group">
                            <Eye size={18} className="text-amber-500" />
                            <h4 className="preview-title">Real Data Preview ({records.length} {records.length === 1 ? 'Entry' : 'Entries'})</h4>
                        </div>
                        <div className="preview-range-tags">
                            <span className="preview-range-text">
                                {startDate} {startDate !== endDate && `→ ${endDate}`}
                            </span>
                            {selectedEmployeeId !== 'all' && (
                                <span className="preview-employee-badge">
                                    {employees.find(e => e.id === selectedEmployeeId)?.name || 'Filtered Employee'}
                                </span>
                            )}
                        </div>
                    </div>

                    {fetchingData ? (
                        <div className="preview-loading-state">
                            <div className="spinner-border"></div>
                            <span>Fetching live records from database...</span>
                        </div>
                    ) : records.length === 0 ? (
                        <div className="preview-empty-state">
                            <AlertCircle size={24} className="text-muted-foreground" />
                            <p>No attendance records logged in database for this date range.</p>
                            <span className="sub">Select another date or range above to download available records.</span>
                        </div>
                    ) : (
                        <div className="preview-table-container">
                            <table className="preview-table">
                                <thead>
                                    <tr>
                                        <th>Employee</th>
                                        <th>Role</th>
                                        <th>Date</th>
                                        <th>Check In</th>
                                        <th>Check Out</th>
                                        <th>Total Hours</th>
                                        <th>Status</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {records.slice(0, 10).map((r, i) => (
                                        <tr key={r.id || `${r.employee_id}-${r.date}-${i}`}>
                                            <td className="font-semibold text-foreground">
                                                {r.employees?.name || r.name || 'Staff Member'}
                                                <div className="text-xs text-muted-foreground">{r.employees?.employee_id || r.employee_id}</div>
                                            </td>
                                            <td>{r.employees?.job_role || r.job_role || 'Staff'}</td>
                                            <td>{r.date}</td>
                                            <td>{r.check_in_time ? new Date(r.check_in_time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '-'}</td>
                                            <td>
                                                {r.check_out_time
                                                    ? new Date(r.check_out_time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
                                                    : (r.date === todayStr && r.status !== 'absent' && r.status !== 'completed' ? 'Working' : '-')}
                                            </td>
                                            <td className="font-bold text-amber-600">{formatDecimalHours(r.total_hours)}</td>
                                            <td>
                                                <span className={`status-pill ${r.status || 'completed'}`}>
                                                    {r.status || 'completed'}
                                                </span>
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                            {records.length > 10 && (
                                <div className="preview-more-count">
                                    + {records.length - 10} more records included in the downloaded file
                                </div>
                            )}
                        </div>
                    )}
                </div>
            </div>
        </Layout>
    );
}
