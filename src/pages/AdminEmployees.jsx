import { useEffect, useState, useMemo } from 'react';
import Layout from '../components/Layout';
import { supabase } from '../lib/supabase';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { fetchEmployeesDirectory, invalidateEmployeesDirectory } from '../services/employeeDirectoryService';
import { fetchAllRemoteSkillsMap, normalizeSkillsArray } from '../utils/skillsStorage';
import ConfirmModal from '../components/ConfirmModal';
import { 
    Users, Plus, Trash2, TrendingUp, Pencil, Search, 
    Calendar, ChevronDown, Check, SlidersHorizontal, BellRing,
    ArrowLeft, Mail, Phone, Briefcase, BadgeCheck, Clock, Code, FolderLock
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import './AdminEmployees.css';

export default function AdminEmployees() {
    const { user } = useAuth();
    const { success, error } = useToast();
    const navigate = useNavigate();

    const [employees, setEmployees] = useState([]);
    const [remoteSkillsMap, setRemoteSkillsMap] = useState({});
    const [loading, setLoading] = useState(true);
    const [searchQuery, setSearchQuery] = useState('');
    const [activeTab, setActiveTab] = useState('all'); // 'all', 'admins', 'staff'
    const [sortBy, setSortBy] = useState('newest'); // 'newest', 'name_asc', 'name_desc', 'role'
    const [showSortMenu, setShowSortMenu] = useState(false);
    const [selectedEmployeeId, setSelectedEmployeeId] = useState(null);
    const [mobileDetailOpen, setMobileDetailOpen] = useState(false);
    
    // Delete modal states
    const [deleteModalOpen, setDeleteModalOpen] = useState(false);
    const [employeeToDelete, setEmployeeToDelete] = useState(null);
    const [deleteLoading, setDeleteLoading] = useState(false);

    useEffect(() => {
        if (user && user.role !== 'admin') {
            navigate('/');
        } else {
            fetchEmployees();
        }
    }, [user, navigate]);

    const fetchEmployees = async () => {
        try {
            setLoading(true);
            const [data, skillsMap] = await Promise.all([
                fetchEmployeesDirectory({ forceRefresh: true }),
                fetchAllRemoteSkillsMap({ forceRefresh: true }).catch(() => ({})),
            ]);
            const sorted = [...data].sort(
                (a, b) => new Date(b.created_at || 0) - new Date(a.created_at || 0)
            );
            setRemoteSkillsMap(skillsMap || {});
            setEmployees(sorted);
        } catch (err) {
            console.error('Error fetching employees:', err);
            error('Failed to load employee list', 'Database Error');
        } finally {
            setLoading(false);
        }
    };

    const getEmployeeSkills = (emp) => {
        if (!emp?.id) return [];
        const dbSkills = normalizeSkillsArray(emp.skills);
        if (dbSkills.length > 0) return dbSkills;
        const remoteFallback = remoteSkillsMap?.[emp.id]?.skills;
        return Array.isArray(remoteFallback) ? remoteFallback : [];
    };

    const promptDelete = (emp) => {
        setEmployeeToDelete(emp);
        setDeleteModalOpen(true);
    };

    const confirmDelete = async () => {
        if (!employeeToDelete?.id) return;
        setDeleteLoading(true);
        try {
            const { error: err } = await supabase
                .from('employees')
                .delete()
                .eq('id', employeeToDelete.id);

            if (err) throw err;

            invalidateEmployeesDirectory(employeeToDelete.id);
            setEmployees(prev => prev.filter(e => e.id !== employeeToDelete.id));
            success(`Employee ${employeeToDelete.name} has been removed.`, 'Employee Deleted');
            setDeleteModalOpen(false);
            setEmployeeToDelete(null);
        } catch (err) {
            console.error('Delete Error:', err);
            error(err.message || 'Could not delete employee', 'Delete Failed');
        } finally {
            setDeleteLoading(false);
        }
    };

    // Real dynamic metrics calculated from database employees
    const totalCount = employees.length;
    const adminsCount = useMemo(() => {
        return employees.filter(e => (e.role || '').toLowerCase() === 'admin').length;
    }, [employees]);
    const staffCount = totalCount - adminsCount;

    // Filter and Sort employees
    const filteredEmployees = useMemo(() => {
        let list = [...employees];

        // Search query filter
        if (searchQuery.trim()) {
            const q = searchQuery.toLowerCase();
            list = list.filter(e => 
                (e.name && e.name.toLowerCase().includes(q)) ||
                (e.employee_id && e.employee_id.toLowerCase().includes(q)) ||
                (e.job_role && e.job_role.toLowerCase().includes(q)) ||
                (e.email && e.email.toLowerCase().includes(q))
            );
        }

        // Tab filter ('all', 'admins', 'staff')
        if (activeTab === 'admins') {
            list = list.filter(e => (e.role || '').toLowerCase() === 'admin');
        } else if (activeTab === 'staff') {
            list = list.filter(e => (e.role || '').toLowerCase() !== 'admin');
        }

        // Sorting
        if (sortBy === 'name_asc') {
            list.sort((a, b) => (a.name || '').localeCompare(b.name || ''));
        } else if (sortBy === 'name_desc') {
            list.sort((a, b) => (b.name || '').localeCompare(a.name || ''));
        } else if (sortBy === 'role') {
            list.sort((a, b) => (a.job_role || '').localeCompare(b.job_role || ''));
        } else {
            // Newest (created_at desc)
            list.sort((a, b) => new Date(b.created_at || 0) - new Date(a.created_at || 0));
        }

        return list;
    }, [employees, searchQuery, activeTab, sortBy]);

    const selectedEmployee = useMemo(() => {
        if (filteredEmployees.length === 0) return null;
        return filteredEmployees.find(e => e.id === selectedEmployeeId)
            || employees.find(e => e.id === selectedEmployeeId)
            || filteredEmployees[0];
    }, [filteredEmployees, employees, selectedEmployeeId]);

    // Format current date badge: e.g. "SAT, 19 SEP"
    const todayFormatted = useMemo(() => {
        const d = new Date();
        const weekday = d.toLocaleDateString('en-US', { weekday: 'short' }).toUpperCase();
        const day = d.getDate();
        const month = d.toLocaleDateString('en-US', { month: 'short' }).toUpperCase();
        return `${weekday}, ${day} ${month}`;
    }, []);

    // Helper for initials
    const getInitials = (name) => {
        if (!name) return 'U';
        const parts = name.trim().split(' ');
        if (parts.length >= 2) {
            return (parts[0][0] + parts[1][0]).toUpperCase();
        }
        return name.slice(0, 2).toUpperCase();
    };

    if (!user || user.role !== 'admin') return null;

    return (
        <Layout>
            <div className="td-page-container animate-fade-in">
                {/* Delete Confirmation Modal */}
                <ConfirmModal
                    isOpen={deleteModalOpen}
                    title={`Delete ${employeeToDelete?.name || 'Employee'}?`}
                    message={`Are you sure you want to permanently remove employee ID ${employeeToDelete?.employee_id}? This will also delete all associated attendance records.`}
                    confirmText="Delete Record"
                    cancelText="Keep Employee"
                    variant="danger"
                    onConfirm={confirmDelete}
                    onCancel={() => {
                        setDeleteModalOpen(false);
                        setEmployeeToDelete(null);
                    }}
                    loading={deleteLoading}
                />

                {/* 1. TOP STATUS BADGES ROW (System Live + Date) */}
                <div className="td-top-badges-row">
                    <div className="td-status-badge">
                        <span className="td-live-dot"></span>
                        <span>SYSTEM LIVE</span>
                    </div>

                    <div className="td-date-badge">
                        <Calendar size={13} />
                        <span>{todayFormatted}</span>
                    </div>
                </div>

                {/* 2. TITLE & ACTION ROW */}
                <div className="td-title-row">
                    <div className="td-title-info">
                        <h1 className="td-main-title">Team Directory</h1>
                        <p className="td-subtitle">Manage office roster & roles</p>
                    </div>

                    <button 
                        type="button" 
                        className="td-add-member-btn"
                        onClick={() => navigate('/admin/add-employee')}
                    >
                        <Plus size={16} strokeWidth={3} />
                        <span>Add Member</span>
                    </button>
                </div>

                {/* 3. THREE STAT METRIC CARDS ROW */}
                <div className="td-stats-row">
                    <div className="td-stat-card">
                        <span className="td-stat-label">TOTAL</span>
                        <span className="td-stat-value">{totalCount}</span>
                    </div>

                    <div className="td-stat-card admin-stat">
                        <span className="td-stat-label text-amber">ADMINS</span>
                        <span className="td-stat-value text-amber">{adminsCount}</span>
                    </div>

                    <div className="td-stat-card">
                        <span className="td-stat-label">STAFF</span>
                        <span className="td-stat-value">{staffCount}</span>
                    </div>
                </div>

                {/* 4. SEARCH & FILTER BAR */}
                <div className="td-search-container">
                    <div className="td-search-box">
                        <Search size={16} className="td-search-icon" />
                        <input
                            type="text"
                            placeholder="Search by name, ID, job role, email..."
                            value={searchQuery}
                            onChange={(e) => setSearchQuery(e.target.value)}
                            className="td-search-input"
                        />
                        <button 
                            type="button" 
                            className="td-filter-icon-btn" 
                            onClick={() => setShowSortMenu(!showSortMenu)}
                            title="Filter / Sort Options"
                        >
                            <SlidersHorizontal size={15} />
                        </button>
                    </div>
                </div>

                {/* 5. FILTER TABS & SORT DROPDOWN ROW */}
                <div className="td-tabs-row">
                    <div className="td-tabs-list">
                        <button 
                            type="button"
                            className={`td-tab-pill ${activeTab === 'all' ? 'active' : ''}`}
                            onClick={() => setActiveTab('all')}
                        >
                            All ({totalCount})
                        </button>

                        <button 
                            type="button"
                            className={`td-tab-pill ${activeTab === 'admins' ? 'active' : ''}`}
                            onClick={() => setActiveTab('admins')}
                        >
                            Admins ({adminsCount})
                        </button>

                        <button 
                            type="button"
                            className={`td-tab-pill ${activeTab === 'staff' ? 'active' : ''}`}
                            onClick={() => setActiveTab('staff')}
                        >
                            Staff ({staffCount})
                        </button>
                    </div>

                    {/* Sort Dropdown */}
                    <div className="td-sort-wrap">
                        <button 
                            type="button" 
                            className="td-sort-btn"
                            onClick={() => setShowSortMenu(!showSortMenu)}
                        >
                            <span>Sort By</span>
                            <ChevronDown size={14} className={`td-chevron ${showSortMenu ? 'rotate' : ''}`} />
                        </button>

                        {showSortMenu && (
                            <div className="td-sort-dropdown animate-fade-in">
                                <div 
                                    className={`td-sort-item ${sortBy === 'newest' ? 'selected' : ''}`}
                                    onClick={() => { setSortBy('newest'); setShowSortMenu(false); }}
                                >
                                    <span>Newest Added</span>
                                    {sortBy === 'newest' && <Check size={14} className="text-amber-500" />}
                                </div>
                                <div 
                                    className={`td-sort-item ${sortBy === 'name_asc' ? 'selected' : ''}`}
                                    onClick={() => { setSortBy('name_asc'); setShowSortMenu(false); }}
                                >
                                    <span>Name (A - Z)</span>
                                    {sortBy === 'name_asc' && <Check size={14} className="text-amber-500" />}
                                </div>
                                <div 
                                    className={`td-sort-item ${sortBy === 'name_desc' ? 'selected' : ''}`}
                                    onClick={() => { setSortBy('name_desc'); setShowSortMenu(false); }}
                                >
                                    <span>Name (Z - A)</span>
                                    {sortBy === 'name_desc' && <Check size={14} className="text-amber-500" />}
                                </div>
                                <div 
                                    className={`td-sort-item ${sortBy === 'role' ? 'selected' : ''}`}
                                    onClick={() => { setSortBy('role'); setShowSortMenu(false); }}
                                >
                                    <span>Job Role</span>
                                    {sortBy === 'role' && <Check size={14} className="text-amber-500" />}
                                </div>
                            </div>
                        )}
                    </div>
                </div>

                {/* 6. MASTER-DETAIL DIRECTORY & PROFILE PANE (Foldable / Tablet Dual-Pane) */}
                <div className={`td-master-detail ${mobileDetailOpen && selectedEmployee ? 'mobile-detail-open' : ''}`}>
                    <div className="td-cards-list">
                        {loading ? (
                            <div className="td-loading-box">
                                <div className="td-spinner"></div>
                                <p>Loading team directory...</p>
                            </div>
                        ) : filteredEmployees.length === 0 ? (
                            <div className="td-empty-box">
                                <Users size={40} className="text-muted-foreground" />
                                <h3>No members found</h3>
                                <p>Try adjusting your search query or role filter.</p>
                            </div>
                        ) : (
                            filteredEmployees.map((emp) => {
                                const isAdmin = (emp.role || '').toLowerCase() === 'admin';
                                const initials = getInitials(emp.name);
                                const isSelected = selectedEmployee?.id === emp.id;

                                return (
                                    <div 
                                        key={emp.id} 
                                        className={`td-employee-card ${isAdmin ? 'is-admin-card' : ''} ${isSelected ? 'is-selected' : ''}`}
                                        onClick={() => {
                                            setSelectedEmployeeId(emp.id);
                                            setMobileDetailOpen(true);
                                        }}
                                        role="button"
                                        tabIndex={0}
                                        onKeyDown={(e) => {
                                            if (e.key === 'Enter' || e.key === ' ') {
                                                e.preventDefault();
                                                setSelectedEmployeeId(emp.id);
                                                setMobileDetailOpen(true);
                                            }
                                        }}
                                    >
                                        {/* Upper Section: Avatar + Info + Role Badge */}
                                        <div className="td-card-main-row">
                                            <div className="td-avatar-wrap">
                                                {emp.avatar_url ? (
                                                    <img 
                                                        src={emp.avatar_url} 
                                                        alt={emp.name} 
                                                        className="td-avatar-img" 
                                                    />
                                                ) : (
                                                    <div className="td-avatar-circle">
                                                        {initials}
                                                    </div>
                                                )}
                                            </div>

                                            <div className="td-info-wrap">
                                                <h3 className="td-emp-name">{emp.name}</h3>
                                                <p className="td-emp-role">{emp.job_role || 'Staff Member'}</p>
                                                <p className="td-emp-email">
                                                    {emp.email ? emp.email : 'No email registered'}
                                                </p>
                                            </div>

                                            <div className="td-badge-wrap">
                                                <span className={`td-role-pill ${isAdmin ? 'admin' : 'staff'}`}>
                                                    {isAdmin ? 'ADMIN' : 'STAFF'}
                                                </span>
                                            </div>
                                        </div>

                                        {/* Lower Section: Employee ID Pill + Skills Count + Action Icons */}
                                        <div className="td-card-bottom-row">
                                            <div className="td-card-meta-pills">
                                                <span className="td-emp-id-pill">
                                                    {emp.employee_id}
                                                </span>
                                                {getEmployeeSkills(emp).length > 0 && (
                                                    <span className="td-card-skill-badge">
                                                        <Code size={11} />
                                                        <span>{getEmployeeSkills(emp).length} skill{getEmployeeSkills(emp).length === 1 ? '' : 's'}</span>
                                                    </span>
                                                )}
                                            </div>

                                            <div className="td-actions-wrap" onClick={(e) => e.stopPropagation()}>
                                                <button
                                                    type="button"
                                                    onClick={() => navigate(`/admin/broadcast?employeeId=${emp.id}`)}
                                                    className="td-action-icon-btn notify"
                                                    title={`Send Announcement to ${emp.name}`}
                                                    style={{ color: '#d97706' }}
                                                >
                                                    <BellRing size={15} />
                                                </button>

                                                <button
                                                    type="button"
                                                    onClick={() => navigate(`/admin/result/${emp.id}`)}
                                                    className="td-action-icon-btn view"
                                                    title="View Attendance Stats"
                                                >
                                                    <TrendingUp size={15} />
                                                </button>

                                                <button
                                                    type="button"
                                                    onClick={() => navigate(`/admin/edit-employee/${emp.id}`)}
                                                    className="td-action-icon-btn edit"
                                                    title="Edit Employee"
                                                >
                                                    <Pencil size={15} />
                                                </button>

                                                <button
                                                    type="button"
                                                    onClick={() => promptDelete(emp)}
                                                    className="td-action-icon-btn delete"
                                                    title="Delete Employee"
                                                >
                                                    <Trash2 size={15} />
                                                </button>
                                            </div>
                                        </div>
                                    </div>
                                );
                            })
                        )}
                    </div>

                    {/* Right Detail Pane (Side-by-side on Foldable Unfolded / Tablet / Desktop; Separate Screen on Folded/Mobile) */}
                    {selectedEmployee && (
                        <aside className="td-detail-pane" aria-label="Selected Employee Details">
                            <div className="td-detail-mobile-bar">
                                <button
                                    type="button"
                                    className="td-detail-back-btn"
                                    onClick={() => setMobileDetailOpen(false)}
                                >
                                    <ArrowLeft size={16} />
                                    <span>Back to Directory</span>
                                </button>
                            </div>

                            <div className="td-detail-hero">
                                {selectedEmployee.avatar_url ? (
                                    <img src={selectedEmployee.avatar_url} alt={selectedEmployee.name} className="td-detail-avatar-img" />
                                ) : (
                                    <div className="td-detail-avatar-circle">{getInitials(selectedEmployee.name)}</div>
                                )}
                                <div className="td-detail-hero-text">
                                    <span className={`td-role-pill ${(selectedEmployee.role || '').toLowerCase() === 'admin' ? 'admin' : 'staff'}`}>
                                        {(selectedEmployee.role || '').toLowerCase() === 'admin' ? 'ADMIN' : 'STAFF'}
                                    </span>
                                    <h2 className="td-detail-name">{selectedEmployee.name}</h2>
                                    <p className="td-detail-job">{selectedEmployee.job_role || 'Staff Member'}</p>
                                </div>
                            </div>

                            <div className="td-detail-meta-list">
                                <div className="td-detail-meta-row">
                                    <BadgeCheck size={15} />
                                    <span>ID: <strong>{selectedEmployee.employee_id || '—'}</strong></span>
                                </div>
                                <div className="td-detail-meta-row">
                                    <Briefcase size={15} />
                                    <span>Designation: <strong>{selectedEmployee.job_role || 'Staff Member'}</strong></span>
                                </div>
                                <div className="td-detail-meta-row">
                                    <Mail size={15} />
                                    <span className="truncate">{selectedEmployee.email || 'No email registered'}</span>
                                </div>
                                {selectedEmployee.phone && (
                                    <div className="td-detail-meta-row">
                                        <Phone size={15} />
                                        <span>{selectedEmployee.phone}</span>
                                    </div>
                                )}
                                {selectedEmployee.created_at && (
                                    <div className="td-detail-meta-row">
                                        <Clock size={15} />
                                        <span>Joined {new Date(selectedEmployee.created_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}</span>
                                    </div>
                                )}
                            </div>

                            <div className="td-detail-skills-card">
                                <div className="td-detail-skills-header">
                                    <span className="td-detail-skills-title">
                                        <Code size={14} />
                                        <span>Professional Skills</span>
                                    </span>
                                    <button
                                        type="button"
                                        className="td-detail-skills-manage-btn"
                                        onClick={() => navigate(`/profile/skills?employeeId=${selectedEmployee.id}`)}
                                    >
                                        Manage
                                    </button>
                                </div>
                                {getEmployeeSkills(selectedEmployee).length > 0 ? (
                                    <div className="td-detail-skills-chips">
                                        {getEmployeeSkills(selectedEmployee).map((skill) => (
                                            <span key={skill} className="td-detail-skill-chip">{skill}</span>
                                        ))}
                                    </div>
                                ) : (
                                    <p className="td-detail-skills-empty">No skills added by this employee yet.</p>
                                )}
                            </div>

                            <div className="td-detail-actions-grid">
                                <button
                                    type="button"
                                    className="td-detail-action-btn primary"
                                    onClick={() => navigate(`/admin/result/${selectedEmployee.id}`)}
                                >
                                    <TrendingUp size={16} />
                                    <span>View Attendance Stats</span>
                                </button>
                                <button
                                    type="button"
                                    className="td-detail-action-btn"
                                    onClick={() => navigate(`/admin/employee-proofs/${selectedEmployee.id}`)}
                                >
                                    <FolderLock size={16} />
                                    <span>View Profile & Proofs</span>
                                </button>
                                <button
                                    type="button"
                                    className="td-detail-action-btn"
                                    onClick={() => navigate(`/admin/edit-employee/${selectedEmployee.id}`)}
                                >
                                    <Pencil size={16} />
                                    <span>Edit Profile</span>
                                </button>
                                <button
                                    type="button"
                                    className="td-detail-action-btn"
                                    onClick={() => navigate(`/admin/broadcast?employeeId=${selectedEmployee.id}`)}
                                >
                                    <BellRing size={16} />
                                    <span>Send Announcement</span>
                                </button>
                                <button
                                    type="button"
                                    className="td-detail-action-btn danger"
                                    onClick={() => promptDelete(selectedEmployee)}
                                >
                                    <Trash2 size={16} />
                                    <span>Delete Member</span>
                                </button>
                            </div>
                        </aside>
                    )}
                </div>
            </div>
        </Layout>
    );
}
