import { useEffect, useState } from 'react';
import Layout from '../components/Layout';
import { supabase } from '../lib/supabase';
import { useAuth } from '../context/AuthContext';
import { Users, Calendar, ChevronLeft, ChevronRight } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { formatDecimalHours } from '../utils/formatTime';
import { aggregateAttendanceByEmployeeAndDate } from '../utils/attendance';
import './AdminDashboard.css';

export default function AdminDashboard() {
    const { user } = useAuth();
    const navigate = useNavigate();
    const [reports, setReports] = useState([]);
    const [filteredReports, setFilteredReports] = useState([]);
    const [loading, setLoading] = useState(true);
    const [selectedDate, setSelectedDate] = useState(new Date().toISOString().split('T')[0]);
    const [showCalendar, setShowCalendar] = useState(false);

    // Protect Admin Route
    useEffect(() => {
        if (user && user.role !== 'admin') {
            navigate('/');
        }
    }, [user, navigate]);

    useEffect(() => {
        fetchReports();
    }, []);

    const fetchReports = async () => {
        try {
            setLoading(true);
            const { data, error } = await supabase
                .from('attendance')
                .select(`
                  *,
                  employees!employee_id ( name, employee_id, job_role )
                `)
                .order('date', { ascending: false });

            if (error) throw error;

            const aggregatedList = aggregateAttendanceByEmployeeAndDate(data || []);
            setReports(aggregatedList);
            filterByDate(aggregatedList, selectedDate);
        } catch (error) {
            console.error('Error fetching admin reports:', error);
        } finally {
            setLoading(false);
        }
    };

    const filterByDate = (data, dateStr) => {
        if (!dateStr) {
            setFilteredReports(data);
            return;
        }
        const filtered = data.filter(record => record.date === dateStr);
        setFilteredReports(filtered);
    };

    useEffect(() => {
        filterByDate(reports, selectedDate);
    }, [selectedDate, reports]);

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

    const goToToday = () => {
        setSelectedDate(new Date().toISOString().split('T')[0]);
    };

    if (!user || user.role !== 'admin') return null;

    return (
        <Layout>
            <div className="dashboard-container">
                <div className="dashboard-header">
                    <h1 className="page-title">
                        <Users className="title-icon" />
                        Admin Panel - All Employee Reports
                    </h1>

                    {/* Calendar Date Picker */}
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
                                <Calendar className="calendar-icon" />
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
                        >
                            <ChevronRight className="nav-icon" />
                        </button>
                    </div>
                </div>

                {/* Desktop Table View */}
                <div className="table-card glass-card">
                    <div className="table-wrapper">
                        <table className="reports-table">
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
                                {loading ? (
                                    <tr><td colSpan="7" className="table-message">Loading...</td></tr>
                                ) : filteredReports.length === 0 ? (
                                    <tr><td colSpan="7" className="table-message">No records found for {new Date(selectedDate).toLocaleDateString()}.</td></tr>
                                ) : (
                                    filteredReports.map((record, index) => (
                                        <tr key={record.id} className="animate-slide-up" style={{ animationDelay: `${index * 50}ms`, animationFillMode: 'backwards' }}>
                                            <td>
                                                <div className="employee-name">{record.employees?.name || 'Unknown'}</div>
                                                <div className="employee-id">{record.employees?.employee_id}</div>
                                            </td>
                                            <td className="role-text">
                                                {record.employees?.job_role || 'Staff'}
                                            </td>
                                            <td className="date-cell">
                                                {new Date(record.date).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}
                                            </td>
                                            <td className="time-cell">
                                                {new Date(record.check_in_time).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}
                                            </td>
                                            <td className="time-cell">
                                                {record.check_out_time 
                                                    ? new Date(record.check_out_time).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
                                                    : '-'
                                                }
                                            </td>
                                            <td className="hours-cell font-mono">
                                                {formatDecimalHours(record.total_hours)}
                                            </td>
                                            <td>
                                                <span className={`status-badge ${record.status}`}>
                                                    {record.status}
                                                </span>
                                            </td>
                                        </tr>
                                    ))
                                )}
                            </tbody>
                        </table>
                    </div>
                </div>

            </div>
        </Layout>
    );
}
