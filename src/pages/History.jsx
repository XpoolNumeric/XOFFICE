import { useEffect, useState } from 'react';
import Layout from '../components/Layout';
import { supabase } from '../lib/supabase';
import { useAuth } from '../context/AuthContext';
import { Calendar, ChevronLeft, ChevronRight } from 'lucide-react';
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, Cell } from 'recharts';
import { formatDecimalHours } from '../utils/formatTime';
import { aggregateAttendanceByDate } from '../utils/attendance';
import './History.css';

import { pageInfo } from '../utils/pageInfo';

export default function History() {
    const { user } = useAuth();
    const [history, setHistory] = useState([]);
    const [loading, setLoading] = useState(true);

    const [view, setView] = useState('daily'); // daily, weekly, monthly
    const [chartData, setChartData] = useState([]);
    const [selectedDate, setSelectedDate] = useState(new Date());
    const [showCalendar, setShowCalendar] = useState(false);

    useEffect(() => {
        fetchHistory();
    }, [user]);

    const fetchHistory = async () => {
        try {
            const { data, error } = await supabase
                .from('attendance')
                .select('*')
                .eq('employee_id', user.id)
                .order('date', { ascending: false });

            if (error) throw error;

            const aggregatedList = aggregateAttendanceByDate(data || []);
            setHistory(aggregatedList);
        } catch (error) {
            console.error('Error fetching history:', error);
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        if (history.length > 0) {
            processChartData();
        }
    }, [history, view, selectedDate]);

    const processChartData = () => {
        const now = new Date(selectedDate);
        let processed = [];

        if (view === 'daily') {
            // Last 30 days from selected date
            for (let i = 29; i >= 0; i--) {
                const d = new Date(selectedDate);
                d.setDate(now.getDate() - i);
                const dateStr = d.toISOString().split('T')[0];
                const record = history.find(h => h.date === dateStr);
                processed.push({
                    name: d.toLocaleDateString('en-US', { day: 'numeric', month: 'short' }),
                    hours: record ? parseFloat(record.total_hours) : 0,
                    date: dateStr
                });
            }
        } else if (view === 'weekly') {
            // Last 12 weeks from selected date
            for (let i = 11; i >= 0; i--) {
                const d = new Date(selectedDate);
                d.setDate(now.getDate() - (i * 7));
                const weekStart = new Date(d);
                weekStart.setDate(d.getDate() - d.getDay()); // Start of week (Sunday)
                const weekEnd = new Date(weekStart);
                weekEnd.setDate(weekStart.getDate() + 6);

                const weekLabel = `${weekStart.getDate()}/${weekStart.getMonth() + 1}`;

                // Aggregate hours for this week
                let total = 0;
                history.forEach(h => {
                    const hDate = new Date(h.date);
                    if (hDate >= weekStart && hDate <= weekEnd) {
                        total += parseFloat(h.total_hours);
                    }
                });

                processed.push({
                    name: weekLabel,
                    hours: total,
                    fullDate: `Week of ${weekStart.toLocaleDateString()}`
                });
            }
        } else if (view === 'monthly') {
            // Last 12 months from selected date
            for (let i = 11; i >= 0; i--) {
                const d = new Date(selectedDate);
                d.setMonth(now.getMonth() - i);
                const monthLabel = d.toLocaleDateString('en-US', { month: 'short', year: '2-digit' });
                const monthStart = new Date(d.getFullYear(), d.getMonth(), 1);
                const monthEnd = new Date(d.getFullYear(), d.getMonth() + 1, 0);

                let total = 0;
                history.forEach(h => {
                    const hDate = new Date(h.date);
                    if (hDate >= monthStart && hDate <= monthEnd) {
                        total += parseFloat(h.total_hours);
                    }
                });

                processed.push({
                    name: monthLabel,
                    hours: total,
                    fullDate: monthLabel
                });
            }
        }

        setChartData(processed);
    };

    return (
        <Layout>
            <div className="history-container">
                <div className="history-header">
                    <h1 className="page-title">
                        <Calendar className="title-icon" />
                        My Attendance History
                    </h1>
                    <div className="view-selector">
                        {['daily', 'weekly', 'monthly'].map((v) => (
                            <button
                                key={v}
                                onClick={() => setView(v)}
                                className={`view-btn ${view === v ? 'active' : ''}`}
                            >
                                {v.charAt(0).toUpperCase() + v.slice(1)}
                            </button>
                        ))}
                    </div>

                    {/* Calendar Date Picker */}
                    <div className="date-controls">
                        <button
                            onClick={() => {
                                const newDate = new Date(selectedDate);
                                newDate.setDate(newDate.getDate() - (view === 'daily' ? 30 : view === 'weekly' ? 84 : 365));
                                setSelectedDate(newDate);
                            }}
                            className="nav-arrow-btn"
                            title="Previous Period"
                        >
                            <ChevronLeft className="h-5 w-5" />
                        </button>

                        <div className="date-picker-wrapper">
                            <button
                                onClick={() => setShowCalendar(!showCalendar)}
                                className="date-picker-btn"
                            >
                                <Calendar className="calendar-icon" />
                                <span className="date-text">
                                    {selectedDate.toLocaleDateString('en-US', { month: 'short', year: 'numeric' })}
                                </span>
                            </button>

                            {showCalendar && (
                                <div className="date-popup">
                                    <input
                                        type="date"
                                        value={selectedDate.toISOString().split('T')[0]}
                                        onChange={(e) => {
                                            setSelectedDate(new Date(e.target.value));
                                            setShowCalendar(false);
                                        }}
                                        className="date-input"
                                    />
                                    <button
                                        onClick={() => {
                                            setSelectedDate(new Date());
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
                            onClick={() => {
                                const newDate = new Date(selectedDate);
                                newDate.setDate(newDate.getDate() + (view === 'daily' ? 30 : view === 'weekly' ? 84 : 365));
                                if (newDate <= new Date()) setSelectedDate(newDate);
                            }}
                            className="nav-arrow-btn"
                            title="Next Period"
                        >
                            <ChevronRight className="h-5 w-5" />
                        </button>
                    </div>
                </div>

                {/* Analytics Chart */}
                <div className="charts-card glass-card">
                    <h3 className="chart-title">Hours Timeline</h3>
                    <div className="chart-container">
                        <ResponsiveContainer width="100%" height="100%">
                            <BarChart data={chartData} margin={{ top: 10, right: 10, left: -20, bottom: 0 }}>
                                <XAxis
                                    dataKey="name"
                                    axisLine={false}
                                    tickLine={false}
                                    tick={{ fontSize: 12, fill: 'var(--muted-foreground)' }}
                                    dy={10}
                                />
                                <YAxis
                                    axisLine={false}
                                    tickLine={false}
                                    tick={{ fontSize: 12, fill: 'var(--muted-foreground)' }}
                                />
                                <Tooltip
                                    cursor={{ fill: 'var(--muted)', radius: 8 }}
                                    contentStyle={{ 
                                        backgroundColor: 'var(--card)', 
                                        border: '1px solid var(--border)', 
                                        borderRadius: 'var(--radius)', 
                                        boxShadow: 'var(--shadow)',
                                        color: 'var(--foreground)'
                                    }}
                                    itemStyle={{ color: 'var(--foreground)' }}
                                    labelStyle={{ color: 'var(--muted-foreground)' }}
                                    formatter={(value) => [formatDecimalHours(value), 'Hours']}
                                />
                                <Bar dataKey="hours" radius={[4, 4, 0, 0]} barSize={view === 'daily' ? 16 : 32}>
                                    {chartData.map((entry, index) => (
                                        <Cell 
                                            key={`cell-${index}`} 
                                            fill={entry.hours > (view === 'daily' ? 8 : view === 'weekly' ? 40 : 160) ? 'var(--success)' : 'var(--primary)'} 
                                        />
                                    ))}
                                </Bar>
                            </BarChart>
                        </ResponsiveContainer>
                    </div>
                </div>

                <div className="history-table-card glass-card">
                    <div className="table-responsive">
                        <table className="history-table">
                            <thead>
                                <tr>
                                    <th className="table-header">Date</th>
                                    <th className="table-header">Check In</th>
                                    <th className="table-header">Check Out</th>
                                    <th className="table-header">Total Hours</th>
                                    <th className="table-header">Status</th>
                                </tr>
                            </thead>
                            <tbody>
                                {loading ? (
                                    <tr><td colSpan="5" className="loading-cell">Loading...</td></tr>
                                ) : history.length === 0 ? (
                                    <tr><td colSpan="5" className="empty-cell">No records found.</td></tr>
                                ) : (
                                    history.map((record, index) => (
                                        <tr key={record.id} className="animate-slide-up-row" style={{ animationDelay: `${index * 50}ms`, animationFillMode: 'backwards' }}>
                                            <td className="table-cell date-cell">
                                                {new Date(record.date).toLocaleDateString()}
                                            </td>
                                            <td className="table-cell">
                                                {record.check_in_time
                                                    ? new Date(record.check_in_time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
                                                    : '-'}
                                            </td>
                                            <td className="table-cell">
                                                {record.check_out_time
                                                    ? new Date(record.check_out_time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
                                                    : '-'}
                                            </td>
                                            <td className="table-cell hours-cell">
                                                {record.total_hours ? formatDecimalHours(record.total_hours) : '-'}
                                            </td>
                                            <td className="table-cell">
                                                <span className={`status-badge ${record.status === 'completed' ? 'completed' : 'pending'}`}>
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
