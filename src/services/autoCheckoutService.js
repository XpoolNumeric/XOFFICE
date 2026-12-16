import { supabase } from '../lib/supabase.js';
import {
  buildStopSessionPayload,
  getActiveSessionStartIso,
  saveAttendanceWithFallback,
} from '../utils/attendanceSessions.js';

export const SHIFT_END_HOUR = 18; // 06:00 PM local office time
export const SHIFT_END_MINUTE = 0;
export const STANDARD_WORK_HOURS = 8.0;

let lastSweepMs = 0;
let lastSweepDateStr = '';
let lastSweepPastSixPm = false;
let inFlightSweep = null;

/**
 * Formats a Date into YYYY-MM-DD in local device timezone.
 */
export function getLocalDateStr(d = new Date()) {
  const date = new Date(d);
  if (isNaN(date.getTime())) return '';
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/**
 * Resolves YYYY-MM-DD for an attendance record using attendance_date, date, or check-in timestamp.
 */
export function getAttendanceRecordDateStr(record) {
  if (!record) return '';
  const rawDate = record.attendance_date || record.date;
  if (rawDate) {
    const clean = String(rawDate).split('T')[0].trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(clean)) {
      return clean;
    }
  }
  const fallbackTs = record.check_in_time || record.check_in || record.session_start_time || record.created_at;
  if (fallbackTs) {
    return getLocalDateStr(new Date(fallbackTs));
  }
  return '';
}

/**
 * Returns local 6:00 PM (18:00:00) Date object for a YYYY-MM-DD date string.
 */
export function getSixPmCutoffDate(dateStr) {
  if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return null;
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(y, m - 1, d, SHIFT_END_HOUR, SHIFT_END_MINUTE, 0, 0);
}

export function hasAnyCheckOut(record) {
  return Boolean(record?.check_out_time || record?.check_out);
}

export function hasAnyCheckIn(record) {
  return Boolean(record?.check_in_time || record?.check_in || record?.session_start_time);
}

/**
 * Determines whether an open attendance row has passed the 6:00 PM shift cutoff
 * (or midnight rollover for post-6:00 PM evening check-ins) and computes its
 * exact checkout timestamp, net worked hours, and overtime minutes.
 */
export function computeAutoCheckoutOutcome(record, now = new Date()) {
  if (!record || record.status === 'absent' || record.status === 'leave') {
    return null;
  }

  if (hasAnyCheckOut(record) || !hasAnyCheckIn(record)) {
    return null;
  }

  const activeCheckInRaw =
    getActiveSessionStartIso(record) ||
    record.check_in_time ||
    record.check_in ||
    record.session_start_time;
  const checkInDate = new Date(activeCheckInRaw);
  if (isNaN(checkInDate.getTime())) {
    return null;
  }

  const recordDateStr = getAttendanceRecordDateStr(record);
  const sixPmCutoff = getSixPmCutoffDate(recordDateStr);
  if (!sixPmCutoff) {
    return null;
  }

  const [y, m, d] = recordDateStr.split('-').map(Number);
  const endOfDayCutoff = new Date(y, m - 1, d, 23, 59, 59, 0);
  const todayStr = getLocalDateStr(now);

  let targetCheckoutDate = null;
  let isSixPmCutoff = true;

  if (checkInDate.getTime() < sixPmCutoff.getTime()) {
    // Active daytime session started before 6:00 PM -> automatically check out strictly at 6:00 PM
    if (now.getTime() >= sixPmCutoff.getTime()) {
      targetCheckoutDate = sixPmCutoff;
      isSixPmCutoff = true;
    }
  } else {
    // Evening check-in / post-6:00 PM resumed session -> stays open until user Stop or calendar midnight rollover
    if (recordDateStr < todayStr || now.getTime() > endOfDayCutoff.getTime()) {
      targetCheckoutDate = endOfDayCutoff;
      isSixPmCutoff = false;
    }
  }

  if (!targetCheckoutDate) {
    return null;
  }

  const stopResult = buildStopSessionPayload(record, targetCheckoutDate, {
    closeIsoOverride: targetCheckoutDate.toISOString(),
    autoClosed: true,
    standardWorkHours: STANDARD_WORK_HOURS,
    dateStr: recordDateStr,
  });

  const existingOt = Number(record.overtime_minutes) || 0;
  const overtimeMinutes = Math.max(existingOt, stopResult.overtimeMinutes);

  return {
    checkOutIso: stopResult.payload.check_out,
    checkOutDate: targetCheckoutDate,
    totalHours: stopResult.totalHours,
    overtimeMinutes,
    breakHours: stopResult.breakHours,
    workSessions: stopResult.sessions,
    payload: {
      ...stopResult.payload,
      overtime_minutes: overtimeMinutes,
    },
    status: 'completed',
    isSixPmCutoff,
    recordDateStr,
  };
}

/**
 * Pure display/aggregation safety helper: ensures any open attendance row whose 6:00 PM
 * shift end has already passed never shows as "Working" with 0h 00m in reports or exports.
 */
export function resolveRecordWithSixPmAutoCheckout(record, now = new Date()) {
  const outcome = computeAutoCheckoutOutcome(record, now);
  if (!outcome) return record;

  return {
    ...record,
    check_out: outcome.checkOutIso,
    check_out_time: outcome.checkOutIso,
    total_hours: outcome.totalHours,
    break_hours: outcome.breakHours ?? record.break_hours,
    work_sessions: outcome.workSessions ?? record.work_sessions,
    overtime_minutes: outcome.overtimeMinutes,
    status: outcome.status,
  };
}

/**
 * Returns milliseconds remaining until today's 6:00:01 PM (or next day rollover if after 6 PM).
 */
export function getMsUntilNextAutoCheckoutBoundary(now = new Date(), checkInTs = null) {
  const sixPmToday = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate(),
    SHIFT_END_HOUR,
    SHIFT_END_MINUTE,
    1,
    0
  );

  const startedBeforeSixPm = !checkInTs || checkInTs < sixPmToday.getTime() - 1000;
  if (startedBeforeSixPm && now.getTime() < sixPmToday.getTime()) {
    return Math.max(1000, sixPmToday.getTime() - now.getTime());
  }

  const nextMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 1, 0);
  return Math.max(1000, nextMidnight.getTime() - now.getTime());
}

/**
 * Sweeps open attendance rows in Supabase where check_out_time/check_out is null
 * and closes any sessions past their 6:00 PM shift cutoff (or past calendar date).
 * Safe & idempotent across tabs, devices, and concurrent views.
 */
export async function autoCheckoutExpiredAttendance({
  employeeId = null,
  isAdmin = false,
  now = new Date(),
  force = false,
} = {}) {
  const nowMs = now.getTime();
  const todayStr = getLocalDateStr(now);
  const sixPmToday = getSixPmCutoffDate(todayStr);
  const isPastSixPmToday = sixPmToday ? nowMs >= sixPmToday.getTime() : false;
  const crossedBoundary = todayStr !== lastSweepDateStr || (isPastSixPmToday && !lastSweepPastSixPm);

  if (!force && !crossedBoundary && nowMs - lastSweepMs < 8000) {
    if (inFlightSweep) return inFlightSweep;
    return { closedCount: 0, closedRows: [] };
  }

  if (inFlightSweep && !force) {
    return inFlightSweep;
  }

  const runSweep = async () => {
    try {
      let query = supabase
        .from('attendance')
        .select('*')
        .is('check_out_time', null)
        .is('check_out', null)
        .neq('status', 'absent');

      if (!isAdmin && employeeId) {
        query = query.eq('employee_id', employeeId);
      } else if (!isAdmin && !employeeId) {
        return { closedCount: 0, closedRows: [] };
      }

      const { data: openRows, error } = await query;
      if (error || !openRows || openRows.length === 0) {
        lastSweepMs = Date.now();
        lastSweepDateStr = todayStr;
        lastSweepPastSixPm = isPastSixPmToday;
        return { closedCount: 0, closedRows: [] };
      }

      const candidates = [];
      for (const row of openRows) {
        const outcome = computeAutoCheckoutOutcome(row, now);
        if (outcome) {
          candidates.push({ row, outcome });
        }
      }

      if (candidates.length === 0) {
        lastSweepMs = Date.now();
        lastSweepDateStr = todayStr;
        lastSweepPastSixPm = isPastSixPmToday;
        return { closedCount: 0, closedRows: [] };
      }

      const updatedAtIso = new Date().toISOString();
      const closedRows = [];

      // Process in small concurrent batches cleanly
      const BATCH_SIZE = 10;
      for (let i = 0; i < candidates.length; i += BATCH_SIZE) {
        const batch = candidates.slice(i, i + BATCH_SIZE);
        const results = await Promise.all(
          batch.map(async ({ row, outcome }) => {
            try {
              const { data: updated, error: updErr } = await saveAttendanceWithFallback({
                mode: 'update',
                rowId: row.id,
                onlyIfOpen: true,
                payload: {
                  ...(outcome.payload || {
                    check_out: outcome.checkOutIso,
                    check_out_time: outcome.checkOutIso,
                    status: 'completed',
                    total_hours: outcome.totalHours,
                    overtime_minutes: row.overtime_minutes || outcome.overtimeMinutes,
                  }),
                  updated_at: updatedAtIso,
                },
              });

              if (!updErr && updated) {
                return updated;
              }
            } catch {
              // ignore single row failure and continue
            }
            return null;
          })
        );

        results.forEach((r) => {
          if (r) closedRows.push(r);
        });
      }

      // Optional Edge Function backup if any row couldn't update via client permissions
      if (closedRows.length < candidates.length) {
        try {
          await supabase.functions.invoke('gps-attendance', {
            body: {
              action: 'run_six_pm_auto_checkout',
              employeeId,
              isAdmin,
              tzOffsetMinutes: new Date().getTimezoneOffset(),
            },
          });
        } catch {
          // Edge function may not be redeployed yet; client fallback in UI/aggregators still prevents "Working"
        }
      }

      lastSweepMs = Date.now();
      lastSweepDateStr = todayStr;
      lastSweepPastSixPm = isPastSixPmToday;

      if (closedRows.length > 0 && typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('attendance_updated', { detail: { autoCheckedOut: closedRows.length } }));
      }

      return { closedCount: closedRows.length, closedRows };
    } finally {
      inFlightSweep = null;
    }
  };

  inFlightSweep = runSweep();
  return inFlightSweep;
}
