import { useState, useEffect, useRef, useMemo } from 'react';
import Layout from '../components/Layout';
import LiveClock from '../components/LiveClock';
import { canManageEmployeePoints } from '../services/pointsService';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { supabase } from '../lib/supabase';
import { 
    BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, AreaChart, Area
} from 'recharts';
import { 
    Scan, Camera, Search, Clock, Calendar, Users, 
    CheckCircle2, AlertTriangle, XCircle, Volume2, VolumeX, 
    Download, RefreshCw, AlertCircle, FileText, 
    Printer, Maximize2, Minimize2, Check, UserCheck, ShieldAlert, Award, Star, SearchCode,
    FlipHorizontal, Timer, ChevronDown, ScanLine
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { autoCheckoutExpiredAttendance, resolveRecordWithSixPmAutoCheckout } from '../services/autoCheckoutService';
import { calculateCheckInLateStatus, resolveRecordPunctuality } from '../utils/attendancePolicy';
import { formatExcelSafeCsvDate } from '../utils/formatTime';
import './AdminAttendanceScanner.css';

// Timezone-safe local date string helper (YYYY-MM-DD)
const getLocalDateString = (date = new Date()) => {
    const offset = date.getTimezoneOffset();
    const localDate = new Date(date.getTime() - (offset * 60 * 1000));
    return localDate.toISOString().split('T')[0];
};

export default function AdminAttendanceScanner() {
    const { user } = useAuth();
    const { showToast } = useToast();
    const navigate = useNavigate();
    
    // Auth Guard
    useEffect(() => {
        if (user && user.role !== 'admin') {
            showToast('Access Denied: Only administrators can access this page.', 'error');
            navigate('/');
        }
    }, [user, navigate, showToast]);

    // Core States
    const [scannedId, setScannedId] = useState('');
    const [activeScan, setActiveScan] = useState(null); // { type: 'success-in' | 'success-out' | 'warning' | 'error', message: string, employee: object, record: object }
    const [recentScans, setRecentScans] = useState([]);
    const [employeesList, setEmployeesList] = useState([]);

    const openNoIdCardPage = (targetEmp) => {
        if (!targetEmp?.id) return;
        setConfirmedScan(null);
        navigate(`/admin/points/deduct/${targetEmp.id}?rule=ID_CARD`);
    };
    const [leavesCount, setLeavesCount] = useState(0);
    const [loading, setLoading] = useState(true);
    const [actionLoading, setActionLoading] = useState(false);
    
    // Scanner Console States
    const [soundEnabled, setSoundEnabled] = useState(true);
    const [isFullscreen, setIsFullscreen] = useState(false);
    const [cameraActive, setCameraActive] = useState(false);
    const [cameraLoading, setCameraLoading] = useState(false);
    const [cameraError, setCameraError] = useState(null);
    const [scannerStatus, setScannerStatus] = useState('online'); // 'online' | 'offline'
    const [isMirrored, setIsMirrored] = useState(() => {
        const saved = localStorage.getItem('scanner_camera_mirrored');
        return saved ? JSON.parse(saved) : false;
    });

    useEffect(() => {
        localStorage.setItem('scanner_camera_mirrored', JSON.stringify(isMirrored));
    }, [isMirrored]);

    const [confirmedScan, setConfirmedScan] = useState(null);

    useEffect(() => {
        if (!confirmedScan) return;
        const timer = setTimeout(() => {
            setConfirmedScan(null);
        }, 5000);
        return () => clearTimeout(timer);
    }, [confirmedScan]);

    // Manual Search & Filters
    const [searchQuery, setSearchQuery] = useState('');
    const [searchResults, setSearchResults] = useState([]);
    const [showSearchModal, setShowSearchModal] = useState(false);
    const [historyPopupEmployee, setHistoryPopupEmployee] = useState(null);
    const [employeeHistory, setEmployeeHistory] = useState([]);
    
    // Filter controls for Recent Scans table
    const [periodFilter, setPeriodFilter] = useState('today'); // 'today' | 'yesterday' | 'week' | 'month'
    const [statusFilter, setStatusFilter] = useState('all'); // 'all' | 'working' | 'completed' | 'late'
    const [deptFilter, setDeptFilter] = useState('all'); // 'all' | departments

    const scannerInputRef = useRef(null);
    const videoRef = useRef(null);
    const cameraIntervalRef = useRef(null);

    // Audio Tone Generator (Chiptune synthesiser using Web Audio API)
    const playSound = (type) => {
        if (!soundEnabled) return;
        try {
            const audioCtx = new (window.AudioContext || window.webkitAudioContext)();
            const playTone = (freq, duration, typeOpt = 'sine', startTime = 0) => {
                const osc = audioCtx.createOscillator();
                const gainNode = audioCtx.createGain();
                osc.connect(gainNode);
                gainNode.connect(audioCtx.destination);
                
                osc.type = typeOpt;
                osc.frequency.setValueAtTime(freq, audioCtx.currentTime + startTime);
                
                gainNode.gain.setValueAtTime(0.08, audioCtx.currentTime + startTime);
                gainNode.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + startTime + duration);
                
                osc.start(audioCtx.currentTime + startTime);
                osc.stop(audioCtx.currentTime + startTime + duration);
            };

            if (type === 'success-in') {
                // High double beep (chime)
                playTone(660, 0.08, 'sine', 0);
                playTone(880, 0.12, 'sine', 0.08);
            } else if (type === 'success-out') {
                // Descending chime
                playTone(784, 0.08, 'sine', 0);
                playTone(987, 0.08, 'sine', 0.06);
                playTone(1318, 0.15, 'sine', 0.12);
            } else if (type === 'warning') {
                // Flat warning tone
                playTone(330, 0.25, 'triangle', 0);
                playTone(330, 0.25, 'triangle', 0.12);
            } else if (type === 'error') {
                // Low buzzer
                playTone(130, 0.35, 'sawtooth', 0);
            } else if (type === 'ready') {
                // Quick ascending chime
                playTone(523, 0.05, 'sine', 0);
                playTone(659, 0.05, 'sine', 0.05);
                playTone(784, 0.08, 'sine', 0.1);
            }
        } catch (e) {
            console.warn('AudioContext failed:', e);
        }
    };

    // Confetti animation on successful Check-In
    const triggerConfetti = () => {
        const container = document.createElement('div');
        container.style.position = 'fixed';
        container.style.top = '0';
        container.style.left = '0';
        container.style.width = '100vw';
        container.style.height = '100dvh';
        container.style.pointerEvents = 'none';
        container.style.zIndex = '99999';
        document.body.appendChild(container);

        const colors = ['#FFC107', '#FF5722', '#4CAF50', '#2196F3', '#E91E63', '#9C27B0'];
        
        for (let i = 0; i < 50; i++) {
            const piece = document.createElement('div');
            piece.style.position = 'absolute';
            piece.style.width = `${Math.random() * 8 + 6}px`;
            piece.style.height = `${Math.random() * 8 + 6}px`;
            piece.style.backgroundColor = colors[Math.floor(Math.random() * colors.length)];
            piece.style.borderRadius = Math.random() > 0.5 ? '50%' : '2px';
            piece.style.left = `${Math.random() * 100}vw`;
            piece.style.top = `-10px`;
            piece.style.opacity = `${Math.random() * 0.7 + 0.3}`;
            piece.style.transform = `rotate(${Math.random() * 360}deg)`;
            
            container.appendChild(piece);
            
            const duration = Math.random() * 2 + 1.5;
            const drift = Math.random() * 120 - 60;
            
            piece.animate([
                { top: '-10px', transform: 'rotate(0deg)', left: piece.style.left },
                { top: '105vh', transform: `rotate(${Math.random() * 720}deg)`, left: `calc(${piece.style.left} + ${drift}px)` }
            ], {
                duration: duration * 1000,
                easing: 'cubic-bezier(0.1, 0.8, 0.3, 1)',
                fill: 'forwards'
            });
        }

        setTimeout(() => {
            container.remove();
        }, 3500);
    };

    // Auto-focus logic: Keeps scanner input active
    useEffect(() => {
        if (scannerStatus === 'online') {
            scannerInputRef.current?.focus();
        }
        
        const handleFocus = () => {
            if (scannerStatus === 'online' && !showSearchModal && !historyPopupEmployee) {
                scannerInputRef.current?.focus();
            }
        };

        const handleDocClick = () => {
            // Delay focus slightly to avoid blocking inputs or button clicks
            setTimeout(handleFocus, 100);
        };

        document.addEventListener('click', handleDocClick);
        return () => document.removeEventListener('click', handleDocClick);
    }, [scannerStatus, showSearchModal, historyPopupEmployee]);

    // Keyboard Shortcuts
    useEffect(() => {
        const handleKeyDown = (e) => {
            if (e.altKey && e.key.toLowerCase() === 's') {
                e.preventDefault();
                scannerInputRef.current?.focus();
                playSound('ready');
            }
            if (e.altKey && e.key.toLowerCase() === 'c') {
                e.preventDefault();
                toggleCameraScanner();
            }
            if (e.altKey && e.key.toLowerCase() === 'f') {
                e.preventDefault();
                toggleFullscreen();
            }
        };
        document.addEventListener('keydown', handleKeyDown);
        return () => document.removeEventListener('keydown', handleKeyDown);
    }, [cameraActive, isFullscreen]);

    // Fetch initial workspace parameters
    useEffect(() => {
        fetchDashboardData();
        
        // Auto-refresh summary data every 60s when tab is active
        const refreshTimer = setInterval(() => {
            if (typeof document === 'undefined' || !document.hidden) {
                fetchDashboardData(false);
            }
        }, 60000);

        return () => clearInterval(refreshTimer);
    }, [periodFilter]);

    // Standby camera auto-activation
    useEffect(() => {
        if (employeesList.length > 0 && !cameraActive) {
            startCameraStandby();
        }
    }, [employeesList]);

    // Unmount cleanup: ensure all camera tracks are terminated
    useEffect(() => {
        return () => {
            stopCamera();
        };
    }, []);

    const fetchDashboardData = async (showLoading = true) => {
        if (showLoading) setLoading(true);
        try {
            await autoCheckoutExpiredAttendance({ isAdmin: true, employeeId: user?.id });
            const todayStr = getLocalDateString();
            
            // 1. Fetch Employees
            const { data: emps, error: empErr } = await supabase
                .from('employees')
                .select('*')
                .order('name');
            if (empErr) throw empErr;
            setEmployeesList(emps || []);

            // 2. Fetch Leaves counts
            const { data: activeLeaves, error: leavesErr } = await supabase
                .from('leaves')
                .select('id')
                .eq('status', 'approved')
                .lte('start_date', todayStr)
                .gte('end_date', todayStr);
            if (leavesErr) throw leavesErr;
            setLeavesCount(activeLeaves?.length || 0);

            // 3. Fetch Recent Scans based on filter
            let startFilterDate = todayStr;
            if (periodFilter === 'yesterday') {
                const prev = new Date();
                prev.setDate(prev.getDate() - 1);
                startFilterDate = getLocalDateString(prev);
            } else if (periodFilter === 'week') {
                const prev = new Date();
                prev.setDate(prev.getDate() - 7);
                startFilterDate = getLocalDateString(prev);
            } else if (periodFilter === 'month') {
                const prev = new Date();
                prev.setDate(prev.getDate() - 30);
                startFilterDate = getLocalDateString(prev);
            }

            let query = supabase
                .from('attendance')
                .select('*, employees!employee_id(*)');
            
            if (periodFilter === 'today' || periodFilter === 'yesterday') {
                query = query.eq('date', startFilterDate);
            } else {
                query = query.gte('date', startFilterDate).lte('date', todayStr);
            }

            const { data: scans, error: scanErr } = await query.order('created_at', { ascending: false });
            if (scanErr) throw scanErr;
            setRecentScans((scans || []).map((s) => resolveRecordWithSixPmAutoCheckout(s)));

        } catch (error) {
            console.error('Error fetching scanner data:', error);
        } finally {
            if (showLoading) setLoading(false);
        }
    };

    // Standby camera activation
    const startCameraStandby = async () => {
        if (cameraLoading) return;
        try {
            setCameraLoading(true);
            setCameraError(null);

            // Check if mediaDevices API is available
            if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
                throw new Error('Camera API not supported in this browser.');
            }

            // Use video:true for desktop compatibility; facingMode 'environment' is ideal only for mobile
            let stream;
            try {
                stream = await navigator.mediaDevices.getUserMedia({ 
                    video: { facingMode: { ideal: 'environment' }, width: { ideal: 640 }, height: { ideal: 480 } } 
                });
            } catch {
                // Fallback: just request any available camera
                stream = await navigator.mediaDevices.getUserMedia({ video: true });
            }

            if (videoRef.current) {
                videoRef.current.srcObject = stream;
                // Wait for video metadata to load before attempting playback
                await new Promise((resolve) => {
                    const onLoaded = () => resolve();
                    videoRef.current.addEventListener('loadedmetadata', onLoaded, { once: true });
                    // Timeout fallback in case the event never fires
                    setTimeout(resolve, 3000);
                });
                try {
                    await videoRef.current.play();
                } catch (playErr) {
                    console.warn('Video autoplay blocked, retrying muted:', playErr);
                    videoRef.current.muted = true;
                    await videoRef.current.play();
                }
            }
            setCameraActive(true);
            setCameraError(null);
            playSound('ready');
        } catch (err) {
            console.warn('Camera standby access error:', err);
            setCameraActive(false);
            const msg = err.name === 'NotAllowedError' 
                ? 'Camera permission denied. Please allow camera access in your browser settings.'
                : err.name === 'NotFoundError'
                ? 'No camera device found. Connect a webcam and try again.'
                : err.message || 'Unable to access camera.';
            setCameraError(msg);
        } finally {
            setCameraLoading(false);
        }
    };

    const stopCamera = () => {
        if (cameraIntervalRef.current) {
            clearInterval(cameraIntervalRef.current);
            cameraIntervalRef.current = null;
        }
        if (videoRef.current && videoRef.current.srcObject) {
            const tracks = videoRef.current.srcObject.getTracks();
            tracks.forEach(track => track.stop());
            videoRef.current.srcObject = null;
        }
        setCameraActive(false);
    };

    const toggleCameraScanner = () => {
        if (cameraActive) {
            stopCamera();
        } else {
            startCameraStandby();
        }
    };

    // Full screen console mode
    const toggleFullscreen = () => {
        if (!isFullscreen) {
            document.documentElement.requestFullscreen?.();
        } else {
            document.exitFullscreen?.();
        }
        setIsFullscreen(!isFullscreen);
    };

    // Manual lookup search callback
    const handleManualSearch = async (val) => {
        setSearchQuery(val);
        if (!val.trim()) {
            setSearchResults([]);
            return;
        }
        
        const filtered = employeesList.filter(emp => 
            emp.name.toLowerCase().includes(val.toLowerCase()) ||
            emp.employee_id.toLowerCase().includes(val.toLowerCase()) ||
            (emp.email && emp.email.toLowerCase().includes(val.toLowerCase())) ||
            (emp.job_role && emp.job_role.toLowerCase().includes(val.toLowerCase()))
        );
        setSearchResults(filtered);
    };

    // Main Scan Processor
    const handleProcessScan = async (codeStr) => {
        const lookupCode = codeStr || scannedId;
        if (!lookupCode.trim()) return;

        setActionLoading(true);
        setScannedId('');
        
        try {
            // 1. Fetch Employee details
            const { data: employee, error: empErr } = await supabase
                .from('employees')
                .select('*')
                .eq('employee_id', lookupCode.trim())
                .maybeSingle();

            if (empErr) throw empErr;

            if (!employee) {
                playSound('error');
                setActiveScan({
                    type: 'error',
                    message: `Employee ID "${lookupCode}" was not found in the system.`,
                    employee: { name: 'Unknown User', employee_id: lookupCode }
                });
                showToast(`Employee ID "${lookupCode}" was not found`, 'error');
                setActionLoading(false);
                return;
            }

            // 2. Fetch today's record (after closing any overdue sessions)
            await autoCheckoutExpiredAttendance({ isAdmin: true, employeeId: employee.id });
            const todayStr = getLocalDateString();
            const { data: existing, error: existErr } = await supabase
                .from('attendance')
                .select('*')
                .eq('employee_id', employee.id)
                .eq('date', todayStr)
                .maybeSingle();

            if (existErr) throw existErr;

            const timeNow = new Date();
            const dayName = timeNow.toLocaleDateString('en-US', { weekday: 'long' });

            // THIRD SCAN: Already Checked Out
            if (existing && existing.check_out_time) {
                playSound('warning');
                setActiveScan({
                    type: 'warning',
                    message: 'Already Checked Out today.',
                    employee,
                    record: existing
                });
                showToast(`${employee.name} is already checked out today`, 'warning');
            }
            // SECOND SCAN: Register Check-Out
            else if (existing) {
                const checkInTime = new Date(existing.check_in_time);
                const diffMs = timeNow - checkInTime;
                const rawHours = diffMs / 1000 / 60 / 60;
                
                // Break deduction: deduct 1 hour if work duration exceeds 5 hours
                const breakHours = rawHours > 5 ? 1.0 : 0.0;
                const workingHours = Math.max(0, rawHours - breakHours);
                
                // Overtime: hours in excess of 8 standard hours
                const overtime = workingHours > 8 ? workingHours - 8 : 0.0;
                
                // Early exit: standard clock ends at 06:00 PM (18:00)
                const endLimit = new Date(timeNow);
                endLimit.setHours(18, 0, 0, 0);
                let earlyExitMinutes = 0;
                if (timeNow < endLimit) {
                    earlyExitMinutes = Math.floor((endLimit - timeNow) / 1000 / 60);
                }

                // Update row in DB
                const outIso = timeNow.toISOString();
                const { data: updatedRecord, error: updateErr } = await supabase
                    .from('attendance')
                    .update({
                        check_out: outIso,
                        check_out_time: outIso,
                        total_hours: parseFloat(workingHours.toFixed(2)),
                        break_hours: breakHours,
                        overtime: parseFloat(overtime.toFixed(2)),
                        early_exit: earlyExitMinutes,
                        status: 'completed'
                    })
                    .eq('id', existing.id)
                    .select()
                    .single();

                if (updateErr) throw updateErr;

                playSound('success-out');
                setActiveScan({
                    type: 'success-out',
                    message: 'Check-Out Successful',
                    employee,
                    record: updatedRecord
                });
                setConfirmedScan({
                    employee,
                    record: updatedRecord,
                    type: 'check-out'
                });
                showToast(`Check-out confirmed for ${employee.name}`, 'info');

                // Audit log scan activity
                await logScanActivity(employee, 'Check-Out', updatedRecord.id);

            }
            // FIRST SCAN: Register Check-In
            else {
                // 09:00 AM morning start, 09:00 AM - 09:30 AM on-time window (> 09:30 AM is Late)
                const { lateMinutes, status } = calculateCheckInLateStatus(timeNow);

                // Create row in DB
                const { data: newRecord, error: insertErr } = await supabase
                    .from('attendance')
                    .insert([{
                        employee_id: employee.id,
                        date: todayStr,
                        check_in_time: timeNow.toISOString(),
                        day: dayName,
                        status: status,
                        late_minutes: lateMinutes,
                        attendance_type: 'office',
                        scan_method: 'barcode',
                        scanner_id: 'USB-Scanner-01',
                        admin_id: user?.id,
                        admin_name: user?.name
                    }])
                    .select()
                    .single();

                if (insertErr) throw insertErr;

                playSound('success-in');
                triggerConfetti();
                setActiveScan({
                    type: 'success-in',
                    message: 'Check-In Successful',
                    employee,
                    record: newRecord
                });
                setConfirmedScan({
                    employee,
                    record: newRecord,
                    type: 'check-in'
                });
                showToast(`Check-in confirmed for ${employee.name}`, 'success');

                // Audit log scan activity
                await logScanActivity(employee, 'Check-In', newRecord.id);
            }

            // Reload database counts
            fetchDashboardData(false);

        } catch (err) {
            console.error('Scan handling failed:', err);
            playSound('error');
            setActiveScan({
                type: 'error',
                message: err.message || 'An unexpected error occurred during database processing.',
                employee: { name: 'Processing Error' }
            });
            showToast(err.message || 'Error processing scan', 'error');
        } finally {
            setActionLoading(false);
            // Camera stream stays alive — no need to stop and restart it after each scan.
            // The existing interval in startCameraStandby handles periodic simulation.
        }
    };

    // Log Scan activity to a JSON logs array in localStorage to fulfill audit trails
    const logScanActivity = async (employee, action, attendanceId) => {
        try {
            const auditLogs = JSON.parse(localStorage.getItem('audit_logs') || '[]');
            const logEntry = {
                id: Math.random().toString(36).substr(2, 9),
                employee_name: employee.name,
                employee_id: employee.employee_id,
                action: action,
                attendance_id: attendanceId,
                admin_name: user?.name || 'Administrator',
                admin_id: user?.id,
                time: new Date().toISOString(),
                browser: navigator.userAgent,
                device: 'Desktop Console'
            };
            auditLogs.unshift(logEntry);
            localStorage.setItem('audit_logs', JSON.stringify(auditLogs.slice(0, 200)));
        } catch (e) {
            console.error('Logging audit entry failed:', e);
        }
    };

    // Pop open Employee Attendance History Dialog
    const handleViewHistory = async (employee) => {
        setHistoryPopupEmployee(employee);
        try {
            const { data, error } = await supabase
                .from('attendance')
                .select('*')
                .eq('employee_id', employee.id)
                .order('date', { ascending: false })
                .limit(10);
            if (error) throw error;
            setEmployeeHistory(data || []);
        } catch (err) {
            console.error('Error fetching employee history:', err);
        }
    };

    // Filter calculations for Recent Scans listing
    const filteredScansList = useMemo(() => {
        return recentScans.filter(scan => {
            const matchesStatus = statusFilter === 'all' || scan.status === statusFilter;
            const matchesDept = deptFilter === 'all' || scan.employees?.job_role === deptFilter;
            return matchesStatus && matchesDept;
        });
    }, [recentScans, statusFilter, deptFilter]);

    // Unique departments list for filter
    const departments = useMemo(() => {
        const rolesList = employeesList.map(e => e.job_role).filter(Boolean);
        return [...new Set(rolesList)];
    }, [employeesList]);

    // Compute In-Memory Metrics from recentScans
    const calculatedMetrics = useMemo(() => {
        const totalEmps = employeesList.length;
        const todayLocal = getLocalDateString();
        const presentToday = recentScans.filter(r => r.date === todayLocal && r.status !== 'absent');
        
        const presentCount = presentToday.length;
        const checkedInCount = presentToday.filter(r => !r.check_out_time).length;
        const checkedOutCount = presentToday.filter(r => r.check_out_time).length;
        
        const lateCount = presentToday.filter(r => resolveRecordPunctuality(r).isLate).length;
        const absentCount = Math.max(0, totalEmps - presentCount - leavesCount);

        const overtimeScans = recentScans.filter(r => r.date === todayLocal && (parseFloat(r.overtime || 0) > 0));
        const overtimeCount = overtimeScans.length;
        const overtimeHours = overtimeScans.reduce((sum, r) => sum + parseFloat(r.overtime || 0), 0).toFixed(1);

        const completedScans = recentScans.filter(r => r.check_out_time);
        const avgHours = completedScans.length > 0 
            ? (completedScans.reduce((sum, r) => sum + parseFloat(r.total_hours || 0), 0) / completedScans.length).toFixed(1)
            : '0.0';

        return {
            totalEmps,
            presentCount,
            checkedInCount,
            checkedOutCount,
            overtimeCount,
            overtimeHours,
            lateCount,
            absentCount,
            avgHours
        };
    }, [recentScans, employeesList, leavesCount]);

    // Recharts Data Processing for Weekly summary
    const weeklyChartData = useMemo(() => {
        const daysMap = {};
        const daysOfWeek = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
        
        // Initialize last 7 days
        for (let i = 6; i >= 0; i--) {
            const date = new Date();
            date.setDate(date.getDate() - i);
            const dateStr = getLocalDateString(date);
            const dayLabel = daysOfWeek[date.getDay()];
            daysMap[dateStr] = { date: dateStr, name: dayLabel, Present: 0, Late: 0 };
        }

        recentScans.forEach(scan => {
            if (daysMap[scan.date]) {
                if (resolveRecordPunctuality(scan).isLate) {
                    daysMap[scan.date].Late += 1;
                } else if (scan.status !== 'absent') {
                    daysMap[scan.date].Present += 1;
                }
            }
        });

        return Object.values(daysMap);
    }, [recentScans]);

    // CSV Exporter
    const handleExportCSV = () => {
        const headers = ['Employee ID,Name,Role,Date,Day,Check-In,Check-Out,Working Hours,Status,Method,Admin'];
        const rows = filteredScansList.map(r => 
            `"${r.employees?.employee_id || ''}","${r.employees?.name || ''}","${r.employees?.job_role || ''}","${String(formatExcelSafeCsvDate(r.date || r.check_in_time)).replace(/"/g, '""')}","${r.day || ''}","${r.check_in_time ? new Date(r.check_in_time).toLocaleTimeString() : ''}","${r.check_out_time ? new Date(r.check_out_time).toLocaleTimeString() : ''}","${r.total_hours || '0.00'}","${r.status || ''}","${r.scan_method || ''}","${r.admin_name || ''}"`
        );
        const csvContent = '\uFEFF' + [headers, ...rows].join("\n");
        const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.setAttribute("href", url);
        link.setAttribute("download", `Xpool_Attendance_${periodFilter}_export.csv`);
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        URL.revokeObjectURL(url);
    };

    // Print window helper
    const handlePrint = () => {
        window.print();
    };

    // Check-in calculation displays
    const calculateCheckinDetails = (record) => {
        if (!record) return null;
        const checkin = new Date(record.check_in_time);
        const officeLimit = new Date(checkin);
        officeLimit.setHours(9, 0, 0, 0);

        let desc = 'On Time';
        let isLateVal = false;
        const punctuality = resolveRecordPunctuality(record);
        
        if (punctuality.isLate) {
            desc = `${punctuality.lateMinutes} Mins Late`;
            isLateVal = true;
        }
        
        return {
            time: checkin.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
            desc,
            isLate: isLateVal
        };
    };

    // Helper data for Hub design
    const currentDayName = useMemo(() => {
        return new Date().toLocaleDateString('en-US', { weekday: 'short' });
    }, []);

    const todayDayStats = useMemo(() => {
        return weeklyChartData.find(d => d.name === currentDayName) || { Late: 0, Present: 0 };
    }, [weeklyChartData, currentDayName]);

    const departmentsList = useMemo(() => {
        const set = new Set();
        employeesList.forEach(e => {
            if (e.job_role) set.add(e.job_role);
        });
        return Array.from(set);
    }, [employeesList]);

    // Keyboard shortcut Alt+S to focus scanner input
    useEffect(() => {
        const handleKeyDownShortcut = (e) => {
            if (e.altKey && (e.key === 's' || e.key === 'S')) {
                e.preventDefault();
                scannerInputRef.current?.focus();
            }
        };
        window.addEventListener('keydown', handleKeyDownShortcut);
        return () => window.removeEventListener('keydown', handleKeyDownShortcut);
    }, []);

    return (
        <Layout>
            <div className={`hub-page-container ${isFullscreen ? 'fullscreen-mode' : ''}`}>
                
                {/* 1. ATTENDANCE SCANNER HUB HEADER CARD */}
                <div className="hub-card hub-header-card">
                    <div className="hub-header-top-row">
                        <div className="hub-header-icon-box">
                            <Scan size={26} className="text-slate-800" />
                        </div>
                        <div className="hub-header-text">
                            <h2 className="hub-main-title">Attendance Scanner Hub</h2>
                            <p className="hub-sub-title">Real-time QR, Barcode &amp; manual credential authentication console.</p>
                        </div>
                    </div>

                    <div className="hub-clock-card">
                        <div className="hub-clock-icon-wrap">
                            <Clock size={18} className="text-amber-600" />
                        </div>
                        <LiveClock variant="scanner" />
                    </div>
                </div>

                {/* 2. SCANNER CONTROL DESK */}
                <div className="hub-card hub-desk-card">
                    <h3 className="hub-card-heading">Scanner Control Desk</h3>

                    {/* Dark Viewfinder Box with yellow dashed target */}
                    <div className="hub-viewfinder-box">
                        <video 
                            ref={videoRef} 
                            autoPlay 
                            muted 
                            playsInline 
                            className={`hub-camera-video ${isMirrored ? 'mirrored' : ''}`}
                            style={{ display: cameraActive ? 'block' : 'none' }}
                        />
                        <div className="hub-viewfinder-dashed-frame"></div>
                        
                        <div 
                            className="hub-standby-pill" 
                            onClick={cameraActive ? stopCamera : startCameraStandby}
                            title="Click to toggle camera"
                        >
                            <RefreshCw size={13} className={`text-slate-300 ${cameraActive ? 'animate-spin' : ''}`} />
                            <div className="hub-standby-pill-text">
                                <span className="hub-pill-bold">{cameraActive ? 'LIVE' : 'STANDBY'}</span>
                                <span className="hub-pill-light">SCANNER ACTIVE</span>
                            </div>
                        </div>
                    </div>

                    {/* Barcode/QR input field */}
                    <form onSubmit={(e) => { e.preventDefault(); handleProcessScan(); }} className="hub-input-form">
                        <div className="hub-input-wrapper">
                            <Scan size={18} className="hub-input-left-icon text-slate-400" />
                            <input
                                ref={scannerInputRef}
                                type="text"
                                value={scannedId}
                                onChange={(e) => setScannedId(e.target.value)}
                                placeholder="Ready... Scan Barcode/QR..."
                                className="hub-barcode-input"
                                disabled={actionLoading || scannerStatus === 'offline'}
                                autoComplete="off"
                            />
                        </div>
                    </form>

                    {/* Buttons row: Manual Lookup & Disable Scanner */}
                    <div className="hub-desk-buttons-row">
                        <button 
                            type="button" 
                            onClick={() => setShowSearchModal(true)} 
                            className="hub-btn-lookup"
                        >
                            <Search size={15} className="text-slate-500" />
                            <span>Manual Lookup</span>
                        </button>
                        <button 
                            type="button" 
                            onClick={() => setScannerStatus(scannerStatus === 'online' ? 'offline' : 'online')} 
                            className="hub-btn-toggle"
                        >
                            <span className="hub-toggle-text-red">
                                {scannerStatus === 'online' ? 'Disable Scanner' : 'Enable Scanner'}
                            </span>
                        </button>
                    </div>

                    {/* Status row */}
                    <div className="hub-console-status-row">
                        <span className={`hub-status-dot ${scannerStatus === 'online' ? 'online' : 'offline'}`}></span>
                        <span className="hub-status-label">
                            Console Status: <strong>{scannerStatus === 'online' ? 'ONLINE' : 'OFFLINE'}</strong>
                        </span>
                    </div>

                    {/* Quick action buttons row */}
                    <div className="hub-action-btns-row">
                        <button 
                            type="button" 
                            onClick={cameraActive ? stopCamera : startCameraStandby} 
                            className={`hub-circle-icon-btn ${cameraActive ? 'active-amber' : ''}`}
                            title={cameraActive ? 'Stop Camera' : 'Start Camera'}
                        >
                            <Camera size={18} className="text-amber-600" />
                        </button>
                        <button 
                            type="button" 
                            onClick={() => { scannerInputRef.current?.focus(); showToast('Scanner input focused', 'info'); }} 
                            className="hub-circle-icon-btn"
                            title="Barcode Input Focus"
                        >
                            <ScanLine size={18} className="text-amber-600" />
                        </button>
                        <button 
                            type="button" 
                            onClick={() => fetchDashboardData(false)} 
                            className="hub-circle-icon-btn"
                            title="Refresh Console Data"
                        >
                            <RefreshCw size={17} className="text-slate-600" />
                        </button>
                        <button 
                            type="button" 
                            onClick={() => setSoundEnabled(!soundEnabled)} 
                            className="hub-circle-icon-btn"
                            title={soundEnabled ? 'Mute Audio' : 'Unmute Audio'}
                        >
                            {soundEnabled ? <Volume2 size={18} className="text-amber-600" /> : <VolumeX size={18} className="text-slate-400" />}
                        </button>
                        <button 
                            type="button" 
                            onClick={toggleFullscreen} 
                            className="hub-circle-icon-btn"
                            title={isFullscreen ? 'Exit Fullscreen' : 'Fullscreen'}
                        >
                            <Maximize2 size={17} className="text-slate-600" />
                        </button>
                    </div>
                </div>

                {/* 3. SCANNER HUD RESULT */}
                <div className="hub-card hub-hud-card">
                    <h3 className="hub-card-heading">Scanner HUD Result</h3>

                    {activeScan ? (
                        <div className={`hub-active-result-box ${activeScan.type}`}>
                            <div className="hub-result-header">
                                <div className="hub-result-badge">
                                    {activeScan.type === 'success-in' ? (
                                        <CheckCircle2 size={24} className="text-emerald-500" />
                                    ) : activeScan.type === 'success-out' ? (
                                        <CheckCircle2 size={24} className="text-amber-500" />
                                    ) : (
                                        <AlertTriangle size={24} className="text-rose-500" />
                                    )}
                                </div>
                                <div className="hub-result-title-wrap">
                                    <h4 className="hub-result-title">{activeScan.message}</h4>
                                    <span className="hub-result-emp-name">{activeScan.employee?.name}</span>
                                </div>
                                <button 
                                    type="button" 
                                    onClick={() => setActiveScan(null)}
                                    className="hub-result-close"
                                >
                                    ✕
                                </button>
                            </div>

                            {activeScan.record && (
                                <div className="hub-result-details-grid">
                                    <div>
                                        <span className="hub-res-label">Employee ID</span>
                                        <span className="hub-res-val">{activeScan.employee?.employee_id}</span>
                                    </div>
                                    <div>
                                        <span className="hub-res-label">Role</span>
                                        <span className="hub-res-val">{activeScan.employee?.job_role || 'Staff'}</span>
                                    </div>
                                    <div>
                                        <span className="hub-res-label">Time</span>
                                        <span className="hub-res-val">
                                            {activeScan.record.check_out_time
                                                ? new Date(activeScan.record.check_out_time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
                                                : new Date(activeScan.record.check_in_time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                                        </span>
                                    </div>
                                    <div>
                                        <span className="hub-res-label">Status</span>
                                        <span className={`hub-res-tag ${activeScan.record.status}`}>
                                            {activeScan.record.status?.toUpperCase()}
                                        </span>
                                    </div>
                                </div>
                            )}

                            {activeScan.employee?.id && canManageEmployeePoints(user, activeScan.employee) && (
                                <button
                                    type="button"
                                    onClick={() => openNoIdCardPage(activeScan.employee)}
                                    style={{
                                        marginTop: '0.75rem',
                                        width: '100%',
                                        minHeight: '42px',
                                        borderRadius: '10px',
                                        border: '1px solid #fecaca',
                                        background: '#fef2f2',
                                        color: '#b91c1c',
                                        fontWeight: 700,
                                        fontSize: '0.8rem',
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        justifyContent: 'center',
                                        gap: '0.4rem',
                                        cursor: 'pointer',
                                    }}
                                >
                                    <ShieldAlert size={15} />
                                    <span>No ID Card? Decrease -2 Points</span>
                                </button>
                            )}
                        </div>
                    ) : (
                        <div className="hub-hud-awaiting-container">
                            <div className="hub-hud-icon-badge">
                                <Scan size={26} className="text-amber-500" />
                            </div>
                            <div className="hub-hud-awaiting-text">Awaiting credential scans...</div>
                            <div className="hub-hud-shortcut-badge">
                                Shortcut: <strong>Alt+S</strong> to force focus input
                            </div>
                        </div>
                    )}
                </div>

                {/* 4. 4 STAT KPI CARDS (2x2 GRID) */}
                <div className="hub-kpi-stat-grid">
                    {/* Card 1: Present */}
                    <div className="hub-kpi-item">
                        <div className="hub-kpi-icon-square emerald">
                            <UserCheck size={18} className="text-emerald-600" />
                        </div>
                        <div className="hub-kpi-meta">
                            <div className="hub-kpi-number">{calculatedMetrics.presentCount}</div>
                            <div className="hub-kpi-title">PRESENT...</div>
                        </div>
                    </div>

                    {/* Card 2: Checked In */}
                    <div className="hub-kpi-item">
                        <div className="hub-kpi-icon-square amber">
                            <Clock size={18} className="text-amber-600" />
                        </div>
                        <div className="hub-kpi-meta">
                            <div className="hub-kpi-number">{calculatedMetrics.checkedInCount}</div>
                            <div className="hub-kpi-title">CHECKED...</div>
                        </div>
                    </div>

                    {/* Card 3: Checked Out */}
                    <div className="hub-kpi-item">
                        <div className="hub-kpi-icon-square sky">
                            <CheckCircle2 size={18} className="text-sky-600" />
                        </div>
                        <div className="hub-kpi-meta">
                            <div className="hub-kpi-number">{calculatedMetrics.checkedOutCount ?? 0}</div>
                            <div className="hub-kpi-title">CHECKED...</div>
                        </div>
                    </div>

                    {/* Card 4: Late */}
                    <div className="hub-kpi-item">
                        <div className="hub-kpi-icon-square rose">
                            <AlertTriangle size={18} className="text-rose-600" />
                        </div>
                        <div className="hub-kpi-meta">
                            <div className="hub-kpi-number">{calculatedMetrics.lateCount}</div>
                            <div className="hub-kpi-title">LATE ENR...</div>
                        </div>
                    </div>
                </div>

                {/* 5. WEEKLY SCANNING PATTERNS (IMAGE 3) */}
                <div className="hub-card hub-patterns-card">
                    <h3 className="hub-card-heading">Weekly Scanning Patterns</h3>

                    <div className="hub-chart-container">
                        <ResponsiveContainer width="100%" height={160}>
                            <AreaChart data={weeklyChartData} margin={{ top: 20, right: 15, left: -25, bottom: 0 }}>
                                <defs>
                                    <linearGradient id="hubRoseGrad" x1="0" y1="0" x2="0" y2="1">
                                        <stop offset="5%" stopColor="#f43f5e" stopOpacity={0.12} />
                                        <stop offset="95%" stopColor="#f43f5e" stopOpacity={0.0} />
                                    </linearGradient>
                                </defs>
                                <XAxis 
                                    dataKey="name" 
                                    stroke="#94a3b8" 
                                    fontSize={11} 
                                    tickLine={false} 
                                    axisLine={{ stroke: '#f1f5f9' }} 
                                />
                                <YAxis 
                                    stroke="#94a3b8" 
                                    fontSize={11} 
                                    tickLine={false} 
                                    axisLine={false} 
                                    domain={[0, 4]} 
                                    ticks={[0, 1, 2, 3, 4]} 
                                />
                                <Tooltip 
                                    contentStyle={{ 
                                        background: '#1c212e', 
                                        color: '#ffffff', 
                                        borderRadius: '10px', 
                                        border: 'none', 
                                        fontSize: '11px',
                                        padding: '6px 10px'
                                    }} 
                                />
                                <Area 
                                    type="monotone" 
                                    dataKey="Late" 
                                    stroke="#f43f5e" 
                                    strokeWidth={2.2} 
                                    fillOpacity={1} 
                                    fill="url(#hubRoseGrad)"
                                    dot={(props) => {
                                        const isSatOrToday = props.payload?.name === currentDayName || props.payload?.name === 'Sat';
                                        if (isSatOrToday) {
                                            return (
                                                <circle 
                                                    key={props.key} 
                                                    cx={props.cx} 
                                                    cy={props.cy} 
                                                    r={4.5} 
                                                    fill="#f43f5e" 
                                                    stroke="#ffffff" 
                                                    strokeWidth={2} 
                                                />
                                            );
                                        }
                                        return null;
                                    }} 
                                />
                            </AreaChart>
                        </ResponsiveContainer>

                        {/* Floating Dark Tooltip Box matching Screenshot */}
                        <div className="hub-chart-floating-box">
                            <div className="hub-floating-day">{currentDayName}</div>
                            <div className="hub-floating-row red">
                                Late : {todayDayStats.Late}
                            </div>
                            <div className="hub-floating-row green">
                                Present : {todayDayStats.Present}
                            </div>
                        </div>
                    </div>
                </div>

                {/* 6. RECENT SCANS (IMAGE 3) */}
                <div className="hub-card hub-scans-card">
                    <h3 className="hub-card-heading">Recent Scans ({filteredScansList.length})</h3>

                    {/* Filter dropdowns & actions row */}
                    <div className="hub-filters-bar">
                        <div className="hub-dropdown-control">
                            <select 
                                value={periodFilter} 
                                onChange={(e) => setPeriodFilter(e.target.value)} 
                                className="hub-filter-select"
                            >
                                <option value="today">Today</option>
                                <option value="yesterday">Yesterday</option>
                                <option value="week">This Week</option>
                                <option value="month">This Month</option>
                            </select>
                            <ChevronDown size={13} className="hub-dropdown-chevron" />
                        </div>

                        <div className="hub-dropdown-control">
                            <select 
                                value={deptFilter} 
                                onChange={(e) => setDeptFilter(e.target.value)} 
                                className="hub-filter-select"
                            >
                                <option value="all">All Departments</option>
                                {departmentsList.map(dept => (
                                    <option key={dept} value={dept}>{dept}</option>
                                ))}
                            </select>
                            <ChevronDown size={13} className="hub-dropdown-chevron" />
                        </div>

                        <div className="hub-dropdown-control">
                            <select 
                                value={statusFilter} 
                                onChange={(e) => setStatusFilter(e.target.value)} 
                                className="hub-filter-select"
                            >
                                <option value="all">All Statuses</option>
                                <option value="working">Present / Working</option>
                                <option value="completed">Completed</option>
                                <option value="late">Late</option>
                            </select>
                            <ChevronDown size={13} className="hub-dropdown-chevron" />
                        </div>

                        <div className="hub-export-icons-wrap">
                            <button 
                                type="button" 
                                onClick={handleExportCSV} 
                                className="hub-circle-export-btn"
                                title="Download CSV"
                            >
                                <Download size={14} className="text-slate-600" />
                            </button>
                            <button 
                                type="button" 
                                onClick={handlePrint} 
                                className="hub-circle-export-btn"
                                title="Print Records"
                            >
                                <Printer size={14} className="text-slate-600" />
                            </button>
                        </div>
                    </div>

                    {/* Empty State or Scans List */}
                    {filteredScansList.length === 0 ? (
                        <div className="hub-scans-empty-box">
                            <div className="hub-empty-exclamation-circle">
                                <span>!</span>
                            </div>
                            <p className="hub-empty-message">No scanning entries match active filters.</p>
                        </div>
                    ) : (
                        <div className="hub-scans-records-list">
                            {filteredScansList.slice(0, 15).map((scan) => {
                                const isWorking = !scan.check_out_time;
                                return (
                                    <div 
                                        key={scan.id} 
                                        className="hub-scan-item-row"
                                        onClick={() => scan.employees && handleViewHistory(scan.employees)}
                                    >
                                        <div className="hub-scan-item-left">
                                            <div className="hub-scan-emp-avatar">
                                                {scan.employees?.avatar_url ? (
                                                    <img src={scan.employees.avatar_url} alt={scan.employees.name} />
                                                ) : (
                                                    <span>{scan.employees?.name?.charAt(0) || 'U'}</span>
                                                )}
                                            </div>
                                            <div>
                                                <div className="hub-scan-emp-name">{scan.employees?.name || 'Staff Member'}</div>
                                                <div className="hub-scan-emp-sub">{scan.employees?.employee_id} • {scan.employees?.job_role || 'Staff'}</div>
                                            </div>
                                        </div>

                                        <div className="hub-scan-item-right">
                                            <span className={`hub-status-pill-badge ${isWorking ? 'working' : scan.status === 'late' ? 'late' : 'completed'}`}>
                                                {isWorking ? 'WORKING' : scan.status === 'late' ? 'LATE' : 'COMPLETED'}
                                            </span>
                                            <span className="hub-scan-time-text">
                                                {scan.check_in_time ? new Date(scan.check_in_time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '--:--'}
                                            </span>
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    )}
                </div>

                {/* MANUAL LOOKUP SEARCH MODAL */}
                {showSearchModal && (
                    <div className="scanner-modal-backdrop" onClick={() => setShowSearchModal(false)}>
                        <div className="scanner-modal-sheet glass-card" onClick={(e) => e.stopPropagation()}>
                            <div className="modal-header">
                                <h3 className="modal-title flex items-center gap-2">
                                    <Search className="h-5 w-5 text-yellow-500" />
                                    Manual Employee Lookup & Check-In/Out
                                </h3>
                                <button onClick={() => setShowSearchModal(false)} className="close-modal-btn">✕</button>
                            </div>
                            
                            <div className="modal-search-field">
                                <Search className="input-search-icon" />
                                <input
                                    type="text"
                                    value={searchQuery}
                                    onChange={(e) => handleManualSearch(e.target.value)}
                                    placeholder="Search by Name, Employee ID, Email, Role..."
                                    className="modal-search-input"
                                    autoFocus
                                />
                            </div>

                            <div className="search-results-box">
                                {searchQuery && searchResults.length === 0 ? (
                                    <p className="no-results-msg">No employees match your search query.</p>
                                ) : searchQuery ? (
                                    <div className="results-list">
                                        {searchResults.map(emp => (
                                            <div key={emp.id} className="result-item-card">
                                                <div className="result-item-left">
                                                    <div className="result-avatar">
                                                        {emp.avatar_url ? (
                                                            <img src={emp.avatar_url} alt="Profile" />
                                                        ) : (
                                                            emp.name?.charAt(0)
                                                        )}
                                                    </div>
                                                    <div>
                                                        <h4 className="result-name">{emp.name}</h4>
                                                        <span className="result-id">{emp.employee_id}</span>
                                                        <span className="result-dept ml-2">({emp.job_role})</span>
                                                    </div>
                                                </div>
                                                <div className="result-actions">
                                                    <button 
                                                        onClick={() => {
                                                            setShowSearchModal(false);
                                                            handleProcessScan(emp.employee_id);
                                                            setSearchQuery('');
                                                        }}
                                                        className="btn-select-employee"
                                                    >
                                                        Log Scan
                                                    </button>
                                                </div>
                                            </div>
                                        ))}
                                    </div>
                                ) : (
                                    <div className="search-modal-empty-state">
                                        <SearchCode className="h-12 w-12 text-yellow-500 opacity-20 mb-2" />
                                        <p>Type to search and select employee credentials.</p>
                                    </div>
                                )}
                            </div>
                        </div>
                    </div>
                )}

                {/* EMPLOYEE HISTORY & STREAK MODAL */}
                {historyPopupEmployee && (
                    <div className="scanner-modal-backdrop" onClick={() => setHistoryPopupEmployee(null)}>
                        <div className="scanner-modal-sheet glass-card max-w-lg" onClick={(e) => e.stopPropagation()}>
                            <div className="modal-header">
                                <h3 className="modal-title flex items-center gap-2">
                                    <Award className="h-5 w-5 text-yellow-500" />
                                    Analytics & Achievements: {historyPopupEmployee.name}
                                </h3>
                                <button onClick={() => setHistoryPopupEmployee(null)} className="close-modal-btn">✕</button>
                            </div>
                            
                            <div className="streak-dashboard-badge">
                                <div className="streak-left">
                                    <div className="circle-star">
                                        <Star className="h-6 w-6 text-yellow-500 fill-current" />
                                    </div>
                                    <div>
                                        <h4>{employeeHistory.length >= 5 ? 'Attendance Champion' : employeeHistory.length > 0 ? 'Active Member' : 'New Member'}</h4>
                                        <p className="text-xs text-yellow-600 font-bold">
                                            {employeeHistory.length > 0
                                                ? `${Math.round((employeeHistory.filter(h => h.status !== 'absent' && !resolveRecordPunctuality(h).isLate).length / employeeHistory.length) * 100)}% Reliability Status`
                                                : 'No Prior Records'}
                                        </p>
                                    </div>
                                </div>
                                <div className="streak-count-pill">
                                    <span>🔥 {employeeHistory.length} Days Logged</span>
                                </div>
                            </div>

                            <div className="history-logs-section">
                                <h4 className="section-title">Last 10 Scanning Records</h4>
                                <div className="history-scans-list">
                                    {employeeHistory.length === 0 ? (
                                        <p className="no-history-msg">No prior attendance logged in the system.</p>
                                    ) : (
                                        employeeHistory.map(h => (
                                            <div key={h.id} className="history-log-row">
                                                <div className="history-log-left">
                                                    <span className="h-log-date font-bold">{h.date}</span>
                                                    <span className="h-log-day text-xs text-muted-foreground ml-1">({h.day})</span>
                                                </div>
                                                <div className="history-log-middle">
                                                    <span className="h-log-hours font-mono bg-yellow-100 text-yellow-900 px-1.5 py-0.5 rounded font-bold">{h.total_hours || '0.00'} Hrs</span>
                                                </div>
                                                <div className="history-log-right">
                                                    <span className={`status-badge ${h.status}`}>{h.status}</span>
                                                </div>
                                            </div>
                                        ))
                                    )}
                                </div>
                            </div>
                        </div>
                    </div>
                )}

                {/* ATTENDANCE CONFIRMED POPUP MODAL */}
                {confirmedScan && (
                    <div className="scanner-modal-backdrop" onClick={() => setConfirmedScan(null)}>
                        <div className="scanner-modal-sheet glass-card max-w-md" onClick={(e) => e.stopPropagation()} style={{ textAlign: 'center' }}>
                            <div style={{
                                width: '68px',
                                height: '68px',
                                borderRadius: '50%',
                                background: confirmedScan.type === 'check-in' ? 'rgba(16, 185, 129, 0.15)' : 'rgba(255, 193, 7, 0.15)',
                                color: confirmedScan.type === 'check-in' ? '#10B981' : '#FFC107',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                margin: '0 auto 1rem',
                                boxShadow: confirmedScan.type === 'check-in' ? '0 0 25px rgba(16, 185, 129, 0.25)' : '0 0 25px rgba(255, 193, 7, 0.25)'
                            }}>
                                <CheckCircle2 size={40} />
                            </div>

                            <h3 style={{ fontSize: '1.4rem', fontWeight: 800, margin: '0 0 0.5rem', color: 'var(--foreground)' }}>
                                {confirmedScan.type === 'check-in' ? 'Attendance Confirmed' : 'Check-Out Confirmed'}
                            </h3>
                            <p style={{ color: 'var(--muted-foreground)', fontSize: '0.875rem', margin: '0 0 1.25rem' }}>
                                {confirmedScan.type === 'check-in' ? 'Employee check-in logged to the system' : 'Employee shift check-out recorded'}
                            </p>

                            <div style={{
                                display: 'flex',
                                alignItems: 'center',
                                gap: '1rem',
                                padding: '1rem',
                                background: 'rgba(0, 0, 0, 0.03)',
                                borderRadius: '1rem',
                                marginBottom: '1.25rem',
                                border: '1px solid var(--border)',
                                textAlign: 'left'
                            }}>
                                <div style={{
                                    width: '54px',
                                    height: '54px',
                                    borderRadius: '50%',
                                    background: 'var(--primary)',
                                    color: '#000',
                                    fontWeight: 800,
                                    fontSize: '1.3rem',
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    overflow: 'hidden',
                                    flexShrink: 0
                                }}>
                                    {confirmedScan.employee.avatar_url ? (
                                        <img src={confirmedScan.employee.avatar_url} alt={confirmedScan.employee.name} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                                    ) : (
                                        confirmedScan.employee.name?.charAt(0) || 'U'
                                    )}
                                </div>
                                <div style={{ minWidth: 0 }}>
                                    <div style={{ fontWeight: 700, fontSize: '1.05rem', color: 'var(--foreground)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                        {confirmedScan.employee.name}
                                    </div>
                                    <div style={{ fontSize: '0.8rem', color: 'var(--muted-foreground)' }}>
                                        ID: {confirmedScan.employee.employee_id} • {confirmedScan.employee.job_role || 'Staff'}
                                    </div>
                                </div>
                            </div>

                            <div style={{
                                display: 'grid',
                                gridTemplateColumns: '1fr 1fr',
                                gap: '0.75rem',
                                marginBottom: '1.5rem',
                                fontSize: '0.85rem'
                            }}>
                                <div style={{ padding: '0.75rem', background: 'var(--card)', borderRadius: '0.625rem', border: '1px solid var(--border)', textAlign: 'left' }}>
                                    <span style={{ color: 'var(--muted-foreground)', display: 'block', fontSize: '0.75rem' }}>Timestamp</span>
                                    <strong style={{ fontFamily: 'var(--font-mono)', fontSize: '0.95rem' }}>
                                        {confirmedScan.type === 'check-in'
                                            ? (confirmedScan.record.check_in_time ? new Date(confirmedScan.record.check_in_time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : 'Now')
                                            : (confirmedScan.record.check_out_time ? new Date(confirmedScan.record.check_out_time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : 'Now')}
                                    </strong>
                                </div>
                                <div style={{ padding: '0.75rem', background: 'var(--card)', borderRadius: '0.625rem', border: '1px solid var(--border)', textAlign: 'left' }}>
                                    <span style={{ color: 'var(--muted-foreground)', display: 'block', fontSize: '0.75rem' }}>
                                        {confirmedScan.type === 'check-in' ? 'Punctuality' : 'Working Time'}
                                    </span>
                                    <strong style={{
                                        color: confirmedScan.type === 'check-in' 
                                            ? (resolveRecordPunctuality(confirmedScan.record).isLate ? '#EF4444' : '#10B981')
                                            : 'var(--foreground)',
                                        fontSize: '0.95rem'
                                    }}>
                                        {confirmedScan.type === 'check-in' 
                                            ? (resolveRecordPunctuality(confirmedScan.record).isLate ? `${resolveRecordPunctuality(confirmedScan.record).lateMinutes}m Late` : 'On Time')
                                            : `${confirmedScan.record.total_hours || '0.00'} hrs`}
                                    </strong>
                                </div>
                            </div>

                            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
                                {confirmedScan.employee?.id && canManageEmployeePoints(user, confirmedScan.employee) && (
                                    <button
                                        type="button"
                                        onClick={() => openNoIdCardPage(confirmedScan.employee)}
                                        style={{
                                            width: '100%',
                                            minHeight: '44px',
                                            borderRadius: '10px',
                                            border: '1px solid #fecaca',
                                            background: '#fef2f2',
                                            color: '#b91c1c',
                                            fontWeight: 700,
                                            fontSize: '0.85rem',
                                            display: 'inline-flex',
                                            alignItems: 'center',
                                            justifyContent: 'center',
                                            gap: '0.4rem',
                                            cursor: 'pointer',
                                        }}
                                    >
                                        <ShieldAlert size={16} />
                                        <span>Mark No ID Card (-2 Points)</span>
                                    </button>
                                )}

                                <button
                                    type="button"
                                    onClick={() => setConfirmedScan(null)}
                                    className="btn-primary"
                                    style={{ width: '100%', padding: '0.75rem' }}
                                >
                                    Continue (Alt+S for Next Scan)
                                </button>
                            </div>
                        </div>
                    </div>
                )}

            </div>
        </Layout>
    );
}
