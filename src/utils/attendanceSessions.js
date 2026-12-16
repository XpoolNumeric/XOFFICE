import { supabase } from '../lib/supabase.js';
import { calculateCheckInLateStatus, OFFICE_ATTENDANCE_POLICY } from './attendancePolicy.js';

const WORK_SESSIONS_CACHE_PREFIX = 'xoffice_work_sessions_v1_';
const WORK_SESSIONS_UNSUPPORTED_STORAGE_KEY = 'xoffice_work_sessions_column_unsupported';

let workSessionsColumnUnsupported = false;
try {
  if (typeof localStorage !== 'undefined') {
    workSessionsColumnUnsupported = localStorage.getItem(WORK_SESSIONS_UNSUPPORTED_STORAGE_KEY) === 'true';
  }
} catch {
  // Ignore storage restrictions
}

/**
 * Formats a Date into local YYYY-MM-DD calendar date.
 */
export function getLocalDateStrFromDate(d = new Date()) {
  const date = new Date(d);
  if (Number.isNaN(date.getTime())) return '';
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/**
 * Resolves YYYY-MM-DD calendar date for an attendance row.
 */
export function resolveSessionDateStr(record) {
  if (!record) return '';
  const rawDate = record.attendance_date || record.date;
  if (rawDate) {
    const clean = String(rawDate).split('T')[0].trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(clean)) return clean;
  }
  const ts = record.check_in_time || record.check_in || record.session_start_time || record.created_at;
  return ts ? getLocalDateStrFromDate(new Date(ts)) : '';
}

function getCacheKey(employeeId, dateStr) {
  if (!employeeId || !dateStr) return null;
  return `${WORK_SESSIONS_CACHE_PREFIX}${employeeId}_${dateStr}`;
}

export function cacheWorkSessions(employeeId, dateStr, sessions) {
  try {
    if (typeof localStorage === 'undefined') return;
    const key = getCacheKey(employeeId, dateStr);
    if (!key || !Array.isArray(sessions)) return;
    localStorage.setItem(key, JSON.stringify(sessions));
  } catch {
    // Ignore storage quota errors
  }
}

export function readCachedWorkSessions(employeeId, dateStr) {
  try {
    if (typeof localStorage === 'undefined') return null;
    const key = getCacheKey(employeeId, dateStr);
    if (!key) return null;
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function clearCachedWorkSessions(employeeId, dateStr) {
  try {
    if (typeof localStorage === 'undefined') return;
    const key = getCacheKey(employeeId, dateStr);
    if (key) localStorage.removeItem(key);
  } catch {
    // Ignore
  }
}

/**
 * Detects Postgres/PostgREST errors indicating `work_sessions` column is not migrated yet.
 */
export function isMissingWorkSessionsColumnError(err) {
  if (!err) return false;
  const msg = String(err.message || err.details || err.hint || '').toLowerCase();
  const code = String(err.code || '').toUpperCase();
  return (
    msg.includes('work_sessions') &&
    (code === '42703' || code === 'PGRST204' || msg.includes('column') || msg.includes('schema cache'))
  );
}

export function markWorkSessionsColumnUnsupported() {
  workSessionsColumnUnsupported = true;
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(WORK_SESSIONS_UNSUPPORTED_STORAGE_KEY, 'true');
    }
  } catch {
    // Ignore
  }
}

export function canSendWorkSessionsColumn() {
  return !workSessionsColumnUnsupported;
}

/**
 * Persists an update or insert on `public.attendance` cleanly whether or not
 * migration 024 (`work_sessions` column) has been applied in remote Postgres yet.
 */
export async function saveAttendanceWithFallback({ mode = 'update', rowId = null, payload, onlyIfOpen = false }) {
  const sendPayload = { ...payload };
  if (workSessionsColumnUnsupported) {
    delete sendPayload.work_sessions;
  }

  const runQuery = async (body) => {
    if (mode === 'insert') {
      return supabase.from('attendance').insert([body]).select().maybeSingle();
    }
    let query = supabase.from('attendance').update(body).eq('id', rowId);
    if (onlyIfOpen) {
      query = query.is('check_out_time', null).is('check_out', null);
    }
    return query.select().maybeSingle();
  };

  let { data, error } = await runQuery(sendPayload);

  if (error && 'work_sessions' in sendPayload && isMissingWorkSessionsColumnError(error)) {
    markWorkSessionsColumnUnsupported();
    const fallbackPayload = { ...sendPayload };
    delete fallbackPayload.work_sessions;
    const retry = await runQuery(fallbackPayload);
    data = retry.data;
    error = retry.error;
  }

  return { data, error };
}

function normalizeSessionItem(raw, idx, fallbackType = 'office', fallbackMethod = 'manual') {
  if (!raw || !raw.check_in) return null;
  const inMs = new Date(raw.check_in).getTime();
  if (Number.isNaN(inMs)) return null;

  const outRaw = raw.check_out || null;
  const outMs = outRaw ? new Date(outRaw).getTime() : NaN;
  const hasValidOut = Boolean(outRaw && !Number.isNaN(outMs) && outMs >= inMs);

  const exactHours = hasValidOut
    ? Math.max(0, (outMs - inMs) / 3600000)
    : 0;
  const storedHours = Number(raw.duration_hours);

  return {
    session_number: Number(raw.session_number) || idx + 1,
    check_in: new Date(inMs).toISOString(),
    check_out: hasValidOut ? new Date(outMs).toISOString() : null,
    duration_hours: hasValidOut
      ? Number((Number.isFinite(storedHours) && storedHours > 0 ? storedHours : exactHours).toFixed(4))
      : 0,
    attendance_type: raw.attendance_type || fallbackType || 'office',
    scan_method: raw.scan_method || fallbackMethod || 'manual',
    ...(raw.auto_checked_out ? { auto_checked_out: true } : {}),
  };
}

/**
 * Extracts normalized, chronologically ordered work sessions for a single attendance record.
 * Falls back cleanly to local cache and DB fields (`check_in`, `check_out`, `break_start`,
 * `break_end`, `break_hours`, `total_hours`) if `work_sessions` JSONB isn't migrated yet.
 */
export function extractWorkSessions(record) {
  if (!record || record.status === 'absent' || record.status === 'leave') {
    return [];
  }

  const cIn = record.check_in_time || record.check_in || null;
  const cOut = record.check_out_time || record.check_out || null;
  if (!cIn && !record.session_start_time) {
    return [];
  }

  const fallbackType = record.attendance_type || 'office';
  const fallbackMethod = record.scan_method || 'manual';
  const dateStr = resolveSessionDateStr(record);

  // 1. Authoritative DB JSONB array if populated
  if (Array.isArray(record.work_sessions) && record.work_sessions.length > 0) {
    const normalized = record.work_sessions
      .map((item, idx) => normalizeSessionItem(item, idx, fallbackType, fallbackMethod))
      .filter(Boolean)
      .sort((a, b) => new Date(a.check_in).getTime() - new Date(b.check_in).getTime())
      .map((item, idx) => ({ ...item, session_number: idx + 1 }));

    if (normalized.length > 0) {
      // Reconcile last entry if row was closed externally (e.g. 6 PM cron or admin edit)
      const last = normalized[normalized.length - 1];
      if (cOut && !last.check_out) {
        const outMs = new Date(cOut).getTime();
        const inMs = new Date(last.check_in).getTime();
        if (!Number.isNaN(outMs) && outMs >= inMs) {
          last.check_out = new Date(outMs).toISOString();
          last.duration_hours = Number(((outMs - inMs) / 3600000).toFixed(4));
        }
      }
      cacheWorkSessions(record.employee_id, dateStr, normalized);
      return normalized;
    }
  }

  // 2. Same-device cached multi-session list when compatible with the DB row
  const cached = readCachedWorkSessions(record.employee_id, dateStr);
  if (cached && cached.length > 0 && cIn) {
    const normalizedCache = cached
      .map((item, idx) => normalizeSessionItem(item, idx, fallbackType, fallbackMethod))
      .filter(Boolean)
      .sort((a, b) => new Date(a.check_in).getTime() - new Date(b.check_in).getTime())
      .map((item, idx) => ({ ...item, session_number: idx + 1 }));

    if (normalizedCache.length > 0) {
      const cacheFirstMs = new Date(normalizedCache[0].check_in).getTime();
      const dbFirstMs = new Date(cIn).getTime();
      const firstMatches = Math.abs(cacheFirstMs - dbFirstMs) <= 120000;

      if (firstMatches) {
        const last = normalizedCache[normalizedCache.length - 1];
        const dbOpen = !cOut && record.status !== 'completed';

        if (!dbOpen && !last.check_out && cOut) {
          const outMs = new Date(cOut).getTime();
          const inMs = new Date(last.check_in).getTime();
          if (!Number.isNaN(outMs) && outMs >= inMs) {
            last.check_out = new Date(outMs).toISOString();
            last.duration_hours = Number(((outMs - inMs) / 3600000).toFixed(4));
          }
          return normalizedCache;
        }

        // Only trust open cache when DB is also open (prevents stale cache overwriting reopened/closed DB)
        if (dbOpen && !last.check_out) {
          return normalizedCache;
        }
        if (!dbOpen && last.check_out && cOut) {
          const cacheOutMs = new Date(last.check_out).getTime();
          const dbOutMs = new Date(cOut).getTime();
          if (Math.abs(cacheOutMs - dbOutMs) <= 120000) {
            return normalizedCache;
          }
        }
      }
    }
  }

  // 3. Reconstruct seamlessly from existing DB columns (`break_start`, `break_end`, `total_hours`)
  const primaryIn = cIn || record.session_start_time;
  const inMs = new Date(primaryIn).getTime();
  const outMs = cOut ? new Date(cOut).getTime() : NaN;
  const totalStoredHours = Math.max(0, Number(record.total_hours) || 0);
  const breakStartMs = record.break_start ? new Date(record.break_start).getTime() : NaN;
  const breakEndMs = record.break_end ? new Date(record.break_end).getTime() : NaN;
  const hasResumedBreakPair =
    !Number.isNaN(breakStartMs) &&
    !Number.isNaN(breakEndMs) &&
    breakEndMs >= breakStartMs &&
    breakStartMs >= inMs;

  if (!cOut && record.status !== 'completed' && totalStoredHours > 0 && hasResumedBreakPair) {
    return [
      {
        session_number: 1,
        check_in: new Date(inMs).toISOString(),
        check_out: new Date(breakStartMs).toISOString(),
        duration_hours: totalStoredHours,
        attendance_type: fallbackType,
        scan_method: fallbackMethod,
      },
      {
        session_number: 2,
        check_in: new Date(breakEndMs).toISOString(),
        check_out: null,
        duration_hours: 0,
        attendance_type: fallbackType,
        scan_method: fallbackMethod,
      },
    ];
  }

  if (cOut && !Number.isNaN(outMs) && (Number(record.break_hours) || 0) > 0.01 && hasResumedBreakPair && outMs >= breakEndMs) {
    const s1Hrs = Math.max(0, (breakStartMs - inMs) / 3600000);
    const s2Hrs = Math.max(0, totalStoredHours > 0 ? totalStoredHours - s1Hrs : (outMs - breakEndMs) / 3600000);
    return [
      {
        session_number: 1,
        check_in: new Date(inMs).toISOString(),
        check_out: new Date(breakStartMs).toISOString(),
        duration_hours: Number(s1Hrs.toFixed(4)),
        attendance_type: fallbackType,
        scan_method: fallbackMethod,
      },
      {
        session_number: 2,
        check_in: new Date(breakEndMs).toISOString(),
        check_out: new Date(outMs).toISOString(),
        duration_hours: Number(s2Hrs.toFixed(4)),
        attendance_type: fallbackType,
        scan_method: fallbackMethod,
      },
    ];
  }

  // Fallback for open session started via break_end when total_hours was small (< 0.01)
  if (!cOut && record.session_start_time && cIn && new Date(record.session_start_time).getTime() > inMs + 5000) {
    return [
      {
        session_number: 1,
        check_in: new Date(inMs).toISOString(),
        check_out: record.break_start || record.session_start_time,
        duration_hours: totalStoredHours,
        attendance_type: fallbackType,
        scan_method: fallbackMethod,
      },
      {
        session_number: 2,
        check_in: new Date(record.session_start_time).toISOString(),
        check_out: null,
        duration_hours: 0,
        attendance_type: fallbackType,
        scan_method: fallbackMethod,
      },
    ];
  }

  const singleDuration =
    cOut && !Number.isNaN(outMs) && outMs >= inMs
      ? (totalStoredHours > 0 ? totalStoredHours : (outMs - inMs) / 3600000)
      : 0;

  return [
    {
      session_number: 1,
      check_in: new Date(inMs).toISOString(),
      check_out: cOut && !Number.isNaN(outMs) && outMs >= inMs ? new Date(outMs).toISOString() : null,
      duration_hours: Number(singleDuration.toFixed(4)),
      attendance_type: fallbackType,
      scan_method: fallbackMethod,
    },
  ];
}

/**
 * Summarizes all sessions on an attendance record.
 */
export function computeSessionsSummary(record) {
  const sessions = extractWorkSessions(record);
  if (sessions.length === 0) {
    return {
      sessions: [],
      firstCheckIn: null,
      lastCheckOut: null,
      activeSession: null,
      activeSessionStart: null,
      completedHours: 0,
      breakHours: Number(record?.break_hours) || 0,
      isWorking: false,
      sessionCount: 0,
    };
  }

  const activeSession = sessions.find((s) => !s.check_out) || null;
  const closedSessions = sessions.filter((s) => Boolean(s.check_out));

  let completedHoursRaw = 0;
  closedSessions.forEach((s) => {
    if (s.duration_hours > 0) {
      completedHoursRaw += s.duration_hours;
    } else if (s.check_in && s.check_out) {
      const diff = Math.max(0, new Date(s.check_out).getTime() - new Date(s.check_in).getTime());
      completedHoursRaw += diff / 3600000;
    }
  });

  // Preserve DB stored total_hours when working on a resumed session and sessions had 0 stored per-item duration
  const dbStoredTotal = Number(record?.total_hours) || 0;
  if (activeSession && closedSessions.length > 0 && completedHoursRaw < dbStoredTotal && closedSessions.length === 1) {
    completedHoursRaw = dbStoredTotal;
  }

  let breakHoursSum = 0;
  if (sessions.length > 1) {
    for (let i = 1; i < sessions.length; i += 1) {
      const prevOut = sessions[i - 1].check_out ? new Date(sessions[i - 1].check_out).getTime() : NaN;
      const nextIn = new Date(sessions[i].check_in).getTime();
      if (!Number.isNaN(prevOut) && !Number.isNaN(nextIn) && nextIn > prevOut) {
        breakHoursSum += (nextIn - prevOut) / 3600000;
      }
    }
  } else {
    breakHoursSum = Number(record?.break_hours) || 0;
  }

  const firstCheckIn = sessions[0].check_in;
  const lastClosed = closedSessions[closedSessions.length - 1] || null;
  const lastCheckOut = activeSession ? null : (lastClosed?.check_out || record?.check_out_time || record?.check_out || null);

  return {
    sessions,
    firstCheckIn,
    lastCheckOut,
    activeSession,
    activeSessionStart: activeSession?.check_in || null,
    completedHours: completedHoursRaw,
    breakHours: Number(breakHoursSum.toFixed(2)),
    isWorking: Boolean(activeSession),
    sessionCount: sessions.length,
  };
}

/**
 * Returns the exact ISO timestamp when the current active work session started.
 * Critical for post-6:00 PM resumed sessions so they are not truncated back to 6:00 PM.
 */
export function getActiveSessionStartIso(record) {
  if (!record) return null;
  const summary = computeSessionsSummary(record);
  if (summary.activeSessionStart) return summary.activeSessionStart;
  return record.session_start_time || record.check_in_time || record.check_in || null;
}

/**
 * Builds insert/update payload to start Session 1 OR resume Session 2, 3, ... on the same day.
 * Preserves morning earliest check-in, late_minutes, accumulated prior hours, and break gap.
 */
export function buildStartOrResumePayload(existingRecord, now = new Date(), options = {}) {
  const {
    employeeId = existingRecord?.employee_id,
    attendanceType = existingRecord?.attendance_type || 'office',
    scanMethod = 'timer',
    scannerAdminId = null,
    dateStr = getLocalDateStrFromDate(now),
  } = options;

  const nowIso = now.toISOString();
  const hasExistingCheckIn = Boolean(
    existingRecord &&
    existingRecord.status !== 'absent' &&
    existingRecord.status !== 'leave' &&
    (existingRecord.check_in_time || existingRecord.check_in)
  );

  // Case 1: Fresh Session 1 of the day (either no row yet, or upgrading 'absent' placeholder)
  if (!hasExistingCheckIn) {
    const { isLate, lateMinutes, status: checkInStatus } = calculateCheckInLateStatus(now);
    const sessions = [
      {
        session_number: 1,
        check_in: nowIso,
        check_out: null,
        duration_hours: 0,
        attendance_type: attendanceType,
        scan_method: scanMethod,
      },
    ];

    cacheWorkSessions(employeeId, dateStr, sessions);

    const payload = {
      date: dateStr,
      attendance_date: dateStr,
      check_in: nowIso,
      check_in_time: nowIso,
      check_out: null,
      check_out_time: null,
      status: checkInStatus,
      late_minutes: isLate ? lateMinutes : 0,
      attendance_type: attendanceType,
      scan_method: scanMethod,
      ...(scannerAdminId ? { scanner_admin_id: scannerAdminId } : {}),
      break_start: null,
      break_end: null,
      break_hours: 0,
      total_hours: 0,
      overtime_minutes: 0,
      work_sessions: sessions,
      updated_at: nowIso,
    };

    return {
      isResume: false,
      sessionNumber: 1,
      sessions,
      completedHoursBeforeActive: 0,
      payload,
    };
  }

  // Case 2: Resume Session 2, 3, ... after an earlier stop/check-out (including post-6:00 PM!)
  const summary = computeSessionsSummary(existingRecord);

  // If already actively working (no checkout), return active session without creating duplicate
  if (summary.activeSession && !existingRecord.check_out_time && !existingRecord.check_out) {
    return {
      alreadyActive: true,
      isResume: summary.sessions.length > 1,
      sessionNumber: summary.sessions.length,
      sessions: summary.sessions,
      completedHoursBeforeActive: summary.completedHours,
      payload: null,
    };
  }

  const priorSessions = summary.sessions.map((s, idx) => {
    if (s.check_out) return { ...s, session_number: idx + 1 };
    const fallbackOut = existingRecord.check_out_time || existingRecord.check_out || nowIso;
    const outMs = Math.max(new Date(s.check_in).getTime(), new Date(fallbackOut).getTime());
    const inMs = new Date(s.check_in).getTime();
    return {
      ...s,
      session_number: idx + 1,
      check_out: new Date(outMs).toISOString(),
      duration_hours: Number(((outMs - inMs) / 3600000).toFixed(4)),
    };
  });

  const lastSession = priorSessions[priorSessions.length - 1];
  const prevCheckOutIso = lastSession?.check_out || existingRecord.check_out_time || existingRecord.check_out || null;
  const gapHours = prevCheckOutIso
    ? Math.max(0, (now.getTime() - new Date(prevCheckOutIso).getTime()) / 3600000)
    : 0;

  const priorBreak = Number(existingRecord.break_hours) || summary.breakHours || 0;
  const totalBreakHours = Number((priorBreak + gapHours).toFixed(2));

  const priorCompletedFromSessions = priorSessions.reduce((acc, s) => acc + (Number(s.duration_hours) || 0), 0);
  const completedHoursBeforeActive = Number(
    Math.max(priorCompletedFromSessions, Number(existingRecord.total_hours) || 0).toFixed(2)
  );

  const nextSession = {
    session_number: priorSessions.length + 1,
    check_in: nowIso,
    check_out: null,
    duration_hours: 0,
    attendance_type: attendanceType || existingRecord.attendance_type || 'office',
    scan_method: scanMethod,
  };

  const sessions = [...priorSessions, nextSession];
  cacheWorkSessions(employeeId || existingRecord.employee_id, dateStr, sessions);

  const earliestCheckIn =
    priorSessions[0]?.check_in ||
    existingRecord.check_in_time ||
    existingRecord.check_in ||
    nowIso;

  // Keep morning check-in punctuality untouched on resume
  const payload = {
    check_in: earliestCheckIn,
    check_in_time: earliestCheckIn,
    check_out: null,
    check_out_time: null,
    status: 'working',
    break_start: prevCheckOutIso || nowIso,
    break_end: nowIso,
    break_hours: totalBreakHours,
    total_hours: completedHoursBeforeActive,
    work_sessions: sessions,
    updated_at: nowIso,
  };

  if (attendanceType) {
    payload.attendance_type = attendanceType;
  }

  return {
    isResume: true,
    sessionNumber: nextSession.session_number,
    sessions,
    completedHoursBeforeActive,
    payload,
  };
}

/**
 * Builds update payload to close the active work session while combining
 * prior sessions + this active session into `total_hours`.
 */
export function buildStopSessionPayload(existingRecord, now = new Date(), options = {}) {
  const {
    employeeId = existingRecord?.employee_id,
    fallbackStartTs = null,
    closeIsoOverride = null,
    autoClosed = false,
    standardWorkHours = OFFICE_ATTENDANCE_POLICY.FULL_DAY_HOURS || 8.0,
    dateStr = resolveSessionDateStr(existingRecord) || getLocalDateStrFromDate(now),
  } = options;

  const closeDate = closeIsoOverride ? new Date(closeIsoOverride) : now;
  const closeMs = Number.isNaN(closeDate.getTime()) ? now.getTime() : closeDate.getTime();
  const closeIso = new Date(closeMs).toISOString();

  const summary = computeSessionsSummary(existingRecord);
  let sessions = summary.sessions.map((s) => ({ ...s }));

  if (sessions.length === 0) {
    const startMs = fallbackStartTs || now.getTime();
    sessions = [
      {
        session_number: 1,
        check_in: new Date(startMs).toISOString(),
        check_out: null,
        duration_hours: 0,
        attendance_type: existingRecord?.attendance_type || 'office',
        scan_method: existingRecord?.scan_method || 'manual',
      },
    ];
  }

  // Locate the active open session (fallback to last session if temp state)
  let openIdx = sessions.findIndex((s) => !s.check_out);
  if (openIdx === -1) {
    const startIso = getActiveSessionStartIso(existingRecord) || (fallbackStartTs ? new Date(fallbackStartTs).toISOString() : closeIso);
    sessions.push({
      session_number: sessions.length + 1,
      check_in: startIso,
      check_out: null,
      duration_hours: 0,
      attendance_type: existingRecord?.attendance_type || 'office',
      scan_method: existingRecord?.scan_method || 'manual',
    });
    openIdx = sessions.length - 1;
  }

  const openSess = sessions[openIdx];
  const openStartMs = new Date(openSess.check_in).getTime();
  const effectiveEndMs = Math.max(openStartMs, closeMs);
  const activeHoursRaw = Math.max(0, (effectiveEndMs - openStartMs) / 3600000);

  sessions[openIdx] = {
    ...openSess,
    check_out: new Date(effectiveEndMs).toISOString(),
    duration_hours: Number(activeHoursRaw.toFixed(4)),
    ...(autoClosed ? { auto_checked_out: true } : {}),
  };

  // Sum exact worked duration across ALL sessions (Session 1 + Session 2 + ...)
  let sumAllHours = 0;
  sessions.forEach((s) => {
    const inMs = new Date(s.check_in).getTime();
    const outMs = s.check_out ? new Date(s.check_out).getTime() : inMs;
    const rawDiff = Math.max(0, (outMs - inMs) / 3600000);
    if (Number(s.duration_hours) > 0) {
      sumAllHours += Number(s.duration_hours);
    } else {
      sumAllHours += rawDiff;
    }
  });

  // Preserve accumulated break gap across sessions (never undercount on cross-device fallback)
  const breakFromGaps = (() => {
    if (sessions.length <= 1) return Number(existingRecord?.break_hours) || 0;
    let gapSum = 0;
    for (let i = 1; i < sessions.length; i += 1) {
      const prevOut = sessions[i - 1].check_out ? new Date(sessions[i - 1].check_out).getTime() : NaN;
      const curIn = new Date(sessions[i].check_in).getTime();
      if (!Number.isNaN(prevOut) && !Number.isNaN(curIn) && curIn > prevOut) {
        gapSum += (curIn - prevOut) / 3600000;
      }
    }
    return Math.max(gapSum, Number(existingRecord?.break_hours) || 0);
  })();

  let netTotalHours = sumAllHours;
  if (sessions.length === 1) {
    let manualBreak = Number(existingRecord?.break_hours) || 0;
    if ((!manualBreak || manualBreak <= 0) && existingRecord?.break_start && existingRecord?.break_end) {
      const bDiff = new Date(existingRecord.break_end).getTime() - new Date(existingRecord.break_start).getTime();
      if (!Number.isNaN(bDiff) && bDiff > 0) {
        manualBreak = bDiff / 3600000;
      }
    }
    netTotalHours = Math.max(0, sumAllHours - manualBreak);
  }

  const totalHoursRounded = Number(netTotalHours.toFixed(2));
  const sessionHoursRounded = Number(activeHoursRaw.toFixed(2));
  const breakHoursRounded = Number(breakFromGaps.toFixed(2));
  const overtimeMinutes = Math.max(0, Math.round((totalHoursRounded - standardWorkHours) * 60));

  const firstCheckIn = sessions[0].check_in;
  const lastCheckOut = sessions[sessions.length - 1].check_out || closeIso;

  cacheWorkSessions(employeeId || existingRecord?.employee_id, dateStr, sessions);

  const payload = {
    check_in: firstCheckIn,
    check_in_time: firstCheckIn,
    check_out: lastCheckOut,
    check_out_time: lastCheckOut,
    status: 'completed',
    total_hours: totalHoursRounded,
    break_hours: breakHoursRounded,
    overtime_minutes: overtimeMinutes,
    work_sessions: sessions,
    updated_at: new Date().toISOString(),
  };

  return {
    sessionNumber: openIdx + 1,
    sessionHours: sessionHoursRounded,
    totalHours: totalHoursRounded,
    breakHours: breakHoursRounded,
    overtimeMinutes,
    sessions,
    payload,
  };
}
