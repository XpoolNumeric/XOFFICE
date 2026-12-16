import React, { useState, useMemo } from 'react';
import { Search, X, Check, Users, UserPlus, RefreshCw } from 'lucide-react';

export default function AddGroupMembersModal({
    group,
    members = [],
    onlineUserIds = new Set(),
    onAddMembers,
    onClose
}) {
    const [search, setSearch] = useState('');
    const [selectedIds, setSelectedIds] = useState(new Set());
    const [submitting, setSubmitting] = useState(false);

    // Current group member IDs (as string)
    const existingMemberIds = useMemo(() => {
        return (group?.members || []).map(String);
    }, [group?.members]);

    // Available employees to add (excluding current members)
    const availableEmployees = useMemo(() => {
        return members.filter(m => {
            const idStr = String(m.id);
            const empIdStr = m.employee_id ? String(m.employee_id) : '';
            return !existingMemberIds.includes(idStr) && !existingMemberIds.includes(empIdStr);
        });
    }, [members, existingMemberIds]);

    // Filter by search query
    const filteredEmployees = useMemo(() => {
        if (!search.trim()) return availableEmployees;
        const q = search.toLowerCase();
        return availableEmployees.filter(m => 
            (m.name && m.name.toLowerCase().includes(q)) ||
            (m.job_role && m.job_role.toLowerCase().includes(q)) ||
            (m.employee_id && m.employee_id.toLowerCase().includes(q))
        );
    }, [availableEmployees, search]);

    const handleToggleSelect = (empId) => {
        setSelectedIds(prev => {
            const next = new Set(prev);
            if (next.has(empId)) next.delete(empId);
            else next.add(empId);
            return next;
        });
    };

    const handleSelectAllMatching = () => {
        if (selectedIds.size === filteredEmployees.length) {
            setSelectedIds(new Set());
        } else {
            setSelectedIds(new Set(filteredEmployees.map(e => e.id)));
        }
    };

    const handleSubmit = async (e) => {
        e.preventDefault();
        if (selectedIds.size === 0 || submitting) return;
        setSubmitting(true);
        try {
            await onAddMembers(group.id, Array.from(selectedIds));
            onClose();
        } catch (err) {
            console.error('Failed to add members:', err);
        } finally {
            setSubmitting(false);
        }
    };

    return (
        <div className="wa-modal-overlay" onClick={onClose}>
            <div className="wa-modal-box wa-add-members-modal" onClick={(e) => e.stopPropagation()}>
                {/* Header */}
                <div className="wa-modal-header">
                    <div className="wa-modal-title-wrap">
                        <h3>Add Members</h3>
                        <span>Add colleagues to "{group?.name}"</span>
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

                {/* Search Bar */}
                <div className="wa-modal-search-bar">
                    <Search size={16} className="text-muted" />
                    <input 
                        type="text" 
                        placeholder="Search employees by name, role, or ID..."
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                        autoFocus
                    />
                    {search && (
                        <button type="button" onClick={() => setSearch('')} className="wa-search-clear">
                            <X size={14} />
                        </button>
                    )}
                </div>

                {/* Select All Bar if matches available */}
                {filteredEmployees.length > 0 && (
                    <div className="wa-add-members-toolbar">
                        <span className="wa-available-count">
                            {filteredEmployees.length} employee{filteredEmployees.length !== 1 ? 's' : ''} available
                        </span>
                        <button 
                            type="button" 
                            className="wa-select-all-btn"
                            onClick={handleSelectAllMatching}
                        >
                            {selectedIds.size === filteredEmployees.length ? 'Deselect All' : 'Select All'}
                        </button>
                    </div>
                )}

                {/* Employee Checklist */}
                <div className="wa-modal-scroll-list">
                    {filteredEmployees.length === 0 ? (
                        <div className="wa-no-results-box">
                            <Users size={32} className="text-muted mb-2" />
                            <p>
                                {search 
                                    ? `No available employees matched "${search}"` 
                                    : 'All company employees are already in this group!'}
                            </p>
                        </div>
                    ) : (
                        filteredEmployees.map(emp => {
                            const isSelected = selectedIds.has(emp.id);
                            const isOnline = onlineUserIds.has(String(emp.id));

                            return (
                                <div 
                                    key={emp.id} 
                                    className={`wa-member-select-row ${isSelected ? 'selected' : ''}`}
                                    onClick={() => handleToggleSelect(emp.id)}
                                >
                                    {/* Checkbox */}
                                    <div className={`wa-checkbox-square ${isSelected ? 'checked' : ''}`}>
                                        {isSelected && <Check size={13} />}
                                    </div>

                                    {/* Avatar */}
                                    <div className="wa-contact-avatar-wrap">
                                        {emp.avatar_url ? (
                                            <img src={emp.avatar_url} alt={emp.name} className="wa-contact-avatar-img" />
                                        ) : (
                                            <div className="wa-contact-avatar-placeholder">
                                                {emp.name?.charAt(0) || 'U'}
                                            </div>
                                        )}
                                        {isOnline && (
                                            <span className="wa-contact-online-dot" title="Online" />
                                        )}
                                    </div>

                                    {/* Meta */}
                                    <div className="wa-contact-details">
                                        <div className="wa-contact-top">
                                            <span className="wa-contact-name">{emp.name}</span>
                                            {emp.role === 'admin' && (
                                                <span className="wa-role-pill admin">Admin</span>
                                            )}
                                        </div>
                                        <span className="wa-contact-role">
                                            {emp.job_role || 'Staff'} {emp.employee_id ? `• ${emp.employee_id}` : ''}
                                        </span>
                                    </div>
                                </div>
                            );
                        })
                    )}
                </div>

                {/* Footer Actions */}
                <div className="wa-modal-footer wa-add-members-footer">
                    <div className="wa-selected-counter">
                        {selectedIds.size > 0 ? (
                            <span className="text-emerald-400 font-semibold">{selectedIds.size} selected</span>
                        ) : (
                            <span className="text-muted">Select members to add</span>
                        )}
                    </div>
                    <div className="wa-footer-btn-group">
                        <button 
                            type="button" 
                            onClick={onClose} 
                            className="btn-cancel"
                            disabled={submitting}
                        >
                            Cancel
                        </button>
                        <button 
                            type="button" 
                            onClick={handleSubmit} 
                            disabled={selectedIds.size === 0 || submitting}
                            className="btn-confirm"
                        >
                            {submitting ? (
                                <><RefreshCw size={14} className="animate-spin mr-1" /> Adding...</>
                            ) : (
                                <><UserPlus size={14} className="mr-1" /> Add Selected ({selectedIds.size})</>
                            )}
                        </button>
                    </div>
                </div>
            </div>
        </div>
    );
}
