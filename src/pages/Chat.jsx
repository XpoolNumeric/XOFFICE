import { useState, useEffect, useRef } from 'react';
import Layout from '../components/Layout';
import { useAuth } from '../context/AuthContext';
import { supabase } from '../lib/supabase';
import { Send, Users, MessageSquare, Shield, Hash } from 'lucide-react';
import './Chat.css';

export default function Chat() {
    const { user } = useAuth();
    const [activeTab, setActiveTab] = useState('common'); // 'common', 'admin', or 'team'
    const [messages, setMessages] = useState([]);
    const [newMessage, setNewMessage] = useState('');
    const [loading, setLoading] = useState(true);
    const [members, setMembers] = useState([]);
    const messagesEndRef = useRef(null);

    // Define admin roles
    const adminRoles = ['Founder & CEO', 'HR', 'Co-Founder', 'Advisor & Mentor'];
    const isAdmin = user?.role === 'admin';

    // Map job roles to team names for employees
    const getTeamName = (jobRole) => {
        if (!jobRole) return null;

        if (jobRole === 'Developer' || jobRole === 'Software Engineer') {
            return 'Developer';
        } else if (jobRole === 'R&D') {
            return 'R&D';
        } else if (jobRole === 'UI/UX Designer') {
            return 'UI/UX';
        } else if (jobRole === 'Marketing') {
            return 'Marketing';
        } else if (jobRole === 'Customer Support') {
            return 'Customer Support';
        }
        return jobRole; // fallback to original role
    };

    const teamName = getTeamName(user?.job_role);

    useEffect(() => {
        fetchMessages();
        fetchMembers();

        // Subscribe to real-time changes
        const channel = supabase
            .channel('public:messages')
            .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages' }, (payload) => {
                const newMsg = payload.new;

                // Filter incoming real-time messages based on the active tab context
                if (newMsg.channel_type === 'common' && activeTab === 'common') {
                    setMessages(prev => [...prev, newMsg]);
                } else if (newMsg.channel_type === 'admin' && activeTab === 'admin' && isAdmin) {
                    setMessages(prev => [...prev, newMsg]);
                } else if (newMsg.channel_type === 'team' && activeTab === 'team' && newMsg.team_name === teamName) {
                    setMessages(prev => [...prev, newMsg]);
                }
            })
            .subscribe();

        return () => {
            supabase.removeChannel(channel);
        };
    }, [activeTab, teamName, isAdmin]);

    useEffect(() => {
        scrollToBottom();
    }, [messages]);

    const fetchMessages = async () => {
        setLoading(true);
        try {
            let query = supabase
                .from('messages')
                .select('*')
                .order('created_at', { ascending: true });

            if (activeTab === 'common') {
                query = query.eq('channel_type', 'common');
            } else if (activeTab === 'admin') {
                query = query.eq('channel_type', 'admin');
            } else {
                query = query.eq('channel_type', 'team').eq('team_name', teamName);
            }

            const { data, error } = await query;

            if (error) throw error;
            setMessages(data || []);
        } catch (error) {
            console.error('Error fetching messages:', error);
        } finally {
            setLoading(false);
        }
    };

    const fetchMembers = async () => {
        try {
            const { data, error } = await supabase
                .from('employees')
                .select('id, name, job_role, role, avatar_url')
                .order('name');
            if (error) throw error;
            setMembers(data || []);
        } catch (error) {
            console.error('Error fetching members list:', error);
        }
    };

    const scrollToBottom = () => {
        messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    };

    const handleSendMessage = async (e) => {
        e.preventDefault();
        if (!newMessage.trim()) return;

        try {
            const messageData = {
                content: newMessage,
                sender_id: user.id,
                sender_name: user.name,
                sender_role: user.job_role,
                channel_type: activeTab,
                team_name: activeTab === 'team' ? teamName : null
            };

            const { error } = await supabase.from('messages').insert([messageData]);

            if (error) throw error;
            setNewMessage('');
        } catch (error) {
            console.error('Error sending message:', error);
            alert('Failed to send message');
        }
    };

    return (
        <Layout fullWidth={true}>
            <div className="chat-container">
                {/* Chat Left Sidebar (Channels & Teammates List) */}
                <div className="chat-sidebar">
                    <div className="sidebar-section">
                        <h3 className="sidebar-section-title">CHANNELS</h3>
                        <div className="channels-list">
                            <button
                                onClick={() => setActiveTab('common')}
                                className={`channel-item-btn ${activeTab === 'common' ? 'active' : ''}`}
                            >
                                <Hash className="hash-icon" />
                                <span className="channel-name">common-room</span>
                            </button>

                            {isAdmin ? (
                                <button
                                    onClick={() => setActiveTab('admin')}
                                    className={`channel-item-btn ${activeTab === 'admin' ? 'active' : ''}`}
                                >
                                    <Shield className="hash-icon" />
                                    <span className="channel-name">admin-room</span>
                                </button>
                            ) : (
                                <button
                                    onClick={() => setActiveTab('team')}
                                    className={`channel-item-btn ${activeTab === 'team' ? 'active' : ''}`}
                                >
                                    <MessageSquare className="hash-icon" />
                                    <span className="channel-name">{teamName?.toLowerCase()}-team</span>
                                </button>
                            )}
                        </div>
                    </div>

                    <div className="sidebar-section members-section">
                        <h3 className="sidebar-section-title">TEAM MEMBERS ({members.length})</h3>
                        <div className="members-list">
                            {members.map(member => (
                                <div key={member.id} className="member-item">
                                    <div className="member-avatar">
                                        {member.avatar_url ? (
                                            <img src={member.avatar_url} alt={member.name} />
                                        ) : (
                                            member.name?.charAt(0)
                                        )}
                                    </div>
                                    <div className="member-info">
                                        <span className="member-name">{member.name}</span>
                                        <span className="member-role">{member.job_role || 'Staff'}</span>
                                    </div>
                                    <span className="status-dot online"></span>
                                </div>
                            ))}
                        </div>
                    </div>
                </div>

                {/* Main Chat Panel */}
                <div className="chat-main">
                    {/* Header */}
                    <div className="chat-main-header">
                        <div className="header-meta">
                            <h2 className="room-title">
                                <span className="title-hash">#</span>
                                {activeTab === 'common'
                                    ? 'common-room'
                                    : activeTab === 'admin'
                                        ? 'admin-room'
                                        : `${teamName?.toLowerCase()}-team`}
                            </h2>
                            <p className="room-desc">
                                {activeTab === 'common'
                                    ? 'Company-wide room for announcements and general discussions.'
                                    : activeTab === 'admin'
                                        ? 'Private channel for administrators only.'
                                        : `Private channel for the ${teamName} team.`}
                            </p>
                        </div>

                        {/* Mobile view topbar tabs inside main container */}
                        <div className="mobile-tabs-container md:hidden">
                            <button
                                onClick={() => setActiveTab('common')}
                                className={`mobile-tab-btn ${activeTab === 'common' ? 'active' : ''}`}
                            >
                                <Hash size={14} /> Common
                            </button>
                            {isAdmin ? (
                                <button
                                    onClick={() => setActiveTab('admin')}
                                    className={`mobile-tab-btn ${activeTab === 'admin' ? 'active' : ''}`}
                                >
                                    <Shield size={14} /> Admin
                                </button>
                            ) : (
                                <button
                                    onClick={() => setActiveTab('team')}
                                    className={`mobile-tab-btn ${activeTab === 'team' ? 'active' : ''}`}
                                >
                                    <MessageSquare size={14} /> Team
                                </button>
                            )}
                        </div>
                    </div>

                    {/* Messages Scroll Area */}
                    <div className="chat-messages-scroll">
                        {loading ? (
                            <div className="loading-spinner">
                                <div className="spinner"></div>
                                <span>Loading messages...</span>
                            </div>
                        ) : messages.length === 0 ? (
                            <div className="chat-empty-state">
                                <div className="empty-icon-wrapper">
                                    <MessageSquare className="h-10 w-10 text-yellow-500" />
                                </div>
                                <h3>Welcome to #{activeTab === 'common' ? 'common-room' : activeTab === 'admin' ? 'admin-room' : `${teamName?.toLowerCase()}-team`}!</h3>
                                <p>This is the start of this channel. Say hello to your teammates!</p>
                            </div>
                        ) : (
                            <div className="slack-messages-list">
                                {messages.map((msg, index) => {
                                    const isMe = msg.sender_id === user.id;
                                    const sender = members.find(m => m.id === msg.sender_id);
                                    const avatarUrl = isMe ? user.avatar_url : sender?.avatar_url;
                                    return (
                                        <div 
                                            key={msg.id || index} 
                                            className={`slack-message-row ${isMe ? 'is-me' : ''}`}
                                        >
                                            <div className={`slack-avatar ${isMe ? 'my-avatar' : ''}`}>
                                                {avatarUrl ? (
                                                    <img src={avatarUrl} alt="Sender" />
                                                ) : (
                                                    msg.sender_name?.charAt(0) || 'U'
                                                )}
                                            </div>
                                            <div className="slack-message-content">
                                                <div className="slack-message-header">
                                                    <span className="slack-sender">{isMe ? 'You' : msg.sender_name}</span>
                                                    {msg.sender_role && (
                                                        <span className="slack-sender-role">{msg.sender_role}</span>
                                                    )}
                                                    <span className="slack-timestamp">
                                                        {new Date(msg.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                                                    </span>
                                                </div>
                                                <div className="slack-message-body">
                                                    {msg.content}
                                                </div>
                                            </div>
                                        </div>
                                    );
                                })}
                                <div ref={messagesEndRef} />
                            </div>
                        )}
                    </div>

                    {/* Footer Input Form */}
                    <div className="chat-footer-input">
                        <form onSubmit={handleSendMessage} className="slack-input-form">
                            <input
                                type="text"
                                value={newMessage}
                                onChange={(e) => setNewMessage(e.target.value)}
                                placeholder={`Message #${activeTab === 'common' ? 'common-room' : activeTab === 'admin' ? 'admin-room' : `${teamName?.toLowerCase()}-team`}...`}
                                className="slack-chat-input"
                            />
                            <button
                                type="submit"
                                disabled={!newMessage.trim()}
                                className="slack-send-btn"
                            >
                                <Send className="send-icon" />
                            </button>
                        </form>
                    </div>
                </div>
            </div>
        </Layout>
    );
}
