import { supabase } from '../lib/supabase';
import {
  sendAdminBroadcastNotification,
  sendTeamSeparatedBroadcasts,
  NOTIFICATION_TYPES,
} from './notificationService';
import { isNetworkPaused, logUnexpectedWarn } from '../utils/networkGuard';
import {
  buildScheduledLocalDate,
  formatScheduledCountdown,
} from '../utils/dateUtils';

export { buildScheduledLocalDate, formatScheduledCountdown };

export const SCHEDULED_NOTIF_EVENT = 'xoffice:scheduled-notifications-updated';
const LOCAL_FALLBACK_KEY = 'xoffice_scheduled_notifications_v1';
const MAX_TIMEOUT_MS = 2147483000; // Safe JS 32-bit timer cap (~24.8 days)

const activeJobTimers = new Map();
const inFlightDispatches = new Set();
let schemaUnavailable = false;
let engineStarted = false;

export function isScheduledTableMissingError(err) {
  const msg = String(err?.message || '').toLowerCase();
  const code = String(err?.code || '');
  return (
    code === '42P01' ||
    code === 'PGRST205' ||
    (msg.includes('scheduled_notifications') &&
      (msg.includes('does not exist') || msg.includes('schema cache') || msg.includes('not found')))
  );
}

function isRlsDeniedError(err) {
  const code = String(err?.code || '');
  const status = Number(err?.status || err?.statusCode || 0);
  const msg = String(err?.message || '').toLowerCase();
  return (
    code === '42501' ||
    code === 'PGRST116' ||
    status === 401 ||
    status === 403 ||
    status === 406 ||
    msg.includes('row-level security') ||
    msg.includes('permission denied')
  );
}

function isRpcMissingError(err) {
  const code = String(err?.code || '');
  const status = Number(err?.status || err?.statusCode || 0);
  const msg = String(err?.message || '').toLowerCase();
  return (
    code === '42883' ||
    code === 'PGRST202' ||
    status === 404 ||
    msg.includes('could not find the function')
  );
}

function getCurrentStoredAdminId(explicitAdmin) {
  if (explicitAdmin?.id) return explicitAdmin.id;
  try {
    const raw = localStorage.getItem('employee_user');
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed?.id) return parsed.id;
    }
  } catch {
    // ignore storage errors
  }
  return null;
}

function readLocalFallbackJobs() {
  try {
    const raw = localStorage.getItem(LOCAL_FALLBACK_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveLocalFallbackJobs(jobs) {
  try {
    localStorage.setItem(LOCAL_FALLBACK_KEY, JSON.stringify((jobs || []).slice(0, 100)));
  } catch {
    // ignore storage quota errors
  }
}

function mergeWithLocalFallback(dbJobs = []) {
  const localJobs = readLocalFallbackJobs().filter((j) => j.isLocalOnly);
  const byId = new Map();
  (dbJobs || []).forEach((j) => {
    if (j?.id) byId.set(j.id, j);
  });
  localJobs.forEach((j) => {
    if (j?.id && !byId.has(j.id)) byId.set(j.id, j);
  });
  return Array.from(byId.values()).sort(
    (a, b) => new Date(a.scheduled_for || 0).getTime() - new Date(b.scheduled_for || 0).getTime()
  );
}

function notifyUiUpdated(detail = {}) {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(SCHEDULED_NOTIF_EVENT, { detail }));
  }
}

/**
 * Fetch upcoming & recent scheduled announcement jobs.
 * Supports direct RLS query, admin-validated SQL RPC, Edge Function, or local fallback cleanly.
 */
export async function fetchScheduledNotifications(callerUser = null) {
  if (isNetworkPaused() || schemaUnavailable) {
    return { jobs: readLocalFallbackJobs(), usingLocalFallback: schemaUnavailable };
  }

  const adminId = getCurrentStoredAdminId(callerUser);

  try {
    // 1. Prefer admin-validated RPC when available (handles Google + Hybrid sessions seamlessly)
    if (adminId) {
      const { data: rpcRows, error: rpcErr } = await supabase.rpc('rpc_fetch_scheduled_notifications', {
        p_admin_id: adminId,
        p_limit: 50,
      });
      if (!rpcErr && Array.isArray(rpcRows)) {
        return { jobs: mergeWithLocalFallback(rpcRows), usingLocalFallback: false };
      }
    }

    // 2. Standard RLS table SELECT
    const { data, error } = await supabase
      .from('scheduled_notifications')
      .select('*')
      .order('scheduled_for', { ascending: true })
      .limit(50);

    if (error) {
      if (isScheduledTableMissingError(error)) {
        schemaUnavailable = true;
        return { jobs: readLocalFallbackJobs(), usingLocalFallback: true };
      }
      if (isRlsDeniedError(error)) {
        return { jobs: readLocalFallbackJobs(), usingLocalFallback: true };
      }
      throw error;
    }

    return { jobs: mergeWithLocalFallback(Array.isArray(data) ? data : []), usingLocalFallback: false };
  } catch (err) {
    logUnexpectedWarn('[ScheduledNotif] Fetch error:', err);
    return { jobs: readLocalFallbackJobs(), usingLocalFallback: true };
  }
}

/**
 * Create and persist a new scheduled announcement job, arming the exact timer immediately.
 */
export async function createScheduledNotification({
  senderAdmin,
  targetType,
  targetEmployeeIds = [],
  targetTeamNames = [],
  teamMessageMode = 'shared',
  perTeamDrafts = [],
  title = '',
  message = '',
  targetScreen = '/notifications',
  priority = 'high',
  category = NOTIFICATION_TYPES.ANNOUNCEMENT,
  scheduledDateObj,
  recipientCountPreview = 0,
}) {
  if (!(scheduledDateObj instanceof Date) || Number.isNaN(scheduledDateObj.getTime())) {
    throw new Error('Please choose a valid schedule date and time.');
  }
  if (scheduledDateObj.getTime() <= Date.now() + 3000) {
    throw new Error('Scheduled time must be at least a few seconds in the future.');
  }

  const resolvedTz =
    Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Kolkata';

  const adminId = getCurrentStoredAdminId(senderAdmin);

  const payload = {
    created_by: adminId,
    created_by_employee_id: senderAdmin?.employee_id || null,
    created_by_name: senderAdmin?.name || 'Administrator',
    target_type: targetType,
    target_employee_ids: targetEmployeeIds,
    target_team_names: targetTeamNames,
    team_message_mode: teamMessageMode,
    per_team_drafts: perTeamDrafts,
    title: String(title || '').trim(),
    message: String(message || '').trim(),
    target_screen: targetScreen || '/notifications',
    priority: priority || 'high',
    category: category || NOTIFICATION_TYPES.ANNOUNCEMENT,
    scheduled_for: scheduledDateObj.toISOString(),
    scheduled_timezone: resolvedTz,
    status: 'scheduled',
    recipient_count: Number(recipientCountPreview) || 0,
    devices_notified: 0,
  };

  let createdJob = null;
  let usingLocalFallback = false;

  if (!schemaUnavailable && !isNetworkPaused()) {
    // 1. Prefer admin-validated SQL RPC first so GoTrue AND legacy hybrid sessions succeed without 401/42501 console errors
    if (adminId) {
      const { data: rpcJob, error: rpcErr } = await supabase.rpc(
        'rpc_create_scheduled_notification',
        {
          p_admin_id: adminId,
          p_payload: payload,
        }
      );
      if (!rpcErr && rpcJob?.id) {
        createdJob = rpcJob;
      } else if (rpcErr && isScheduledTableMissingError(rpcErr)) {
        schemaUnavailable = true;
        usingLocalFallback = true;
      } else if (rpcErr && !isRpcMissingError(rpcErr) && !isRlsDeniedError(rpcErr)) {
        throw rpcErr;
      }
    }

    // 2. Fallback to direct RLS table insert (avoid .single() to prevent 406 errors)
    if (!createdJob && !schemaUnavailable) {
      const { data: insertedRows, error } = await supabase
        .from('scheduled_notifications')
        .insert([payload])
        .select('*');

      if (!error && Array.isArray(insertedRows) && insertedRows[0]) {
        createdJob = insertedRows[0];
      } else if (error) {
        if (isScheduledTableMissingError(error)) {
          schemaUnavailable = true;
          usingLocalFallback = true;
        } else if (isRlsDeniedError(error)) {
          usingLocalFallback = true;
        } else {
          throw error;
        }
      }
    }
  } else {
    usingLocalFallback = true;
  }

  if (!createdJob) {
    const nowIso = new Date().toISOString();
    createdJob = {
      id: `local_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      ...payload,
      created_at: nowIso,
      updated_at: nowIso,
      isLocalOnly: true,
    };
    const existing = readLocalFallbackJobs();
    saveLocalFallbackJobs([createdJob, ...existing]);
  }

  schedulePrecisionTimerForJob(createdJob, senderAdmin);
  notifyUiUpdated({ action: 'created', job: createdJob });
  return { job: createdJob, usingLocalFallback };
}

/**
 * Dispatches a single scheduled job atomically (Edge Function preferred, SQL RPC & client fallback).
 */
export async function dispatchScheduledNotificationJob(job, senderAdmin, { forceNow = false } = {}) {
  if (!job?.id) return { success: false, error: 'Missing scheduled job ID' };
  if (inFlightDispatches.has(job.id)) {
    return { success: true, skippedDuplicate: true };
  }

  const dueMs = new Date(job.scheduled_for).getTime();
  if (!forceNow && Number.isFinite(dueMs) && dueMs - Date.now() > 2500) {
    return { success: false, notDueYet: true };
  }

  inFlightDispatches.add(job.id);
  clearTimerForJob(job.id);

  const adminId = getCurrentStoredAdminId(senderAdmin) || job.created_by || null;

  try {
    // 1. Atomically lock row in DB (`status = 'processing'`) via admin-verified RPC first
    // (works for both GoTrue and hybrid sessions without triggering 406 PATCH or undeployed Edge Function CORS errors)
    if (!job.isLocalOnly && !schemaUnavailable && !isNetworkPaused()) {
      let claimedRow = null;
      let claimResolved = false;

      if (adminId) {
        const { data: rpcClaim, error: rpcClaimErr } = await supabase.rpc(
          'rpc_claim_scheduled_notification',
          { p_admin_id: adminId, p_job_id: job.id }
        );
        if (!rpcClaimErr) {
          claimResolved = true;
          claimedRow = rpcClaim?.id ? rpcClaim : null;
        } else if (isScheduledTableMissingError(rpcClaimErr)) {
          schemaUnavailable = true;
          claimResolved = true;
        } else if (!isRpcMissingError(rpcClaimErr) && !isRlsDeniedError(rpcClaimErr)) {
          throw rpcClaimErr;
        }
      }

      if (!claimResolved && !schemaUnavailable) {
        // Direct RLS fallback using array .select('*') (never .maybeSingle(), which emits HTTP 406 on 0 rows)
        const { data: claimedRows, error: claimErr } = await supabase
          .from('scheduled_notifications')
          .update({
            status: 'processing',
            updated_at: new Date().toISOString(),
          })
          .eq('id', job.id)
          .eq('status', 'scheduled')
          .select('*');

        if (!claimErr && Array.isArray(claimedRows)) {
          claimedRow = claimedRows[0] || null;
          claimResolved = true;
        } else if (claimErr && isScheduledTableMissingError(claimErr)) {
          schemaUnavailable = true;
          claimResolved = true;
        } else if (claimErr) {
          throw claimErr;
        }
      }

      if (claimResolved && !schemaUnavailable && !claimedRow) {
        notifyUiUpdated({ action: 'already_handled', jobId: job.id });
        return { success: true, alreadyHandled: true };
      }
    }

    // 3. Execute actual broadcast delivery (saves to `notifications` + fires FCM via `send-push-notification`)
    let result;
    const effectiveSender = senderAdmin || {
      id: job.created_by || adminId,
      employee_id: job.created_by_employee_id,
      name: job.created_by_name || 'Administrator',
    };

    if (
      job.target_type === 'team' &&
      job.team_message_mode === 'separate' &&
      Array.isArray(job.per_team_drafts) &&
      job.per_team_drafts.length > 0
    ) {
      result = await sendTeamSeparatedBroadcasts({
        senderAdmin: effectiveSender,
        teamBroadcasts: job.per_team_drafts,
        priority: job.priority || 'high',
        targetScreen: job.target_screen || '/notifications',
        category: job.category || NOTIFICATION_TYPES.ANNOUNCEMENT,
      });
    } else {
      result = await sendAdminBroadcastNotification({
        senderAdmin: effectiveSender,
        targetType: job.target_type,
        targetEmployeeIds: job.target_employee_ids || [],
        targetTeamNames: job.target_team_names || [],
        title: job.title,
        message: job.message,
        priority: job.priority || 'high',
        targetScreen: job.target_screen || '/notifications',
        category: job.category || NOTIFICATION_TYPES.ANNOUNCEMENT,
      });
    }

    const pushSentCount =
      typeof result?.pushResult?.sent === 'number'
        ? result.pushResult.sent
        : Number(result?.devicesNotified || 0);
    const pushErr =
      result?.pushResult?.success === false ? result.pushResult.error || 'Push error' : null;
    const finalStatus = pushErr && pushSentCount === 0 ? 'partial' : 'sent';
    const sentAt = new Date().toISOString();

    if (!job.isLocalOnly && !schemaUnavailable) {
      let completionSaved = false;
      if (adminId) {
        const { error: rpcCompErr } = await supabase.rpc('rpc_complete_scheduled_notification', {
          p_admin_id: adminId,
          p_job_id: job.id,
          p_status: finalStatus,
          p_recipient_count: Number(result?.recipientCount || job.recipient_count || 0),
          p_devices_notified: pushSentCount,
          p_error_message: pushErr,
        });
        if (!rpcCompErr) {
          completionSaved = true;
        }
      }

      if (!completionSaved) {
        await supabase
          .from('scheduled_notifications')
          .update({
            status: finalStatus,
            sent_at: sentAt,
            recipient_count: Number(result?.recipientCount || job.recipient_count || 0),
            devices_notified: pushSentCount,
            error_message: pushErr,
            updated_at: sentAt,
          })
          .eq('id', job.id)
          .select('id');
      }
    } else {
      const localJobs = readLocalFallbackJobs().map((item) =>
        item.id === job.id
          ? {
              ...item,
              status: finalStatus,
              sent_at: sentAt,
              recipient_count: Number(result?.recipientCount || item.recipient_count || 0),
              devices_notified: pushSentCount,
              error_message: pushErr,
              updated_at: sentAt,
            }
          : item
      );
      saveLocalFallbackJobs(localJobs);
    }

    notifyUiUpdated({
      action: 'dispatched',
      jobId: job.id,
      status: finalStatus,
      title: job.title,
      recipientCount: result?.recipientCount || 0,
      devicesNotified: pushSentCount,
    });

    return {
      success: true,
      via: 'client_precision_dispatcher',
      status: finalStatus,
      recipientCount: result?.recipientCount || 0,
      devicesNotified: pushSentCount,
      pushResult: result?.pushResult,
    };
  } catch (err) {
    const errMsg = err?.message || String(err);
    if (!job.isLocalOnly && !schemaUnavailable) {
      let failureSaved = false;
      if (adminId) {
        try {
          const { error: rpcFailErr } = await supabase.rpc('rpc_complete_scheduled_notification', {
            p_admin_id: adminId,
            p_job_id: job.id,
            p_status: 'failed',
            p_recipient_count: Number(job.recipient_count || 0),
            p_devices_notified: 0,
            p_error_message: errMsg,
          });
          if (!rpcFailErr) failureSaved = true;
        } catch {
          // fall through to direct update
        }
      }
      if (!failureSaved) {
        try {
          await supabase
            .from('scheduled_notifications')
            .update({
              status: 'failed',
              error_message: errMsg,
              updated_at: new Date().toISOString(),
            })
            .eq('id', job.id)
            .select('id');
        } catch {
          // ignore secondary status-update error
        }
      }
    } else {
      const localJobs = readLocalFallbackJobs().map((item) =>
        item.id === job.id ? { ...item, status: 'failed', error_message: errMsg } : item
      );
      saveLocalFallbackJobs(localJobs);
    }
    notifyUiUpdated({ action: 'failed', jobId: job.id, error: errMsg });
    return { success: false, error: errMsg };
  } finally {
    inFlightDispatches.delete(job.id);
  }
}

export async function cancelScheduledNotification(jobId, callerUser = null) {
  if (!jobId) return;
  clearTimerForJob(jobId);

  const adminId = getCurrentStoredAdminId(callerUser);

  if (!String(jobId).startsWith('local_') && !schemaUnavailable) {
    let cancelled = false;
    if (adminId) {
      const { error: rpcErr } = await supabase.rpc('rpc_cancel_scheduled_notification', {
        p_admin_id: adminId,
        p_job_id: jobId,
      });
      if (!rpcErr) {
        cancelled = true;
      } else if (isScheduledTableMissingError(rpcErr)) {
        schemaUnavailable = true;
        cancelled = true;
      } else if (!isRpcMissingError(rpcErr)) {
        throw rpcErr;
      }
    }

    if (!cancelled) {
      const { error } = await supabase
        .from('scheduled_notifications')
        .update({ status: 'cancelled', updated_at: new Date().toISOString() })
        .eq('id', jobId)
        .eq('status', 'scheduled')
        .select('id');

      if (error && !isScheduledTableMissingError(error)) {
        throw error;
      }
    }
  } else {
    const next = readLocalFallbackJobs().map((j) =>
      j.id === jobId && j.status === 'scheduled' ? { ...j, status: 'cancelled' } : j
    );
    saveLocalFallbackJobs(next);
  }

  notifyUiUpdated({ action: 'cancelled', jobId });
}

export async function deleteScheduledNotification(jobId, callerUser = null) {
  if (!jobId) return;
  clearTimerForJob(jobId);

  const adminId = getCurrentStoredAdminId(callerUser);

  if (!String(jobId).startsWith('local_') && !schemaUnavailable) {
    let deleted = false;
    if (adminId) {
      const { error: rpcErr } = await supabase.rpc('rpc_delete_scheduled_notification', {
        p_admin_id: adminId,
        p_job_id: jobId,
      });
      if (!rpcErr) {
        deleted = true;
      } else if (isScheduledTableMissingError(rpcErr)) {
        schemaUnavailable = true;
        deleted = true;
      } else if (!isRpcMissingError(rpcErr)) {
        throw rpcErr;
      }
    }

    if (!deleted) {
      const { error } = await supabase
        .from('scheduled_notifications')
        .delete()
        .eq('id', jobId)
        .select('id');

      if (error && !isScheduledTableMissingError(error)) {
        throw error;
      }
    }
  } else {
    const next = readLocalFallbackJobs().filter((j) => j.id !== jobId);
    saveLocalFallbackJobs(next);
  }

  notifyUiUpdated({ action: 'deleted', jobId });
}

function clearTimerForJob(jobId) {
  const existing = activeJobTimers.get(jobId);
  if (existing) {
    clearTimeout(existing);
    activeJobTimers.delete(jobId);
  }
}

export function clearAllScheduledTimers() {
  for (const timerId of activeJobTimers.values()) {
    clearTimeout(timerId);
  }
  activeJobTimers.clear();
}

export function schedulePrecisionTimerForJob(job, senderAdmin) {
  if (!job?.id || job.status !== 'scheduled' || !job.scheduled_for) return;
  clearTimerForJob(job.id);

  const targetMs = new Date(job.scheduled_for).getTime();
  if (!Number.isFinite(targetMs)) return;

  const remainingMs = targetMs - Date.now();
  if (remainingMs <= 1000) {
    dispatchScheduledNotificationJob(job, senderAdmin);
    return;
  }

  // Clamp long delays safely below Node/Browser 32-bit signed setTimeout max and re-arm closer to target
  const nextDelay = Math.min(remainingMs, MAX_TIMEOUT_MS);
  const timerId = setTimeout(() => {
    activeJobTimers.delete(job.id);
    if (Date.now() + 1000 < targetMs) {
      schedulePrecisionTimerForJob(job, senderAdmin);
    } else {
      dispatchScheduledNotificationJob(job, senderAdmin);
    }
  }, nextDelay);

  activeJobTimers.set(job.id, timerId);
}

/**
 * Syncs pending scheduled notifications and arms exact millisecond timers.
 * Runs cleanly for active Admin sessions across the app so announcements fire sharply even off /admin/broadcast.
 */
export async function syncAndArmScheduledNotifications(user) {
  if (!user || String(user.role || '').trim().toLowerCase() !== 'admin') {
    clearAllScheduledTimers();
    return [];
  }
  if (isNetworkPaused()) return [];

  const { jobs } = await fetchScheduledNotifications(user);
  const pendingJobs = (jobs || []).filter((j) => j.status === 'scheduled');
  for (const job of pendingJobs) {
    schedulePrecisionTimerForJob(job, user);
  }
  return jobs || [];
}

/**
 * Registers background resume/focus/network listeners for Admin users once.
 */
export function startScheduledNotificationWatcher(getUser) {
  if (typeof window === 'undefined' || engineStarted) return () => {};
  engineStarted = true;

  const runSync = () => {
    const activeUser = typeof getUser === 'function' ? getUser() : null;
    if (activeUser?.role === 'admin') {
      syncAndArmScheduledNotifications(activeUser).catch(() => {});
    }
  };

  runSync();
  const intervalId = setInterval(runSync, 30000);
  const handleVisibility = () => {
    if (document.visibilityState === 'visible') runSync();
  };
  window.addEventListener('focus', runSync);
  document.addEventListener('visibilitychange', handleVisibility);

  return () => {
    engineStarted = false;
    clearInterval(intervalId);
    window.removeEventListener('focus', runSync);
    document.removeEventListener('visibilitychange', handleVisibility);
    clearAllScheduledTimers();
  };
}
