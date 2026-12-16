import React, { useState, useRef } from 'react';
import { 
    Search, Plus, Star, Bell, SlidersHorizontal, Hash, Shield, 
    MessageSquare, Check, CheckCheck, FileText, Image as ImageIcon, 
    Mic, X, Users, Palette, Upload, Zap, Camera, Loader2, Lock
} from 'lucide-react';
import { formatConversationTime } from '../../services/chat/chatService';

export default function ChatConversationsList({
    currentUser,
    conversations = [],
    activeChannelId,
    onSelectConversation,
    onOpenNewChat,
    onOpenStarred,
    unreadCounts = {},
    onlineUserIds = new Set(),
    pinnedChannelIds = [],
    starredCount = 0,
    onAvatarUpload,
    isUploadingAvatar = false,
    onOpenGroupProfile
}) {
    const avatarInputRef = useRef(null);
    const [searchQuery, setSearchQuery] = useState('');
    const [activeFilter, setActiveFilter] = useState('all'); // 'all', 'unread', 'direct', 'groups'

    const filteredConversations = conversations.filter(conv => {
        // Filter tabs
        if (activeFilter === 'unread') {
            const count = unreadCounts[conv.id] || 0;
            if (count === 0) return false;
        } else if (activeFilter === 'direct') {
            if (conv.type !== 'direct') return false;
        } else if (activeFilter === 'groups') {
            if (conv.type === 'direct') return false;
        }

        // Search query
        if (!searchQuery.trim()) return true;
        const q = searchQuery.toLowerCase();
        const matchTitle = conv.title?.toLowerCase().includes(q);
        const matchSnippet = conv.lastMessageText ? conv.lastMessageText.toLowerCase().includes(q) : false;
        const matchSubtitle = conv.subtitle ? conv.subtitle.toLowerCase().includes(q) : false;
        return matchTitle || matchSnippet || matchSubtitle;
    });

    // Sort: Pinned first, then by lastMessageAt descending
    const sortedConversations = [...filteredConversations].sort((a, b) => {
        const isPinnedA = pinnedChannelIds.includes(a.id);
        const isPinnedB = pinnedChannelIds.includes(b.id);
        if (isPinnedA && !isPinnedB) return -1;
        if (!isPinnedA && isPinnedB) return 1;
        const timeA = a.lastMessageAt ? new Date(a.lastMessageAt).getTime() : 0;
        const timeB = b.lastMessageAt ? new Date(b.lastMessageAt).getTime() : 0;
        return timeB - timeA;
    });

    // Separate into Channels & Discussions vs Direct Messages
    const channelItems = sortedConversations.filter(c => c.type !== 'direct');
    const directItems = sortedConversations.filter(c => c.type === 'direct');

    const directOnlineCount = directItems.filter(c => c.partnerId ? onlineUserIds.has(String(c.partnerId)) : false).length;

    const getSnippetIcon = (msgType) => {
        if (msgType === 'voice') return <Mic size={13} className="text-emerald-500" />;
        if (msgType === 'image') return <ImageIcon size={13} className="text-blue-500" />;
        if (msgType === 'document') return <FileText size={13} className="text-amber-500" />;
        return null;
    };

    const renderCard = (conv) => {
        const isActive = activeChannelId === conv.id;
        const unread = unreadCounts[conv.id] || 0;
        const isPinned = pinnedChannelIds.includes(conv.id);
        const isOnline = conv.partnerId ? onlineUserIds.has(String(conv.partnerId)) : false;

        // Custom channel styling
        const isDev = conv.id === 'developers' || conv.iconType === 'developers';
        const isDes = conv.id === 'designer' || conv.iconType === 'designer';
        const isCommon = conv.id === 'common' || conv.iconType === 'common';
        const isAdmin = conv.id === 'admin' || conv.iconType === 'admin';

        // Role badge for direct messages
        const role = conv.role || (conv.subtitle?.toLowerCase().includes('hr') ? 'HR' : conv.subtitle?.toLowerCase().includes('dev') ? 'Dev' : null);

        return (
            <button
                key={conv.id}
                type="button"
                onClick={() => onSelectConversation(conv.id)}
                className={`wa-conv-item ${isActive ? 'active' : ''} ${unread > 0 ? 'unread' : ''}`}
            >
                {/* Left Icon / Avatar */}
                <div 
                    className="wa-conv-avatar-wrap"
                    onClick={(e) => {
                        if (conv.type !== 'direct' && onOpenGroupProfile) {
                            e.stopPropagation();
                            onSelectConversation(conv.id);
                            onOpenGroupProfile(conv);
                        }
                    }}
                    title={conv.type !== 'direct' ? "Click group icon to view info" : ""}
                >
                    {conv.type === 'direct' ? (
                        conv.avatarUrl ? (
                            <img src={conv.avatarUrl} alt={conv.title} className="wa-conv-avatar-img" />
                        ) : (
                            <div className="wa-conv-avatar-placeholder direct">
                                {conv.title?.charAt(0) || 'U'}
                            </div>
                        )
                    ) : isDev ? (
                        <div className="wa-conv-avatar-placeholder developers">
                            <Users size={18} />
                        </div>
                    ) : isDes ? (
                        <div className="wa-conv-avatar-placeholder designer">
                            <Palette size={18} />
                        </div>
                    ) : isCommon ? (
                        <div className="wa-conv-avatar-placeholder common">
                            <Hash size={18} />
                        </div>
                    ) : isAdmin ? (
                        <div className="wa-conv-avatar-placeholder admin">
                            <Shield size={18} />
                        </div>
                    ) : (conv.avatarUrl || (typeof conv.icon === 'string' && (conv.icon.startsWith('http') || conv.icon.startsWith('data:')))) ? (
                        <img src={conv.avatarUrl || conv.icon} alt={conv.title} className="wa-conv-avatar-img" />
                    ) : (
                        <div className="wa-conv-avatar-placeholder group">
                            <span>{conv.icon || <Users size={18} />}</span>
                        </div>
                    )}

                    {/* Online Dot: for Common room or direct chats */}
                    {((conv.type === 'direct' && isOnline) || isCommon) && (
                        <span className="wa-conv-online-dot" title="Online" />
                    )}
                </div>

                {/* Content Details */}
                <div className="wa-conv-content">
                    <div className="wa-conv-top-row">
                        <div className="wa-conv-title-wrap">
                            <span className="wa-conv-title" title={conv.title}>
                                {conv.title}
                            </span>
                            {/* Badges */}
                            {isCommon && <span className="wa-open-badge">OPEN</span>}
                            {isAdmin && <Lock size={12} className="text-rose-400 flex-shrink-0" />}
                            {role && (
                                <span className={`wa-role-badge ${role.toLowerCase() === 'hr' ? 'hr' : 'dev'}`}>
                                    {role}
                                </span>
                            )}
                        </div>
                        <span className="wa-conv-time">
                            {conv.timeOverride || formatConversationTime(conv.lastMessageAt)}
                        </span>
                    </div>

                    <div className="wa-conv-bottom-row">
                        <div className="wa-conv-snippet-wrap">
                            {/* Delivery ticks: amber for channel updates or sent messages */}
                            {((isDev || isDes) && !conv.lastMessageText?.startsWith('Tap')) ? (
                                <span className="wa-conv-tick" title="Delivered">
                                    <CheckCheck size={14} className="text-amber-500" />
                                </span>
                            ) : conv.lastMessageIsMe ? (
                                <span className="wa-conv-tick">
                                    {conv.lastMessageFullyRead ? (
                                        <CheckCheck size={14} className="text-amber-500" />
                                    ) : (
                                        <CheckCheck size={14} className="text-slate-400" />
                                    )}
                                </span>
                            ) : null}

                            {getSnippetIcon(conv.lastMessageType)}

                            {conv.lastMessageSender && conv.type !== 'direct' && (
                                <strong className="wa-snippet-sender">
                                    {conv.lastMessageSender}{conv.hasColon === false ? ' ' : ': '}
                                </strong>
                            )}

                            <span className="wa-conv-snippet" title={conv.lastMessageText}>
                                {conv.lastMessageText || conv.subtitle || 'Tap to start messaging'}
                            </span>
                        </div>

                        <div className="wa-conv-badges">
                            {isPinned && (
                                <Star size={12} className="text-amber-400 fill-amber-400" />
                            )}
                            {unread > 0 && (
                                <span className="wa-unread-badge">
                                    {unread > 99 ? '99+' : unread}
                                </span>
                            )}
                        </div>
                    </div>
                </div>
            </button>
        );
    };

    return (
        <div className="wa-conversations-sidebar">
            {/* Search Bar */}
            <div className="wa-sidebar-search-box">
                <div className="wa-search-pill-sidebar">
                    <Search size={15} className="text-slate-400" />
                    <input 
                        type="text" 
                        placeholder="Search conversations..."
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        aria-label="Search conversations"
                    />
                    {searchQuery ? (
                        <button 
                            type="button" 
                            onClick={() => setSearchQuery('')}
                            className="wa-search-clear"
                            aria-label="Clear search"
                        >
                            <X size={14} />
                        </button>
                    ) : (
                        <SlidersHorizontal size={14} className="text-slate-400" />
                    )}
                </div>
            </div>

            {/* Filter Tabs */}
            <div className="wa-sidebar-filter-tabs">
                <button 
                    type="button" 
                    className={`wa-tab-pill ${activeFilter === 'all' ? 'active' : ''}`}
                    onClick={() => setActiveFilter('all')}
                >
                    All
                </button>
                <button 
                    type="button" 
                    className={`wa-tab-pill ${activeFilter === 'unread' ? 'active' : ''}`}
                    onClick={() => setActiveFilter('unread')}
                >
                    Unread <span className="wa-unread-dot" />
                </button>
                <button 
                    type="button" 
                    className={`wa-tab-pill ${activeFilter === 'direct' ? 'active' : ''}`}
                    onClick={() => setActiveFilter('direct')}
                >
                    Direct
                </button>
                <button 
                    type="button" 
                    className={`wa-tab-pill ${activeFilter === 'groups' ? 'active' : ''}`}
                    onClick={() => setActiveFilter('groups')}
                >
                    Groups
                </button>
            </div>

            {/* Conversations Scroll Area */}
            <div className="wa-conversations-scroll">
                {sortedConversations.length === 0 ? (
                    <div className="wa-no-conversations">
                        <MessageSquare size={32} className="text-slate-400 mb-2" />
                        <p>{searchQuery ? 'No matching conversations' : 'No conversations found'}</p>
                        <button 
                            type="button" 
                            className="wa-start-chat-btn" 
                            onClick={onOpenNewChat}
                        >
                            Start a new chat
                        </button>
                    </div>
                ) : (
                    <>
                        {/* Section 1: CHANNELS & DISCUSSIONS */}
                        {channelItems.length > 0 && activeFilter !== 'direct' && (
                            <div className="wa-conversations-section">
                                <div className="wa-sidebar-section-header">
                                    CHANNELS & DISCUSSIONS
                                </div>
                                {channelItems.map(renderCard)}
                            </div>
                        )}

                        {/* Section 2: DIRECT MESSAGES */}
                        {directItems.length > 0 && activeFilter !== 'groups' && (
                            <div className="wa-conversations-section">
                                <div className="wa-sidebar-section-header">
                                    <span>DIRECT MESSAGES</span>
                                    {directOnlineCount > 0 && (
                                        <span className="wa-online-pill">
                                            {directOnlineCount} online
                                        </span>
                                    )}
                                </div>
                                {directItems.map(renderCard)}
                            </div>
                        )}
                    </>
                )}
            </div>

            {/* Floating Action Button (FAB) */}
            <button 
                type="button" 
                className="wa-sidebar-fab" 
                onClick={onOpenNewChat}
                title="Start a new chat or group"
                aria-label="Start a new chat or group"
            >
                <Plus size={24} strokeWidth={2.5} />
            </button>
        </div>
    );
}
