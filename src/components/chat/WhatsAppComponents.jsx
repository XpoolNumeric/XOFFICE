import React, { useState, useRef, useEffect, useMemo } from 'react';
import { 
    Play, Pause, Volume2, VolumeX, Download, X, Search, 
    Star, Pin, CornerUpLeft, Trash2, Check, CheckCheck, 
    FileText, Image as ImageIcon, Smile, ArrowRight, Users, UserPlus, UserMinus, Info,
    ChevronLeft, ChevronRight, ArrowLeft, Share2, MoreVertical, List, LayoutGrid, ExternalLink,
    RotateCw, Send, Hash, Shield, Loader2, Briefcase
} from 'lucide-react';
import { openFileWithAppChooser } from '../../utils/appOpener';
import { EMOJI_CATEGORIES } from './emojiConstants';

/**
 * WhatsApp-style Emoji Picker
 */
export function WhatsAppEmojiPicker({ onSelectEmoji, onClose }) {
    const [search, setSearch] = useState('');
    const [activeTab, setActiveTab] = useState(0);

    const filteredCategories = EMOJI_CATEGORIES.map(cat => ({
        ...cat,
        emojis: cat.emojis.filter(e => !search.trim() || e.includes(search.trim()))
    })).filter(cat => cat.emojis.length > 0);

    return (
        <div className="wa-emoji-picker-container" onClick={(e) => e.stopPropagation()}>
            <div className="wa-emoji-header">
                <div className="wa-emoji-search">
                    <Search size={14} className="text-muted" />
                    <input 
                        type="text" 
                        placeholder="Search emoji..." 
                        value={search} 
                        onChange={(e) => setSearch(e.target.value)} 
                        autoFocus
                    />
                    {search && (
                        <button type="button" onClick={() => setSearch('')} className="wa-emoji-clear-btn">
                            <X size={12} />
                        </button>
                    )}
                </div>
                <button type="button" onClick={onClose} className="wa-emoji-close-btn">
                    <X size={16} />
                </button>
            </div>

            <div className="wa-emoji-tabs">
                {EMOJI_CATEGORIES.map((cat, idx) => (
                    <button
                        key={cat.name}
                        type="button"
                        className={`wa-emoji-tab ${activeTab === idx ? 'active' : ''}`}
                        onClick={() => setActiveTab(idx)}
                    >
                        {cat.emojis[0]}
                    </button>
                ))}
            </div>

            <div className="wa-emoji-grid-scroll">
                {(search ? filteredCategories : [EMOJI_CATEGORIES[activeTab]]).map(cat => (
                    <div key={cat.name} className="wa-emoji-section">
                        <div className="wa-emoji-category-title">{cat.name}</div>
                        <div className="wa-emoji-grid">
                            {cat.emojis.map((emoji, i) => (
                                <button
                                    key={i}
                                    type="button"
                                    className="wa-emoji-btn"
                                    onClick={() => onSelectEmoji(emoji)}
                                >
                                    {emoji}
                                </button>
                            ))}
                        </div>
                    </div>
                ))}
            </div>
        </div>
    );
}

/**
 * WhatsApp Voice Note Player with audio waveform & duration
 */
export function WhatsAppVoicePlayer({ audioUrl, isMe, duration: propDuration }) {
    const audioRef = useRef(null);
    const [isPlaying, setIsPlaying] = useState(false);
    const [currentTime, setCurrentTime] = useState(0);
    const [measuredDuration, setMeasuredDuration] = useState(0);
    const [playbackRate, setPlaybackRate] = useState(1);

    const parsedPropDuration = Number(propDuration);
    const duration = parsedPropDuration > 0 ? parsedPropDuration : measuredDuration;

    useEffect(() => {
        const audio = audioRef.current;
        if (!audio) return;

        const updateTime = () => setCurrentTime(audio.currentTime);
        const updateDuration = () => {
            if (audio.duration && isFinite(audio.duration) && audio.duration > 0) {
                setMeasuredDuration(audio.duration);
            }
        };
        const handleEnded = () => {
            setIsPlaying(false);
            setCurrentTime(0);
        };

        audio.addEventListener('timeupdate', updateTime);
        audio.addEventListener('loadedmetadata', updateDuration);
        audio.addEventListener('durationchange', updateDuration);
        audio.addEventListener('ended', handleEnded);

        return () => {
            audio.removeEventListener('timeupdate', updateTime);
            audio.removeEventListener('loadedmetadata', updateDuration);
            audio.removeEventListener('durationchange', updateDuration);
            audio.removeEventListener('ended', handleEnded);
        };
    }, [audioUrl]);

    const togglePlay = () => {
        if (!audioRef.current) return;
        if (isPlaying) {
            audioRef.current.pause();
            setIsPlaying(false);
        } else {
            audioRef.current.playbackRate = playbackRate;
            audioRef.current.play().then(() => setIsPlaying(true)).catch(err => {
                console.error("Audio playback error:", err);
            });
        }
    };

    const toggleSpeed = (e) => {
        e.stopPropagation();
        const nextRate = playbackRate === 1 ? 1.5 : playbackRate === 1.5 ? 2 : 1;
        setPlaybackRate(nextRate);
        if (audioRef.current) {
            audioRef.current.playbackRate = nextRate;
        }
    };

    const handleSeek = (e) => {
        if (!audioRef.current || !duration || !isFinite(duration)) return;
        const rect = e.currentTarget.getBoundingClientRect();
        const clickPos = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
        const newTime = clickPos * duration;
        audioRef.current.currentTime = newTime;
        setCurrentTime(newTime);
    };

    const formatTime = (seconds) => {
        if (!seconds || isNaN(seconds) || !isFinite(seconds) || seconds <= 0) return '0:00';
        const mins = Math.floor(seconds / 60);
        const secs = Math.floor(seconds % 60);
        return `${mins}:${secs < 10 ? '0' : ''}${secs}`;
    };

    const progressPercent = (duration > 0 && isFinite(duration)) 
        ? Math.min(100, Math.max(0, (currentTime / duration) * 100)) 
        : 0;

    // Pseudo waveform bars
    const waveHeights = [40, 65, 85, 45, 95, 70, 30, 80, 60, 90, 50, 75, 100, 60, 45, 80, 55, 70, 90, 40];

    return (
        <div className={`wa-voice-player ${isMe ? 'is-me' : ''}`}>
            <audio ref={audioRef} src={audioUrl} preload="metadata" />
            <button 
                type="button" 
                onClick={togglePlay} 
                className="wa-voice-play-btn"
                aria-label={isPlaying ? 'Pause' : 'Play'}
            >
                {isPlaying ? <Pause size={18} /> : <Play size={18} style={{ marginLeft: '2px' }} />}
            </button>

            <div className="wa-voice-controls">
                <div className="wa-voice-waveform" onClick={handleSeek}>
                    {waveHeights.map((h, i) => {
                        const barPercent = (i / waveHeights.length) * 100;
                        const isFilled = progressPercent >= barPercent;
                        return (
                            <span 
                                key={i} 
                                className={`wa-wave-bar ${isFilled ? 'filled' : ''}`}
                                style={{ height: `${h}%` }}
                            />
                        );
                    })}
                </div>
                <div className="wa-voice-meta">
                    <span className="wa-voice-time">
                        {formatTime(isPlaying || currentTime > 0 ? currentTime : duration)}
                    </span>
                    <button 
                        type="button" 
                        onClick={toggleSpeed} 
                        className="wa-voice-speed-btn"
                        title="Click to switch speed (1x, 1.5x, 2x)"
                    >
                        {playbackRate}x
                    </button>
                </div>
            </div>
        </div>
    );
}

/**
 * WhatsApp Fullscreen Lightbox for Images with multi-photo swipe/navigation
 */
export function WhatsAppMediaLightbox(props) {
    const { mediaUrl, allUrls = [], initialIndex = 0 } = props;
    const images = allUrls && allUrls.length > 0 ? allUrls : (mediaUrl ? [mediaUrl] : []);
    const validIndex = initialIndex >= 0 && initialIndex < images.length ? initialIndex : 0;
    const activeUrl = images[validIndex] || mediaUrl;

    if (!activeUrl) return null;

    return (
        <WhatsAppMediaLightboxInner
            key={`${validIndex}-${images.length}-${activeUrl}`}
            {...props}
            images={images}
            validIndex={validIndex}
        />
    );
}

function WhatsAppMediaLightboxInner({
    mediaUrl,
    caption,
    images,
    validIndex,
    senderName = 'You',
    timestamp = '',
    onClose
}) {
    const [currentIndex, setCurrentIndex] = useState(validIndex);
    const [rotation, setRotation] = useState(0);
    const [showMenu, setShowMenu] = useState(false);
    const [copied, setCopied] = useState(false);

    const activeUrl = images[currentIndex] || mediaUrl;

    const handlePrev = (e) => {
        e && e.stopPropagation();
        setRotation(0);
        setCurrentIndex(prev => (prev > 0 ? prev - 1 : images.length - 1));
    };

    const handleNext = (e) => {
        e && e.stopPropagation();
        setRotation(0);
        setCurrentIndex(prev => (prev < images.length - 1 ? prev + 1 : 0));
    };

    const handleRotate = (e) => {
        e && e.stopPropagation();
        setRotation(prev => (prev + 90) % 360);
    };

    const handleShare = async (e) => {
        e && e.stopPropagation();
        if (navigator.share) {
            try {
                await navigator.share({
                    title: 'XPOOL Media',
                    text: caption || 'Shared photo from XPOOL Office',
                    url: activeUrl
                });
            } catch (err) {
                console.warn('Share error:', err);
            }
        } else {
            navigator.clipboard?.writeText(activeUrl);
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
        }
    };

    return (
        <div className="wa-lightbox-overlay" onClick={onClose}>
            <div className="wa-lightbox-content" onClick={(e) => e.stopPropagation()}>
                {/* 1. Header (Image 4 Replica: Dark bar, White Arrow, Sender & Timestamp, Icons) */}
                <div className="wa-lightbox-header-im4">
                    <div className="wa-lightbox-header-left">
                        <button 
                            type="button" 
                            onClick={onClose} 
                            className="wa-lightbox-btn-white" 
                            title="Back" 
                            aria-label="Back"
                        >
                            <ArrowLeft size={22} color="#ffffff" />
                        </button>

                        <div className="wa-lightbox-title-left">
                            <span className="wa-lightbox-sender-name">{senderName || 'You'}</span>
                            <span className="wa-lightbox-timestamp-sub">
                                {timestamp || 'Photo'}
                            </span>
                        </div>
                    </div>

                    <div className="wa-lightbox-actions-right">
                        {/* Download Icon */}
                        <a 
                            href={activeUrl} 
                            download="chat_photo.jpg" 
                            target="_blank" 
                            rel="noopener noreferrer"
                            className="wa-lightbox-btn-white"
                            title="Download photo"
                        >
                            <Download size={20} color="#ffffff" />
                        </a>

                        {/* Share Icon */}
                        <button 
                            type="button" 
                            onClick={handleShare} 
                            className="wa-lightbox-btn-white" 
                            title={copied ? "Link copied!" : "Share photo"}
                        >
                            <Share2 size={20} color="#ffffff" />
                        </button>

                        {/* Rotate Icon */}
                        <button 
                            type="button" 
                            onClick={handleRotate} 
                            className="wa-lightbox-btn-white" 
                            title="Rotate photo"
                        >
                            <RotateCw size={20} color="#ffffff" />
                        </button>

                        {/* 3-dots Menu */}
                        <div style={{ position: 'relative' }}>
                            <button 
                                type="button" 
                                onClick={(e) => {
                                    e.stopPropagation();
                                    setShowMenu(!showMenu);
                                }} 
                                className="wa-lightbox-btn-white" 
                                title="More options"
                            >
                                <MoreVertical size={20} color="#ffffff" />
                            </button>

                            {showMenu && (
                                <div className="wa-lightbox-dropdown-menu">
                                    <button 
                                        type="button" 
                                        onClick={() => {
                                            setShowMenu(false);
                                            openFileWithAppChooser({ url: activeUrl, fileName: 'chat_photo.jpg', mimeType: 'image/jpeg' });
                                        }}
                                    >
                                        <ExternalLink size={15} />
                                        <span>Open with app...</span>
                                    </button>
                                    <button 
                                        type="button" 
                                        onClick={() => {
                                            setShowMenu(false);
                                            navigator.clipboard?.writeText(activeUrl);
                                        }}
                                    >
                                        <span>Copy link</span>
                                    </button>
                                </div>
                            )}
                        </div>
                    </div>
                </div>

                {/* 2. Subbar with Pill Filter (Image 4 Replica: e.g. "All (6)") */}
                {images.length > 1 && (
                    <div className="wa-lightbox-subbar-im4">
                        <div className="wa-lightbox-pill-im4 active">
                            All ({images.length})
                        </div>
                    </div>
                )}

                {/* 3. Main Stage: Centered photo on light/clean background (Image 4 Replica) */}
                <div className="wa-lightbox-stage-im4">
                    {images.length > 1 && (
                        <button 
                            type="button" 
                            onClick={handlePrev} 
                            className="wa-lightbox-nav-arrow left" 
                            title="Previous photo"
                        >
                            <ChevronLeft size={28} />
                        </button>
                    )}

                    <div className="wa-lightbox-img-center-wrap">
                        <img 
                            src={activeUrl} 
                            alt={caption || "Chat attachment"} 
                            className="wa-lightbox-main-photo" 
                            style={{ 
                                transform: `rotate(${rotation}deg)`,
                                transition: 'transform 0.2s ease'
                            }}
                        />
                    </div>

                    {images.length > 1 && (
                        <button 
                            type="button" 
                            onClick={handleNext} 
                            className="wa-lightbox-nav-arrow right" 
                            title="Next photo"
                        >
                            <ChevronRight size={28} />
                        </button>
                    )}
                </div>

                {caption && (
                    <div className="wa-lightbox-caption-bottom">
                        {caption}
                    </div>
                )}
            </div>
        </div>
    );
}

/**
 * Reactions Breakdown Modal (Who reacted with what)
 */
export function WhatsAppReactionsModal({ reactions = {}, members = [], onClose }) {
    const [activeFilter, setActiveFilter] = useState('all');

    const totalReactions = Object.values(reactions).reduce((sum, users) => sum + (Array.isArray(users) ? users.length : 0), 0);

    const filteredUsers = [];
    Object.entries(reactions).forEach(([emoji, userIds]) => {
        if (!Array.isArray(userIds)) return;
        if (activeFilter === 'all' || activeFilter === emoji) {
            userIds.forEach(uid => {
                const member = members.find(m => m.id === uid);
                filteredUsers.push({
                    userId: uid,
                    emoji,
                    name: member?.name || 'Teammate',
                    avatar_url: member?.avatar_url,
                    job_role: member?.job_role || 'Staff'
                });
            });
        }
    });

    return (
        <div className="wa-modal-overlay" onClick={onClose}>
            <div className="wa-modal-box wa-reactions-modal" onClick={(e) => e.stopPropagation()}>
                <div className="wa-modal-header">
                    <h3>Reactions</h3>
                    <button type="button" onClick={onClose} className="wa-modal-close">
                        <X size={18} />
                    </button>
                </div>

                <div className="wa-reaction-tabs">
                    <button 
                        type="button" 
                        className={`wa-reaction-tab ${activeFilter === 'all' ? 'active' : ''}`}
                        onClick={() => setActiveFilter('all')}
                    >
                        All ({totalReactions})
                    </button>
                    {Object.entries(reactions).map(([emoji, uids]) => (
                        <button
                            key={emoji}
                            type="button"
                            className={`wa-reaction-tab ${activeFilter === emoji ? 'active' : ''}`}
                            onClick={() => setActiveFilter(emoji)}
                        >
                            {emoji} {Array.isArray(uids) ? uids.length : 0}
                        </button>
                    ))}
                </div>

                <div className="wa-reaction-user-list">
                    {filteredUsers.length === 0 ? (
                        <div className="wa-no-data">No reactions</div>
                    ) : (
                        filteredUsers.map((item, idx) => (
                            <div key={idx} className="wa-reaction-user-row">
                                <div className="wa-reaction-user-avatar">
                                    {item.avatar_url ? (
                                        <img src={item.avatar_url} alt={item.name} />
                                    ) : (
                                        item.name.charAt(0)
                                    )}
                                </div>
                                <div className="wa-reaction-user-info">
                                    <span className="wa-reaction-user-name">{item.name}</span>
                                    <span className="wa-reaction-user-role">{item.job_role}</span>
                                </div>
                                <span className="wa-reaction-user-emoji">{item.emoji}</span>
                            </div>
                        ))
                    )}
                </div>
            </div>
        </div>
    );
}

/**
 * Full-Screen WhatsApp-Style "Forward to..." Recipient Selector
 */
export function WhatsAppForwardModal({
    message,
    currentChannel,
    conversations = [],
    members = [],
    currentUserId,
    isAdmin,
    onForward,
    onClose
}) {
    const [searchOpen, setSearchOpen] = useState(false);
    const [searchQuery, setSearchQuery] = useState('');
    const [selectedIds, setSelectedIds] = useState([]);
    const [forwarding, setForwarding] = useState(false);

    // Clean human-readable snippet of the message being forwarded
    const previewText = useMemo(() => {
        if (!message?.content) return 'Message';
        try {
            const p = typeof message.content === 'string' && (message.content.trim().startsWith('{') || message.content.trim().startsWith('['))
                ? JSON.parse(message.content)
                : { type: 'text', text: String(message.content) };
            if (p.text && p.text.trim()) return p.text.trim().slice(0, 90);
            if (p.caption && p.caption.trim()) return p.caption.trim().slice(0, 90);
            if (p.type === 'image') return '📷 Photo';
            if (p.type === 'video') return '🎥 Video';
            if (p.type === 'voice') return '🎙️ Voice message';
            if (p.type === 'document') return `📄 ${p.file_name || p.fileName || 'Document'}`;
            return 'Attachment';
        } catch {
            return String(message.content).slice(0, 90);
        }
    }, [message]);

    const resolveDmChannel = (uid1, uid2) => {
        const sorted = [String(uid1), String(uid2)].sort();
        return `dm_${sorted[0]}_${sorted[1]}`;
    };

    // Build real destination list: Recent chats + Channels/Groups + All Colleagues
    const { recentChats, directoryContacts, allDestinations } = useMemo(() => {
        const seenDestIds = new Set();
        const recent = [];

        // Active existing conversations from sidebar (sorted newest first), excluding currentChannel
        const sortedConvs = [...(conversations || [])]
            .filter(c => c && c.id && c.id !== currentChannel)
            .sort((a, b) => {
                const ta = a.lastMessageAt ? new Date(a.lastMessageAt).getTime() : 0;
                const tb = b.lastMessageAt ? new Date(b.lastMessageAt).getTime() : 0;
                return tb - ta;
            });

        for (const c of sortedConvs) {
            if (seenDestIds.has(c.id)) continue;
            seenDestIds.add(c.id);
            const isCommon = c.id === 'common';
            const isAdm = c.id === 'admin';
            const channelType = isCommon ? 'common' : isAdm ? 'admin' : 'team';
            const teamNameVal = (isCommon || isAdm) ? null : c.id;

            recent.push({
                id: c.id,
                name: c.title || 'Conversation',
                subtitle: c.type === 'direct' ? (c.subtitle || 'Colleague') : (c.subtitle || 'Group chat'),
                avatarUrl: c.avatarUrl || null,
                icon: c.icon || null,
                kind: isCommon ? 'common' : isAdm ? 'admin' : c.type === 'group' ? 'group' : 'direct',
                channel_type: channelType,
                team_name: teamNameVal,
                partnerId: c.partnerId || null,
            });
        }

        // Add any remaining employees from directory not already in active DMs
        const contacts = [];
        for (const emp of (members || [])) {
            if (!emp?.id) continue;
            if (currentUserId && String(emp.id) === String(currentUserId)) continue;
            const dmId = currentUserId ? resolveDmChannel(currentUserId, emp.id) : `dm_${emp.id}`;
            if (dmId === currentChannel || seenDestIds.has(dmId)) continue;
            seenDestIds.add(dmId);
            contacts.push({
                id: dmId,
                name: emp.name || 'Employee',
                subtitle: emp.job_role || emp.role || 'XPOOL Colleague',
                avatarUrl: emp.avatar_url || null,
                kind: 'direct',
                channel_type: 'team',
                team_name: dmId,
                partnerId: emp.id,
            });
        }

        if (!seenDestIds.has('common') && currentChannel !== 'common') {
            recent.unshift({
                id: 'common',
                name: 'Common Room',
                subtitle: 'Company-wide team room',
                kind: 'common',
                channel_type: 'common',
                team_name: null,
            });
        }
        if (isAdmin && !seenDestIds.has('admin') && currentChannel !== 'admin') {
            recent.push({
                id: 'admin',
                name: 'Admin Room',
                subtitle: 'Management only',
                kind: 'admin',
                channel_type: 'admin',
                team_name: null,
            });
        }

        return {
            recentChats: recent,
            directoryContacts: contacts,
            allDestinations: [...recent, ...contacts],
        };
    }, [conversations, members, currentUserId, currentChannel, isAdmin]);

    const normalizedQuery = searchQuery.trim().toLowerCase();
    const filterList = (items) => {
        if (!normalizedQuery) return items;
        return items.filter(d =>
            (d.name || '').toLowerCase().includes(normalizedQuery) ||
            (d.subtitle || '').toLowerCase().includes(normalizedQuery)
        );
    };

    const visibleRecent = filterList(recentChats);
    const visibleContacts = filterList(directoryContacts);

    const toggleSelect = (id) => {
        setSelectedIds(prev => (
            prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]
        ));
    };

    const selectedObjects = useMemo(
        () => allDestinations.filter(d => selectedIds.includes(d.id)),
        [allDestinations, selectedIds]
    );

    const handleConfirm = async () => {
        if (selectedObjects.length === 0 || forwarding) return;
        setForwarding(true);
        try {
            await onForward(selectedObjects);
            onClose();
        } finally {
            setForwarding(false);
        }
    };

    const renderAvatar = (dest) => {
        if (dest.avatarUrl) {
            return <img src={dest.avatarUrl} alt={dest.name} className="wa-fwd-avatar-img" />;
        }
        if (dest.kind === 'common') {
            return (
                <div className="wa-fwd-avatar-fallback common">
                    <Hash size={18} />
                </div>
            );
        }
        if (dest.kind === 'admin') {
            return (
                <div className="wa-fwd-avatar-fallback admin">
                    <Shield size={18} />
                </div>
            );
        }
        if (dest.kind === 'group') {
            return (
                <div className="wa-fwd-avatar-fallback group">
                    <span>{dest.icon || <Users size={18} />}</span>
                </div>
            );
        }
        return (
            <div className="wa-fwd-avatar-fallback direct">
                {(dest.name || 'U').charAt(0).toUpperCase()}
            </div>
        );
    };

    const renderRow = (dest) => {
        const isChecked = selectedIds.includes(dest.id);
        return (
            <button
                key={dest.id}
                type="button"
                className={`wa-fwd-row ${isChecked ? 'selected' : ''}`}
                onClick={() => toggleSelect(dest.id)}
            >
                <div className="wa-fwd-row-left">
                    <div className="wa-fwd-avatar-wrap">
                        {renderAvatar(dest)}
                    </div>
                    <div className="wa-fwd-row-meta">
                        <span className="wa-fwd-row-name">{dest.name}</span>
                        <span className="wa-fwd-row-sub">{dest.subtitle}</span>
                    </div>
                </div>
                <div className={`wa-fwd-circle-check ${isChecked ? 'checked' : ''}`}>
                    {isChecked && <Check size={14} strokeWidth={3} />}
                </div>
            </button>
        );
    };

    return (
        <div className="wa-forward-screen" onClick={(e) => e.stopPropagation()}>
            {/* Top Navigation Bar matching Forward screen */}
            <div className="wa-fwd-header">
                <button
                    type="button"
                    className="wa-fwd-icon-btn"
                    onClick={onClose}
                    aria-label="Back"
                    title="Back"
                >
                    <ArrowLeft size={22} />
                </button>

                {searchOpen ? (
                    <div className="wa-fwd-search-bar">
                        <input
                            type="text"
                            placeholder="Search name or chat..."
                            value={searchQuery}
                            onChange={(e) => setSearchQuery(e.target.value)}
                            autoFocus
                        />
                        {searchQuery && (
                            <button
                                type="button"
                                className="wa-fwd-search-clear"
                                onClick={() => setSearchQuery('')}
                            >
                                <X size={16} />
                            </button>
                        )}
                    </div>
                ) : (
                    <div className="wa-fwd-title-wrap">
                        <h3>Forward to...</h3>
                        {selectedIds.length > 0 && (
                            <span className="wa-fwd-count-sub">{selectedIds.length} selected</span>
                        )}
                    </div>
                )}

                <button
                    type="button"
                    className="wa-fwd-icon-btn"
                    onClick={() => {
                        if (searchOpen) setSearchQuery('');
                        setSearchOpen(!searchOpen);
                    }}
                    aria-label="Search recipients"
                    title="Search"
                >
                    {searchOpen ? <X size={20} /> : <Search size={20} />}
                </button>
            </div>

            {/* Clean Message Snippet Strip */}
            <div className="wa-fwd-preview-strip">
                <span className="wa-fwd-preview-badge">Forwarding</span>
                <span className="wa-fwd-preview-text">{previewText}</span>
            </div>

            {/* Scrollable Contact / Chat Sections */}
            <div className="wa-fwd-list">
                {visibleRecent.length > 0 && (
                    <div className="wa-fwd-section">
                        <div className="wa-fwd-section-title">Recent chats &amp; channels</div>
                        {visibleRecent.map(renderRow)}
                    </div>
                )}

                {visibleContacts.length > 0 && (
                    <div className="wa-fwd-section">
                        <div className="wa-fwd-section-title">Employees</div>
                        {visibleContacts.map(renderRow)}
                    </div>
                )}

                {visibleRecent.length === 0 && visibleContacts.length === 0 && (
                    <div className="wa-fwd-empty">
                        <Users size={34} />
                        <p>No chats or employees matching "{searchQuery}"</p>
                    </div>
                )}
            </div>

            {/* Bottom Floating Send Bar when 1+ recipient selected */}
            {selectedObjects.length > 0 && (
                <div className="wa-fwd-bottom-bar">
                    <div className="wa-fwd-selected-names">
                        {selectedObjects.map(d => d.name).join(', ')}
                    </div>
                    <button
                        type="button"
                        className="wa-fwd-send-fab"
                        onClick={handleConfirm}
                        disabled={forwarding}
                        title="Forward message"
                    >
                        {forwarding ? <Loader2 size={20} className="animate-spin" /> : <Send size={19} />}
                    </button>
                </div>
            )}
        </div>
    );
}

/**
 * Starred Messages Drawer / Modal
 */
export function WhatsAppStarredModal({ starredMessages = [], onJumpToMessage, onClose }) {
    return (
        <div className="wa-modal-overlay" onClick={onClose}>
            <div className="wa-modal-box wa-starred-modal" onClick={(e) => e.stopPropagation()}>
                <div className="wa-modal-header">
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                        <Star size={18} style={{ color: '#EAB308', fill: '#EAB308' }} />
                        <h3>Starred Messages ({starredMessages.length})</h3>
                    </div>
                    <button type="button" onClick={onClose} className="wa-modal-close">
                        <X size={18} />
                    </button>
                </div>

                <div className="wa-starred-list">
                    {starredMessages.length === 0 ? (
                        <div className="wa-no-data">
                            <Star size={32} style={{ opacity: 0.3, marginBottom: '0.5rem' }} />
                            <p>No starred messages yet</p>
                            <span style={{ fontSize: '0.75rem', color: 'var(--muted-foreground)' }}>Hover over any message and click Star to save it here.</span>
                        </div>
                    ) : (
                        starredMessages.map(msg => {
                            let textPreview = msg.content;
                            try {
                                if (typeof msg.content === 'string' && (msg.content.startsWith('{') || msg.content.startsWith('['))) {
                                    const parsed = JSON.parse(msg.content);
                                    textPreview = parsed.text || parsed.file_name || '[Media message]';
                                }
                            } catch {
                                // Ignore non-JSON raw text message preview
                            }

                            return (
                                <div key={msg.id} className="wa-starred-item" onClick={() => { onJumpToMessage(msg.id); onClose(); }}>
                                    <div className="wa-starred-item-header">
                                        <span className="wa-starred-sender">{msg.sender_name}</span>
                                        <span className="wa-starred-time">
                                            {new Date(msg.created_at).toLocaleDateString([], { month: 'short', day: 'numeric' })} at {new Date(msg.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                                        </span>
                                    </div>
                                    <div className="wa-starred-item-content">
                                        {textPreview}
                                    </div>
                                    <div className="wa-starred-item-footer">
                                        <span className="wa-jump-link">Jump to message <ArrowRight size={12} /></span>
                                    </div>
                                </div>
                            );
                        })
                    )}
                </div>
            </div>
        </div>
    );
}

/**
 * Pinned Message Banner at top of chat
 */
export function WhatsAppPinnedBanner({ pinnedMessage, onJumpToMessage, onUnpin, isAdmin }) {
    if (!pinnedMessage) return null;

    let pinnedPreview = pinnedMessage.content;
    try {
        if (typeof pinnedMessage.content === 'string' && (pinnedMessage.content.startsWith('{') || pinnedMessage.content.startsWith('['))) {
            const parsed = JSON.parse(pinnedMessage.content);
            pinnedPreview = parsed.text || parsed.file_name || '[Media message]';
        }
    } catch {
        // Ignore non-JSON raw text pinned message preview
    }

    return (
        <div className="wa-pinned-banner">
            <div className="wa-pinned-left" onClick={() => onJumpToMessage(pinnedMessage.id)}>
                <div className="wa-pinned-icon">
                    <Pin size={15} style={{ color: '#EAB308', fill: '#EAB308' }} />
                </div>
                <div className="wa-pinned-details">
                    <span className="wa-pinned-title">Pinned Message</span>
                    <span className="wa-pinned-text">
                        <strong>{pinnedMessage.sender_name}:</strong> {pinnedPreview}
                    </span>
                </div>
            </div>
            {isAdmin && (
                <button 
                    type="button" 
                    onClick={onUnpin} 
                    className="wa-pinned-unpin-btn" 
                    title="Unpin message"
                >
                    <X size={14} />
                </button>
            )}
        </div>
    );
}

const GROUP_ICONS = ['🚀', '💻', '🎯', '📢', '💡', '🔥', '🏆', '👥', '⚡', '🌟', '💼', '☕'];

/**
 * WhatsApp Create New Group Modal (for Admins)
 */
export function WhatsAppNewGroupModal({ members = [], currentUser, onCreateGroup, onClose }) {
    const [groupName, setGroupName] = useState('');
    const [description, setDescription] = useState('');
    const [selectedIcon, setSelectedIcon] = useState('👥');
    const [selectedMemberIds, setSelectedMemberIds] = useState(() =>
        currentUser?.id ? [currentUser.id] : []
    );
    const [searchQuery, setSearchQuery] = useState('');
    const [selectedRoleFilter, setSelectedRoleFilter] = useState('All');
    const [creating, setCreating] = useState(false);
    const [nameError, setNameError] = useState('');
    const groupNameInputRef = useRef(null);

    // Extract unique roles with counts for quick filter chips
    const roleCategories = useMemo(() => {
        const map = new Map();
        members.forEach(m => {
            const role = (m.job_role || m.role || 'Staff').trim();
            map.set(role, (map.get(role) || 0) + 1);
        });
        return [
            { role: 'All', count: members.length },
            ...Array.from(map.entries()).map(([role, count]) => ({ role, count }))
        ];
    }, [members]);

    // Enhanced filter: matches role filter pill, role name, employee_id, and contact name
    const filteredMembers = useMemo(() => {
        const q = searchQuery.toLowerCase().trim();
        return members.filter(m => {
            if (selectedRoleFilter !== 'All') {
                const r = (m.job_role || m.role || 'Staff').trim().toLowerCase();
                if (r !== selectedRoleFilter.toLowerCase()) return false;
            }
            if (!q) return true;
            const nameMatch = m.name?.toLowerCase().includes(q);
            const jobRoleMatch = m.job_role?.toLowerCase().includes(q);
            const roleMatch = m.role?.toLowerCase().includes(q);
            const empIdMatch = m.employee_id?.toLowerCase().includes(q);
            return Boolean(nameMatch || jobRoleMatch || roleMatch || empIdMatch);
        });
    }, [members, searchQuery, selectedRoleFilter]);

    const toggleMember = (id) => {
        if (id === currentUser?.id) return;
        if (selectedMemberIds.includes(id)) {
            setSelectedMemberIds(prev => prev.filter(mId => mId !== id));
        } else {
            setSelectedMemberIds(prev => [...prev, id]);
        }
    };

    // Filtered members excluding current user (creator)
    const nonSelfFiltered = useMemo(() => {
        return filteredMembers.filter(m => m.id !== currentUser?.id && m.employee_id !== currentUser?.employee_id);
    }, [filteredMembers, currentUser?.id, currentUser?.employee_id]);

    const isAllFilteredSelected = nonSelfFiltered.length > 0 && 
        nonSelfFiltered.every(m => selectedMemberIds.includes(m.id));

    const handleSelectAllFiltered = () => {
        const targetIds = nonSelfFiltered.map(m => m.id);
        if (isAllFilteredSelected) {
            setSelectedMemberIds(prev => prev.filter(id => id === currentUser?.id || !targetIds.includes(id)));
        } else {
            setSelectedMemberIds(prev => Array.from(new Set([...prev, ...targetIds])));
        }
    };

    const handleCreate = async (e) => {
        e.preventDefault();
        if (!groupName.trim()) {
            setNameError('Please enter a group name');
            groupNameInputRef.current?.focus();
            return;
        }
        setCreating(true);
        const data = {
            name: groupName.trim(),
            description: description.trim(),
            icon: selectedIcon,
            members: selectedMemberIds
        };
        onClose();
        try {
            await onCreateGroup(data);
        } catch (err) {
            console.error('Group creation error:', err);
        } finally {
            setCreating(false);
        }
    };

    return (
        <div className="wa-modal-overlay" onClick={onClose}>
            <div className="wa-modal-box wa-new-group-modal" onClick={(e) => e.stopPropagation()}>
                <div className="wa-modal-header">
                    <div className="wa-modal-header-left">
                        <div className="wa-modal-header-icon emerald">
                            <UserPlus size={18} />
                        </div>
                        <div className="wa-modal-title-wrap">
                            <h3>Create New Group</h3>
                            <span>Set group details and pick members</span>
                        </div>
                    </div>
                    <button type="button" onClick={onClose} className="wa-modal-close" aria-label="Close">
                        <X size={18} />
                    </button>
                </div>

                <form onSubmit={handleCreate} noValidate className="wa-new-group-form">
                    <div className="wa-new-group-body">
                        {/* Group Icon, Name & Description */}
                        <div className="wa-group-identity-card">
                            <div className="wa-group-top-inputs-row">
                                <span className="wa-group-selected-icon" title="Group icon">
                                    {selectedIcon}
                                </span>
                                <div className="wa-group-subject-wrap">
                                    <input
                                        ref={groupNameInputRef}
                                        type="text"
                                        placeholder="Group name (e.g. Dev Team)"
                                        value={groupName}
                                        onChange={(e) => {
                                            setGroupName(e.target.value);
                                            if (nameError && e.target.value.trim()) setNameError('');
                                        }}
                                        className={`wa-group-title-input ${nameError ? 'has-error' : ''}`}
                                        aria-label="Group subject"
                                    />
                                    {nameError && (
                                        <span className="wa-group-input-error">{nameError}</span>
                                    )}
                                </div>
                            </div>

                            <input
                                type="text"
                                placeholder="Group description (optional)"
                                value={description}
                                onChange={(e) => setDescription(e.target.value)}
                                className="wa-group-desc-input"
                                aria-label="Group description"
                            />

                            {/* Compact Single-Row Horizontal Emoji Picker */}
                            <div className="wa-icon-palette-strip" role="radiogroup" aria-label="Choose group icon">
                                {GROUP_ICONS.map(emoji => (
                                    <button
                                        key={emoji}
                                        type="button"
                                        className={`wa-palette-btn ${selectedIcon === emoji ? 'active' : ''}`}
                                        onClick={() => setSelectedIcon(emoji)}
                                        aria-label={`Select icon ${emoji}`}
                                    >
                                        {emoji}
                                    </button>
                                ))}
                            </div>
                        </div>

                        {/* Selected Members Chips */}
                        <div className="wa-group-selected-chips">
                            <span className="wa-chips-label">
                                Participants ({selectedMemberIds.length} selected)
                            </span>
                            <div className="wa-chips-list">
                                {selectedMemberIds.map(id => {
                                    const m = members.find(mem => mem.id === id) || (id === currentUser?.id ? currentUser : null);
                                    if (!m) return null;
                                    const isMe = id === currentUser?.id;
                                    return (
                                        <span key={id} className="wa-member-chip">
                                            <span>{m.name}{isMe ? ' (You)' : ''}</span>
                                            {!isMe && (
                                                <button
                                                    type="button"
                                                    onClick={() => toggleMember(id)}
                                                    aria-label={`Remove ${m.name}`}
                                                >
                                                    <X size={12} />
                                                </button>
                                            )}
                                        </span>
                                    );
                                })}
                            </div>
                        </div>

                        {/* Member Search & Role Filters */}
                        <div className="wa-group-members-select-section">
                            <div className="wa-member-search-box">
                                <Search size={15} className="wa-search-bar-icon" />
                                <input
                                    type="text"
                                    placeholder="Search by name, role, or ID..."
                                    value={searchQuery}
                                    onChange={(e) => setSearchQuery(e.target.value)}
                                    aria-label="Search group members"
                                />
                                {searchQuery && (
                                    <button
                                        type="button"
                                        onClick={() => setSearchQuery('')}
                                        className="wa-search-clear"
                                        aria-label="Clear search"
                                    >
                                        <X size={13} />
                                    </button>
                                )}
                            </div>

                            {/* Quick Role Filter Pills */}
                            <div className="wa-modal-role-pills">
                                {roleCategories.map(({ role, count }) => (
                                    <button
                                        key={role}
                                        type="button"
                                        className={`wa-role-pill-btn ${selectedRoleFilter === role ? 'active' : ''}`}
                                        onClick={() => setSelectedRoleFilter(role)}
                                    >
                                        <span>{role}</span>
                                        <span className="wa-pill-count">{count}</span>
                                    </button>
                                ))}
                            </div>

                            {/* Matching Summary & Select All toolbar */}
                            <div className="wa-role-search-summary-bar">
                                <span className="wa-role-summary-text">
                                    <strong>{filteredMembers.length}</strong> {filteredMembers.length === 1 ? 'member' : 'members'} found
                                    {searchQuery.trim() ? ` matching "${searchQuery}"` : selectedRoleFilter !== 'All' ? ` in ${selectedRoleFilter}` : ''}
                                </span>
                                {nonSelfFiltered.length > 0 && (
                                    <button
                                        type="button"
                                        className="wa-select-all-role-btn"
                                        onClick={handleSelectAllFiltered}
                                    >
                                        {isAllFilteredSelected ? 'Deselect View' : `Select All (${nonSelfFiltered.length})`}
                                    </button>
                                )}
                            </div>

                            <div className="wa-members-checkbox-list">
                                {filteredMembers.length === 0 ? (
                                    <div className="wa-no-members-found">
                                        <Users size={30} style={{ opacity: 0.4, marginBottom: '0.4rem' }} />
                                        <p>No employees found matching "{searchQuery || selectedRoleFilter}"</p>
                                        {selectedRoleFilter !== 'All' && (
                                            <button
                                                type="button"
                                                className="wa-reset-role-filter-btn"
                                                onClick={() => { setSelectedRoleFilter('All'); setSearchQuery(''); }}
                                            >
                                                Show All Staff
                                            </button>
                                        )}
                                    </div>
                                ) : (
                                    filteredMembers.map(member => {
                                        const isSelected = selectedMemberIds.includes(member.id);
                                        const isMe = member.id === currentUser?.id;
                                        const isMemAdmin = String(member.role || '').toLowerCase() === 'admin';
                                        return (
                                            <div
                                                key={member.id}
                                                className={`wa-member-check-row ${isSelected ? 'selected' : ''}`}
                                                onClick={() => toggleMember(member.id)}
                                                role="checkbox"
                                                aria-checked={isSelected}
                                                tabIndex={0}
                                                onKeyDown={(ev) => {
                                                    if (ev.key === 'Enter' || ev.key === ' ') {
                                                        ev.preventDefault();
                                                        toggleMember(member.id);
                                                    }
                                                }}
                                            >
                                                <div className={`wa-member-check-box-square ${isSelected ? 'checked' : ''} ${isMe ? 'disabled' : ''}`}>
                                                    {isSelected && <Check size={12} strokeWidth={3} />}
                                                </div>

                                                <div className="wa-member-avatar">
                                                    {member.avatar_url ? (
                                                        <img src={member.avatar_url} alt={member.name} />
                                                    ) : (
                                                        member.name?.charAt(0)?.toUpperCase() || 'U'
                                                    )}
                                                </div>
                                                <div className="wa-member-check-info">
                                                    <div className="wa-member-check-top">
                                                        <span className="wa-member-name">
                                                            {member.name}
                                                        </span>
                                                        {isMe && <span className="wa-badge-admin-self">(You)</span>}
                                                        {!isMe && isMemAdmin && <span className="wa-badge-admin-tag">Admin</span>}
                                                    </div>
                                                    <div className="wa-member-id-line">
                                                        <span className="wa-member-id-pill" title="Employee ID">
                                                            {member.employee_id || 'N/A'}
                                                        </span>
                                                        <span className="wa-member-role-pill" title="Job Role">
                                                            <Briefcase size={10} />
                                                            <span>{member.job_role || 'Staff'}</span>
                                                        </span>
                                                    </div>
                                                </div>
                                            </div>
                                        );
                                    })
                                )}
                            </div>
                        </div>
                    </div>

                    <div className="wa-modal-footer">
                        <button type="button" onClick={onClose} className="btn-cancel">
                            Cancel
                        </button>
                        <button
                            type="submit"
                            disabled={creating}
                            className="btn-confirm wa-create-group-submit"
                        >
                            {creating ? 'Creating...' : `Create Group (${selectedMemberIds.length})`}
                        </button>
                    </div>
                </form>
            </div>
        </div>
    );
}

/**
 * WhatsApp Group Info Drawer / Modal
 */
export function WhatsAppGroupInfoModal({ 
    group, 
    members = [], 
    currentUser, 
    isAdmin, 
    onAddMembers, 
    onRemoveMember, 
    onDeleteGroup, 
    onClose,
    initialOpenAdd = false
}) {
    const [showAddMembersPanel, setShowAddMembersPanel] = useState(initialOpenAdd);
    const [searchAddQuery, setSearchAddQuery] = useState('');
    const [selectedNewMemberIds, setSelectedNewMemberIds] = useState([]);
    const [isSubmitting, setIsSubmitting] = useState(false);

    if (!group) return null;

    const currentMemberIds = group.members || [];
    const groupMembers = currentMemberIds.map(mId => {
        return members.find(m => m.id === mId || m.employee_id === mId) || { id: mId, name: 'Office Staff', job_role: 'Member' };
    });

    // Employees who are NOT yet members of this group
    const nonMembers = members.filter(m => 
        !currentMemberIds.includes(m.id) && !currentMemberIds.includes(m.employee_id)
    );

    const filteredNonMembers = nonMembers.filter(m =>
        !searchAddQuery.trim() ||
        m.name?.toLowerCase().includes(searchAddQuery.toLowerCase()) ||
        m.job_role?.toLowerCase().includes(searchAddQuery.toLowerCase()) ||
        m.employee_id?.toLowerCase().includes(searchAddQuery.toLowerCase())
    );

    const toggleNewMember = (id) => {
        if (selectedNewMemberIds.includes(id)) {
            setSelectedNewMemberIds(prev => prev.filter(mId => mId !== id));
        } else {
            setSelectedNewMemberIds(prev => [...prev, id]);
        }
    };

    const handleConfirmAddMembers = async () => {
        if (selectedNewMemberIds.length === 0) return;
        const toAdd = [...selectedNewMemberIds];
        setSelectedNewMemberIds([]);
        setShowAddMembersPanel(false);
        if (onClose) {
            onClose();
        }
        setIsSubmitting(true);
        try {
            if (onAddMembers) {
                await onAddMembers(group.id, toAdd);
            }
        } catch (err) {
            console.error('Failed to add members:', err);
        } finally {
            setIsSubmitting(false);
        }
    };

    const handleRemove = async (memberId, memberName) => {
        if (window.confirm(`Are you sure you want to remove "${memberName}" from group "${group.name}"?`)) {
            try {
                if (onRemoveMember) {
                    await onRemoveMember(group.id, memberId);
                }
            } catch (err) {
                console.error('Failed to remove member:', err);
            }
        }
    };

    const handleDelete = async () => {
        if (window.confirm(`⚠️ PERMANENT ACTION: Are you sure you want to delete group "${group.name}"?\n\nThis group will be deleted from ALL employees' phones/screens immediately.`)) {
            try {
                if (onDeleteGroup) {
                    await onDeleteGroup(group.id);
                }
                onClose();
            } catch (err) {
                console.error('Failed to delete group:', err);
            }
        }
    };

    return (
        <div className="wa-modal-overlay" onClick={onClose}>
            <div className="wa-modal-box wa-group-info-modal" onClick={(e) => e.stopPropagation()}>
                <div className="wa-modal-header">
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
                        <Info size={19} className="text-emerald-500" />
                        <h3>Group Info</h3>
                    </div>
                    <button type="button" onClick={onClose} className="wa-modal-close">
                        <X size={18} />
                    </button>
                </div>

                <div className="wa-group-info-body">
                    {/* Header: Icon, Name, Count */}
                    <div className="wa-group-info-header">
                        <div className="wa-group-avatar-large" style={{ overflow: 'hidden', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                            {(group.avatar_url || (typeof group.icon === 'string' && group.icon.startsWith('http'))) ? (
                                <img 
                                    src={group.avatar_url || group.icon} 
                                    alt={group.name} 
                                    style={{ width: '100%', height: '100%', objectFit: 'cover', borderRadius: '50%' }} 
                                />
                            ) : (
                                group.icon || '👥'
                            )}
                        </div>
                        <h2 className="wa-group-info-title">{group.name}</h2>
                        <span className="wa-group-info-meta">
                            Group &bull; {groupMembers.length} participants
                        </span>
                        {group.created_by_name && (
                            <span style={{ fontSize: '0.75rem', color: 'var(--muted-foreground)', marginTop: '0.2rem' }}>
                                Created by {group.created_by_name}
                            </span>
                        )}
                        {group.description && (
                            <p className="wa-group-info-desc">{group.description}</p>
                        )}
                    </div>

                    {/* Admin Add Participant Button & Section */}
                    {isAdmin && (
                        <div className="wa-group-admin-actions" style={{ padding: '0.75rem 1.25rem', borderBottom: '1px solid var(--border)' }}>
                            {!showAddMembersPanel ? (
                                <button 
                                    type="button" 
                                    onClick={() => setShowAddMembersPanel(true)}
                                    className="wa-add-participant-trigger-btn"
                                    style={{
                                        display: 'flex',
                                        alignItems: 'center',
                                        gap: '0.6rem',
                                        width: '100%',
                                        padding: '0.65rem 0.85rem',
                                        borderRadius: '10px',
                                        background: 'rgba(0, 168, 132, 0.08)',
                                        color: '#00a884',
                                        border: '1px dashed #00a884',
                                        fontWeight: '600',
                                        fontSize: '0.85rem',
                                        cursor: 'pointer'
                                    }}
                                >
                                    <UserPlus size={17} /> Add Participants ({nonMembers.length} available)
                                </button>
                            ) : (
                                <div className="wa-add-members-panel" style={{ background: 'var(--card)', borderRadius: '10px', padding: '0.75rem', border: '1px solid var(--border)' }}>
                                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.5rem' }}>
                                        <span style={{ fontSize: '0.82rem', fontWeight: '700' }}>Select Employees to Add</span>
                                        <button 
                                            type="button" 
                                            onClick={() => { setShowAddMembersPanel(false); setSelectedNewMemberIds([]); }}
                                            style={{ background: 'transparent', border: 'none', cursor: 'pointer', color: 'var(--muted-foreground)' }}
                                        >
                                            <X size={15} />
                                        </button>
                                    </div>

                                    {/* Search Input */}
                                    <div className="wa-member-search-box" style={{ marginBottom: '0.6rem' }}>
                                        <Search size={13} className="text-muted" />
                                        <input 
                                            type="text" 
                                            placeholder="Search staff to add..."
                                            value={searchAddQuery}
                                            onChange={(e) => setSearchAddQuery(e.target.value)}
                                            style={{ fontSize: '0.8rem' }}
                                        />
                                        {searchAddQuery && (
                                            <button type="button" onClick={() => setSearchAddQuery('')}>
                                                <X size={11} />
                                            </button>
                                        )}
                                    </div>

                                    {/* Non-members checkbox list */}
                                    <div style={{ maxHeight: '180px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '0.4rem', marginBottom: '0.6rem' }}>
                                        {filteredNonMembers.length === 0 ? (
                                            <div style={{ padding: '1rem', textAlign: 'center', fontSize: '0.78rem', color: 'var(--muted-foreground)' }}>
                                                {nonMembers.length === 0 ? 'All office employees are already in this group.' : 'No matching employees found.'}
                                            </div>
                                        ) : (
                                            filteredNonMembers.map(emp => {
                                                const isSelected = selectedNewMemberIds.includes(emp.id);
                                                return (
                                                    <div 
                                                        key={emp.id}
                                                        onClick={() => toggleNewMember(emp.id)}
                                                        style={{
                                                            display: 'flex',
                                                            alignItems: 'center',
                                                            justifyContent: 'space-between',
                                                            padding: '0.4rem 0.6rem',
                                                            borderRadius: '8px',
                                                            background: isSelected ? 'rgba(0, 168, 132, 0.12)' : 'transparent',
                                                            cursor: 'pointer',
                                                            border: isSelected ? '1px solid #00a884' : '1px solid transparent'
                                                        }}
                                                    >
                                                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                                                            <div className="wa-member-avatar" style={{ width: '28px', height: '28px', fontSize: '0.75rem' }}>
                                                                {emp.avatar_url ? <img src={emp.avatar_url} alt={emp.name} /> : emp.name?.charAt(0)}
                                                            </div>
                                                            <div>
                                                                <div style={{ fontSize: '0.8rem', fontWeight: '600' }}>{emp.name}</div>
                                                                <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', marginTop: '2px' }}>
                                                                    <span className="wa-member-id-pill" style={{ fontSize: '0.65rem', padding: '1px 5px' }}>
                                                                        ID: {emp.employee_id || 'N/A'}
                                                                    </span>
                                                                    <span style={{ fontSize: '0.7rem', color: 'var(--muted-foreground)' }}>{emp.job_role || 'Staff'}</span>
                                                                </div>
                                                            </div>
                                                        </div>
                                                        <input 
                                                            type="checkbox" 
                                                            checked={isSelected}
                                                            onChange={() => {}}
                                                            style={{ cursor: 'pointer', accentColor: '#00a884' }}
                                                        />
                                                    </div>
                                                );
                                            })
                                        )}
                                    </div>

                                    {/* Action Buttons */}
                                    <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.5rem' }}>
                                        <button 
                                            type="button" 
                                            onClick={() => { setShowAddMembersPanel(false); setSelectedNewMemberIds([]); }}
                                            className="btn-cancel"
                                            style={{ padding: '0.35rem 0.75rem', fontSize: '0.78rem' }}
                                        >
                                            Cancel
                                        </button>
                                        <button 
                                            type="button" 
                                            disabled={selectedNewMemberIds.length === 0 || isSubmitting}
                                            onClick={handleConfirmAddMembers}
                                            className="btn-confirm"
                                            style={{ padding: '0.35rem 0.85rem', fontSize: '0.78rem' }}
                                        >
                                            {isSubmitting ? 'Adding to Group...' : `Add to Group (${selectedNewMemberIds.length})`}
                                        </button>
                                    </div>
                                </div>
                            )}
                        </div>
                    )}

                    {/* Participants Section */}
                    <div className="wa-group-participants-section">
                        <h4>{groupMembers.length} PARTICIPANTS</h4>
                        <div className="wa-group-participants-list">
                            {groupMembers.map(m => {
                                const isMe = m.id === currentUser?.id || m.employee_id === currentUser?.employee_id;
                                const isCreator = m.id === group.created_by;
                                return (
                                    <div key={m.id} className="wa-participant-row" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0.55rem 1.25rem' }}>
                                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
                                            <div className="wa-member-avatar">
                                                {m.avatar_url ? (
                                                    <img src={m.avatar_url} alt={m.name} />
                                                ) : (
                                                    m.name?.charAt(0)
                                                )}
                                            </div>
                                            <div className="wa-member-details">
                                                <span className="wa-member-name">
                                                    {m.name} {isMe && <span style={{ color: 'var(--muted-foreground)', fontSize: '0.75rem' }}>(You)</span>}
                                                </span>
                                                <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', marginTop: '2px' }}>
                                                    <span className="wa-member-id-pill" style={{ fontSize: '0.65rem', padding: '1px 5px' }}>
                                                        ID: {m.employee_id || 'N/A'}
                                                    </span>
                                                    <span className="wa-member-role">{m.job_role || 'Staff'}</span>
                                                </div>
                                            </div>
                                        </div>

                                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                                            {(isCreator || m.role === 'admin') && (
                                                <span className="wa-group-admin-badge" style={{ fontSize: '0.68rem', padding: '2px 6px' }}>
                                                    {isCreator ? 'Group Admin' : 'Admin'}
                                                </span>
                                            )}

                                            {/* Admin Remove Member Option */}
                                            {isAdmin && !isCreator && (
                                                <button 
                                                    type="button" 
                                                    onClick={() => handleRemove(m.id, m.name)}
                                                    title={`Remove ${m.name} from group`}
                                                    style={{
                                                        display: 'flex',
                                                        alignItems: 'center',
                                                        gap: '0.25rem',
                                                        padding: '0.3rem 0.55rem',
                                                        borderRadius: '6px',
                                                        background: 'rgba(239, 68, 68, 0.08)',
                                                        color: '#ef4444',
                                                        border: '1px solid rgba(239, 68, 68, 0.2)',
                                                        fontSize: '0.72rem',
                                                        fontWeight: '600',
                                                        cursor: 'pointer',
                                                        transition: 'all 0.15s ease'
                                                    }}
                                                >
                                                    <UserMinus size={12} /> Remove
                                                </button>
                                            )}
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    </div>

                    {/* Danger Zone: Delete Group for Everyone (Admin only) */}
                    {isAdmin && (
                        <div className="wa-group-danger-zone" style={{ padding: '1.25rem', borderTop: '1px solid var(--border)', textAlign: 'center' }}>
                            <button 
                                type="button" 
                                onClick={handleDelete}
                                className="wa-delete-group-btn"
                                style={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    gap: '0.5rem',
                                    width: '100%',
                                    padding: '0.75rem 1rem',
                                    borderRadius: '10px',
                                    background: 'rgba(239, 68, 68, 0.1)',
                                    color: '#ef4444',
                                    border: '1px solid rgba(239, 68, 68, 0.3)',
                                    fontWeight: '700',
                                    fontSize: '0.85rem',
                                    cursor: 'pointer',
                                    transition: 'all 0.2s ease'
                                }}
                            >
                                <Trash2 size={16} /> Delete Group for Everyone
                            </button>
                            <span style={{ display: 'block', fontSize: '0.72rem', color: 'var(--muted-foreground)', marginTop: '0.4rem' }}>
                                Removes the group and all its history from all participants' screens.
                            </span>
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
}

