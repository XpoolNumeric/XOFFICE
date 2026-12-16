import { supabase } from '../lib/supabase';
import { formatLocalDate, parseLocalDate } from '../utils/dateUtils';
import {
    DEFAULT_OFFICE_SETTINGS,
    getQuarterInfo,
    calculateExpectedWorkingDays,
    calculateConsistency,
    calculateDailyHours,
    calculatePunctuality
} from '../utils/performanceCalculations';

/**
 * Service to fetch and calculate live performance statistics from Supabase
 * for any employee across a configurable reporting period.
 * Strictly calculates from live DB rows with zero mock data.
 */
export async function getEmployeePerformance(employeeId, options = {}) {
    if (!employeeId) {
        throw new Error('Employee ID is required to calculate performance');
    }

    const {
        period = 'quarter', // 'quarter' | 'month' | 'all' | 'custom'
        customStartDate,
        customEndDate,
        targetDate = new Date(),
        settings = DEFAULT_OFFICE_SETTINGS
    } = options;

    const quarterInfo = getQuarterInfo(targetDate);
    let startDate = null;
    let endDate = null;
    let periodLabel = quarterInfo.quarterLabel;

    if (period === 'quarter') {
        startDate = quarterInfo.startDate;
        endDate = quarterInfo.endDate;
        periodLabel = quarterInfo.quarterLabel;
    } else if (period === 'month') {
        const d = new Date(targetDate);
        const y = d.getFullYear();
        const m = d.getMonth();
        startDate = `${y}-${String(m + 1).padStart(2, '0')}-01`;
        const lastDay = new Date(y, m + 1, 0).getDate();
        endDate = `${y}-${String(m + 1).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
        periodLabel = d.toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
    } else if (period === 'custom' && customStartDate && customEndDate) {
        startDate = customStartDate;
        endDate = customEndDate;
        periodLabel = `${customStartDate} - ${customEndDate}`;
    } else if (period === 'all') {
        startDate = null;
        endDate = null;
        periodLabel = 'All Time';
    }

    // 1. Fetch attendance records from Supabase
    let attQuery = supabase
        .from('attendance')
        .select('*')
        .eq('employee_id', employeeId)
        .order('date', { ascending: false });

    if (startDate) {
        attQuery = attQuery.gte('date', startDate);
    }
    if (endDate) {
        attQuery = attQuery.lte('date', endDate);
    }

    const { data: attendanceData, error: attError } = await attQuery;
    if (attError) {
        console.error('Failed to query employee attendance:', attError);
        throw attError;
    }

    const attendanceRecords = attendanceData || [];

    // 2. Fetch approved leaves to deduct from expected working days
    let leavesQuery = supabase
        .from('leaves')
        .select('*')
        .eq('employee_id', employeeId)
        .eq('status', 'approved');

    if (startDate) {
        leavesQuery = leavesQuery.gte('end_date', startDate);
    }
    if (endDate) {
        leavesQuery = leavesQuery.lte('start_date', endDate);
    }

    const { data: leavesData, error: leavesError } = await leavesQuery;
    if (leavesError && leavesError.code !== 'PGRST116') {
        console.warn('Could not fetch leaves data:', leavesError);
    }

    // Build set of approved leave dates
    const approvedLeaveDates = new Set();
    (leavesData || []).forEach(leave => {
        const s = parseLocalDate(leave.start_date);
        const e = parseLocalDate(leave.end_date || leave.start_date);
        const curr = new Date(s);
        while (curr <= e) {
            approvedLeaveDates.add(formatLocalDate(curr));
            curr.setDate(curr.getDate() + 1);
        }
    });

    // 3. Compute Expected Days
    const effectiveStart = startDate || (attendanceRecords.length > 0 ? attendanceRecords[attendanceRecords.length - 1].date : formatLocalDate());
    const effectiveEnd = endDate || formatLocalDate();
    const expectedDays = calculateExpectedWorkingDays(effectiveStart, effectiveEnd, approvedLeaveDates);

    // 4. Compute Present Days
    const uniquePresentDates = new Set(
        attendanceRecords
            .filter(r => r.status !== 'absent' && (r.date || r.check_in_time))
            .map(r => r.date || r.check_in_time.split('T')[0])
    );
    const presentDays = uniquePresentDates.size;

    // 5. Run Pure Calculations
    const consistency = calculateConsistency(presentDays, expectedDays, settings.attendanceThreshold);
    const dailyHours = calculateDailyHours(attendanceRecords, settings.dailyHoursTarget);
    const punctuality = calculatePunctuality(attendanceRecords, settings.punctualityTarget, settings.graceMinutes);

    return {
        employeeId,
        periodLabel,
        startDate,
        endDate,
        hasData: attendanceRecords.length > 0,
        consistency,
        dailyHours,
        punctuality,
        raw: {
            expectedDays,
            presentDays,
            totalHours: dailyHours.totalHours || 0,
            recordsCount: attendanceRecords.length,
            incompleteShiftsCount: dailyHours.incompleteShiftsCount || 0
        }
    };
}
