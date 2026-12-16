/**
 * Centralized Office Attendance Timing & Punctuality Policy
 * - Morning office start time: 09:00 AM
 * - On-time check-in window: 09:00 AM to 09:30 AM (30-minute grace window; early arrival is also on-time)
 * - Late check-in: Anytime after 09:30 AM (09:31 AM onwards)
 */
export const OFFICE_ATTENDANCE_POLICY = {
  WORK_START_HOUR: 9, // 09:00 AM
  WORK_START_MINUTE: 0,
  GRACE_PERIOD_MINUTES: 30, // Up to 09:30 AM is On Time; strictly after 09:30 AM is Late
  WORK_END_HOUR: 18, // 06:00 PM
  WORK_END_MINUTE: 0,
  FULL_DAY_HOURS: 8.0,
};

/**
 * Evaluates check-in punctuality against company office timing rules.
 * Checks minute-level local clock time so 09:00 AM - 09:30 AM (inclusive) is On Time
 * and any check-in at 09:31 AM or later is marked Late.
 */
export function calculateCheckInLateStatus(checkInDate = new Date(), options = {}) {
  const {
    workStartHour = OFFICE_ATTENDANCE_POLICY.WORK_START_HOUR,
    workStartMinute = OFFICE_ATTENDANCE_POLICY.WORK_START_MINUTE,
    graceMinutes = OFFICE_ATTENDANCE_POLICY.GRACE_PERIOD_MINUTES,
  } = options || {};

  const d = checkInDate instanceof Date ? checkInDate : new Date(checkInDate);
  if (Number.isNaN(d.getTime())) {
    return { isLate: false, lateMinutes: 0, status: 'working' };
  }

  const totalMinutes = d.getHours() * 60 + d.getMinutes();
  const baseStartMinutes = workStartHour * 60 + workStartMinute;
  const graceCutoffMinutes = baseStartMinutes + graceMinutes;

  if (totalMinutes > graceCutoffMinutes) {
    // Late minutes measured from morning start time (09:00 AM)
    const lateMinutes = Math.max(1, totalMinutes - baseStartMinutes);
    return { isLate: true, lateMinutes, status: 'late' };
  }

  // Within 09:00 AM - 09:30 AM (or before 09:00 AM) -> On Time
  return { isLate: false, lateMinutes: 0, status: 'working' };
}

/**
 * Resolves consistent punctuality status for a stored or aggregated attendance record.
 * Re-evaluates check-in timestamp against the 09:00 AM - 09:30 AM on-time policy when available.
 */
export function resolveRecordPunctuality(record, options = {}) {
  if (!record) return { isLate: false, lateMinutes: 0 };

  const rawStatus = String(record.status || '').toLowerCase();
  if (rawStatus === 'absent' || rawStatus === 'leave') {
    return { isLate: false, lateMinutes: 0 };
  }

  const resolvedOptions =
    typeof options === 'number' ? { graceMinutes: options } : (options || {});
  const graceMinutes =
    resolvedOptions.graceMinutes ?? OFFICE_ATTENDANCE_POLICY.GRACE_PERIOD_MINUTES;

  const checkInRaw = record.check_in_time || record.check_in;
  if (checkInRaw) {
    const parsed = new Date(checkInRaw);
    if (!Number.isNaN(parsed.getTime())) {
      const calc = calculateCheckInLateStatus(parsed, {
        ...resolvedOptions,
        graceMinutes,
      });
      return { isLate: calc.isLate, lateMinutes: calc.lateMinutes };
    }
  }

  const storedLate = Math.max(0, Number(record.late_minutes) || 0);
  const isLate = rawStatus === 'late' || storedLate > graceMinutes;
  return {
    isLate,
    lateMinutes: isLate ? storedLate : 0,
  };
}
