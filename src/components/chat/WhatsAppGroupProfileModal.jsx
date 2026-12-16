import React, { useState, useMemo, useRef } from 'react';
import { 
    ArrowLeft, 
    MoreVertical, 
    Search, 
    UserPlus, 
    Users, 
    Phone, 
    X, 
    Trash2, 
    Shield, 
    ShieldCheck,
    ShieldAlert,
    Copy, 
    Check, 
    Share2, 
    FileText, 
    Image as ImageIcon,
    Volume2,
    Contact2,
    Camera,
    Loader2,
    MessageSquare,
    UserMinus,
    Play,
    Download,
    ExternalLink
} from 'lucide-react';
import { uploadGroupIcon } from '../../services/chat/chatService';

/**
 * Enterprise Group Profile Modal (Light Theme)
 * Full Access for Group Admins + Extra Super Admin Access for JAGAN
 */
export default function WhatsAppGroupProfileModal({
    group,
    members = [],
    currentUser,
    currentUserId,
    isAdmin,
    messages = [],
    onClose,
    onOpenAddMembers,
    onRemoveMember,
    onPromoteAdmin,
    onDemoteAdmin,
    onDeleteGroup,
    onUpdateGroupIcon,
    onSelectDirectChat
}) {
    const [activeTab, setActiveTab] = useState('members'); // 'members' | 'media' | 'docs'
    const [searchQuery, setSearchQuery] = useState('');
    const [showSearchInput, setShowSearchInput] = useState(false);
    const [showMenu, setShowMenu] = useState(false);
    const [copiedLink, setCopiedLink] = useState(false);
    const [uploadingIcon, setUploadingIcon] = useState(false);
    const [localIconUrl, setLocalIconUrl] = useState(null);
    const [selectedMemberForAction, setSelectedMemberForAction] = useState(null);
    const iconInputRef = useRef(null);

    const handleIconChange = async (e) => {
        const file = e.target.files?.[0];
        if (!file) return;

        // Immediate local preview so the user instantly sees the new icon!
        const localPreview = URL.createObjectURL(file);
        setLocalIconUrl(localPreview);

        try {
            setUploadingIcon(true);
            const { publicUrl } = await uploadGroupIcon(file, group.id);
            if (onUpdateGroupIcon) {
                await onUpdateGroupIcon(group.id, publicUrl);
            }
        } catch (err) {
            console.error('Silent error updating group icon:', err);
            // Silent per user request: "changes mattum dha aganum da , message varakudadhui da sucess and failed"
        } finally {
            setUploadingIcon(false);
            if (e.target) e.target.value = '';
        }
    };

    // Check if current user is Jagan (Super Admin)
    const isJagan = useMemo(() => {
        const name = String(currentUser?.name || '').trim().toUpperCase();
        const emp = String(currentUser?.employee_id || '').trim().toLowerCase();
        return name === 'JAGAN' || emp === 'xpl@ceo001';
    }, [currentUser]);

    // Real members computation from Supabase
    const groupMemberIds = useMemo(() => {
        return (group?.members || []).map(String);
    }, [group?.members]);

    const realGroupMembers = useMemo(() => {
        if (!group) return members;
        if (!group.members || group.members.length === 0) {
            if (group.id === 'common') return members;
            if (group.id === 'admin') {
                const adms = members.filter(m => m.role === 'admin');
                return adms.length > 0 ? adms : members;
            }
            return members;
        }
        const filtered = members.filter(m => 
            groupMemberIds.includes(String(m.id)) || 
            (m.employee_id && groupMemberIds.includes(String(m.employee_id)))
        );
        return filtered.length > 0 ? filtered : members;
    }, [members, groupMemberIds, group]);

    const memberCount = realGroupMembers.length || groupMemberIds.length || 1;

    // Filter members by search
    const filteredMembers = useMemo(() => {
        if (!searchQuery.trim()) return realGroupMembers;
        const q = searchQuery.toLowerCase();
        return realGroupMembers.filter(m => 
            (m.name && m.name.toLowerCase().includes(q)) ||
            (m.job_role && m.job_role.toLowerCase().includes(q)) ||
            (m.employee_id && m.employee_id.toLowerCase().includes(q))
        );
    }, [realGroupMembers, searchQuery]);

    // Helper: is current user a Group Admin for this group?
    const isMeGroupAdmin = useMemo(() => {
        if (!group) return false;
        if (isJagan) return true;
        if (isAdmin) return true;
        const myId = String(currentUserId);
        const myEmp = String(currentUser?.employee_id || '');
        if (String(group.created_by) === myId || (myEmp && String(group.created_by) === myEmp)) return true;
        if (Array.isArray(group.admins) && group.admins.some(a => String(a) === myId || (myEmp && String(a) === myEmp))) return true;
        return false;
    }, [isJagan, isAdmin, currentUserId, currentUser, group]);

    // Shared media (images + videos) from real messages
    const sharedMedia = useMemo(() => {
        return messages.filter(m => {
            // Use parsedContent if available (enrichedActiveMessages), else parse raw content
            const p = m.parsedContent || (() => {
                try { return JSON.parse(m.content || '{}'); } catch { return {}; }
            })();
            const hasMedia = (p.type === 'image' || p.type === 'video');
            const hasAttachments = Array.isArray(p.attachments) && p.attachments.length > 0;
            const fileUrl = p.file_url || p.url;
            return (hasMedia && (fileUrl || hasAttachments)) && !p.is_deleted_everyone;
        });
    }, [messages]);

    // Total actual image/video count (multi-photo messages count each image separately)
    const mediaItemCount = useMemo(() => {
        return sharedMedia.reduce((total, m) => {
            const p = m.parsedContent || (() => {
                try { return JSON.parse(m.content || '{}'); } catch { return {}; }
            })();
            if (Array.isArray(p.attachments) && p.attachments.length > 0) {
                return total + p.attachments.filter(a => a.file_url || a.url).length;
            }
            return total + ((p.file_url || p.url) ? 1 : 0);
        }, 0);
    }, [sharedMedia]);

    // Shared documents from real messages
    const sharedDocs = useMemo(() => {
        const DOC_EXTS = ['pdf','doc','docx','xls','xlsx','ppt','pptx','txt','csv','zip','rar'];
        return messages.filter(m => {
            const p = m.parsedContent || (() => {
                try { return JSON.parse(m.content || '{}'); } catch { return {}; }
            })();
            if (p.is_deleted_everyone) return false;
            if (p.type === 'document' && p.file_url) return true;
            // Fallback: check extension of file_url
            const url = p.file_url || '';
            const ext = url.split('.').pop()?.toLowerCase().split('?')[0];
            return DOC_EXTS.includes(ext) && url;
        });
    }, [messages]);

    if (!group) return null;

    // Current user in this group
    const isMe = (member) => {
        return String(member.id) === String(currentUserId) || 
               String(member.employee_id) === String(currentUser?.employee_id);
    };

    // Helper: is this member an admin in this group?
    const isMemberAdmin = (member) => {
        const mid = String(member.id);
        const mempId = member.employee_id ? String(member.employee_id) : '';
        if (member.role === 'admin') return true;
        if (String(group.created_by) === mid || (mempId && String(group.created_by) === mempId)) return true;
        if (Array.isArray(group.admins) && group.admins.some(a => String(a) === mid || (mempId && String(a) === mempId))) return true;
        return false;
    };

    const handleCopyInvite = () => {
        navigator.clipboard?.writeText(window.location.href);
        setCopiedLink(true);
        setTimeout(() => setCopiedLink(false), 2000);
    };

    return (
        <div className="wa-group-profile-overlay animate-fade-in" onClick={onClose}>
            <div className="wa-group-profile-sheet light-theme-sheet" onClick={(e) => e.stopPropagation()}>
                {/* 1. Header Bar: Back Arrow, Title & 3 Dots Menu */}
                <div className="wa-gp-header">
                    <button 
                        type="button" 
                        className="wa-gp-icon-btn" 
                        onClick={onClose}
                        title="Back"
                        aria-label="Back"
                    >
                        <ArrowLeft size={20} />
                    </button>

                    <span className="wa-gp-header-title">Group info</span>

                    <div className="wa-gp-header-right">
                        <button 
                            type="button" 
                            className="wa-gp-icon-btn"
                            onClick={() => setShowMenu(prev => !prev)}
                            title="More options"
                            aria-label="More options"
                        >
                            <MoreVertical size={20} />
                        </button>

                        {/* Dropdown Options */}
                        {showMenu && (
                            <div className="wa-gp-dropdown-menu">
                                {isMeGroupAdmin && onOpenAddMembers && (
                                    <button 
                                        type="button" 
                                        onClick={() => { setShowMenu(false); onOpenAddMembers(); }}
                                    >
                                        <UserPlus size={16} />
                                        <span>Add Members</span>
                                    </button>
                                )}
                                <button type="button" onClick={() => { setShowMenu(false); handleCopyInvite(); }}>
                                    <Copy size={16} />
                                    <span>Copy Group Link</span>
                                </button>
                                {isMeGroupAdmin && onDeleteGroup && (
                                    <button 
                                        type="button" 
                                        className="text-danger"
                                        onClick={() => {
                                            setShowMenu(false);
                                            if (window.confirm(`Delete group "${group.name || group.title}"? This cannot be undone.`)) {
                                                onDeleteGroup(group.id, group.name || group.title);
                                                onClose();
                                            }
                                        }}
                                    >
                                        <Trash2 size={16} />
                                        <span>Delete Group</span>
                                    </button>
                                )}
                            </div>
                        )}
                    </div>
                </div>

                {/* 2. Scrollable Body Content */}
                <div className="wa-gp-scroll-body">
                    {/* Hero Section: Avatar, Group Name, Subtitle */}
                    <div className="wa-gp-hero">
                        <div className="wa-gp-avatar-wrap">
                            {(() => {
                                const currentIcon = localIconUrl || group.avatar_url || group.icon;
                                const isImgUrl = currentIcon && typeof currentIcon === 'string' && (
                                    currentIcon.startsWith('http') || currentIcon.startsWith('blob:') || currentIcon.startsWith('data:')
                                );
                                if (isImgUrl) {
                                    return <img src={currentIcon} alt={group.name} className="wa-gp-avatar-img" />;
                                }
                                return (
                                    <div className="wa-gp-avatar-icon-circle">
                                        {group.icon && group.icon !== '👥' ? (
                                            <span style={{ fontSize: '2.5rem' }}>{group.icon}</span>
                                        ) : (
                                            <Users size={48} className="text-indigo-600 opacity-90" />
                                        )}
                                    </div>
                                );
                            })()}

                            {/* Camera Icon to Change Group Picture (Admins only) */}
                            {isMeGroupAdmin && (
                                <>
                                    <input 
                                        type="file" 
                                        ref={iconInputRef} 
                                        accept="image/*" 
                                        style={{ display: 'none' }}
                                        onChange={handleIconChange}
                                    />
                                    <button 
                                        type="button" 
                                        className="wa-gp-change-avatar-btn wa-gp-camera-badge"
                                        onClick={() => iconInputRef.current?.click()}
                                        title="Change group icon"
                                        disabled={uploadingIcon}
                                    >
                                        {uploadingIcon ? (
                                            <Loader2 size={16} className="animate-spin text-white" />
                                        ) : (
                                            <Camera size={16} className="text-white" />
                                        )}
                                    </button>
                                </>
                            )}
                        </div>

                        <h1 className="wa-gp-title">{group.name || group.title || 'Group'}</h1>
                        <p className="wa-gp-subtitle">
                            Group &bull; {memberCount} {memberCount === 1 ? 'member' : 'members'}
                            {isJagan && <> &bull; <span className="wa-gp-super-badge">Super Admin (Jagan)</span></>}
                        </p>

                        {/* Quick Action Buttons */}
                        <div className="wa-gp-quick-actions">
                            <div className="wa-gp-action-item" onClick={handleCopyInvite}>
                                <div className="wa-gp-action-circle">
                                    <Share2 size={20} />
                                </div>
                                <span className="wa-gp-action-label">Share</span>
                            </div>

                            {isMeGroupAdmin && onOpenAddMembers && (
                                <div className="wa-gp-action-item" onClick={onOpenAddMembers}>
                                    <div className="wa-gp-action-circle accent">
                                        <UserPlus size={20} />
                                    </div>
                                    <span className="wa-gp-action-label">Add</span>
                                </div>
                            )}

                            <div 
                                className="wa-gp-action-item"
                                onClick={() => setShowSearchInput(prev => !prev)}
                            >
                                <div className="wa-gp-action-circle">
                                    <Search size={20} />
                                </div>
                                <span className="wa-gp-action-label">Search</span>
                            </div>
                        </div>
                    </div>

                    {/* Navigation Tabs: MEMBERS | MEDIA | DOCS */}
                    <div className="wa-gp-tabs-nav">
                        <button 
                            type="button" 
                            className={`wa-gp-tab-btn ${activeTab === 'members' ? 'active' : ''}`}
                            onClick={() => setActiveTab('members')}
                        >
                            Members ({memberCount})
                        </button>
                        <button 
                            type="button" 
                            className={`wa-gp-tab-btn ${activeTab === 'media' ? 'active' : ''}`}
                            onClick={() => setActiveTab('media')}
                        >
                            Media ({mediaItemCount})
                        </button>
                        <button 
                            type="button" 
                            className={`wa-gp-tab-btn ${activeTab === 'docs' ? 'active' : ''}`}
                            onClick={() => setActiveTab('docs')}
                        >
                            Documents ({sharedDocs.length})
                        </button>
                    </div>

                    {/* Tab Content: MEMBERS */}
                    {activeTab === 'members' && (
                        <div className="wa-gp-members-section">
                            {/* Member Count Header with Search toggle */}
                            <div className="wa-gp-section-header">
                                <span className="wa-gp-section-title">
                                    {memberCount} {memberCount === 1 ? 'member' : 'members'}
                                </span>
                                <button 
                                    type="button" 
                                    className="wa-gp-search-toggle"
                                    onClick={() => setShowSearchInput(prev => !prev)}
                                    title="Search members"
                                >
                                    <Search size={16} />
                                </button>
                            </div>

                            {/* Inline Member Search */}
                            {showSearchInput && (
                                <div className="wa-gp-search-bar">
                                    <Search size={16} className="text-slate-400" />
                                    <input 
                                        type="text" 
                                        placeholder="Search members by name or role..."
                                        value={searchQuery}
                                        onChange={(e) => setSearchQuery(e.target.value)}
                                        autoFocus
                                    />
                                    {searchQuery && (
                                        <button type="button" onClick={() => setSearchQuery('')}>
                                            <X size={16} />
                                        </button>
                                    )}
                                </div>
                            )}

                            {/* Action: Add members (Visible to Group Admins & Jagan) */}
                            {isMeGroupAdmin && onOpenAddMembers && (
                                <div 
                                    className="wa-gp-action-row" 
                                    onClick={onOpenAddMembers}
                                >
                                    <div className="wa-gp-action-circle-icon">
                                        <UserPlus size={18} className="text-blue-600" />
                                    </div>
                                    <div className="wa-gp-action-text">
                                        <span className="wa-gp-action-title">Add members</span>
                                        <span className="wa-gp-action-sub">Invite staff to this group</span>
                                    </div>
                                </div>
                            )}

                            {/* Action: Copy Invite Link */}
                            <div className="wa-gp-action-row" onClick={handleCopyInvite}>
                                <div className="wa-gp-action-circle-icon">
                                    <Contact2 size={18} className="text-blue-600" />
                                </div>
                                <div className="wa-gp-action-text">
                                    <span className="wa-gp-action-title">
                                        {copiedLink ? "Invite Link Copied!" : "Invite via link"}
                                    </span>
                                </div>
                            </div>

                            {/* Real Members List */}
                            <div className="wa-gp-members-list">
                                {/* Current User ("You") always at top */}
                                <div className="wa-gp-member-item you-item">
                                    <div className="wa-gp-member-avatar">
                                        {currentUser?.avatar_url ? (
                                            <img src={currentUser.avatar_url} alt="You" />
                                        ) : (
                                            currentUser?.name?.charAt(0) || 'Y'
                                        )}
                                    </div>
                                    <div className="wa-gp-member-details">
                                        <div className="wa-gp-member-name-row">
                                            <span className="wa-gp-member-name">You</span>
                                            {isJagan ? (
                                                <span className="wa-gp-admin-badge jagan-badge">Super Admin (Jagan)</span>
                                            ) : isMeGroupAdmin ? (
                                                <span className="wa-gp-admin-badge">Group Admin</span>
                                            ) : null}
                                        </div>
                                        <span className="wa-gp-member-role">
                                            {currentUser?.job_role || 'Staff'}
                                        </span>
                                    </div>
                                </div>

                                {/* Other real members */}
                                {filteredMembers
                                    .filter(m => !isMe(m))
                                    .map(member => {
                                        const adminBadge = isMemberAdmin(member);
                                        return (
                                            <div 
                                                key={member.id} 
                                                className="wa-gp-member-item clickable"
                                                onClick={() => setSelectedMemberForAction(member)}
                                            >
                                                <div className="wa-gp-member-avatar">
                                                    {member.avatar_url ? (
                                                        <img src={member.avatar_url} alt={member.name} />
                                                    ) : (
                                                        member.name?.charAt(0) || 'U'
                                                    )}
                                                </div>
                                                <div className="wa-gp-member-details">
                                                    <div className="wa-gp-member-name-row">
                                                        <span className="wa-gp-member-name">{member.name}</span>
                                                        {adminBadge && (
                                                            <span className="wa-gp-admin-badge">Group Admin</span>
                                                        )}
                                                    </div>
                                                    <span className="wa-gp-member-role">
                                                        {member.job_role || 'Staff Member'}
                                                    </span>
                                                </div>

                                                <button 
                                                    type="button" 
                                                    className="wa-gp-member-more-btn"
                                                    onClick={(e) => {
                                                        e.stopPropagation();
                                                        setSelectedMemberForAction(member);
                                                    }}
                                                    title={`Options for ${member.name}`}
                                                    aria-label={`Options for ${member.name}`}
                                                >
                                                    <MoreVertical size={16} />
                                                </button>
                                            </div>
                                        );
                                    })
                                }
                            </div>
                        </div>
                    )}

                    {/* Tab Content: MEDIA */}
                    {activeTab === 'media' && (
                        <div className="wa-gp-media-section">
                            {sharedMedia.length === 0 ? (
                                <div className="wa-gp-empty-media">
                                    <ImageIcon size={32} className="text-slate-400" />
                                    <p>No media shared in this group yet.</p>
                                    <span className="wa-gp-empty-sub">Images and videos will appear here instantly when shared</span>
                                </div>
                            ) : (
                                <>
                                    <div className="wa-gp-media-count">
                                        {mediaItemCount} {mediaItemCount === 1 ? 'item' : 'items'}
                                    </div>
                                    <div className="wa-gp-media-grid">
                                        {sharedMedia.flatMap(m => {
                                            const p = m.parsedContent || (() => {
                                                try { return JSON.parse(m.content || '{}'); } catch { return {}; }
                                            })();
                                            const isVideo = p.type === 'video';
                                            // Handle both single file_url and multi attachments[]
                                            const urls = (Array.isArray(p.attachments) && p.attachments.length > 0)
                                                ? p.attachments.map(a => a.file_url || a.url).filter(Boolean)
                                                : [(p.file_url || p.url)].filter(Boolean);

                                            return urls.map((url, i) => (
                                                <div
                                                    key={`${m.id}-${i}`}
                                                    className="wa-gp-media-thumb"
                                                    onClick={() => window.open(url, '_blank', 'noreferrer')}
                                                    title={isVideo ? 'Play video' : 'View image'}
                                                >
                                                    {isVideo ? (
                                                        <>
                                                            <video
                                                                src={url}
                                                                muted
                                                                preload="metadata"
                                                                style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                                                            />
                                                            <div className="wa-gp-media-play-overlay">
                                                                <Play size={22} fill="white" />
                                                            </div>
                                                        </>
                                                    ) : (
                                                        <img src={url} alt="Shared" loading="lazy" />
                                                    )}
                                                </div>
                                            ));
                                        })}
                                    </div>
                                </>
                            )}
                        </div>
                    )}

                    {/* Tab Content: DOCUMENTS */}
                    {activeTab === 'docs' && (
                        <div className="wa-gp-docs-section">
                            {sharedDocs.length === 0 ? (
                                <div className="wa-gp-empty-media">
                                    <FileText size={32} className="text-slate-400" />
                                    <p>No documents shared yet.</p>
                                    <span className="wa-gp-empty-sub">Shared files will appear here instantly</span>
                                </div>
                            ) : (
                                <>
                                    <div className="wa-gp-media-count">
                                        {sharedDocs.length} {sharedDocs.length === 1 ? 'file' : 'files'}
                                    </div>
                                    <div className="wa-gp-docs-list">
                                        {sharedDocs.map(m => {
                                            const p = m.parsedContent || (() => {
                                                try { return JSON.parse(m.content || '{}'); } catch { return {}; }
                                            })();
                                            const name = p.file_name || 'Document';
                                            const isMe = String(m.sender_id) === String(currentUserId);
                                            return (
                                                <div key={m.id} className="wa-gp-doc-row">
                                                    <div className="wa-gp-doc-icon">
                                                        <FileText size={20} />
                                                    </div>
                                                    <div className="wa-gp-doc-info">
                                                        <span className="wa-gp-doc-name">{name}</span>
                                                        <span className="wa-gp-doc-meta">
                                                            {p.file_size || 'File'} • {m.sender_name || 'Unknown'} • {new Date(m.created_at).toLocaleDateString()}
                                                        </span>
                                                    </div>
                                                    <a
                                                        href={p.file_url}
                                                        download={name}
                                                        target="_blank"
                                                        rel="noreferrer"
                                                        className="wa-gp-doc-action-btn"
                                                        title="Download"
                                                        onClick={(e) => e.stopPropagation()}
                                                    >
                                                        <Download size={16} />
                                                    </a>
                                                </div>
                                            );
                                        })}
                                    </div>
                                </>
                            )}
                        </div>
                    )}
                </div>

                {/* Member Action Sheet (WhatsApp Bottom Sheet / Action Modal) */}
                {selectedMemberForAction && (
                    <div 
                        className="wa-member-action-overlay" 
                        onClick={() => setSelectedMemberForAction(null)}
                    >
                        <div 
                            className="wa-member-action-sheet" 
                            onClick={(e) => e.stopPropagation()}
                        >
                            <div className="wa-sheet-handle-bar"></div>

                            {/* Header: Member Avatar, Name, Role */}
                            <div className="wa-member-action-header">
                                <div className="wa-member-action-avatar">
                                    {selectedMemberForAction.avatar_url ? (
                                        <img src={selectedMemberForAction.avatar_url} alt={selectedMemberForAction.name} />
                                    ) : (
                                        selectedMemberForAction.name?.charAt(0) || 'U'
                                    )}
                                </div>
                                <div className="wa-member-action-info">
                                    <h3 className="wa-member-action-name">{selectedMemberForAction.name}</h3>
                                    <p className="wa-member-action-role">
                                        {selectedMemberForAction.job_role || 'Staff Member'}
                                        {isMemberAdmin(selectedMemberForAction) && (
                                            <span className="wa-gp-admin-badge ml-2">Group Admin</span>
                                        )}
                                    </p>
                                </div>
                                <button 
                                    type="button" 
                                    className="wa-member-action-close"
                                    onClick={() => setSelectedMemberForAction(null)}
                                    title="Close"
                                >
                                    <X size={18} />
                                </button>
                            </div>

                            <div className="wa-member-action-divider" />

                            {/* Actions List */}
                            <div className="wa-member-action-options">
                                {/* 1. Direct Message */}
                                {onSelectDirectChat && (
                                    <button 
                                        type="button" 
                                        className="wa-member-option-btn"
                                        onClick={() => {
                                            const target = selectedMemberForAction;
                                            setSelectedMemberForAction(null);
                                            onSelectDirectChat(target);
                                        }}
                                    >
                                        <div className="wa-member-option-icon">
                                            <MessageSquare size={18} />
                                        </div>
                                        <div className="wa-member-option-text">
                                            <span className="wa-member-option-label">Message {selectedMemberForAction.name}</span>
                                            <span className="wa-member-option-desc">Start a private 1-on-1 direct conversation</span>
                                        </div>
                                    </button>
                                )}

                                {/* 2. Jagan Exclusive: Make Group Admin / Dismiss Admin */}
                                {isJagan && (
                                    isMemberAdmin(selectedMemberForAction) ? (
                                        <button 
                                            type="button" 
                                            className="wa-member-option-btn warning"
                                            onClick={() => {
                                                const target = selectedMemberForAction;
                                                setSelectedMemberForAction(null);
                                                onDemoteAdmin && onDemoteAdmin(group.id, target.id, target.name);
                                            }}
                                        >
                                            <div className="wa-member-option-icon warning">
                                                <ShieldAlert size={18} />
                                            </div>
                                            <div className="wa-member-option-text">
                                                <span className="wa-member-option-label">Dismiss as Group Admin</span>
                                                <span className="wa-member-option-desc">Remove admin privileges for this member</span>
                                            </div>
                                        </button>
                                    ) : (
                                        <button 
                                            type="button" 
                                            className="wa-member-option-btn primary"
                                            onClick={() => {
                                                const target = selectedMemberForAction;
                                                setSelectedMemberForAction(null);
                                                onPromoteAdmin && onPromoteAdmin(group.id, target.id, target.name);
                                            }}
                                        >
                                            <div className="wa-member-option-icon primary">
                                                <ShieldCheck size={18} />
                                            </div>
                                            <div className="wa-member-option-text">
                                                <span className="wa-member-option-label">Make Group Admin</span>
                                                <span className="wa-member-option-desc">Allow member to edit group info and manage members</span>
                                            </div>
                                        </button>
                                    )
                                )}

                                {/* 3. Remove Member (Visible to Jagan & Group Admins) */}
                                {(isJagan || (isMeGroupAdmin && !isMemberAdmin(selectedMemberForAction))) && onRemoveMember && (
                                    <button 
                                        type="button" 
                                        className="wa-member-option-btn danger"
                                        onClick={() => {
                                            const target = selectedMemberForAction;
                                            setSelectedMemberForAction(null);
                                            if (window.confirm(`Remove ${target.name} from "${group.name || group.title || 'Group'}"?`)) {
                                                onRemoveMember(group.id, target.id, target.name);
                                            }
                                        }}
                                    >
                                        <div className="wa-member-option-icon danger">
                                            <UserMinus size={18} />
                                        </div>
                                        <div className="wa-member-option-text">
                                            <span className="wa-member-option-label danger">Remove {selectedMemberForAction.name}</span>
                                            <span className="wa-member-option-desc">Remove this person from the group</span>
                                        </div>
                                    </button>
                                )}
                            </div>

                            {/* Cancel Button */}
                            <div className="wa-member-action-footer">
                                <button 
                                    type="button" 
                                    className="wa-member-action-cancel"
                                    onClick={() => setSelectedMemberForAction(null)}
                                >
                                    Cancel
                                </button>
                            </div>
                        </div>
                    </div>
                )}
            </div>
        </div>
    );
}
