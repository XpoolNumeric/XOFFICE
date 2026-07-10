import { createContext, useContext, useState, useEffect, useRef } from 'react';
import { supabase } from '../lib/supabase';
import { useAuth } from './AuthContext';

const AttendanceContext = createContext();

export const AttendanceProvider = ({ children }) => {
    const { user } = useAuth();
    const [currentSession, setCurrentSession] = useState(null);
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

    const isWorking = currentSession && !currentSession.check_out_time;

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

        try {
            setLoadingSession(true);
            const { data, error } = await supabase
                .from('attendance')
                .select('*')
                .eq('employee_id', user.id)
                .order('created_at', { ascending: false })
                .limit(1)
                .maybeSingle();

            if (error) throw error;

            if (data) {
                setCurrentSession(data);
            } else {
                setCurrentSession(null);
            }
        } catch (error) {
            console.error('Error fetching session:', error);
        } finally {
            setLoadingSession(false);
        }
    };

    // --- Check In Function ---
    const checkIn = async () => {
        if (!user || !user.id) {
            console.error('Check-in failed: No user found');
            return { success: false, error: 'User not authenticated' };
        }

        // Check if there's already an active session
        if (currentSession && !currentSession.check_out_time) {
            console.warn('Check-in failed: Active session already exists');
            return { success: false, error: 'You already have an active session' };
        }

        try {
            const now = new Date();
            const checkInData = {
                employee_id: user.id,
                check_in_time: now.toISOString(),
                status: 'working',
                date: now.toISOString().split('T')[0]
            };

            console.log('Attempting check-in with data:', checkInData);

            const { data, error } = await supabase
                .from('attendance')
                .insert([checkInData])
                .select()
                .single();

            if (error) {
                console.error('Supabase check-in error:', error);
                throw error;
            }

            console.log('Check-in successful:', data);
            setCurrentSession(data);
            setNextVerificationTime(Date.now() + VERIFICATION_INTERVAL_MS);

            // Show notification
            if ("Notification" in window && Notification.permission === "granted") {
                new Notification("✅ Checked In!", {
                    body: `You checked in at ${now.toLocaleTimeString()}`,
                    icon: "/LOGOOFFICE.png"
                });
            }

            return { success: true, data };
        } catch (error) {
            console.error('Check-in exception:', error);
            return { success: false, error: error.message || 'Failed to check in' };
        }
    };

    // --- Check Out Function ---
    const checkOut = async () => {
        if (!currentSession || currentSession.check_out_time) {
            return { success: false, error: "No active session" };
        }

        try {
            const now = new Date();
            const checkInTime = new Date(currentSession.check_in_time);
            const diffMs = now - checkInTime;
            const hours = diffMs / (1000 * 60 * 60);

            console.log('Attempting check-out for session:', currentSession.id);

            const { data, error } = await supabase
                .from('attendance')
                .update({
                    check_out_time: now.toISOString(),
                    status: 'completed',
                    total_hours: parseFloat(hours.toFixed(2))
                })
                .eq('id', currentSession.id)
                .select()
                .single();

            if (error) {
                console.error('Supabase check-out error:', error);
                throw error;
            }

            console.log('Check-out successful:', data);
            setCurrentSession(data);
            setElapsed(0);
            localStorage.removeItem('nextVerificationTime');
            stopVerificationTimers();

            // Show notification
            if ("Notification" in window && Notification.permission === "granted") {
                new Notification("🏁 Checked Out!", {
                    body: `Session completed. Total: ${hours.toFixed(2)} hours`,
                    icon: "/LOGOOFFICE.png"
                });
            }

            return { success: true, data };
        } catch (error) {
            console.error('Check-out exception:', error);
            return { success: false, error: error.message || 'Failed to check out' };
        }
    };

    // Fetch initial session on mount or user change
    useEffect(() => {
        if (user) {
            fetchCurrentSession();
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

    // Elapsed Time Timer (Visual only)
    useEffect(() => {
        let interval;
        if (isWorking && currentSession) {
            const start = new Date(currentSession.check_in_time).getTime();
            setElapsed(Math.floor((Date.now() - start) / 1000));

            interval = setInterval(() => {
                const now = Date.now();
                setElapsed(Math.floor((now - start) / 1000));
            }, 1000);
        } else {
            setElapsed(0);
        }
        return () => clearInterval(interval);
    }, [isWorking, currentSession]);

    return (
        <AttendanceContext.Provider value={{
            currentSession,
            isWorking,
            elapsed,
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

export const useAttendance = () => useContext(AttendanceContext);