import { useEffect, useState } from 'react';
import Layout from '../components/Layout';
import { supabase } from '../lib/supabase';
import { useAuth } from '../context/AuthContext';
import { Download, Calendar, FileSpreadsheet, FileText, Clock, Users, ChevronLeft, ChevronRight } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { exportToExcel, exportToPDF, getDateRange } from '../utils/exportToExcel';
import { aggregateAttendanceByEmployeeAndDate } from '../utils/attendance';
import './AdminExport.css';

export default function AdminExport() {
    const { user } = useAuth();
    const navigate = useNavigate();
    const [loading, setLoading] = useState(false);
    const [selectedDate, setSelectedDate] = useState(new Date().toISOString().split('T')[0]);
    const [exportCounts, setExportCounts] = useState({ daily: 0, weekly: 0, monthly: 0 });

    useEffect(() => {
        if (user && user.role !== 'admin') {
            navigate('/');
        } else {
            fetchExportCounts();
        }
    }, [user, navigate, selectedDate]);

    const fetchExportCounts = async () => {
        try {
            const dailyRange = getDateRange(selectedDate, 'daily');
            const weeklyRange = getDateRange(selectedDate, 'weekly');
            const monthlyRange = getDateRange(selectedDate, 'monthly');

            // Count records for each period
            const [dailyResult, weeklyResult, monthlyResult] = await Promise.all([
                supabase.from('attendance').select('id', { count: 'exact' })
                    .eq('date', dailyRange.startDate),
                supabase.from('attendance').select('id', { count: 'exact' })
                    .gte('date', weeklyRange.startDate).lte('date', weeklyRange.endDate),
                supabase.from('attendance').select('id', { count: 'exact' })
                    .gte('date', monthlyRange.startDate).lte('date', monthlyRange.endDate)
            ]);

            setExportCounts({
                daily: dailyResult.count || 0,
                weekly: weeklyResult.count || 0,
                monthly: monthlyResult.count || 0
            });
        } catch (error) {
            console.error('Error fetching counts:', error);
        }
    };

    const handleExport = async (period, format = 'excel') => {
        setLoading(true);
        try {
            const { startDate, endDate } = getDateRange(selectedDate, period);

            let query = supabase
                .from('attendance')
                .select(`
                    *,
                    employees!employee_id ( name, employee_id, job_role )
                `)
                .order('date', { ascending: false });

            if (period === 'daily') {
                query = query.eq('date', startDate);
            } else {
                query = query.gte('date', startDate).lte('date', endDate);
            }

            const { data, error } = await query;
            if (error) throw error;

            const aggregatedList = aggregateAttendanceByEmployeeAndDate(data || []);

            const filename = `attendance_${period}_${selectedDate}`;
            const sheetName = `${period.charAt(0).toUpperCase() + period.slice(1)} Report`;

            if (format === 'pdf') {
                await exportToPDF(aggregatedList, filename, sheetName);
            } else {
                await exportToExcel(aggregatedList, filename, sheetName);
            }
        } catch (error) {
            console.error('Export error:', error);
            alert('Failed to export data: ' + error.message);
        } finally {
            setLoading(false);
        }
    };

    const goToPreviousDay = () => {
        const current = new Date(selectedDate);
        current.setDate(current.getDate() - 1);
        setSelectedDate(current.toISOString().split('T')[0]);
    };

    const goToNextDay = () => {
        const current = new Date(selectedDate);
        const today = new Date();
        current.setDate(current.getDate() + 1);
        if (current <= today) {
            setSelectedDate(current.toISOString().split('T')[0]);
        }
    };

    if (!user || user.role !== 'admin') return null;

    return (
        <Layout>
            <div className="export-container">
                <div className="export-header">
                    <h1 className="page-title">
                        <Download className="title-icon" />
                        Export Reports
                    </h1>
                    <p className="page-subtitle">Download attendance data in Excel format</p>
                </div>

                {/* Date Selector */}
                <div className="date-selector-card glass-card">
                    <div className="date-selector-header">
                        <Calendar className="h-5 w-5 text-yellow-600" />
                        <span>Select Reference Date</span>
                    </div>
                    <div className="date-controls">
                        <button onClick={goToPreviousDay} className="nav-btn">
                            <ChevronLeft className="h-5 w-5" />
                        </button>
                        <input
                            type="date"
                            value={selectedDate}
                            onChange={(e) => setSelectedDate(e.target.value)}
                            className="date-input"
                            max={new Date().toISOString().split('T')[0]}
                        />
                        <button onClick={goToNextDay} className="nav-btn">
                            <ChevronRight className="h-5 w-5" />
                        </button>
                    </div>
                </div>

                {/* Export Options */}
                <div className="export-grid">
                    {/* Daily Export */}
                    <div className="export-card daily glass-card">
                        <div className="card-icon-wrapper">
                            <Clock className="h-8 w-8" />
                        </div>
                        <h3 className="card-title">Daily Report</h3>
                        <p className="card-description">
                            Export attendance for <strong>{new Date(selectedDate).toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' })}</strong>
                        </p>
                        <div className="record-count">
                            <Users className="h-4 w-4" />
                            <span>{exportCounts.daily} records</span>
                        </div>
                        <div className="export-action-group">
                            <button
                                onClick={() => handleExport('daily', 'excel')}
                                className="export-btn excel"
                                disabled={loading || exportCounts.daily === 0}
                            >
                                <FileSpreadsheet className="h-4 w-4" />
                                <span>Excel</span>
                            </button>
                            <button
                                onClick={() => handleExport('daily', 'pdf')}
                                className="export-btn pdf"
                                disabled={loading || exportCounts.daily === 0}
                            >
                                <FileText className="h-4 w-4" />
                                <span>PDF</span>
                            </button>
                        </div>
                    </div>

                    {/* Weekly Export */}
                    <div className="export-card weekly glass-card">
                        <div className="card-icon-wrapper">
                            <Calendar className="h-8 w-8" />
                        </div>
                        <h3 className="card-title">Weekly Report</h3>
                        <p className="card-description">
                            Export last 7 days of attendance data ending on selected date
                        </p>
                        <div className="record-count">
                            <Users className="h-4 w-4" />
                            <span>{exportCounts.weekly} records</span>
                        </div>
                        <div className="export-action-group">
                            <button
                                onClick={() => handleExport('weekly', 'excel')}
                                className="export-btn excel"
                                disabled={loading || exportCounts.weekly === 0}
                            >
                                <FileSpreadsheet className="h-4 w-4" />
                                <span>Excel</span>
                            </button>
                            <button
                                onClick={() => handleExport('weekly', 'pdf')}
                                className="export-btn pdf"
                                disabled={loading || exportCounts.weekly === 0}
                            >
                                <FileText className="h-4 w-4" />
                                <span>PDF</span>
                            </button>
                        </div>
                    </div>

                    {/* Monthly Export */}
                    <div className="export-card monthly glass-card">
                        <div className="card-icon-wrapper">
                            <FileSpreadsheet className="h-8 w-8" />
                        </div>
                        <h3 className="card-title">Monthly Report</h3>
                        <p className="card-description">
                            Export last 30 days of attendance data ending on selected date
                        </p>
                        <div className="record-count">
                            <Users className="h-4 w-4" />
                            <span>{exportCounts.monthly} records</span>
                        </div>
                        <div className="export-action-group">
                            <button
                                onClick={() => handleExport('monthly', 'excel')}
                                className="export-btn excel"
                                disabled={loading || exportCounts.monthly === 0}
                            >
                                <FileSpreadsheet className="h-4 w-4" />
                                <span>Excel</span>
                            </button>
                            <button
                                onClick={() => handleExport('monthly', 'pdf')}
                                className="export-btn pdf"
                                disabled={loading || exportCounts.monthly === 0}
                            >
                                <FileText className="h-4 w-4" />
                                <span>PDF</span>
                            </button>
                        </div>
                    </div>
                </div>

                {/* Info Section */}
                <div className="info-card glass-card">
                    <h4>Export Information</h4>
                    <ul>
                        <li>Files can be downloaded in Microsoft Excel (<strong>.xlsx</strong>) or Adobe PDF (<strong>.pdf</strong>) formats</li>
                        <li>On Android, files are securely saved in a separate local directory: <strong>Documents/Xoffice Documents/</strong></li>
                        <li>Data includes: Employee Name, ID, Role, Date, Check In/Out times, Total Hours, Status</li>
                        <li>Multiple check-ins on the same day are aggregated into single entries</li>
                    </ul>
                </div>
            </div>
        </Layout>
    );
}
