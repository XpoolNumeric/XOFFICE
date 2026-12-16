import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import {
  Bell,
  ArrowLeft,
  CheckCheck,
  CheckCircle2,
  Calendar,
  DollarSign,
  AlertTriangle,
  Megaphone,
  MessageSquare,
  Clock,
  Trash2,
  Filter,
  Award
} from 'lucide-react';
import {
  fetchNotifications,
  markNotificationAsRead,
  markAllNotificationsAsRead,
  subscribeToUserNotifications,
  getNotificationTargetRoute,
  NOTIFICATION_TYPES
} from '../services/notificationService';
import { clearAllDeliveredNotifications } from '../services/pushNotificationService';
import { logUnexpectedWarn, onNetworkRecovered } from '../utils/networkGuard';
import './NotificationsPage.css';

export default function NotificationsPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();

  const [notifications, setNotifications] = useState([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState('all'); // 'all' | 'unread'

  const loadNotifications = async () => {
    if (!user?.id) return;
    try {
      setLoading(true);
      const items = await fetchNotifications(user.id, { limit: 50 });
      setNotifications(items || []);
    } catch (err) {
      logUnexpectedWarn('Error loading notifications:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadNotifications();
    clearAllDeliveredNotifications();

    if (user?.id) {
      markAllNotificationsAsRead(user.id)
        .then(() => {
          window.dispatchEvent(new CustomEvent('xoffice:notifications-read'));
        })
        .catch((err) => logUnexpectedWarn('Auto-mark read error:', err));
    }

    if (!user?.id) return;
    const unsubscribe = subscribeToUserNotifications(user.id, (newNotif) => {
      setNotifications((prev) => {
        if (prev.some((n) => n.id === newNotif.id)) return prev;
        return [newNotif, ...prev];
      });
    });
    const unsubRecover = onNetworkRecovered(() => {
      loadNotifications();
    });

    return () => {
      unsubscribe();
      unsubRecover();
    };
  }, [user?.id]);

  const handleMarkAllRead = async () => {
    if (!user?.id) return;
    await markAllNotificationsAsRead(user.id);
    setNotifications((prev) => prev.map((n) => ({ ...n, is_read: true })));
    clearAllDeliveredNotifications();
    window.dispatchEvent(new CustomEvent('xoffice:notifications-read'));
  };

  const handleNotificationClick = async (notif) => {
    if (!notif.is_read) {
      await markNotificationAsRead(notif.id);
      setNotifications((prev) =>
        prev.map((n) => (n.id === notif.id ? { ...n, is_read: true } : n))
      );
    }
    const target = getNotificationTargetRoute(notif, user?.role);
    if (target) {
      navigate(target);
    }
  };

  const getNotificationIcon = (type) => {
    switch (type) {
      case NOTIFICATION_TYPES.TASK:
        return <CheckCircle2 size={18} className="text-amber-500" />;
      case NOTIFICATION_TYPES.LEAVE:
        return <Calendar size={18} className="text-blue-500" />;
      case NOTIFICATION_TYPES.EXPENSE:
        return <DollarSign size={18} className="text-emerald-500" />;
      case NOTIFICATION_TYPES.ATTENDANCE:
        return <Clock size={18} className="text-purple-500" />;
      case NOTIFICATION_TYPES.CHAT:
        return <MessageSquare size={18} className="text-teal-500" />;
      case NOTIFICATION_TYPES.ANNOUNCEMENT:
        return <Megaphone size={18} className="text-rose-500" />;
      case NOTIFICATION_TYPES.POINTS:
        return <Award size={18} className="text-amber-500" />;
      default:
        return <Bell size={18} className="text-amber-500" />;
    }
  };

  const formatTime = (ts) => {
    if (!ts) return '';
    const date = new Date(ts);
    const now = new Date();
    const diffMs = now - date;
    const diffSec = Math.floor(diffMs / 1000);
    const diffMin = Math.floor(diffSec / 60);
    const diffHr = Math.floor(diffMin / 60);
    const diffDays = Math.floor(diffHr / 24);

    if (diffSec < 60) return 'Just now';
    if (diffMin < 60) return `${diffMin}m ago`;
    if (diffHr < 24) return `${diffHr}h ago`;
    if (diffDays === 1) return 'Yesterday';
    if (diffDays < 7) return `${diffDays}d ago`;

    return date.toLocaleDateString([], { month: 'short', day: 'numeric' });
  };

  const unreadCount = notifications.filter((n) => !n.is_read).length;
  const filteredList =
    filter === 'unread' ? notifications.filter((n) => !n.is_read) : notifications;

  return (
    <div className="notif-page-layout">
      {/* TOP HEADER WITH BACK BUTTON */}
      <header className="notif-page-header">
        <div className="notif-header-left">
          <button
            type="button"
            className="notif-back-btn"
            onClick={() => navigate(-1)}
            title="Go Back"
          >
            <ArrowLeft size={20} />
            <span className="notif-back-text">Back</span>
          </button>

          <div className="notif-title-box">
            <h1 className="notif-page-title">Notifications</h1>
            {unreadCount > 0 && (
              <span className="notif-badge-pill">{unreadCount} new</span>
            )}
          </div>
        </div>

        <div className="notif-header-actions" style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          {user?.role === 'admin' && (
            <button
              type="button"
              className="notif-broadcast-btn"
              onClick={() => navigate('/admin/broadcast')}
              title="Open Announcement Center"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                padding: '6px 12px',
                borderRadius: '8px',
                fontSize: '12px',
                fontWeight: 600,
                background: '#fef3c7',
                color: '#b45309',
                border: '1px solid #fde68a',
                cursor: 'pointer'
              }}
            >
              <Megaphone size={14} />
              <span>Announcement Center</span>
            </button>
          )}

          {unreadCount > 0 && (
            <button
              type="button"
              className="notif-mark-all-btn"
              onClick={handleMarkAllRead}
            >
              <CheckCheck size={16} />
              <span>Mark all read</span>
            </button>
          )}
        </div>
      </header>

      {/* FILTER BAR */}
      <div className="notif-filter-bar">
        <button
          type="button"
          className={`notif-tab-btn ${filter === 'all' ? 'active' : ''}`}
          onClick={() => setFilter('all')}
        >
          All ({notifications.length})
        </button>
        <button
          type="button"
          className={`notif-tab-btn ${filter === 'unread' ? 'active' : ''}`}
          onClick={() => setFilter('unread')}
        >
          Unread ({unreadCount})
        </button>
      </div>

      {/* NOTIFICATIONS LIST CONTENT */}
      <main className="notif-page-content">
        {loading ? (
          <div className="notif-loading-box">
            <div className="notif-spinner" />
            <p>Loading your notifications...</p>
          </div>
        ) : filteredList.length === 0 ? (
          <div className="notif-empty-box">
            <div className="notif-empty-icon-wrap">
              <Bell size={42} className="text-slate-300" />
            </div>
            <h3>No notifications to display</h3>
            <p>
              {filter === 'unread'
                ? "You have read all your notifications!"
                : "You don't have any updates right now. Notifications will appear here."}
            </p>
          </div>
        ) : (
          <div className="notif-items-list">
            {filteredList.map((notif) => {
              const isUnread = !notif.is_read;
              return (
                <div
                  key={notif.id}
                  className={`notif-item-card ${isUnread ? 'unread' : ''}`}
                  onClick={() => handleNotificationClick(notif)}
                  role="button"
                  tabIndex={0}
                >
                  <div className="notif-item-icon-box">
                    {getNotificationIcon(notif.type)}
                  </div>

                  <div className="notif-item-details">
                    <div className="notif-item-top">
                      <strong className="notif-item-title">{notif.title}</strong>
                      <span className="notif-item-time">
                        {formatTime(notif.created_at)}
                      </span>
                    </div>

                    {notif.data?.teamName && (
                      <span className="notif-team-tag">
                        {notif.data.teamName} Team
                      </span>
                    )}

                    <p className="notif-item-message">{notif.message}</p>
                  </div>

                  {isUnread && <span className="notif-unread-dot" />}
                </div>
              );
            })}
          </div>
        )}
      </main>
    </div>
  );
}
