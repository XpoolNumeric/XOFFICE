import { useState, useMemo, useEffect } from 'react';
import { 
    Home, 
    ShieldCheck, 
    Search, 
    Users, 
    CheckCircle2, 
    XCircle, 
    Lock
} from 'lucide-react';
import ToggleSwitch from './ToggleSwitch';
import { 
    getEmployeePermissions, 
    updateEmployeePermission, 
    subscribeToPermissionChanges,
    isUserAdminOrHr
} from '../services/permissionService';
import { createNotification, NOTIFICATION_TYPES } from '../services/notificationService';
import { useToast } from '../context/ToastContext';
import './WfhPermissionSection.css';

export default function WfhPermissionSection({ employees = [], onPermissionChanged }) {
    const { success, error, info } = useToast();
    const [searchQuery, setSearchQuery] = useState('');
    const [filterMode, setFilterMode] = useState('all'); // 'all' | 'wfh' | 'office'
    const [permissionsMap, setPermissionsMap] = useState({});
    const [updatingId, setUpdatingId] = useState(null);

    // Initial load and sync permissions for all employees
    useEffect(() => {
        const syncMap = {};
        employees.forEach(emp => {
            syncMap[emp.id] = getEmployeePermissions(emp);
        });
        setPermissionsMap(syncMap);

        const unsubscribe = subscribeToPermissionChanges(() => {
            const updated = {};
            employees.forEach(emp => {
                updated[emp.id] = getEmployeePermissions(emp);
            });
            setPermissionsMap(updated);
        });

        return unsubscribe;
    }, [employees]);

    // Handle Work From Home Toggle (Controls Dashboard Attendance Timer)
    const handleWfhToggle = async (emp, nextValue) => {
        if (isUserAdminOrHr(emp)) {
            info('Admins and HR members have Attendance Timer access by default.', 'Admin / HR Protected');
            return;
        }

        setUpdatingId(`${emp.id}-wfh`);
        try {
            const currentPerms = permissionsMap[emp.id] || getEmployeePermissions(emp);
            const newPerms = { 
                ...currentPerms, 
                wfh_enabled: nextValue
            };

            // Optimistic update
            setPermissionsMap(prev => ({
                ...prev,
                [emp.id]: newPerms
            }));

            const res = await updateEmployeePermission(emp.id, newPerms, emp);
            if (res.success) {
                if (nextValue) {
                    success(`Work From Home permission enabled for ${emp.name}. They now have access to the Dashboard Attendance Timer.`, 'Timer Access Granted');
                } else {
                    info(`Work From Home permission disabled for ${emp.name}. Attendance Timer removed from their view.`, 'Timer Access Revoked');
                }
                onPermissionChanged && onPermissionChanged(emp.id, newPerms);

                // Dispatch push notification to employee
                createNotification({
                    recipientUserId: emp.id,
                    type: NOTIFICATION_TYPES.WORK_FROM_HOME,
                    title: nextValue ? 'Work From Home Enabled 🏠' : 'Work From Home Updated 🏢',
                    message: nextValue 
                        ? 'Admin has granted you Work From Home permission. The attendance timer is now available on your dashboard.'
                        : 'Admin has updated your work mode to Office-only.',
                    data: { screen: '/attendance', wfh_enabled: nextValue }
                }).catch(e => console.warn('WFH notif warning:', e));
            }
        } catch (err) {
            console.error('Failed to update WFH permission:', err);
            error('Could not update WFH permission: ' + err.message, 'Update Failed');
        } finally {
            setUpdatingId(null);
        }
    };

    // Metrics
    const metrics = useMemo(() => {
        let totalEmployees = employees.length;
        let wfhGranted = 0;

        employees.forEach(emp => {
            const p = permissionsMap[emp.id] || getEmployeePermissions(emp);
            if (p.wfh_enabled || isUserAdminOrHr(emp)) wfhGranted++;
        });

        return { 
            totalEmployees, 
            wfhGranted,
            officeOnly: Math.max(0, totalEmployees - wfhGranted)
        };
    }, [employees, permissionsMap]);

    // Filter & Search
    const filteredEmployees = useMemo(() => {
        return employees.filter(emp => {
            const q = searchQuery.toLowerCase().trim();
            const matchesQuery = !q || 
                (emp.name && emp.name.toLowerCase().includes(q)) ||
                (emp.employee_id && emp.employee_id.toLowerCase().includes(q)) ||
                (emp.job_role && emp.job_role.toLowerCase().includes(q));

            if (!matchesQuery) return false;

            const p = permissionsMap[emp.id] || getEmployeePermissions(emp);
            const isWfh = p.wfh_enabled || isUserAdminOrHr(emp);

            if (filterMode === 'wfh') return isWfh;
            if (filterMode === 'office') return !isWfh;

            return true;
        });
    }, [employees, permissionsMap, searchQuery, filterMode]);

    return (
        <div className="wfh-permissions-section glass-card" id="wfh-permissions-section">
            {/* Section Header */}
            <div className="wfh-section-header">
                <div className="wfh-header-title-box">
                    <div className="wfh-icon-badge" aria-hidden="true">
                        <Home size={20} strokeWidth={2.2} className="wfh-home-icon" />
                    </div>
                    <h2 className="wfh-section-title">Work From Home Permissions</h2>
                </div>

                {/* Status & Stat Counters */}
                <div className="wfh-stats-strip">
                    <span className="wfh-security-badge">
                        <ShieldCheck size={14} className="wfh-shield-icon" />
                        Admin &amp; HR Controlled
                    </span>
                    <div className="wfh-stat-pill">
                        <span className="stat-label">WFH Timer Active:</span>
                        <span className="stat-value text-emerald-600 font-bold">{metrics.wfhGranted} / {metrics.totalEmployees}</span>
                    </div>
                </div>
            </div>

            {/* Filter and Search Controls */}
            <div className="wfh-toolbar">
                <div className="wfh-search-box">
                    <Search size={16} className="wfh-search-icon" />
                    <input 
                        type="text"
                        placeholder="Search employee by name, ID or role..."
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        className="wfh-search-input"
                    />
                    {searchQuery && (
                        <button 
                            type="button" 
                            onClick={() => setSearchQuery('')}
                            className="wfh-clear-search"
                        >
                            ✕
                        </button>
                    )}
                </div>

                <div className="wfh-filter-tabs">
                    <button 
                        type="button" 
                        className={`wfh-tab-btn ${filterMode === 'all' ? 'active' : ''}`}
                        onClick={() => setFilterMode('all')}
                    >
                        All Staff ({employees.length})
                    </button>
                    <button 
                        type="button" 
                        className={`wfh-tab-btn ${filterMode === 'wfh' ? 'active' : ''}`}
                        onClick={() => setFilterMode('wfh')}
                    >
                        <Home className="h-3.5 w-3.5" />
                        WFH Timer Active ({metrics.wfhGranted})
                    </button>
                    <button 
                        type="button" 
                        className={`wfh-tab-btn ${filterMode === 'office' ? 'active' : ''}`}
                        onClick={() => setFilterMode('office')}
                    >
                        Office Scanner Only ({metrics.officeOnly})
                    </button>
                </div>
            </div>

            {/* Employees Permission Table */}
            <div className="wfh-table-container">
                <table className="wfh-table">
                    <thead>
                        <tr>
                            <th className="wfh-th">Employee</th>
                            <th className="wfh-th">Role / Code</th>
                            <th className="wfh-th text-center">Work From Home (Timer Access)</th>
                            <th className="wfh-th text-right">Access Status</th>
                        </tr>
                    </thead>
                    <tbody>
                        {filteredEmployees.length === 0 ? (
                            <tr>
                                <td colSpan="4" className="wfh-empty-state">
                                    <Users className="h-8 w-8 text-muted-foreground opacity-40 mb-2" />
                                    <p className="font-semibold text-foreground">No employees match this filter</p>
                                    <p className="text-xs text-muted-foreground">Try clearing your search query or switching tabs</p>
                                </td>
                            </tr>
                        ) : (
                            filteredEmployees.map((emp) => {
                                const perms = permissionsMap[emp.id] || getEmployeePermissions(emp);
                                const isPrivileged = isUserAdminOrHr(emp);
                                const isWfhEnabled = isPrivileged ? true : perms.wfh_enabled;

                                return (
                                    <tr key={emp.id} className={`wfh-tr ${isPrivileged ? 'admin-row' : ''}`}>
                                        {/* Employee identity */}
                                        <td className="wfh-td">
                                            <div className="wfh-emp-info">
                                                <div className="wfh-emp-avatar">
                                                    {emp.avatar_url ? (
                                                        <img src={emp.avatar_url} alt={emp.name} className="avatar-img" />
                                                    ) : (
                                                        <span>{emp.name ? emp.name.charAt(0).toUpperCase() : 'E'}</span>
                                                    )}
                                                </div>
                                                <div>
                                                    <div className="wfh-emp-name-row">
                                                        <span className="wfh-emp-name">{emp.name}</span>
                                                        {isPrivileged && (
                                                            <span className="wfh-admin-tag">
                                                                <Lock className="h-2.5 w-2.5" />
                                                                {emp.role === 'admin' ? 'Admin' : 'HR'}
                                                            </span>
                                                        )}
                                                    </div>
                                                    <span className="wfh-emp-email">{emp.email || 'No email registered'}</span>
                                                </div>
                                            </div>
                                        </td>

                                        {/* Employee ID & Department */}
                                        <td className="wfh-td">
                                            <div className="wfh-emp-badge-col">
                                                <span className="wfh-code-badge">{emp.employee_id}</span>
                                                <span className="wfh-job-title">{emp.job_role || 'Staff Member'}</span>
                                            </div>
                                        </td>

                                        {/* Work From Home ON/OFF Toggle */}
                                        <td className="wfh-td text-center">
                                            <div className="wfh-switch-cell">
                                                <ToggleSwitch 
                                                    checked={isWfhEnabled}
                                                    onChange={(val) => handleWfhToggle(emp, val)}
                                                    disabled={isPrivileged || updatingId === `${emp.id}-wfh`}
                                                    colorScheme="emerald"
                                                    onLabel="ENABLED"
                                                    offLabel="DISABLED"
                                                    ariaLabel={`Toggle Work From Home for ${emp.name}`}
                                                />
                                            </div>
                                        </td>

                                        {/* Overall Status Badge */}
                                        <td className="wfh-td text-right">
                                            {isPrivileged ? (
                                                <span className="status-chip chip-admin">
                                                    <ShieldCheck className="h-3 w-3" />
                                                    Admin / HR Full Access
                                                </span>
                                            ) : isWfhEnabled ? (
                                                <span className="status-chip chip-full">
                                                    <CheckCircle2 className="h-3 w-3" />
                                                    WFH Timer Active
                                                </span>
                                            ) : (
                                                <span className="status-chip chip-restricted">
                                                    <XCircle className="h-3 w-3" />
                                                    Office Scanner Only
                                                </span>
                                            )}
                                        </td>
                                    </tr>
                                );
                            })
                        )}
                    </tbody>
                </table>
            </div>
        </div>
    );
}
