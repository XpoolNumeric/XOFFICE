import { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import Layout from '../components/Layout';
import { useAuth } from '../context/AuthContext';
import { extractCleanPhone } from '../services/permissionService';
import { useAttendance } from '../context/AttendanceContext';
import { useToast } from '../context/ToastContext';
import { supabase } from '../lib/supabase';
import {
    fetchEmployeePublicProfile,
    invalidateEmployeesDirectory,
} from '../services/employeeDirectoryService';
import {
    PROOF_CATEGORIES,
    listEmployeeProofs,
    uploadEmployeeProof,
    deleteEmployeeProof,
    downloadProofDocument,
} from '../services/proofService';
import { 
    Briefcase, Hash, Shield, Award, Loader2, Edit3, 
    X, Calendar, User, Clock, Check, TrendingUp,
    FileCheck, FileText, UploadCloud, Download, ExternalLink, 
    Trash2, Plus, FolderLock, ArrowLeft, Mail, Phone,
    Code, CheckCircle2, ChevronRight, Sparkles, Camera
} from 'lucide-react';
import ImageCropModal from '../components/ImageCropModal';
import MemberPointsSection from '../components/MemberPointsSection';
import { ThemeModeSegmented } from '../components/ThemeSwitcher';
import { formatDecimalHours } from '../utils/formatTime';
import { aggregateAttendanceByDate } from '../utils/attendance';
import {
    fetchRemoteSkillsForEmployee,
    loadSkillsForEmployee,
    syncLocalSkillsIfNeeded,
} from '../utils/skillsStorage';
import { isNetworkPaused, logUnexpectedError } from '../utils/networkGuard';
import './Profile.css';

// Safe date difference calculation immune to UTC / DST timezone shifts (matches EmployeeLeaves & AdminLeaves)
const calculateDays = (startDate, endDate) => {
    if (!startDate || !endDate) return 0;
    const [sy, sm, sd] = startDate.split('-').map(Number);
    const [ey, em, ed] = endDate.split('-').map(Number);
    const s = new Date(sy, sm - 1, sd);
    const e = new Date(ey, em - 1, ed);
    if (e < s) return 0;
    return Math.round((e - s) / (1000 * 60 * 60 * 24)) + 1;
};

export default function Profile() {
    const navigate = useNavigate();
    const { employeeId: routeEmployeeId } = useParams();
    const { user, updateUser } = useAuth();
    const { isWorking } = useAttendance();
    const { success, error: toastError } = useToast();

    const isAdmin = (user?.role || '').toLowerCase() === 'admin';
    const targetEmployeeId = isAdmin && routeEmployeeId ? routeEmployeeId : null;
    const isAdminProofMode = Boolean(targetEmployeeId);
    const isInspectingOther = Boolean(targetEmployeeId && targetEmployeeId !== user?.id);

    const [inspectedEmployee, setInspectedEmployee] = useState(null);
    const [loadingProfile, setLoadingProfile] = useState(false);
    const [profileError, setProfileError] = useState(null);

    const profileUser = isInspectingOther ? inspectedEmployee : user;

    // View mode: 'view' (profile screen) | 'edit' (dedicated full-page edit) | 'upload' (dedicated full-page proof upload)
    const [viewMode, setViewMode] = useState('view');
    const [previewDoc, setPreviewDoc] = useState(null);

    // Helper to get initial phone safely without mock fallback - Empty by default
    const getInitialPhone = useCallback((u, allowCurrentUserStorage = true) => {
        let target = u;
        if (!target?.id && allowCurrentUserStorage) {
            try {
                const stored = localStorage.getItem('employee_user');
                if (stored) {
                    target = JSON.parse(stored);
                }
            } catch (storageErr) {
                console.warn('Unable to read stored user profile:', storageErr);
            }
        }
        if (!target?.id) return '';

        const raw = target.phone || target.phone_number || localStorage.getItem(`user_profile_phone_${target.id}`) || '';
        return extractCleanPhone(raw);
    }, []);

    // Edit form states - Phone starts strictly empty unless explicitly configured by user
    const [editName, setEditName] = useState('');
    const [editRole, setEditRole] = useState('');
    const [editEmail, setEditEmail] = useState('');
    const [editPhone, setEditPhone] = useState('');
    const [editAddress, setEditAddress] = useState('');
    const [savingProfile, setSavingProfile] = useState(false);

    // Active displayed phone - strictly empty by default if mock or unspecified
    const [phone, setPhone] = useState('');

    // Fetch inspected employee when an Admin opens /admin/employee-proofs/:employeeId
    useEffect(() => {
        setViewMode('view');
        setPreviewDoc(null);
        setSelectedDocFile(null);

        if (!isInspectingOther || !targetEmployeeId) {
            setInspectedEmployee(null);
            setProfileError(null);
            setLoadingProfile(false);
            return;
        }

        let cancelled = false;
        const loadInspectedEmployee = async () => {
            setLoadingProfile(true);
            setProfileError(null);
            try {
                const data = await fetchEmployeePublicProfile(targetEmployeeId, { forceRefresh: true });
                if (!data) {
                    if (!cancelled) {
                        setInspectedEmployee(null);
                        setProfileError('Employee profile not found.');
                    }
                    return;
                }

                const cleanPhone = extractCleanPhone(data.phone || data.phone_number)
                    || extractCleanPhone(localStorage.getItem(`user_profile_phone_${data.id}`) || '');

                if (!cancelled) {
                    setInspectedEmployee({
                        ...data,
                        raw_phone: data.phone || data.phone_number || '',
                        phone: cleanPhone,
                        phone_number: cleanPhone,
                    });
                }
            } catch (err) {
                logUnexpectedError('Error fetching employee profile:', err);
                if (!cancelled) {
                    setProfileError(err.message || 'Unable to load employee profile.');
                }
            } finally {
                if (!cancelled) setLoadingProfile(false);
            }
        };

        loadInspectedEmployee();
        return () => {
            cancelled = true;
        };
    }, [targetEmployeeId, isInspectingOther]);

    // Keep profile form states in sync whenever the active profileUser loads or switches
    useEffect(() => {
        if (profileUser) {
            const validPhone = getInitialPhone(profileUser, !isInspectingOther);
            setPhone(validPhone);
            setEditPhone(validPhone);
            setEditName(profileUser.name || '');
            setEditRole(profileUser.job_role || '');
            setEditEmail(profileUser.email || '');
            setEditAddress(profileUser.address || profileUser.office_location || '');
        }
    }, [profileUser, getInitialPhone, isInspectingOther]);

    // Reset scroll position to top whenever viewMode changes (view, upload, view_doc, edit)
    useEffect(() => {
        const mainEl = document.querySelector('main');
        if (mainEl) {
            mainEl.scrollTop = 0;
        }
        window.scrollTo({ top: 0, behavior: 'instant' });
    }, [viewMode]);

    // Avatar upload state
    const [uploading, setUploading] = useState(false);
    const [cropImageSrc, setCropImageSrc] = useState(null);
    const avatarInputRef = useRef(null);

    // Total Hours display mode: 'today' (matches today's All Report shift) or 'all' (All Reports total)
    const [hoursMode, setHoursMode] = useState('today');

    // Real dynamic attendance statistics strictly computed from Supabase attendance records
    const [attendanceStats, setAttendanceStats] = useState({
        totalHoursStr: '0h 00m',
        todayHoursStr: '0h 00m',
        allReportsHoursStr: '0h 00m',
        hasTodayShift: false,
        daysPresent: 0,
        reliabilityStr: '100% Reliability',
        hasOpenSession: false
    });

    // Real task execution metrics computed strictly from daily_tasks for this employee (zero if none)
    const [taskStats, setTaskStats] = useState({
        completed: 0,
        pending: 0,
        rate: 0,
        goalsMet: '0/0',
        total: 0
    });

    // Real leave balance computed strictly from leaves table (matching EmployeeLeaves & AdminLeaves)
    const [leaveStats, setLeaveStats] = useState({
        available: 18,
        approved: 0,
        pending: 0,
        casual: 12,
        sick: 6,
        total: 18
    });

    // ==========================================
    // PROFESSIONAL SKILLS DISPLAY (Manage via dedicated /profile/skills page)
    // ==========================================
    const [skills, setSkills] = useState([]);

    useEffect(() => {
        if (!profileUser?.id) {
            setSkills([]);
            return;
        }

        let cancelled = false;
        setSkills(loadSkillsForEmployee(profileUser));

        const hydrateRemoteSkills = async () => {
            try {
                if (!isInspectingOther) {
                    const synced = await syncLocalSkillsIfNeeded(profileUser, user?.id);
                    if (synced && synced.length > 0 && !cancelled) {
                        setSkills(synced);
                        return;
                    }
                }
                const remoteSkills = await fetchRemoteSkillsForEmployee(profileUser.id, {
                    emp: profileUser,
                    forceRefresh: true,
                });
                if (!cancelled && Array.isArray(remoteSkills)) {
                    setSkills(remoteSkills);
                }
            } catch (err) {
                console.warn('Profile skills sync warning:', err?.message || err);
            }
        };

        hydrateRemoteSkills();
        return () => {
            cancelled = true;
        };
    }, [profileUser, isInspectingOther, user?.id]);

    const openManageSkillsPage = () => {
        const targetId = isInspectingOther ? profileUser?.id : null;
        navigate(targetId ? `/profile/skills?employeeId=${targetId}` : '/profile/skills');
    };

    // ==========================================
    // EMPLOYEE PROOF — DOCUMENT MANAGEMENT STATES
    // ==========================================
    const [proofDocs, setProofDocs] = useState([]);
    const [loadingDocs, setLoadingDocs] = useState(false);
    const [uploadingDoc, setUploadingDoc] = useState(false);
    const [newDocCategory, setNewDocCategory] = useState('Aadhaar / ID Proof');
    const [customDocTitle, setCustomDocTitle] = useState('');
    const [selectedDocFile, setSelectedDocFile] = useState(null);
    const [selectedDocPreviewUrl, setSelectedDocPreviewUrl] = useState(null);
    const proofFileInputRef = useRef(null);

    useEffect(() => {
        if (!selectedDocFile || !selectedDocFile.type?.startsWith('image/')) {
            setSelectedDocPreviewUrl(null);
            return;
        }
        const objectUrl = URL.createObjectURL(selectedDocFile);
        setSelectedDocPreviewUrl(objectUrl);
        return () => URL.revokeObjectURL(objectUrl);
    }, [selectedDocFile]);

    // Fetch uploaded proof documents scoped strictly to the viewed profileUser.id
    const fetchProofDocuments = useCallback(async (employeeId = profileUser?.id) => {
        if (!employeeId || isNetworkPaused()) {
            if (!employeeId) setProofDocs([]);
            return;
        }
        setLoadingDocs(true);
        try {
            const parsedDocs = await listEmployeeProofs(employeeId);
            setProofDocs(parsedDocs);
        } catch (err) {
            logUnexpectedError('Error fetching proof documents:', err);
        } finally {
            setLoadingDocs(false);
        }
    }, [profileUser?.id]);

    useEffect(() => {
        if (profileUser?.id) {
            fetchProofDocuments(profileUser.id);
        } else {
            setProofDocs([]);
        }
    }, [profileUser?.id, fetchProofDocuments]);

    // Handle Upload Document to Supabase Storage (allowed for owning employee & admins)
    const handleUploadProofDocument = async (e) => {
        e.preventDefault();
        if (!selectedDocFile) {
            toastError('Please choose a file to upload.', 'No File Selected');
            return;
        }
        if (!profileUser?.id) return;

        try {
            setUploadingDoc(true);
            await uploadEmployeeProof({
                employeeId: profileUser.id,
                file: selectedDocFile,
                category: newDocCategory,
                customTitle: customDocTitle,
            });

            success(
                isInspectingOther
                    ? `Document uploaded and saved to ${profileUser.name || 'employee'}'s profile!`
                    : 'Document uploaded and saved to your account!',
                isInspectingOther ? 'Employee Proof' : 'My Proof'
            );
            setViewMode('view');
            setSelectedDocFile(null);
            setCustomDocTitle('');
            setNewDocCategory('Aadhaar / ID Proof');
            await fetchProofDocuments(profileUser.id);
        } catch (err) {
            console.error('Document upload error:', err);
            toastError(err.message || 'Failed to upload document', 'Upload Error');
        } finally {
            setUploadingDoc(false);
        }
    };

    const handleViewDocument = (doc) => {
        if (!doc?.url) return;
        setPreviewDoc(doc);
        setViewMode('view_doc');
    };

    const handleDownloadDocument = async (doc) => {
        await downloadProofDocument(doc);
    };

    const handleDeleteDocument = async (doc) => {
        if (!isAdmin) {
            toastError('Only administrators can delete proof documents.', 'Permission Denied');
            return;
        }
        if (!window.confirm(`Are you sure you want to delete "${doc.docType}"?`)) return;
        try {
            await deleteEmployeeProof({
                employeeId: profileUser?.id,
                fileName: doc.fileName,
                callerRole: user?.role,
            });

            setProofDocs(prev => prev.filter(d => d.fileName !== doc.fileName));
            success('Document removed successfully', 'Deleted');
        } catch (err) {
            console.error('Delete document error:', err);
            toastError(err.message || 'Failed to delete document', 'Delete Error');
        }
    };

    // ==========================================
    // FETCH REAL ATTENDANCE DATA
    // ==========================================
    useEffect(() => {
        if (!profileUser?.id) return;

        const fetchUserAttendanceStats = async () => {
            if (isNetworkPaused()) return;
            try {
                const { data, error } = await supabase
                    .from('attendance')
                    .select('*')
                    .eq('employee_id', profileUser.id)
                    .order('date', { ascending: false });

                if (error) throw error;
                const records = data || [];

                const aggregatedByDate = aggregateAttendanceByDate(records);

                const uniqueDates = [...new Set(
                    records
                        .filter(r => r.status !== 'absent' && (r.check_in_time || r.date))
                        .map(r => r.date)
                )];
                const daysPresent = uniqueDates.length;

                const now = new Date();
                const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;

                const todayRecord = aggregatedByDate.find(r => r.date === todayStr);
                const hasTodayShift = Boolean(todayRecord);
                const todayHoursNum = todayRecord ? parseFloat(todayRecord.total_hours || 0) : 0;
                const todayHoursStr = formatDecimalHours(todayHoursNum);

                const allReportsHoursNum = aggregatedByDate.reduce((sum, r) => sum + (parseFloat(r.total_hours) || 0), 0);
                const allReportsHoursStr = formatDecimalHours(allReportsHoursNum);

                const totalHoursStr = hasTodayShift ? todayHoursStr : allReportsHoursStr;
                const reliabilityStr = daysPresent > 0 ? '100% Reliability' : '0% Reliability';
                const hasOpenSession = records.some(r => r.check_in_time && !r.check_out_time);

                setAttendanceStats({
                    totalHoursStr,
                    todayHoursStr,
                    allReportsHoursStr,
                    hasTodayShift,
                    daysPresent,
                    reliabilityStr,
                    hasOpenSession
                });
            } catch (err) {
                logUnexpectedError('Error fetching attendance stats for profile:', err);
            }
        };

        fetchUserAttendanceStats();
    }, [profileUser?.id]);

    // ==========================================
    // FETCH REAL TASK & LEAVE METRICS
    // ==========================================
    useEffect(() => {
        if (!profileUser?.id) return;

        // Fetch real daily_tasks for this employee
        const fetchTasks = async () => {
            if (isNetworkPaused()) return;
            try {
                const { data, error } = await supabase
                    .from('daily_tasks')
                    .select('*')
                    .eq('assigned_to', profileUser.id);

                if (!error && data && data.length > 0) {
                    const completed = data.filter(t => t.status === 'completed' || t.is_completed).length;
                    const pending = data.filter(t => t.status !== 'completed' && !t.is_completed).length;
                    const total = completed + pending;
                    const rate = total > 0 ? Math.round((completed / total) * 100) : 0;
                    const goalsMet = `${completed}/${total}`;
                    setTaskStats({ completed, pending, rate, goalsMet, total });
                } else {
                    // Strictly zero if no tasks have been created or assigned
                    setTaskStats({
                        completed: 0,
                        pending: 0,
                        rate: 0,
                        goalsMet: '0/0',
                        total: 0
                    });
                }
            } catch (err) {
                logUnexpectedError('Error fetching task stats:', err);
                setTaskStats({
                    completed: 0,
                    pending: 0,
                    rate: 0,
                    goalsMet: '0/0',
                    total: 0
                });
            }
        };

        // Fetch real leaves for this employee or admin
        const fetchLeaves = async () => {
            if (!profileUser?.id || isNetworkPaused()) return;
            try {
                const { data, error } = await supabase
                    .from('leaves')
                    .select('*')
                    .eq('employee_id', profileUser.id);

                if (!error && data) {
                    let approved = 0;
                    let pending = 0;
                    let usedCasual = 0;
                    let usedSick = 0;

                    data.forEach(l => {
                        const days = calculateDays(l.start_date, l.end_date) || 1;
                        if (l.status === 'approved') {
                            approved += days;
                            const text = `${l.leave_type || ''} ${l.type || ''} ${l.reason || ''}`.toLowerCase();
                            if (text.includes('sick') || text.includes('medical') || text.includes('fever') || text.includes('hospital')) {
                                usedSick += days;
                            } else {
                                usedCasual += days;
                            }
                        } else if (l.status === 'pending') {
                            pending += days;
                        }
                    });

                    const totalAllowance = 18;
                    const available = Math.max(0, totalAllowance - approved);
                    const casualRemaining = Math.max(0, 12 - usedCasual);
                    const sickRemaining = Math.max(0, 6 - usedSick);

                    setLeaveStats({
                        available,
                        approved,
                        pending,
                        casual: casualRemaining,
                        sick: sickRemaining,
                        total: totalAllowance
                    });
                }
            } catch (err) {
                logUnexpectedError('Error fetching leave stats:', err);
            }
        };

        fetchTasks();
        fetchLeaves();
    }, [profileUser?.id, attendanceStats.daysPresent]);

    const userInitials = useMemo(() => {
        if (!profileUser?.name) return 'JA';
        const parts = profileUser.name.trim().split(/\s+/);
        if (parts.length >= 2) {
            return (parts[0][0] + parts[1][0]).toUpperCase();
        }
        return profileUser.name.slice(0, 2).toUpperCase();
    }, [profileUser]);

    // Live Date & Time matching Image 2 top bar: e.g. "11:41 AM, 02 OCT 26"
    const liveFormattedDateTime = useMemo(() => {
        const d = new Date();
        const timeStr = d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true });
        const dateStr = d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: '2-digit' }).toUpperCase();
        return `${timeStr}, ${dateStr}`;
    }, []);

    // Handle profile avatar selection - opens high-res ImageCropModal in dedicated page
    const handleAvatarFileSelect = (e) => {
        const file = e.target.files?.[0];
        if (!file) return;

        const fileExt = file.name.split('.').pop().toLowerCase();
        const allowedExtensions = ['jpg', 'jpeg', 'png', 'gif', 'webp'];
        if (!allowedExtensions.includes(fileExt)) {
            toastError('Please upload an image file (jpg, jpeg, png, gif, webp).', 'Invalid File');
            return;
        }

        const reader = new FileReader();
        reader.onload = () => {
            setCropImageSrc(reader.result);
            setViewMode('crop');
        };
        reader.readAsDataURL(file);

        // Reset input value so same image file can be selected again
        if (e.target) e.target.value = '';
    };

    // Handle high-res 1:1 cropped blob upload to Supabase Storage
    const handleCropComplete = async (croppedBlob) => {
        if (!croppedBlob || !profileUser?.id) return false;

        try {
            setUploading(true);
            const fileName = `${Date.now()}_profile.jpg`;
            const filePath = `${profileUser.id}/${fileName}`;

            const { error: uploadError } = await supabase.storage
                .from('avatars')
                .upload(filePath, croppedBlob, {
                    contentType: 'image/jpeg',
                    cacheControl: '3600',
                    upsert: true
                });

            if (uploadError) throw uploadError;

            const { data: { publicUrl } } = supabase.storage
                .from('avatars')
                .getPublicUrl(filePath);

            // Fresh URL with timestamp parameter to instantly bust browser cache
            const freshUrl = `${publicUrl}?t=${Date.now()}`;

            const { error: updateError } = await supabase
                .from('employees')
                .update({ avatar_url: publicUrl })
                .eq('id', profileUser.id);

            if (updateError) throw updateError;

            invalidateEmployeesDirectory(profileUser.id);
            if (isInspectingOther) {
                setInspectedEmployee(prev => (prev ? { ...prev, avatar_url: freshUrl } : prev));
            } else {
                updateUser({ avatar_url: freshUrl });
            }
            success('Profile picture updated successfully!', 'Updated');
            return true;
        } catch (err) {
            console.error('Error uploading avatar:', err);
            toastError(err.message || 'Failed to upload profile picture', 'Upload Error');
            return false;
        } finally {
            setUploading(false);
        }
    };

    // Save profile details (supports personal details & skills)
    const handleSaveProfile = async (e) => {
        e.preventDefault();
        if (!profileUser?.id) return;
        if (!editName.trim()) {
            toastError('Name cannot be empty', 'Validation Error');
            return;
        }

        try {
            setSavingProfile(true);
            const trimmedName = editName.trim();
            const trimmedRole = isAdmin ? editRole.trim() : (profileUser.job_role || '');
            const trimmedEmail = isAdmin ? editEmail.trim().toLowerCase() : (profileUser.email || '');
            const trimmedPhone = editPhone.trim();
            const trimmedAddress = editAddress.trim();

            // 1. Attempt to update valid columns: name, job_role, email, phone, address, office_location
            let dbPhone = trimmedPhone || null;
            try {
                // If existing employee record had PERMS: encoded in phone, preserve the permission tag
                const existingPhone = profileUser?.raw_phone || profileUser?.phone || '';
                if (existingPhone && typeof existingPhone === 'string' && existingPhone.includes('PERMS:')) {
                    const permPart = existingPhone.slice(existingPhone.indexOf('PERMS:'));
                    dbPhone = trimmedPhone ? `${trimmedPhone}|${permPart}` : permPart;
                }
            } catch (permErr) {
                console.warn('Unable to preserve permission suffix on phone:', permErr);
            }

            const profileUpdates = {
                name: trimmedName,
                job_role: trimmedRole,
                email: trimmedEmail,
                phone: dbPhone,
                address: trimmedAddress || null,
                office_location: trimmedAddress || null,
            };

            const { error: err } = await supabase
                .from('employees')
                .update(profileUpdates)
                .eq('id', profileUser.id);

            if (err) {
                console.warn('Profile update retry with core fields and phone:', err.message);
                const { error: fallbackErr } = await supabase
                    .from('employees')
                    .update({
                        name: trimmedName,
                        job_role: trimmedRole,
                        email: trimmedEmail,
                        phone: dbPhone
                    })
                    .eq('id', profileUser.id);

                if (fallbackErr) throw fallbackErr;
            }

            // 2. Always persist locally
            if (profileUser?.id) {
                if (trimmedPhone) {
                    localStorage.setItem(`user_profile_phone_${profileUser.id}`, trimmedPhone);
                } else {
                    localStorage.removeItem(`user_profile_phone_${profileUser.id}`);
                }
                localStorage.setItem(`user_profile_skills_${profileUser.id}`, JSON.stringify(skills));
            }

            const fullProfile = {
                name: trimmedName,
                job_role: trimmedRole,
                email: trimmedEmail,
                phone: trimmedPhone,
                phone_number: trimmedPhone,
                address: trimmedAddress,
                office_location: trimmedAddress,
                skills: skills
            };
            invalidateEmployeesDirectory(profileUser.id);
            if (isInspectingOther) {
                setInspectedEmployee(prev => (prev ? { ...prev, ...fullProfile, raw_phone: dbPhone || '' } : prev));
            } else {
                updateUser(fullProfile);
            }
            setPhone(trimmedPhone);

            success('Profile updated successfully!', 'Profile Saved');
            setViewMode('view');
        } catch (err) {
            console.error('Profile update error:', err);
            toastError(err.message || 'Failed to update profile', 'Update Error');
        } finally {
            setSavingProfile(false);
        }
    };

    if (isInspectingOther && loadingProfile) {
        return (
            <Layout>
                <div className="prof-page-container">
                    <div className="prof-admin-inspect-bar">
                        <button
                            type="button"
                            className="prof-back-btn"
                            onClick={() => navigate('/admin/employee-proofs')}
                        >
                            <ArrowLeft size={16} />
                            <span>Back</span>
                        </button>
                    </div>
                    <div className="prof-card prof-proof-empty">
                        <Loader2 size={28} className="animate-spin text-amber-500" />
                        <p>Loading employee profile...</p>
                        <span>Fetching profile details, stats, and verification documents</span>
                    </div>
                </div>
            </Layout>
        );
    }

    if (isInspectingOther && (profileError || !profileUser)) {
        return (
            <Layout>
                <div className="prof-page-container">
                    <div className="prof-admin-inspect-bar">
                        <button
                            type="button"
                            className="prof-back-btn"
                            onClick={() => navigate('/admin/employee-proofs')}
                        >
                            <ArrowLeft size={16} />
                            <span>Back</span>
                        </button>
                    </div>
                    <div className="prof-card prof-proof-empty">
                        <FolderLock size={34} className="text-slate-400" />
                        <p>{profileError || 'Employee profile unavailable'}</p>
                        <span>The requested employee record could not be loaded.</span>
                    </div>
                </div>
            </Layout>
        );
    }

    // ============================================================
    // 1. DEDICATED FULL-PAGE VIEW: EDIT PROFILE
    // ============================================================
    if (viewMode === 'edit') {
        return (
            <Layout>
                <div className="prof-page-container">
                    <div className="prof-dedicated-header">
                        <button 
                            type="button" 
                            className="prof-back-btn" 
                            onClick={() => setViewMode('view')}
                        >
                            <ArrowLeft size={18} />
                            <span>Back to Profile</span>
                        </button>
                        <div className="prof-dedicated-title-box">
                            <h1 className="prof-dedicated-title">
                                {isInspectingOther ? `Edit ${profileUser?.name || 'Employee'}'s Profile` : 'Edit Profile Information'}
                            </h1>
                            <p className="prof-dedicated-sub">
                                {isInspectingOther
                                    ? `Update ${profileUser?.name || 'employee'}'s personal details, designation, and skills`
                                    : 'Update your personal details, designation, and skills'}
                            </p>
                        </div>
                    </div>

                    <div className="prof-card prof-dedicated-form-card">

                        <form onSubmit={handleSaveProfile} className="prof-dedicated-form">
                            <div className="prof-form-group">
                                <label className="prof-form-label">Full Name <span className="text-red-500">*</span></label>
                                <input 
                                    type="text" 
                                    className="prof-form-input"
                                    value={editName} 
                                    onChange={(e) => setEditName(e.target.value)} 
                                    required 
                                    placeholder="Enter your full name"
                                />
                            </div>

                            <div className="prof-form-group">
                                <label className="prof-form-label">Job Role / Designation</label>
                                <input 
                                    type="text" 
                                    className="prof-form-input"
                                    value={editRole} 
                                    onChange={(e) => setEditRole(e.target.value)} 
                                    placeholder="e.g. Developer / Senior Engineer"
                                />
                            </div>

                            <div className="prof-form-group">
                                <label className="prof-form-label">Work Email Address</label>
                                <input 
                                    type="email" 
                                    className="prof-form-input"
                                    placeholder={isAdmin ? 'Enter authorized employee email' : 'Managed by Admin'}
                                    value={editEmail} 
                                    onChange={(e) => setEditEmail(e.target.value)}
                                    disabled={!isAdmin}
                                />
                                {!isAdmin && (
                                    <span className="text-xs text-muted-foreground mt-1">
                                        Managed by Admin for authorized Google Sign-In.
                                    </span>
                                )}
                            </div>

                            <div className="prof-form-group">
                                <label className="prof-form-label">Phone Number (Personal Detail)</label>
                                <input 
                                    type="tel" 
                                    className="prof-form-input"
                                    placeholder="Enter phone number" 
                                    value={editPhone} 
                                    onChange={(e) => setEditPhone(e.target.value)} 
                                />
                            </div>

                            <div className="prof-form-group">
                                <label className="prof-form-label">Workplace / Residential Address</label>
                                <input 
                                    type="text" 
                                    className="prof-form-input"
                                    placeholder="Enter your address or branch location" 
                                    value={editAddress} 
                                    onChange={(e) => setEditAddress(e.target.value)} 
                                />
                            </div>

                            {/* Skills in Edit Mode -> Link to Dedicated Skills Page */}
                            <div className="prof-form-group">
                                <div className="prof-edit-skills-header-row">
                                    <label className="prof-form-label">Professional Skills</label>
                                    <button
                                        type="button"
                                        className="prof-add-skill-toggle-btn"
                                        onClick={openManageSkillsPage}
                                    >
                                        <Plus size={14} />
                                        <span>Manage Skills</span>
                                    </button>
                                </div>
                                <div className="prof-edit-skills-box">
                                    {skills.length > 0 ? (
                                        <div className="prof-skills-tags-wrap">
                                            {skills.map((skill, idx) => (
                                                <span key={idx} className="prof-skill-chip readonly">
                                                    <span>{skill}</span>
                                                </span>
                                            ))}
                                        </div>
                                    ) : (
                                        <p className="prof-skills-empty-text">
                                            No skills added yet. Tap Manage Skills to add or remove skills.
                                        </p>
                                    )}
                                </div>
                            </div>

                            <div className="prof-dedicated-actions">
                                <button 
                                    type="button" 
                                    className="prof-btn-cancel" 
                                    onClick={() => setViewMode('view')}
                                >
                                    Cancel
                                </button>
                                <button 
                                    type="submit" 
                                    className="prof-btn-save"
                                    disabled={savingProfile}
                                >
                                    {savingProfile ? (
                                        <>
                                            <Loader2 size={16} className="animate-spin mr-1" />
                                            <span>Saving Details...</span>
                                        </>
                                    ) : (
                                        <span>Save Details</span>
                                    )}
                                </button>
                            </div>
                        </form>
                    </div>
                </div>
            </Layout>
        );
    }

    // ============================================================
    // 2. DEDICATED FULL-PAGE VIEW: UPLOAD DOCUMENT (MY PROOF)
    // ============================================================
    if (viewMode === 'upload') {
        return (
            <Layout>
                <div className="prof-page-container">
                    <div className="prof-dedicated-header">
                        <button 
                            type="button" 
                            className="prof-back-btn" 
                            onClick={() => setViewMode('view')}
                            disabled={uploadingDoc}
                        >
                            <ArrowLeft size={18} />
                            <span>Back to Profile</span>
                        </button>
                        <div className="prof-dedicated-title-box">
                            <h1 className="prof-dedicated-title">
                                {isInspectingOther
                                    ? `Upload Proof — ${profileUser?.name || 'Employee'}`
                                    : 'Upload Document — My Proof'}
                            </h1>
                            <p className="prof-dedicated-sub">
                                {isInspectingOther
                                    ? `Upload official identity, certificate, or employment documents to ${profileUser?.name || 'this employee'}'s profile`
                                    : 'Securely store your official identity, qualification, or employee documents'}
                            </p>
                        </div>
                    </div>

                    <div className="prof-card prof-dedicated-form-card">
                        <form onSubmit={handleUploadProofDocument} className="prof-dedicated-form">
                            <div className="prof-form-group">
                                <label className="prof-form-label">Document Category</label>
                                <select
                                    value={newDocCategory}
                                    onChange={(e) => setNewDocCategory(e.target.value)}
                                    className="prof-form-select"
                                >
                                    {PROOF_CATEGORIES.map((category) => (
                                        <option key={category} value={category}>
                                            {category === 'Other' ? 'Other Document (Custom Title)' : category}
                                        </option>
                                    ))}
                                </select>
                            </div>

                            {newDocCategory === 'Other' && (
                                <div className="prof-form-group">
                                    <label className="prof-form-label">Custom Document Title <span className="text-red-500">*</span></label>
                                    <input
                                        type="text"
                                        className="prof-form-input"
                                        placeholder="e.g. Passport, Driving License, Degree"
                                        value={customDocTitle}
                                        onChange={(e) => setCustomDocTitle(e.target.value)}
                                        required
                                    />
                                </div>
                            )}

                            <div className="prof-form-group">
                                <label className="prof-form-label">Select Document File</label>
                                <div 
                                    className="prof-file-drop-zone"
                                    onClick={() => proofFileInputRef.current?.click()}
                                >
                                    <input
                                        type="file"
                                        ref={proofFileInputRef}
                                        style={{ display: 'none' }}
                                        accept=".pdf,image/png,image/jpeg,image/jpg,image/webp,.doc,.docx"
                                        onChange={(e) => setSelectedDocFile(e.target.files?.[0] || null)}
                                    />
                                    <UploadCloud size={40} className="text-amber-500 mb-2" />
                                    {selectedDocFile ? (
                                        <div className="prof-selected-file-info">
                                            {selectedDocPreviewUrl && (
                                                <img
                                                    src={selectedDocPreviewUrl}
                                                    alt="Selected"
                                                    style={{ width: '84px', height: '84px', objectFit: 'cover', borderRadius: '12px', marginBottom: '8px', border: '2px solid #f59e0b' }}
                                                />
                                            )}
                                            <span className="font-semibold text-foreground">{selectedDocFile.name}</span>
                                            <span className="text-xs text-muted-foreground">({(selectedDocFile.size / 1024).toFixed(1)} KB)</span>
                                            <span className="text-xs text-amber-600 mt-1">Tap to change file</span>
                                        </div>
                                    ) : (
                                        <div className="prof-file-prompt">
                                            <span className="font-semibold text-slate-700">Click to select file from device</span>
                                            <span className="text-xs text-muted-foreground mt-1">Supports PDF, JPG, PNG, WEBP, DOC</span>
                                        </div>
                                    )}
                                </div>
                            </div>

                            <div className="prof-dedicated-actions">
                                <button
                                    type="button"
                                    className="prof-btn-cancel"
                                    onClick={() => setViewMode('view')}
                                    disabled={uploadingDoc}
                                >
                                    Cancel
                                </button>
                                <button
                                    type="submit"
                                    className="prof-btn-save"
                                    disabled={uploadingDoc || !selectedDocFile}
                                >
                                    {uploadingDoc ? (
                                        <>
                                            <Loader2 size={16} className="animate-spin mr-1" />
                                            <span>Uploading Document...</span>
                                        </>
                                    ) : (
                                        <>
                                            <UploadCloud size={16} className="mr-1" />
                                            <span>Save & Upload</span>
                                        </>
                                    )}
                                </button>
                            </div>
                        </form>
                    </div>
                </div>
            </Layout>
        );
    }

    // ============================================================
    // 3. DEDICATED FULL-PAGE VIEW: VIEW UPLOADED DOCUMENT
    // ============================================================
    if (viewMode === 'view_doc' && previewDoc) {
        const isImage = previewDoc.url && (
            previewDoc.url.match(/\.(jpeg|jpg|gif|png|webp|svg)($|\?)/i) ||
            previewDoc.originalName?.match(/\.(jpeg|jpg|gif|png|webp|svg)$/i)
        );
        const isPdf = previewDoc.url && (
            previewDoc.url.match(/\.pdf($|\?)/i) ||
            previewDoc.originalName?.match(/\.pdf$/i)
        );

        return (
            <Layout>
                <div className="prof-page-container">
                    <div className="prof-dedicated-header">
                        <button 
                            type="button" 
                            className="prof-back-btn" 
                            onClick={() => {
                                setViewMode('view');
                                setPreviewDoc(null);
                            }}
                        >
                            <ArrowLeft size={18} />
                            <span>Back to Profile</span>
                        </button>
                        <div className="prof-dedicated-title-box">
                            <h1 className="prof-dedicated-title">{previewDoc.docType}</h1>
                            <p className="prof-dedicated-sub">
                                {previewDoc.originalName || 'Uploaded proof document'} • Uploaded on {previewDoc.uploadedAt}
                            </p>
                        </div>
                    </div>

                    <div className="prof-card prof-doc-viewer-card">
                        <div className="prof-doc-viewer-toolbar">
                            <div className="prof-doc-viewer-meta">
                                <FileText size={18} className="text-amber-500" />
                                <span className="font-semibold text-slate-800 text-sm">
                                    {previewDoc.originalName || previewDoc.docType}
                                </span>
                            </div>
                            <div className="prof-doc-viewer-actions">
                                <button
                                    type="button"
                                    onClick={() => handleDownloadDocument(previewDoc)}
                                    className="prof-proof-action-btn download"
                                    title="Download Document"
                                >
                                    <Download size={14} />
                                    <span>Download</span>
                                </button>
                            </div>
                        </div>

                        <div className="prof-doc-viewer-content">
                            {isImage ? (
                                <div className="prof-doc-image-frame">
                                    <img 
                                        src={previewDoc.url} 
                                        alt={previewDoc.docType} 
                                        className="prof-doc-preview-img" 
                                    />
                                </div>
                            ) : isPdf ? (
                                <div className="prof-doc-iframe-frame">
                                    <iframe
                                        src={previewDoc.url}
                                        title={previewDoc.docType}
                                        className="prof-doc-iframe"
                                    />
                                </div>
                            ) : (
                                <div className="prof-doc-fallback-frame">
                                    <FileText size={64} className="text-amber-500 mb-3" />
                                    <h3 className="font-bold text-slate-800 text-base">{previewDoc.docType}</h3>
                                    <p className="text-slate-500 text-sm mb-4">{previewDoc.originalName}</p>
                                    <button
                                        type="button"
                                        onClick={() => handleDownloadDocument(previewDoc)}
                                        className="btn-primary"
                                        style={{ padding: '8px 16px', borderRadius: '8px', display: 'inline-flex', alignItems: 'center', gap: '8px', background: '#0f172a', color: '#ffffff' }}
                                    >
                                        <Download size={16} />
                                        <span>Download & Open Document</span>
                                    </button>
                                </div>
                            )}
                        </div>
                    </div>
                </div>
            </Layout>
        );
    }

    // ============================================================
    // 3.5 DEDICATED FULL-PAGE VIEW: ADJUST & CROP PROFILE PHOTO
    // ============================================================
    if (viewMode === 'crop' && cropImageSrc) {
        return (
            <Layout hideBottomNav={true}>
                <div className="prof-page-container">
                    <div className="prof-dedicated-header">
                        <button 
                            type="button" 
                            className="prof-back-btn" 
                            onClick={() => {
                                setViewMode('view');
                                setCropImageSrc(null);
                            }}
                        >
                            <ArrowLeft size={18} />
                            <span>Back to Profile</span>
                        </button>
                        <div className="prof-dedicated-title-box">
                            <h1 className="prof-dedicated-title">Adjust & Crop Profile Photo</h1>
                            <p className="prof-dedicated-sub">Drag to position & use slider to zoom your photo</p>
                        </div>
                    </div>

                    <div className="prof-card prof-crop-dedicated-card">
                        <ImageCropModal 
                            isOpen={true}
                            isPage={true}
                            imageSrc={cropImageSrc}
                            onClose={() => {
                                setViewMode('view');
                                setCropImageSrc(null);
                            }}
                            onCropComplete={async (croppedBlob) => {
                                const ok = await handleCropComplete(croppedBlob);
                                if (ok) {
                                    setViewMode('view');
                                    setCropImageSrc(null);
                                }
                            }}
                            title="Adjust & Crop Profile Photo"
                            subtitle="Drag to position & use slider to zoom"
                            saveButtonText="Save Profile"
                        />
                    </div>
                </div>
            </Layout>
        );
    }

    // ============================================================
    // 4. MAIN PROFILE VIEW (MATCHING IMAGE 2 EXACTLY)
    // ============================================================
    return (
        <Layout>
            <div className="prof-page-container">
                {isAdminProofMode && (
                    <div className="prof-admin-inspect-bar">
                        <button
                            type="button"
                            className="prof-back-btn"
                            onClick={() => navigate('/admin/employee-proofs')}
                        >
                            <ArrowLeft size={16} />
                            <span>Back</span>
                        </button>
                    </div>
                )}

                {/* TOP STATUS BAR: SYSTEM LIVE & LIVE DATE/TIME */}
                <div className="prof-top-status-bar">
                    <div className="prof-status-pill live">
                        <span className="prof-status-dot"></span>
                        <span>SYSTEM LIVE</span>
                    </div>
                    <div className="prof-date-pill">
                        <Clock size={13} className="text-slate-500" />
                        <span>{liveFormattedDateTime}</span>
                    </div>
                </div>

                {/* 1. HERO PROFILE CARD */}
                <div className="prof-card prof-hero-card">
                    {/* Dark Navy Curved Top Banner */}
                    <div className="prof-hero-top-banner">
                        <button 
                            type="button" 
                            className="prof-banner-edit-btn" 
                            onClick={() => {
                                setEditName(profileUser?.name || '');
                                setEditRole(profileUser?.job_role || '');
                                setEditEmail(profileUser?.email || '');
                                setEditPhone(phone || '');
                                setEditAddress(profileUser?.address || profileUser?.office_location || '');
                                setViewMode('edit');
                            }}
                            title="Edit Profile"
                        >
                            <Edit3 size={15} />
                        </button>
                    </div>

                    {/* Overlapping Avatar Wrap with Yellow Ring & Badge */}
                    <div className="prof-avatar-wrap">
                        <div 
                            className="prof-avatar-circle"
                            onClick={() => avatarInputRef.current?.click()}
                            title="Click to change profile picture"
                        >
                            {profileUser?.avatar_url ? (
                                <img src={profileUser.avatar_url} alt={profileUser.name} className="prof-avatar-img" />
                            ) : (
                                <span className="prof-avatar-initials">{userInitials}</span>
                            )}

                            {uploading && (
                                <div className="prof-avatar-overlay">
                                    <Loader2 size={24} className="animate-spin text-white" />
                                </div>
                            )}
                        </div>

                        {/* Camera Action Button on bottom right of Avatar */}
                        <button 
                            type="button"
                            className="prof-avatar-award-badge" 
                            onClick={(e) => {
                                e.stopPropagation();
                                avatarInputRef.current?.click();
                            }}
                            title="Change profile picture"
                        >
                            <Camera size={14} className="text-white" />
                        </button>

                        <input 
                            type="file" 
                            ref={avatarInputRef} 
                            accept="image/*" 
                            onChange={handleAvatarFileSelect} 
                            style={{ display: 'none' }} 
                        />
                    </div>

                    {/* User Name */}
                    <h1 className="prof-hero-name">{profileUser?.name?.toUpperCase() || 'USER'}</h1>

                    {/* 2 Pills Row Matching Image 2 */}
                    <div className="prof-hero-pills-row">
                        <div className="prof-pill-item role">
                            <Briefcase size={13} className="text-amber-600" />
                            <span>{profileUser?.job_role || ((profileUser?.role || '').toLowerCase() === 'admin' ? 'Admin' : '—')}</span>
                        </div>

                        <div className="prof-pill-item workdays">
                            <Clock size={13} className="text-slate-500" />
                            <span>{attendanceStats.daysPresent} Days at Work</span>
                        </div>
                    </div>

                    {/* Prominent Full-Width Orange Edit Profile Button */}
                    <button 
                        type="button" 
                        className="prof-hero-edit-btn"
                        onClick={() => {
                            setEditName(profileUser?.name || '');
                            setEditRole(profileUser?.job_role || '');
                            setEditEmail(profileUser?.email || '');
                            setEditPhone(phone || '');
                            setEditAddress(profileUser?.address || profileUser?.office_location || '');
                            setViewMode('edit');
                        }}
                    >
                        <Edit3 size={15} />
                        <span>Edit Profile</span>
                    </button>
                </div>

                {/* 2. 2-COLUMN STATS ROW: TODAY'S SHIFT & DAYS PRESENT */}
                <div className="prof-stats-grid-row">
                    {/* Left Tile: Today's Shift */}
                    <div 
                        className="prof-card prof-stat-mini-card"
                        onClick={() => setHoursMode(prev => prev === 'today' ? 'all' : 'today')}
                        style={{ cursor: 'pointer' }}
                        title="Click to toggle between Today's Shift and All Reports Total"
                    >
                        <div className="prof-stat-mini-top">
                            <span className="prof-stat-mini-label">
                                {hoursMode === 'today' && attendanceStats.hasTodayShift ? "TODAY'S SHIFT" : "ALL REPORTS TOTAL"}
                            </span>
                            <div className="prof-stat-mini-icon blue">
                                <Clock size={15} className="text-sky-600" />
                            </div>
                        </div>
                        <div className="prof-stat-mini-val font-mono">
                            {hoursMode === 'today' && attendanceStats.hasTodayShift
                                ? attendanceStats.todayHoursStr
                                : attendanceStats.allReportsHoursStr}
                        </div>
                        <div className="prof-stat-mini-footer">
                            <CheckCircle2 size={13} className="text-emerald-500" />
                            <span style={{ fontSize: '0.72rem' }}>
                                All Reports Total {attendanceStats.allReportsHoursStr}
                            </span>
                        </div>
                    </div>

                    {/* Right Tile: Days Present */}
                    <div className="prof-card prof-stat-mini-card">
                        <div className="prof-stat-mini-top">
                            <span className="prof-stat-mini-label">DAYS PRESENT</span>
                            <div className="prof-stat-mini-icon purple">
                                <Calendar size={15} className="text-purple-600" />
                            </div>
                        </div>
                        <div className="prof-stat-mini-val">{attendanceStats.daysPresent}</div>
                        <div className="prof-stat-mini-footer green">
                            <TrendingUp size={13} className="text-emerald-600" />
                            <span>{attendanceStats.reliabilityStr}</span>
                        </div>
                    </div>
                </div>

                {/* 3. PERSONAL & ORGANIZATION DETAILS CARD */}
                <div className="prof-card prof-org-details-card">
                    <div className="prof-org-header">
                        <div className="prof-org-header-left">
                            <div className="prof-org-icon-box">
                                <User size={18} className="text-amber-500" />
                            </div>
                            <div>
                                <h2 className="prof-org-title">Personal & Organization Details</h2>
                                <p className="prof-org-sub">Core system role and identity information</p>
                            </div>
                        </div>
                        <span className="prof-readonly-badge">Official</span>
                    </div>

                    <div className="prof-org-grid">
                        <div className="prof-org-tile">
                            <div className="prof-tile-icon-circle yellow">
                                <Hash size={18} className="text-amber-500" />
                            </div>
                            <span className="prof-tile-label">EMPLOYEE ID</span>
                            <span className="prof-tile-value">{profileUser?.employee_id || '—'}</span>
                        </div>

                        <div className="prof-org-tile">
                            <div className="prof-tile-icon-circle purple">
                                <Shield size={18} className="text-purple-600" />
                            </div>
                            <span className="prof-tile-label">ROLE LEVEL</span>
                            <span className="prof-tile-value uppercase">{profileUser?.job_role || profileUser?.role || '—'}</span>
                        </div>
                    </div>
                </div>

                {/* 4. CONTACT INFORMATION CARD (MATCHING IMAGE 2) */}
                <div className="prof-card prof-contact-card">
                    <div className="prof-section-header">
                        <div className="prof-section-header-left">
                            <div className="prof-section-icon-box blue">
                                <Mail size={18} className="text-sky-600" />
                            </div>
                            <div>
                                <h3 className="prof-section-title">Contact Information</h3>
                                <p className="prof-section-subtitle">Professional reach & communication</p>
                            </div>
                        </div>
                    </div>

                    <div className="prof-contact-list">
                        {/* Work Email Row */}
                        <div className="prof-contact-item">
                            <div className="prof-contact-info">
                                <span className="prof-contact-label">WORK EMAIL</span>
                                <span className={`prof-contact-val ${!profileUser?.email ? 'empty-val' : ''}`}>
                                    {profileUser?.email && profileUser.email.trim() ? profileUser.email : '—'}
                                </span>
                            </div>
                            {profileUser?.email && profileUser.email.trim() && (
                                <a 
                                    href={`mailto:${profileUser.email}`} 
                                    className="prof-contact-action-btn email"
                                    title="Send Email"
                                >
                                    <Mail size={16} />
                                </a>
                            )}
                        </div>

                        {/* Phone Number Row */}
                        <div className="prof-contact-item">
                            <div className="prof-contact-info">
                                <span className="prof-contact-label">PHONE NUMBER</span>
                                <span className={`prof-contact-val ${!phone ? 'empty-val' : ''}`}>
                                    {phone && phone.trim() ? phone : '—'}
                                </span>
                            </div>
                            {phone && phone.trim() && (
                                <a 
                                    href={`tel:${phone}`} 
                                    className="prof-contact-action-btn phone"
                                    title="Call Phone"
                                >
                                    <Phone size={16} />
                                </a>
                            )}
                        </div>
                    </div>
                </div>

                {/* 5. LEAVE BALANCE CARD (MATCHING EMPLOYEE & ADMIN LEAVE PAGES) */}
                <div className="prof-card prof-leave-card">
                    <div className="prof-section-header">
                        <div className="prof-section-header-left">
                            <div className="prof-section-icon-box purple">
                                <Calendar size={18} className="text-purple-600" />
                            </div>
                            <div>
                                <h3 className="prof-section-title">Leave Balance</h3>
                                <p className="prof-section-subtitle">Annual Allocation (18 Days)</p>
                            </div>
                        </div>
                        <button 
                            type="button" 
                            className="prof-view-history-link"
                            onClick={() => navigate(user?.role === 'admin' ? '/admin/leaves' : '/leaves')}
                        >
                            <span>View History</span>
                            <ChevronRight size={14} />
                        </button>
                    </div>

                    <div className="prof-leave-grid">
                        <div className="prof-leave-col">
                            <span className="prof-leave-label">AVAILABLE</span>
                            <span className="prof-leave-num text-emerald-600">{leaveStats.available < 10 ? `0${leaveStats.available}` : leaveStats.available}</span>
                            <span className="prof-leave-unit">Days</span>
                        </div>
                        <div className="prof-leave-col">
                            <span className="prof-leave-label">APPROVED</span>
                            <span className="prof-leave-num text-blue-600">{leaveStats.approved < 10 ? `0${leaveStats.approved}` : leaveStats.approved}</span>
                            <span className="prof-leave-unit">Days</span>
                        </div>
                        <div className="prof-leave-col">
                            <span className="prof-leave-label">PENDING</span>
                            <span className="prof-leave-num text-amber-500">{leaveStats.pending < 10 ? `0${leaveStats.pending}` : leaveStats.pending}</span>
                            <span className="prof-leave-unit">Days</span>
                        </div>
                    </div>

                    <div className="prof-leave-subrow">
                        <span>Casual: <strong>{leaveStats.casual < 10 ? `0${leaveStats.casual}` : leaveStats.casual} / 12</strong> Days</span>
                        <span className="prof-dot-divider">•</span>
                        <span>Sick: <strong>{leaveStats.sick < 10 ? `0${leaveStats.sick}` : leaveStats.sick} / 06</strong> Days</span>
                    </div>
                </div>

                {/* 5B. MONTHLY DISCIPLINE POINTS (100-PT SYSTEM & LOG) */}
                <MemberPointsSection
                    targetUser={profileUser}
                    allowInspectActions={isInspectingOther}
                    showLinkToManager={!isInspectingOther && isAdmin}
                />

                {/* 6. PERFORMANCE SUMMARY CARD (MATCHING IMAGE 2) */}
                <div className="prof-card prof-perf-card">
                    <div className="prof-section-header">
                        <div className="prof-section-header-left">
                            <div className="prof-section-icon-box orange">
                                <TrendingUp size={18} className="text-amber-500" />
                            </div>
                            <div>
                                <h3 className="prof-section-title">Performance Summary</h3>
                                <p className="prof-section-subtitle">Task execution and objective metrics</p>
                            </div>
                        </div>
                        <span className="prof-perf-badge">Last 30 Days</span>
                    </div>

                    <div className="prof-perf-grid">
                        <div className="prof-perf-tile">
                            <span className="prof-perf-tile-label">TASKS COMPLETED</span>
                            <span className="prof-perf-tile-val">{taskStats.completed}</span>
                        </div>
                        <div className="prof-perf-tile">
                            <span className="prof-perf-tile-label">TASKS PENDING</span>
                            <span className="prof-perf-tile-val">
                                {taskStats.pending < 10 ? `0${taskStats.pending}` : taskStats.pending}
                            </span>
                        </div>
                        <div className="prof-perf-tile">
                            <span className="prof-perf-tile-label">COMPLETION RATE</span>
                            <div className="prof-perf-rate-box">
                                <span className="prof-perf-rate-pill">{taskStats.rate}%</span>
                            </div>
                        </div>
                        <div className="prof-perf-tile">
                            <span className="prof-perf-tile-label">GOALS MET</span>
                            <span className="prof-perf-tile-val bold-ratio">{taskStats.goalsMet}</span>
                        </div>
                    </div>
                </div>

                {/* 7. PROFESSIONAL SKILLS CARD (Read-Only on Profile; opens dedicated Manage Skills page) */}
                <div className="prof-card prof-skills-card">
                    <div className="prof-section-header">
                        <div className="prof-section-header-left">
                            <div className="prof-section-icon-box indigo">
                                <Code size={18} className="text-indigo-600" />
                            </div>
                            <div>
                                <h3 className="prof-section-title">Professional Skills</h3>
                                <p className="prof-section-subtitle">
                                    {isInspectingOther
                                        ? `${profileUser?.name?.split(' ')[0] || 'Employee'}’s verified competencies & stack`
                                        : 'Technical competencies & stack'}
                                </p>
                            </div>
                        </div>
                        <button
                            type="button"
                            className="prof-add-skill-toggle-btn"
                            onClick={openManageSkillsPage}
                        >
                            <Plus size={14} />
                            <span>{isInspectingOther ? 'Manage Skills' : 'Add Skill'}</span>
                        </button>
                    </div>

                    {skills.length > 0 ? (
                        <div className="prof-skills-tags-wrap">
                            {skills.map((skill, idx) => (
                                <span key={idx} className="prof-skill-chip readonly">
                                    <span>{skill}</span>
                                </span>
                            ))}
                        </div>
                    ) : (
                        <p className="prof-skills-empty-text">
                            {isInspectingOther
                                ? 'No skills added by this employee yet.'
                                : 'No skills added yet. Tap Add Skill to manage your stack.'}
                        </p>
                    )}
                </div>

                {/* APPEARANCE / THEME PREFERENCE (Only shown on own profile) */}
                {!isInspectingOther && (
                    <div className="prof-card prof-theme-card">
                        <div className="prof-theme-header">
                            <div>
                                <h3 className="prof-theme-title">Appearance</h3>
                                <p className="prof-theme-sub">Switch between Light or Dark mode</p>
                            </div>
                        </div>
                        <ThemeModeSegmented />
                    </div>
                )}

                {/* 8. EMPLOYEE PROOF SECTION */}
                <div id="employee-proof-section" className="prof-card prof-proof-card">
                    <div className="prof-section-header">
                        <div className="prof-section-header-left">
                            <div className="prof-section-icon-box amber">
                                <FileCheck size={18} className="text-amber-600" />
                            </div>
                            <div>
                                <h3 className="prof-section-title">
                                    {isInspectingOther ? 'EMPLOYEE PROOF DOCUMENTS' : 'MY PROOF'}
                                </h3>
                                <p className="prof-section-subtitle">
                                    {isInspectingOther
                                        ? `Official verification documents for ${profileUser?.name || 'employee'}`
                                        : 'Official company verification documents'}
                                </p>
                            </div>
                        </div>
                        {proofDocs.length > 0 && (
                            <span className="prof-proof-count-badge">
                                {proofDocs.length} {proofDocs.length === 1 ? 'File' : 'Files'}
                            </span>
                        )}
                    </div>

                    {/* Prominent Full-Width Orange Button (Both Employees and Admins can upload) */}
                    <button
                        type="button"
                        className="prof-proof-upload-hero-btn"
                        onClick={() => setViewMode('upload')}
                    >
                        <Plus size={16} />
                        <span>Upload Document</span>
                    </button>

                    {loadingDocs ? (
                        <div className="prof-proof-empty">
                            <Loader2 size={24} className="animate-spin text-amber-500" />
                            <p>{isInspectingOther ? 'Loading employee documents...' : 'Loading your documents...'}</p>
                        </div>
                    ) : proofDocs.length === 0 ? (
                        <div className="prof-proof-empty">
                            <FolderLock size={32} className="text-slate-400" />
                            <p>No documents uploaded yet</p>
                            <span>
                                {isInspectingOther
                                    ? `Upload Aadhaar / ID proof, educational certificates, or employment documents directly for ${profileUser?.name || 'this employee'}.`
                                    : 'Upload your Aadhaar / ID proof, educational certificates, or employment documents to securely access them anytime.'}
                            </span>
                        </div>
                    ) : (
                        <div className="prof-proof-list">
                            {proofDocs.map((doc) => (
                                <div key={doc.id || doc.fileName} className="prof-proof-item-card">
                                    <div className="prof-proof-item-top">
                                        <div className="prof-proof-item-icon">
                                            <FileText size={20} />
                                        </div>
                                        <div className="prof-proof-item-info">
                                            <h4 className="prof-proof-item-name">{doc.docType}</h4>
                                            <div className="prof-proof-item-meta">
                                                <span>Uploaded: <strong className="prof-proof-item-date">{doc.uploadedAt}</strong></span>
                                                {doc.originalName && (
                                                    <span className="prof-proof-filename-pill">• {doc.originalName}</span>
                                                )}
                                            </div>
                                        </div>
                                    </div>
                                    <div className="prof-proof-item-actions">
                                        <button
                                            type="button"
                                            onClick={() => handleViewDocument(doc)}
                                            className="prof-proof-action-btn view"
                                            title="View Document"
                                        >
                                            <ExternalLink size={14} />
                                            <span>View</span>
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => handleDownloadDocument(doc)}
                                            className="prof-proof-action-btn download"
                                            title="Download Document"
                                        >
                                            <Download size={14} />
                                            <span>Download</span>
                                        </button>
                                        {isAdmin && (
                                            <button
                                                type="button"
                                                onClick={() => handleDeleteDocument(doc)}
                                                className="prof-proof-action-btn delete"
                                                title="Delete Document (Admin Only)"
                                            >
                                                <Trash2 size={14} />
                                            </button>
                                        )}
                                    </div>
                                </div>
                            ))}
                        </div>
                    )}
                </div>

            </div>

            {/* In-App Document / Picture Lightbox Modal (Prevents opening external Chrome) */}
            {previewDoc && (
                <div className="prof-doc-modal-overlay" onClick={() => setPreviewDoc(null)}>
                    <div className="prof-doc-modal-content" onClick={(e) => e.stopPropagation()}>
                        <div className="prof-doc-modal-header">
                            <div className="prof-doc-modal-header-info">
                                <FileText size={18} className="text-amber-500 shrink-0" />
                                <div>
                                    <h3 className="prof-doc-modal-title">{previewDoc.docType || 'Document Picture'}</h3>
                                    {previewDoc.originalName && (
                                        <p className="prof-doc-modal-sub">{previewDoc.originalName}</p>
                                    )}
                                </div>
                            </div>
                            <div className="prof-doc-modal-header-actions">
                                <button
                                    type="button"
                                    onClick={() => handleDownloadDocument(previewDoc)}
                                    className="prof-doc-modal-btn download"
                                    title="Download Document"
                                >
                                    <Download size={15} />
                                    <span>Download</span>
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setPreviewDoc(null)}
                                    className="prof-doc-modal-btn close"
                                    title="Close Preview"
                                >
                                    <X size={18} />
                                </button>
                            </div>
                        </div>
                        <div className="prof-doc-modal-body">
                            {previewDoc.url?.toLowerCase().includes('.pdf') ? (
                                <iframe
                                    src={previewDoc.url}
                                    title={previewDoc.docType}
                                    className="prof-doc-iframe"
                                />
                            ) : (
                                <div className="prof-doc-image-wrapper">
                                    <img
                                        src={previewDoc.url}
                                        alt={previewDoc.docType || 'Document'}
                                        className="prof-doc-preview-img"
                                    />
                                </div>
                            )}
                        </div>
                    </div>
                </div>
            )}
        </Layout>
    );
}
