import { useEffect, useState, useMemo, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import {
    Calendar,
    Search,
    Users,
    FileCheck,
    FolderLock,
    ChevronRight,
    SlidersHorizontal,
    Check,
    Mail,
    Briefcase,
    ShieldCheck,
    UploadCloud,
} from 'lucide-react';
import Layout from '../components/Layout';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { fetchEmployeesDirectory } from '../services/employeeDirectoryService';
import { fetchEmployeeProofCounts } from '../services/proofService';
import './AdminEmployeeProofs.css';

const getInitials = (name) => {
    if (!name) return 'EMP';
    const parts = name.trim().split(/\s+/);
    if (parts.length >= 2) {
        return (parts[0][0] + parts[1][0]).toUpperCase();
    }
    return name.slice(0, 2).toUpperCase();
};

export default function AdminEmployeeProofs() {
    const { user } = useAuth();
    const { error: toastError } = useToast();
    const navigate = useNavigate();

    const [employees, setEmployees] = useState([]);
    const [proofCounts, setProofCounts] = useState({});
    const [loading, setLoading] = useState(true);
    const [loadingCounts, setLoadingCounts] = useState(false);

    const [searchQuery, setSearchQuery] = useState('');
    const [activeFilter, setActiveFilter] = useState('all'); // 'all' | 'has_proof' | 'no_proof' | 'admins' | 'staff'
    const [sortBy, setSortBy] = useState('name_asc'); // 'name_asc' | 'most_proofs' | 'newest'
    const [showSortMenu, setShowSortMenu] = useState(false);

    const isAdmin = (user?.role || '').toLowerCase() === 'admin';

    const fetchAllEmployeesAndProofCounts = useCallback(async () => {
        try {
            setLoading(true);
            const empList = await fetchEmployeesDirectory();
            setEmployees(empList);
            setLoading(false);

            if (empList.length > 0) {
                setLoadingCounts(true);
                const counts = await fetchEmployeeProofCounts(empList.map((e) => e.id));
                setProofCounts(counts);
            }
        } catch (err) {
            console.error('Error loading employee proofs directory:', err);
            toastError(err.message || 'Failed to load employee directory', 'Load Error');
            setLoading(false);
        } finally {
            setLoadingCounts(false);
        }
    }, [toastError]);

    useEffect(() => {
        if (!user) return;
        if (!isAdmin) {
            navigate('/', { replace: true });
            return;
        }
        fetchAllEmployeesAndProofCounts();
    }, [user, isAdmin, navigate, fetchAllEmployeesAndProofCounts]);

    const todayFormatted = useMemo(() => {
        const d = new Date();
        const weekday = d.toLocaleDateString('en-US', { weekday: 'short' }).toUpperCase();
        const day = d.getDate();
        const month = d.toLocaleDateString('en-US', { month: 'short' }).toUpperCase();
        return `${weekday}, ${day} ${month}`;
    }, []);

    const summaryStats = useMemo(() => {
        const totalEmployees = employees.length;
        let withProofs = 0;
        let totalFiles = 0;

        employees.forEach((emp) => {
            const count = proofCounts[emp.id] || 0;
            if (count > 0) withProofs += 1;
            totalFiles += count;
        });

        return { totalEmployees, withProofs, totalFiles };
    }, [employees, proofCounts]);

    const filteredEmployees = useMemo(() => {
        let list = [...employees];

        if (searchQuery.trim()) {
            const q = searchQuery.toLowerCase();
            list = list.filter(
                (e) =>
                    (e.name && e.name.toLowerCase().includes(q)) ||
                    (e.employee_id && e.employee_id.toLowerCase().includes(q)) ||
                    (e.job_role && e.job_role.toLowerCase().includes(q)) ||
                    (e.email && e.email.toLowerCase().includes(q))
            );
        }

        if (activeFilter === 'has_proof') {
            list = list.filter((e) => (proofCounts[e.id] || 0) > 0);
        } else if (activeFilter === 'no_proof') {
            list = list.filter((e) => (proofCounts[e.id] || 0) === 0);
        } else if (activeFilter === 'admins') {
            list = list.filter((e) => (e.role || '').toLowerCase() === 'admin');
        } else if (activeFilter === 'staff') {
            list = list.filter((e) => (e.role || '').toLowerCase() !== 'admin');
        }

        if (sortBy === 'most_proofs') {
            list.sort((a, b) => (proofCounts[b.id] || 0) - (proofCounts[a.id] || 0));
        } else if (sortBy === 'newest') {
            list.sort((a, b) => new Date(b.created_at || 0) - new Date(a.created_at || 0));
        } else {
            list.sort((a, b) => (a.name || '').localeCompare(b.name || ''));
        }

        return list;
    }, [employees, proofCounts, searchQuery, activeFilter, sortBy]);

    if (!user || !isAdmin) return null;

    const filterTabs = [
        { id: 'all', label: `All (${employees.length})` },
        { id: 'has_proof', label: `With Proofs (${summaryStats.withProofs})` },
        { id: 'no_proof', label: `No Proofs (${Math.max(0, employees.length - summaryStats.withProofs)})` },
        { id: 'staff', label: 'Staff' },
        { id: 'admins', label: 'Admins' },
    ];

    return (
        <Layout>
            <div className="ep-page-container animate-fade-in">
                {/* 1. TOP STATUS ROW */}
                <div className="ep-top-badges-row">
                    <div className="ep-status-badge">
                        <span className="ep-live-dot"></span>
                        <span>PROOF VAULT LIVE</span>
                    </div>
                    <div className="ep-date-badge">
                        <Calendar size={13} />
                        <span>{todayFormatted}</span>
                    </div>
                </div>

                {/* 2. TITLE HEADER */}
                <div className="ep-header-row">
                    <div className="ep-header-info">
                        <div className="ep-title-wrap">
                            <span className="ep-header-icon">
                                <ShieldCheck size={20} />
                            </span>
                            <div>
                                <h1 className="ep-main-title">Employees Proof</h1>
                                <p className="ep-subtitle">
                                    Tap any employee profile to inspect details and upload or manage their proof documents
                                </p>
                            </div>
                        </div>
                    </div>
                </div>

                {/* 3. SUMMARY METRIC CARDS */}
                <div className="ep-stats-row">
                    <div className="ep-stat-card">
                        <span className="ep-stat-label">ALL PROFILES</span>
                        <span className="ep-stat-value">{summaryStats.totalEmployees}</span>
                    </div>
                    <div className="ep-stat-card highlight">
                        <span className="ep-stat-label amber">WITH PROOFS</span>
                        <span className="ep-stat-value amber">
                            {loadingCounts ? '...' : summaryStats.withProofs}
                        </span>
                    </div>
                    <div className="ep-stat-card">
                        <span className="ep-stat-label">TOTAL DOCUMENTS</span>
                        <span className="ep-stat-value">
                            {loadingCounts ? '...' : summaryStats.totalFiles}
                        </span>
                    </div>
                </div>

                {/* 4. SEARCH & SORT */}
                <div className="ep-controls-wrap">
                    <div className="ep-search-box">
                        <Search size={16} className="ep-search-icon" />
                        <input
                            type="text"
                            placeholder="Search employee by name, ID, role, email..."
                            value={searchQuery}
                            onChange={(e) => setSearchQuery(e.target.value)}
                            className="ep-search-input"
                            aria-label="Search employee profiles"
                        />
                        <button
                            type="button"
                            className="ep-sort-toggle-btn"
                            onClick={() => setShowSortMenu((prev) => !prev)}
                            title="Sort employees"
                            aria-label="Sort employees"
                        >
                            <SlidersHorizontal size={15} />
                        </button>
                    </div>

                    {showSortMenu && (
                        <div className="ep-sort-dropdown">
                            {[
                                { id: 'name_asc', label: 'Name (A - Z)' },
                                { id: 'most_proofs', label: 'Most Proof Files' },
                                { id: 'newest', label: 'Recently Added' },
                            ].map((opt) => (
                                <button
                                    key={opt.id}
                                    type="button"
                                    className={`ep-sort-option ${sortBy === opt.id ? 'selected' : ''}`}
                                    onClick={() => {
                                        setSortBy(opt.id);
                                        setShowSortMenu(false);
                                    }}
                                >
                                    <span>{opt.label}</span>
                                    {sortBy === opt.id && <Check size={14} className="text-amber-500" />}
                                </button>
                            ))}
                        </div>
                    )}
                </div>

                {/* 5. FILTER TABS */}
                <div className="ep-tabs-row" role="tablist" aria-label="Employee proof filters">
                    {filterTabs.map((tab) => (
                        <button
                            key={tab.id}
                            type="button"
                            role="tab"
                            aria-selected={activeFilter === tab.id}
                            className={`ep-tab-pill ${activeFilter === tab.id ? 'active' : ''}`}
                            onClick={() => setActiveFilter(tab.id)}
                        >
                            {tab.label}
                        </button>
                    ))}
                </div>

                {/* 6. EMPLOYEE PROFILES GRID */}
                {loading ? (
                    <div className="ep-state-box">
                        <div className="ep-spinner"></div>
                        <p className="ep-state-title">Loading employee profiles...</p>
                        <span className="ep-state-sub">Fetching team directory and proof records</span>
                    </div>
                ) : filteredEmployees.length === 0 ? (
                    <div className="ep-state-box">
                        <Users size={38} className="text-slate-400" />
                        <p className="ep-state-title">No matching employee profiles</p>
                        <span className="ep-state-sub">Try clearing your search filter or switching tabs.</span>
                    </div>
                ) : (
                    <div className="ep-profiles-grid">
                        {filteredEmployees.map((emp) => {
                            const empIsAdmin = (emp.role || '').toLowerCase() === 'admin';
                            const docCount = proofCounts[emp.id] ?? 0;
                            const hasDocs = docCount > 0;

                            return (
                                <div
                                    key={emp.id}
                                    className={`ep-profile-card ${empIsAdmin ? 'is-admin' : ''}`}
                                    onClick={() => navigate(`/admin/employee-proofs/${emp.id}`)}
                                    role="button"
                                    tabIndex={0}
                                    onKeyDown={(e) => {
                                        if (e.key === 'Enter' || e.key === ' ') {
                                            e.preventDefault();
                                            navigate(`/admin/employee-proofs/${emp.id}`);
                                        }
                                    }}
                                >
                                    <div className="ep-card-top">
                                        <div className="ep-avatar-wrap">
                                            {emp.avatar_url ? (
                                                <img
                                                    src={emp.avatar_url}
                                                    alt={emp.name}
                                                    className="ep-avatar-img"
                                                />
                                            ) : (
                                                <div className="ep-avatar-initials">
                                                    {getInitials(emp.name)}
                                                </div>
                                            )}
                                        </div>

                                        <div className="ep-card-identity">
                                            <div className="ep-name-role-row">
                                                <h2 className="ep-emp-name">{emp.name || 'Employee'}</h2>
                                                <span className={`ep-role-badge ${empIsAdmin ? 'admin' : 'staff'}`}>
                                                    {empIsAdmin ? 'ADMIN' : 'STAFF'}
                                                </span>
                                            </div>
                                            <p className="ep-emp-job">
                                                <Briefcase size={12} />
                                                <span>{emp.job_role || 'Staff Member'}</span>
                                            </p>
                                            <p className="ep-emp-email">
                                                <Mail size={12} />
                                                <span>{emp.email || 'No email registered'}</span>
                                            </p>
                                        </div>
                                    </div>

                                    <div className="ep-card-meta-row">
                                        <span className="ep-id-pill">{emp.employee_id || '—'}</span>
                                        <span className={`ep-proof-pill ${hasDocs ? 'has-docs' : 'empty-docs'}`}>
                                            {hasDocs ? <FileCheck size={13} /> : <FolderLock size={13} />}
                                            <span>
                                                {loadingCounts
                                                    ? 'Checking...'
                                                    : hasDocs
                                                        ? `${docCount} ${docCount === 1 ? 'Proof' : 'Proofs'}`
                                                        : 'No Proofs Yet'}
                                            </span>
                                        </span>
                                    </div>

                                    <div className="ep-card-footer">
                                        <span className="ep-visit-label">
                                            <UploadCloud size={14} />
                                            <span>Open Profile &amp; Upload Proof</span>
                                        </span>
                                        <ChevronRight size={16} className="ep-visit-arrow" />
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                )}
            </div>
        </Layout>
    );
}
