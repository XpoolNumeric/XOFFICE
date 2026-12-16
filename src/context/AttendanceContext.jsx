import { useContext, useState, useEffect, useRef } from 'react';
import { getSharedContext } from './contextRegistry';
import { supabase } from '../lib/supabase';
import { useAuth } from './AuthContext';
import {
    autoCheckoutExpiredAttendance,
    computeAutoCheckoutOutcome,
    getLocalDateStr,
    getMsUntilNextAutoCheckoutBoundary
} from '../services/autoCheckoutService';
import {
    buildStartOrResumePayload,
    buildStopSessionPayload,
    computeSessionsSummary,
    extractWorkSessions,
    getActiveSessionStartIso,
    saveAttendanceWithFallback,
} from '../utils/attendanceSessions';
import { pauseGeofenceForWfh } from '../services/geofenceService';
import { isNetworkPaused, logUnexpectedError, logUnexpectedWarn, onNetworkRecovered } from '../utils/networkGuard';

const DEFAULT_ATTENDANCE_CONTEXT = {
    currentSession: null,
    isWorking: false,
    elapsed: 0,
    completedHoursToday: 0,
    workSessionsToday: [],
    loadingSession: true,
    checkIn: async () => ({}),
    checkOut: async () => ({}),
    showVerification: false,
    verificationTimeLeft: 300,
    verifySession: () => {},
};

const AttendanceContext = getSharedContext('AttendanceContext', DEFAULT_ATTENDANCE_CONTEXT);

export const AttendanceProvider = ({ children }) => {
    const { user } = useAuth();
    const [currentSession, setCurrentSession] = useState(() => {
        try {
            const cached = localStorage.getItem('active_shift_session');
            return cached ? JSON.parse(cached) : null;
        } catch {
            return null;
        }
    });
    const [elapsed, setElapsed] = useState(0);
    const [loadingSession, setLoadingSession] = useState(true);

    // Verification States
    const [showVerification, setShowVerification] = useState(false);
    const [verificationTimeLeft, setVerificationTimeLeft] = useState(300); // 5 minutes

    // Constants
    const VERIFICATION_INTERVAL_MS = 30 * 60 * 1000; // 30 minutes
    const VERIFICATION_TIMEOUT_MS = 5 * 60 * 1000; // 5 minutes

    const verificationTimerRef = useRef(null);
    const countdownIntervalRef = useRef(null);
    const autoCheckoutTimerRef = useRef(null);
    const suppressNextSelfEventRef = useRef(false);

    const notifyAttendanceUpdated = (detail = {}) => {
        if (typeof window === 'undefined') return;
        suppressNextSelfEventRef.current = true;
        window.dispatchEvent(new CustomEvent('attendance_updated', { detail }));
        setTimeout(() => {
            suppressNextSelfEventRef.current = false;
        }, 120);
    };

    const isWorking = !!(
        currentSession &&
        !currentSession.check_out_time &&
        !currentSession.check_out &&
        currentSession.status !== 'completed'
    );

    const sessionsSummary = computeSessionsSummary(currentSession);
    const workSessionsToday = sessionsSummary.sessions;
    const completedHoursToday = Number(sessionsSummary.completedHours || 0);

    const setNextVerificationTime = (timestamp) => {
        localStorage.setItem('nextVerificationTime', timestamp.toString());
    };

    const stopVerificationTimers = () => {
        if (verificationTimerRef.current) clearTimeout(verificationTimerRef.current);
        if (countdownIntervalRef.current) clearInterval(countdownIntervalRef.current);
        if (autoCheckoutTimerRef.current) clearTimeout(autoCheckoutTimerRef.current);
    };

    const handleAutoCheckOut = async () => {
        console.log("Auto-checking out due to inactivity");
        await checkOut();
        alert("You have been automatically checked out due to inactivity/failed verification.");
        setShowVerification(false);
        stopVerificationTimers();
        localStorage.removeItem('nextVerificationTime');
    };

    const triggerVerification = () => {
        setShowVerification(true);
        setVerificationTimeLeft(300);

        if (countdownIntervalRef.current) clearInterval(countdownIntervalRef.current);
        countdownIntervalRef.current = setInterval(() => {
            setVerificationTimeLeft(prev => {
                if (prev <= 1) return 0;
                return prev - 1;
            });
        }, 1000);

        if (autoCheckoutTimerRef.current) clearTimeout(autoCheckoutTimerRef.current);
        autoCheckoutTimerRef.current = setTimeout(() => {
            handleAutoCheckOut();
        }, VERIFICATION_TIMEOUT_MS);

        if ("Notification" in window && Notification.permission === "granted") {
            new Notification("Attendance Check", {
                body: "Please verify you are still working to continue your session.",
                icon: "/LOGOOFFICE.png"
            });
        }
    };

    const startVerificationCycle = () => {
        if (verificationTimerRef.current) clearTimeout(verificationTimerRef.current);

        const storedNextTime = localStorage.getItem('nextVerificationTime');
        let initialDelay = VERIFICATION_INTERVAL_MS;

        if (storedNextTime) {
            const nextTime = parseInt(storedNextTime);
            const now = Date.now();
            if (nextTime > now) {
                initialDelay = nextTime - now;
            } else {
                initialDelay = 0;
            }
        } else {
            setNextVerificationTime(Date.now() + VERIFICATION_INTERVAL_MS);
        }

        const initialTimeout = setTimeout(() => {
            triggerVerification();
        }, initialDelay);

        verificationTimerRef.current = initialTimeout;
    };

    const verifySession = () => {
        setShowVerification(false);
        stopVerificationTimers();
        setNextVerificationTime(Date.now() + VERIFICATION_INTERVAL_MS);
        startVerificationCycle();
    };

    // --- Data Fetching ---
    const fetchCurrentSession = async () => {
        if (!user) return;
        if (isNetworkPaused()) {
            setLoadingSession(false);
            return;
        }

        try {
            setLoadingSession(true);
            const now = new Date();
            const todayStr = getLocalDateStr(now);

            // Sweep overdue shifts (> 6:00 PM on shift date or previous dates) cleanly in Supabase
            await autoCheckoutExpiredAttendance({
                employeeId: user.id,
                isAdmin: user.role === 'admin',
                now,
                force: true
            });

            // 1. Immediately check if there is an active/open session without checkout
            const { data: activeSession } = await supabase
                .from('attendance')
                .select('*')
                .eq('employee_id', user.id)
                .is('check_out_time', null)
                .is('check_out', null)
                .neq('status', 'completed')
                .neq('status', 'absent')
                .order('created_at', { ascending: false })
                .limit(1)
                .maybeSingle();

            if (activeSession) {
                const outcome = computeAutoCheckoutOutcome(activeSession, now);

                // Auto-close at 6:00 PM (or midnight fallback if evening check-in >= 6 PM)
                if (outcome) {
                    console.log(`⏰ Auto-closing expired session from ${outcome.recordDateStr} at 6:00 PM cutoff`);
                    try {
                        await supabase
                            .from('attendance')
                            .update({
                                check_out: outcome.checkOutIso,
                                check_out_time: outcome.checkOutIso,
                                status: 'completed',
                                total_hours: outcome.totalHours,
                                overtime_minutes: activeSession.overtime_minutes || outcome.overtimeMinutes,
                                updated_at: new Date().toISOString()
                            })
                            .eq('id', activeSession.id)
                            .is('check_out_time', null)
                            .is('check_out', null);
                    } catch (e) {
                        logUnexpectedWarn("Auto-close expired session note:", e);
                    }

                    localStorage.removeItem('active_shift_session');
                    localStorage.removeItem('active_session_start_timestamp');
                    localStorage.removeItem('nextVerificationTime');

                    // Check for latest session today
                    const { data: latestToday } = await supabase
                        .from('attendance')
                        .select('*')
                        .eq('employee_id', user.id)
                        .or(`date.eq.${todayStr},attendance_date.eq.${todayStr}`)
                        .order('created_at', { ascending: false })
                        .limit(1)
                        .maybeSingle();

                    const enrichedLatest = latestToday
                        ? { ...latestToday, work_sessions: extractWorkSessions(latestToday) }
                        : null;
                    setCurrentSession(enrichedLatest);
                    setElapsed(0);
                } else {
                    // Active ongoing shift within valid hours: align timer with the latest active session start
                    const activeStartIso =
                        getActiveSessionStartIso(activeSession) ||
                        activeSession.session_start_time ||
                        activeSession.check_in_time ||
                        activeSession.check_in ||
                        activeSession.created_at ||
                        new Date().toISOString();
                    const activeStartTs = new Date(activeStartIso).getTime();
                    const resolvedStartTs = !Number.isNaN(activeStartTs) ? activeStartTs : Date.now();
                    localStorage.setItem('active_session_start_timestamp', resolvedStartTs.toString());

                    const activeWithStart = {
                        ...activeSession,
                        work_sessions: extractWorkSessions(activeSession),
                        session_start_time: new Date(resolvedStartTs).toISOString()
                    };
                    setCurrentSession(activeWithStart);
                    try {
                        localStorage.setItem('active_shift_session', JSON.stringify(activeWithStart));
                    } catch { /* ignore */ }
                }
            } else {
                // 2. Otherwise get latest session today
                const { data: latestToday } = await supabase
                    .from('attendance')
                    .select('*')
                    .eq('employee_id', user.id)
                    .or(`date.eq.${todayStr},attendance_date.eq.${todayStr}`)
                    .order('created_at', { ascending: false })
                    .limit(1)
                    .maybeSingle();

                const enrichedLatest = latestToday
                    ? { ...latestToday, work_sessions: extractWorkSessions(latestToday) }
                    : null;
                setCurrentSession(enrichedLatest);
                setElapsed(0);
                try {
                    localStorage.removeItem('active_shift_session');
                    localStorage.removeItem('active_session_start_timestamp');
                } catch { /* ignore */ }
            }

        } catch (error) {
            logUnexpectedError('Error fetching session:', error);
        } finally {
            setLoadingSession(false);
        }
    };

    // --- Check In / Resume Function (Start Session 1 or Resume Session 2, 3...) ---
    const checkIn = async (attendanceType = null, scanMethod = 'timer') => {
        if (!user || !user.id) {
            console.error('Check-in failed: No user found');
            return { success: false, error: 'User not authenticated' };
        }

        const now = new Date();
        const todayStr = getLocalDateStr(now);
        const nowIso = now.toISOString();
        const nowTs = now.getTime();

        // Use today's existing snapshot (if any) so optimistic resume preserves Session 1 hours & first check-in
        const baseSnapshot =
            currentSession &&
            (currentSession.date === todayStr || currentSession.attendance_date === todayStr) &&
            currentSession.status !== 'absent'
                ? currentSession
                : null;

        const optimisticPlan = buildStartOrResumePayload(baseSnapshot, now, {
            employeeId: user.id,
            attendanceType: attendanceType || baseSnapshot?.attendance_type || (scanMethod === 'manual' ? 'office' : 'wfh'),
            scanMethod,
            dateStr: todayStr,
        });

        const optimisticSession = {
            ...(baseSnapshot || {}),
            ...(optimisticPlan.payload || {}),
            id: baseSnapshot?.id || `temp-${nowTs}`,
            employee_id: user.id,
            date: todayStr,
            attendance_date: todayStr,
            session_start_time: nowIso,
            check_out: null,
            check_out_time: null,
            status: optimisticPlan.payload?.status || 'working',
            work_sessions: optimisticPlan.sessions,
        };

        setCurrentSession(optimisticSession);
        setElapsed(0);
        try {
            localStorage.setItem('active_shift_session', JSON.stringify(optimisticSession));
            localStorage.setItem('active_session_start_timestamp', nowTs.toString());
            setNextVerificationTime(Date.now() + VERIFICATION_INTERVAL_MS);
        } catch (e) {
            console.warn('Storage error:', e);
        }

        if ("Notification" in window && Notification.permission === "granted") {
            try {
                new Notification(optimisticPlan.isResume ? "✅ Work Resumed!" : "✅ Checked In!", {
                    body: optimisticPlan.isResume
                        ? `Session ${optimisticPlan.sessionNumber} started at ${now.toLocaleTimeString()}`
                        : `Shift started at ${now.toLocaleTimeString()}`,
                    icon: "/LOGOOFFICE.png"
                });
            } catch (e) {
                console.warn(e);
            }
        }

        // 2. BACKGROUND SUPABASE SYNC (Fire & reconcile):
        try {
            // A. Sweep overdue previous-day / pre-6PM expired sessions
            await autoCheckoutExpiredAttendance({
                employeeId: user.id,
                isAdmin: user.role === 'admin',
                now
            });

            const { data: openDb } = await supabase
                .from('attendance')
                .select('*')
                .eq('employee_id', user.id)
                .is('check_out_time', null)
                .is('check_out', null)
                .neq('status', 'completed')
                .neq('status', 'absent')
                .order('created_at', { ascending: false })
                .limit(1)
                .maybeSingle();

            if (openDb && !computeAutoCheckoutOutcome(openDb, now)) {
                const startIso = getActiveSessionStartIso(openDb) || openDb.check_in_time || openDb.check_in || nowIso;
                const startMs = new Date(startIso).getTime();
                const resolvedStartTs = !Number.isNaN(startMs) ? startMs : nowTs;
                const activeWithStart = {
                    ...openDb,
                    work_sessions: extractWorkSessions(openDb),
                    session_start_time: new Date(resolvedStartTs).toISOString()
                };
                setCurrentSession(activeWithStart);
                try {
                    localStorage.setItem('active_shift_session', JSON.stringify(activeWithStart));
                    localStorage.setItem('active_session_start_timestamp', resolvedStartTs.toString());
                } catch { /* ignore */ }
                notifyAttendanceUpdated({ employee_id: user.id, action: 'CHECKED_IN' });
                return { success: true, isResume: (activeWithStart.work_sessions?.length || 1) > 1, data: activeWithStart };
            }

            // B. Look up existing row for (employee_id, todayStr) — strictly 1 row per day
            const { data: todayRows } = await supabase
                .from('attendance')
                .select('*')
                .eq('employee_id', user.id)
                .or(`date.eq.${todayStr},attendance_date.eq.${todayStr}`)
                .order('created_at', { ascending: true });

            const existingToday =
                (todayRows || []).find((r) => r.status !== 'absent' && (r.check_in_time || r.check_in)) ||
                (todayRows || [])[0] ||
                null;

            const dbPlan = buildStartOrResumePayload(existingToday, now, {
                employeeId: user.id,
                attendanceType: attendanceType || existingToday?.attendance_type || (scanMethod === 'manual' ? 'office' : 'wfh'),
                scanMethod,
                dateStr: todayStr,
            });

            if (dbPlan.payload?.attendance_type === 'wfh') {
                pauseGeofenceForWfh();
            }

            if (existingToday) {
                const { data: updated, error: updateErr } = await saveAttendanceWithFallback({
                    mode: 'update',
                    rowId: existingToday.id,
                    payload: dbPlan.payload,
                });

                if (!updateErr && updated) {
                    const activeWithStart = {
                        ...updated,
                        work_sessions: dbPlan.sessions,
                        session_start_time: nowIso
                    };
                    setCurrentSession(activeWithStart);
                    try {
                        localStorage.setItem('active_shift_session', JSON.stringify(activeWithStart));
                        localStorage.setItem('active_session_start_timestamp', nowTs.toString());
                    } catch { /* ignore */ }
                    notifyAttendanceUpdated({ employee_id: user.id, action: 'CHECKED_IN', isResume: dbPlan.isResume });
                    return {
                        success: true,
                        isResume: dbPlan.isResume,
                        sessionNumber: dbPlan.sessionNumber,
                        data: activeWithStart,
                    };
                }
            } else {
                // C. Insert single record for today when no record exists for (employee_id, todayStr)
                const checkInData = {
                    employee_id: user.id,
                    ...dbPlan.payload,
                    created_at: nowIso,
                };

                const { data: inserted, error: insertErr } = await saveAttendanceWithFallback({
                    mode: 'insert',
                    payload: checkInData,
                });

                if (insertErr) {
                    console.error('Attendance insert error:', insertErr);
                    return { success: true, isResume: false, sessionNumber: 1, data: optimisticSession };
                }

                if (inserted) {
                    const activeWithStart = {
                        ...inserted,
                        work_sessions: dbPlan.sessions,
                        session_start_time: nowIso
                    };
                    setCurrentSession(activeWithStart);
                    try {
                        localStorage.setItem('active_shift_session', JSON.stringify(activeWithStart));
                        localStorage.setItem('active_session_start_timestamp', nowTs.toString());
                    } catch { /* ignore */ }
                    notifyAttendanceUpdated({ employee_id: user.id, action: 'CHECKED_IN', isResume: false });
                    return { success: true, isResume: false, sessionNumber: 1, data: activeWithStart };
                }
            }

            return {
                success: true,
                isResume: optimisticPlan.isResume,
                sessionNumber: optimisticPlan.sessionNumber,
                data: optimisticSession,
            };
        } catch (dbErr) {
            logUnexpectedError('Check-in background sync error:', dbErr);
            return {
                success: true,
                isResume: optimisticPlan.isResume,
                sessionNumber: optimisticPlan.sessionNumber,
                data: optimisticSession,
            };
        }
    };

    // --- Check Out Function (Off / Stop Session) - Accumulates Session 1 + Session 2... ---
    const checkOut = async () => {
        const now = new Date();
        const nowIso = now.toISOString();
        const todayStr = getLocalDateStr(now);

        const sessionToClose = currentSession;
        const storedStartTs = localStorage.getItem('active_session_start_timestamp');
        const activeStartIso = getActiveSessionStartIso(sessionToClose);

        let startTs = storedStartTs ? parseInt(storedStartTs, 10) : null;
        if (!startTs || Number.isNaN(startTs)) {
            startTs = activeStartIso
                ? new Date(activeStartIso).getTime()
                : now.getTime();
        }

        const optimisticStop = buildStopSessionPayload(sessionToClose, now, {
            employeeId: user?.id,
            fallbackStartTs: startTs,
            dateStr: todayStr,
        });

        // 1. INSTANT OPTIMISTIC OFF (Immediate UI transition; daily total preserves cumulative hours):
        setElapsed(0);
        try {
            localStorage.removeItem('active_shift_session');
            localStorage.removeItem('active_session_start_timestamp');
            localStorage.removeItem('nextVerificationTime');
        } catch (e) {
            console.warn(e);
        }
        stopVerificationTimers();

        const closedSession = {
            ...(sessionToClose || {}),
            ...optimisticStop.payload,
            work_sessions: optimisticStop.sessions,
            session_start_time: null
        };

        setCurrentSession(closedSession);

        if ("Notification" in window && Notification.permission === "granted") {
            try {
                new Notification("🏁 Work Session Stopped", {
                    body: `Session ${optimisticStop.sessionNumber}: ${optimisticStop.sessionHours} hrs • Today Total: ${optimisticStop.totalHours} hrs`,
                    icon: "/LOGOOFFICE.png"
                });
            } catch (e) {
                console.warn(e);
            }
        }

        // 2. BACKGROUND SUPABASE SYNC:
        try {
            let targetRow = null;
            let targetId = sessionToClose?.id;

            if (targetId && !String(targetId).startsWith('temp-') && targetId !== 'pending-session') {
                const { data: rowById } = await supabase
                    .from('attendance')
                    .select('*')
                    .eq('id', targetId)
                    .maybeSingle();
                targetRow = rowById || sessionToClose;
            } else if (user?.id) {
                const { data: existingRows } = await supabase
                    .from('attendance')
                    .select('*')
                    .eq('employee_id', user.id)
                    .or(`date.eq.${todayStr},attendance_date.eq.${todayStr}`)
                    .order('created_at', { ascending: false })
                    .limit(1);

                targetRow = (existingRows || [])[0] || null;
                targetId = targetRow?.id;
            }

            if (targetId && !String(targetId).startsWith('temp-')) {
                const dbStop = buildStopSessionPayload(targetRow || sessionToClose, now, {
                    employeeId: user?.id,
                    fallbackStartTs: startTs,
                    dateStr: todayStr,
                });

                const { data: updated, error: updErr } = await saveAttendanceWithFallback({
                    mode: 'update',
                    rowId: targetId,
                    payload: dbStop.payload,
                });

                if (!updErr && updated) {
                    const updatedWithSessions = {
                        ...updated,
                        work_sessions: dbStop.sessions,
                        session_start_time: null,
                    };
                    setCurrentSession(updatedWithSessions);
                    notifyAttendanceUpdated({ employee_id: user?.id, action: 'CHECKED_OUT' });
                    return {
                        success: true,
                        sessionNumber: dbStop.sessionNumber,
                        sessionHours: dbStop.sessionHours,
                        totalHours: dbStop.totalHours,
                        data: updatedWithSessions,
                    };
                }
            } else if (user?.id) {
                const { data: insertedRec } = await saveAttendanceWithFallback({
                    mode: 'insert',
                    payload: {
                        employee_id: user.id,
                        date: todayStr,
                        attendance_date: todayStr,
                        ...optimisticStop.payload,
                        attendance_type: sessionToClose?.attendance_type || 'office',
                        scan_method: sessionToClose?.scan_method || 'manual',
                        created_at: nowIso,
                    },
                });

                if (insertedRec) {
                    const updatedWithSessions = {
                        ...insertedRec,
                        work_sessions: optimisticStop.sessions,
                        session_start_time: null,
                    };
                    setCurrentSession(updatedWithSessions);
                    notifyAttendanceUpdated({ employee_id: user?.id, action: 'CHECKED_OUT' });
                    return {
                        success: true,
                        sessionNumber: optimisticStop.sessionNumber,
                        sessionHours: optimisticStop.sessionHours,
                        totalHours: optimisticStop.totalHours,
                        data: updatedWithSessions,
                    };
                }
            }

            notifyAttendanceUpdated({ employee_id: user?.id, action: 'CHECKED_OUT' });
            return {
                success: true,
                sessionNumber: optimisticStop.sessionNumber,
                sessionHours: optimisticStop.sessionHours,
                totalHours: optimisticStop.totalHours,
                data: closedSession,
            };
        } catch (dbErr) {
            logUnexpectedError('Check-out background sync error:', dbErr);
            return {
                success: true,
                sessionNumber: optimisticStop.sessionNumber,
                sessionHours: optimisticStop.sessionHours,
                totalHours: optimisticStop.totalHours,
                data: closedSession,
            };
        }
    };

    // Fetch initial session on mount or user change & stay synced with Attendance Scanner updates
    useEffect(() => {
        if (user) {
            fetchCurrentSession();
            const unsubNet = onNetworkRecovered(() => {
                fetchCurrentSession();
            });
            const handleExternalAttendanceUpdate = () => {
                if (!suppressNextSelfEventRef.current) {
                    fetchCurrentSession();
                }
            };
            window.addEventListener('attendance_updated', handleExternalAttendanceUpdate);
            return () => {
                unsubNet();
                window.removeEventListener('attendance_updated', handleExternalAttendanceUpdate);
            };
        } else {
            setCurrentSession(null);
            setLoadingSession(false);
            stopVerificationTimers();
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [user]);

    // --- Main Verification Logic ---
    useEffect(() => {
        if (isWorking) {
            startVerificationCycle();
        } else {
            stopVerificationTimers();
            setShowVerification(false);
        }

        return () => stopVerificationTimers();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [isWorking]);

    // Elapsed Time Timer (Starts strictly at 0 when starting/resuming a session, resets to 0 on off)
    useEffect(() => {
        let interval;
        if (isWorking && currentSession) {
            const getStartTs = () => {
                const activeStartIso = getActiveSessionStartIso(currentSession);
                if (activeStartIso) {
                    const activeMs = new Date(activeStartIso).getTime();
                    if (!Number.isNaN(activeMs)) return activeMs;
                }
                const stored = localStorage.getItem('active_session_start_timestamp');
                if (stored) return parseInt(stored, 10);
                if (currentSession.session_start_time) return new Date(currentSession.session_start_time).getTime();
                return Date.now();
            };

            const startTs = getStartTs();
            const updateTime = () => {
                const diff = Math.max(0, Math.floor((Date.now() - startTs) / 1000));
                setElapsed(diff);
            };

            updateTime();
            interval = setInterval(updateTime, 1000);
        } else {
            setElapsed(0);
        }
        return () => clearInterval(interval);
    }, [isWorking, currentSession?.session_start_time, currentSession?.id, currentSession?.break_end]);

    // Automatic 06:00 PM Daily Shift End Check-Out (plus midnight fallback for late/resumed evening work)
    useEffect(() => {
        if (!isWorking || !currentSession) return;

        const checkSixPmAutoCheckout = async () => {
            const now = new Date();
            const outcome = computeAutoCheckoutOutcome(currentSession, now);

            if (outcome) {
                const cutoffLabel = outcome.isSixPmCutoff ? '6:00 PM' : 'Midnight';
                console.log(`⏰ ${cutoffLabel} reached! Auto-checking out shift at ${outcome.checkOutDate.toLocaleTimeString()}...`);

                // Instantly turn OFF clock and reset UI
                setElapsed(0);
                stopVerificationTimers();
                localStorage.removeItem('active_shift_session');
                localStorage.removeItem('active_session_start_timestamp');
                localStorage.removeItem('nextVerificationTime');

                const completedSession = {
                    ...currentSession,
                    ...(outcome.payload || {}),
                    check_out: outcome.checkOutIso,
                    check_out_time: outcome.checkOutIso,
                    status: 'completed',
                    total_hours: outcome.totalHours,
                    break_hours: outcome.breakHours ?? currentSession.break_hours,
                    work_sessions: outcome.workSessions ?? currentSession.work_sessions,
                    overtime_minutes: currentSession.overtime_minutes || outcome.overtimeMinutes,
                    session_start_time: null
                };
                setCurrentSession(completedSession);

                try {
                    if (currentSession.id && !String(currentSession.id).startsWith('temp-')) {
                        await saveAttendanceWithFallback({
                            mode: 'update',
                            rowId: currentSession.id,
                            onlyIfOpen: true,
                            payload: {
                                ...(outcome.payload || {
                                    check_out: outcome.checkOutIso,
                                    check_out_time: outcome.checkOutIso,
                                    status: 'completed',
                                    total_hours: outcome.totalHours,
                                    overtime_minutes: currentSession.overtime_minutes || outcome.overtimeMinutes,
                                }),
                                updated_at: new Date().toISOString()
                            },
                        });
                    }

                    // Ensure all overdue sessions are synced in Supabase too
                    await autoCheckoutExpiredAttendance({
                        employeeId: user?.id,
                        isAdmin: user?.role === 'admin',
                        now,
                        force: true
                    });
                    notifyAttendanceUpdated({ employee_id: user?.id, action: 'AUTO_CHECKED_OUT' });
                } catch (err) {
                    logUnexpectedError("6 PM auto checkout sync error:", err);
                }

                if ("Notification" in window && Notification.permission === "granted") {
                    try {
                        new Notification(`⏰ Auto Checked Out at ${cutoffLabel}`, {
                            body: `Your work shift was automatically closed at ${cutoffLabel} (${outcome.totalHours} hrs logged).`,
                            icon: "/LOGOOFFICE.png"
                        });
                    } catch (notifErr) {
                        console.warn('Auto-checkout notification error:', notifErr);
                    }
                }
            }
        };

        // Run immediate check in case session opened past 6:00 PM
        checkSixPmAutoCheckout();

        // Poll every 10 seconds while active + schedule exact timeout for 6:00:01 PM (or Midnight if evening resume)
        const interval = setInterval(checkSixPmAutoCheckout, 10000);
        const activeStartIso = getActiveSessionStartIso(currentSession) || currentSession.check_in_time || currentSession.check_in || currentSession.session_start_time;
        const activeStartTs = activeStartIso ? new Date(activeStartIso).getTime() : null;
        const msUntilCutoff = getMsUntilNextAutoCheckoutBoundary(new Date(), activeStartTs);
        const cutoffTimer = setTimeout(checkSixPmAutoCheckout, msUntilCutoff);

        return () => {
            clearInterval(interval);
            clearTimeout(cutoffTimer);
        };
    }, [isWorking, currentSession, user?.id, user?.role]);

    return (
        <AttendanceContext.Provider value={{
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
        }}>
            {children}
        </AttendanceContext.Provider>
    );
};

// eslint-disable-next-line react-refresh/only-export-components
export const useAttendance = () => useContext(AttendanceContext) ?? DEFAULT_ATTENDANCE_CONTEXT;