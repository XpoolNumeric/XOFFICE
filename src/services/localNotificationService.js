import { Capacitor } from '@capacitor/core';
import { LocalNotifications } from '@capacitor/local-notifications';
import { navigateToScreen, clearDeliveredChatNotifications, clearAllDeliveredNotifications } from './pushNotificationService';

let isInitialized = false;
const recentTriggeredMap = new Map();
const DEDUP_WINDOW_MS = 5000;

/**
 * Initializes native Android local notifications channel & permissions
 */
export async function initLocalNotifications(navigateCallback) {
    if (isInitialized) return;
    isInitialized = true;

    try {
        if (Capacitor.isNativePlatform()) {
            // Note: Notification permission is requested exclusively once by pushNotificationService.
            // Avoid calling LocalNotifications.requestPermissions() here to prevent duplicate prompts.

            // Create High Priority Channel matching Android system settings
            if (Capacitor.getPlatform() === 'android') {
                await LocalNotifications.createChannel({
                    id: 'xoffice_channel',
                    name: 'Xoffice Updates',
                    description: 'Company tasks, leaves, chat messages, and attendance alerts',
                    importance: 5, // High / Heads-up
                    visibility: 1, // Public on lock screen
                    sound: 'default',
                    vibration: true,
                    lights: true,
                    lightColor: '#eab308'
                });
                console.log('[LocalNotification] Android xoffice_channel configured');
            }

            // Listen for notification taps
            await LocalNotifications.addListener('localNotificationActionPerformed', async (action) => {
                console.log('[LocalNotification] Notification tapped:', action);
                const notif = action.notification || {};
                let extra = notif.extra || notif.data || {};
                if (typeof extra === 'string') {
                    try {
                        extra = JSON.parse(extra);
                    } catch {
                        extra = {};
                    }
                }
                const channelId = extra.channelId || extra.channel_id;

                if (channelId) {
                    await clearDeliveredChatNotifications(channelId);
                } else {
                    await clearAllDeliveredNotifications();
                }

                const targetScreen = extra.screen || extra.targetScreen || notif.screen || (channelId ? '/chat' : '/notifications');
                navigateToScreen(targetScreen, extra);
            });
        } else if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'default') {
            try {
                Notification.requestPermission();
            } catch {
                // Ignore web permission denial
            }
        }
    } catch (err) {
        console.warn('[LocalNotification] Init warning:', err);
    }
}

/**
 * Triggers an immediate system notification on Android (floating heads-up banner, sound, vibration)
 */
export async function triggerLocalNotification({ title, body, data = {}, id = null }) {
    try {
        // Deduplicate identical foreground notifications fired by both Realtime and FCM
        const dedupKey = `${title || ''}|${body || ''}|${data?.screen || ''}`;
        const now = Date.now();
        const prevTime = recentTriggeredMap.get(dedupKey);
        if (prevTime && now - prevTime < DEDUP_WINDOW_MS) {
            console.log('[LocalNotification] Duplicate foreground notification suppressed:', title);
            return;
        }
        recentTriggeredMap.set(dedupKey, now);
        if (recentTriggeredMap.size > 50) {
            for (const [k, ts] of recentTriggeredMap.entries()) {
                if (now - ts >= DEDUP_WINDOW_MS) recentTriggeredMap.delete(k);
            }
        }

        let notifId;
        if (typeof id === 'number') {
            notifId = id;
        } else if (typeof id === 'string') {
            notifId = Math.abs(id.split('').reduce((a, b) => { a = ((a << 5) - a) + b.charCodeAt(0); return a & a; }, 0)) % 100000000;
        } else {
            notifId = Math.floor(Math.random() * 100000000);
        }

        if (Capacitor.isNativePlatform()) {
            await LocalNotifications.schedule({
                notifications: [
                    {
                        title: title || 'Xoffice',
                        body: body || 'You have a new update',
                        id: notifId,
                        schedule: { at: new Date(Date.now() + 50) },
                        sound: 'default',
                        channelId: 'xoffice_channel',
                        actionTypeId: '',
                        extra: data
                    }
                ]
            });
            console.log('[LocalNotification] Native notification scheduled successfully:', title);
        } else if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted') {
            new Notification(title || 'Xoffice', {
                body: body || '',
                icon: '/LOGOOFFICE.png',
                data
            });
        }
    } catch (err) {
        console.warn('[LocalNotification] Trigger error (safe):', err);
    }
}
