import { useEffect, useState, useCallback, useMemo } from 'react';
import { Link } from 'react-router-dom';
import Layout from '../components/Layout';
import { supabase } from '../lib/supabase';
import { useAuth } from '../context/AuthContext';
import { useAttendance } from '../context/AttendanceContext';
import { useToast } from '../context/ToastContext';
import { 
    Clock, 
    CheckCircle, 
    Play, 
    TrendingUp,
    ShieldAlert,
    LogIn,
    LogOut,
    Lock,
    ShieldCheck,
    MapPin,
    ChevronRight
} from 'lucide-react';
import VerificationModal from '../components/VerificationModal';
import QRCodeGenerator from '../components/QRCodeGenerator';
import WfhPermissionSection from '../components/WfhPermissionSection';
import LiveClock from '../components/LiveClock';
import MemberPointsSection from '../components/MemberPointsSection';
import { hasTimerAccess, isUserAdminOrHr, subscribeToPermissionChanges } from '../services/permissionService';
import { fetchEmployeesDirectory } from '../services/employeeDirectoryService';
import { fetchGeofenceSettings } from '../services/geofenceService';
import { resolveRecordWithSixPmAutoCheckout } from '../services/autoCheckoutService';
import { aggregateAttendanceByDate } from '../utils/attendance';
import { computeSessionsSummary, extractWorkSessions } from '../utils/attendanceSessions';
import { isNetworkPaused, logUnexpectedError, onNetworkRecovered } from '../utils/networkGuard';
import './Dashboard.css';

// Helper to format float hours into "08h 20m"
function formatDurationHoursMinutes(hoursFloat) {
    if (!hoursFloat || hoursFloat <= 0) return '00h 00m';
    const totalMinutes = Math.round(hoursFloat * 60);
    const h = Math.floor(totalMinutes / 60);
    const m = totalMinutes % 60;
    return `${String(h).padStart(2, '0')}h ${String(m).padStart(2, '0')}m`;
}

// Helper for weekly chart hours matching target design: "0h", "9h", "7h", "4h 15m"
function formatWeeklyChartHours(hoursFloat) {
    if (!hoursFloat || hoursFloat <= 0.01) return '0h';
    const totalMinutes = Math.round(hoursFloat * 60);
    const h = Math.floor(totalMinutes / 60);
    const m = totalMinutes % 60;
    if (h === 0 && m === 0) return '0h';
    if (m === 0) return `${h}h`;
    if (h === 0) return `${m}m`;
    return `${h}h ${m}m`;
}

// Helper to format seconds into "02h 35m"
function formatSecondsToHM(seconds) {
    if (!seconds || seconds <= 0) return '00h 00m';
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    return `${String(h).padStart(2, '0')}h ${String(m).padStart(2, '0')}m`;
}

export default function Dashboard() {
    const { user } = useAuth();
    const {
        currentSession,
        isWorking,
        elapsed,
        completedHoursToday,
        workSessionsToday,
        loadingSession,
        checkIn,
        checkOut,
        showVerification,
        verificationTimeLeft,
        verifySession
    } = useAttendance();

    const { success, error } = useToast();

    const [weeklyData, setWeeklyData] = useState([]);
    const [loadingHistory, setLoadingHistory] = useState(true);
    const [actionLoading, setActionLoading] = useState(false);

    // Today's Activity Timeline State & Aggregate Stats
    const [todayTimeline, setTodayTimeline] = useState([]);
    const [firstCheckInToday, setFirstCheckInToday] = useState(null);
    const [lastCheckOutToday, setLastCheckOutToday] = useState(null);
    const [todayCompletedHours, setTodayCompletedHours] = useState(0);

    // Timer Access permission state
    const [canUseTimer, setCanUseTimer] = useState(() => hasTimerAccess(user));

    useEffect(() => {
        const checkAccess = () => {
            setCanUseTimer(hasTimerAccess(user));
        };
        checkAccess();
        const unsubscribe = subscribeToPermissionChanges(checkAccess);
        return unsubscribe;
    }, [user]);

    // Format single timestamp to 12h: "09:05 AM"
    const formatTimestampTo12h = (timestamp) => {
        if (!timestamp) return '--:--';
        const d = new Date(timestamp);
        let hours = d.getHours();
        const minutes = String(d.getMinutes()).padStart(2, '0');
        const ampm = hours >= 12 ? 'PM' : 'AM';
        hours = hours % 12 || 12;
        return `${String(hours).padStart(2, '0')}:${minutes} ${ampm}`;
    };

    // Admin/HR: Fetch employees list to manage WFH permissions
    const [employeesList, setEmployeesList] = useState([]);
    const isPrivilegedUser = isUserAdminOrHr(user);
    const [geofenceSummary, setGeofenceSummary] = useState(null);

    useEffect(() => {
        if (user?.role === 'admin') {
            fetchGeofenceSettings()
                .then((res) => {
                    if (res?.settings) setGeofenceSummary(res.settings);
                })
                .catch(() => {});
        }
    }, [user?.role]);

    const fetchEmployeesList = useCallback(async () => {
        if (isPrivilegedUser && !isNetworkPaused()) {
            try {
                const data = await fetchEmployeesDirectory();
                const sorted = [...(data || [])].sort(
                    (a, b) => new Date(b.created_at || 0) - new Date(a.created_at || 0)
                );
                setEmployeesList(sorted);
            } catch (err) {
                logUnexpectedError('Failed to load employees for permissions in Dashboard:', err);
            }
        }
    }, [isPrivilegedUser]);

    useEffect(() => {
        fetchEmployeesList();
        return onNetworkRecovered(() => {
            fetchEmployeesList();
        });
    }, [fetchEmployeesList]);

    // Build today's timeline continuously across ALL work sessions today (Session 1, Session 2, ...)
    const fetchTodayTimeline = useCallback(async () => {
        if (!user?.id || isNetworkPaused()) return;
        try {
            const now = new Date();
            const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;

            const { data: sessions, error: sessErr } = await supabase
                .from('attendance')
                .select('*')
                .eq('employee_id', user.id)
                .or(`date.eq.${todayStr},attendance_date.eq.${todayStr}`)
                .order('created_at', { ascending: true });

            if (sessErr) {
                logUnexpectedError('Error fetching today timeline:', sessErr);
                return;
            }

            const aggregatedRows = aggregateAttendanceByDate(
                (sessions || []).map((s) => resolveRecordWithSixPmAutoCheckout(s))
            );

            // Reconcile DB consolidated row with optimistic AttendanceContext session state
            let baseRecord = aggregatedRows[0] || null;
            const ctxMatchesToday =
                currentSession &&
                (currentSession.date === todayStr || currentSession.attendance_date === todayStr) &&
                currentSession.status !== 'absent';

            if (ctxMatchesToday) {
                const ctxSummary = computeSessionsSummary(currentSession);
                const dbSummary = computeSessionsSummary(baseRecord);
                const useCtx =
                    !baseRecord ||
                    ctxSummary.sessionCount > dbSummary.sessionCount ||
                    (isWorking && !dbSummary.isWorking) ||
                    (!isWorking && dbSummary.isWorking && currentSession.status === 'completed');
                if (useCtx) {
                    baseRecord = {
                        ...(baseRecord || {}),
                        ...currentSession,
                        work_sessions: ctxSummary.sessions,
                    };
                }
            }

            const finalSummary = baseRecord
                ? computeSessionsSummary(baseRecord)
                : {
                    sessions: [],
                    firstCheckIn: null,
                    lastCheckOut: null,
                    completedHours: 0,
                };

            const individualSessions =
                finalSummary.sessions.length > 0
                    ? finalSummary.sessions
                    : extractWorkSessions(baseRecord);

            const firstIn = finalSummary.firstCheckIn ? formatTimestampTo12h(finalSummary.firstCheckIn) : null;
            const lastOut =
                !isWorking && finalSummary.lastCheckOut
                    ? formatTimestampTo12h(finalSummary.lastCheckOut)
                    : null;

            setFirstCheckInToday(firstIn);
            setLastCheckOutToday(lastOut);
            setTodayCompletedHours(Number(finalSummary.completedHours || 0));

            // Construct vertical timeline entries across Session 1, Session 2, ...
            const events = [];

            if (individualSessions.length > 0) {
                individualSessions.forEach((sess, idx) => {
                    const cIn = sess.check_in;
                    const cOut = sess.check_out;
                    const sessionNumber = idx + 1;
                    const sessionTag =
                        individualSessions.length > 1 || isWorking ? `Session ${sessionNumber}` : null;

                    if (cIn) {
                        events.push({
                            id: `in-${sessionNumber}-${cIn}`,
                            type: 'checkin',
                            time: formatTimestampTo12h(cIn),
                            title: sessionNumber > 1 ? 'Resume Work' : 'Check In',
                            sessionTag,
                            status: 'completed',
                            sub: sessionTag
                                ? `${sessionTag} ${sessionNumber > 1 ? 'Resumed' : 'Started'}`
                                : 'Shift Started'
                        });
                    }

                    if (cOut) {
                        const diffMs = cIn
                            ? Math.max(0, new Date(cOut).getTime() - new Date(cIn).getTime())
                            : 0;
                        const durationHrs = diffMs > 0 ? diffMs / 3600000 : parseFloat(sess.duration_hours || 0);
                        const durationText = formatDurationHoursMinutes(durationHrs);

                        events.push({
                            id: `out-${sessionNumber}-${cOut}`,
                            type: 'checkout',
                            time: formatTimestampTo12h(cOut),
                            title: sess.auto_checked_out ? 'Auto Check Out' : 'Check Out',
                            durationBadge: durationText,
                            sessionTag,
                            status: 'completed',
                            sub: durationText ? `Stopped (${durationText})` : 'Completed'
                        });
                    } else if (cIn && isWorking) {
                        events.push({
                            id: `active-live-${sessionNumber}`,
                            type: 'live',
                            time: 'Live Working',
                            title: formatSecondsToHM(elapsed),
                            sessionTag,
                            isLive: true,
                            status: 'active',
                            sub: `Session ${sessionNumber} in Progress`
                        });
                    }
                });
            }

            if (events.length === 0) {
                events.push({
                    id: 'empty',
                    type: 'pending',
                    time: '--:--',
                    title: 'No attendance recorded today',
                    status: 'pending',
                    sub: canUseTimer ? 'Start the timer to begin your working hours' : 'Office attendance tracked via Attendance Scanner'
                });
            }

            setTodayTimeline(events);
        } catch (err) {
            logUnexpectedError('Error in fetchTodayTimeline:', err);
        }
    }, [user?.id, isWorking, currentSession, elapsed, canUseTimer]);

    useEffect(() => {
        fetchTodayTimeline();
    }, [fetchTodayTimeline]);

    // Fetch Monday to Sunday weekly hours - Strictly Real Supabase Data (Requirement 7)
    const fetchWeeklyHistory = useCallback(async () => {
        if (!user?.id || isNetworkPaused()) {
            setLoadingHistory(false);
            return;
        }
        try {
            setLoadingHistory(true);
            const now = new Date();
            // Monday of this week
            const currentDay = now.getDay(); // 0 is Sun, 1 is Mon...
            const distanceToMonday = (currentDay + 6) % 7;
            const monday = new Date(now);
            monday.setDate(now.getDate() - distanceToMonday);
            monday.setHours(0, 0, 0, 0);

            const { data: historyData, error: historyError } = await supabase
                .from('attendance')
                .select('*')
                .eq('employee_id', user.id);

            const dayNames = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
            const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
            const chartData = [];

            for (let i = 0; i < 7; i++) {
                const d = new Date(monday);
                d.setDate(monday.getDate() + i);
                const dateStr = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
                const dayName = dayNames[i];
                const isToday = dateStr === todayStr;

                let totalHours = 0;
                if (!historyError && historyData) {
                    const aggregatedHistory = aggregateAttendanceByDate(
                        historyData.map((h) => resolveRecordWithSixPmAutoCheckout(h))
                    );
                    const records = aggregatedHistory.filter(h => (h.date === dateStr || h.attendance_date === dateStr));
                    totalHours = records.reduce((sum, h) => sum + (parseFloat(h.total_hours || 0) || 0), 0);
                }

                chartData.push({
                    name: dayName,
                    hours: totalHours,
                    fullDate: dateStr,
                    isToday
                });
            }

            setWeeklyData(chartData);
        } catch (err) {
            logUnexpectedError('Fetch weekly history error:', err);
        } finally {
            setLoadingHistory(false);
        }
    }, [user?.id]);

    useEffect(() => {
        fetchWeeklyHistory();
    }, [fetchWeeklyHistory, currentSession]);

    // Realtime attendance listener for immediate cross-device and multi-tab updates
    useEffect(() => {
        if (!user?.id) return;
        const channel = supabase
            .channel(`realtime-dashboard-attendance-${user.id}`)
            .on(
                'postgres_changes',
                {
                    event: '*',
                    schema: 'public',
                    table: 'attendance',
                    filter: `employee_id=eq.${user.id}`
                },
                () => {
                    fetchTodayTimeline();
                    fetchWeeklyHistory();
                }
            )
            .subscribe();

        const handleLocalAttendanceUpdate = () => {
            fetchTodayTimeline();
            fetchWeeklyHistory();
        };
        window.addEventListener('attendance_updated', handleLocalAttendanceUpdate);

        const unsubRecover = onNetworkRecovered(() => {
            fetchTodayTimeline();
            fetchWeeklyHistory();
        });

        return () => {
            supabase.removeChannel(channel);
            unsubRecover();
            window.removeEventListener('attendance_updated', handleLocalAttendanceUpdate);
        };
    }, [user?.id, fetchTodayTimeline, fetchWeeklyHistory]);

    // Instant One-Click Start / Stop / Resume Toggle
    const handleToggleShift = async () => {
        if (actionLoading) return;
        setActionLoading(true);
        try {
            if (!isWorking) {
                const result = await checkIn();
                if (result.success) {
                    if (result.isResume) {
                        success(
                            `Session ${result.sessionNumber || 2} started. Previous work time preserved!`,
                            'Work Resumed'
                        );
                    } else {
                        success('Work session started.', 'Checked In');
                    }
                    fetchTodayTimeline();
                    fetchWeeklyHistory();
                } else {
                    error(result.error || 'Failed to start timer', 'Start Failed');
                }
            } else {
                const result = await checkOut();
                if (result.success) {
                    const durText = formatDurationHoursMinutes(result.sessionHours ?? result.data?.total_hours ?? 0);
                    const totalText = formatDurationHoursMinutes(result.totalHours ?? result.data?.total_hours ?? 0);
                    success(
                        `Session ${result.sessionNumber || 1} stopped (${durText}). Total today: ${totalText}.`,
                        'Session Stopped'
                    );
                    fetchTodayTimeline();
                    fetchWeeklyHistory();
                } else {
                    error(result.error || 'Failed to stop timer', 'Stop Failed');
                }
            }
        } catch (err) {
            console.error('Shift toggle error:', err);
            error(err.message, 'Shift Error');
        } finally {
            setActionLoading(false);
        }
    };

    // Digital Duration display parts (HH, MM, SS)
    const sessionSeconds = isWorking ? elapsed : 0;

    const getDurationParts = (seconds) => {
        if (!seconds || seconds <= 0) return { hh: '00', mm: '00', ss: '00' };
        const h = Math.floor(seconds / 3600);
        const m = Math.floor((seconds % 3600) / 60);
        const s = seconds % 60;
        return {
            hh: String(h).padStart(2, '0'),
            mm: String(m).padStart(2, '0'),
            ss: String(s).padStart(2, '0')
        };
    };

    const durationParts = getDurationParts(sessionSeconds);

    // Calculate Daily Total Working Time across ALL sessions today (Session 1 + Session 2 + live)
    const baseCompletedHours = Math.max(todayCompletedHours, completedHoursToday || 0);
    const hasPriorWorkToday = Boolean(firstCheckInToday || baseCompletedHours > 0 || workSessionsToday.length > 0);
    const dailyTotalWorkingTimeFormatted = useMemo(() => {
        const liveHours = isWorking ? (elapsed / 3600) : 0;
        const totalHours = baseCompletedHours + liveHours;
        return formatDurationHoursMinutes(totalHours);
    }, [isWorking, elapsed, baseCompletedHours]);

    return (
        <Layout>
            <div className="dashboard-container animate-fade-in">
                <VerificationModal
                    isOpen={showVerification}
                    timeLeft={verificationTimeLeft}
                    onVerify={verifySession}
                />

                {/* Dashboard Header Banner */}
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
                            <Clock className="h-5 w-5" />
                        </div>
                        <LiveClock variant="dashboard" />
                    </div>
                </div>

                {/* Main Session and User Status Grid */}
                <div className="main-grid">
                    {/* Attendance Timer Section: Restricted or Permitted based on Admin/HR/WFH (Requirements 1, 8) */}
                    {canUseTimer ? (
                        <div className="session-card glass-card duration-terminal-card">
                            <div className="duration-header">
                                <span className="duration-header-title">
                                    {hasPriorWorkToday
                                        ? `CURRENT SESSION DURATION • SESSION ${Math.max(1, workSessionsToday.length + (isWorking ? 0 : 1))}`
                                        : 'CURRENT SESSION DURATION'}
                                </span>
                            </div>

                            {/* 3 Digital Duration Tiles: HH : MM : SS */}
                            <div className="duration-tiles-wrapper">
                                <div className="duration-tile hours-tile">
                                    <span>{durationParts.hh}</span>
                                </div>
                                <span className="duration-colon">:</span>
                                <div className="duration-tile minutes-tile">
                                    <span>{durationParts.mm}</span>
                                </div>
                                <span className="duration-colon">:</span>
                                <div className="duration-tile seconds-tile">
                                    <span>{durationParts.ss}</span>
                                </div>
                            </div>

                            {/* Circular Action Button: Start / Stop / Resume */}
                            <div className="session-action-container">
                                <button
                                    type="button"
                                    onClick={handleToggleShift}
                                    disabled={actionLoading}
                                    className={`session-round-btn ${isWorking ? 'working' : 'offline'}`}
                                    title={isWorking ? 'Stop Work Session' : (hasPriorWorkToday ? 'Resume Work Session' : 'Start Shift Session')}
                                >
                                    <div className="session-inner-ring">
                                        {isWorking ? (
                                            <div className="session-inner-square" />
                                        ) : (
                                            <Play className="h-6 w-6 text-white fill-white ml-1" />
                                        )}
                                    </div>
                                </button>
                                <span className="session-action-label">
                                    {isWorking ? 'STOP' : (hasPriorWorkToday ? 'RESUME' : 'START')}
                                </span>
                            </div>
                        </div>
                    ) : null}

                    {/* Employee Profile & Timing Cards */}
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
                                <p className="user-role">{user?.job_role || 'Staff Member'}</p>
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
                                    <Clock className="h-6 w-6 text-amber-500" />
                                </div>
                                <div>
                                    <p className="time-label">First Check-In Today</p>
                                    <p className="time-value-display">
                                        {firstCheckInToday || '--:--'}
                                    </p>
                                </div>
                            </div>

                            <div className="time-card clock-out group glass-card">
                                <div className="time-icon-wrapper">
                                    <CheckCircle className="h-6 w-6 text-emerald-500" />
                                </div>
                                <div>
                                    <p className="time-label">Last Check-Out Today</p>
                                    <p className="time-value-display">
                                        {isWorking ? 'In Progress' : (lastCheckOutToday || '--:--')}
                                    </p>
                                </div>
                            </div>

                            {/* Total Worked Today: calculated by adding all completed sessions + live session (Requirement 6) */}
                            <div className="time-card total-time group glass-card">
                                <div className="time-icon-wrapper">
                                    <TrendingUp className="h-6 w-6 text-indigo-500" />
                                </div>
                                <div>
                                    <p className="time-label">Total Worked Today</p>
                                    <p className="time-value-display">
                                        {dailyTotalWorkingTimeFormatted}
                                    </p>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>

                {/* Monthly 100-Point Discipline Score Card (Employees & Admins) */}
                <div style={{ marginTop: '1.25rem', marginBottom: '1.5rem' }}>
                    <MemberPointsSection
                        targetUser={user}
                        compact
                        showLinkToManager={user?.role === 'admin'}
                    />
                </div>

                {/* Attendance Timeline & Weekly Bar Chart Grid (Requirements 3, 4, 5, 7) */}
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: '1.5rem' }}>
                    
                    {/* Vertical Connected Attendance Timeline (Requirements 3, 4, 5) */}
                    <div className="timeline-card glass-card">
                        <div className="chart-header">
                            <div className="chart-icon">
                                <Clock className="h-5 w-5 text-amber-500" />
                            </div>
                            <h2 className="chart-title">Today's Attendance Timeline</h2>
                        </div>

                        <div className="v-timeline-container">
                            {todayTimeline.map((item, index) => {
                                const isLast = index === todayTimeline.length - 1;
                                return (
                                    <div key={item.id} className={`v-timeline-node ${item.type || ''}`}>
                                        {/* Left time label & type */}
                                        <div className="v-timeline-time-col">
                                            <span className="v-timeline-time-val">{item.time}</span>
                                            <span className="v-timeline-event-name">{item.title}</span>
                                        </div>

                                        {/* Center dot with vertical connector line */}
                                        <div className="v-timeline-track-col">
                                            <span className={`v-timeline-bullet ${item.type} ${item.isLive ? 'bullet-live' : ''}`} />
                                            {!isLast && <span className="v-timeline-vertical-line" />}
                                        </div>

                                        {/* Right description & details */}
                                        <div className="v-timeline-desc-col">
                                            <span className="v-timeline-desc-text">{item.sub}</span>
                                            {item.sessionTag && (
                                                <span className="v-timeline-session-tag">{item.sessionTag}</span>
                                            )}
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    </div>

                    {/* Weekly Activity Section with Exact Durations matching target design */}
                    <div className="wwh-card glass-card">
                        <div className="wwh-header">
                            <div className="wwh-header-left">
                                <div className="wwh-icon-bubble">
                                    <TrendingUp className="h-5 w-5 text-indigo-600" />
                                </div>
                                <h2 className="wwh-title">Weekly Working Hours</h2>
                            </div>
                        </div>

                        {/* 7 Daily Columns for Mon - Sun */}
                        <div className="wwh-chart-body">
                            {(() => {
                                const maxWeekHours = Math.max(8, ...weeklyData.map(d => {
                                    const live = d.isToday ? baseCompletedHours + (isWorking ? (elapsed / 3600) : 0) : d.hours;
                                    return live || 0;
                                }));

                                return weeklyData.map((day) => {
                                    const dayLiveHours = day.isToday
                                        ? baseCompletedHours + (isWorking ? (elapsed / 3600) : 0)
                                        : day.hours;
                                    const durationLabel = formatWeeklyChartHours(dayLiveHours);
                                    const barHeight = dayLiveHours > 0 
                                        ? Math.max(32, Math.min(140, Math.round((dayLiveHours / maxWeekHours) * 135)))
                                        : 18;

                                    return (
                                        <div key={day.name} className={`wwh-bar-col ${day.isToday ? 'is-today' : ''}`}>
                                            <div className="wwh-bar-track">
                                                <div 
                                                    className={`wwh-pillar-bar ${day.isToday ? 'today-pillar' : ''}`}
                                                    style={{ height: `${barHeight}px` }}
                                                    title={`${day.name}: ${durationLabel}`}
                                                >
                                                    {/* Floating duration text directly on top of pillar */}
                                                    <span className={`wwh-floating-hour-label ${day.isToday ? 'today-hour' : ''}`}>
                                                        {durationLabel}
                                                    </span>
                                                </div>
                                            </div>

                                            {/* Day Name Label: Mon, Tue, Wed, Thu, Fri, Sat, Sun */}
                                            <span className={`wwh-day-label ${day.isToday ? 'today-day' : ''}`}>
                                                {day.name}
                                            </span>
                                        </div>
                                    );
                                });
                            })()}
                        </div>
                    </div>
                </div>

                {/* QR Code Generator Section */}
                <QRCodeGenerator />

                {/* Admin GPS Campus Geofence Quick Console */}
                {user?.role === 'admin' && (
                    <div className="glass-card" style={{ padding: '1.25rem', display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: '1rem' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.9rem' }}>
                            <div style={{ width: 44, height: 44, borderRadius: 12, background: 'rgba(245, 158, 11, 0.16)', color: '#d97706', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                                <MapPin size={22} />
                            </div>
                            <div>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                                    <h3 style={{ margin: 0, fontSize: '1.02rem', fontWeight: 700, color: 'var(--foreground)' }}>
                                        Campus GPS Geofence Attendance
                                    </h3>
                                    <span style={{
                                        fontSize: '0.72rem',
                                        fontWeight: 700,
                                        padding: '2px 9px',
                                        borderRadius: '999px',
                                        background: geofenceSummary?.is_enabled ? 'rgba(16, 185, 129, 0.16)' : 'rgba(148, 163, 184, 0.18)',
                                        color: geofenceSummary?.is_enabled ? '#10b981' : 'var(--muted-foreground)'
                                    }}>
                                        {geofenceSummary ? (geofenceSummary.is_enabled ? 'ACTIVE' : 'PAUSED') : 'CONFIGURE'}
                                    </span>
                                </div>
                                <p style={{ margin: '0.2rem 0 0', fontSize: '0.83rem', color: 'var(--muted-foreground)' }}>
                                    {geofenceSummary
                                        ? `${geofenceSummary.campus_name} • ${geofenceSummary.radius_meters}m radius • Auto Check-In: ${geofenceSummary.auto_check_in_enabled ? 'ON' : 'OFF'} • Auto Check-Out: ${geofenceSummary.auto_check_out_enabled ? 'ON' : 'OFF'}`
                                        : 'Set campus coordinates, geofence radius, auto check-in/out rules, and monitor live GPS attendance.'}
                                </p>
                            </div>
                        </div>

                        <Link
                            to="/admin/gps-attendance"
                            style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '0.45rem',
                                padding: '0.65rem 1.1rem',
                                borderRadius: '11px',
                                background: 'linear-gradient(135deg, #f59e0b, #d97706)',
                                color: '#ffffff',
                                fontWeight: 700,
                                fontSize: '0.85rem',
                                textDecoration: 'none',
                                whiteSpace: 'nowrap'
                            }}
                        >
                            <span>Open Geofence Console</span>
                            <ChevronRight size={16} />
                        </Link>
                    </div>
                )}

                {/* Work From Home Permissions Management — Accessible to Admin & HR */}
                {isPrivilegedUser && (
                    <WfhPermissionSection 
                        employees={employeesList}
                        onPermissionChanged={fetchEmployeesList}
                    />
                )}
            </div>
        </Layout>
    );
}
