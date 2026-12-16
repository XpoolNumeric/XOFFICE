import React, { useMemo, useState } from 'react';
import { Search, X, Users, MessageSquare, ChevronRight, Shield } from 'lucide-react';

export default function NewChatModal({
    members = [],
    currentUser,
    onlineUserIds = new Set(),
    onSelectEmployee,
    onOpenCreateGroup,
    isAdmin,
    onClose
}) {
    const [search, setSearch] = useState('');
    const [activeFilter, setActiveFilter] = useState('all'); // 'all' | 'online' | 'admins' | role string

    const otherMembers = useMemo(() => {
        return (members || []).filter((m) => {
            if (!m?.id) return false;
            if (m.id === currentUser?.id || (currentUser?.employee_id && m.employee_id === currentUser?.employee_id)) {
                return false;
            }
            return true;
        });
    }, [members, currentUser?.id, currentUser?.employee_id]);

    const filterChips = useMemo(() => {
        const onlineCount = otherMembers.filter((m) => onlineUserIds.has(String(m.id))).length;
        const adminCount = otherMembers.filter((m) => String(m.role || '').toLowerCase() === 'admin').length;
        const chips = [
            { id: 'all', label: 'All', count: otherMembers.length },
        ];
        if (onlineCount > 0) {
            chips.push({ id: 'online', label: 'Online', count: onlineCount });
        }
        if (adminCount > 0) {
            chips.push({ id: 'admins', label: 'Admins', count: adminCount });
        }

        const roleCounts = new Map();
        otherMembers.forEach((m) => {
            const r = (m.job_role || '').trim();
            if (r) roleCounts.set(r, (roleCounts.get(r) || 0) + 1);
        });
        Array.from(roleCounts.entries()).forEach(([roleName, count]) => {
            chips.push({ id: `role:${roleName.toLowerCase()}`, label: roleName, count });
        });

        return chips;
    }, [otherMembers, onlineUserIds]);

    const filteredMembers = useMemo(() => {
        const q = search.toLowerCase().trim();
        return otherMembers.filter((m) => {
            if (activeFilter === 'online' && !onlineUserIds.has(String(m.id))) {
                return false;
            }
            if (activeFilter === 'admins' && String(m.role || '').toLowerCase() !== 'admin') {
                return false;
            }
            if (activeFilter.startsWith('role:')) {
                const wantedRole = activeFilter.slice(5);
                if ((m.job_role || '').trim().toLowerCase() !== wantedRole) return false;
            }

            if (!q) return true;
            return (
                (m.name && m.name.toLowerCase().includes(q)) ||
                (m.job_role && m.job_role.toLowerCase().includes(q)) ||
                (m.role && m.role.toLowerCase().includes(q)) ||
                (m.employee_id && m.employee_id.toLowerCase().includes(q))
            );
        });
    }, [otherMembers, activeFilter, onlineUserIds, search]);

    return (
        <div className="wa-modal-overlay" onClick={onClose}>
            <div className="wa-modal-box wa-new-chat-modal" onClick={(e) => e.stopPropagation()}>
                {/* Header */}
                <div className="wa-modal-header">
                    <div className="wa-modal-header-left">
                        <div className="wa-modal-header-icon">
                            <MessageSquare size={18} />
                        </div>
                        <div className="wa-modal-title-wrap">
                            <h3>New Chat</h3>
                            <span>Select a team member to start messaging</span>
                        </div>
                    </div>
                    <button
                        type="button"
                        onClick={onClose}
                        className="wa-modal-close"
                        aria-label="Close"
                    >
                        <X size={18} />
                    </button>
                </div>

                {/* Search & Quick Filters */}
                <div className="wa-modal-search-outer">
                    <div className="wa-modal-search-pill">
                        <Search size={16} className="wa-search-bar-icon" />
                        <input
                            type="text"
                            placeholder="Search by name, role, or ID..."
                            value={search}
                            onChange={(e) => setSearch(e.target.value)}
                            aria-label="Search contacts"
                        />
                        {search && (
                            <button
                                type="button"
                                onClick={() => setSearch('')}
                                className="wa-search-clear"
                                aria-label="Clear search"
                            >
                                <X size={14} />
                            </button>
                        )}
                    </div>

                    {filterChips.length > 1 && (
                        <div className="wa-modal-role-pills wa-new-chat-pills">
                            {filterChips.map((chip) => (
                                <button
                                    key={chip.id}
                                    type="button"
                                    className={`wa-role-pill-btn ${activeFilter === chip.id ? 'active' : ''}`}
                                    onClick={() => setActiveFilter(chip.id)}
                                >
                                    <span>{chip.label}</span>
                                    <span className="wa-pill-count">{chip.count}</span>
                                </button>
                            ))}
                        </div>
                    )}
                </div>

                {/* Body List */}
                <div className="wa-modal-scroll-list">
                    {/* Top Shortcut: New Group */}
                    {isAdmin && (
                        <div className="wa-new-chat-action-wrap">
                            <button
                                type="button"
                                className="wa-new-chat-action-row"
                                onClick={() => {
                                    onClose();
                                    onOpenCreateGroup();
                                }}
                            >
                                <div className="wa-action-icon-circle">
                                    <Users size={19} />
                                </div>
                                <div className="wa-action-text">
                                    <span className="wa-action-title">Create New Group</span>
                                    <span className="wa-action-desc">Collaborate with multiple team members</span>
                                </div>
                                <ChevronRight size={17} className="wa-action-chevron" />
                            </button>
                        </div>
                    )}

                    <div className="wa-modal-section-label">
                        <span>CONTACTS ON XPOOL ({filteredMembers.length})</span>
                        {(activeFilter !== 'all' || search.trim()) && (
                            <button
                                type="button"
                                className="wa-reset-inline-btn"
                                onClick={() => {
                                    setActiveFilter('all');
                                    setSearch('');
                                }}
                            >
                                Show All
                            </button>
                        )}
                    </div>

                    {filteredMembers.length === 0 ? (
                        <div className="wa-no-results-box">
                            <MessageSquare size={32} className="text-muted mb-2" style={{ opacity: 0.4 }} />
                            <p>No team members found matching {search ? `"${search}"` : 'this filter'}</p>
                            {(activeFilter !== 'all' || search.trim()) && (
                                <button
                                    type="button"
                                    className="wa-reset-role-filter-btn"
                                    onClick={() => {
                                        setActiveFilter('all');
                                        setSearch('');
                                    }}
                                >
                                    Reset Filters
                                </button>
                            )}
                        </div>
                    ) : (
                        filteredMembers.map((emp) => {
                            const isOnline = onlineUserIds.has(String(emp.id));
                            const isEmpAdmin = String(emp.role || '').toLowerCase() === 'admin';

                            return (
                                <button
                                    key={emp.id}
                                    type="button"
                                    className="wa-contact-select-row"
                                    onClick={() => {
                                        onSelectEmployee(emp);
                                        onClose();
                                    }}
                                >
                                    <div className="wa-contact-avatar-wrap">
                                        {emp.avatar_url ? (
                                            <img src={emp.avatar_url} alt={emp.name} className="wa-contact-avatar-img" />
                                        ) : (
                                            <div className="wa-contact-avatar-placeholder">
                                                {emp.name?.charAt(0)?.toUpperCase() || 'U'}
                                            </div>
                                        )}
                                        {isOnline && (
                                            <span className="wa-contact-online-dot" title="Online" />
                                        )}
                                    </div>

                                    <div className="wa-contact-details">
                                        <div className="wa-contact-top">
                                            <span className="wa-contact-name">{emp.name}</span>
                                            {isEmpAdmin && (
                                                <span className="wa-role-pill admin">
                                                    <Shield size={10} />
                                                    Admin
                                                </span>
                                            )}
                                            {isOnline && (
                                                <span className="wa-contact-online-badge">Online</span>
                                            )}
                                        </div>
                                        <span className="wa-contact-role">
                                            {emp.job_role || 'Staff'} {emp.employee_id ? `• ${emp.employee_id}` : ''}
                                        </span>
                                    </div>

                                    <ChevronRight size={16} className="wa-contact-row-arrow" />
                                </button>
                            );
                        })
                    )}
                </div>
            </div>
        </div>
    );
}
