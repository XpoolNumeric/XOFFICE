import React, { useState, useMemo, useEffect } from 'react';
import { 
    X, ArrowLeft, FileText, Image as ImageIcon, Star, Users, UserPlus, 
    Trash2, Download, ExternalLink, Loader2, Shield, Hash, MessageSquare, Search, 
    MessageCircle, MoreVertical, AlertTriangle, Check, UserCheck, Calendar, Info, Play, Video
} from 'lucide-react';
import { formatBytes } from '../../services/chat/chatService';
import { useDocDownload } from '../../utils/fileDownloadManager';

export default function ChatRightPanel({
    activeConversation,
    messages = [],
    members = [],
    currentUser,
    currentUserId,
    isAdmin, // system admin
    onlineUserIds = new Set(),
    onClose,
    onOpenAddMembers,
    onRemoveMember,
    onDeleteGroup,
    onJumpToMessage,
    onOpenMediaLightbox,
    onOpenDirectChat
}) {
    const [activeTab, setActiveTab] = useState('media'); // Auto-open Media tab on profile inspection
    const [memberSearch, setMemberSearch] = useState('');
    const [activeMemberMenuId, setActiveMemberMenuId] = useState(null);

    // Modals
    const [memberToRemove, setMemberToRemove] = useState(null);
    const [showDeleteModal, setShowDeleteModal] = useState(false);
    const [deleteConfirmText, setDeleteConfirmText] = useState('');
    const [isDeleting, setIsDeleting] = useState(false);

    useEffect(() => {
        setActiveTab('media');
    }, [activeConversation?.id]);

    const isGroup = activeConversation?.type === 'group';
    const isDirect = activeConversation?.type === 'direct';

    // Determine if the current user is Group Admin for this specific group
    const isGroupAdmin = useMemo(() => {
        if (!isGroup) return false;
        // Group creator or system administrator
        const isCreator = String(activeConversation?.created_by) === String(currentUserId);
        return isCreator || isAdmin;
    }, [isGroup, activeConversation?.created_by, currentUserId, isAdmin]);

    // Extract shared media (images + videos, including multi-photo attachments)
    const sharedMedia = useMemo(() => {
        const items = [];
        for (const m of messages) {
            const p = m.parsedContent || {};
            if (p.is_deleted_everyone) continue;
            if (p.type !== 'image' && p.type !== 'video') continue;

            const attachments = Array.isArray(p.attachments) && p.attachments.length > 0
                ? p.attachments
                : p.file_url
                    ? [{ url: p.file_url, mimeType: p.mime_type }]
                    : [];

            attachments.forEach((att, idx) => {
                const mediaUrl = att?.url || att?.file_url || p.file_url;
                if (!mediaUrl) return;
                const mime = String(att?.mimeType || att?.mime_type || p.mime_type || '').toLowerCase();
                const isVid = p.type === 'video' || mime.startsWith('video/');
                items.push({
                    ...m,
                    mediaKey: `${m.id}_${idx}`,
                    mediaUrl,
                    isVideo: isVid,
                    mediaCaption: p.caption || p.text || '',
                });
            });
        }
        return items;
    }, [messages]);

    // Extract shared documents
    const sharedDocs = useMemo(() => {
        return messages.filter(m => {
            const p = m.parsedContent || {};
            return p.type === 'document' && p.file_url && !p.is_deleted_everyone;
        });
    }, [messages]);

    // Group participants list
    const participantIds = useMemo(() => {
        return (activeConversation?.members || []).map(String);
    }, [activeConversation?.members]);

    const groupMembers = useMemo(() => {
        return members.filter(m => 
            participantIds.includes(String(m.id)) || 
            (m.employee_id && participantIds.includes(String(m.employee_id)))
        );
    }, [members, participantIds]);

    // Count online participants
    const onlineParticipantsCount = useMemo(() => {
        return groupMembers.filter(m => onlineUserIds.has(String(m.id))).length;
    }, [groupMembers, onlineUserIds]);

    // Filter members by real-time search
    const filteredGroupMembers = useMemo(() => {
        if (!memberSearch.trim()) return groupMembers;
        const q = memberSearch.toLowerCase();
        return groupMembers.filter(m => 
            (m.name && m.name.toLowerCase().includes(q)) ||
            (m.job_role && m.job_role.toLowerCase().includes(q)) ||
            (m.employee_id && m.employee_id.toLowerCase().includes(q))
        );
    }, [groupMembers, memberSearch]);

    // Formatted created date
    const createdDateFormatted = useMemo(() => {
        if (!activeConversation?.created_at) return 'Recently';
        try {
            return new Date(activeConversation.created_at).toLocaleDateString('en-GB', {
                day: 'numeric',
                month: 'short',
                year: 'numeric'
            });
        } catch {
            return 'Recently';
        }
    }, [activeConversation?.created_at]);

    if (!activeConversation) return null;

    // Handle Confirm Remove Member
    const handleConfirmRemoveMember = async () => {
        if (!memberToRemove) return;
        try {
            await onRemoveMember(activeConversation.id, memberToRemove.id, memberToRemove.name);
            setMemberToRemove(null);
            setActiveMemberMenuId(null);
        } catch (err) {
            console.error('Failed to remove member:', err);
        }
    };

    // Handle Confirm Delete Group
    const handleConfirmDeleteGroup = async (e) => {
        e.preventDefault();
        if (deleteConfirmText.trim() !== activeConversation.title) return;
        setIsDeleting(true);
        try {
            await onDeleteGroup(activeConversation.id, activeConversation.title);
            setShowDeleteModal(false);
            setDeleteConfirmText('');
        } catch (err) {
            console.error('Failed to delete group:', err);
        } finally {
            setIsDeleting(false);
        }
    };

    return (
        <div className="wa-right-info-panel">
            {/* Top Navigation Header */}
            <div className="wa-info-header">
                <button 
                    type="button" 
                    onClick={onClose} 
                    className="wa-info-back-btn" 
                    title="Back"
                    aria-label="Back to conversation"
                >
                    <ArrowLeft size={20} />
                </button>
                <h3>{isGroup ? 'Group Info' : 'Contact Info'}</h3>
            </div>

            <div className="wa-info-scrollable">
                {/* 1. Profile Identity Card */}
                <div className="wa-info-profile-card">
                    <div className="wa-info-avatar-wrap">
                        {isDirect ? (
                            activeConversation.avatarUrl ? (
                                <img src={activeConversation.avatarUrl} alt={activeConversation.title} className="wa-info-avatar-img" />
                            ) : (
                                <div className="wa-info-avatar-placeholder direct">
                                    {activeConversation.title?.charAt(0) || 'U'}
                                </div>
                            )
                        ) : activeConversation.id === 'common' ? (
                            <div className="wa-info-avatar-placeholder common">
                                <Hash size={36} />
                            </div>
                        ) : activeConversation.id === 'admin' ? (
                            <div className="wa-info-avatar-placeholder admin">
                                <Shield size={36} />
                            </div>
                        ) : activeConversation.id === 'team' ? (
                            <div className="wa-info-avatar-placeholder team">
                                <MessageSquare size={36} />
                            </div>
                        ) : (
                            <div className="wa-info-avatar-placeholder group">
                                <span style={{ fontSize: '2.75rem' }}>{activeConversation.icon || '👥'}</span>
                            </div>
                        )}
                    </div>

                    <h2 className="wa-info-name">{activeConversation.title}</h2>
                    
                    {isGroup ? (
                        <p className="wa-info-sub">
                            {onlineParticipantsCount > 0 ? `${onlineParticipantsCount} online • ` : ''}
                            {groupMembers.length} {groupMembers.length === 1 ? 'member' : 'members'}
                        </p>
                    ) : (
                        <p className="wa-info-sub">{activeConversation.subtitle || 'XPOOL Communications'}</p>
                    )}

                    {/* About / Description Card */}
                    <div className="wa-info-description">
                        <span className="wa-info-label">About / Description</span>
                        <p>{activeConversation.description || 'Welcome to the conversation!'}</p>
                    </div>

                    {/* Group Creation Metadata */}
                    {isGroup && (
                        <div className="wa-group-meta-card">
                            <div className="wa-meta-row">
                                <Users size={14} className="text-muted" />
                                <span>Group created by <strong>{activeConversation.created_by_name || 'Admin'}</strong></span>
                            </div>
                            <div className="wa-meta-row">
                                <Calendar size={14} className="text-muted" />
                                <span>Created on {createdDateFormatted}</span>
                            </div>
                        </div>
                    )}
                </div>

                {/* 2. Navigation Tabs */}
                <div className="wa-info-nav-tabs">
                    {isGroup && (
                        <button 
                            type="button" 
                            className={`wa-info-tab-btn ${activeTab === 'members' ? 'active' : ''}`}
                            onClick={() => setActiveTab('members')}
                        >
                            <Users size={13} /> Members
                        </button>
                    )}
                    <button 
                        type="button" 
                        className={`wa-info-tab-btn ${activeTab === 'media' ? 'active' : ''}`}
                        onClick={() => setActiveTab('media')}
                    >
                        <ImageIcon size={13} /> Media
                    </button>
                    <button 
                        type="button" 
                        className={`wa-info-tab-btn ${activeTab === 'docs' ? 'active' : ''}`}
                        onClick={() => setActiveTab('docs')}
                    >
                        <FileText size={13} /> Documents
                    </button>
                </div>

                {/* 3. Tab Contents */}
                <div className="wa-info-tab-content">
                    {/* MEMBERS TAB */}
                    {activeTab === 'members' && isGroup && (
                        <div className="wa-info-members-section">
                            {/* Real-time Member Search Input */}
                            <div className="wa-member-search-box">
                                <Search size={14} className="text-muted" />
                                <input 
                                    type="text" 
                                    placeholder="Search members by name, role, ID..."
                                    value={memberSearch}
                                    onChange={(e) => setMemberSearch(e.target.value)}
                                />
                                {memberSearch && (
                                    <button 
                                        type="button" 
                                        onClick={() => setMemberSearch('')} 
                                        className="wa-search-clear"
                                    >
                                        <X size={12} />
                                    </button>
                                )}
                            </div>

                            {/* Add Members Button: VISIBLE ONLY TO GROUP ADMIN */}
                            {isGroupAdmin && onOpenAddMembers && (
                                <button 
                                    type="button" 
                                    className="wa-info-add-member-btn"
                                    onClick={onOpenAddMembers}
                                    title="Add colleagues to this group"
                                >
                                    <UserPlus size={16} /> Add Members
                                </button>
                            )}

                            {/* Member Items List */}
                            <div className="wa-info-members-list">
                                {filteredGroupMembers.length === 0 ? (
                                    <div className="wa-tab-empty">
                                        <Users size={28} className="text-muted mb-2" />
                                        <p>No members found matching "{memberSearch}"</p>
                                    </div>
                                ) : (
                                    filteredGroupMembers.map(member => {
                                        const isCreator = String(activeConversation.created_by) === String(member.id);
                                        const isSysAdmin = member.role === 'admin';
                                        const isThisMemberAdmin = isCreator || isSysAdmin;
                                        const isMe = String(member.id) === String(currentUserId);
                                        const isOnline = onlineUserIds.has(String(member.id));
                                        const isMenuOpen = activeMemberMenuId === member.id;

                                        return (
                                            <div key={member.id} className="wa-info-member-card">
                                                {/* Left: Avatar + Online Dot */}
                                                <div className="wa-member-avatar-wrap">
                                                    {member.avatar_url ? (
                                                        <img src={member.avatar_url} alt={member.name} className="wa-member-avatar-mini" />
                                                    ) : (
                                                        <div className="wa-member-avatar-placeholder-mini">
                                                            {member.name?.charAt(0) || 'U'}
                                                        </div>
                                                    )}
                                                    <span className={`wa-member-status-dot ${isOnline ? 'online' : 'offline'}`} title={isOnline ? 'Online' : 'Offline'} />
                                                </div>

                                                {/* Middle: Name & Details */}
                                                <div className="wa-info-member-meta">
                                                    <div className="wa-member-name-row">
                                                        <span className="wa-member-title">{member.name}</span>
                                                        {isMe && <span className="wa-member-tag-you">You</span>}
                                                        {isThisMemberAdmin && <span className="wa-member-tag-admin">Group Admin</span>}
                                                    </div>
                                                    <span className="wa-member-role-sub">
                                                        {member.job_role || 'Staff'} {member.employee_id ? `• ${member.employee_id}` : ''}
                                                    </span>
                                                </div>

                                                {/* Right: Member Action Menu */}
                                                <div className="wa-member-menu-container">
                                                    <button 
                                                        type="button" 
                                                        className="wa-member-menu-btn"
                                                        onClick={() => setActiveMemberMenuId(isMenuOpen ? null : member.id)}
                                                        title="Member options"
                                                    >
                                                        <MoreVertical size={16} />
                                                    </button>

                                                    {/* Dropdown Options */}
                                                    {isMenuOpen && (
                                                        <div className="wa-member-actions-popup">
                                                            {!isMe && onOpenDirectChat && (
                                                                <button 
                                                                    type="button"
                                                                    onClick={() => {
                                                                        setActiveMemberMenuId(null);
                                                                        onOpenDirectChat(member);
                                                                    }}
                                                                >
                                                                    <MessageCircle size={14} /> Message {member.name.split(' ')[0]}
                                                                </button>
                                                            )}

                                                            {/* Remove Option: VISIBLE ONLY TO GROUP ADMIN AND NOT FOR THEMSELVES */}
                                                            {isGroupAdmin && !isMe && (
                                                                <button 
                                                                    type="button" 
                                                                    className="text-red-400 hover:text-red-300"
                                                                    onClick={() => {
                                                                        setActiveMemberMenuId(null);
                                                                        setMemberToRemove(member);
                                                                    }}
                                                                >
                                                                    <Trash2 size={14} /> Remove from Group
                                                                </button>
                                                            )}
                                                        </div>
                                                    )}
                                                </div>
                                            </div>
                                        );
                                    })
                                )}
                            </div>
                        </div>
                    )}

                    {/* MEDIA TAB — images + videos, real-time */}
                    {activeTab === 'media' && (
                        <div className="wa-info-media-section">
                            {sharedMedia.length === 0 ? (
                                <div className="wa-tab-empty">
                                    <ImageIcon size={28} className="text-muted mb-2" />
                                    <p>No media shared yet</p>
                                    <span className="wa-tab-empty-sub">Images and videos will appear here</span>
                                </div>
                            ) : (
                                <>
                                    <div className="wa-media-count-badge">
                                        {sharedMedia.length} {sharedMedia.length === 1 ? 'item' : 'items'}
                                    </div>
                                    <div className="wa-info-media-grid">
                                        {sharedMedia.map((m, mIdx) => {
                                            const isVideo = Boolean(m.isVideo);
                                            const allUrls = sharedMedia.filter(x => !x.isVideo).map(x => x.mediaUrl);
                                            const imgIndex = Math.max(0, allUrls.indexOf(m.mediaUrl));
                                            return (
                                                <div 
                                                    key={m.mediaKey || `${m.id}_${mIdx}`} 
                                                    className={`wa-media-thumb-item ${isVideo ? 'wa-media-thumb-video' : ''}`}
                                                    onClick={() => onOpenMediaLightbox && onOpenMediaLightbox({ 
                                                        url: m.mediaUrl, 
                                                        caption: m.mediaCaption,
                                                        allUrls: isVideo ? [m.mediaUrl] : allUrls,
                                                        initialIndex: isVideo ? 0 : imgIndex,
                                                        senderName: m.sender_name || 'Teammate',
                                                        isVideo 
                                                    })}
                                                    title={isVideo ? 'Play video' : 'View image'}
                                                >
                                                    {isVideo ? (
                                                        <>
                                                            <video 
                                                                src={m.mediaUrl}
                                                                muted
                                                                preload="metadata"
                                                                className="wa-media-thumb-video-el"
                                                            />
                                                            <div className="wa-media-thumb-play-overlay">
                                                                <Play size={20} fill="white" />
                                                            </div>
                                                        </>
                                                    ) : (
                                                        <img 
                                                            src={m.mediaUrl} 
                                                            alt="Shared media"
                                                            loading="lazy"
                                                        />
                                                    )}
                                                    <div className="wa-media-thumb-sender">
                                                        {m.sender_name || 'You'}
                                                    </div>
                                                </div>
                                            );
                                        })}
                                    </div>
                                </>
                            )}
                        </div>
                    )}

                    {/* DOCS TAB */}
                    {activeTab === 'docs' && (
                        <div className="wa-info-docs-section">
                            {sharedDocs.length === 0 ? (
                                <div className="wa-tab-empty">
                                    <FileText size={28} className="text-muted mb-2" />
                                    <p>No documents shared yet</p>
                                    <span className="wa-tab-empty-sub">Shared files will appear here</span>
                                </div>
                            ) : (
                                <>
                                    <div className="wa-media-count-badge">
                                        {sharedDocs.length} {sharedDocs.length === 1 ? 'file' : 'files'}
                                    </div>
                                    <div className="wa-info-docs-list">
                                        {sharedDocs.map(m => (
                                            <SharedDocRow key={m.id} m={m} currentUserId={currentUserId} />
                                        ))}
                                    </div>
                                </>
                            )}
                        </div>
                    )}
                </div>

                {/* 4. Danger Zone: ADMIN ONLY DELETE GROUP */}
                {isGroup && isGroupAdmin && onDeleteGroup && (
                    <div className="wa-info-danger-zone">
                        <div className="wa-danger-header">
                            <AlertTriangle size={15} className="text-red-400" />
                            <span>Danger Zone</span>
                        </div>
                        <p className="wa-danger-desc">
                            Permanently delete this group and revoke all access for members.
                        </p>
                        <button 
                            type="button" 
                            className="wa-delete-group-btn"
                            onClick={() => {
                                setDeleteConfirmText('');
                                setShowDeleteModal(true);
                            }}
                        >
                            <Trash2 size={16} /> Delete Group
                        </button>
                    </div>
                )}
            </div>

            {/* CONFIRMATION MODAL: REMOVE MEMBER */}
            {memberToRemove && (
                <div className="wa-modal-overlay" onClick={() => setMemberToRemove(null)}>
                    <div className="wa-modal-box wa-confirm-danger-modal" onClick={(e) => e.stopPropagation()}>
                        <div className="wa-modal-header">
                            <h3 className="text-red-400 flex items-center gap-2">
                                <AlertTriangle size={18} /> Remove Member?
                            </h3>
                            <button type="button" onClick={() => setMemberToRemove(null)} className="wa-modal-close">
                                <X size={18} />
                            </button>
                        </div>
                        <div className="wa-confirm-body">
                            <p>
                                Are you sure you want to remove <strong>{memberToRemove.name}</strong> from <strong>"{activeConversation.title}"</strong>?
                            </p>
                            <p className="wa-confirm-sub">
                                This member will immediately lose access to this group conversation.
                            </p>
                        </div>
                        <div className="wa-modal-footer">
                            <button type="button" onClick={() => setMemberToRemove(null)} className="btn-cancel">
                                Cancel
                            </button>
                            <button 
                                type="button" 
                                onClick={handleConfirmRemoveMember} 
                                className="btn-danger-confirm"
                            >
                                Remove Member
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* CONFIRMATION MODAL: TYPED DELETE GROUP */}
            {showDeleteModal && (
                <div className="wa-modal-overlay" onClick={() => setShowDeleteModal(false)}>
                    <div className="wa-modal-box wa-confirm-danger-modal" onClick={(e) => e.stopPropagation()}>
                        <div className="wa-modal-header">
                            <h3 className="text-red-400 flex items-center gap-2">
                                <Trash2 size={18} /> Delete Group?
                            </h3>
                            <button type="button" onClick={() => setShowDeleteModal(false)} className="wa-modal-close">
                                <X size={18} />
                            </button>
                        </div>
                        <form onSubmit={handleConfirmDeleteGroup}>
                            <div className="wa-confirm-body">
                                <p>
                                    Are you sure you want to delete <strong>"{activeConversation.title}"</strong>? This will remove the group and close access for all {groupMembers.length} members.
                                </p>
                                <p className="wa-confirm-sub text-red-300">
                                    This action cannot be undone.
                                </p>
                                <div className="wa-typed-confirm-box">
                                    <label>
                                        Type <strong>{activeConversation.title}</strong> to confirm:
                                    </label>
                                    <input 
                                        type="text" 
                                        placeholder={`Type ${activeConversation.title}`}
                                        value={deleteConfirmText}
                                        onChange={(e) => setDeleteConfirmText(e.target.value)}
                                        autoFocus
                                    />
                                </div>
                            </div>
                            <div className="wa-modal-footer">
                                <button 
                                    type="button" 
                                    onClick={() => setShowDeleteModal(false)} 
                                    className="btn-cancel"
                                    disabled={isDeleting}
                                >
                                    Cancel
                                </button>
                                <button 
                                    type="submit" 
                                    disabled={deleteConfirmText.trim() !== activeConversation.title || isDeleting} 
                                    className="btn-danger-confirm"
                                >
                                    {isDeleting ? 'Deleting...' : 'Delete Group'}
                                </button>
                            </div>
                        </form>
                    </div>
                </div>
            )}
        </div>
    );
}

function SharedDocRow({ m, currentUserId }) {
    const isMe = String(m.sender_id) === String(currentUserId);
    const fileUrl = m.parsedContent?.file_url;
    const fileName = m.parsedContent?.file_name || 'Document';

    const { isDownloaded, isDownloading, handleDownload, handleOpen } = useDocDownload(
        fileUrl,
        fileName,
        isMe
    );

    const handleRowClick = (e) => {
        if (isMe || isDownloaded) {
            handleOpen(e);
        } else {
            handleDownload(e);
        }
    };

    return (
        <div 
            className="wa-info-doc-row" 
            onClick={handleRowClick}
            style={{ cursor: 'pointer' }}
            title={isMe ? "Click to open document" : isDownloaded ? "Click to open downloaded file" : "Click to download file"}
        >
            <div className="wa-doc-icon-small">
                <FileText size={18} />
            </div>
            <div className="wa-doc-details">
                <span className="wa-doc-title">{fileName}</span>
                <span className="wa-doc-meta-sub">
                    {m.parsedContent?.file_size || 'File'} • {new Date(m.created_at).toLocaleDateString()}
                    {!isMe && isDownloaded && <span style={{ color: '#25d366', fontWeight: 500 }}> • Downloaded</span>}
                </span>
            </div>
            {isMe ? (
                <button 
                    type="button" 
                    onClick={handleOpen}
                    className="wa-doc-download-icon"
                    title="Open document"
                    style={{ background: 'none', border: 'none', cursor: 'pointer' }}
                >
                    <ExternalLink size={15} />
                </button>
            ) : isDownloading ? (
                <button 
                    type="button" 
                    disabled
                    className="wa-doc-download-icon text-emerald-400"
                    title="Downloading..."
                    style={{ background: 'none', border: 'none' }}
                >
                    <Loader2 size={15} className="wa-doc-spin" />
                </button>
            ) : !isDownloaded ? (
                <button 
                    type="button" 
                    onClick={handleDownload}
                    className="wa-doc-download-icon"
                    title="Download file"
                    style={{ background: 'none', border: 'none', cursor: 'pointer' }}
                >
                    <Download size={15} />
                </button>
            ) : (
                <button 
                    type="button" 
                    onClick={handleOpen}
                    className="wa-doc-download-icon"
                    title="Open downloaded file"
                    style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#25d366' }}
                >
                    <ExternalLink size={15} />
                </button>
            )}
        </div>
    );
}

