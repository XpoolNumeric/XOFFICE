
import {
    getAttendanceRecordDateStr,
    getLocalDateStr,
    resolveRecordWithSixPmAutoCheckout,
} from '../services/autoCheckoutService.js';
import { resolveRecordPunctuality } from './attendancePolicy.js';
import { computeSessionsSummary } from './attendanceSessions.js';

/**
 * Merges overlapping [startMs, endMs] intervals and returns total hours net of breakHours.
 * Guarantees duplicate rows for the same check-in/check-out window never multiply hours.
 */
function computeMergedIntervalHours(intervals, maxBreakHours = 0) {
    if (!intervals || intervals.length === 0) return 0;
    const sorted = [...intervals].sort((a, b) => a.start - b.start);
    const merged = [sorted[0]];

    for (let i = 1; i < sorted.length; i++) {
        const prev = merged[merged.length - 1];
        const cur = sorted[i];
        if (cur.start <= prev.end) {
            prev.end = Math.max(prev.end, cur.end);
        } else {
            merged.push({ ...cur });
        }
    }

    const totalGrossHours = merged.reduce(
        (sum, seg) => sum + Math.max(0, (seg.end - seg.start) / 3600000),
        0
    );
    return Math.max(0, totalGrossHours - (Number(maxBreakHours) || 0));
}

/**
 * Shared aggregation helper enforcing automatic 6:00 PM cutoff resolution
 * and strictly 1 consolidated record per date (or employee+date) without duplicate hour inflation.
 */
function aggregateRecords(records, keyBuilder) {
    const now = new Date();
    const todayStr = getLocalDateStr(now);
    const groups = {};

    (records || []).forEach(rawRecord => {
        const record = resolveRecordWithSixPmAutoCheckout(rawRecord, now);
        const recDate = getAttendanceRecordDateStr(record) || record.date;
        const key = keyBuilder(record, recDate);
        const cIn = record.check_in_time || record.check_in || null;
        const cOut = record.check_out_time || record.check_out || null;

        if (!groups[key]) {
            groups[key] = {
                base: {
                    ...record,
                    date: recDate || record.date,
                    attendance_date: record.attendance_date || recDate,
                    total_hours: 0,
                    check_in_time: cIn,
                    check_out_time: cOut,
                },
                intervals: [],
                sessions: [],
                maxFallbackHours: 0,
                maxBreakHours: 0,
                usedSessionIntervals: false,
                hasCompletedInterval: false,
                hasOpenSessionToday: false,
            };
        }

        const grp = groups[key];
        const target = grp.base;

        // Upgrade absent placeholder if any real worked record exists on the same day
        if (target.status === 'absent' && record.status && record.status !== 'absent') {
            target.status = record.status;
            target.late_minutes = record.late_minutes || target.late_minutes || 0;
            target.attendance_type = record.attendance_type || target.attendance_type;
            target.scan_method = record.scan_method || target.scan_method;
        }
        if ((record.late_minutes || 0) > (target.late_minutes || 0)) {
            target.late_minutes = record.late_minutes;
        }
        if (record.attendance_type === 'wfh' && !target.attendance_type) {
            target.attendance_type = 'wfh';
        }
        if (record.source === 'GPS_AUTO' || record.scan_method === 'GPS_AUTO') {
            target.source = 'GPS_AUTO';
        }

        const summary = computeSessionsSummary(record);
        const recSessions = summary.sessions;

        // Track earliest check-in & latest check-out
        const inMs = cIn ? new Date(cIn).getTime() : NaN;
        const outMs = cOut ? new Date(cOut).getTime() : NaN;

        if (cIn && (!target.check_in_time || inMs < new Date(target.check_in_time).getTime())) {
            target.check_in_time = cIn;
            target.check_in = cIn;
        }

        const recBreakHours = Number(record.break_hours) || 0;
        if (recBreakHours > grp.maxBreakHours) {
            grp.maxBreakHours = recBreakHours;
        }

        if (recSessions.length > 1) {
            // Multi-session record: collect individual session intervals directly without double-subtracting break_hours
            grp.usedSessionIntervals = true;
            recSessions.forEach((sess) => {
                grp.sessions.push(sess);
                const sIn = sess.check_in ? new Date(sess.check_in).getTime() : NaN;
                const sOut = sess.check_out ? new Date(sess.check_out).getTime() : NaN;
                if (!isNaN(sIn) && !isNaN(sOut) && sOut >= sIn) {
                    grp.hasCompletedInterval = true;
                    grp.intervals.push({ start: sIn, end: sOut });
                    if (!target.check_out_time || sOut > new Date(target.check_out_time).getTime()) {
                        target.check_out_time = sess.check_out;
                        target.check_out = sess.check_out;
                    }
                } else if (!isNaN(sIn) && !sess.check_out && recDate === todayStr && record.status !== 'absent' && record.status !== 'leave') {
                    grp.hasOpenSessionToday = true;
                    if (record.scan_method === 'timer' && now.getTime() > sIn) {
                        grp.intervals.push({ start: sIn, end: now.getTime() });
                    }
                }
            });
            const storedHrs = parseFloat(record.total_hours || 0);
            if (storedHrs > grp.maxFallbackHours) {
                grp.maxFallbackHours = storedHrs;
            }
        } else if (cOut && !isNaN(inMs) && !isNaN(outMs) && outMs >= inMs) {
            if (recSessions.length === 1) grp.sessions.push(recSessions[0]);
            grp.hasCompletedInterval = true;
            if (!target.check_out_time || outMs > new Date(target.check_out_time).getTime()) {
                target.check_out_time = cOut;
                target.check_out = cOut;
            }
            // Prefer exact DB total_hours if single-row net hours differ from raw diff due to break deduction
            const storedHrs = parseFloat(record.total_hours || 0);
            const rawDiffHrs = (outMs - inMs) / 3600000;
            if (storedHrs > grp.maxFallbackHours && Math.abs(storedHrs - rawDiffHrs) <= 0.25) {
                grp.maxFallbackHours = storedHrs;
            }
            grp.intervals.push({ start: inMs, end: outMs });
        } else if (cIn && !cOut && recDate === todayStr && record.status !== 'absent' && record.status !== 'leave') {
            if (recSessions.length === 1) grp.sessions.push(recSessions[0]);
            grp.hasOpenSessionToday = true;
            if (record.scan_method === 'timer' && !isNaN(inMs) && now.getTime() > inMs) {
                grp.intervals.push({ start: inMs, end: now.getTime() });
            }
        } else {
            const storedHrs = parseFloat(record.total_hours || 0);
            if (storedHrs > grp.maxFallbackHours) {
                grp.maxFallbackHours = storedHrs;
            }
        }
    });

    return Object.values(groups).map(grp => {
        const target = { ...grp.base };
        if (grp.sessions.length > 0) {
            const deduped = [];
            const seenKeys = new Set();
            grp.sessions
                .slice()
                .sort((a, b) => new Date(a.check_in).getTime() - new Date(b.check_in).getTime())
                .forEach((s) => {
                    const k = `${s.check_in}|${s.check_out || 'open'}`;
                    if (!seenKeys.has(k)) {
                        seenKeys.add(k);
                        deduped.push({ ...s, session_number: deduped.length + 1 });
                    }
                });
            target.work_sessions = deduped;
        }
        target.break_hours = grp.maxBreakHours;

        if (grp.hasOpenSessionToday) {
            target.check_out_time = null;
            target.check_out = null;
            target.status = target.status === 'late' && !grp.hasCompletedInterval ? 'late' : 'working';
        } else if (grp.hasCompletedInterval || target.check_out_time) {
            target.status = 'completed';
        }

        const effectiveDeductBreak = grp.usedSessionIntervals ? 0 : grp.maxBreakHours;
        const mergedHours = grp.intervals.length > 0
            ? computeMergedIntervalHours(grp.intervals, effectiveDeductBreak)
            : grp.maxFallbackHours;

        target.total_hours = parseFloat((mergedHours || grp.maxFallbackHours || 0).toFixed(2));
        const resolved = resolveRecordWithSixPmAutoCheckout(target, now);
        const punctuality = resolveRecordPunctuality(resolved);

        if (
            resolved.status !== 'absent' &&
            resolved.status !== 'leave' &&
            (resolved.check_in_time || resolved.check_in)
        ) {
            resolved.late_minutes = punctuality.lateMinutes;
            if (grp.hasOpenSessionToday && !grp.hasCompletedInterval && resolved.status !== 'completed') {
                resolved.status = punctuality.isLate ? 'late' : 'working';
            }
        }

        return {
            ...resolved,
            total_hours: parseFloat((Number(resolved.total_hours) || 0).toFixed(2)),
        };
    });
}

/**
 * Aggregates attendance records by date for a specific employee.
 */
export const aggregateAttendanceByDate = (records) =>
    aggregateRecords(records, (record, recDate) => recDate || record.date);

/**
 * Aggregates attendance records by employee AND date for admin reports & exports.
 */
export const aggregateAttendanceByEmployeeAndDate = (records) =>
    aggregateRecords(records, (record, recDate) => `${record.employee_id}-${recDate || record.date}`);
