import { Capacitor } from '@capacitor/core';
import { PushNotifications } from '@capacitor/push-notifications';
import { LocalNotifications } from '@capacitor/local-notifications';
import { supabase } from '../lib/supabase';
import { triggerLocalNotification, initLocalNotifications } from './localNotificationService';

const FCM_TOKEN_STORAGE_KEY = 'xoffice_fcm_device_token';

let isPushInitialized = false;
let lastInitUserId = null;
let activePushUser = null;
let syncedUserTokenKey = '';
let globalNavigator = null;
let lastNavKey = '';
let lastNavTime = 0;

/**
 * Registers React Router navigate instance
 */
export function setGlobalNavigator(fn) {
    globalNavigator = fn;
}

/**
 * Performs robust app navigation across BrowserRouter, native push clicks, and cold start
 */
export function navigateToScreen(targetScreen, extraData = {}) {
    try {
        let fullPath = targetScreen;
        const channelId = extraData.channelId || extraData.channel_id;

        if (!fullPath) {
            fullPath = channelId ? '/chat' : '/notifications';
        } else if (typeof fullPath === 'string' && !fullPath.startsWith('/')) {
            fullPath = `/${fullPath}`;
        }

        if (channelId && (fullPath === '/chat' || fullPath.startsWith('/chat'))) {
            fullPath = `/chat?channelId=${encodeURIComponent(channelId)}`;
            try {
                localStorage.setItem('xoffice_active_chat_channel', channelId);
            } catch {
                // ignore storage errors
            }
            window.dispatchEvent(new CustomEvent('xoffice:open-chat-channel', {
                detail: { channelId }
            }));
        }

        // Adjust admin equivalent routes if user is an administrator
        try {
            const rawUser = localStorage.getItem('employee_user') || localStorage.getItem('xoffice_user');
            if (rawUser) {
                const u = JSON.parse(rawUser);
                if (u?.role === 'admin') {
                    if (fullPath === '/leaves') fullPath = '/admin/leaves';
                    if (fullPath === '/expenses') fullPath = '/admin/expenses';
                }
            }
        } catch {
            // ignore storage errors
        }

        // Deduplicate simultaneous native + JS listener triggers for the same tap
        const now = Date.now();
        if (fullPath === lastNavKey && now - lastNavTime < 1500) {
            return;
        }
        lastNavKey = fullPath;
        lastNavTime = now;

        console.log('[Push] Navigating directly to screen:', fullPath);

        const clearPendingNav = () => {
            try {
                localStorage.removeItem('xoffice_pending_nav');
                sessionStorage.removeItem('xoffice_pending_nav');
            } catch {
                // ignore storage errors
            }
        };

        // Execute React Router navigation immediately if mounted
        if (typeof globalNavigator === 'function') {
            clearPendingNav();
            globalNavigator(fullPath, extraData);
            return;
        }

        // Store pending nav for cold boots while React Router is mounting
        try {
            const navPayload = JSON.stringify({
                screen: fullPath,
                extraData,
                time: Date.now()
            });
            localStorage.setItem('xoffice_pending_nav', navPayload);
            sessionStorage.setItem('xoffice_pending_nav', navPayload);
        } catch {
            // ignore storage errors
        }

        // Fire custom window event for any mounted listeners
        window.dispatchEvent(new CustomEvent('xoffice:navigate', {
            detail: { screen: fullPath, extraData }
        }));

        // Retry navigation while React Router is mounting
        let attempts = 0;
        const navTimer = setInterval(() => {
            attempts++;
            if (typeof globalNavigator === 'function') {
                clearInterval(navTimer);
                clearPendingNav();
                globalNavigator(fullPath, extraData);
            } else if (attempts >= 30) {
                clearInterval(navTimer);
            }
        }, 100);
    } catch (err) {
        console.warn('[Push] navigateToScreen exception:', err);
    }
}

/**
 * Removes delivered notifications from the Android notification bar for a specific chat or channel.
 * Behaves like WhatsApp/Telegram: viewing or tapping a chat clears all delivered notifications for that chat.
 */
export async function clearDeliveredChatNotifications(channelId = null) {
    if (!Capacitor.isNativePlatform()) return;

    try {
        if (!channelId) {
            await clearAllDeliveredNotifications();
            return;
        }

        const tagToMatch = `xoffice_${channelId}`;

        // 1. Clear matching push notifications from Android notification tray
        try {
            const delivered = await PushNotifications.getDeliveredNotifications();
            if (delivered?.notifications && delivered.notifications.length > 0) {
                const matching = delivered.notifications.filter(n => {
                    const data = n.data || {};
                    const chan = data.channelId || data.channel_id;
                    const tag = n.tag || '';
                    return chan === channelId || tag === tagToMatch || tag.includes(channelId);
                });

                if (matching.length > 0) {
                    await PushNotifications.removeDeliveredNotifications({
                        notifications: matching.map(m => ({ id: m.id, tag: m.tag }))
                    });
                    console.log(`[Push] Cleared ${matching.length} notifications for channel ${channelId}`);
                }
            }
        } catch (pushErr) {
            console.warn('[Push] Filtered push cancel warning:', pushErr);
        }

        // 2. Clear matching local notifications
        try {
            const localDelivered = await LocalNotifications.getDeliveredNotifications();
            if (localDelivered?.notifications && localDelivered.notifications.length > 0) {
                const localMatching = localDelivered.notifications.filter(n => {
                    const extra = n.extra || {};
                    const chan = extra.channelId || extra.channel_id;
                    return chan === channelId;
                });

                if (localMatching.length > 0) {
                    await LocalNotifications.removeDeliveredNotifications({
                        notifications: localMatching
                    });
                }
            }
        } catch (localErr) {
            console.warn('[Push] Filtered local cancel warning:', localErr);
        }
    } catch (err) {
        console.warn('[Push] clearDeliveredChatNotifications error:', err);
    }
}

/**
 * Completely clears all delivered notifications from the phone's notification drawer.
 */
export async function clearAllDeliveredNotifications() {
    if (!Capacitor.isNativePlatform()) return;
    try {
        await PushNotifications.removeAllDeliveredNotifications();
    } catch {
        // ignore native cancel warnings
    }
    try {
        await LocalNotifications.removeAllDeliveredNotifications();
    } catch {
        // ignore native cancel warnings
    }
    console.log('[Push] Notification tray completely cleared.');
}

/**
 * Returns the currently cached FCM device token on this device
 */
export function getStoredDeviceToken() {
    return localStorage.getItem(FCM_TOKEN_STORAGE_KEY) || null;
}

/**
 * Initializes Push Notifications for the logged-in employee on native Android/iOS.
 * Guaranteed to run only once per user session to avoid duplicate permission prompts.
 */
let hasLoggedWebPushBypass = false;

export async function initPushNotifications(currentUser, navigateCallback) {
    if (!Capacitor.isNativePlatform()) {
        if (!hasLoggedWebPushBypass) {
            hasLoggedWebPushBypass = true;
            console.log('[Push] Running in Web Browser mode — Native push registration bypassed.');
        }
        return;
    }

    if (!currentUser || !currentUser.id) {
        console.warn('[Push] Cannot register device without logged in user.');
        return;
    }

    activePushUser = currentUser;

    if (isPushInitialized && lastInitUserId === currentUser.id) {
        await ensurePushDeviceSynced(currentUser);
        return;
    }

    const previousUserId = lastInitUserId;
    if (previousUserId && previousUserId !== currentUser.id) {
        syncedUserTokenKey = '';
    }

    try {
        console.log('[Push] Initializing Push Notifications for user:', currentUser.name);

        // 1. Create High-Priority Notification Channel for Android 8.0+
        if (Capacitor.getPlatform() === 'android') {
            try {
                await PushNotifications.createChannel({
                    id: 'xoffice_channel',
                    name: 'Xoffice Updates',
                    description: 'Company tasks, leaves, chat messages, and attendance alerts',
                    importance: 5, // High / Heads-up
                    visibility: 1, // Public on lock screen
                    sound: 'default',
                    vibration: true,
                    lights: true,
                    lightColor: '#eab308' // Amber/Yellow
                });
                console.log('[Push] Android notification channel "xoffice_channel" created/verified.');
            } catch (chanErr) {
                console.warn('[Push] Channel creation note:', chanErr);
            }
        }

        // 2. Check and Request Notification Permissions (Android 13+ POST_NOTIFICATIONS)
        let permStatus = await PushNotifications.checkPermissions();
        if (permStatus.receive === 'prompt' || permStatus.receive === 'prompt-with-rationale') {
            permStatus = await PushNotifications.requestPermissions();
        }

        if (permStatus.receive !== 'granted') {
            console.log('[Push] Notification permission not granted by user. App continues normally.');
            return;
        }

        lastInitUserId = currentUser.id;

        // Ensure cached token is immediately mapped to currentUser before listeners finish re-registering
        await ensurePushDeviceSynced(currentUser);

        // Ensure local notification click listener is registered early (even before Layout mounts)
        initLocalNotifications();

        if (!isPushInitialized) {
            // 3. Remove any previous listeners to avoid duplicates
            await PushNotifications.removeAllListeners();

            // 4. Token Registration Listener (reads dynamic activePushUser instead of stale closure)
            await PushNotifications.addListener('registration', async (token) => {
                console.log('[Push] FCM Token received successfully:', token.value?.substring(0, 15) + '...');
                if (token?.value) {
                    localStorage.setItem(FCM_TOKEN_STORAGE_KEY, token.value);
                    const targetUser = activePushUser || currentUser;
                    const registeredOk = await registerDeviceTokenInSupabase(targetUser, token.value);

                    if (registeredOk && targetUser?.id) {
                        const welcomeKey = `xoffice_welcome_pushed_${targetUser.id}_${token.value.substring(0, 10)}`;
                        if (!localStorage.getItem(welcomeKey)) {
                            localStorage.setItem(welcomeKey, 'true');
                            setTimeout(() => {
                                sendPushToUserDevices({
                                    recipientUserId: targetUser.id,
                                    title: '🔔 Notifications Enabled',
                                    message: `Hello ${targetUser.name || 'there'}! Xoffice push notifications are now active on your device.`,
                                    data: {
                                        screen: '/notifications',
                                        type: 'SYSTEM'
                                    }
                                }).catch(e => console.warn('[Push] Automatic welcome notification note:', e));
                            }, 1500);
                        }
                    }
                }
            });

            // 5. Registration Error Listener
            await PushNotifications.addListener('registrationError', (error) => {
                console.warn('[Push] Registration error occurred:', error);
            });

            // 6. Foreground Notification Received Listener
            await PushNotifications.addListener('pushNotificationReceived', (notification) => {
                console.log('[Push] Foreground notification received:', notification);

                triggerLocalNotification({
                    title: notification.title || 'Xoffice Update',
                    body: notification.body || '',
                    data: notification.data || {},
                    id: notification.id || null
                });

                const event = new CustomEvent('xoffice:push-notification', {
                    detail: {
                        title: notification.title,
                        body: notification.body,
                        data: notification.data || {}
                    }
                });
                window.dispatchEvent(event);
            });

            // 7. Notification Action Performed (Tapped notification from tray)
            await PushNotifications.addListener('pushNotificationActionPerformed', async (action) => {
                console.log('[Push] Notification tapped by user:', action);
                const notif = action.notification || {};
                let data = notif.data || notif.extra || {};
                if (typeof data === 'string') {
                    try {
                        data = JSON.parse(data);
                    } catch {
                        data = {};
                    }
                }
                const channelId = data.channelId || data.channel_id || notif.channelId;
                const targetScreen = data.screen || data.targetScreen || notif.screen || (channelId ? '/chat' : '/notifications');

                if (channelId) {
                    await clearDeliveredChatNotifications(channelId);
                } else {
                    await clearAllDeliveredNotifications();
                }

                navigateToScreen(targetScreen, data);
            });

            isPushInitialized = true;
        }

        // 8. Register device with FCM
        await PushNotifications.register();
    } catch (err) {
        console.warn('[Push] Push registration exception (app will continue normally):', err);
    }
}

/**
 * Ensures any locally stored FCM token is synced and marked active for the current user
 * (recovers from cold-start offline boots, user switches, or RLS timing gaps).
 */
export async function ensurePushDeviceSynced(currentUser) {
    if (!Capacitor.isNativePlatform() || !currentUser?.id) return false;
    activePushUser = currentUser;
    const cachedToken = localStorage.getItem(FCM_TOKEN_STORAGE_KEY);
    if (!cachedToken) return false;
    const expectedKey = `${currentUser.id}:${cachedToken}`;
    if (syncedUserTokenKey === expectedKey) return true;
    return await registerDeviceTokenInSupabase(currentUser, cachedToken);
}

/**
 * Registers or updates this device's FCM token in Supabase user_devices
 */
async function registerDeviceTokenInSupabase(currentUser, token) {
    if (!currentUser?.id || !token) return false;

    try {
        const platform = Capacitor.getPlatform(); // 'android' or 'ios'
        const deviceName = `${platform.toUpperCase()} Device (${new Date().toLocaleDateString()})`;

        // 1. Deactivate this token for other users on this same device (handles account switching)
        await supabase
            .from('user_devices')
            .update({ is_active: false, updated_at: new Date().toISOString() })
            .eq('device_token', token)
            .neq('user_id', currentUser.id);

        // 2. Upsert device record for current user
        const { error: upsertErr } = await supabase
            .from('user_devices')
            .upsert({
                user_id: currentUser.id,
                employee_id: currentUser.employee_id || null,
                device_token: token,
                platform,
                device_name: deviceName,
                is_active: true,
                last_seen_at: new Date().toISOString(),
                updated_at: new Date().toISOString()
            }, {
                onConflict: 'user_id,device_token'
            });

        if (upsertErr) {
            // Fallback update/insert if unique constraint differs
            const { data: existing } = await supabase
                .from('user_devices')
                .select('id')
                .eq('device_token', token)
                .eq('user_id', currentUser.id)
                .maybeSingle();

            if (existing) {
                const { error: updErr } = await supabase
                    .from('user_devices')
                    .update({
                        employee_id: currentUser.employee_id || null,
                        platform,
                        device_name: deviceName,
                        is_active: true,
                        last_seen_at: new Date().toISOString(),
                        updated_at: new Date().toISOString()
                    })
                    .eq('id', existing.id);
                if (updErr) throw updErr;
            } else {
                const { error: insErr } = await supabase
                    .from('user_devices')
                    .insert([{
                        user_id: currentUser.id,
                        employee_id: currentUser.employee_id || null,
                        device_token: token,
                        platform,
                        device_name: deviceName,
                        is_active: true,
                        last_seen_at: new Date().toISOString(),
                        created_at: new Date().toISOString(),
                        updated_at: new Date().toISOString()
                    }]);
                if (insErr) throw insErr;
            }
        }
        syncedUserTokenKey = `${currentUser.id}:${token}`;
        console.log('[Push] Device registered in Supabase user_devices successfully for:', currentUser.name);
        return true;
    } catch (err) {
        syncedUserTokenKey = '';
        console.warn('[Push] Error saving device token in Supabase:', err.message || err);
        return false;
    }
}

/**
 * Deactivates this device token when user signs out.
 * Multi-device safe: scoped to the signing-out user so subsequent logins never race.
 */
export async function unregisterPushNotifications(signingOutUser = null) {
    try {
        const targetUserId = signingOutUser?.id || lastInitUserId || activePushUser?.id || null;
        isPushInitialized = false;
        lastInitUserId = null;
        activePushUser = null;
        syncedUserTokenKey = '';
        const currentToken = localStorage.getItem(FCM_TOKEN_STORAGE_KEY);
        if (currentToken && targetUserId) {
            await supabase
                .from('user_devices')
                .update({
                    is_active: false,
                    updated_at: new Date().toISOString()
                })
                .eq('device_token', currentToken)
                .eq('user_id', targetUserId);

            localStorage.removeItem(FCM_TOKEN_STORAGE_KEY);
            console.log('[Push] Device token marked inactive in Supabase.');
        } else if (currentToken) {
            localStorage.removeItem(FCM_TOKEN_STORAGE_KEY);
        }

        if (Capacitor.isNativePlatform()) {
            await PushNotifications.removeAllListeners();
        }
    } catch (err) {
        console.warn('[Push] Error during push unregistration:', err);
    }
}

/**
 * Dispatches push notification to all active devices of recipient user(s).
 * Sends to Supabase Edge Function 'send-push-notification' which delivers via FCM HTTP v1.
 */
export async function sendPushToUserDevices({ recipientUserId, recipientUserIds, title, message, priority = 'high', data = {} }) {
    const userIds = recipientUserIds || (recipientUserId ? [recipientUserId] : []);
    if (userIds.length === 0) return;

    try {
        let tokens = [];
        try {
            // Attempt client-side query as helper
            const { data: devices } = await supabase
                .from('user_devices')
                .select('device_token')
                .in('user_id', userIds)
                .eq('is_active', true);

            if (devices && devices.length > 0) {
                tokens = devices.map(d => d.device_token).filter(Boolean);
            }
        } catch {
            // fallback to server-side token lookup in edge function
        }

        // Call Supabase Edge Function 'send-push-notification'
        // Pass both tokens AND recipientUserIds (so Edge Function can query with service_role if RLS blocked client)
        const { data: fnRes, error: fnError } = await supabase.functions.invoke('send-push-notification', {
            body: {
                tokens,
                recipientUserIds: userIds,
                title,
                message,
                priority,
                data: {
                    ...data,
                    priority: data?.priority || priority
                }
            }
        });

        if (fnError) {
            console.warn('[Push] Edge function invocation note:', fnError.message);
        } else {
            console.log('[Push] Push dispatch response:', fnRes);
        }
    } catch (err) {
        console.warn('[Push] sendPushToUserDevices silent exception:', err.message || err);
    }
}

/**
 * Diagnostic tool: Sends a test push notification to current user's registered device(s)
 */
export async function sendSelfTestPush(currentUser) {
    if (!currentUser?.id) return { success: false, error: 'User not logged in' };
    const currentToken = getStoredDeviceToken();

    try {
        const { data, error } = await supabase.functions.invoke('send-push-notification', {
            body: {
                tokens: currentToken ? [currentToken] : [],
                recipientUserIds: [currentUser.id],
                title: '🔔 Xoffice Push Test',
                message: `Hello ${currentUser.name || 'there'}! FCM Push notifications are active!`,
                data: {
                    screen: '/notifications',
                    type: 'SYSTEM'
                }
            }
        });

        if (error) {
            return { success: false, error: error.message || 'Push dispatch failed' };
        }
        if (data && data.success === false) {
            return { success: false, error: data.error || data.message || 'Push delivery failed' };
        }
        return { success: true, data };
    } catch (err) {
        return { success: false, error: err.message || err };
    }
}
