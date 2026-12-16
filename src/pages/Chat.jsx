import React, { useState, useEffect, useRef, useMemo } from 'react';
import { useLocation, useSearchParams } from 'react-router-dom';
import Layout from '../components/Layout';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { supabase } from '../lib/supabase';
import { isNetworkPaused, logUnexpectedError, onNetworkRecovered } from '../utils/networkGuard';
import { 
    Send, Mic, Square, Trash2, Paperclip, Smile, MoreVertical, 
    CornerUpLeft, Copy, Star, Pin, Edit3, Check, CheckCheck, 
    Download, FileText, Image as ImageIcon, ArrowLeft, X, AlertCircle, 
    RefreshCw, ChevronDown, Users, Hash, Shield, MessageSquare, 
    Plus, ArrowDown, ExternalLink, UserPlus, Info, Camera
} from 'lucide-react';
import ChatConversationsList from '../components/chat/ChatConversationsList';
import ChatHeader from '../components/chat/ChatHeader';
import ChatRightPanel from '../components/chat/ChatRightPanel';
import NewChatModal from '../components/chat/NewChatModal';
import AddGroupMembersModal from '../components/chat/AddGroupMembersModal';
import WhatsAppGroupProfileModal from '../components/chat/WhatsAppGroupProfileModal';
import AttachmentMenu from '../components/chat/AttachmentMenu';
import PhotoPreviewModal from '../components/chat/PhotoPreviewModal';
import DocumentPreviewModal from '../components/chat/DocumentPreviewModal';
import OpenWithModal from '../components/chat/OpenWithModal';
import WhatsAppMediaGrid from '../components/chat/WhatsAppMediaGrid';
import WhatsAppDocumentBubble from '../components/chat/WhatsAppDocumentBubble';
import LiveCameraModal from '../components/chat/LiveCameraModal';
import ImageCropModal from '../components/ImageCropModal';
import { 
    WhatsAppVoicePlayer, WhatsAppMediaLightbox, 
    WhatsAppReactionsModal, WhatsAppForwardModal, WhatsAppStarredModal, 
    WhatsAppPinnedBanner, WhatsAppNewGroupModal, WhatsAppGroupInfoModal
} from '../components/chat/WhatsAppComponents';
import { QUICK_REACTIONS } from '../components/chat/emojiConstants';
import { 
    parseMessageContent, getDmChannelId, getDmPartnerId, 
    uploadChatFile, uploadMultipleFiles, uploadGroupIcon, formatBytes, getDateDivider 
} from '../services/chat/chatService';
import { createNotification, createMultipleNotifications, NOTIFICATION_TYPES } from '../services/notificationService';
import { triggerLocalNotification } from '../services/localNotificationService';
import { clearDeliveredChatNotifications } from '../services/pushNotificationService';
import { fetchEmployeesDirectory } from '../services/employeeDirectoryService';
import { openFileWithAppChooser } from '../utils/appOpener';
import { Capacitor, registerPlugin } from '@capacitor/core';

const SoftKeyboardPlugin = registerPlugin('SoftKeyboard');
import './Chat.css';

// WhatsApp teammate sender color palette for group chats
const SENDER_COLORS = [
    '#00a884', '#e542a3', '#53bdeb', '#ff8559', 
    '#a695e7', '#f4a742', '#26c281', '#3498db', '#e67e22'
];

export default function Chat() {
    const { user, updateUser } = useAuth();
    const location = useLocation();
    const [searchParams] = useSearchParams();
    const toast = useToast();
    const showToast = toast?.showToast || ((msg, type = 'info') => {
        if (toast && toast[type]) return toast[type](msg);
        if (toast && toast.info) return toast.info(msg);
        console.log(`[Toast ${type}]:`, msg);
    });

    // Active Channel / Conversation ID:
    // 'common', 'admin', 'team', or 'grp_...' or 'dm_uuid1_uuid2'
    const [activeChannelId, setActiveChannelId] = useState('common');
    const [mobileViewActive, setMobileViewActive] = useState(false); // Mobile drilldown state
    const [isRightPanelOpen, setIsRightPanelOpen] = useState(false); // Desktop 3rd column toggle

    // Handle deep-link or notification click to open specific chat channel & switch to mobile conversation view
    useEffect(() => {
        const queryChannelId = searchParams.get('channelId') || location.state?.channelId || localStorage.getItem('xoffice_active_chat_channel');
        if (queryChannelId) {
            console.log('[Chat] Auto-activating channel from notification:', queryChannelId);
            setActiveChannelId(queryChannelId);
            setMobileViewActive(true);
            try {
                localStorage.removeItem('xoffice_active_chat_channel');
            } catch (storageErr) {
                console.warn('Could not clear cached chat channel:', storageErr);
            }
        }

        const handleDirectChannelOpen = (e) => {
            const chan = e.detail?.channelId;
            if (chan) {
                console.log('[Chat] Received xoffice:open-chat-channel event:', chan);
                setActiveChannelId(chan);
                setMobileViewActive(true);
            }
        };

        window.addEventListener('xoffice:open-chat-channel', handleDirectChannelOpen);
        return () => window.removeEventListener('xoffice:open-chat-channel', handleDirectChannelOpen);
    }, [searchParams, location.state, location.search]);

    // Data States
    const [allMessages, setAllMessages] = useState([]);
    const [activeMessages, setActiveMessages] = useState([]);
    const [members, setMembers] = useState([]);
    const [groups, setGroups] = useState([]);
    const [loading, setLoading] = useState(true);
    const [fetchError, setFetchError] = useState(null);

    // Clear delivered status bar notifications & track active chat room for suppression
    useEffect(() => {
        if (typeof window !== 'undefined') {
            window.__xofficeActiveChatChannel = activeChannelId;
        }
        if (activeChannelId) {
            clearDeliveredChatNotifications(activeChannelId);
        }
        return () => {
            if (typeof window !== 'undefined') {
                window.__xofficeActiveChatChannel = null;
            }
        };
    }, [activeChannelId, activeMessages.length]);

    // Multi-Select Messages Mode
    const [isSelectMode, setIsSelectMode] = useState(false);
    const [selectedMsgIds, setSelectedMsgIds] = useState(new Set());

    // Input & Messaging States
    const [newMessage, setNewMessage] = useState('');
    const [replyingTo, setReplyingTo] = useState(null);
    const [isRecording, setIsRecording] = useState(false);
    const [recordingSeconds, setRecordingSeconds] = useState(0);
    const [showAttachMenu, setShowAttachMenu] = useState(false);
    const [selectedPhotos, setSelectedPhotos] = useState([]); // [{ file, previewUrl, id }]
    const selectedPhotosRef = useRef([]);
    selectedPhotosRef.current = selectedPhotos;

    useEffect(() => {
        return () => {
            selectedPhotosRef.current.forEach((p) => {
                if (p?.previewUrl) URL.revokeObjectURL(p.previewUrl);
            });
        };
    }, []);
    const [selectedDocs, setSelectedDocs] = useState([]); // File[]
    const [isUploadingMedia, setIsUploadingMedia] = useState(false);
    const [editingMessageId, setEditingMessageId] = useState(null);
    const [editingText, setEditingText] = useState('');
    const [activeDropdown, setActiveDropdown] = useState({ id: null, openUp: false });
    const activeDropdownMsgId = activeDropdown.id;
    const setActiveDropdownMsgId = (id) => {
        if (!id) setActiveDropdown({ id: null, openUp: false });
        else setActiveDropdown({ id, openUp: false });
    };

    // Modals & Lightbox
    const [lightboxMedia, setLightboxMedia] = useState(null);
    const [openWithDoc, setOpenWithDoc] = useState(null);
    const [activeReactionsModal, setActiveReactionsModal] = useState(null);
    const [forwardMessage, setForwardMessage] = useState(null);
    const [showStarredModal, setShowStarredModal] = useState(false);
    const [showNewChatModal, setShowNewChatModal] = useState(false);
    const [showNewGroupModal, setShowNewGroupModal] = useState(false);
    const [showGroupInfoModal, setShowGroupInfoModal] = useState(false);
    const [showGroupProfileModal, setShowGroupProfileModal] = useState(false);
    const [showAddMembersModal, setShowAddMembersModal] = useState(false);
    const [initialAddMembers, setInitialAddMembers] = useState(false);
    const [isLiveCameraOpen, setIsLiveCameraOpen] = useState(false);

    // Local Storage Flags
    const [starredIds, setStarredIds] = useState([]);
    const [deletedForMeIds, setDeletedForMeIds] = useState([]);
    const [pinnedChannelIds, setPinnedChannelIds] = useState([]);
    const [showScrollBottom, setShowScrollBottom] = useState(false);
    const [highlightedMsgId, setHighlightedMsgId] = useState(null);

    // Realtime Presence & Typing
    const [onlineUserIds, setOnlineUserIds] = useState(new Set());
    const [typingUsersByChannel, setTypingUsersByChannel] = useState({});

    // Refs
    const messagesEndRef = useRef(null);
    const messagesContainerRef = useRef(null);
    const photosInputRef = useRef(null);
    const docInputRef = useRef(null);
    const videoInputRef = useRef(null);
    const cameraInputRef = useRef(null);
    const inputRef = useRef(null);
    const editInputRef = useRef(null);
    const mediaRecorderRef = useRef(null);
    const audioChunksRef = useRef([]);
    const isRecordingCancelledRef = useRef(false);
    const recordingTimerRef = useRef(null);
    const recordingSecondsRef = useRef(0);
    const typingTimeoutRef = useRef(null);
    const presenceChannelRef = useRef(null);
    const lastMicErrorRef = useRef(0);

    const isAdmin = user?.role === 'admin';

    // Get current user guaranteed UUID
    const currentUserId = useMemo(() => {
        if (user?.id && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(user.id)) {
            return user.id;
        }
        const found = members.find(m => m.employee_id === user?.employee_id || m.name === user?.name);
        if (found?.id) return found.id;
        return user?.id || null;
    }, [user?.id, user?.employee_id, user?.name, members]);

    // Map job roles to team names
    const getTeamName = (jobRole) => {
        if (!jobRole) return null;
        if (jobRole === 'Developer' || jobRole === 'Software Engineer') return 'Developer';
        if (jobRole === 'R&D' || jobRole.includes('Development')) return 'R&D';
        if (jobRole === 'UI/UX Designer' || jobRole.includes('Designer')) return 'UI/UX';
        if (jobRole === 'Marketing') return 'Marketing';
        if (jobRole === 'Customer Support') return 'Customer Support';
        return jobRole;
    };

    const teamName = getTeamName(user?.job_role);

    const openDeviceKeyboard = async (targetRef = inputRef) => {
        const el = targetRef?.current;
        if (el) {
            el.focus();
            try {
                const len = el.value?.length || 0;
                if (typeof el.setSelectionRange === 'function') {
                    el.setSelectionRange(len, len);
                }
            } catch {
                // ignore selection errors
            }
        }
        if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android') {
            try {
                await SoftKeyboardPlugin.openKeyboard();
            } catch {
                // Focus fallback already active
            }
        }
    };

    const handleOpenMsgActionMenu = (msgId, targetEl) => {
        if (!msgId) return;
        if (activeDropdown.id === msgId) {
            setActiveDropdown({ id: null, openUp: false });
            return;
        }
        let openUp = false;
        try {
            const bubbleEl = targetEl?.closest?.('.wa-bubble') || targetEl;
            if (bubbleEl) {
                const rect = bubbleEl.getBoundingClientRect();
                const footerEl = document.querySelector('.wa-footer');
                const footerTop = footerEl ? footerEl.getBoundingClientRect().top : window.innerHeight - 72;
                const containerRect = messagesContainerRef.current?.getBoundingClientRect();
                const bottomBoundary = Math.min(
                    containerRect ? containerRect.bottom : window.innerHeight,
                    footerTop,
                    window.innerHeight
                ) - 10;
                const topBoundary = (containerRect ? containerRect.top : 70) + 10;
                // Action trigger sits near the top edge of the bubble
                const triggerY = rect.height > 0 ? rect.top : targetEl.getBoundingClientRect().bottom;
                const spaceBelow = bottomBoundary - triggerY;
                const spaceAbove = triggerY - topBoundary;
                if (spaceBelow < 295 && spaceAbove > spaceBelow) {
                    openUp = true;
                }
            }
        } catch {
            // default open down
        }
        setActiveDropdown({ id: msgId, openUp });
    };

    const activeChannelIdRef = useRef(activeChannelId);
    activeChannelIdRef.current = activeChannelId;
    const currentUserIdRef = useRef(currentUserId);
    currentUserIdRef.current = currentUserId;
    const groupsRef = useRef(groups);
    groupsRef.current = groups;
    const isAdminRef = useRef(isAdmin);
    isAdminRef.current = isAdmin;

    // Load Local Storage preferences
    useEffect(() => {
        if (!user?.id) return;
        try {
            const storedStarred = JSON.parse(localStorage.getItem(`wa_starred_${user.id}`) || '[]');
            setStarredIds(storedStarred);
            const storedDeleted = JSON.parse(localStorage.getItem(`wa_deleted_${user.id}`) || '[]');
            setDeletedForMeIds(storedDeleted);
            const storedPinned = JSON.parse(localStorage.getItem(`wa_pinned_channels_${user.id}`) || '[]');
            setPinnedChannelIds(storedPinned);
        } catch (e) {
            console.error("Error loading chat local prefs:", e);
        }
    }, [user?.id]);

    // Open With Bottom Sheet Listener for Documents
    useEffect(() => {
        const handleOpenWith = (e) => {
            if (e.detail?.fileUrl) {
                if (Capacitor.isNativePlatform()) {
                    openFileWithAppChooser({
                        url: e.detail.fileUrl,
                        fileName: e.detail.fileName,
                        mimeType: e.detail.mimeType
                    });
                } else {
                    setOpenWithDoc(e.detail);
                }
            }
        };
        window.addEventListener('xoffice-open-with', handleOpenWith);
        return () => window.removeEventListener('xoffice-open-with', handleOpenWith);
    }, []);

    // Initial Data Fetch & Network Recovery Sync
    useEffect(() => {
        fetchMembers();
        fetchGroups();
        fetchAllMessages();
        return onNetworkRecovered(() => {
            fetchMembers();
            fetchGroups();
            fetchAllMessages();
        });
    }, [user?.id, teamName, isAdmin]);

    // Fetch all members using shared TTL cache
    const fetchMembers = async () => {
        if (isNetworkPaused()) return;
        try {
            const data = await fetchEmployeesDirectory();
            setMembers(data || []);
        } catch (error) {
            logUnexpectedError('Error fetching members list:', error);
        }
    };

    const [isUploadingAvatar, setIsUploadingAvatar] = useState(false);
    const [cropImageSrc, setCropImageSrc] = useState(null);
    const [isCropModalOpen, setIsCropModalOpen] = useState(false);

    // Profile photo select from Chat page - opens ImageCropModal
    const handleAvatarUpload = (e) => {
        const file = e.target.files?.[0];
        if (!file) return;

        const fileExt = file.name.split('.').pop()?.toLowerCase();
        const allowed = ['jpg', 'jpeg', 'png', 'gif', 'webp'];
        if (!allowed.includes(fileExt)) {
            showToast('Please upload an image file (jpg, jpeg, png, gif, webp).', 'error');
            return;
        }

        const reader = new FileReader();
        reader.onload = () => {
            setCropImageSrc(reader.result);
            setIsCropModalOpen(true);
        };
        reader.readAsDataURL(file);

        if (e.target) e.target.value = '';
    };

    // Handle high-res 1:1 cropped blob upload to Supabase Storage
    const handleCropComplete = async (croppedBlob) => {
        setIsCropModalOpen(false);
        if (!croppedBlob) return;

        try {
            setIsUploadingAvatar(true);
            showToast('Uploading profile picture...', 'info');
            const currentUid = currentUserId || user?.id;
            const filePath = `${currentUid}/${Date.now()}_profile.jpg`;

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

            const freshUrl = `${publicUrl}?t=${Date.now()}`;

            const { error: updateError } = await supabase
                .from('employees')
                .update({ avatar_url: publicUrl })
                .eq('id', currentUid);

            if (updateError) throw updateError;

            if (updateUser) {
                updateUser({ avatar_url: freshUrl });
            }

            await fetchMembers();
            showToast('Profile photo updated successfully!', 'success');
        } catch (err) {
            console.error('Error uploading avatar:', err);
            showToast('Failed to upload profile photo: ' + (err.message || 'Error'), 'error');
        } finally {
            setIsUploadingAvatar(false);
        }
    };

    // Fetch Custom Groups from system_groups
    const fetchGroups = async () => {
        try {
            const { data, error } = await supabase
                .from('messages')
                .select('*')
                .eq('channel_type', 'team')
                .eq('team_name', 'system_groups')
                .order('created_at', { ascending: true });

            if (error) throw error;
            const loaded = [];
            (data || []).forEach(item => {
                const parsed = parseMessageContent(item.content);
                if (parsed.is_group_meta && parsed.group) {
                    // Filter members array to only valid employee ID strings
                    if (Array.isArray(parsed.group.members)) {
                        parsed.group.members = parsed.group.members.filter(id => typeof id === 'string' && id.length > 5);
                    }
                    if (parsed.is_deleted) {
                        const idx = loaded.findIndex(g => g.id === parsed.group.id);
                        if (idx > -1) loaded.splice(idx, 1);
                    } else {
                        const idx = loaded.findIndex(g => g.id === parsed.group.id);
                        if (idx > -1) loaded[idx] = parsed.group;
                        else loaded.push(parsed.group);
                    }
                }
            });
            setGroups(loaded);
        } catch (err) {
            logUnexpectedError('Error fetching custom groups:', err);
        }
    };

    // Fetch bounded recent messages (latest 300 chronologically) to keep load fast as chat grows
    const fetchAllMessages = async () => {
        if (isNetworkPaused()) {
            setLoading(false);
            return;
        }
        setLoading(true);
        setFetchError(null);
        try {
            const { data, error } = await supabase
                .from('messages')
                .select('*')
                .order('created_at', { ascending: false })
                .limit(300);

            if (error) throw error;
            const loaded = (data || []).reverse();
            // Filter out admin room messages if the current user is not an administrator
            const filteredLoaded = isAdmin ? loaded : loaded.filter(m => m.channel_type !== 'admin');
            setAllMessages(filteredLoaded);
            setTimeout(scrollToBottom, 100);
        } catch (error) {
            logUnexpectedError('Error fetching messages:', error);
            if (!isNetworkPaused()) {
                setFetchError('Failed to load chat history. Please check connection.');
            }
        } finally {
            setLoading(false);
        }
    };

    // Filter messages for active channel
    useEffect(() => {
        let filtered = [];
        if (activeChannelId === 'common') {
            filtered = allMessages.filter(m => m.channel_type === 'common');
        } else if (activeChannelId === 'admin') {
            filtered = allMessages.filter(m => m.channel_type === 'admin');
        } else if (activeChannelId === 'team') {
            filtered = allMessages.filter(m => m.channel_type === 'team' && m.team_name === teamName);
        } else {
            // All custom groups (e.g. 'developers', 'grp_...') and direct chats ('dm_...')
            filtered = allMessages.filter(m => m.channel_type === 'team' && m.team_name === activeChannelId);
        }

        // Exclude local deleted-for-me
        const visible = filtered.filter(m => !deletedForMeIds.includes(m.id));
        setActiveMessages(visible);
        setTimeout(scrollToBottom, 60);
    }, [activeChannelId, allMessages, deletedForMeIds, teamName]);

    // Supabase Realtime Subscription for Messages (stable subscription using latest refs)
    useEffect(() => {
        const msgChannel = supabase
            .channel('public:messages_realtime')
            .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages' }, (payload) => {
                const newMsg = payload.new;
                const liveChannelId = activeChannelIdRef.current;
                const liveUserId = currentUserIdRef.current;
                const liveGroups = groupsRef.current;
                const liveIsAdmin = isAdminRef.current;

                if (newMsg.channel_type === 'team' && newMsg.team_name === 'system_groups') {
                    const parsed = parseMessageContent(newMsg.content);
                    if (parsed.is_group_meta && parsed.group) {
                        if (parsed.is_deleted) {
                            const deletedGroupId = parsed.group.id;
                            setGroups(prev => prev.filter(g => g.id !== deletedGroupId));
                            if (liveChannelId === deletedGroupId) {
                                setActiveChannelId('common');
                                showToast('This group was deleted by Admin.', 'info');
                            }
                        } else {
                            fetchGroups();
                        }
                    }
                } else {
                    // Regular employees should never receive or see messages in the admin channel
                    if (newMsg.channel_type === 'admin' && !liveIsAdmin) return;

                    setAllMessages(prev => {
                        if (prev.some(m => m.id === newMsg.id)) return prev;
                        return [...prev, newMsg];
                    });
                    setTimeout(scrollToBottom, 60);

                    // Trigger native sound & floating notification if message is from someone else and not in active channel
                    const isSelf = String(newMsg.sender_id) === String(liveUserId) || (user?.id && String(newMsg.sender_id) === String(user.id));
                    if (!isSelf && newMsg.sender_name !== 'System') {
                        const parsed = parseMessageContent(newMsg.content);
                        if (!parsed.is_group_meta) {
                            const isCurrentRoom = (newMsg.channel_type === 'common' && liveChannelId === 'common') ||
                                (newMsg.channel_type === 'admin' && liveChannelId === 'admin') ||
                                (newMsg.channel_type === 'team' && newMsg.team_name === liveChannelId);

                            if (!isCurrentRoom) {
                                let title = newMsg.sender_name || 'New Message';
                                if (newMsg.channel_type === 'common') title = `Common Room • ${newMsg.sender_name}`;
                                else if (newMsg.channel_type === 'admin') title = `Admin Room • ${newMsg.sender_name}`;
                                else if (newMsg.team_name?.startsWith('grp_')) {
                                    const g = liveGroups.find(grp => grp.id === newMsg.team_name);
                                    if (g) title = `${g.name} • ${newMsg.sender_name}`;
                                }
                                triggerLocalNotification({
                                    title,
                                    body: parsed.text || (parsed.type === 'image' ? '📷 Photo' : parsed.type === 'document' ? '📄 Document' : parsed.type === 'voice' ? '🎙️ Voice note' : 'New message'),
                                    data: { screen: '/chat', channelId: newMsg.team_name || newMsg.channel_type },
                                    id: newMsg.id
                                });
                            }
                        }
                    }
                }
            })
            .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'messages' }, (payload) => {
                const updatedMsg = payload.new;
                setAllMessages(prev => prev.map(m => m.id === updatedMsg.id ? updatedMsg : m));
            })
            .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'messages' }, (payload) => {
                const deletedId = payload.old?.id;
                if (deletedId) {
                    setAllMessages(prev => prev.filter(m => m.id !== deletedId));
                }
            })
            .subscribe();

        return () => {
            supabase.removeChannel(msgChannel);
        };
    }, [user?.id]);

    // Supabase Realtime Presence & Ephemeral Typing Broadcast
    useEffect(() => {
        if (!currentUserId) return;

        const channel = supabase.channel('xpool_presence_activity', {
            config: {
                presence: { key: String(currentUserId) },
                broadcast: { self: false }
            }
        });

        channel
            .on('presence', { event: 'sync' }, () => {
                const state = channel.presenceState();
                const activeIds = new Set(Object.keys(state));
                setOnlineUserIds(activeIds);
            })
            .on('broadcast', { event: 'typing' }, ({ payload }) => {
                if (!payload || !payload.channelId || !payload.userId) return;
                if (String(payload.userId) === String(currentUserId)) return;

                setTypingUsersByChannel(prev => ({
                    ...prev,
                    [payload.channelId]: {
                        userName: payload.userName,
                        timestamp: Date.now()
                    }
                }));

                // Auto-clear typing indicator after 3 seconds
                setTimeout(() => {
                    setTypingUsersByChannel(prev => {
                        const existing = prev[payload.channelId];
                        if (existing && Date.now() - existing.timestamp >= 2800) {
                            const copy = { ...prev };
                            delete copy[payload.channelId];
                            return copy;
                        }
                        return prev;
                    });
                }, 3000);
            })
            .subscribe(async (status) => {
                if (status === 'SUBSCRIBED') {
                    await channel.track({
                        user_id: currentUserId,
                        name: user?.name,
                        online_at: new Date().toISOString()
                    });
                }
            });

        presenceChannelRef.current = channel;

        return () => {
            if (presenceChannelRef.current) {
                supabase.removeChannel(presenceChannelRef.current);
            }
        };
    }, [currentUserId, user?.name]);

    // Broadcast current user typing
    const sendTypingBroadcast = () => {
        if (!presenceChannelRef.current || !activeChannelId || !currentUserId) return;
        presenceChannelRef.current.send({
            type: 'broadcast',
            event: 'typing',
            payload: {
                channelId: activeChannelId,
                userId: currentUserId,
                userName: user?.name || 'Someone'
            }
        });
    };

    // Close menus on global click
    useEffect(() => {
        const handleGlobalClick = (e) => {
            if (!e.target.closest('.wa-dropdown-wrap') && !e.target.closest('.wa-msg-action-trigger')) {
                setActiveDropdownMsgId(null);
            }
            if (!e.target.closest('.wa-attach-wrap')) {
                setShowAttachMenu(false);
            }
        };
        window.addEventListener('click', handleGlobalClick);
        return () => window.removeEventListener('click', handleGlobalClick);
    }, []);

    // Check if message is fully read by all required members
    const isMessageFullyRead = (msg) => {
        if (!msg) return false;
        const parsed = parseMessageContent(msg.content);
        const readBy = Array.isArray(parsed.read_by) ? parsed.read_by.map(String) : [];

        let requiredMemberIds = [];
        if (msg.channel_type === 'team' && msg.team_name?.startsWith('grp_')) {
            const grp = groups.find(g => g.id === msg.team_name);
            requiredMemberIds = (grp?.members || []).map(String);
        } else if (msg.channel_type === 'team' && msg.team_name?.startsWith('dm_')) {
            const parts = msg.team_name.replace('dm_', '').split('_');
            requiredMemberIds = parts.map(String);
        } else if (msg.channel_type === 'common') {
            requiredMemberIds = members.map(m => String(m.id));
        } else if (msg.channel_type === 'admin') {
            requiredMemberIds = members.filter(m => m.role === 'admin').map(m => String(m.id));
        } else if (msg.channel_type === 'team') {
            const targetTeam = msg.team_name || teamName;
            requiredMemberIds = members.filter(m => getTeamName(m.job_role) === targetTeam).map(m => String(m.id));
        }

        const senderIdStr = String(msg.sender_id);
        const otherMembers = requiredMemberIds.filter(id => id !== senderIdStr);
        if (otherMembers.length === 0) return readBy.length > 0;

        return otherMembers.every(reqId => {
            if (readBy.includes(reqId)) return true;
            const emp = members.find(m => String(m.id) === reqId || String(m.employee_id) === reqId);
            if (emp && (readBy.includes(String(emp.id)) || (emp.employee_id && readBy.includes(String(emp.employee_id))))) {
                return true;
            }
            return false;
        });
    };

    // Automatically mark unread messages in active room as read by current user
    useEffect(() => {
        if (!currentUserId || loading || activeMessages.length === 0) return;

        const userIdStr = String(currentUserId);
        const unreadMsgs = activeMessages.filter(msg => {
            if (String(msg.sender_id) === userIdStr) return false;
            if (msg.sender_name === 'System') return false;
            const parsed = parseMessageContent(msg.content);
            if (parsed.is_group_meta) return false;
            const readBy = Array.isArray(parsed.read_by) ? parsed.read_by.map(String) : [];
            return !readBy.includes(userIdStr);
        });

        if (unreadMsgs.length === 0) return;

        const markTimer = setTimeout(async () => {
            for (const msg of unreadMsgs) {
                try {
                    const parsed = parseMessageContent(msg.content);
                    const currentReadBy = Array.isArray(parsed.read_by) ? parsed.read_by.map(String) : [];
                    if (currentReadBy.includes(userIdStr)) continue;

                    const updatedReadBy = [...new Set([...currentReadBy, userIdStr])];
                    const updatedContent = JSON.stringify({
                        ...parsed,
                        read_by: updatedReadBy
                    });

                    // Optimistic update
                    setAllMessages(prev => prev.map(m => m.id === msg.id ? { ...m, content: updatedContent } : m));

                    await supabase
                        .from('messages')
                        .update({ content: updatedContent })
                        .eq('id', msg.id);
                } catch (err) {
                    console.error('Error marking message as read:', err);
                }
            }
        }, 600);

        return () => clearTimeout(markTimer);
    }, [activeMessages, currentUserId, loading]);

    // Build Conversations List with Last Message & Unread Counts
    const conversations = useMemo(() => {
        const list = [];
        const unreads = {};

        // 1. Common Room
        const commonMsgs = allMessages.filter(m => m.channel_type === 'common');
        const lastCommon = commonMsgs[commonMsgs.length - 1];
        const lastCommonParsed = lastCommon ? parseMessageContent(lastCommon.content) : null;
        const unreadCommon = commonMsgs.filter(m => {
            if (String(m.sender_id) === String(currentUserId) || m.sender_name === 'System') return false;
            const p = parseMessageContent(m.content);
            return !p.read_by?.map(String).includes(String(currentUserId));
        }).length;

        list.push({
            id: 'common',
            type: 'system',
            iconType: 'common',
            title: 'Common Room',
            subtitle: 'Company-wide team room',
            lastMessageSender: lastCommon ? lastCommon.sender_name : '',
            hasColon: Boolean(lastCommon),
            lastMessageText: lastCommonParsed?.text || (lastCommon ? (lastCommonParsed?.type === 'voice' ? '🎙️ Voice note' : lastCommonParsed?.type === 'image' ? '📷 Photo' : lastCommonParsed?.type === 'document' ? '📄 Document' : '') : 'No messages yet'),
            lastMessageType: lastCommonParsed?.type || 'text',
            lastMessageAt: lastCommon?.created_at || null,
            timeOverride: null,
            lastMessageIsMe: lastCommon ? String(lastCommon.sender_id) === String(currentUserId) : false,
            lastMessageFullyRead: lastCommon ? isMessageFullyRead(lastCommon) : false,
            unreadCount: unreadCommon
        });
        unreads['common'] = unreadCommon;

        // 4. Admin Room (Strictly visible to Admins only)
        if (isAdmin) {
            const adminMsgs = allMessages.filter(m => m.channel_type === 'admin');
            const lastAdmin = adminMsgs[adminMsgs.length - 1];
            const lastAdminParsed = lastAdmin ? parseMessageContent(lastAdmin.content) : null;
            const unreadAdmin = adminMsgs.filter(m => {
                if (String(m.sender_id) === String(currentUserId) || m.sender_name === 'System') return false;
                const p = parseMessageContent(m.content);
                return !p.read_by?.map(String).includes(String(currentUserId));
            }).length;

            list.push({
                id: 'admin',
                type: 'system',
                iconType: 'admin',
                title: 'Admin Room',
                subtitle: 'Management only',
                lastMessageSender: lastAdmin ? lastAdmin.sender_name : '',
                hasColon: Boolean(lastAdmin),
                lastMessageText: lastAdminParsed?.text || (lastAdmin ? (lastAdminParsed?.type === 'voice' ? '🎙️ Voice note' : lastAdminParsed?.type === 'image' ? '📷 Photo' : lastAdminParsed?.type === 'document' ? '📄 Document' : '') : 'No messages yet'),
                lastMessageType: lastAdminParsed?.type || 'text',
                lastMessageAt: lastAdmin?.created_at || null,
                timeOverride: null,
                lastMessageIsMe: lastAdmin ? String(lastAdmin.sender_id) === String(currentUserId) : false,
                lastMessageFullyRead: lastAdmin ? isMessageFullyRead(lastAdmin) : false,
                unreadCount: unreadAdmin
            });
            unreads['admin'] = unreadAdmin;
        }

        // 5. Custom Groups (e.g. Marketing, Developer, etc.)
        groups.forEach(grp => {
            const grpMemberIds = (grp.members || []).map(String);
            const isMember = grpMemberIds.includes(String(currentUserId)) ||
                (user?.id && grpMemberIds.includes(String(user.id))) ||
                (user?.employee_id && grpMemberIds.includes(String(user.employee_id)));
            if (!isAdmin && !isMember) return;

            const grpMsgs = allMessages.filter(m => m.channel_type === 'team' && m.team_name === grp.id);
            const lastGrp = grpMsgs[grpMsgs.length - 1];
            const lastGrpParsed = lastGrp ? parseMessageContent(lastGrp.content) : null;
            const unreadGrp = grpMsgs.filter(m => {
                if (String(m.sender_id) === String(currentUserId) || m.sender_name === 'System') return false;
                const p = parseMessageContent(m.content);
                return !p.read_by?.map(String).includes(String(currentUserId));
            }).length;

            // Calculate real registered members from the employees table
            const realGroupEmployees = members.filter(m => 
                (grp.members || []).map(String).includes(String(m.id)) || 
                (m.employee_id && (grp.members || []).map(String).includes(String(m.employee_id)))
            );
            const validMembersCount = realGroupEmployees.length;

            list.push({
                id: grp.id,
                type: 'group',
                title: grp.name,
                subtitle: `${validMembersCount} members`,
                icon: grp.icon || '👥',
                avatarUrl: grp.avatar_url || (typeof grp.icon === 'string' && grp.icon.startsWith('http') ? grp.icon : null),
                description: grp.description,
                created_by: grp.created_by,
                created_by_name: grp.created_by_name,
                created_at: grp.created_at,
                members: realGroupEmployees.map(m => m.id),
                membersCount: validMembersCount,
                lastMessageSender: lastGrp ? lastGrp.sender_name : '',
                hasColon: true,
                lastMessageText: lastGrpParsed?.text || (lastGrpParsed?.type === 'voice' ? '🎙️ Voice note' : lastGrpParsed?.type === 'image' ? '📷 Photo' : lastGrpParsed?.type === 'document' ? '📄 Document' : 'No messages yet'),
                lastMessageType: lastGrpParsed?.type || 'text',
                lastMessageAt: lastGrp?.created_at,
                lastMessageIsMe: lastGrp ? String(lastGrp.sender_id) === String(currentUserId) : false,
                lastMessageFullyRead: lastGrp ? isMessageFullyRead(lastGrp) : false,
                unreadCount: unreadGrp
            });
            unreads[grp.id] = unreadGrp;
        });

        // 7. Direct (1-to-1) Chats
        const addedDms = new Set();

        // Discover any active dm_ channel involving current user
        const dmChannelsFound = new Set();
        allMessages.forEach(m => {
            if (m.channel_type === 'team' && m.team_name?.startsWith('dm_')) {
                const parts = m.team_name.replace('dm_', '').split('_');
                if (parts.includes(String(currentUserId))) {
                    dmChannelsFound.add(m.team_name);
                }
            }
        });

        // If current active channel is a direct chat not yet having messages, ensure it appears
        if (activeChannelId.startsWith('dm_')) {
            dmChannelsFound.add(activeChannelId);
        }

        dmChannelsFound.forEach(dmId => {
            if (addedDms.has(dmId)) return;
            const partnerId = getDmPartnerId(dmId, currentUserId);
            const partner = members.find(m => String(m.id) === String(partnerId) || String(m.employee_id) === String(partnerId));
            const dmMsgs = allMessages.filter(m => m.channel_type === 'team' && m.team_name === dmId);
            const lastDm = dmMsgs[dmMsgs.length - 1];
            const lastDmParsed = lastDm ? parseMessageContent(lastDm.content) : null;
            const unreadDm = dmMsgs.filter(m => {
                if (String(m.sender_id) === String(currentUserId)) return false;
                const p = parseMessageContent(m.content);
                return !p.read_by?.map(String).includes(String(currentUserId));
            }).length;

            list.push({
                id: dmId,
                type: 'direct',
                partnerId: partnerId,
                title: partner?.name || 'Direct Chat',
                subtitle: partner?.job_role || 'XPOOL Colleague',
                avatarUrl: partner?.avatar_url,
                lastMessageText: lastDmParsed?.text || (lastDmParsed?.type === 'voice' ? '🎙️ Voice note' : lastDmParsed?.type === 'image' ? '📷 Photo' : lastDmParsed?.type === 'document' ? '📄 Document' : ''),
                lastMessageType: lastDmParsed?.type || 'text',
                lastMessageAt: lastDm?.created_at,
                lastMessageIsMe: lastDm ? String(lastDm.sender_id) === String(currentUserId) : false,
                lastMessageFullyRead: lastDm ? isMessageFullyRead(lastDm) : false,
                unreadCount: unreadDm
            });
            unreads[dmId] = unreadDm;
            addedDms.add(dmId);
        });

        return list;
    }, [allMessages, groups, members, currentUserId, isAdmin, teamName, activeChannelId]);

    // Active conversation object
    const activeConversation = useMemo(() => {
        return conversations.find(c => c.id === activeChannelId) || {
            id: activeChannelId,
            title: activeChannelId === 'common' ? 'Common Room' : 'Conversation',
            type: 'system',
            subtitle: 'Chat'
        };
    }, [conversations, activeChannelId]);

    // Ensure activeChannelId points to an existing conversation
    useEffect(() => {
        if (!isAdmin && activeChannelId === 'admin') {
            setActiveChannelId('common');
            return;
        }
        if (activeChannelId === 'team' && !conversations.some(c => c.id === 'team')) {
            setActiveChannelId('common');
        }
    }, [activeChannelId, conversations, isAdmin]);

    // Unread counts lookup map
    const unreadCountsMap = useMemo(() => {
        const counts = {};
        conversations.forEach(c => {
            counts[c.id] = c.unreadCount || 0;
        });
        return counts;
    }, [conversations]);

    // Scroll helpers
    const scrollToBottom = (behavior = 'auto') => {
        if (messagesContainerRef.current) {
            messagesContainerRef.current.scrollTo({
                top: messagesContainerRef.current.scrollHeight,
                behavior: behavior === 'smooth' ? 'smooth' : 'auto'
            });
        }
    };

    const handleScroll = () => {
        if (!messagesContainerRef.current) return;
        const { scrollTop, scrollHeight, clientHeight } = messagesContainerRef.current;
        setShowScrollBottom(scrollHeight - scrollTop - clientHeight > 250);
    };

    const handleJumpToMessage = (msgId) => {
        if (!msgId) return;
        const el = document.getElementById(`msg-${msgId}`);
        if (el) {
            el.scrollIntoView({ behavior: 'smooth', block: 'center' });
            setHighlightedMsgId(msgId);
            setTimeout(() => setHighlightedMsgId(null), 2500);
        } else {
            showToast('Original message not found in this view', 'info');
        }
    };

    // Text formatting helper
    const renderWhatsAppText = (text) => {
        if (!text) return null;
        const parts = text.split('\n');
        return parts.map((line, lIdx) => {
            let elements = [line];
            // Bold *text*
            elements = elements.flatMap(el => {
                if (typeof el !== 'string') return el;
                const match = el.split(/\*(.*?)\*/g);
                return match.map((sub, i) => i % 2 === 1 ? <strong key={`b-${i}`}>{sub}</strong> : sub);
            });
            // Italic _text_
            elements = elements.flatMap(el => {
                if (typeof el !== 'string') return el;
                const match = el.split(/_(.*?)_/g);
                return match.map((sub, i) => i % 2 === 1 ? <em key={`i-${i}`}>{sub}</em> : sub);
            });
            // Strikethrough ~text~
            elements = elements.flatMap(el => {
                if (typeof el !== 'string') return el;
                const match = el.split(/~(.*?)~/g);
                return match.map((sub, i) => i % 2 === 1 ? <del key={`d-${i}`}>{sub}</del> : sub);
            });
            return (
                <React.Fragment key={lIdx}>
                    {elements}
                    {lIdx < parts.length - 1 && <br />}
                </React.Fragment>
            );
        });
    };

    // Sender color helper for group chats
    const getSenderColor = (senderId) => {
        if (!senderId) return SENDER_COLORS[0];
        let hash = 0;
        const str = String(senderId);
        for (let i = 0; i < str.length; i++) {
            hash = str.charCodeAt(i) + ((hash << 5) - hash);
        }
        return SENDER_COLORS[Math.abs(hash) % SENDER_COLORS.length];
    };

    // Helper to resolve Supabase messages table channel_type & team_name
    const resolveChannelDestination = (channelId) => {
        if (channelId === 'common') {
            return { channelType: 'common', channelTeamName: null };
        }
        if (channelId === 'admin') {
            if (!isAdmin) {
                return { channelType: 'common', channelTeamName: null };
            }
            return { channelType: 'admin', channelTeamName: null };
        }
        if (channelId === 'team') {
            return { channelType: 'team', channelTeamName: teamName || 'General' };
        }
        // All custom groups (e.g. 'developers', 'grp_...') and direct chats ('dm_...')
        return { channelType: 'team', channelTeamName: channelId };
    };

    // Helper to send in-app & push notification to chat recipients
    const sendChatPushNotification = async (channelId, textPreview) => {
        try {
            const currentUid = currentUserIdRef.current || currentUserId || user?.id;
            if (!currentUid || !channelId) return;
            const senderName = user?.name || user?.full_name || 'Colleague';
            const senderEmpId = user?.employee_id || null;
            const snippet = (textPreview || 'New message').substring(0, 120);

            const isSelfEmployee = (m) => (
                String(m.id) === String(currentUid) ||
                (user?.id && String(m.id) === String(user.id)) ||
                (senderEmpId && m.employee_id && String(m.employee_id) === String(senderEmpId))
            );

            // 1. Direct Message: notify the recipient partner (always resolved UUID + employee_id)
            if (channelId.startsWith('dm_')) {
                const rawPartnerId = getDmPartnerId(channelId, currentUid);
                const partnerEmp = members.find(
                    m => String(m.id) === String(rawPartnerId) || (m.employee_id && String(m.employee_id) === String(rawPartnerId))
                );
                const recipientUid = partnerEmp?.id || rawPartnerId;
                if (recipientUid && String(recipientUid) !== String(currentUid)) {
                    createNotification({
                        recipientUserId: recipientUid,
                        recipientEmployeeId: partnerEmp?.employee_id || null,
                        senderUserId: currentUid,
                        senderEmployeeId: senderEmpId,
                        type: NOTIFICATION_TYPES.CHAT,
                        title: senderName,
                        message: snippet,
                        priority: 'high',
                        data: { screen: '/chat', channelId, senderId: currentUid, senderName }
                    }).catch(e => console.warn('Chat DM notif note:', e));
                }
            } else if (channelId === 'admin') {
                // 2. Admin Channel: notify other admins
                const otherAdmins = members.filter(m => m.role === 'admin' && !isSelfEmployee(m));
                if (otherAdmins.length > 0) {
                    createMultipleNotifications(otherAdmins, {
                        senderUserId: currentUid,
                        senderEmployeeId: senderEmpId,
                        type: NOTIFICATION_TYPES.CHAT,
                        title: `Admin Room • ${senderName}`,
                        message: snippet,
                        priority: 'high',
                        data: { screen: '/chat', channelId, senderId: currentUid }
                    }).catch(e => console.warn('Admin chat notif note:', e));
                }
            } else if (channelId === 'common') {
                // 3. Common Room: notify other employees
                const otherMembers = members.filter(m => !isSelfEmployee(m));
                if (otherMembers.length > 0) {
                    createMultipleNotifications(otherMembers, {
                        senderUserId: currentUid,
                        senderEmployeeId: senderEmpId,
                        type: NOTIFICATION_TYPES.CHAT,
                        title: `Common Room • ${senderName}`,
                        message: snippet,
                        priority: 'high',
                        data: { screen: '/chat', channelId: 'common', senderId: currentUid }
                    }).catch(e => console.warn('Common chat notif note:', e));
                }
            } else if (channelId === 'team') {
                // 4. Built-in Department Team Channel
                const targetTeam = teamName || 'General';
                const teamMembers = members.filter(m => !isSelfEmployee(m) && getTeamName(m.job_role) === targetTeam);
                if (teamMembers.length > 0) {
                    createMultipleNotifications(teamMembers, {
                        senderUserId: currentUid,
                        senderEmployeeId: senderEmpId,
                        type: NOTIFICATION_TYPES.CHAT,
                        title: `${targetTeam} Team • ${senderName}`,
                        message: snippet,
                        priority: 'high',
                        data: { screen: '/chat', channelId: 'team', senderId: currentUid }
                    }).catch(e => console.warn('Team chat notif note:', e));
                }
            } else {
                // 5. Custom Groups (e.g. grp_..., Marketing, Developer)
                const grp = groupsRef.current.find(g => g.id === channelId);
                const groupTitle = grp?.name || 'Group Chat';
                const memberList = (grp?.members || []).map(String);

                const recipients = members.filter(m => {
                    const isGrpMember = memberList.includes(String(m.id)) || (m.employee_id && memberList.includes(String(m.employee_id)));
                    return isGrpMember && !isSelfEmployee(m);
                });

                if (recipients.length > 0) {
                    createMultipleNotifications(recipients, {
                        senderUserId: currentUid,
                        senderEmployeeId: senderEmpId,
                        type: NOTIFICATION_TYPES.CHAT,
                        title: `${groupTitle} • ${senderName}`,
                        message: snippet,
                        priority: 'high',
                        data: { screen: '/chat', channelId, senderId: currentUid }
                    }).catch(e => console.warn('Group chat notif note:', e));
                }
            }
        } catch (err) {
            console.warn('sendChatPushNotification note:', err);
        }
    };

    // Send Plain Text or Quoted Reply Message
    const handleSendMessage = async (e) => {
        if (e) e.preventDefault();
        const trimmed = newMessage.trim();
        if (!trimmed || !user) return;

        const currentUid = currentUserId || user.id;
        const { channelType, channelTeamName } = resolveChannelDestination(activeChannelId);

        const payloadObj = {
            text: trimmed,
            type: 'text',
            read_by: [String(currentUid)],
            reply_to: replyingTo ? {
                id: replyingTo.id,
                sender_name: replyingTo.sender_name,
                text: replyingTo.text ? replyingTo.text.substring(0, 100) : (replyingTo.type === 'voice' ? '🎙️ Voice note' : '📎 Attachment')
            } : null
        };

        const messageData = {
            content: JSON.stringify(payloadObj),
            sender_id: currentUid,
            sender_name: user.name,
            sender_role: user.job_role || (isAdmin ? 'Admin' : 'Staff'),
            channel_type: channelType,
            team_name: channelTeamName
        };

        try {
            setNewMessage('');
            setReplyingTo(null);

            const { data, error } = await supabase
                .from('messages')
                .insert([messageData])
                .select();

            if (error) throw error;

            if (data && data[0]) {
                setAllMessages(prev => {
                    if (prev.some(m => m.id === data[0].id)) return prev;
                    return [...prev, data[0]];
                });
                setTimeout(() => scrollToBottom('smooth'), 50);

                // Send push notification to recipient
                sendChatPushNotification(activeChannelId, trimmed);
            }
        } catch (error) {
            console.error('Error sending message:', error);
            showToast('Failed to send message. Please try again.', 'error');
        }
    };

    // Multi-Photo & Video Selection Handler
    const handlePhotosSelect = (e) => {
        const files = Array.from(e.target.files || []);
        if (files.length === 0) return;

        const newPhotos = [];
        for (const f of files) {
            if (f.size > 30 * 1024 * 1024) {
                showToast(`"${f.name}" exceeds 30MB size limit.`, 'error');
            } else {
                newPhotos.push({
                    file: f,
                    previewUrl: URL.createObjectURL(f),
                    id: Math.random().toString(36).substring(2, 9)
                });
            }
        }

        if (newPhotos.length > 0) {
            setSelectedPhotos(prev => [...prev, ...newPhotos]);
        }
        setShowAttachMenu(false);
        e.target.value = '';
    };

    // Multi-Document File Selection Handler
    const handleDocumentSelect = (e) => {
        const files = Array.from(e.target.files || []);
        if (files.length === 0) return;

        const validFiles = files.filter(f => {
            if (f.size > 35 * 1024 * 1024) {
                showToast(`"${f.name}" exceeds 35MB limit.`, 'warning');
                return false;
            }
            return true;
        });

        if (validFiles.length > 0) {
            setSelectedDocs(prev => [...prev, ...validFiles]);
        }
        setShowAttachMenu(false);
        e.target.value = '';
    };

    // Send Multiple/Single Photos with Caption from Preview Screen
    const handleSendPhotos = async (caption, photosToSend) => {
        if (!photosToSend || photosToSend.length === 0) return;
        setIsUploadingMedia(true);
        const currentUid = currentUserId || user.id;

        try {
            const uploaded = await uploadMultipleFiles(photosToSend.map(p => p.file), 'chat_images');

            const { channelType, channelTeamName } = resolveChannelDestination(activeChannelId);

            const payloadObj = {
                text: caption.trim() || '',
                caption: caption.trim() || '',
                type: 'image',
                file_url: uploaded[0]?.url || '',
                file_name: uploaded[0]?.fileName || 'Photo',
                attachments: uploaded,
                read_by: [String(currentUid)],
                reply_to: replyingTo ? {
                    id: replyingTo.id,
                    sender_name: replyingTo.sender_name,
                    text: replyingTo.text ? replyingTo.text.substring(0, 100) : 'Message'
                } : null
            };

            const messageData = {
                content: JSON.stringify(payloadObj),
                sender_id: currentUid,
                sender_name: user?.name || user?.full_name || 'Staff',
                sender_role: user?.job_role || (isAdmin ? 'Admin' : 'Staff'),
                channel_type: channelType,
                team_name: channelTeamName
            };

            const { data, error } = await supabase
                .from('messages')
                .insert([messageData])
                .select();

            if (error) throw error;

            // Clean up preview object URLs
            photosToSend.forEach(p => URL.revokeObjectURL(p.previewUrl));
            setSelectedPhotos([]);
            setReplyingTo(null);

            if (data && data[0]) {
                setAllMessages(prev => {
                    if (prev.some(m => m.id === data[0].id)) return prev;
                    return [...prev, data[0]];
                });
                setTimeout(() => scrollToBottom('smooth'), 50);

                sendChatPushNotification(activeChannelId, caption?.trim() ? `📷 ${caption.trim()}` : '📷 Photo');
            }
            showToast(`${photosToSend.length > 1 ? `${photosToSend.length} photos` : 'Photo'} sent!`, 'success');
        } catch (err) {
            console.error('Failed to send photos:', err);
            showToast('Failed to send photos. Please try again.', 'error');
        } finally {
            setIsUploadingMedia(false);
        }
    };

    // Send Multiple Documents with Caption from Preview Screen
    const handleSendDocuments = async (caption, docsToSend) => {
        if (!docsToSend || docsToSend.length === 0) return;
        setIsUploadingMedia(true);
        const currentUid = currentUserId || user?.id;
        const senderName = user?.name || user?.full_name || 'Staff';
        const senderRole = user?.job_role || (isAdmin ? 'Admin' : 'Staff');

        try {
            const { channelType, channelTeamName } = resolveChannelDestination(activeChannelId);

            for (let i = 0; i < docsToSend.length; i++) {
                const docFile = docsToSend[i];
                const uploadRes = await uploadChatFile(docFile, 'chat_docs');

                const payloadObj = {
                    text: (i === 0 ? caption.trim() : '') || '',
                    caption: (i === 0 ? caption.trim() : '') || '',
                    type: 'document',
                    file_url: uploadRes.publicUrl,
                    file_name: uploadRes.fileName,
                    file_size: formatBytes(uploadRes.fileSize),
                    mime_type: uploadRes.mimeType,
                    attachments: [{
                        url: uploadRes.publicUrl,
                        fileName: uploadRes.fileName,
                        fileSize: uploadRes.fileSize,
                        mimeType: uploadRes.mimeType
                    }],
                    read_by: [String(currentUid)],
                    reply_to: (i === 0 && replyingTo) ? {
                        id: replyingTo.id,
                        sender_name: replyingTo.sender_name,
                        text: replyingTo.text ? replyingTo.text.substring(0, 100) : 'Message'
                    } : null
                };

                const messageData = {
                    content: JSON.stringify(payloadObj),
                    sender_id: currentUid,
                    sender_name: senderName,
                    sender_role: senderRole,
                    channel_type: channelType,
                    team_name: channelTeamName
                };

                const { data, error } = await supabase
                    .from('messages')
                    .insert([messageData])
                    .select();

                if (error) throw error;

                if (data && data[0]) {
                    setAllMessages(prev => {
                        if (prev.some(m => m.id === data[0].id)) return prev;
                        return [...prev, data[0]];
                    });
                }
            }

            setSelectedDocs([]);
            setReplyingTo(null);
            setTimeout(() => scrollToBottom('smooth'), 50);
            showToast(`${docsToSend.length > 1 ? `${docsToSend.length} documents` : 'Document'} sent!`, 'success');

            sendChatPushNotification(activeChannelId, caption?.trim() ? `📄 ${caption.trim()}` : `📄 ${docsToSend[0]?.name || 'Document'}`);
        } catch (err) {
            console.error('Failed to send documents:', err);
            showToast('Failed to send document(s). Please try again.', 'error');
        } finally {
            setIsUploadingMedia(false);
        }
    };

    // Update Group Icon Handler (Silent: only changes take effect, absolutely no success/failure messages or chat messages)
    const handleUpdateGroupIcon = async (groupId, newIconUrl) => {
        const targetGroup = groups.find(g => g.id === groupId);
        if (!targetGroup) return;

        const currentUid = currentUserId || user?.id;
        const updatedGroupObj = { 
            ...targetGroup, 
            icon: newIconUrl, 
            avatar_url: newIconUrl,
            avatarUrl: newIconUrl 
        };

        // 1. Instant optimistic state update
        setGroups(prev => prev.map(g => g.id === groupId ? updatedGroupObj : g));

        try {
            const updateMetaMessage = {
                content: JSON.stringify({ is_group_meta: true, group: updatedGroupObj }),
                sender_id: currentUid,
                sender_name: user?.name || 'Admin',
                sender_role: 'Admin',
                channel_type: 'team',
                team_name: 'system_groups'
            };
            await supabase.from('messages').insert([updateMetaMessage]);
            // Silent: NO chat message sent to group, NO success toast, NO alert
        } catch (err) {
            console.error('Silent error updating group icon in database:', err);
            // Silent: NO error toast or error alert
        }
    };

    // Helper to detect supported browser audio format
    const getSupportedAudioMimeType = () => {
        const types = [
            'audio/webm;codecs=opus',
            'audio/webm',
            'audio/mp4',
            'audio/aac',
            'audio/ogg;codecs=opus',
            'audio/ogg'
        ];
        if (typeof window === 'undefined' || !window.MediaRecorder) return '';
        for (const type of types) {
            if (MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(type)) {
                return type;
            }
        }
        return '';
    };

    // Voice Note Recording
    const startRecording = async () => {
        try {
            const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
            const mimeType = getSupportedAudioMimeType();
            const options = mimeType ? { mimeType } : undefined;
            const recorder = new MediaRecorder(stream, options);
            mediaRecorderRef.current = recorder;
            audioChunksRef.current = [];
            isRecordingCancelledRef.current = false;
            recordingSecondsRef.current = 0;

            recorder.ondataavailable = (e) => {
                if (e.data && e.data.size > 0) {
                    audioChunksRef.current.push(e.data);
                }
            };

            recorder.onstop = () => {
                try {
                    stream.getTracks().forEach(track => track.stop());
                } catch (e) {
                    console.warn('Audio track stop error:', e);
                }

                if (isRecordingCancelledRef.current) {
                    audioChunksRef.current = [];
                    return;
                }

                // 40ms timeout ensures any trailing ondataavailable event from stop() has pushed its chunk
                setTimeout(async () => {
                    const finalMime = recorder.mimeType || mimeType || 'audio/webm';
                    const chunks = [...audioChunksRef.current];
                    audioChunksRef.current = [];
                    const recordedSecs = recordingSecondsRef.current || 1;

                    if (chunks.length > 0) {
                        const audioBlob = new Blob(chunks, { type: finalMime });
                        if (audioBlob && audioBlob.size > 0) {
                            try {
                                await uploadAndSendVoiceNote(audioBlob, finalMime, recordedSecs);
                                return;
                            } catch (uploadErr) {
                                console.error('Voice note send error:', uploadErr);
                                showToast(`Failed to send voice note: ${uploadErr.message || 'Error'}`, 'error');
                                return;
                            }
                        }
                    }
                    console.warn('Recorded audio blob is empty, chunks length:', chunks.length);
                    showToast('No audio detected. Please try recording again.', 'error');
                }, 40);
            };

            recorder.start(200);
            setIsRecording(true);
            setRecordingSeconds(0);
            recordingTimerRef.current = setInterval(() => {
                recordingSecondsRef.current += 1;
                setRecordingSeconds(prev => prev + 1);
            }, 1000);
        } catch (err) {
            console.error('Microphone access error:', err);
            const now = Date.now();
            if (now - lastMicErrorRef.current > 3500) {
                lastMicErrorRef.current = now;
                showToast('Microphone access denied or unavailable. Please enable mic permission.', 'error');
            }
        }
    };

    const stopRecordingAndSend = () => {
        if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
            clearInterval(recordingTimerRef.current);
            setIsRecording(false);
            try {
                if (mediaRecorderRef.current.state === 'recording') {
                    mediaRecorderRef.current.requestData();
                }
            } catch (e) {
                console.warn('mediaRecorder requestData notice:', e);
            }
            try {
                if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
                    mediaRecorderRef.current.stop();
                }
            } catch (err) {
                console.warn('Error stopping mediaRecorder:', err);
            }
        }
    };

    const cancelRecording = () => {
        if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
            isRecordingCancelledRef.current = true;
            clearInterval(recordingTimerRef.current);
            setIsRecording(false);
            try {
                mediaRecorderRef.current.stop();
            } catch (err) {
                console.warn('Error cancelling mediaRecorder:', err);
            }
            showToast('Voice recording discarded', 'info');
        }
    };

    const uploadAndSendVoiceNote = async (blob, mimeType = 'audio/webm', durationSecs = 0) => {
        try {
            const currentUid = currentUserId || user?.id;
            const senderName = user?.name || user?.full_name || 'Administrator';
            const senderRole = user?.job_role || (isAdmin ? 'Admin' : 'Staff');

            showToast('Sending voice note...', 'info');
            const ext = mimeType.includes('mp4') ? 'mp4' : mimeType.includes('ogg') ? 'ogg' : 'webm';
            const file = new File([blob], `voice_${Date.now()}.${ext}`, { type: mimeType });
            const uploadRes = await uploadChatFile(file, 'chat_voice');

            const { channelType, channelTeamName } = resolveChannelDestination(activeChannelId);

            const payloadObj = {
                text: '',
                type: 'voice',
                file_url: uploadRes.publicUrl,
                file_name: uploadRes.fileName,
                file_size: formatBytes(uploadRes.fileSize),
                duration: durationSecs || 0,
                read_by: [String(currentUid)],
                reply_to: replyingTo ? {
                    id: replyingTo.id,
                    sender_name: replyingTo.sender_name,
                    text: replyingTo.text ? replyingTo.text.substring(0, 100) : (replyingTo.type === 'voice' ? '🎙️ Voice note' : '📎 Attachment')
                } : null
            };

            const messageData = {
                content: JSON.stringify(payloadObj),
                sender_id: currentUid,
                sender_name: senderName,
                sender_role: senderRole,
                channel_type: channelType,
                team_name: channelTeamName
            };

            const { data, error } = await supabase
                .from('messages')
                .insert([messageData])
                .select();

            if (error) throw error;

            setReplyingTo(null);

            if (data && data[0]) {
                setAllMessages(prev => {
                    if (prev.some(m => m.id === data[0].id)) return prev;
                    return [...prev, data[0]];
                });
                setTimeout(() => scrollToBottom('smooth'), 50);

                sendChatPushNotification(activeChannelId, '🎙️ Voice note');
            }
            showToast('Voice note sent!', 'success');
        } catch (err) {
            console.error('Failed to send voice note:', err);
            showToast(`Failed to send voice note: ${err.message || 'Error'}`, 'error');
        }
    };

    // Direct Camera Photo Capture & Immediate Send
    const handleDirectCameraPhotoSend = async (blobOrFile, caption = '') => {
        if (!blobOrFile) return;
        setIsUploadingMedia(true);
        const currentUid = currentUserId || user?.id;

        try {
            showToast('Sending photo...', 'info');
            const file = blobOrFile instanceof File 
                ? blobOrFile 
                : new File([blobOrFile], `camera_${Date.now()}.jpg`, { type: 'image/jpeg' });

            const uploadRes = await uploadChatFile(file, 'chat_images');

            const { channelType, channelTeamName } = resolveChannelDestination(activeChannelId);

            const payloadObj = {
                text: caption.trim() || '',
                caption: caption.trim() || '',
                type: 'image',
                file_url: uploadRes.publicUrl,
                file_name: uploadRes.fileName || 'Camera Photo',
                attachments: [{
                    url: uploadRes.publicUrl,
                    fileName: uploadRes.fileName || 'Camera Photo',
                    fileSize: uploadRes.fileSize,
                    mimeType: uploadRes.mimeType || 'image/jpeg'
                }],
                read_by: [String(currentUid)],
                reply_to: replyingTo ? {
                    id: replyingTo.id,
                    sender_name: replyingTo.sender_name,
                    text: replyingTo.text ? replyingTo.text.substring(0, 100) : 'Message'
                } : null
            };

            const messageData = {
                content: JSON.stringify(payloadObj),
                sender_id: currentUid,
                sender_name: user?.name || user?.full_name || 'Administrator',
                sender_role: user?.job_role || (isAdmin ? 'Admin' : 'Staff'),
                channel_type: channelType,
                team_name: channelTeamName
            };

            const { data, error } = await supabase
                .from('messages')
                .insert([messageData])
                .select();

            if (error) throw error;

            setReplyingTo(null);

            if (data && data[0]) {
                setAllMessages(prev => {
                    if (prev.some(m => m.id === data[0].id)) return prev;
                    return [...prev, data[0]];
                });
                setTimeout(() => scrollToBottom('smooth'), 50);

                sendChatPushNotification(activeChannelId, caption?.trim() ? `📷 ${caption.trim()}` : '📷 Photo');
            }
            showToast('Photo sent!', 'success');
        } catch (err) {
            console.error('Failed to send camera photo:', err);
            showToast('Failed to send photo. Please try again.', 'error');
        } finally {
            setIsUploadingMedia(false);
        }
    };

    // Native Camera File Input Handler (Direct Send fallback)
    const handleCameraFileInputChange = async (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        setShowAttachMenu(false);
        e.target.value = '';
        await handleDirectCameraPhotoSend(file, '');
    };

    // Toggle Reaction on a Message
    const handleToggleReaction = async (msg, emoji) => {
        const currentUid = String(currentUserId || user.id);
        const parsed = parseMessageContent(msg.content);
        const reactions = { ...(parsed.reactions || {}) };

        const currentUsers = Array.isArray(reactions[emoji]) ? [...reactions[emoji]] : [];
        if (currentUsers.includes(currentUid)) {
            // Remove
            const next = currentUsers.filter(id => id !== currentUid);
            if (next.length > 0) reactions[emoji] = next;
            else delete reactions[emoji];
        } else {
            // Add
            reactions[emoji] = [...currentUsers, currentUid];
        }

        const updatedContent = JSON.stringify({
            ...parsed,
            reactions
        });

        // Optimistic update
        const previousContent = msg.content;
        setAllMessages(prev => prev.map(m => m.id === msg.id ? { ...m, content: updatedContent } : m));

        try {
            const { error } = await supabase
                .from('messages')
                .update({ content: updatedContent })
                .eq('id', msg.id);
            if (error) throw error;
        } catch (err) {
            setAllMessages(prev => prev.map(m => m.id === msg.id ? { ...m, content: previousContent } : m));
            console.error('Error updating reaction:', err);
        }
    };

    // Edit message
    const handleStartEdit = (msg) => {
        const parsed = parseMessageContent(msg.content);
        setEditingMessageId(msg.id);
        setEditingText(parsed.text || '');
        setActiveDropdownMsgId(null);
        setTimeout(() => editInputRef.current?.focus(), 60);
    };

    const handleSaveEdit = async (e) => {
        if (e) e.preventDefault();
        if (!editingMessageId || !editingText.trim()) return;

        const targetId = editingMessageId;
        const target = allMessages.find(m => m.id === targetId);
        if (!target) return;

        const previousContent = target.content;
        const parsed = parseMessageContent(target.content);
        const updatedContent = JSON.stringify({
            ...parsed,
            text: editingText.trim(),
            is_edited: true,
            edited_at: new Date().toISOString()
        });

        // Optimistic update
        setAllMessages(prev => prev.map(m => m.id === targetId ? { ...m, content: updatedContent } : m));
        setEditingMessageId(null);
        setEditingText('');

        try {
            const { error } = await supabase
                .from('messages')
                .update({ content: updatedContent })
                .eq('id', targetId);
            if (error) throw error;
            showToast('Message edited', 'success');
        } catch (err) {
            setAllMessages(prev => prev.map(m => m.id === targetId ? { ...m, content: previousContent } : m));
            console.error('Error updating edited message:', err);
            showToast('Failed to save edit', 'error');
        }
    };

    // Soft delete for everyone
    const handleDeleteForEveryone = async (msg) => {
        setActiveDropdownMsgId(null);
        const previousContent = msg.content;
        const parsed = parseMessageContent(msg.content);
        const updatedContent = JSON.stringify({
            ...parsed,
            is_deleted_everyone: true,
            deleted_at: new Date().toISOString()
        });

        // Optimistic update
        setAllMessages(prev => prev.map(m => m.id === msg.id ? { ...m, content: updatedContent } : m));

        try {
            const { error } = await supabase
                .from('messages')
                .update({ content: updatedContent })
                .eq('id', msg.id);
            if (error) throw error;
            showToast('Message deleted for everyone', 'info');
        } catch (err) {
            setAllMessages(prev => prev.map(m => m.id === msg.id ? { ...m, content: previousContent } : m));
            console.error('Error deleting message:', err);
            showToast('Failed to delete message', 'error');
        }
    };

    // Delete for me
    const handleDeleteForMe = (msgId) => {
        setActiveDropdownMsgId(null);
        const next = [...new Set([...deletedForMeIds, msgId])];
        setDeletedForMeIds(next);
        if (user?.id) {
            localStorage.setItem(`wa_deleted_${user.id}`, JSON.stringify(next));
        }
        showToast('Message removed from your view', 'info');
    };

    // Star message
    const handleToggleStar = (msgId) => {
        setActiveDropdownMsgId(null);
        const isStarred = starredIds.includes(msgId);
        const next = isStarred ? starredIds.filter(id => id !== msgId) : [...starredIds, msgId];
        setStarredIds(next);
        if (user?.id) {
            localStorage.setItem(`wa_starred_${user.id}`, JSON.stringify(next));
        }
        showToast(isStarred ? 'Unstarred message' : 'Starred message', 'success');
    };

    // Pin message to top of conversation
    const handleTogglePin = async (msg) => {
        setActiveDropdownMsgId(null);
        const previousContent = msg.content;
        const parsed = parseMessageContent(msg.content);
        const isCurrentlyPinned = parsed.is_pinned;

        // If pinning, unpin any other message in this channel
        if (!isCurrentlyPinned) {
            const currentPinned = activeMessages.find(m => parseMessageContent(m.content).is_pinned);
            if (currentPinned) {
                const prevParsed = parseMessageContent(currentPinned.content);
                const unpinnedContent = JSON.stringify({ ...prevParsed, is_pinned: false });
                await supabase.from('messages').update({ content: unpinnedContent }).eq('id', currentPinned.id);
            }
        }

        const updatedContent = JSON.stringify({
            ...parsed,
            is_pinned: !isCurrentlyPinned
        });

        // Optimistic update
        setAllMessages(prev => prev.map(m => m.id === msg.id ? { ...m, content: updatedContent } : m));

        try {
            const { error } = await supabase.from('messages').update({ content: updatedContent }).eq('id', msg.id);
            if (error) throw error;
            showToast(!isCurrentlyPinned ? 'Message pinned to top' : 'Message unpinned', 'success');
        } catch (err) {
            setAllMessages(prev => prev.map(m => m.id === msg.id ? { ...m, content: previousContent } : m));
            console.error('Error pinning message:', err);
        }
    };

    // Copy text
    const handleCopyText = (msg) => {
        setActiveDropdownMsgId(null);
        const parsed = parseMessageContent(msg.content);
        if (parsed.text) {
            navigator.clipboard.writeText(parsed.text);
            showToast('Copied to clipboard', 'success');
        }
    };

    // Forward message (supports single or multi-select destinations)
    const handleForwardAction = async (destinationsInput) => {
        if (!forwardMessage) return;
        const destList = Array.isArray(destinationsInput) ? destinationsInput : [destinationsInput];
        if (destList.length === 0) return;

        const currentUid = currentUserId || user.id;
        const parsed = parseMessageContent(forwardMessage.content);
        const cleanPayload = { ...parsed };
        delete cleanPayload.reply_to;
        delete cleanPayload.is_pinned;
        delete cleanPayload.is_edited;
        delete cleanPayload.edited_at;
        delete cleanPayload.reactions;

        const payloadObj = {
            ...cleanPayload,
            read_by: [String(currentUid)],
            is_forwarded: true
        };

        const notifSnippet =
            cleanPayload.text ||
            cleanPayload.caption ||
            (cleanPayload.type === 'image' ? '📷 Photo' : cleanPayload.type === 'document' ? '📄 Document' : cleanPayload.type === 'voice' ? '🎙️ Voice note' : 'Forwarded message');

        const insertedMessages = [];
        try {
            for (const destination of destList) {
                const forwardData = {
                    content: JSON.stringify(payloadObj),
                    sender_id: currentUid,
                    sender_name: user.name,
                    sender_role: user.job_role || (isAdmin ? 'Admin' : 'Staff'),
                    channel_type: destination.channel_type,
                    team_name: destination.team_name ?? null
                };

                const { data, error } = await supabase.from('messages').insert([forwardData]).select();
                if (error) throw error;
                if (data && data[0]) {
                    insertedMessages.push(data[0]);
                }
                const notifyChannelId = destination.id || destination.team_name || destination.channel_type;
                if (notifyChannelId) {
                    sendChatPushNotification(notifyChannelId, notifSnippet);
                }
            }

            if (insertedMessages.length > 0) {
                setAllMessages(prev => {
                    const existingIds = new Set(prev.map(m => m.id));
                    const fresh = insertedMessages.filter(m => !existingIds.has(m.id));
                    return fresh.length > 0 ? [...prev, ...fresh] : prev;
                });
            }

            setForwardMessage(null);
            if (destList.length === 1) {
                showToast(`Forwarded to "${destList[0].name}"`, 'success');
                if (destList[0].id) {
                    setActiveChannelId(destList[0].id);
                    setMobileViewActive(true);
                }
            } else {
                showToast(`Forwarded to ${destList.length} chats`, 'success');
            }
        } catch (err) {
            console.error('Error forwarding message:', err);
            showToast('Failed to forward message', 'error');
        }
    };

    // Multi-select toggle
    const handleToggleSelectMsg = (msgId) => {
        setSelectedMsgIds(prev => {
            const next = new Set(prev);
            if (next.has(msgId)) next.delete(msgId);
            else next.add(msgId);
            if (next.size === 0) setIsSelectMode(false);
            return next;
        });
    };

    // Multi-select batch actions
    const handleBatchStar = () => {
        const nextStarred = [...new Set([...starredIds, ...Array.from(selectedMsgIds)])];
        setStarredIds(nextStarred);
        if (user?.id) localStorage.setItem(`wa_starred_${user.id}`, JSON.stringify(nextStarred));
        showToast(`Starred ${selectedMsgIds.size} messages`, 'success');
        setIsSelectMode(false);
        setSelectedMsgIds(new Set());
    };

    const handleBatchDeleteForMe = () => {
        const nextDeleted = [...new Set([...deletedForMeIds, ...Array.from(selectedMsgIds)])];
        setDeletedForMeIds(nextDeleted);
        if (user?.id) localStorage.setItem(`wa_deleted_${user.id}`, JSON.stringify(nextDeleted));
        showToast(`Deleted ${selectedMsgIds.size} messages for you`, 'info');
        setIsSelectMode(false);
        setSelectedMsgIds(new Set());
    };

    // Create New Custom Group (Admin action)
    const handleCreateGroup = async ({ name, description, icon, members: memberIds }) => {
        const groupId = `grp_${Date.now()}`;
        const currentUid = currentUserId || user.id;
        const newGroupObj = {
            id: groupId,
            name,
            description,
            icon: icon || '👥',
            created_by: currentUid,
            created_by_name: user.name,
            members: memberIds,
            created_at: new Date().toISOString()
        };

        try {
            const groupMetaMessage = {
                content: JSON.stringify({ is_group_meta: true, group: newGroupObj }),
                sender_id: currentUid,
                sender_name: user.name,
                sender_role: 'Admin',
                channel_type: 'team',
                team_name: 'system_groups'
            };

            const { error: metaErr } = await supabase.from('messages').insert([groupMetaMessage]);
            if (metaErr) throw metaErr;

            const welcomeMessage = {
                content: JSON.stringify({
                    text: `🎉 *${user.name}* created group "*${name}*" with ${memberIds.length} participants.\nWelcome to the group conversation!`,
                    type: 'text',
                    read_by: [String(currentUid)]
                }),
                sender_id: currentUid,
                sender_name: 'System',
                sender_role: 'Admin',
                channel_type: 'team',
                team_name: groupId
            };
            await supabase.from('messages').insert([welcomeMessage]);

            setGroups(prev => [...prev.filter(g => g.id !== groupId), newGroupObj]);
            setActiveChannelId(groupId);
            setMobileViewActive(true);
            showToast(`Group "${name}" created successfully!`, 'success');
        } catch (err) {
            console.error('Failed to create group:', err);
            showToast('Failed to create group.', 'error');
            throw err;
        }
    };

    // Add members to custom group with instant UI update
    const handleAddMembersToGroup = async (targetGroupIdOrIds, maybeNewMemberIds) => {
        setShowAddMembersModal(false);
        setShowGroupInfoModal(false);
        setInitialAddMembers(false);

        let targetGroupId = activeChannelId;
        let newMemberIds = [];

        if (Array.isArray(targetGroupIdOrIds)) {
            newMemberIds = targetGroupIdOrIds;
        } else if (typeof targetGroupIdOrIds === 'string' && Array.isArray(maybeNewMemberIds)) {
            targetGroupId = targetGroupIdOrIds;
            newMemberIds = maybeNewMemberIds;
        } else if (Array.isArray(maybeNewMemberIds)) {
            newMemberIds = maybeNewMemberIds;
        }

        // Clean: ensure newMemberIds is strictly an array of real employee ID strings
        newMemberIds = newMemberIds.filter(id => typeof id === 'string' && id.length > 5);
        if (newMemberIds.length === 0) return;

        const targetGroup = groups.find(g => g.id === targetGroupId);
        if (!targetGroup) return;

        const currentUid = currentUserId || user?.id;
        const currentMembers = (targetGroup.members || []).filter(id => typeof id === 'string' && id.length > 5);
        const updatedMembers = Array.from(new Set([...currentMembers, ...newMemberIds]));
        const updatedGroupObj = {
            ...targetGroup,
            members: updatedMembers
        };

        const addedEmployees = members.filter(m => newMemberIds.includes(String(m.id)) || (m.employee_id && newMemberIds.includes(String(m.employee_id))));
        const addedNames = addedEmployees.map(m => m.name).join(', ') || `${newMemberIds.length} colleague(s)`;

        // 1. Instant Optimistic State Update for immediate UI reflection!
        setGroups(prev => prev.map(g => g.id === targetGroupId ? updatedGroupObj : g));

        try {
            const updateMetaMessage = {
                content: JSON.stringify({ is_group_meta: true, group: updatedGroupObj }),
                sender_id: currentUid,
                sender_name: user?.name || 'Admin',
                sender_role: 'Admin',
                channel_type: 'team',
                team_name: 'system_groups'
            };
            await supabase.from('messages').insert([updateMetaMessage]);

            const sysMsg = {
                content: JSON.stringify({
                    text: `➕ *${user?.name || 'Admin'}* added *${addedNames}* to the group.`,
                    type: 'text',
                    read_by: [String(currentUid)]
                }),
                sender_id: currentUid,
                sender_name: 'System',
                sender_role: 'Admin',
                channel_type: 'team',
                team_name: targetGroupId
            };
            const { data: insertedSys } = await supabase.from('messages').insert([sysMsg]).select();

            if (insertedSys && insertedSys[0]) {
                setAllMessages(prev => [...prev, insertedSys[0]]);
                setTimeout(() => scrollToBottom('smooth'), 50);
            }
            showToast(`Added ${addedNames} to "${targetGroup.name}"`, 'success');
        } catch (err) {
            console.error('Failed to add members:', err);
            showToast('Failed to add members.', 'error');
        }
    };

    // Remove member from custom group with instant UI update
    const handleRemoveMemberFromGroup = async (arg1, arg2, arg3) => {
        let targetGroupId = activeChannelId;
        let memberIdToRemove = null;
        let memberNameToRemove = 'Member';

        if (typeof arg1 === 'string' && typeof arg2 === 'string') {
            targetGroupId = arg1;
            memberIdToRemove = arg2;
            memberNameToRemove = arg3 || 'Member';
        } else if (typeof arg1 === 'string') {
            memberIdToRemove = arg1;
            memberNameToRemove = arg2 || 'Member';
        }

        const targetGroup = groups.find(g => g.id === targetGroupId);
        if (!targetGroup || !memberIdToRemove) return;

        const currentUid = currentUserId || user?.id;
        const updatedMembers = (targetGroup.members || []).filter(id => id !== memberIdToRemove);
        const updatedAdmins = (targetGroup.admins || []).filter(id => id !== memberIdToRemove);
        const updatedGroupObj = { ...targetGroup, members: updatedMembers, admins: updatedAdmins };

        // 1. Instant optimistic state update
        setGroups(prev => prev.map(g => g.id === targetGroupId ? updatedGroupObj : g));

        try {
            const updateMetaMessage = {
                content: JSON.stringify({ is_group_meta: true, group: updatedGroupObj }),
                sender_id: currentUid,
                sender_name: user?.name || 'Admin',
                sender_role: 'Admin',
                channel_type: 'team',
                team_name: 'system_groups'
            };
            await supabase.from('messages').insert([updateMetaMessage]);

            const sysMsg = {
                content: JSON.stringify({
                    text: `➖ *${user?.name || 'Admin'}* removed *${memberNameToRemove}* from the group.`,
                    type: 'text',
                    read_by: [String(currentUid)]
                }),
                sender_id: currentUid,
                sender_name: 'System',
                sender_role: 'Admin',
                channel_type: 'team',
                team_name: targetGroupId
            };
            const { data: insertedSys } = await supabase.from('messages').insert([sysMsg]).select();

            if (insertedSys && insertedSys[0]) {
                setAllMessages(prev => [...prev, insertedSys[0]]);
            }
            showToast(`Removed ${memberNameToRemove} from group`, 'info');
        } catch (err) {
            console.error('Failed to remove member:', err);
            showToast('Failed to remove member', 'error');
        }
    };

    // Promote member to Group Admin (Jagan exclusive super admin power)
    const handlePromoteAdmin = async (targetGroupId, memberId, memberName) => {
        const targetGroup = groups.find(g => g.id === targetGroupId);
        if (!targetGroup) return;

        const currentAdmins = targetGroup.admins || [targetGroup.created_by];
        if (currentAdmins.includes(memberId)) return;

        const updatedAdmins = [...currentAdmins, memberId];
        const updatedGroupObj = { ...targetGroup, admins: updatedAdmins };

        setGroups(prev => prev.map(g => g.id === targetGroupId ? updatedGroupObj : g));
        const currentUid = currentUserId || user?.id;

        try {
            const updateMetaMessage = {
                content: JSON.stringify({ is_group_meta: true, group: updatedGroupObj }),
                sender_id: currentUid,
                sender_name: user?.name || 'JAGAN',
                sender_role: 'Admin',
                channel_type: 'team',
                team_name: 'system_groups'
            };
            await supabase.from('messages').insert([updateMetaMessage]);

            const sysMsg = {
                content: JSON.stringify({
                    text: `⭐ *${user?.name || 'JAGAN'}* promoted *${memberName || 'Member'}* to Group Admin.`,
                    type: 'text',
                    read_by: [String(currentUid)]
                }),
                sender_id: currentUid,
                sender_name: 'System',
                sender_role: 'Admin',
                channel_type: 'team',
                team_name: targetGroupId
            };
            const { data } = await supabase.from('messages').insert([sysMsg]).select();
            if (data && data[0]) {
                setAllMessages(prev => [...prev, data[0]]);
            }
            showToast(`Promoted ${memberName} to Group Admin`, 'success');
        } catch (err) {
            console.error('Failed to promote admin:', err);
            showToast('Failed to promote member to admin', 'error');
        }
    };

    // Demote member from Group Admin (Jagan exclusive super admin power)
    const handleDemoteAdmin = async (targetGroupId, memberId, memberName) => {
        const targetGroup = groups.find(g => g.id === targetGroupId);
        if (!targetGroup) return;

        const currentAdmins = targetGroup.admins || [targetGroup.created_by];
        const updatedAdmins = currentAdmins.filter(a => a !== memberId);
        const updatedGroupObj = { ...targetGroup, admins: updatedAdmins };

        setGroups(prev => prev.map(g => g.id === targetGroupId ? updatedGroupObj : g));
        const currentUid = currentUserId || user?.id;

        try {
            const updateMetaMessage = {
                content: JSON.stringify({ is_group_meta: true, group: updatedGroupObj }),
                sender_id: currentUid,
                sender_name: user?.name || 'JAGAN',
                sender_role: 'Admin',
                channel_type: 'team',
                team_name: 'system_groups'
            };
            await supabase.from('messages').insert([updateMetaMessage]);

            const sysMsg = {
                content: JSON.stringify({
                    text: `ℹ️ *${user?.name || 'JAGAN'}* dismissed *${memberName || 'Member'}* as Group Admin.`,
                    type: 'text',
                    read_by: [String(currentUid)]
                }),
                sender_id: currentUid,
                sender_name: 'System',
                sender_role: 'Admin',
                channel_type: 'team',
                team_name: targetGroupId
            };
            const { data } = await supabase.from('messages').insert([sysMsg]).select();
            if (data && data[0]) {
                setAllMessages(prev => [...prev, data[0]]);
            }
            showToast(`Dismissed ${memberName} as Group Admin`, 'info');
        } catch (err) {
            console.error('Failed to demote admin:', err);
            showToast('Failed to demote admin', 'error');
        }
    };

    // Delete group
    const handleDeleteGroup = async (groupId, groupName) => {
        if (!window.confirm(`Are you sure you want to delete the group "${groupName}"?`)) return;

        const currentUid = currentUserId || user.id;
        try {
            const deleteMetaMessage = {
                content: JSON.stringify({ is_group_meta: true, is_deleted: true, group: { id: groupId } }),
                sender_id: currentUid,
                sender_name: user?.name || 'Admin',
                sender_role: 'Admin',
                channel_type: 'team',
                team_name: 'system_groups'
            };
            await supabase.from('messages').insert([deleteMetaMessage]);

            setGroups(prev => prev.filter(g => g.id !== groupId));
            setActiveChannelId('common');
            setShowGroupInfoModal(false);
            setIsRightPanelOpen(false);
            showToast(`Group "${groupName}" deleted`, 'info');
        } catch (err) {
            console.error('Failed to delete group:', err);
            showToast('Failed to delete group', 'error');
        }
    };

    // Select conversation handler
    const handleSelectConversation = (convId) => {
        if (convId === 'admin' && !isAdmin) {
            showToast('Admin Room is restricted to administrators only', 'error');
            return;
        }
        setActiveChannelId(convId);
        setMobileViewActive(true);
        setActiveDropdownMsgId(null);
        clearDeliveredChatNotifications(convId);
    };

    // Select employee from "+ New Chat" to start 1-to-1 conversation
    const handleSelectEmployeeForDirectChat = (employee) => {
        if (!employee || !currentUserId) return;
        const dmId = getDmChannelId(currentUserId, employee.id);
        setActiveChannelId(dmId);
        setMobileViewActive(true);
        setShowNewChatModal(false);
    };

    // VOIP Call notification placeholder
    const handleCallClick = (type) => {
        showToast(`📞 Enterprise ${type === 'video' ? 'Video' : 'Voice'} Calling via WebRTC will be available in the next security release.`, 'info');
    };

    // Pinned message for active view
    const currentPinnedMsg = activeMessages.find(m => {
        const p = parseMessageContent(m.content);
        return p.is_pinned && !p.is_deleted_everyone;
    });

    // Active typing user string
    const activeTypingData = typingUsersByChannel[activeChannelId];
    const typingIndicatorText = activeTypingData ? `${activeTypingData.userName} is typing...` : null;

    // Direct partner online status
    const isDirectPartnerOnline = activeConversation.partnerId 
        ? onlineUserIds.has(String(activeConversation.partnerId)) 
        : false;

    // Active group online members count
    const activeGroupOnlineCount = useMemo(() => {
        if (activeConversation.type !== 'group' || !Array.isArray(activeConversation.members)) return 0;
        return activeConversation.members.filter(memId => {
            const memIdStr = String(memId);
            if (onlineUserIds.has(memIdStr)) return true;
            const emp = members.find(m => String(m.id) === memIdStr || String(m.employee_id) === memIdStr);
            if (emp && (onlineUserIds.has(String(emp.id)) || (emp.employee_id && onlineUserIds.has(String(emp.employee_id))))) {
                return true;
            }
            return false;
        }).length;
    }, [activeConversation, onlineUserIds, members]);

    // Enriched active messages for right panel
    const enrichedActiveMessages = activeMessages.map(m => ({
        ...m,
        parsedContent: parseMessageContent(m.content),
        isStarred: starredIds.includes(m.id)
    }));

    return (
        <Layout fullWidth={true} hideBottomNav={mobileViewActive}>
            <div className={`wa-chat-container ${mobileViewActive ? 'mobile-chat-active' : 'mobile-list-active'}`}>
                {/* 1. LEFT COLUMN: CONVERSATION LIST & SEARCH */}
                <div className="wa-left-column">
                    <ChatConversationsList 
                        currentUser={user}
                        conversations={conversations}
                        activeChannelId={activeChannelId}
                        onSelectConversation={handleSelectConversation}
                        onOpenNewChat={() => setShowNewChatModal(true)}
                        onOpenStarred={() => setShowStarredModal(true)}
                        unreadCounts={unreadCountsMap}
                        onlineUserIds={onlineUserIds}
                        pinnedChannelIds={pinnedChannelIds}
                        starredCount={starredIds.length}
                        onAvatarUpload={handleAvatarUpload}
                        isUploadingAvatar={isUploadingAvatar}
                        onOpenGroupProfile={() => setShowGroupProfileModal(true)}
                    />
                </div>

                {/* 2. MIDDLE COLUMN: ACTIVE CONVERSATION AREA */}
                <div className="wa-middle-column">
                    {/* Active Conversation Sticky Header */}
                    <ChatHeader 
                        activeConversation={activeConversation}
                        typingText={typingIndicatorText}
                        isOnline={isDirectPartnerOnline}
                        onlineCount={activeGroupOnlineCount}
                        onBack={() => setMobileViewActive(false)}
                        onToggleInfoPanel={() => {
                            if (activeConversation?.type !== 'direct') {
                                setShowGroupProfileModal(true);
                            } else {
                                setIsRightPanelOpen(!isRightPanelOpen);
                            }
                        }}
                    />

                    {/* Multi-Select Messages Floating Bar */}
                    {isSelectMode && selectedMsgIds.size > 0 && (
                        <div className="wa-multi-select-toolbar">
                            <button 
                                type="button" 
                                className="wa-select-close-btn"
                                onClick={() => {
                                    setIsSelectMode(false);
                                    setSelectedMsgIds(new Set());
                                }}
                            >
                                <X size={16} />
                            </button>
                            <span className="wa-select-count">{selectedMsgIds.size} selected</span>
                            <div className="wa-select-actions">
                                <button type="button" onClick={handleBatchStar} title="Star selected">
                                    <Star size={16} /> Star
                                </button>
                                <button type="button" onClick={handleBatchDeleteForMe} title="Delete for me">
                                    <Trash2 size={16} /> Delete
                                </button>
                            </div>
                        </div>
                    )}

                    {/* Pinned Message Sticky Banner */}
                    <WhatsAppPinnedBanner 
                        pinnedMessage={currentPinnedMsg} 
                        onJumpToMessage={handleJumpToMessage}
                        onUnpin={() => handleTogglePin(currentPinnedMsg)}
                        isAdmin={isAdmin}
                    />

                    {/* Messages Scroll Area with Authentic WhatsApp Wallpaper */}
                    <div 
                        ref={messagesContainerRef}
                        onScroll={handleScroll}
                        className="wa-messages-scroll"
                    >
                        {loading ? (
                            <div className="wa-loading-state">
                                <div className="wa-spinner"></div>
                                <span>Loading messages...</span>
                            </div>
                        ) : fetchError ? (
                            <div className="wa-error-state">
                                <AlertCircle size={40} className="text-red-500 mb-2" />
                                <h3>Unable to Load Messages</h3>
                                <p>{fetchError}</p>
                                <button type="button" onClick={fetchAllMessages} className="wa-retry-btn">
                                    <RefreshCw size={14} /> Retry
                                </button>
                            </div>
                        ) : activeMessages.length === 0 ? (
                            <div className="wa-empty-state">
                                <div className="wa-empty-icon-wrap">
                                    <MessageSquare size={36} className="text-emerald-500" />
                                </div>
                                <h3>Welcome to {activeConversation.title}!</h3>
                                <p>
                                    Messages are end-to-end encrypted on XPOOL cloud and support audio notes, attachments, and real-time read receipts.
                                </p>
                            </div>
                        ) : (
                            <div className="wa-bubbles-wrapper">
                                {activeMessages.map((msg, index) => {
                                    const isMe = String(msg.sender_id) === String(currentUserId);
                                    const parsed = parseMessageContent(msg.content);
                                    const isDeleted = parsed.is_deleted_everyone;
                                    const isStarred = starredIds.includes(msg.id);
                                    const isPinned = parsed.is_pinned;
                                    const senderColor = getSenderColor(msg.sender_id);
                                    const isHighlighted = highlightedMsgId === msg.id;
                                    const isSelected = selectedMsgIds.has(msg.id);

                                    const prevMsg = activeMessages[index - 1];
                                    const showDateDivider = !prevMsg || 
                                        new Date(prevMsg.created_at).toDateString() !== new Date(msg.created_at).toDateString();

                                    // System notifications (added/removed member, group created)
                                    if (msg.sender_name === 'System') {
                                        return (
                                            <React.Fragment key={msg.id || index}>
                                                {showDateDivider && (
                                                    <div className="wa-date-divider-wrap">
                                                        <span className="wa-date-badge">
                                                            {getDateDivider(msg.created_at)}
                                                        </span>
                                                    </div>
                                                )}
                                                <div className="wa-system-message-row">
                                                    <div className="wa-system-message-pill">
                                                        {renderWhatsAppText(parsed.text)}
                                                    </div>
                                                </div>
                                            </React.Fragment>
                                        );
                                    }

                                    return (
                                        <React.Fragment key={msg.id || index}>
                                            {showDateDivider && (
                                                <div className="wa-date-divider-wrap">
                                                    <span className="wa-date-badge">
                                                        {getDateDivider(msg.created_at)}
                                                    </span>
                                                </div>
                                            )}

                                            <div 
                                                id={`msg-${msg.id}`}
                                                className={`wa-bubble-row ${isMe ? 'outgoing' : 'incoming'} ${isHighlighted ? 'highlight' : ''} ${activeDropdownMsgId === msg.id ? 'menu-open' : ''}`}
                                            >
                                                {/* Select mode checkbox */}
                                                {isSelectMode && (
                                                    <div 
                                                        className={`wa-select-checkbox ${isSelected ? 'checked' : ''}`}
                                                        onClick={() => handleToggleSelectMsg(msg.id)}
                                                    >
                                                        {isSelected && <Check size={12} />}
                                                    </div>
                                                )}


                                                {/* WhatsApp Bubble */}
                                                <div
                                                    className={`wa-bubble ${isMe ? 'outgoing' : 'incoming'}`}
                                                    onContextMenu={(e) => {
                                                        if (isDeleted) return;
                                                        e.preventDefault();
                                                        handleOpenMsgActionMenu(msg.id, e.currentTarget);
                                                    }}
                                                >
                                                    {/* Directional Tail SVG */}
                                                    <span className={`wa-bubble-tail ${isMe ? 'tail-out' : 'tail-in'}`} />

                                                    {/* Sender Name in chat */}
                                                    {!isMe && (
                                                        <div className="wa-bubble-header">
                                                            <span className="wa-bubble-sender">
                                                                {msg.sender_name}
                                                            </span>
                                                        </div>
                                                    )}

                                                    {/* Forwarded Tag */}
                                                    {parsed.is_forwarded && (
                                                        <div className="wa-forwarded-tag">
                                                            <em>↪ Forwarded</em>
                                                        </div>
                                                    )}

                                                    {/* Quoted Message Preview inside bubble */}
                                                    {parsed.reply_to && (
                                                        <div 
                                                            className="wa-quoted-container"
                                                            onClick={() => handleJumpToMessage(parsed.reply_to.id)}
                                                        >
                                                            <div className="wa-quoted-accent" />
                                                            <div className="wa-quoted-content">
                                                                <span className="wa-quoted-author">
                                                                    {parsed.reply_to.sender_name}
                                                                </span>
                                                                <span className="wa-quoted-snippet">
                                                                    {parsed.reply_to.text}
                                                                </span>
                                                            </div>
                                                        </div>
                                                    )}

                                                    {/* Message Content */}
                                                    {isDeleted ? (
                                                        <div className="wa-deleted-text">
                                                            🚫 <em>This message was deleted</em>
                                                        </div>
                                                    ) : (
                                                        <>
                                                            {/* Voice Message Note */}
                                                            {parsed.type === 'voice' && (parsed.file_url || parsed.url || parsed.audio_url) && (
                                                                <WhatsAppVoicePlayer 
                                                                    audioUrl={parsed.file_url || parsed.url || parsed.audio_url} 
                                                                    duration={parsed.duration}
                                                                    isMe={isMe} 
                                                                />
                                                            )}

                                                            {/* Image Attachment (Single or Multi-Photo Grid) */}
                                                            {parsed.type === 'image' && (
                                                                <WhatsAppMediaGrid 
                                                                    files={parsed.attachments || (parsed.file_url ? [{ file_url: parsed.file_url, file_name: parsed.file_name }] : [])}
                                                                    onImageClick={(index) => {
                                                                        const allMedia = (parsed.attachments && parsed.attachments.length > 0)
                                                                            ? parsed.attachments
                                                                            : [{ file_url: parsed.file_url, file_name: parsed.file_name }];
                                                                        const targetItem = allMedia[index];
                                                                        const targetUrl = targetItem?.url || targetItem?.file_url || parsed.file_url;
                                                                        const targetName = targetItem?.name || targetItem?.file_name || parsed.file_name || 'chat_photo.jpg';

                                                                        const msgDate = new Date(msg.created_at);
                                                                        const dayMonth = msgDate.toLocaleDateString('en-GB', { day: 'numeric', month: 'long' });
                                                                        const timeStr = msgDate.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true }).toLowerCase();
                                                                        const fullTimestamp = `${dayMonth}, ${timeStr}`;

                                                                        setLightboxMedia({
                                                                            url: targetUrl,
                                                                            caption: parsed.caption || parsed.text,
                                                                            allUrls: allMedia.map(m => m.url || m.file_url),
                                                                            initialIndex: index,
                                                                            senderName: isMe ? 'You' : (msg.sender_name || 'Teammate'),
                                                                            timestamp: fullTimestamp
                                                                        });
                                                                    }}
                                                                />
                                                            )}

                                                            {/* Document Attachment */}
                                                            {parsed.type === 'document' && (
                                                                <WhatsAppDocumentBubble 
                                                                    fileName={parsed.file_name || parsed.fileName}
                                                                    fileSize={parsed.file_size || parsed.fileSize}
                                                                    fileUrl={parsed.file_url || parsed.fileUrl}
                                                                    mimeType={parsed.mime_type || parsed.mimeType}
                                                                    isMe={isMe} 
                                                                />
                                                            )}

                                                            {/* Formatted Text */}
                                                            {parsed.text && parsed.type !== 'voice' && (
                                                                <div className="wa-text-content">
                                                                    {renderWhatsAppText(parsed.text)}
                                                                </div>
                                                            )}
                                                        </>
                                                    )}

                                                    {/* Bubble Meta (Timestamp, Edited, Star, Double Ticks) */}
                                                    <div className="wa-bubble-meta">
                                                        {parsed.is_edited && !isDeleted && (
                                                            <span className="wa-edited-tag">edited</span>
                                                        )}
                                                        {isPinned && !isDeleted && (
                                                            <Pin size={11} className="wa-meta-pin text-yellow-400 fill-yellow-400" />
                                                        )}
                                                        <span className="wa-timestamp">
                                                            {new Date(msg.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                                                        </span>
                                                        {msg.sender_name !== 'System' && isMe && (
                                                            <span 
                                                                className="wa-ticks" 
                                                                title={isMessageFullyRead(msg) ? "Read by all members" : "Delivered"}
                                                            >
                                                                {isMessageFullyRead(msg) ? (
                                                                    <CheckCheck size={14} className="wa-tick-blue" />
                                                                ) : (
                                                                    <CheckCheck size={14} className="wa-tick-grey" />
                                                                )}
                                                            </span>
                                                        )}
                                                    </div>

                                                    {/* Floating Hover Actions Bar */}
                                                    {!isDeleted && (
                                                        <div className="wa-bubble-hover-actions">
                                                            {/* Action Trigger Dropdown */}
                                                            <div className="wa-dropdown-wrap">
                                                                <button
                                                                    type="button"
                                                                    className="wa-msg-action-trigger"
                                                                    onClick={(e) => {
                                                                        e.stopPropagation();
                                                                        handleOpenMsgActionMenu(msg.id, e.currentTarget);
                                                                    }}
                                                                    aria-label="Message actions"
                                                                >
                                                                    <ChevronDown size={14} />
                                                                </button>

                                                                {activeDropdownMsgId === msg.id && (
                                                                    <div className={`wa-actions-dropdown ${isMe ? 'align-right' : 'align-left'} ${activeDropdown.openUp ? 'open-up' : 'open-down'}`}>
                                                                        <button 
                                                                            type="button" 
                                                                            onClick={() => {
                                                                                setReplyingTo({
                                                                                    id: msg.id,
                                                                                    sender_name: msg.sender_name,
                                                                                    text: parsed.text,
                                                                                    type: parsed.type
                                                                                });
                                                                                setActiveDropdownMsgId(null);
                                                                                inputRef.current?.focus();
                                                                            }}
                                                                        >
                                                                            <CornerUpLeft size={14} /> Reply
                                                                        </button>
                                                                        <button type="button" onClick={() => handleCopyText(msg)}>
                                                                            <Copy size={14} /> Copy
                                                                        </button>
                                                                        <button type="button" onClick={() => handleTogglePin(msg)}>
                                                                            <Pin size={14} />
                                                                            {isPinned ? 'Unpin' : 'Pin to top'}
                                                                        </button>
                                                                        <button type="button" onClick={() => { setForwardMessage(msg); setActiveDropdownMsgId(null); }}>
                                                                            <Send size={14} /> Forward
                                                                        </button>
                                                                        <button 
                                                                            type="button" 
                                                                            onClick={() => {
                                                                                setIsSelectMode(true);
                                                                                setSelectedMsgIds(new Set([msg.id]));
                                                                                setActiveDropdownMsgId(null);
                                                                            }}
                                                                        >
                                                                            <Check size={14} /> Select
                                                                        </button>
                                                                        {isMe && parsed.type === 'text' && (
                                                                            <button type="button" onClick={() => handleStartEdit(msg)}>
                                                                                <Edit3 size={14} /> Edit
                                                                            </button>
                                                                        )}
                                                                        <div className="wa-dropdown-divider" />
                                                                        <button type="button" onClick={() => handleDeleteForMe(msg.id)}>
                                                                            <Trash2 size={14} /> Delete for me
                                                                        </button>
                                                                        {(isMe || isAdmin) && (
                                                                            <button 
                                                                                type="button" 
                                                                                className="text-red-400"
                                                                                onClick={() => handleDeleteForEveryone(msg)}
                                                                            >
                                                                                <Trash2 size={14} /> Delete for everyone
                                                                            </button>
                                                                        )}
                                                                    </div>
                                                                )}
                                                            </div>
                                                        </div>
                                                    )}
                                                </div>
                                            </div>
                                        </React.Fragment>
                                    );
                                })}
                                <div ref={messagesEndRef} />
                            </div>
                        )}
                    </div>

                    {/* Floating Scroll to Bottom Button */}
                    {showScrollBottom && (
                        <button 
                            type="button" 
                            className="wa-scroll-bottom-btn" 
                            onClick={() => scrollToBottom('smooth')}
                            title="Jump to latest"
                        >
                            <ArrowDown size={18} />
                        </button>
                    )}

                    {/* Quoted Message Preview Bar (above input) */}
                    {replyingTo && (
                        <div className="wa-reply-preview-bar">
                            <div className="wa-reply-accent" />
                            <div className="wa-reply-content">
                                <span className="wa-reply-author">Replying to {replyingTo.sender_name}</span>
                                <span className="wa-reply-snippet">{replyingTo.text || 'Message'}</span>
                            </div>
                            <button 
                                type="button" 
                                onClick={() => setReplyingTo(null)} 
                                className="wa-reply-close-btn"
                            >
                                <X size={16} />
                            </button>
                        </div>
                    )}

                    {/* Photo Preview Modal (WhatsApp Multi-Photo Style) */}
                    <PhotoPreviewModal 
                        isOpen={selectedPhotos.length > 0}
                        photos={selectedPhotos}
                        recipientName={activeConversation?.title || 'Chat'}
                        onClose={() => {
                            selectedPhotos.forEach((p) => {
                                if (p?.previewUrl) URL.revokeObjectURL(p.previewUrl);
                            });
                            setSelectedPhotos([]);
                        }}
                        onSend={handleSendPhotos}
                        onAddMore={() => photosInputRef.current?.click()}
                        onRemovePhoto={(idx) => setSelectedPhotos(prev => {
                            const target = prev[idx];
                            if (target?.previewUrl) URL.revokeObjectURL(target.previewUrl);
                            return prev.filter((_, i) => i !== idx);
                        })}
                        isUploading={isUploadingMedia}
                    />

                    {/* Document Preview Modal (Multi-Document Support) */}
                    <DocumentPreviewModal 
                        isOpen={selectedDocs.length > 0}
                        files={selectedDocs}
                        recipientName={activeConversation?.title || 'Chat'}
                        onClose={() => setSelectedDocs([])}
                        onSend={handleSendDocuments}
                        onAddMore={() => docInputRef.current?.click()}
                        onRemoveFile={(idx) => setSelectedDocs(prev => prev.filter((_, i) => i !== idx))}
                        isUploading={isUploadingMedia}
                    />

                    {/* WhatsApp-Style Full Overlay "Edit message" Experience */}
                    {editingMessageId && (() => {
                        const targetEditMsg = allMessages.find(m => m.id === editingMessageId);
                        const targetParsed = targetEditMsg ? parseMessageContent(targetEditMsg.content) : {};
                        const cancelEdit = () => {
                            setEditingMessageId(null);
                            setEditingText('');
                        };
                        return (
                            <div className="wa-edit-overlay" onClick={cancelEdit}>
                                <div className="wa-edit-top-bar" onClick={(e) => e.stopPropagation()}>
                                    <button
                                        type="button"
                                        onClick={cancelEdit}
                                        className="wa-edit-back-btn"
                                        aria-label="Cancel edit"
                                        title="Back"
                                    >
                                        <ArrowLeft size={22} />
                                    </button>
                                    <h3>Edit message</h3>
                                </div>

                                <div className="wa-edit-focus-area" onClick={(e) => e.stopPropagation()}>
                                    <div className="wa-bubble outgoing wa-edit-preview-bubble">
                                        <div className="wa-text-content">
                                            {renderWhatsAppText(editingText || targetParsed.text || '')}
                                        </div>
                                        <div className="wa-bubble-meta">
                                            <span className="wa-timestamp">
                                                {targetEditMsg?.created_at
                                                    ? new Date(targetEditMsg.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
                                                    : ''}
                                            </span>
                                            <span className="wa-ticks">
                                                <CheckCheck size={14} className="wa-tick-grey" />
                                            </span>
                                        </div>
                                    </div>
                                </div>

                                <form
                                    onSubmit={handleSaveEdit}
                                    className="wa-edit-composer"
                                    onClick={(e) => e.stopPropagation()}
                                >
                                    <div className="wa-input-pill-container">
                                        <button
                                            type="button"
                                            onClick={() => openDeviceKeyboard(editInputRef)}
                                            className="wa-pill-icon-btn wa-emoji-btn"
                                            title="Open keyboard for emoji"
                                            aria-label="Open keyboard for emoji"
                                        >
                                            <Smile size={22} />
                                        </button>
                                        <input
                                            ref={editInputRef}
                                            type="text"
                                            value={editingText}
                                            onChange={(e) => setEditingText(e.target.value)}
                                            placeholder="Edit message"
                                            className="wa-pill-text-input"
                                            autoFocus
                                        />
                                    </div>
                                    <button
                                        type="submit"
                                        disabled={!editingText.trim()}
                                        className="wa-edit-confirm-fab"
                                        title="Save edited message"
                                        aria-label="Save edited message"
                                    >
                                        <Check size={21} strokeWidth={2.5} className="text-white" />
                                    </button>
                                </form>
                            </div>
                        );
                    })()}

                    {/* WhatsApp Sticky Composer */}
                    <div className="wa-footer">
                        {isRecording ? (
                            /* Live Recording UI */
                            <div className="wa-recording-ui">
                                <button 
                                    type="button" 
                                    onClick={cancelRecording} 
                                    className="wa-record-cancel-btn"
                                    title="Cancel recording"
                                >
                                    <Trash2 size={18} />
                                </button>

                                <div className="wa-recording-indicator">
                                    <span className="wa-record-pulse-dot" />
                                    <span className="wa-record-time">
                                        {Math.floor(recordingSeconds / 60)}:{recordingSeconds % 60 < 10 ? '0' : ''}{recordingSeconds % 60}
                                    </span>
                                    <div className="wa-record-waves">
                                        <span></span><span></span><span></span><span></span><span></span>
                                    </div>
                                </div>

                                <button 
                                    type="button" 
                                    onClick={stopRecordingAndSend} 
                                    className="wa-record-send-btn"
                                    title="Send voice note"
                                >
                                    <Send size={18} />
                                </button>
                            </div>
                        ) : (
                            /* Regular WhatsApp Message Input Form (Light Theme) */
                            <form onSubmit={handleSendMessage} className="wa-input-form-v2">
                                {/* Left White Rounded WhatsApp Pill */}
                                <div className="wa-input-pill-container">
                                    {/* Emoji Keyboard Button */}
                                    <button 
                                        type="button" 
                                        onClick={() => openDeviceKeyboard(inputRef)}
                                        className="wa-pill-icon-btn wa-emoji-btn"
                                        title="Open keyboard for emoji"
                                        aria-label="Open keyboard for emoji"
                                    >
                                        <Smile size={22} />
                                    </button>

                                    {/* Main Text Input */}
                                    <input
                                        ref={inputRef}
                                        type="text"
                                        value={newMessage}
                                        onChange={(e) => {
                                            setNewMessage(e.target.value);
                                            sendTypingBroadcast();
                                        }}
                                        placeholder="Type a message"
                                        className="wa-pill-text-input"
                                    />

                                    {/* Attachment Clip Button */}
                                    <div className="wa-attach-wrap">
                                        <button 
                                            type="button" 
                                            onClick={() => setShowAttachMenu(!showAttachMenu)}
                                            className="wa-pill-icon-btn"
                                            title="Attach"
                                        >
                                            <Paperclip size={20} />
                                        </button>

                                        {/* 4-Option Attachment Menu */}
                                        <AttachmentMenu 
                                            isOpen={showAttachMenu}
                                            onClose={() => setShowAttachMenu(false)}
                                            onSelectPhotos={() => photosInputRef.current?.click()}
                                            onSelectDocument={() => docInputRef.current?.click()}
                                            onSelectVideo={() => videoInputRef.current?.click()}
                                            onSelectCamera={() => setIsLiveCameraOpen(true)}
                                        />

                                        {/* Hidden File Inputs */}
                                        <input 
                                            type="file" 
                                            ref={photosInputRef} 
                                            accept="image/*" 
                                            multiple
                                            style={{ display: 'none' }}
                                            onChange={handlePhotosSelect}
                                        />
                                        <input 
                                            type="file" 
                                            ref={docInputRef} 
                                            accept=".pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.zip,.rar,.7z,.csv,application/*,text/*" 
                                            multiple
                                            style={{ display: 'none' }}
                                            onChange={handleDocumentSelect}
                                        />
                                        <input 
                                            type="file" 
                                            ref={videoInputRef} 
                                            accept="video/*" 
                                            multiple
                                            style={{ display: 'none' }}
                                            onChange={handlePhotosSelect}
                                        />
                                        <input 
                                            type="file" 
                                            ref={cameraInputRef} 
                                            accept="image/*" 
                                            capture="environment"
                                            style={{ display: 'none' }}
                                            onChange={handleCameraFileInputChange}
                                        />
                                    </div>

                                    {/* Direct Camera Button */}
                                    <button 
                                        type="button" 
                                        onClick={() => setIsLiveCameraOpen(true)}
                                        className="wa-pill-icon-btn"
                                        title="Camera"
                                    >
                                        <Camera size={20} />
                                    </button>
                                </div>

                                {/* Right WhatsApp Circular Action Button (Green FAB) */}
                                {newMessage.trim() ? (
                                    <button
                                        type="submit"
                                        className="wa-pink-fab-btn"
                                        title="Send message"
                                    >
                                        <Send size={19} className="text-white" />
                                    </button>
                                ) : (
                                    <button
                                        type="button"
                                        onClick={startRecording}
                                        className="wa-pink-fab-btn"
                                        title="Voice message"
                                    >
                                        <Mic size={21} className="text-white" />
                                    </button>
                                )}
                            </form>
                        )}
                    </div>
                </div>

                {/* 3. RIGHT COLUMN: EXPANDABLE CHAT INFO PANEL (DESKTOP) */}
                {isRightPanelOpen && (
                    <div className="wa-right-column">
                        <ChatRightPanel 
                            activeConversation={activeConversation}
                            messages={enrichedActiveMessages}
                            members={members}
                            currentUser={user}
                            currentUserId={currentUserId}
                            isAdmin={isAdmin}
                            onlineUserIds={onlineUserIds}
                            onClose={() => setIsRightPanelOpen(false)}
                            onOpenAddMembers={() => setShowAddMembersModal(true)}
                            onRemoveMember={handleRemoveMemberFromGroup}
                            onDeleteGroup={handleDeleteGroup}
                            onJumpToMessage={handleJumpToMessage}
                            onOpenMediaLightbox={(media) => setLightboxMedia(media)}
                            onOpenDirectChat={handleSelectEmployeeForDirectChat}
                        />
                    </div>
                )}
            </div>

            {/* Lightbox Modal */}
            {lightboxMedia && (
                <WhatsAppMediaLightbox 
                    mediaUrl={lightboxMedia.url} 
                    caption={lightboxMedia.caption} 
                    allUrls={lightboxMedia.allUrls}
                    initialIndex={lightboxMedia.initialIndex || 0}
                    senderName={lightboxMedia.senderName || 'You'}
                    timestamp={lightboxMedia.timestamp || ''}
                    onClose={() => setLightboxMedia(null)} 
                />
            )}

            {/* Reactions Modal */}
            {activeReactionsModal && (
                <WhatsAppReactionsModal 
                    reactions={activeReactionsModal} 
                    members={members}
                    onClose={() => setActiveReactionsModal(null)} 
                />
            )}

            {/* Full-Screen Forward Selector */}
            {forwardMessage && (
                <WhatsAppForwardModal 
                    message={forwardMessage}
                    currentChannel={activeChannelId}
                    conversations={conversations}
                    members={members}
                    currentUserId={currentUserId}
                    isAdmin={isAdmin}
                    onForward={handleForwardAction}
                    onClose={() => setForwardMessage(null)}
                />
            )}

            {/* Starred Messages Modal */}
            {showStarredModal && (
                <WhatsAppStarredModal 
                    starredMessages={allMessages.filter(m => starredIds.includes(m.id))}
                    onJumpToMessage={(id) => {
                        setShowStarredModal(false);
                        handleJumpToMessage(id);
                    }}
                    onClose={() => setShowStarredModal(false)}
                />
            )}

            {/* New Chat Modal (1-to-1 or New Group) */}
            {showNewChatModal && (
                <NewChatModal 
                    members={members}
                    currentUser={user}
                    onlineUserIds={onlineUserIds}
                    onSelectEmployee={handleSelectEmployeeForDirectChat}
                    onOpenCreateGroup={() => setShowNewGroupModal(true)}
                    isAdmin={isAdmin}
                    onClose={() => setShowNewChatModal(false)}
                />
            )}

            {/* Create New WhatsApp Group Modal (Admins) */}
            {showNewGroupModal && (
                <WhatsAppNewGroupModal 
                    members={members}
                    currentUser={user}
                    onCreateGroup={handleCreateGroup}
                    onClose={() => setShowNewGroupModal(false)}
                />
            )}

            {/* Group Info Modal (for mobile or direct admin action) */}
            {showGroupInfoModal && activeConversation.type === 'group' && (
                <WhatsAppGroupInfoModal 
                    group={activeConversation}
                    members={members}
                    currentUser={user}
                    isAdmin={isAdmin}
                    initialOpenAdd={initialAddMembers}
                    onAddMembers={handleAddMembersToGroup}
                    onRemoveMember={handleRemoveMemberFromGroup}
                    onDeleteGroup={handleDeleteGroup}
                    onClose={() => {
                        setShowGroupInfoModal(false);
                        setInitialAddMembers(false);
                    }}
                />
            )}

            {/* Add Group Members Modal */}
            {showAddMembersModal && activeConversation.type === 'group' && (
                <AddGroupMembersModal 
                    group={activeConversation}
                    members={members}
                    onlineUserIds={onlineUserIds}
                    onAddMembers={(targetGroupId, newIds) => handleAddMembersToGroup(targetGroupId, newIds)}
                    onClose={() => setShowAddMembersModal(false)}
                />
            )}

            {/* Full-Screen WhatsApp Group Profile Modal (Image 1 replica) */}
            {showGroupProfileModal && activeConversation && activeConversation.type !== 'direct' && (
                <WhatsAppGroupProfileModal 
                    group={activeConversation}
                    members={members}
                    currentUser={user}
                    currentUserId={currentUserId}
                    isAdmin={isAdmin}
                    messages={enrichedActiveMessages}
                    onOpenAddMembers={() => {
                        setShowGroupProfileModal(false);
                        setShowAddMembersModal(true);
                    }}
                    onRemoveMember={handleRemoveMemberFromGroup}
                    onPromoteAdmin={handlePromoteAdmin}
                    onDemoteAdmin={handleDemoteAdmin}
                    onDeleteGroup={handleDeleteGroup}
                    onUpdateGroupIcon={handleUpdateGroupIcon}
                    onSelectDirectChat={(member) => {
                        setShowGroupProfileModal(false);
                        handleSelectEmployeeForDirectChat(member);
                    }}
                    onClose={() => setShowGroupProfileModal(false)}
                />
            )}

            {/* Live Camera Viewfinder Modal with Direct Photo Send */}
            <LiveCameraModal 
                isOpen={isLiveCameraOpen}
                onClose={() => setIsLiveCameraOpen(false)}
                onSend={handleDirectCameraPhotoSend}
                onFallbackFileInput={() => cameraInputRef.current?.click()}
            />

            {/* Profile Avatar Crop & Adjust Modal */}
            <ImageCropModal 
                isOpen={isCropModalOpen}
                imageSrc={cropImageSrc}
                onClose={() => setIsCropModalOpen(false)}
                onCropComplete={handleCropComplete}
                title="Adjust & Crop Profile Photo"
            />

            {/* Android "Open with" Bottom Sheet (Image 2 Replica) */}
            <OpenWithModal 
                isOpen={Boolean(openWithDoc)}
                fileUrl={openWithDoc?.fileUrl}
                fileName={openWithDoc?.fileName}
                mimeType={openWithDoc?.mimeType}
                onClose={() => setOpenWithDoc(null)}
            />
        </Layout>
    );
}
