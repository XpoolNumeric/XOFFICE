import { useEffect, useState } from 'react';
import Layout from '../components/Layout';
import { supabase } from '../lib/supabase';
import { useAuth } from '../context/AuthContext';
import { Calendar, ArrowLeft, Clock, TrendingUp, ChevronLeft, ChevronRight } from 'lucide-react';
import { useParams, useNavigate } from 'react-router-dom';
import { formatDecimalHours } from '../utils/formatTime';
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, Cell } from 'recharts';
import { aggregateAttendanceByDate } from '../utils/attendance';
import './AdminEmployeeStats.css';

import { pageInfo } from '../utils/pageInfo';

export default function AdminEmployeeStats() {
    const { user } = useAuth();
    const { id } = useParams(); // Employee ID
    const navigate = useNavigate();

    const [employee, setEmployee] = useState(null);
    const [history, setHistory] = useState([]);
    const [view, setView] = useState('daily');
    const [chartData, setChartData] = useState([]);
    const [loading, setLoading] = useState(true);
    const [selectedDate, setSelectedDate] = useState(new Date());
    const [showCalendar, setShowCalendar] = useState(false);

    useEffect(() => {
        if (user && user.role !== 'admin') {
            navigate('/');
        } else {
            fetchEmployeeData();
        }
    }, [id, user]);

    useEffect(() => {
        if (history.length > 0) {
            processChartData();
        }
    }, [history, view, selectedDate]);

    const fetchEmployeeData = async () => {
        try {
            // Fetch Employee Details
            const { data: empData, error: empError } = await supabase
                .from('employees')
                .select('*')
                .eq('id', id)
                .single();

            if (empError) throw empError;
            setEmployee(empData);

            // Fetch History
            const { data: histData, error: histError } = await supabase
                .from('attendance')
                .select('*')
                .eq('employee_id', id)
                .order('date', { ascending: false });

            if (histError) throw histError;

            const aggregatedList = aggregateAttendanceByDate(histData || []);
            setHistory(aggregatedList);
        } catch (error) {
            console.error('Error fetching employee stats:', error);
        } finally {
            setLoading(false);
        }
    };

    const processChartData = () => {
        const now = new Date(selectedDate);
        let processed = [];

        if (view === 'daily') {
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
            for (let i = 11; i >= 0; i--) {
                const d = new Date(selectedDate);
                d.setDate(now.getDate() - (i * 7));
                const weekStart = new Date(d);
                weekStart.setDate(d.getDate() - d.getDay());
                const weekEnd = new Date(weekStart);
                weekEnd.setDate(weekStart.getDate() + 6);

                const weekLabel = `${weekStart.getDate()}/${weekStart.getMonth() + 1}`;

                let total = 0;
                history.forEach(h => {
                    const hDate = new Date(h.date);
                    if (hDate >= weekStart && hDate <= weekEnd) {
                        total += parseFloat(h.total_hours);
                    }
                });

                processed.push({
                    name: weekLabel,
                    hours: total
                });
            }
        } else if (view === 'monthly') {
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
                    hours: total
                });
            }
        }
        setChartData(processed);
    };

    if (loading) return <div className="loading-container">Loading...</div>;

    const totalHours = history.reduce((acc, curr) => acc + parseFloat(curr.total_hours), 0);
    const avgDaily = (history.length > 0 ? totalHours / history.length : 0);

    return (
        <Layout>
            <div className="stats-page-container">
                <div className="stats-header">
                    <div className="stats-title-group">
                        <button
                            onClick={() => navigate('/admin/employees')}
                            className="stats-back-btn"
                        >
                            <ArrowLeft className="h-6 w-6" />
                        </button>
                        <div>
                            <h1 className="employee-name-title">{employee?.name}</h1>
                            <p className="employee-subtitle">{employee?.job_role} • {employee?.employee_id}</p>
                        </div>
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
                            <ChevronLeft className="h-5 w-5 text-gray-600" />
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
                            <ChevronRight className="h-5 w-5 text-gray-600" />
                        </button>
                    </div>
                </div>

                <div className="stats-cards-grid">
                    <div className="overview-card glass-card">
                        <div className="card-icon-wrapper blue">
                            <Clock className="h-6 w-6" />
                        </div>
                        <div>
                            <p className="card-label">Total Worked Hours</p>
                            <p className="card-value">{formatDecimalHours(totalHours)}</p>
                        </div>
                    </div>
                    <div className="overview-card glass-card">
                        <div className="card-icon-wrapper green">
                            <TrendingUp className="h-6 w-6" />
                        </div>
                        <div>
                            <p className="card-label">Avg. Daily Hours</p>
                            <p className="card-value">{formatDecimalHours(avgDaily)}</p>
                        </div>
                    </div>
                </div>

                <div className="chart-section glass-card">
                    <div className="chart-header">
                        <h3 className="chart-title">Performance Timeline</h3>
                        <div className="view-toggle">
                            {['daily', 'weekly', 'monthly'].map((v) => (
                                <button
                                    key={v}
                                    onClick={() => setView(v)}
                                    className={`toggle-btn ${view === v ? 'active' : ''}`}
                                >
                                    {v.charAt(0).toUpperCase() + v.slice(1)}
                                </button>
                            ))}
                        </div>
                    </div>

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
            </div>
        </Layout>
    );
}
