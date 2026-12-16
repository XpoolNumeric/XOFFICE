import React, { useState, useEffect } from 'react';
import { Bell, X } from 'lucide-react';
import { navigateToScreen } from '../services/pushNotificationService';
import './NotificationBanner.css';

export default function NotificationBanner() {
    const [banner, setBanner] = useState(null);

    useEffect(() => {
        const handlePushNotification = (event) => {
            const detail = event.detail || {};
            const data = detail.data || {};
            const channelId = data.channelId || data.channel_id;
            // Suppress banner if user is already viewing this exact chat room
            if (channelId && window.location.pathname === '/chat' && window.__xofficeActiveChatChannel === channelId) {
                return;
            }
            setBanner({
                title: detail.title || 'New Notification',
                body: detail.body || detail.message || '',
                data,
                id: detail.id || Date.now()
            });
        };

        window.addEventListener('xoffice:push-notification', handlePushNotification);
        return () => window.removeEventListener('xoffice:push-notification', handlePushNotification);
    }, []);

    useEffect(() => {
        if (!banner) return;
        const timer = setTimeout(() => {
            setBanner(null);
        }, 6000);
        return () => clearTimeout(timer);
    }, [banner]);

    if (!banner) return null;

    const handleClick = () => {
        const data = banner.data || {};
        const target = data.screen || data.targetScreen || (data.channelId ? '/chat' : '/notifications');
        navigateToScreen(target, data);
        setBanner(null);
    };

    return (
        <div className="foreground-notification-banner" onClick={handleClick}>
            <div className="banner-icon-box">
                <Bell size={18} className="text-amber-500 animate-bounce" />
            </div>
            <div className="banner-content">
                <div className="banner-title">{banner.title}</div>
                <div className="banner-body">{banner.body}</div>
            </div>
            <div className="banner-actions">
                <button
                    className="banner-close-btn"
                    onClick={(e) => {
                        e.stopPropagation();
                        setBanner(null);
                    }}
                >
                    <X size={15} />
                </button>
            </div>
        </div>
    );
}
