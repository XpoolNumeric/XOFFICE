import { useState, useEffect, useRef, useMemo } from 'react';
import Layout from '../components/Layout';
import { useAuth } from '../context/AuthContext';
import { supabase } from '../lib/supabase';
import { 
    BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, AreaChart, Area
} from 'recharts';
import { 
    Scan, Camera, Search, Clock, Calendar, Users, 
    CheckCircle2, AlertTriangle, XCircle, Volume2, VolumeX, 
    Download, RefreshCw, AlertCircle, FileText, 
    Printer, Maximize2, Minimize2, Check, UserCheck, ShieldAlert, Award, Star, SearchCode,
    FlipHorizontal
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import './AdminAttendanceScanner.css';

// Timezone-safe local date string helper (YYYY-MM-DD)
const getLocalDateString = (date = new Date()) => {
    const offset = date.getTimezoneOffset();
    const localDate = new Date(date.getTime() - (offset * 60 * 1000));
    return localDate.toISOString().split('T')[0];
};

export default function AdminAttendanceScanner() {
    const { user } = useAuth();
    const navigate = useNavigate();
    
    // Auth Guard
    useEffect(() => {
        if (user && user.role !== 'admin') {
            alert('Access Denied: Only administrators can access this page.');
            navigate('/');
        }
    }, [user, navigate]);

    // Live Clock State
    const [currentTime, setCurrentTime] = useState(new Date());
    useEffect(() => {
        const timer = setInterval(() => setCurrentTime(new Date()), 1000);
        return () => clearInterval(timer);
    }, []);

    // Core States
    const [scannedId, setScannedId] = useState('');
    const [activeScan, setActiveScan] = useState(null); // { type: 'success-in' | 'success-out' | 'warning' | 'error', message: string, employee: object, record: object }
    const [recentScans, setRecentScans] = useState([]);
    const [employeesList, setEmployeesList] = useState([]);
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

    const [simulationEnabled, setSimulationEnabled] = useState(false);
    const simulationEnabledRef = useRef(false);

    useEffect(() => {
        localStorage.setItem('scanner_camera_mirrored', JSON.stringify(isMirrored));
    }, [isMirrored]);

    useEffect(() => {
        simulationEnabledRef.current = simulationEnabled;
    }, [simulationEnabled]);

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
        container.style.height = '100vh';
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
        
        // Auto-refresh summary data every 60s
        const refreshTimer = setInterval(() => {
            fetchDashboardData(false);
        }, 60000);

        return () => clearInterval(refreshTimer);
    }, [periodFilter]);

    // Standby camera auto-activation
    useEffect(() => {
        if (employeesList.length > 0) {
            startCameraStandby();
        }
        return () => stopCamera();
    }, [employeesList]);

    const fetchDashboardData = async (showLoading = true) => {
        if (showLoading) setLoading(true);
        try {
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
            setRecentScans(scans || []);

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
            
            // Clear any existing simulation interval
            if (cameraIntervalRef.current) {
                clearInterval(cameraIntervalRef.current);
            }
            
            // Simulation check: every 12 seconds, simulate scanning a random employee if active, enabled, and idle
            cameraIntervalRef.current = setInterval(() => {
                if (simulationEnabledRef.current && employeesList.length > 0 && !showSearchModal && !historyPopupEmployee) {
                    const randEmp = employeesList[Math.floor(Math.random() * employeesList.length)];
                    handleProcessScan(randEmp.employee_id);
                }
            }, 12000);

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
                setActionLoading(false);
                return;
            }

            // 2. Fetch today's record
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
                const { data: updatedRecord, error: updateErr } = await supabase
                    .from('attendance')
                    .update({
                        check_out_time: timeNow.toISOString(),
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

                // Audit log scan activity
                await logScanActivity(employee, 'Check-Out', updatedRecord.id);

            }
            // FIRST SCAN: Register Check-In
            else {
                // Grace check-in calculation: 09:00 AM standard start, 10 min grace -> 09:10 AM
                const startLimit = new Date(timeNow);
                startLimit.setHours(9, 0, 0, 0);
                
                let lateMinutes = 0;
                let status = 'working';
                
                if (timeNow > startLimit) {
                    lateMinutes = Math.floor((timeNow - startLimit) / 1000 / 60);
                    if (lateMinutes > 10) {
                        status = 'late';
                    }
                }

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
        
        const lateCount = presentToday.filter(r => r.late_minutes > 10 || r.status === 'late').length;
        const absentCount = Math.max(0, totalEmps - presentCount - leavesCount);

        const completedScans = recentScans.filter(r => r.check_out_time);
        const avgHours = completedScans.length > 0 
            ? (completedScans.reduce((sum, r) => sum + parseFloat(r.total_hours || 0), 0) / completedScans.length).toFixed(1)
            : '0.0';

        return {
            presentCount,
            checkedInCount,
            checkedOutCount,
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
                if (scan.status === 'late' || scan.late_minutes > 10) {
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
            `"${r.employees?.employee_id || ''}","${r.employees?.name || ''}","${r.employees?.job_role || ''}","${r.date || ''}","${r.day || ''}","${r.check_in_time ? new Date(r.check_in_time).toLocaleTimeString() : ''}","${r.check_out_time ? new Date(r.check_out_time).toLocaleTimeString() : ''}","${r.total_hours || '0.00'}","${r.status || ''}","${r.scan_method || ''}","${r.admin_name || ''}"`
        );
        const csvContent = "data:text/csv;charset=utf-8," + [headers, ...rows].join("\n");
        const encodedUri = encodeURI(csvContent);
        const link = document.createElement("a");
        link.setAttribute("href", encodedUri);
        link.setAttribute("download", `Xpool_Attendance_${periodFilter}_export.csv`);
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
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
        
        if (record.late_minutes > 10 || record.status === 'late') {
            desc = `${record.late_minutes} Mins Late`;
            isLateVal = true;
        }
        
        return {
            time: checkin.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
            desc,
            isLate: isLateVal
        };
    };

    return (
        <Layout>
            <div className={`attendance-scanner-container ${isFullscreen ? 'fullscreen-mode' : ''}`}>
                
                {/* Header Section */}
                <div className="scanner-header glass-card">
                    <div className="header-left">
                        <h1 className="page-title flex items-center gap-2">
                            <span className="pulsing-radar-icon">
                                <Scan className="h-6 w-6 text-yellow-500 animate-pulse" />
                            </span>
                            Attendance Scanner Hub
                        </h1>
                        <p className="subtitle">Real-time QR, Barcode & manual credential authentication console.</p>
                    </div>

                    {/* Clock Widget */}
                    <div className="digital-clock-panel">
                        <div className="clock-icon-shell">
                            <Clock className="h-5 w-5 text-yellow-500" />
                        </div>
                        <div className="clock-digits-shell">
                            <span className="live-clock">
                                {currentTime.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true })}
                            </span>
                            <span className="live-date">
                                {currentTime.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })}
                            </span>
                        </div>
                    </div>
                </div>

                {/* Main Content Grid */}
                <div className="scanner-grid">
                    
                    {/* LEFT COLUMN: Active Scan HUD & Input Console */}
                    <div className="scanner-control-col">
                        
                        {/* INPUT CONSOLE */}
                        <div className="hud-panel glass-card">
                            <div className="hud-glow-line"></div>
                            <h2 className="hud-panel-title">Scanner Control Desk</h2>
                            
                            {/* Standby Camera Viewport (Unified) */}
                            <div className="scanner-camera-viewport">
                                <div 
                                    className="live-camera-feed-card animate-scale-in" 
                                    style={{ display: cameraActive ? 'block' : 'none' }}
                                >
                                    <div className="camera-scan-laser"></div>
                                    <div className="camera-scan-target"></div>
                                    <video ref={videoRef} className={`camera-video-screen ${isMirrored ? 'mirrored' : ''}`} autoPlay muted playsInline></video>
                                    <div className="camera-scanning-indicator">
                                        <RefreshCw className="h-3 w-3 animate-spin text-yellow-500" />
                                        <span>Standby Scanner Active</span>
                                    </div>
                                </div>

                                {!cameraActive && (
                                    <div className="camera-fallback-screen">
                                        {cameraError ? (
                                            <>
                                                <AlertCircle className="h-8 w-8 text-red-400 mb-2" />
                                                <span className="fallback-text" style={{ color: '#f87171' }}>Camera Error</span>
                                                <span className="fallback-subtext">{cameraError}</span>
                                            </>
                                        ) : (
                                            <>
                                                <div className="radar-ripple-effect">
                                                    <Scan className="h-8 w-8 text-yellow-500 opacity-40 animate-pulse" />
                                                </div>
                                                <span className="fallback-text">Camera Standby Offline</span>
                                                <span className="fallback-subtext">USB Scanner & Manual Entry Enabled</span>
                                            </>
                                        )}
                                        <button 
                                            type="button" 
                                            onClick={startCameraStandby} 
                                            disabled={cameraLoading}
                                            className="btn-activate-camera"
                                        >
                                            {cameraLoading ? 'Connecting...' : cameraError ? 'Retry Camera' : 'Activate Camera'}
                                        </button>
                                    </div>
                                )}
                            </div>

                            <form onSubmit={(e) => { e.preventDefault(); handleProcessScan(); }} className="scan-form">
                                <div className={`scanner-input-wrapper ${scannerStatus === 'offline' ? 'offline' : ''}`}>
                                    <Scan className={`scanner-hud-icon ${actionLoading ? 'anim-scan-glow' : ''}`} />
                                    <input
                                        ref={scannerInputRef}
                                        type="text"
                                        value={scannedId}
                                        onChange={(e) => setScannedId(e.target.value)}
                                        placeholder="Ready... Scan Barcode/QR or Enter ID"
                                        disabled={actionLoading || scannerStatus === 'offline'}
                                        className="scanner-hud-input"
                                        autoComplete="off"
                                    />
                                    {scannedId && (
                                        <button 
                                            type="button" 
                                            onClick={() => setScannedId('')} 
                                            className="clear-scan-btn"
                                        >
                                            <XCircle className="h-4 w-4" />
                                        </button>
                                    )}
                                </div>
                            </form>

                            {/* Action Buttons */}
                            <div className="console-actions-row">
                                <button
                                    onClick={() => setShowSearchModal(true)}
                                    className="console-btn search"
                                >
                                    <Search className="h-4 w-4" />
                                    Manual Lookup
                                </button>
                                
                                <button 
                                    onClick={() => setScannerStatus(scannerStatus === 'online' ? 'offline' : 'online')}
                                    className={`console-btn ${scannerStatus === 'online' ? 'btn-red' : 'btn-green'}`}
                                >
                                    {scannerStatus === 'online' ? 'Disable Scanner' : 'Activate Scanner'}
                                </button>
                            </div>

                            {/* Toggle Audio & Status */}
                            <div className="system-toggles">
                                <div className="system-indicator">
                                    <span className={`status-dot-active ${scannerStatus}`}></span>
                                    <span>Console Status: <strong>{scannerStatus.toUpperCase()}</strong></span>
                                </div>
                                <div className="button-group-toggles">
                                    <button 
                                        onClick={toggleCameraScanner} 
                                        className={`toggle-icon-btn ${cameraActive ? 'active' : ''}`}
                                        title={cameraActive ? 'Deactivate Camera' : 'Activate Camera'}
                                    >
                                        <Camera size={16} />
                                    </button>
                                    <button 
                                        onClick={() => setIsMirrored(!isMirrored)} 
                                        className={`toggle-icon-btn ${isMirrored ? 'active' : ''}`}
                                        title={isMirrored ? 'Disable Mirror View' : 'Enable Mirror View'}
                                        disabled={!cameraActive}
                                        style={{ opacity: cameraActive ? 1 : 0.5 }}
                                    >
                                        <FlipHorizontal size={16} />
                                    </button>
                                    <button 
                                        onClick={() => setSimulationEnabled(!simulationEnabled)} 
                                        className={`toggle-icon-btn ${simulationEnabled ? 'active' : ''}`}
                                        title={simulationEnabled ? 'Disable Demo Auto-Scan' : 'Enable Demo Auto-Scan'}
                                    >
                                        <RefreshCw size={16} className={simulationEnabled ? 'animate-spin' : ''} />
                                    </button>
                                    <button 
                                        onClick={() => setSoundEnabled(!soundEnabled)} 
                                        className={`toggle-icon-btn ${soundEnabled ? 'active' : ''}`}
                                        title={soundEnabled ? 'Mute Chime' : 'Unmute Chime'}
                                    >
                                        {soundEnabled ? <Volume2 size={16} /> : <VolumeX size={16} />}
                                    </button>
                                    <button 
                                        onClick={toggleFullscreen} 
                                        className={`toggle-icon-btn ${isFullscreen ? 'active' : ''}`}
                                        title={isFullscreen ? 'Exit Fullscreen' : 'Enter Fullscreen'}
                                    >
                                        {isFullscreen ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
                                    </button>
                                </div>
                            </div>
                        </div>

                        {/* LIVE EMPLOYEE DETAILS CARD */}
                        <div className="hud-panel glass-card">
                            <h2 className="hud-panel-title">Scanner HUD Result</h2>
                            
                            {!activeScan ? (
                                <div className="scan-placeholder-state">
                                    <div className="radar-circle animate-ping"></div>
                                    <Scan className="h-10 w-10 text-yellow-500 opacity-20" />
                                    <p>Awaiting credential scans...</p>
                                    <span className="shortcut-tip">Shortcut: Alt+S to force focus input</span>
                                </div>
                            ) : activeScan.type === 'error' ? (
                                <div className="hud-result-box error animate-scale-in">
                                    <div className="card-top-alert red">
                                        <ShieldAlert className="h-5 w-5" />
                                        <span>Invalid Scan Request</span>
                                    </div>
                                    <div className="error-alert-shell">
                                        <XCircle className="h-12 w-12 text-red-500 animate-bounce" />
                                        <h3>Authentication Failed</h3>
                                        <p>{activeScan.message}</p>
                                    </div>
                                </div>
                            ) : (
                                <div className={`hud-result-box ${activeScan.type} animate-scale-in`}>
                                    
                                    {/* Success banner */}
                                    <div className={`card-top-alert ${activeScan.type === 'success-in' ? 'green' : activeScan.type === 'success-out' ? 'blue' : 'orange'}`}>
                                        <CheckCircle2 className="h-5 w-5" />
                                        <span>{activeScan.message}</span>
                                    </div>

                                    {/* Employee Profile Details */}
                                    <div className="scan-user-card-layout">
                                        <div className="avatar-shield">
                                            {activeScan.employee.avatar_url ? (
                                                <img src={activeScan.employee.avatar_url} alt="Profile" className="user-scan-avatar" />
                                            ) : (
                                                <div className="initial-scan-placeholder">
                                                    {activeScan.employee.name?.charAt(0)}
                                                </div>
                                            )}
                                            {activeScan.type === 'success-in' && <div className="badge-corner checkin"><Check size={12} /></div>}
                                        </div>
                                        
                                        <div className="scanned-info">
                                            <h3 className="scanned-name">{activeScan.employee.name}</h3>
                                            <span className="scanned-id-badge">{activeScan.employee.employee_id}</span>
                                            
                                            <div className="scanned-role-row">
                                                <span className="tag job">{activeScan.employee.job_role || 'Staff'}</span>
                                                <span className="tag date">{activeScan.record?.date}</span>
                                            </div>
                                        </div>
                                    </div>

                                    {/* Scan Details Audit Card */}
                                    <div className="audit-scanned-card">
                                        <div className="audit-metric-row">
                                            <span className="audit-label">Scan Mode:</span>
                                            <span className="audit-value uppercase">{activeScan.record?.scan_method || 'BARCODE'}</span>
                                        </div>
                                        
                                        <div className="audit-metric-row">
                                            <span className="audit-label">Check-In:</span>
                                            <span className="audit-value font-mono">
                                                {calculateCheckinDetails(activeScan.record)?.time || '--:--'}
                                                {calculateCheckinDetails(activeScan.record)?.isLate && (
                                                    <span className="late-badge ml-1 text-red-500 text-xs font-bold">LATE</span>
                                                )}
                                            </span>
                                        </div>

                                        {activeScan.record?.check_out_time && (
                                            <>
                                                <div className="audit-metric-row">
                                                    <span className="audit-label">Check-Out:</span>
                                                    <span className="audit-value font-mono">
                                                        {new Date(activeScan.record.check_out_time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                                                    </span>
                                                </div>
                                                <div className="audit-metric-row border-t mt-2 pt-2">
                                                    <span className="audit-label font-bold text-yellow-600">Hours Logged:</span>
                                                    <span className="audit-value font-bold text-yellow-600 font-mono">
                                                        {activeScan.record.total_hours} hrs
                                                    </span>
                                                </div>
                                            </>
                                        )}
                                        
                                        <div className="audit-metric-row">
                                            <span className="audit-label">Verifier Admin:</span>
                                            <span className="audit-value text-gray-500">{activeScan.record?.admin_name || 'System'}</span>
                                        </div>
                                    </div>
                                    
                                    {/* Action button to load History */}
                                    <button 
                                        onClick={() => handleViewHistory(activeScan.employee)}
                                        className="btn-history-trigger"
                                    >
                                        View Employee Streak & Strengths
                                    </button>
                                </div>
                            )}
                        </div>
                    </div>

                    {/* RIGHT COLUMN: Dashboard Statistics & Timeline */}
                    <div className="scanner-analytics-col">
                        
                        {/* SUMMARY CARDS GRID */}
                        <div className="stats-dashboard-grid">
                            <div className="mini-stat-card glass-card green-glow">
                                <div className="icon-wrapper green">
                                    <UserCheck className="h-5 w-5" />
                                </div>
                                <div className="stat-digits">
                                    <h3>{calculatedMetrics.presentCount}</h3>
                                    <p>Present Today</p>
                                </div>
                            </div>

                            <div className="mini-stat-card glass-card yellow-glow">
                                <div className="icon-wrapper yellow">
                                    <Clock className="h-5 w-5" />
                                </div>
                                <div className="stat-digits">
                                    <h3>{calculatedMetrics.checkedInCount}</h3>
                                    <p>Checked In</p>
                                </div>
                            </div>

                            <div className="mini-stat-card glass-card blue-glow">
                                <div className="icon-wrapper blue">
                                    <CheckCircle2 className="h-5 w-5" />
                                </div>
                                <div className="stat-digits">
                                    <h3>{calculatedMetrics.checkedOutCount}</h3>
                                    <p>Checked Out</p>
                                </div>
                            </div>

                            <div className="mini-stat-card glass-card red-glow">
                                <div className="icon-wrapper red">
                                    <AlertTriangle className="h-5 w-5" />
                                </div>
                                <div className="stat-digits">
                                    <h3>{calculatedMetrics.lateCount}</h3>
                                    <p>Late Enrolled</p>
                                </div>
                            </div>

                            <div className="mini-stat-card glass-card gray-glow">
                                <div className="icon-wrapper gray">
                                    <Users className="h-5 w-5" />
                                </div>
                                <div className="stat-digits">
                                    <h3>{calculatedMetrics.absentCount}</h3>
                                    <p>Absent Employees</p>
                                </div>
                            </div>

                            <div className="mini-stat-card glass-card gold-glow">
                                <div className="icon-wrapper gold">
                                    <Award className="h-5 w-5" />
                                </div>
                                <div className="stat-digits">
                                    <h3>{calculatedMetrics.avgHours}h</h3>
                                    <p>Avg Hours Today</p>
                                </div>
                            </div>
                        </div>

                        {/* GRAPH AREA */}
                        <div className="hud-panel glass-card">
                            <h2 className="hud-panel-title">Weekly Scanning Patterns</h2>
                            <div className="chart-wrapper">
                                <ResponsiveContainer width="100%" height={200}>
                                    <AreaChart data={weeklyChartData}>
                                        <defs>
                                            <linearGradient id="colorPresent" x1="0" y1="0" x2="0" y2="1">
                                                <stop offset="5%" stopColor="#4CAF50" stopOpacity={0.4}/>
                                                <stop offset="95%" stopColor="#4CAF50" stopOpacity={0}/>
                                            </linearGradient>
                                            <linearGradient id="colorLate" x1="0" y1="0" x2="0" y2="1">
                                                <stop offset="5%" stopColor="#F44336" stopOpacity={0.4}/>
                                                <stop offset="95%" stopColor="#F44336" stopOpacity={0}/>
                                            </linearGradient>
                                        </defs>
                                        <XAxis dataKey="name" stroke="#9CA3AF" fontSize={11} tickLine={false} />
                                        <YAxis stroke="#9CA3AF" fontSize={11} width={30} tickLine={false} />
                                        <Tooltip contentStyle={{ background: '#111827', color: '#fff', borderRadius: '8px', border: 'none' }} />
                                        <Area type="monotone" dataKey="Present" stroke="#4CAF50" fillOpacity={1} fill="url(#colorPresent)" strokeWidth={2} />
                                        <Area type="monotone" dataKey="Late" stroke="#F44336" fillOpacity={1} fill="url(#colorLate)" strokeWidth={2} />
                                    </AreaChart>
                                </ResponsiveContainer>
                            </div>
                        </div>

                        {/* RECENT SCANS TABLE */}
                        <div className="hud-panel glass-card">
                            <div className="panel-header-actions">
                                <h2 className="hud-panel-title">Recent Scans ({filteredScansList.length})</h2>
                                <div className="filter-group">
                                    
                                    {/* Period Filter */}
                                    <select 
                                        value={periodFilter} 
                                        onChange={(e) => setPeriodFilter(e.target.value)}
                                        className="filter-dropdown period"
                                    >
                                        <option value="today">Today</option>
                                        <option value="yesterday">Yesterday</option>
                                        <option value="week">This Week</option>
                                        <option value="month">This Month</option>
                                    </select>
                                    
                                    {/* Department Filter */}
                                    <select 
                                        value={deptFilter} 
                                        onChange={(e) => setDeptFilter(e.target.value)}
                                        className="filter-dropdown dept"
                                    >
                                        <option value="all">All Departments</option>
                                        {departments.map(dept => (
                                            <option key={dept} value={dept}>{dept}</option>
                                        ))}
                                    </select>

                                    {/* Status Filter */}
                                    <select 
                                        value={statusFilter} 
                                        onChange={(e) => setStatusFilter(e.target.value)}
                                        className="filter-dropdown status"
                                    >
                                        <option value="all">All Statuses</option>
                                        <option value="working">Checked In</option>
                                        <option value="completed">Checked Out</option>
                                        <option value="late">Late Arrival</option>
                                    </select>
                                    
                                    {/* Action Exports */}
                                    <button onClick={handleExportCSV} className="export-action-icon" title="Export CSV">
                                        <Download size={15} />
                                    </button>
                                    
                                    <button onClick={handlePrint} className="export-action-icon" title="Print List">
                                        <Printer size={15} />
                                    </button>
                                </div>
                            </div>

                            {/* Table scroll box */}
                            <div className="scans-timeline-scroll">
                                {loading ? (
                                    <div className="timeline-loading-shell">
                                        <div className="spinner"></div>
                                        <span>Querying Database Logs...</span>
                                    </div>
                                ) : filteredScansList.length === 0 ? (
                                    <div className="timeline-empty-shell">
                                        <AlertCircle className="h-8 w-8 text-yellow-500 opacity-30" />
                                        <p>No scanning entries match active filters.</p>
                                    </div>
                                ) : (
                                    <table className="scans-timeline-table">
                                        <thead>
                                            <tr>
                                                <th>Employee</th>
                                                <th>Date/Day</th>
                                                <th>Check-In</th>
                                                <th>Check-Out</th>
                                                <th>Hours</th>
                                                <th>Status</th>
                                                <th>Admin</th>
                                            </tr>
                                        </thead>
                                        <tbody>
                                            {filteredScansList.map((scan) => (
                                                <tr key={scan.id} className="timeline-row">
                                                    <td>
                                                        <div className="emp-log-badge">
                                                            <div className="mini-avatar">
                                                                {scan.employees?.avatar_url ? (
                                                                    <img src={scan.employees.avatar_url} alt="Profile" />
                                                                ) : (
                                                                    scan.employees?.name?.charAt(0)
                                                                )}
                                                            </div>
                                                            <div>
                                                                <span className="emp-log-name font-bold block">{scan.employees?.name}</span>
                                                                <span className="emp-log-id text-xs text-muted-foreground">{scan.employees?.employee_id}</span>
                                                            </div>
                                                        </div>
                                                    </td>
                                                    <td>
                                                        <span className="log-date block">{scan.date}</span>
                                                        <span className="log-day text-xs text-muted-foreground">{scan.day}</span>
                                                    </td>
                                                    <td>
                                                        <span className="log-time font-mono">
                                                            {new Date(scan.check_in_time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                                                        </span>
                                                    </td>
                                                    <td>
                                                        <span className="log-time font-mono">
                                                            {scan.check_out_time 
                                                                ? new Date(scan.check_out_time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
                                                                : '--:--'}
                                                        </span>
                                                    </td>
                                                    <td>
                                                        <span className="log-hours font-mono font-bold">
                                                            {scan.total_hours || '0.00'}
                                                        </span>
                                                    </td>
                                                    <td>
                                                        <span className={`status-badge ${scan.status}`}>
                                                            {scan.status}
                                                        </span>
                                                    </td>
                                                    <td>
                                                        <span className="log-admin text-xs">{scan.admin_name || 'System'}</span>
                                                    </td>
                                                </tr>
                                            ))}
                                        </tbody>
                                    </table>
                                )}
                            </div>
                        </div>

                    </div>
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
                                        <h4>Attendance Champion</h4>
                                        <p className="text-xs text-yellow-600 font-bold">100% Reliability Status</p>
                                    </div>
                                </div>
                                <div className="streak-count-pill">
                                    <span>🔥 12 Days Streak</span>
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

            </div>
        </Layout>
    );
}
