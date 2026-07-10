import { useEffect, useState, useCallback } from 'react';
import Layout from '../components/Layout';
import { supabase } from '../lib/supabase';
import { useAuth } from '../context/AuthContext';
import { useAttendance } from '../context/AttendanceContext';
import { Clock, CheckCircle, PlayCircle, StopCircle, TrendingUp } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { formatDecimalHours } from '../utils/formatTime';
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, Cell } from 'recharts';
import VerificationModal from '../components/VerificationModal';
import './Dashboard.css';

export default function Dashboard() {
    const { user } = useAuth();
    const {
        currentSession,
        isWorking,
        elapsed,
        loadingSession,
        checkIn,
        checkOut,
        showVerification,
        verificationTimeLeft,
        verifySession
    } = useAttendance();

    const [currentTime, setCurrentTime] = useState(new Date());
    const [weeklyData, setWeeklyData] = useState([]);
    const [loadingHistory, setLoadingHistory] = useState(true);
    const [actionLoading, setActionLoading] = useState(false);

    const navigate = useNavigate();

    // Handle Check-In
    const handleCheckIn = async () => {
        if (actionLoading) return;
        setActionLoading(true);
        try {
            const result = await checkIn();
            if (result.success) {
                alert('✅ Successfully checked in! Your session has started.');
            } else {
                alert(`❌ Check-in failed: ${result.error || 'Unknown error'}`);
            }
        } catch (error) {
            console.error('Check-in error:', error);
            alert(`❌ Check-in failed: ${error.message}`);
        } finally {
            setActionLoading(false);
        }
    };

    // Handle Check-Out
    const handleCheckOut = async () => {
        if (actionLoading) return;
        if (!confirm('Are you sure you want to check out?')) return;

        setActionLoading(true);
        try {
            const result = await checkOut();
            if (result.success) {
                alert('✅ Successfully checked out! Your session has ended.');
            } else {
                alert(`❌ Check-out failed: ${result.error || 'Unknown error'}`);
            }
        } catch (error) {
            console.error('Check-out error:', error);
            alert(`❌ Check-out failed: ${error.message}`);
        } finally {
            setActionLoading(false);
        }
    };

    useEffect(() => {
        // Request notification permission
        if ("Notification" in window && Notification.permission !== "granted") {
            Notification.requestPermission();
        }

        const timer = setInterval(() => setCurrentTime(new Date()), 1000);
        return () => clearInterval(timer);
    }, []);

    // Funny Motivation Timer (Every 5 mins)
    useEffect(() => {
        if (!isWorking) return;

        const quotes = [
            "என்ன கொடுமை சார் இது? - Work hard, party harder! 🔥",
            "நான் ஒரு தடவ சொன்னா நூறு தடவ சொன்ன மாதிரி! - Focus! 💪",
            "போதும் ஓய்வு, இனி வேலை பாரு! - Break over! 🚀",
            "ஒவ்வொரு நிமிஷமும் உன் வெற்றிக்கு! - Every minute counts! ⏰",
            "Life-ல settle ஆகணும்னா work பண்ணு! 💼",
            "Gethu வேலை பண்ணு, mass-ஆ இரு! 😎",
            "கஷ்டப்படு, கஷ்டப்படு, கஷ்டப்படு... Success வரும்! 🏆",
            "யாருக்கும் குடை பிடிக்காத, உன் வேலைய பாரு! 🎯",
            "Enna da? Work hard-ஆ இல்ல hardly work-ஆ? 🤔",
            "Boss வர்றாரு... Alt+Tab போடு! 😂",
            "Coffee போய் வந்தாச்சா? இப்போ code பண்ணு! ☕",
            "Thalaivar style-ல finish பண்ணு! 🌟"
        ];

        const motivationInterval = setInterval(() => {
            if ("Notification" in window && Notification.permission === "granted") {
                const randomQuote = quotes[Math.floor(Math.random() * quotes.length)];
                new Notification("💪 Motivation Time!", {
                    body: randomQuote,
                    icon: "/LOGOOFFICE.png"
                });
            }
        }, 5 * 60 * 1000); // 5 minutes

        return () => clearInterval(motivationInterval);
    }, [isWorking]);

    const fetchWeeklyHistory = useCallback(async () => {
        if (!user) return;
        try {
            setLoadingHistory(true);
            const sevenDaysAgo = new Date();
            sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 6);

            const { data: historyData, error: historyError } = await supabase
                .from('attendance')
                .select('date, total_hours')
                .eq('employee_id', user.id)
                .gte('date', sevenDaysAgo.toISOString().split('T')[0])
                .order('date', { ascending: true });

            if (!historyError && historyData) {
                const chartData = [];
                for (let i = 0; i < 7; i++) {
                    const d = new Date();
                    d.setDate(d.getDate() - (6 - i));
                    const dateStr = d.toISOString().split('T')[0];
                    const dayName = d.toLocaleDateString('en-US', { weekday: 'short' });

                    const records = historyData.filter(h => h.date === dateStr);
                    const totalHours = records.reduce((sum, h) => sum + parseFloat(h.total_hours || 0), 0);

                    chartData.push({
                        name: dayName,
                        hours: totalHours,
                        fullDate: dateStr
                    });
                }
                setWeeklyData(chartData);
            }
        } catch (error) {
            console.error('Fetch weekly history error:', error);
        } finally {
            setLoadingHistory(false);
        }
    }, [user]);

    useEffect(() => {
        fetchWeeklyHistory();
    }, [fetchWeeklyHistory, currentSession]); // Refetch when session changes

    const formatTime = (seconds) => {
        const h = Math.floor(seconds / 3600);
        const m = Math.floor((seconds % 3600) / 60);
        const s = seconds % 60;
        return `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')} `;
    };

    return (
        <Layout>
            <div className="dashboard-container animate-fade-in">
                <VerificationModal
                    isOpen={showVerification}
                    timeLeft={verificationTimeLeft}
                    onVerify={verifySession}
                />

                <div className="dashboard-header-section">
                    <div className="greeting-container">
                        <div className="greeting-text">
                            <h1 className="greeting-title">
                                Good {new Date().getHours() < 12 ? 'Morning' : 'Afternoon'}, <span className="highlight-text">{user?.name}</span>
                            </h1>
                            <p className="date-text">
                                {new Date().toLocaleDateString(undefined, { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })}
                            </p>
                        </div>
                    </div>

                    <div className="clock-widget">
                        <div className="clock-icon-bg">
                            <Clock className="h-5 w-5 text-yellow-600" />
                        </div>
                        <span className="clock-time">
                            {currentTime.toLocaleTimeString()}
                        </span>
                    </div>
                </div>

                <div className="main-grid">
                    <div className={`session-card glass-card ${isWorking ? 'working' : 'offline'}`}>
                        <div className={`status-bar ${isWorking ? 'working' : 'offline'}`} />

                        <div className="session-badge-container">
                            <span className={`session-badge ${isWorking ? 'working' : 'offline'}`}>
                                <span className={`indicator-dot ${isWorking ? 'working' : 'offline'}`} />
                                {isWorking ? 'Active Session' : 'Offline'}
                            </span>
                        </div>

                        <div className="timer-wrapper">
                            <p className="timer-label">Current Session Duration</p>
                            <div className={`timer-huge ${isWorking ? 'text-foreground' : 'text-muted-foreground'}`}>
                                {formatTime(elapsed)}
                            </div>
                        </div>

                        {loadingSession ? (
                            <div className="h-40 w-40 bg-muted animate-pulse rounded-full mx-auto"></div>
                        ) : (
                            <div className="relative group">
                                {!isWorking && (
                                    <div className="absolute inset-0 bg-yellow-400 rounded-full blur opacity-20 group-hover:opacity-40 animate-pulse transition-opacity duration-500" style={{ pointerEvents: 'none' }}></div>
                                )}
                                {isWorking && (
                                    <div className="absolute inset-0 bg-red-500 rounded-full blur opacity-20 animate-pulse-soft" style={{ pointerEvents: 'none' }}></div>
                                )}

                                <button
                                    onClick={isWorking ? handleCheckOut : handleCheckIn}
                                    disabled={actionLoading || loadingSession}
                                    className={`session-btn ${isWorking ? 'working' : 'offline'} ${actionLoading ? 'opacity-50 cursor-not-allowed' : ''}`}
                                >
                                    <div className={`session-btn-inner ${isWorking ? 'working' : 'offline'}`}>
                                        {actionLoading ? (
                                            <div className="h-10 w-10 border-4 border-white border-t-transparent rounded-full animate-spin"></div>
                                        ) : isWorking ? (
                                            <StopCircle className="h-10 w-10" />
                                        ) : (
                                            <PlayCircle className="h-10 w-10" />
                                        )}
                                    </div>
                                </button>

                                <div className="action-text">
                                    <span className={`action-label ${isWorking ? 'text-red-500' : 'text-muted-foreground group-hover:text-yellow-600'}`}>
                                        {isWorking ? 'CHECK OUT' : 'CHECK IN'}
                                    </span>
                                </div>
                            </div>
                        )}
                    </div>

                    <div className="info-grid">
                        <div className="user-card glass-card">
                            <div className="avatar-initial">
                                {user?.avatar_url ? (
                                    <img src={user.avatar_url} alt="Profile" />
                                ) : (
                                    user?.name?.charAt(0)
                                )}
                            </div>
                            <div className="user-details">
                                <h3>{user?.name}</h3>
                                <p className="user-role">{user?.job_role || 'Employee'}</p>
                                <div className="user-id-badge">
                                    <span className="badge-label">ID</span>
                                    <span className="badge-value">
                                        {user?.employee_id}
                                    </span>
                                </div>
                            </div>
                        </div>

                        <div className="time-cards-grid">
                            <div className="time-card clock-in group glass-card">
                                <div className="time-icon-wrapper">
                                    <Clock className="h-6 w-6" />
                                </div>
                                <div>
                                    <p className="time-label">Clock In</p>
                                    <p className="time-value-display">
                                        {currentSession?.check_in_time
                                            ? new Date(currentSession.check_in_time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
                                            : '--:--'}
                                    </p>
                                </div>
                            </div>

                            <div className="time-card clock-out group glass-card">
                                <div className="time-icon-wrapper">
                                    <CheckCircle className="h-6 w-6" />
                                </div>
                                <div>
                                    <p className="time-label">Clock Out</p>
                                    <p className="time-value-display">
                                        {currentSession?.check_out_time
                                            ? new Date(currentSession.check_out_time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
                                            : '--:--'}
                                    </p>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>

                <div className="chart-card glass-card">
                    <div className="chart-header">
                        <div className="chart-icon">
                            <TrendingUp className="h-5 w-5" />
                        </div>
                        <h2 className="chart-title">Weekly Activity</h2>
                    </div>

                    <div className="chart-container">
                        {loadingHistory ? (
                            <div className="flex h-full items-center justify-center text-muted-foreground">Loading Data...</div>
                        ) : weeklyData.length > 0 && (
                            <ResponsiveContainer width="99%" height="100%">
                                <BarChart data={weeklyData} margin={{ top: 10, right: 10, left: -20, bottom: 0 }}>
                                    <XAxis
                                        dataKey="name"
                                        axisLine={false}
                                        tickLine={false}
                                        tick={{ fontSize: 12, fill: 'var(--muted-foreground)' }}
                                        dy={10}
                                        interval={0}
                                    />
                                    <YAxis hide />
                                    <Tooltip
                                        cursor={{ fill: 'rgba(255, 255, 255, 0.2)', radius: 8 }}
                                        contentStyle={{ 
                                            backgroundColor: 'rgba(255, 255, 255, 0.8)', 
                                            backdropFilter: 'blur(16px)',
                                            WebkitBackdropFilter: 'blur(16px)',
                                            border: '1px solid rgba(255, 255, 255, 0.5)', 
                                            borderRadius: '12px', 
                                            boxShadow: '0 8px 32px rgba(0, 0, 0, 0.08)',
                                            color: '#111827'
                                        }}
                                        itemStyle={{ color: '#111827' }}
                                        labelStyle={{ color: '#6B7280' }}
                                        formatter={(value) => [formatDecimalHours(value), 'Hours']}
                                    />
                                    <Bar dataKey="hours" radius={[4, 4, 0, 0]} barSize={32}>
                                        {weeklyData.map((entry, index) => (
                                            <Cell 
                                                key={`cell-${index}`} 
                                                fill={entry.hours >= 8 ? 'var(--success)' : 'var(--primary)'} 
                                            />
                                        ))}
                                    </Bar>
                                </BarChart>
                            </ResponsiveContainer>
                        )}
                    </div>
                </div>
            </div>
        </Layout>
    );
}

