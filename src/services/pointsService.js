import { supabase } from '../lib/supabase';
import { cachedFetch, invalidateCache } from '../utils/queryCache';
import { logUnexpectedWarn } from '../utils/networkGuard';
import { createNotification, NOTIFICATION_TYPES } from './notificationService';

export const BASE_MONTHLY_POINTS = 100;
export const FREE_INFORMED_LEAVES_PER_MONTH = 2;

export const POINT_RULES = {
    ID_CARD: {
        code: 'ID_CARD',
        label: 'No ID Card',
        shortLabel: 'ID Card',
        points: -2,
        description: 'Employee/Admin not wearing official ID card on duty',
        badgeColor: 'amber',
        dailyUnique: true,
        requiresReason: false,
    },
    LACK_OF_WORK: {
        code: 'LACK_OF_WORK',
        label: 'Lack of Everyday Work',
        shortLabel: 'Lack of Work',
        points: -3,
        description: 'Insufficient daily work output or missing expected task progress',
        badgeColor: 'orange',
        dailyUnique: true,
        requiresReason: true,
    },
    UNINFORMED_LEAVE: {
        code: 'UNINFORMED_LEAVE',
        label: 'Uninformed Leave',
        shortLabel: 'Uninformed Leave',
        points: -5,
        description: 'Absent without prior approved leave request',
        badgeColor: 'rose',
        dailyUnique: true,
        requiresReason: false,
    },
    INFORMED_LEAVE_EXCESS: {
        code: 'INFORMED_LEAVE_EXCESS',
        label: 'Extra Informed Leave (> 2 Days/Mo)',
        shortLabel: 'Extra Leave',
        points: -1,
        description: '2 days/month informed leave is FREE; 3rd day onwards deducts 1 pt/day',
        badgeColor: 'blue',
        dailyUnique: true,
        requiresReason: false,
    },
    UNOBEY_ORDER: {
        code: 'UNOBEY_ORDER',
        label: 'Unobey the Order',
        shortLabel: 'Unobey Order',
        points: -1,
        description: 'Failure to follow an official instruction or management directive',
        badgeColor: 'purple',
        dailyUnique: false,
        requiresReason: true,
    },
};

export const POINT_RULE_LIST = Object.values(POINT_RULES);

/**
 * Return current calendar date in IST (Asia/Kolkata) as YYYY-MM-DD
 */
export function getCurrentIstDateKey(dateInput = new Date()) {
    const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
    try {
        const parts = new Intl.DateTimeFormat('en-CA', {
            timeZone: 'Asia/Kolkata',
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
        }).formatToParts(d);
        const year = parts.find((p) => p.type === 'year')?.value;
        const month = parts.find((p) => p.type === 'month')?.value;
        const day = parts.find((p) => p.type === 'day')?.value;
        if (year && month && day) return `${year}-${month}-${day}`;
    } catch {
        // Fallback to local calendar parts
    }
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
}

/**
 * Return YYYY-MM key in IST for a Date or YYYY-MM-DD string.
 */
export function getMonthKey(input = new Date()) {
    if (typeof input === 'string' && /^\d{4}-\d{2}/.test(input.trim())) {
        return input.trim().slice(0, 7);
    }
    return getCurrentIstDateKey(input).slice(0, 7);
}

/**
 * Human-readable month label (e.g., "December 2026")
 */
export function formatMonthLabel(monthKey) {
    if (!monthKey || !/^\d{4}-\d{2}$/.test(monthKey)) return monthKey || '';
    const [y, m] = monthKey.split('-').map(Number);
    return new Date(y, m - 1, 1).toLocaleDateString('en-US', {
        month: 'long',
        year: 'numeric',
    });
}

/**
 * Determine whether a user account holds CEO / Founder authority.
 * Admins can decrease regular Employees; ONLY the CEO can decrease Admins.
 */
export function isCeoUser(user) {
    if (!user) return false;
    const role = (user.role || '').toLowerCase();
    if (role !== 'admin') return false;
    const jobRole = (user.job_role || '').toLowerCase();
    const empId = (user.employee_id || '').toLowerCase();
    const name = (user.name || '').toLowerCase();
    return (
        jobRole.includes('ceo') ||
        jobRole.includes('founder') ||
        empId.includes('ceo') ||
        name.includes('jagan')
    );
}

/**
 * Pure permission check: can `actorUser` deduct or revert points for `targetEmployee`?
 */
export function canManageEmployeePoints(actorUser, targetEmployee) {
    if (!actorUser || !targetEmployee) return false;
    if ((actorUser.role || '').toLowerCase() !== 'admin') return false;
    const isTargetAdmin = (targetEmployee.role || '').toLowerCase() === 'admin';
    if (isTargetAdmin) {
        return isCeoUser(actorUser);
    }
    return true;
}

/**
 * Count approved leave days overlapping a given YYYY-MM month accurately
 * without UTC/DST off-by-one shifts.
 */
export function countApprovedLeaveDaysInMonth(leaves = [], monthKey = getMonthKey()) {
    if (!Array.isArray(leaves) || leaves.length === 0 || !/^\d{4}-\d{2}$/.test(monthKey)) {
        return 0;
    }

    const [y, m] = monthKey.split('-').map(Number);
    const monthStart = `${monthKey}-01`;
    const lastDayNum = new Date(y, m, 0).getDate();
    const monthEnd = `${monthKey}-${String(lastDayNum).padStart(2, '0')}`;

    const dayDiffInclusive = (startStr, endStr) => {
        const [sy, sm, sd] = startStr.split('-').map(Number);
        const [ey, em, ed] = endStr.split('-').map(Number);
        const s = new Date(sy, sm - 1, sd);
        const e = new Date(ey, em - 1, ed);
        if (e < s) return 0;
        return Math.round((e - s) / (1000 * 60 * 60 * 24)) + 1;
    };

    let total = 0;
    for (const leave of leaves) {
        if (!leave || (leave.status || '').toLowerCase() !== 'approved') continue;
        const start = String(leave.start_date || '').slice(0, 10);
        const end = String(leave.end_date || leave.start_date || '').slice(0, 10);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(end)) continue;
        if (start > monthEnd || end < monthStart) continue;

        const clampedStart = start < monthStart ? monthStart : start;
        const clampedEnd = end > monthEnd ? monthEnd : end;
        total += dayDiffInclusive(clampedStart, clampedEnd);
    }

    return total;
}

/**
 * Summarize informed leave quota & excess days for a person in a month.
 */
export function summarizeMonthlyInformedLeaveQuota(
    approvedLeaveDaysInMonth = 0,
    deductedExcessCount = 0
) {
    const approved = Math.max(0, Number(approvedLeaveDaysInMonth) || 0);
    const deducted = Math.max(0, Number(deductedExcessCount) || 0);
    const freeUsed = Math.min(FREE_INFORMED_LEAVES_PER_MONTH, approved);
    const freeRemaining = Math.max(0, FREE_INFORMED_LEAVES_PER_MONTH - approved);
    const excessTotal = Math.max(0, approved - FREE_INFORMED_LEAVES_PER_MONTH);
    const pendingExcessToDeduct = Math.max(0, excessTotal - deducted);

    return {
        freeLimit: FREE_INFORMED_LEAVES_PER_MONTH,
        approvedDays: approved,
        freeUsed,
        freeRemaining,
        excessTotal,
        deductedExcessCount: deducted,
        pendingExcessToDeduct,
    };
}

/**
 * Compute score, totals, and active deductions for an employee from raw rows.
 */
export function computeMonthlyPointsSummary(transactions = [], approvedLeaveDays = 0, monthKey = getMonthKey()) {
    const validMonthRows = (transactions || []).filter((t) => !t.month_key || t.month_key === monthKey);
    const historyRows = validMonthRows
        .filter((t) => t.rule_code !== 'MONTHLY_ALLOTMENT')
        .sort((a, b) => new Date(b.created_at || 0) - new Date(a.created_at || 0));

    const activeDeductions = historyRows.filter((t) => !t.is_reverted);
    const totalDeducted = activeDeductions.reduce(
        (sum, row) => sum + Math.abs(Math.min(0, Number(row.points_delta) || 0)),
        0
    );
    const currentPoints = Math.max(0, BASE_MONTHLY_POINTS - totalDeducted);

    const excessDeductedCount = activeDeductions.filter(
        (t) => t.rule_code === 'INFORMED_LEAVE_EXCESS'
    ).length;

    const byRule = {};
    for (const rule of POINT_RULE_LIST) {
        const matching = activeDeductions.filter((t) => t.rule_code === rule.code);
        byRule[rule.code] = {
            count: matching.length,
            pointsLost: matching.reduce((s, r) => s + Math.abs(Number(r.points_delta) || 0), 0),
        };
    }

    return {
        monthKey,
        basePoints: BASE_MONTHLY_POINTS,
        currentPoints,
        totalDeducted,
        deductionCount: activeDeductions.length,
        transactions: historyRows,
        activeDeductions,
        byRule,
        leaveQuota: summarizeMonthlyInformedLeaveQuota(approvedLeaveDays, excessDeductedCount),
        tier:
            currentPoints >= 80
                ? 'excellent'
                : currentPoints >= 50
                  ? 'warning'
                  : 'critical',
    };
}

const POINTS_MIGRATION_MISSING_KEY = 'xoffice_points_migration_missing_until_v1';
const POINTS_FALLBACK_TTL_MS = 6 * 60 * 60 * 1000;

function readPersistedPointsUnavailable() {
    try {
        if (typeof localStorage === 'undefined') return false;
        const rawUntil = Number(localStorage.getItem(POINTS_MIGRATION_MISSING_KEY) || 0);
        if (rawUntil > Date.now()) return true;
        if (rawUntil > 0) localStorage.removeItem(POINTS_MIGRATION_MISSING_KEY);
    } catch {
        // ignore storage restrictions
    }
    return false;
}

let pointsTableUnavailable = readPersistedPointsUnavailable();
let useSystemTypeFallback = false;

function markPointsTableUnavailable() {
    pointsTableUnavailable = true;
    try {
        if (typeof localStorage !== 'undefined') {
            localStorage.setItem(POINTS_MIGRATION_MISSING_KEY, String(Date.now() + POINTS_FALLBACK_TTL_MS));
        }
    } catch {
        // ignore storage restrictions
    }
}

export function resetPointsBackendModeForTests() {
    pointsTableUnavailable = false;
    useSystemTypeFallback = false;
    inFlightAllotments.clear();
    try {
        if (typeof localStorage !== 'undefined') {
            localStorage.removeItem(POINTS_MIGRATION_MISSING_KEY);
        }
    } catch {
        // ignore
    }
}

function isMissingMigrationError(err) {
    if (!err) return false;
    const msg = `${err.message || ''} ${err.details || ''} ${err.hint || ''}`.toLowerCase();
    return (
        err.code === '42P01' ||
        err.code === '42883' ||
        err.code === 'PGRST205' ||
        err.code === 'PGRST202' ||
        err.status === 404 ||
        (msg.includes('point_transactions') && msg.includes('does not exist')) ||
        msg.includes('could not find the table') ||
        msg.includes('could not find the function')
    );
}

function parseNotifData(raw) {
    if (!raw) return {};
    if (typeof raw === 'string') {
        try {
            return JSON.parse(raw);
        } catch {
            return {};
        }
    }
    return raw;
}

function mapNotificationToTransaction(notif) {
    const data = parseNotifData(notif?.data);
    if (data?.category !== 'POINTS' || !data?.ruleCode) return null;
    return {
        id: notif.id,
        employee_id: notif.recipient_user_id,
        month_key: data.monthKey || getMonthKey(notif.created_at),
        rule_code: data.ruleCode,
        points_delta: Number(data.pointsDelta ?? 0),
        reason: data.reason || notif.message || '',
        violation_date: data.violationDate || String(notif.created_at || '').slice(0, 10),
        reference_id: data.referenceId || null,
        awarded_by: notif.sender_user_id || null,
        actor: data.awardedByName ? { id: notif.sender_user_id, name: data.awardedByName } : null,
        is_reverted: Boolean(data.isReverted),
        revert_reason: data.revertReason || null,
        created_at: notif.created_at,
        _rawNotifData: data,
    };
}

async function fetchFallbackNotificationsLedger({ employeeId = null, monthKey }) {
    let query = supabase
        .from('notifications')
        .select('id, recipient_user_id, sender_user_id, type, title, message, data, created_at');

    if (employeeId) {
        query = query.eq('recipient_user_id', employeeId);
    }

    const { data, error } = await query
        .order('created_at', { ascending: false })
        .limit(600);
    if (error) throw error;

    const mapped = [];
    for (const row of data || []) {
        const tx = mapNotificationToTransaction(row);
        if (tx && (!monthKey || tx.month_key === monthKey)) {
            mapped.push(tx);
        }
    }
    return mapped;
}

/**
 * Dispatch a points notification (in-app + Android push) with safe DB fallback
 * if legacy check constraints reject custom notification types.
 */
async function dispatchPointAlertNotification({
    recipientUserId,
    recipientEmployeeId = null,
    senderUserId = null,
    senderEmployeeId = null,
    title,
    message,
    data = {},
    priority = 'high',
}) {
    const taggedData = { screen: '/profile', ...data };
    try {
        if (!useSystemTypeFallback) {
            const primary = await createNotification({
                recipientUserId,
                recipientEmployeeId,
                senderUserId,
                senderEmployeeId,
                type: NOTIFICATION_TYPES.POINTS || 'POINTS',
                title,
                message,
                data: taggedData,
                priority,
            });
            if (primary?.id) return primary;
            useSystemTypeFallback = true;
        }

        return await createNotification({
            recipientUserId,
            recipientEmployeeId,
            senderUserId,
            senderEmployeeId,
            type: NOTIFICATION_TYPES.SYSTEM,
            title,
            message,
            data: taggedData,
            priority,
        });
    } catch (err) {
        logUnexpectedWarn('[PointsService] Point alert notification note:', err);
        return null;
    }
}

/**
 * Clear cached monthly point summaries after mutations.
 */
export function invalidatePointsCache(employeeId = null, monthKey = null) {
    if (employeeId && monthKey) {
        invalidateCache(`points_emp_${employeeId}_${monthKey}`);
    } else if (employeeId) {
        invalidateCache(`points_emp_${employeeId}_`);
    } else {
        invalidateCache('points_emp_');
    }
    invalidateCache('points_all_');
}

const inFlightAllotments = new Map();

/**
 * Idempotently initialize the current month's 100-point credit for a user and
 * send a one-time monthly allotment alert notification if newly initialized.
 */
export async function ensureMonthlyPointsAllotted(targetUser, monthKey = getMonthKey()) {
    if (!targetUser?.id) return { newlyAllotted: false, migrationMissing: false };

    const flightKey = `${targetUser.id}_${monthKey}`;
    if (inFlightAllotments.has(flightKey)) {
        return inFlightAllotments.get(flightKey);
    }

    const promise = (async () => {
        const localGuardKey = `xoffice_points_allotted_${targetUser.id}_${monthKey}`;

        try {
            if (!pointsTableUnavailable) {
                const { data, error } = await supabase.rpc('rpc_ensure_monthly_points', {
                    p_employee_id: targetUser.id,
                    p_month_key: monthKey,
                });

                if (!error) {
                    const newlyAllotted = Boolean(data?.newly_allotted);
                    if (newlyAllotted) {
                        invalidatePointsCache(targetUser.id, monthKey);
                        let alreadyNotifiedLocally = false;
                        try {
                            alreadyNotifiedLocally = localStorage.getItem(localGuardKey) === '1';
                            localStorage.setItem(localGuardKey, '1');
                        } catch {
                            // ignore storage limits
                        }

                        if (!alreadyNotifiedLocally) {
                            const monthLabel = formatMonthLabel(monthKey);
                            await dispatchPointAlertNotification({
                                recipientUserId: targetUser.id,
                                recipientEmployeeId: targetUser.employee_id || null,
                                senderUserId: null,
                                title: 'Monthly 100 Points Allotted 🎯',
                                message: `Your ${monthLabel} discipline score has been reset to 100 / 100 points.`,
                                data: {
                                    category: 'POINTS_ALLOT_ALERT',
                                    screen: '/profile',
                                    monthKey,
                                    ruleCode: 'MONTHLY_ALLOTMENT',
                                    currentPoints: BASE_MONTHLY_POINTS,
                                },
                                priority: 'normal',
                            });
                        }
                    }

                    return {
                        newlyAllotted,
                        migrationMissing: false,
                        currentPoints: Number(data?.current_points ?? BASE_MONTHLY_POINTS),
                    };
                }

                if (!isMissingMigrationError(error)) {
                    logUnexpectedWarn('[PointsService] Monthly allotment check note:', error);
                    return { newlyAllotted: false, migrationMissing: false };
                }
                markPointsTableUnavailable();
            }

            // Live Supabase notifications-ledger fallback
            const existing = await fetchFallbackNotificationsLedger({
                employeeId: targetUser.id,
                monthKey,
            });
            const alreadyAllotted = existing.some(
                (t) => t.rule_code === 'MONTHLY_ALLOTMENT' && !t.is_reverted
            );
            const summary = computeMonthlyPointsSummary(existing, 0, monthKey);

            if (!alreadyAllotted) {
                let alreadyNotifiedLocally = false;
                try {
                    alreadyNotifiedLocally = localStorage.getItem(localGuardKey) === '1';
                    localStorage.setItem(localGuardKey, '1');
                } catch {
                    // ignore storage
                }

                if (!alreadyNotifiedLocally) {
                    const monthLabel = formatMonthLabel(monthKey);
                    await dispatchPointAlertNotification({
                        recipientUserId: targetUser.id,
                        recipientEmployeeId: targetUser.employee_id || null,
                        senderUserId: null,
                        title: 'Monthly 100 Points Allotted 🎯',
                        message: `Your ${monthLabel} discipline score has been reset to 100 / 100 points.`,
                        data: {
                            category: 'POINTS',
                            screen: '/profile',
                            monthKey,
                            ruleCode: 'MONTHLY_ALLOTMENT',
                            pointsDelta: 0,
                            violationDate: `${monthKey}-01`,
                            reason: `Monthly 100-point credit allotted for ${monthKey}`,
                            isReverted: false,
                        },
                        priority: 'normal',
                    });
                    invalidatePointsCache(targetUser.id, monthKey);
                    return { newlyAllotted: true, migrationMissing: false, currentPoints: summary.currentPoints };
                }
            }

            return { newlyAllotted: false, migrationMissing: false, currentPoints: summary.currentPoints };
        } catch (err) {
            logUnexpectedWarn('[PointsService] ensureMonthlyPointsAllotted note:', err);
            return { newlyAllotted: false, migrationMissing: false };
        } finally {
            inFlightAllotments.delete(flightKey);
        }
    })();

    inFlightAllotments.set(flightKey, promise);
    return promise;
}

/**
 * Fetch an individual user's monthly points summary + approved leave count.
 */
export async function fetchEmployeeMonthlyPoints(
    employeeId,
    { monthKey = getMonthKey(), forceRefresh = false, ensureAllotmentForUser = null } = {}
) {
    if (!employeeId) {
        return {
            ...computeMonthlyPointsSummary([], 0, monthKey),
            migrationMissing: false,
        };
    }

    if (ensureAllotmentForUser?.id === employeeId && monthKey === getMonthKey()) {
        await ensureMonthlyPointsAllotted(ensureAllotmentForUser, monthKey);
    }

    return cachedFetch(
        `points_emp_${employeeId}_${monthKey}`,
        async () => {
            const [y, m] = monthKey.split('-').map(Number);
            const monthStart = `${monthKey}-01`;
            const monthEnd = `${monthKey}-${String(new Date(y, m, 0).getDate()).padStart(2, '0')}`;

            const leavesPromise = supabase
                .from('leaves')
                .select('id, employee_id, start_date, end_date, status')
                .eq('employee_id', employeeId)
                .eq('status', 'approved')
                .lte('start_date', monthEnd)
                .gte('end_date', monthStart);

            if (!pointsTableUnavailable) {
                const [txRes, leavesRes] = await Promise.all([
                    supabase
                        .from('point_transactions')
                        .select('*, actor:awarded_by ( id, name, employee_id, job_role, role )')
                        .eq('employee_id', employeeId)
                        .eq('month_key', monthKey)
                        .order('created_at', { ascending: false }),
                    leavesPromise,
                ]);

                if (!txRes.error) {
                    const approvedDays = leavesRes.error
                        ? 0
                        : countApprovedLeaveDaysInMonth(leavesRes.data || [], monthKey);
                    return {
                        ...computeMonthlyPointsSummary(txRes.data || [], approvedDays, monthKey),
                        migrationMissing: false,
                    };
                }

                if (!isMissingMigrationError(txRes.error)) {
                    throw txRes.error;
                }
                markPointsTableUnavailable();
            }

            const [fallbackTx, leavesRes] = await Promise.all([
                fetchFallbackNotificationsLedger({ employeeId, monthKey }),
                leavesPromise,
            ]);
            const approvedDays = leavesRes.error
                ? 0
                : countApprovedLeaveDaysInMonth(leavesRes.data || [], monthKey);

            return {
                ...computeMonthlyPointsSummary(fallbackTx, approvedDays, monthKey),
                migrationMissing: false,
            };
        },
        { ttlMs: 15000, forceRefresh }
    );
}

/**
 * Fetch monthly points summaries and transactions across all Employees and Admins
 * for the Admin/CEO Points Manager dashboard.
 */
export async function fetchAllMonthlyPointsOverview({
    monthKey = getMonthKey(),
    forceRefresh = false,
} = {}) {
    return cachedFetch(
        `points_all_${monthKey}`,
        async () => {
            const [y, m] = monthKey.split('-').map(Number);
            const monthStart = `${monthKey}-01`;
            const monthEnd = `${monthKey}-${String(new Date(y, m, 0).getDate()).padStart(2, '0')}`;

            const leavesPromise = supabase
                .from('leaves')
                .select('id, employee_id, start_date, end_date, status')
                .eq('status', 'approved')
                .lte('start_date', monthEnd)
                .gte('end_date', monthStart);

            let allTx = null;
            let allLeaves = [];

            if (!pointsTableUnavailable) {
                const [txRes, leavesRes] = await Promise.all([
                    supabase
                        .from('point_transactions')
                        .select('*, actor:awarded_by ( id, name, employee_id, job_role, role )')
                        .eq('month_key', monthKey)
                        .order('created_at', { ascending: false }),
                    leavesPromise,
                ]);
                allLeaves = leavesRes.error ? [] : leavesRes.data || [];

                if (!txRes.error) {
                    allTx = txRes.data || [];
                } else if (!isMissingMigrationError(txRes.error)) {
                    throw txRes.error;
                } else {
                    markPointsTableUnavailable();
                }
            } else {
                const leavesRes = await leavesPromise;
                allLeaves = leavesRes.error ? [] : leavesRes.data || [];
            }

            if (allTx === null) {
                allTx = await fetchFallbackNotificationsLedger({ monthKey });
            }

            const txByEmp = {};
            for (const row of allTx) {
                if (!txByEmp[row.employee_id]) txByEmp[row.employee_id] = [];
                txByEmp[row.employee_id].push(row);
            }

            const leavesByEmp = {};
            for (const lv of allLeaves) {
                if (!leavesByEmp[lv.employee_id]) leavesByEmp[lv.employee_id] = [];
                leavesByEmp[lv.employee_id].push(lv);
            }

            return {
                byEmployeeId: txByEmp,
                leavesByEmployeeId: leavesByEmp,
                transactions: allTx.filter((t) => t.rule_code !== 'MONTHLY_ALLOTMENT'),
                migrationMissing: false,
            };
        },
        { ttlMs: 15000, forceRefresh }
    );
}

/**
 * Deduct points for a specific Employee or Admin using a canonical rule code,
 * enforce permission boundaries, persist via RPC (or notifications ledger fallback),
 * and dispatch live alert notification.
 */
export async function deductPoints({
    actorUser,
    targetEmployee,
    ruleCode,
    violationDate = getCurrentIstDateKey(),
    reason = '',
    referenceId = null,
    allowManualExcessLeave = true,
}) {
    if (!actorUser?.id) throw new Error('Authenticated user session required.');
    if (!targetEmployee?.id) throw new Error('Target employee is required.');

    const normalizedCode = String(ruleCode || '').toUpperCase().trim();
    const rule = POINT_RULES[normalizedCode];
    if (!rule) throw new Error(`Unsupported deduction rule: ${ruleCode}`);

    if (!canManageEmployeePoints(actorUser, targetEmployee)) {
        if ((targetEmployee.role || '').toLowerCase() === 'admin') {
            throw new Error(`Only the CEO can decrease points for Administrator ${targetEmployee.name}.`);
        }
        throw new Error('Only Administrators or CEO can decrease points.');
    }

    const monthKey = getMonthKey(violationDate);
    const defaultReason = `${rule.label} logged on ${violationDate}`;
    const finalReasonText = reason ? reason.trim() : defaultReason;

    if (!pointsTableUnavailable) {
        const { data, error } = await supabase.rpc('rpc_deduct_employee_points', {
            p_employee_id: targetEmployee.id,
            p_rule_code: normalizedCode,
            p_violation_date: violationDate,
            p_reason: finalReasonText,
            p_reference_id: referenceId || null,
            p_allow_manual_excess_leave: Boolean(allowManualExcessLeave),
        });

        if (!error) {
            const remainingPoints = Number(data?.remaining_points ?? BASE_MONTHLY_POINTS);
            const tx = data?.transaction || {};
            invalidatePointsCache(targetEmployee.id, monthKey);

            const alertTitle = `Points Alert (${rule.points} pts): ${rule.label}`;
            const finalReason = tx.reason || finalReasonText;
            const alertMessage = `${Math.abs(rule.points)} point(s) deducted by ${actorUser.name || 'Admin'} (${finalReason}). Remaining balance for ${formatMonthLabel(monthKey)}: ${remainingPoints} / ${BASE_MONTHLY_POINTS}.`;

            await dispatchPointAlertNotification({
                recipientUserId: targetEmployee.id,
                recipientEmployeeId: targetEmployee.employee_id || null,
                senderUserId: actorUser.id,
                senderEmployeeId: actorUser.employee_id || null,
                title: alertTitle,
                message: alertMessage,
                data: {
                    category: 'POINTS_ALERT',
                    screen: '/profile',
                    monthKey,
                    ruleCode: normalizedCode,
                    pointsDelta: rule.points,
                    remainingPoints,
                    transactionId: tx.id || null,
                },
                priority: 'high',
            });

            return { transaction: tx, remainingPoints, monthKey };
        }

        if (!isMissingMigrationError(error)) {
            if (error.code === '23505') {
                throw new Error(`${rule.label} has already been logged for ${targetEmployee.name} on ${violationDate}.`);
            }
            throw new Error(error.message || 'Failed to deduct points.');
        }
        markPointsTableUnavailable();
    }

    // Notifications-ledger fallback when SQL migration 018 has not been run yet
    const existingMonthTx = await fetchFallbackNotificationsLedger({
        employeeId: targetEmployee.id,
        monthKey,
    });
    if (rule.dailyUnique) {
        const duplicate = existingMonthTx.find(
            (t) => !t.is_reverted && t.rule_code === normalizedCode && t.violation_date === violationDate
        );
        if (duplicate) {
            throw new Error(`${rule.label} has already been logged for ${targetEmployee.name} on ${violationDate}.`);
        }
    }

    const currentSummary = computeMonthlyPointsSummary(existingMonthTx, 0, monthKey);
    const remainingPoints = Math.max(0, currentSummary.currentPoints + rule.points);
    const alertTitle = `Points Alert (${rule.points} pts): ${rule.label}`;
    const alertMessage = `${Math.abs(rule.points)} point(s) deducted by ${actorUser.name || 'Admin'} (${finalReasonText}). Remaining balance for ${formatMonthLabel(monthKey)}: ${remainingPoints} / ${BASE_MONTHLY_POINTS}.`;

    const inserted = await dispatchPointAlertNotification({
        recipientUserId: targetEmployee.id,
        recipientEmployeeId: targetEmployee.employee_id || null,
        senderUserId: actorUser.id,
        senderEmployeeId: actorUser.employee_id || null,
        title: alertTitle,
        message: alertMessage,
        data: {
            category: 'POINTS',
            screen: '/profile',
            monthKey,
            ruleCode: normalizedCode,
            pointsDelta: rule.points,
            violationDate,
            reason: finalReasonText,
            referenceId: referenceId || null,
            awardedByName: actorUser.name || 'Admin',
            remainingPoints,
            isReverted: false,
        },
        priority: 'high',
    });

    if (!inserted) {
        throw new Error('Could not save deduction in database.');
    }

    invalidatePointsCache(targetEmployee.id, monthKey);

    const mappedTx = mapNotificationToTransaction(inserted) || {
        id: inserted.id || `tmp-${Date.now()}`,
        employee_id: targetEmployee.id,
        month_key: monthKey,
        rule_code: normalizedCode,
        points_delta: rule.points,
        reason: finalReasonText,
        violation_date: violationDate,
        awarded_by: actorUser.id,
        actor: { id: actorUser.id, name: actorUser.name || 'Admin' },
        is_reverted: false,
        created_at: inserted.created_at || new Date().toISOString(),
    };

    return {
        transaction: mappedTx,
        remainingPoints,
        monthKey,
    };
}

/**
 * Revert a mistakenly logged deduction and notify the target user.
 */
export async function revertPointTransaction({
    actorUser,
    targetEmployee,
    transaction,
    revertReason = 'Corrected by administrator',
}) {
    if (!actorUser?.id) throw new Error('Authenticated user session required.');
    if (!transaction?.id) throw new Error('Transaction ID is required.');

    if (targetEmployee && !canManageEmployeePoints(actorUser, targetEmployee)) {
        if ((targetEmployee.role || '').toLowerCase() === 'admin') {
            throw new Error('Only the CEO can revert points for an Administrator.');
        }
        throw new Error('Unauthorized to revert points.');
    }

    const cleanRevertReason = revertReason?.trim() || 'Corrected by administrator';
    let updatedTx = transaction;
    let remainingPoints = BASE_MONTHLY_POINTS;
    let monthKey = transaction.month_key || getMonthKey();

    if (!pointsTableUnavailable && !transaction._rawNotifData) {
        const { data, error } = await supabase.rpc('rpc_revert_point_transaction', {
            p_transaction_id: transaction.id,
            p_revert_reason: cleanRevertReason,
        });

        if (!error) {
            updatedTx = data?.transaction || transaction;
            remainingPoints = Number(data?.remaining_points ?? BASE_MONTHLY_POINTS);
            monthKey = data?.month_key || monthKey;
        } else if (!isMissingMigrationError(error)) {
            throw new Error(error.message || 'Failed to revert point deduction.');
        } else {
            markPointsTableUnavailable();
        }
    }

    if (pointsTableUnavailable || transaction._rawNotifData) {
        const updatedData = {
            ...(transaction._rawNotifData || {
                category: 'POINTS',
                monthKey,
                ruleCode: transaction.rule_code,
                pointsDelta: transaction.points_delta,
                violationDate: transaction.violation_date,
                reason: transaction.reason,
                awardedByName: transaction.actor?.name || 'Admin',
            }),
            isReverted: true,
            revertReason: cleanRevertReason,
            revertedById: actorUser.id,
            revertedByName: actorUser.name || 'Admin',
            revertedAt: new Date().toISOString(),
        };

        const { error: updErr } = await supabase
            .from('notifications')
            .update({ data: updatedData })
            .eq('id', transaction.id);

        if (updErr) {
            throw new Error(updErr.message || 'Failed to revert point deduction.');
        }

        const refreshed = await fetchFallbackNotificationsLedger({
            employeeId: transaction.employee_id,
            monthKey,
        });
        const summary = computeMonthlyPointsSummary(refreshed, 0, monthKey);
        remainingPoints = summary.currentPoints;
        updatedTx = { ...transaction, is_reverted: true, revert_reason: cleanRevertReason };
    }

    invalidatePointsCache(transaction.employee_id, monthKey);

    if (targetEmployee?.id) {
        const restoredPts = Math.abs(Number(transaction.points_delta) || 0);
        const ruleLabel = POINT_RULES[transaction.rule_code]?.label || transaction.rule_code;
        await dispatchPointAlertNotification({
            recipientUserId: targetEmployee.id,
            recipientEmployeeId: targetEmployee.employee_id || null,
            senderUserId: actorUser.id,
            senderEmployeeId: actorUser.employee_id || null,
            title: `Points Restored (+${restoredPts} pts)`,
            message: `Previous deduction (${ruleLabel}) was reverted by ${actorUser.name || 'Admin'}. Updated ${formatMonthLabel(monthKey)} balance: ${remainingPoints} / ${BASE_MONTHLY_POINTS}.`,
            data: {
                category: 'POINTS_RESTORE_ALERT',
                screen: '/profile',
                monthKey,
                ruleCode: transaction.rule_code,
                remainingPoints,
                reverted: true,
            },
            priority: 'normal',
        });
    }

    return {
        transaction: updatedTx,
        remainingPoints,
        monthKey,
    };
}

/**
 * Send monthly 100-point start alerts to all active Employees and Admins
 * whose monthly allotment hasn't been initialized yet for `monthKey`.
 */
export async function broadcastMonthlyPointsStartAlert(actorUser, employees = [], monthKey = getMonthKey()) {
    if (!actorUser || (actorUser.role || '').toLowerCase() !== 'admin') {
        throw new Error('Only Administrators can broadcast monthly point alerts.');
    }
    if (!Array.isArray(employees) || employees.length === 0) {
        return { notifiedCount: 0, totalCount: 0 };
    }

    const overview = await fetchAllMonthlyPointsOverview({ monthKey, forceRefresh: true });
    if (overview.migrationMissing) {
        throw new Error('Please execute migration 018_discipline_points.sql in Supabase SQL Editor first.');
    }

    const monthLabel = formatMonthLabel(monthKey);
    let notifiedCount = 0;

    for (const emp of employees) {
        if (!emp?.id) continue;
        // Skip if a deduction or monthly baseline already exists? Check via upsert allotment row first
        const empTx = overview.byEmployeeId[emp.id] || [];
        const hasAllotment = empTx.some((t) => t.rule_code === 'MONTHLY_ALLOTMENT' && !t.is_reverted);
        if (!hasAllotment) {
            let newlyAllotted = false;
            let pts = BASE_MONTHLY_POINTS;

            if (!pointsTableUnavailable) {
                const { data, error: rpcErr } = await supabase.rpc('rpc_ensure_monthly_points', {
                    p_employee_id: emp.id,
                    p_month_key: monthKey,
                });
                if (rpcErr && isMissingMigrationError(rpcErr)) {
                    markPointsTableUnavailable();
                } else if (data?.newly_allotted) {
                    newlyAllotted = true;
                    pts = Number(data?.current_points ?? BASE_MONTHLY_POINTS);
                }
            }

            if (pointsTableUnavailable) {
                const fallbackAllot = await ensureMonthlyPointsAllotted(emp, monthKey);
                if (fallbackAllot?.newlyAllotted) {
                    newlyAllotted = true;
                    pts = Number(fallbackAllot?.currentPoints ?? BASE_MONTHLY_POINTS);
                }
            }

            if (newlyAllotted) {
                await dispatchPointAlertNotification({
                    recipientUserId: emp.id,
                    recipientEmployeeId: emp.employee_id || null,
                    senderUserId: actorUser.id,
                    senderEmployeeId: actorUser.employee_id || null,
                    title: 'Monthly 100 Points Allotted 🎯',
                    message: `${monthLabel} has started! You have been allotted 100 / 100 discipline points (Current score: ${pts}/100).`,
                    data: {
                        screen: '/profile',
                        monthKey,
                        ruleCode: 'MONTHLY_ALLOTMENT',
                        currentPoints: pts,
                    },
                    priority: 'normal',
                });
                notifiedCount += 1;
            }
        }
    }

    invalidatePointsCache(null, monthKey);
    return { notifiedCount, totalCount: employees.length };
}
