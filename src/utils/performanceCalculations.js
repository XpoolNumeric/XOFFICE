/**
 * Pure calculation utilities for Employee Performance Metrics
 * Adheres strictly to production business rules without mock data.
 */

import { OFFICE_ATTENDANCE_POLICY, resolveRecordPunctuality } from './attendancePolicy.js';
import { formatLocalDate, parseLocalDate } from './dateUtils.js';

export const DEFAULT_OFFICE_SETTINGS = {
    attendanceThreshold: 85, // 85% required
    dailyHoursTarget: 8.0,   // 8.0 Hrs / day
    punctualityTarget: 90,   // > 90%
    workStartTime: '09:00',
    graceMinutes: OFFICE_ATTENDANCE_POLICY.GRACE_PERIOD_MINUTES
};

/**
 * Determines current quarter details (or for a given date)
 * Q1: Jan 1 - Mar 31
 * Q2: Apr 1 - Jun 30
 * Q3: Jul 1 - Sep 30
 * Q4: Oct 1 - Dec 31
 */
export function getQuarterInfo(targetDate = new Date()) {
    const d = new Date(targetDate);
    const year = d.getFullYear();
    const month = d.getMonth(); // 0-indexed

    let quarterNum = 1;
    let startMonth = 0;
    let endMonth = 2;
    let endDay = 31;

    if (month >= 0 && month <= 2) {
        quarterNum = 1;
        startMonth = 0;
        endMonth = 2;
        endDay = 31;
    } else if (month >= 3 && month <= 5) {
        quarterNum = 2;
        startMonth = 3;
        endMonth = 5;
        endDay = 30;
    } else if (month >= 6 && month <= 8) {
        quarterNum = 3;
        startMonth = 6;
        endMonth = 8;
        endDay = 30;
    } else {
        quarterNum = 4;
        startMonth = 9;
        endMonth = 11;
        endDay = 31;
    }

    const startDateStr = `${year}-${String(startMonth + 1).padStart(2, '0')}-01`;
    const endDateStr = `${year}-${String(endMonth + 1).padStart(2, '0')}-${String(endDay).padStart(2, '0')}`;

    return {
        quarterNumber: quarterNum,
        quarterKey: `Q${quarterNum}`,
        quarterLabel: `Audit Cycle Q${quarterNum}`,
        startDate: startDateStr,
        endDate: endDateStr,
        year
    };
}

/**
 * Calculates expected working days (Monday - Friday) between two dates
 * excluding weekends and approved leave dates.
 */
export function calculateExpectedWorkingDays(startDateStr, endDateStr, approvedLeaveDates = new Set()) {
    const start = parseLocalDate(startDateStr);
    const end = parseLocalDate(endDateStr);
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    // Do not count future days if the quarter is currently ongoing
    const effectiveEnd = end > today ? today : end;

    if (start > effectiveEnd) return 0;

    let count = 0;
    const current = new Date(start);

    while (current <= effectiveEnd) {
        const dayOfWeek = current.getDay(); // 0 = Sun, 6 = Sat
        const dateStr = formatLocalDate(current);

        // Weekdays only
        if (dayOfWeek !== 0 && dayOfWeek !== 6) {
            // Subtract approved leave days
            if (!approvedLeaveDates.has(dateStr)) {
                count++;
            }
        }
        current.setDate(current.getDate() + 1);
    }

    return count;
}

/**
 * Computes Attendance Consistency
 * Formula: (Present Days / Expected Working Days) * 100
 */
export function calculateConsistency(presentDays, expectedDays, threshold = DEFAULT_OFFICE_SETTINGS.attendanceThreshold) {
    if (!expectedDays || expectedDays <= 0) {
        if (presentDays > 0) {
            return {
                percentage: 100,
                statusText: 'On Track',
                badgeClass: 'green',
                threshold
            };
        }
        return {
            percentage: 0,
            statusText: 'Needs Attention',
            badgeClass: 'amber',
            threshold
        };
    }

    const rawPercentage = (presentDays / expectedDays) * 100;
    const percentage = Math.min(100, Math.max(0, Math.round(rawPercentage)));

    let statusText = 'Needs Attention';
    let badgeClass = 'amber';

    if (percentage >= 95) {
        statusText = 'Excellent';
        badgeClass = 'green';
    } else if (percentage >= threshold) {
        statusText = 'On Track';
        badgeClass = 'green';
    }

    return {
        percentage,
        statusText,
        badgeClass,
        threshold,
        presentDays,
        expectedDays
    };
}

/**
 * Computes Weighted Average Daily Hours
 * Formula: Total Valid Worked Hours / Days with Completed Attendance
 * Handles incomplete shifts and low data availability gracefully.
 */
export function calculateDailyHours(attendanceRecords = [], targetHours = DEFAULT_OFFICE_SETTINGS.dailyHoursTarget) {
    // Filter valid completed attendance records (check_in present, completed status or valid total_hours)
    // We aggregate multiple shifts on the same day if present
    const hoursByDate = {};
    let incompleteShiftsCount = 0;

    attendanceRecords.forEach(rec => {
        if (rec.status === 'absent') return;

        // An incomplete shift has check_in but no check_out
        if (rec.check_in_time && !rec.check_out_time && rec.status === 'working') {
            incompleteShiftsCount++;
            return;
        }

        const date = rec.date || (rec.check_in_time ? rec.check_in_time.split('T')[0] : null);
        if (!date) return;

        const hours = parseFloat(rec.total_hours) || 0;
        hoursByDate[date] = (hoursByDate[date] || 0) + hours;
    });

    const validDates = Object.keys(hoursByDate);
    const validDaysCount = validDates.length;

    if (validDaysCount === 0) {
        return {
            avgHours: 0,
            avgHoursFormatted: '0.0',
            percentage: 0,
            statusText: 'No Shifts Completed',
            badgeClass: 'gray',
            targetHours,
            isInsufficient: true,
            validDaysCount,
            incompleteShiftsCount
        };
    }

    const totalHours = validDates.reduce((sum, d) => sum + hoursByDate[d], 0);
    const rawAvg = totalHours / validDaysCount;
    const avgHours = Math.round(rawAvg * 10) / 10;
    const avgHoursFormatted = avgHours.toFixed(1);

    // Visual percentage against 8h target (capped at 100%)
    const percentage = Math.min(100, Math.max(0, Math.round((avgHours / targetHours) * 100)));

    let statusText = `${avgHoursFormatted} Hrs (Needs Improvement)`;
    let badgeClass = 'red';

    if (avgHours >= targetHours + 0.5) {
        statusText = `${avgHoursFormatted} Hrs (Above Target)`;
        badgeClass = 'green';
    } else if (avgHours >= targetHours) {
        statusText = `${avgHoursFormatted} Hrs (On Target)`;
        badgeClass = 'green';
    }

    return {
        avgHours,
        avgHoursFormatted,
        totalHours,
        percentage,
        statusText,
        badgeClass,
        targetHours,
        isInsufficient: false,
        validDaysCount,
        incompleteShiftsCount
    };
}

/**
 * Computes Punctuality Score
 * Work start: 09:00 AM, On-Time window: 09:00 AM - 09:30 AM (Late if check-in > 09:30 AM)
 * Formula: (On-Time Days / Valid Attendance Days) * 100
 */
export function calculatePunctuality(attendanceRecords = [], targetScore = DEFAULT_OFFICE_SETTINGS.punctualityTarget, graceMinutes = DEFAULT_OFFICE_SETTINGS.graceMinutes) {
    // Group records by unique date to evaluate punctuality per day
    const recordsByDate = {};

    attendanceRecords.forEach(rec => {
        if (rec.status === 'absent') return;
        const date = rec.date || (rec.check_in_time ? rec.check_in_time.split('T')[0] : null);
        if (!date) return;

        if (!recordsByDate[date]) {
            recordsByDate[date] = [];
        }
        recordsByDate[date].push(rec);
    });

    const dates = Object.keys(recordsByDate);
    const totalDays = dates.length;

    if (totalDays === 0) {
        return {
            score: 100,
            statusText: 'No Attendance Recorded',
            badgeClass: 'gray',
            targetScore,
            onTimeDays: 0,
            totalDays: 0,
            isOptimal: true
        };
    }

    let onTimeDays = 0;

    dates.forEach(date => {
        const dayRecords = recordsByDate[date];
        // Check the earliest check-in for this date
        let isLate = false;

        for (const rec of dayRecords) {
            if (resolveRecordPunctuality(rec, graceMinutes).isLate) {
                isLate = true;
                break;
            }
        }

        if (!isLate) {
            onTimeDays++;
        }
    });

    const rawScore = (onTimeDays / totalDays) * 100;
    const score = Math.min(100, Math.max(0, Math.round(rawScore)));

    const isOptimal = score >= targetScore;
    const statusText = isOptimal ? `${score}% On Time` : `${score}% (Needs Attention)`;
    const badgeClass = isOptimal ? 'green' : 'amber';
    const footerRight = isOptimal ? 'Optimal Range' : 'Below Target';

    return {
        score,
        statusText,
        badgeClass,
        footerRight,
        targetScore,
        onTimeDays,
        totalDays,
        isOptimal
    };
}
