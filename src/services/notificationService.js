import { supabase } from '../lib/supabase';
import { sendPushToUserDevices } from './pushNotificationService';
import { normalizeTeamName } from '../utils/teamUtils';
import { isNetworkPaused, logUnexpectedWarn } from '../utils/networkGuard';

const userNotificationSubscribers = new Map();

/**
 * Standardized Notification Types for Xoffice
 */
export const NOTIFICATION_TYPES = {
    TASK: 'TASK',
    LEAVE: 'LEAVE',
    CHAT: 'CHAT',
    ATTENDANCE: 'ATTENDANCE',
    WORK_FROM_HOME: 'WORK_FROM_HOME',
    EXPENSE: 'EXPENSE',
    ANNOUNCEMENT: 'ANNOUNCEMENT',
    EMPLOYEE: 'EMPLOYEE',
    REPORT: 'REPORT',
    POINTS: 'POINTS',
    SYSTEM: 'SYSTEM'
};

/**
 * Creates an in-app notification record and dispatches native push notification.
 * Designed to NEVER throw errors that interrupt core business logic.
 */
export async function createNotification({
    recipientUserId,
    userId,
    recipientEmployeeId = null,
    senderUserId = null,
    senderEmployeeId = null,
    type = NOTIFICATION_TYPES.SYSTEM,
    title,
    message,
    data = {},
    priority = 'normal'
}) {
    const targetUserId = recipientUserId || userId;
    if (!targetUserId) {
        console.warn('[NotificationService] Missing recipientUserId/userId, skipping notification.');
        return null;
    }

    try {
        const payload = {
            recipient_user_id: targetUserId,
            recipient_employee_id: recipientEmployeeId,
            sender_user_id: senderUserId,
            sender_employee_id: senderEmployeeId,
            type,
            title: title || 'Xoffice Notification',
            message: message || '',
            data: data || {},
            priority,
            is_read: false,
            created_at: new Date().toISOString()
        };

        // 1. Insert into Supabase notifications table
        const { data: inserted, error: insertError } = await supabase
            .from('notifications')
            .insert([payload])
            .select()
            .single();

        if (insertError) {
            console.warn('[NotificationService] DB Insert warning:', insertError.message);
        }

        // 2. Dispatch push notification to registered Android devices (non-blocking)
        sendPushToUserDevices({
            recipientUserId: targetUserId,
            title,
            message,
            priority: type === NOTIFICATION_TYPES.CHAT ? 'high' : priority,
            data: {
                ...data,
                type,
                notificationId: inserted?.id || null
            }
        }).catch(pushErr => {
            console.warn('[NotificationService] Push delivery dispatch note:', pushErr.message || pushErr);
        });

        return inserted || payload;
    } catch (err) {
        console.warn('[NotificationService] Failed to create notification (silent fail):', err);
        return null;
    }
}

/**
 * Dispatches notifications to multiple recipients (e.g. Chat groups, Admins, Common room)
 * using 1 batch DB insert + 1 batch FCM Edge Function push invocation.
 */
export async function createMultipleNotifications(recipients = [], baseNotification = {}) {
    if (!recipients || recipients.length === 0) return [];

    const uniqueRecipients = [];
    const seenIds = new Set();
    for (const recipient of recipients) {
        const recipientId = typeof recipient === 'object' ? (recipient.id || recipient.user_id) : recipient;
        const recipientEmpId = typeof recipient === 'object' ? (recipient.employee_id || null) : null;
        if (recipientId && !seenIds.has(String(recipientId))) {
            seenIds.add(String(recipientId));
            uniqueRecipients.push({ recipientId, recipientEmpId });
        }
    }

    if (uniqueRecipients.length === 0) return [];

    const now = new Date().toISOString();
    const type = baseNotification.type || NOTIFICATION_TYPES.SYSTEM;
    const title = baseNotification.title || 'Xoffice Notification';
    const message = baseNotification.message || '';
    const data = baseNotification.data || {};
    const priority = baseNotification.priority || 'normal';

    const rows = uniqueRecipients.map(({ recipientId, recipientEmpId }) => ({
        recipient_user_id: recipientId,
        recipient_employee_id: recipientEmpId,
        sender_user_id: baseNotification.senderUserId || null,
        sender_employee_id: baseNotification.senderEmployeeId || null,
        type,
        title,
        message,
        data,
        priority,
        is_read: false,
        created_at: now
    }));

    let insertedRows = rows;
    try {
        const chunkSize = 50;
        const collected = [];
        for (let i = 0; i < rows.length; i += chunkSize) {
            const chunk = rows.slice(i, i + chunkSize);
            const { data: insData, error: insertError } = await supabase
                .from('notifications')
                .insert(chunk)
                .select();

            if (insertError) {
                console.warn('[NotificationService] Batch DB insert warning:', insertError.message);
            } else if (Array.isArray(insData)) {
                collected.push(...insData);
            }
        }
        if (collected.length > 0) insertedRows = collected;
    } catch (err) {
        console.warn('[NotificationService] Bulk DB insert note:', err);
    }

    sendPushToUserDevices({
        recipientUserIds: uniqueRecipients.map(r => r.recipientId),
        title,
        message,
        priority: type === NOTIFICATION_TYPES.CHAT ? 'high' : priority,
        data: {
            ...data,
            type
        }
    }).catch(pushErr => {
        console.warn('[NotificationService] Batch push delivery note:', pushErr?.message || pushErr);
    });

    return insertedRows;
}

/**
 * Sends an administrative push notification and logs in-app notifications for:
 * 1. 'all' - All employees and admins in the organization
 * 2. 'particular' - Selected specific employees and admins
 * 3. 'admins' - All admin users
 * 4. 'team' - One or more selected department teams
 */
export async function sendAdminBroadcastNotification({
    senderAdmin,
    targetType = 'all', // 'all' | 'particular' | 'admins' | 'team'
    targetEmployeeIds = [], // Array of employee/admin UUIDs
    selectedRecipients = [], // Optional pre-fetched recipient rows from UI as safe fallback
    targetTeamNames = [], // Selected team display names when targetType === 'team'
    title,
    message,
    priority = 'high',
    targetScreen = '/notifications',
    category = NOTIFICATION_TYPES.ANNOUNCEMENT
}) {
    if (!title?.trim()) {
        throw new Error('Notification title is required');
    }
    if (!message?.trim()) {
        throw new Error('Notification message is required');
    }

    // 1. Fetch recipient employees/admins based on targetType
    let recipientEmployees = [];
    if (targetType === 'all') {
        const { data: emps, error } = await supabase
            .from('employees')
            .select('id, employee_id, name, role, job_role, email, avatar_url');
        if (error) throw error;
        recipientEmployees = emps || [];
    } else if (targetType === 'admins') {
        const { data: admins, error } = await supabase
            .from('employees')
            .select('id, employee_id, name, role, job_role, email, avatar_url')
            .ilike('role', 'admin');
        if (error) throw error;
        recipientEmployees = (admins || []).filter(
            (emp) => String(emp?.role || '').trim().toLowerCase() === 'admin'
        );
    } else if (targetType === 'particular') {
        const cleanTargetIds = Array.from(
            new Set((targetEmployeeIds || []).map((id) => String(id || '').trim()).filter(Boolean))
        );
        if (cleanTargetIds.length === 0) {
            throw new Error('Please select at least one employee or admin');
        }
        const { data: selected, error } = await supabase
            .from('employees')
            .select('id, employee_id, name, role, job_role, email, avatar_url')
            .in('id', cleanTargetIds);
        if (error) throw error;

        // Cross-merge DB results with any pre-selected UI records so no selected admin or employee is ever lost
        const mergedById = new Map();
        (selected || []).forEach((emp) => {
            if (emp?.id) mergedById.set(String(emp.id), emp);
        });
        (selectedRecipients || []).forEach((emp) => {
            const empKey = emp?.id ? String(emp.id) : '';
            if (empKey && cleanTargetIds.includes(empKey) && !mergedById.has(empKey)) {
                mergedById.set(empKey, emp);
            }
        });
        recipientEmployees = Array.from(mergedById.values());
    } else if (targetType === 'team') {
        const cleanTeamNames = (targetTeamNames || []).filter(Boolean);
        const cleanTeamIds = Array.from(
            new Set((targetEmployeeIds || []).map((id) => String(id || '').trim()).filter(Boolean))
        );
        if (cleanTeamIds.length > 0) {
            const { data: teamMembers, error } = await supabase
                .from('employees')
                .select('id, employee_id, name, role, job_role, email, avatar_url')
                .in('id', cleanTeamIds);
            if (error) throw error;
            recipientEmployees = teamMembers || [];
        } else if (cleanTeamNames.length > 0) {
            const { data: allEmps, error } = await supabase
                .from('employees')
                .select('id, employee_id, name, role, job_role, email, avatar_url');
            if (error) throw error;
            const wanted = new Set(cleanTeamNames.map((n) => n.trim().toLowerCase()));
            recipientEmployees = (allEmps || []).filter((emp) =>
                wanted.has(normalizeTeamName(emp.job_role).toLowerCase())
            );
        } else {
            throw new Error('Please select at least one team');
        }
    }

    // Deduplicate recipients by stringified UUID
    const seenIds = new Set();
    recipientEmployees = recipientEmployees.filter((emp) => {
        const key = emp?.id ? String(emp.id) : '';
        if (!key || seenIds.has(key)) return false;
        seenIds.add(key);
        return true;
    });

    if (recipientEmployees.length === 0) {
        throw new Error('No recipient employees or admins found for the selected audience');
    }

    const recipientUserIds = recipientEmployees.map(e => e.id).filter(Boolean);
    const resolvedTeamNames = (targetTeamNames || []).filter(Boolean);
    const teamLabel = resolvedTeamNames.length > 0 ? resolvedTeamNames.join(', ') : null;
    const broadcastTag = targetType === 'team' && resolvedTeamNames.length === 1
        ? `team_${resolvedTeamNames[0].toLowerCase().replace(/[^a-z0-9]+/g, '_')}`
        : targetType;

    // 2. Batch insert in-app notifications into 'notifications' table (with per-row fallback on batch failure)
    const now = new Date().toISOString();
    const notificationRows = recipientEmployees.map(emp => ({
        recipient_user_id: emp.id,
        recipient_employee_id: emp.employee_id || null,
        sender_user_id: senderAdmin?.id || null,
        sender_employee_id: senderAdmin?.employee_id || null,
        type: category || NOTIFICATION_TYPES.ANNOUNCEMENT,
        title: title.trim(),
        message: message.trim(),
        data: {
            screen: targetScreen || '/notifications',
            broadcastType: broadcastTag,
            ...(teamLabel ? { teamName: teamLabel, teamNames: resolvedTeamNames } : {}),
            senderName: senderAdmin?.name || 'Administrator',
            sentAt: now
        },
        priority,
        is_read: false,
        created_at: now
    }));

    let inAppSavedCount = 0;
    let lastInsertError = null;
    try {
        const chunkSize = 50;
        for (let i = 0; i < notificationRows.length; i += chunkSize) {
            const chunk = notificationRows.slice(i, i + chunkSize);
            const { error: insertErr } = await supabase
                .from('notifications')
                .insert(chunk);
            if (!insertErr) {
                inAppSavedCount += chunk.length;
            } else {
                lastInsertError = insertErr;
                console.warn('[NotificationService] Batch insert note, retrying per recipient:', insertErr.message);
                for (const row of chunk) {
                    const { error: singleErr } = await supabase
                        .from('notifications')
                        .insert([row]);
                    if (!singleErr) {
                        inAppSavedCount += 1;
                    } else {
                        lastInsertError = singleErr;
                        console.warn('[NotificationService] Recipient insert note:', row.recipient_user_id, singleErr.message);
                    }
                }
            }
        }
    } catch (dbErr) {
        lastInsertError = dbErr;
        console.warn('[NotificationService] Error saving in-app notifications:', dbErr);
    }

    if (inAppSavedCount === 0 && lastInsertError) {
        throw new Error(lastInsertError.message || 'Unable to save notifications for the selected recipients.');
    }

    // 3. Resolve client-side active device tokens cleanly as redundant helper alongside server service_role lookup
    let clientResolvedTokens = [];
    if (targetType !== 'all' && recipientUserIds.length > 0) {
        try {
            const { data: devRows } = await supabase
                .from('user_devices')
                .select('device_token')
                .in('user_id', recipientUserIds)
                .eq('is_active', true);
            if (Array.isArray(devRows) && devRows.length > 0) {
                clientResolvedTokens = devRows.map(d => d.device_token).filter(Boolean);
            }
        } catch {
            // Edge Function resolves tokens via service_role
        }
    }

    // 4. Dispatch FCM Push Notifications via Edge Function
    let pushResult = null;
    try {
        const { data: fnRes, error: fnErr } = await supabase.functions.invoke('send-push-notification', {
            body: {
                tokens: targetType === 'all' ? undefined : clientResolvedTokens,
                broadcast: targetType === 'all' ? 'all' : undefined,
                recipientUserIds: targetType === 'all' ? undefined : recipientUserIds,
                title: title.trim(),
                message: message.trim(),
                priority,
                data: {
                    screen: targetScreen || '/notifications',
                    broadcastType: broadcastTag,
                    ...(teamLabel ? { teamName: teamLabel, teamNames: resolvedTeamNames } : {}),
                    priority,
                    senderName: senderAdmin?.name || 'Administrator'
                }
            }
        });

        if (fnErr) {
            console.warn('[NotificationService] Push edge function note:', fnErr.message);
            pushResult = { success: false, error: fnErr.message };
        } else {
            pushResult = fnRes;
        }
    } catch (pushErr) {
        console.warn('[NotificationService] Push delivery dispatch note:', pushErr.message || pushErr);
        pushResult = { success: false, error: pushErr.message };
    }

    return {
        success: true,
        recipientCount: recipientEmployees.length,
        inAppSavedCount,
        recipients: recipientEmployees,
        teamNames: resolvedTeamNames,
        pushResult
    };
}

/**
 * Dispatches separated notifications sequentially per selected team so each team
 * receives its own tailored title, message, team badge, and device push.
 */
export async function sendTeamSeparatedBroadcasts({
    senderAdmin,
    teamBroadcasts = [], // [{ teamName, targetEmployeeIds, title, message }]
    priority = 'high',
    targetScreen = '/notifications',
    category = NOTIFICATION_TYPES.ANNOUNCEMENT
}) {
    if (!Array.isArray(teamBroadcasts) || teamBroadcasts.length === 0) {
        throw new Error('Please configure at least one team notification.');
    }

    const teamResults = [];
    const uniqueRecipientIds = new Set();
    let totalDevicesSent = 0;
    let hasPushError = false;
    let lastPushError = null;

    for (const item of teamBroadcasts) {
        const res = await sendAdminBroadcastNotification({
            senderAdmin,
            targetType: 'team',
            targetEmployeeIds: item.targetEmployeeIds || [],
            targetTeamNames: item.teamName ? [item.teamName] : [],
            title: item.title,
            message: item.message,
            priority,
            targetScreen,
            category
        });

        (res.recipients || []).forEach((emp) => {
            if (emp?.id) uniqueRecipientIds.add(emp.id);
        });

        if (res.pushResult?.success === false && res.pushResult?.error) {
            hasPushError = true;
            lastPushError = res.pushResult.error;
        } else if (typeof res.pushResult?.sent === 'number') {
            totalDevicesSent += res.pushResult.sent;
        }

        teamResults.push({
            teamName: item.teamName,
            recipientCount: res.recipientCount,
            pushResult: res.pushResult
        });
    }

    return {
        success: true,
        teamCount: teamResults.length,
        recipientCount: uniqueRecipientIds.size,
        teamResults,
        pushResult: hasPushError
            ? { success: false, error: lastPushError, sent: totalDevicesSent }
            : { success: true, sent: totalDevicesSent }
    };
}

/**
 * Fetch notifications for a user with pagination
 */
export async function fetchNotifications(userId, { limit = 30, unreadOnly = false } = {}) {
    if (!userId || isNetworkPaused()) return [];

    try {
        let query = supabase
            .from('notifications')
            .select('*')
            .eq('recipient_user_id', userId)
            .order('created_at', { ascending: false })
            .limit(limit);

        if (unreadOnly) {
            query = query.eq('is_read', false);
        }

        const { data, error } = await query;
        if (error) throw error;
        return data || [];
    } catch (err) {
        logUnexpectedWarn('[NotificationService] Error fetching notifications:', err);
        return [];
    }
}

/**
 * Fetch total unread count for badge display
 */
export async function getUnreadNotificationCount(userId) {
    if (!userId || isNetworkPaused()) return 0;

    try {
        const { count, error } = await supabase
            .from('notifications')
            .select('*', { count: 'exact', head: true })
            .eq('recipient_user_id', userId)
            .eq('is_read', false);

        if (error) throw error;
        return count || 0;
    } catch (err) {
        logUnexpectedWarn('[NotificationService] Error fetching unread count:', err);
        return 0;
    }
}

/**
 * Mark a single notification as read
 */
export async function markNotificationAsRead(notificationId) {
    if (!notificationId || isNetworkPaused()) return;

    try {
        await supabase
            .from('notifications')
            .update({
                is_read: true,
                read_at: new Date().toISOString()
            })
            .eq('id', notificationId);
    } catch (err) {
        logUnexpectedWarn('[NotificationService] Error marking notification as read:', err);
    }
}

/**
 * Mark all notifications as read for current user
 */
export async function markAllNotificationsAsRead(userId) {
    if (!userId || isNetworkPaused()) return;

    try {
        await supabase
            .from('notifications')
            .update({
                is_read: true,
                read_at: new Date().toISOString()
            })
            .eq('recipient_user_id', userId)
            .eq('is_read', false);
    } catch (err) {
        logUnexpectedWarn('[NotificationService] Error marking all notifications as read:', err);
    }
}

/**
 * Realtime subscription for incoming notifications (shared per userId across Layout & NotificationsPage)
 */
export function subscribeToUserNotifications(userId, onNotificationReceived) {
    if (!userId) return () => {};

    const key = String(userId);
    let entry = userNotificationSubscribers.get(key);

    if (!entry) {
        const callbacks = new Set();
        let channel = null;

        try {
            const channelName = `notifications:user:${key}`;
            channel = supabase
                .channel(channelName)
                .on(
                    'postgres_changes',
                    {
                        event: 'INSERT',
                        schema: 'public',
                        table: 'notifications',
                        filter: `recipient_user_id=eq.${key}`
                    },
                    (payload) => {
                        if (!payload?.new) return;
                        callbacks.forEach((cb) => {
                            try {
                                cb(payload.new);
                            } catch {
                                // ignore subscriber error
                            }
                        });
                    }
                )
                .subscribe();
        } catch (err) {
            logUnexpectedWarn('[NotificationService] Realtime subscription error:', err);
        }

        entry = { channel, callbacks };
        userNotificationSubscribers.set(key, entry);
    }

    if (typeof onNotificationReceived === 'function') {
        entry.callbacks.add(onNotificationReceived);
    }

    return () => {
        if (typeof onNotificationReceived === 'function') {
            entry.callbacks.delete(onNotificationReceived);
        }
        if (entry.callbacks.size === 0) {
            userNotificationSubscribers.delete(key);
            if (entry.channel) {
                supabase.removeChannel(entry.channel);
            }
        }
    };
}

/**
 * Deep Linking / Route Resolution based on notification data payload
 */
export function getNotificationTargetRoute(notification, currentUserRole = 'employee') {
    if (!notification) return '/';

    let data = notification.data || {};
    if (typeof data === 'string') {
        try {
            data = JSON.parse(data);
        } catch (_) {
            data = {};
        }
    }
    const type = notification.type;
    const explicitScreen = data.screen || data.targetScreen || notification.screen;

    // Explicit screen in payload takes absolute precedence
    if (explicitScreen) {
        if (data.channelId && (explicitScreen === '/chat' || explicitScreen.startsWith('/chat'))) {
            return `/chat?channelId=${encodeURIComponent(data.channelId)}`;
        }
        if (currentUserRole === 'admin') {
            if (explicitScreen === '/leaves') return '/admin/leaves';
            if (explicitScreen === '/expenses') return '/admin/expenses';
        }
        return explicitScreen;
    }

    const isAdmin = currentUserRole === 'admin';

    switch (type) {
        case NOTIFICATION_TYPES.TASK:
            return '/tasks';

        case NOTIFICATION_TYPES.LEAVE:
            return isAdmin ? '/admin/leaves' : '/leaves';

        case NOTIFICATION_TYPES.CHAT:
            return data.channelId ? `/chat?channelId=${encodeURIComponent(data.channelId)}` : '/chat';

        case NOTIFICATION_TYPES.ATTENDANCE:
            return isAdmin ? '/admin/scanner' : '/attendance';

        case NOTIFICATION_TYPES.WORK_FROM_HOME:
            return isAdmin ? '/admin/employees' : '/attendance';

        case NOTIFICATION_TYPES.EXPENSE:
            return isAdmin ? '/admin/expenses' : '/expenses';

        case NOTIFICATION_TYPES.EMPLOYEE:
            return isAdmin ? '/admin/employees' : '/profile';

        case NOTIFICATION_TYPES.POINTS:
            return '/profile';

        case NOTIFICATION_TYPES.REPORT:
            return isAdmin ? '/admin/reports' : '/history';

        case NOTIFICATION_TYPES.ANNOUNCEMENT:
        case NOTIFICATION_TYPES.SYSTEM:
        default:
            return '/';
    }
}
