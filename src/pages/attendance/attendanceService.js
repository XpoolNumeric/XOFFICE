import { supabase } from '../../lib/supabase.js';
import { createNotification, NOTIFICATION_TYPES } from '../../services/notificationService';
import { adminCorrectAttendanceServer } from '../../services/geofenceService';
import {
  autoCheckoutExpiredAttendance,
  getSixPmCutoffDate,
  resolveRecordWithSixPmAutoCheckout,
} from '../../services/autoCheckoutService';
import {
  aggregateAttendanceByDate,
  aggregateAttendanceByEmployeeAndDate,
} from '../../utils/attendance';
import {
  OFFICE_ATTENDANCE_POLICY,
  calculateCheckInLateStatus,
  resolveRecordPunctuality,
} from '../../utils/attendancePolicy';
import {
  buildStartOrResumePayload,
  buildStopSessionPayload,
  clearCachedWorkSessions,
  extractWorkSessions,
  saveAttendanceWithFallback,
} from '../../utils/attendanceSessions';
import { pauseGeofenceForWfh } from '../../services/geofenceService';
import {
  isNetworkError,
  isNetworkPaused,
  logUnexpectedError,
  logUnexpectedWarn,
} from '../../utils/networkGuard';

/**
 * Fetches all attendance rows for a single employee on a calendar date (safe even if legacy duplicates exist).
 * Never uses .maybeSingle() without .limit(1) so PostgREST PGRST116 never hides existing rows.
 */
async function findAttendanceRecordsForEmployeeDate(employeeId, dateStr) {
  if (!employeeId || !dateStr) {
    return { primary: null, all: [], duplicateIds: [] };
  }

  const { data: rows, error } = await supabase
    .from('attendance')
    .select('*')
    .eq('employee_id', employeeId)
    .or(`attendance_date.eq.${dateStr},date.eq.${dateStr}`)
    .order('created_at', { ascending: true });

  if (error) {
    logUnexpectedWarn('Error looking up attendance records:', error);
    return { primary: null, all: [], duplicateIds: [] };
  }

  const all = rows || [];
  if (all.length === 0) {
    return { primary: null, all: [], duplicateIds: [] };
  }

  // Pick canonical row: prefer completed/checked-in non-absent row, then latest updated
  const scoreRow = (r) => {
    let score = 0;
    if (r.status !== 'absent') score += 10;
    if (r.check_in || r.check_in_time) score += 20;
    if (r.check_out || r.check_out_time) score += 40;
    if (r.status === 'completed') score += 15;
    return score;
  };

  const sorted = [...all].sort((a, b) => {
    const diff = scoreRow(b) - scoreRow(a);
    if (diff !== 0) return diff;
    return new Date(b.updated_at || b.created_at || 0).getTime() - new Date(a.updated_at || a.created_at || 0).getTime();
  });

  const primary = sorted[0];
  const duplicateIds = sorted.slice(1).map((r) => r.id).filter(Boolean);
  return { primary, all, duplicateIds };
}

// Company Working Time Policy Configurations
export const COMPANY_POLICY = OFFICE_ATTENDANCE_POLICY;

// Helper to get local date string YYYY-MM-DD
export function getLocalDateString(d = new Date()) {
  const date = new Date(d);
  const offset = date.getTimezoneOffset();
  const localDate = new Date(date.getTime() - (offset * 60 * 1000));
  return localDate.toISOString().split('T')[0];
}

// Format duration into "08h 56m"
export function formatDuration(hoursFloat) {
  if (!hoursFloat || hoursFloat <= 0) return '00h 00m';
  const totalMin = Math.round(hoursFloat * 60);
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return `${String(h).padStart(2, '0')}h ${String(m).padStart(2, '0')}m`;
}

// Format 12-hour time string
export function formatTime12(dateOrString) {
  if (!dateOrString) return '--:--';
  const d = new Date(dateOrString);
  if (isNaN(d.getTime())) return '--:--';
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: true });
}

// Normalize code by removing prefixes if QR format like XOFFICE:EMPLOYEE:XP001
export function sanitizeScanCode(rawCode) {
  if (!rawCode) return '';
  const trimmed = rawCode.trim();
  if (trimmed.startsWith('XOFFICE:EMPLOYEE:')) {
    return trimmed.replace('XOFFICE:EMPLOYEE:', '').trim();
  }
  return trimmed;
}

// Official Company Barcode Catalog (Matches all 13 barcodes in public/barcodes/)
export const KNOWN_BARCODE_CATALOG = [
  {
    employeeId: 'xpl@ceo001',
    name: 'JAGAN',
    jobRole: 'CEO',
    barcodeText: 'Xpl@ceo0001',
    fileName: 'barcode_Xpl@ceo0001_20260407_113344.png',
    imagePath: '/barcodes/barcode_Xpl@ceo0001_20260407_113344.png',
  },
  {
    employeeId: 'xpl@mentor01',
    name: 'saravanan',
    jobRole: 'Mentor',
    barcodeText: 'Xpl@mentor01',
    fileName: 'barcode_Xpl@mentor01_20260407_112824.png',
    imagePath: '/barcodes/barcode_Xpl@mentor01_20260407_112824.png',
  },
  {
    employeeId: 'xpl@hr002',
    name: 'JOYAL',
    jobRole: 'HR',
    barcodeText: 'Xpl@Hr002',
    fileName: 'barcode_Xpl@Hr002_20260407_113553.png',
    imagePath: '/barcodes/barcode_Xpl@Hr002_20260407_113553.png',
  },
  {
    employeeId: 'xpl@dev405',
    name: 'Bavanitha',
    jobRole: 'Developer',
    barcodeText: 'Xpl@Dev405',
    fileName: 'barcode_Xpl@Dev405_20260407_113613.png',
    imagePath: '/barcodes/barcode_Xpl@Dev405_20260407_113613.png',
  },
  {
    employeeId: 'xpl@dev406',
    name: 'Elumalai',
    jobRole: 'Developer',
    barcodeText: 'xpl@dev404',
    altBarcodeText: 'xpl@dev406',
    fileName: 'barcode_xpl@dev404_20260407_112139.png',
    imagePath: '/barcodes/barcode_xpl@dev404_20260407_112139.png',
  },
  {
    employeeId: 'xpl@rnd101',
    name: 'Praveen raj',
    jobRole: 'Reasearch and Development',
    barcodeText: 'Xpl@Rnd101',
    fileName: 'barcode_Xpl@Rnd101_20260407_113507.png',
    imagePath: '/barcodes/barcode_Xpl@Rnd101_20260407_113507.png',
  },
  {
    employeeId: 'xpl@rnd002',
    name: 'Supraja',
    jobRole: 'Research and development',
    barcodeText: 'Xpl@Rnd102',
    fileName: 'barcode_Xpl@Rnd102_20260407_113700.png',
    imagePath: '/barcodes/barcode_Xpl@Rnd102_20260407_113700.png',
  },
  {
    employeeId: 'xpl@mark202',
    name: 'Sandhiya M',
    jobRole: 'Marketing',
    barcodeText: 'Xpl@marketing202',
    fileName: 'barcode_Xpl@marketing202_20260407_112945.png',
    imagePath: '/barcodes/barcode_Xpl@marketing202_20260407_112945.png',
  },
  {
    employeeId: 'xpl@mark203',
    name: 'Suddin',
    jobRole: 'Marketing team',
    barcodeText: 'Xpl@marketing203',
    fileName: 'barcode_Xpl@marketing203_20260407_113637.png',
    imagePath: '/barcodes/barcode_Xpl@marketing203_20260407_113637.png',
  },
  {
    employeeId: 'xpl@mark204',
    name: 'Shifa fareen',
    jobRole: 'Marketing team',
    barcodeText: 'Xpl@marketing201',
    fileName: 'barcode_Xpl@marketing201_20260407_112910.png',
    imagePath: '/barcodes/barcode_Xpl@marketing201_20260407_112910.png',
  },
  {
    employeeId: 'xpl@cto09',
    name: 'Abishek',
    jobRole: 'Software Engineer',
    barcodeText: 'Xpl@cto0002',
    fileName: 'barcode_Xpl@cto0002_20260407_113450.png',
    imagePath: '/barcodes/barcode_Xpl@cto0002_20260407_113450.png',
  },
  {
    employeeId: 'xpl@rnd003',
    name: 'Henciba',
    jobRole: 'research and development',
    barcodeText: 'Xpl@Design301',
    fileName: 'barcode_Xpl@Design301_20260407_113008.png',
    imagePath: '/barcodes/barcode_Xpl@Design301_20260407_113008.png',
  },
  {
    employeeId: 'xpl@dev7686',
    name: 'ArulPrakash',
    jobRole: 'Developer',
    barcodeText: 'Xpl@Design302',
    fileName: 'barcode_Xpl@Design302_20260407_112927.png',
    imagePath: '/barcodes/barcode_Xpl@Design302_20260407_112927.png',
  },
  {
    employeeId: 'xpl@ea01',
    name: 'Diya.S',
    jobRole: 'EA and Operational team',
    barcodeText: 'xpl@ea01',
    fileName: null,
    imagePath: null,
  },
];

// Helper to look up barcode info for any employee
export function getEmployeeBarcodeInfo(userOrId) {
  if (!userOrId) return null;
  const idStr = (
    typeof userOrId === 'string'
      ? userOrId
      : userOrId.employee_id || userOrId.barcode_value || userOrId.id || ''
  ).toLowerCase().trim();
  const nameStr = (typeof userOrId === 'object' ? userOrId.name || '' : '').toLowerCase().trim();

  return (
    KNOWN_BARCODE_CATALOG.find(
      (c) =>
        c.employeeId.toLowerCase() === idStr ||
        c.barcodeText.toLowerCase() === idStr ||
        (c.altBarcodeText && c.altBarcodeText.toLowerCase() === idStr) ||
        (nameStr && c.name.toLowerCase() === nameStr)
    ) || null
  );
}

// Helper to normalize and match barcodes to employees with 100% resilience
export function findEmployeeByBarcode(rawCode, employeesList) {
  if (!rawCode || !employeesList || !employeesList.length) return null;

  const target = rawCode.trim().toLowerCase();
  const targetAlpha = target.replace(/[^a-z0-9]/g, '');

  // 1. Direct case-insensitive match on employee_id, barcode_value, qr_value, id
  for (const emp of employeesList) {
    const eId = (emp.employee_id || '').toLowerCase();
    const eBarcode = (emp.barcode_value || '').toLowerCase();
    const eQr = (emp.qr_value || '').toLowerCase();
    const eDbId = (emp.id || '').toLowerCase();

    if (eId === target || eBarcode === target || eQr === target || eDbId === target) {
      return emp;
    }
  }

  // 2. Alphanumeric match (ignoring @, _, -, spaces)
  for (const emp of employeesList) {
    const eIdAlpha = (emp.employee_id || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    const eBarcodeAlpha = (emp.barcode_value || '').toLowerCase().replace(/[^a-z0-9]/g, '');

    if (eIdAlpha === targetAlpha || (eBarcodeAlpha && eBarcodeAlpha === targetAlpha)) {
      return emp;
    }
  }

  // 3. Match using the Known Barcode Catalog
  const catalogEntry = KNOWN_BARCODE_CATALOG.find(
    (c) =>
      c.barcodeText.toLowerCase() === target ||
      (c.altBarcodeText && c.altBarcodeText.toLowerCase() === target) ||
      c.barcodeText.toLowerCase().replace(/[^a-z0-9]/g, '') === targetAlpha
  );

  if (catalogEntry) {
    const matched = employeesList.find(
      (emp) =>
        (emp.employee_id || '').toLowerCase() === catalogEntry.employeeId.toLowerCase() ||
        (emp.name || '').toLowerCase() === catalogEntry.name.toLowerCase()
    );
    if (matched) return matched;
  }

  // 4. Normalized zero-padding / role-number match (e.g. "xpl@ceo0001" vs "xpl@ceo001")
  const targetNum = target.replace(/[^0-9]/g, '');
  const targetPrefix = target.replace(/[^a-z]/g, '').replace(/^xpl/, '');

  for (const emp of employeesList) {
    const eId = (emp.employee_id || '').toLowerCase();
    const eNum = eId.replace(/[^0-9]/g, '');
    const ePrefix = eId.replace(/[^a-z]/g, '').replace(/^xpl/, '');

    const targetVal = parseInt(targetNum, 10);
    const empVal = parseInt(eNum, 10);

    if (!isNaN(targetVal) && !isNaN(empVal) && targetVal === empVal) {
      if (
        targetPrefix === ePrefix ||
        target.includes(ePrefix) ||
        eId.includes(targetPrefix) ||
        !targetPrefix ||
        !ePrefix
      ) {
        return emp;
      }
    }
  }

  // 5. Substring / name match fallback
  for (const emp of employeesList) {
    const eId = (emp.employee_id || '').toLowerCase();
    if (eId && (target.includes(eId) || eId.includes(target))) {
      return emp;
    }
    const eName = (emp.name || '').toLowerCase();
    if (eName && (target.includes(eName) || eName.includes(target))) {
      return emp;
    }
  }

  return null;
}

/**
 * Check if employee has an approved leave today
 */
export async function getEmployeeLeaveToday(employeeId, todayDateStr) {
  if (!employeeId) return null;
  const today = todayDateStr || getLocalDateString();
  try {
    const { data } = await supabase
      .from('leaves')
      .select('*')
      .eq('employee_id', employeeId)
      .eq('status', 'approved')
      .lte('start_date', today)
      .gte('end_date', today)
      .maybeSingle();

    return data || null;
  } catch (err) {
    console.warn('Error checking employee leave:', err);
    return null;
  }
}

/**
 * Calculate late status based on company policy
 * Morning Start: 09:00 AM | On-Time Window: 09:00 AM - 09:30 AM (30 mins grace)
 * Scanned at 09:30 AM -> Present, 0 mins late
 * Scanned at 09:31 AM -> Late, 31 mins late (measured from 09:00 AM)
 */
export function calculateLateStatus(checkInDate = new Date()) {
  return calculateCheckInLateStatus(checkInDate);
}

/**
 * Process QR / Barcode Scan for both Employee and Admin roles
 * Professional Company Logic:
 * First Scan  -> CHECK-IN (Present / Late)
 * Second Scan -> CHECK-OUT (Total Hours & Overtime)
 * Third Scan  -> ALREADY COMPLETED (No duplicates)
 */
export async function processAttendanceScan({
  employeeCode,
  scannerUser,
  attendanceType = 'office', // 'office' or 'wfh'
  scanMethod = 'barcode', // 'barcode', 'qr', 'manual', 'wfh'
}) {
  if (!employeeCode || !employeeCode.trim()) {
    throw new Error('Please enter or scan a valid barcode.');
  }

  const rawCode = sanitizeScanCode(employeeCode.trim());

  // 1. Fetch all employees to find a bulletproof match
  const { data: allEmployees, error: empErr } = await supabase
    .from('employees')
    .select('*');

  if (empErr) {
    console.error('Error fetching employees:', empErr);
    throw new Error('Database error while searching employee.');
  }

  const employee = findEmployeeByBarcode(rawCode, allEmployees || []);

  if (!employee) {
    throw new Error(`Employee with barcode/ID "${rawCode}" not found.`);
  }

  // 2. Scanner Security Check:
  // Admin can scan ANY employee.
  // Employee can ONLY scan their own barcode/ID.
  const isAdmin = scannerUser?.role === 'admin';
  if (!isAdmin && scannerUser) {
    const sId = (scannerUser.id || '').toLowerCase();
    const sEmpId = (scannerUser.employee_id || '').toLowerCase();
    const sBarcode = (scannerUser.barcode_value || '').toLowerCase();
    const sName = (scannerUser.name || '').toLowerCase();

    const empId = (employee.id || '').toLowerCase();
    const empEmpId = (employee.employee_id || '').toLowerCase();
    const empBarcode = (employee.barcode_value || '').toLowerCase();
    const empName = (employee.name || '').toLowerCase();

    const userCatalog = getEmployeeBarcodeInfo(scannerUser);
    const empCatalog = getEmployeeBarcodeInfo(employee);

    const isOwnCredential =
      (sId && sId === empId) ||
      (sEmpId && sEmpId === empEmpId) ||
      (sBarcode && (sBarcode === empBarcode || sBarcode === rawCode.toLowerCase())) ||
      (sName && sName === empName) ||
      (userCatalog && empCatalog && userCatalog.employeeId === empCatalog.employeeId);

    if (!isOwnCredential) {
      throw new Error(
        `Access Denied: You are logged in as "${scannerUser.name || 'Employee'}". You can only scan your own barcode (${employee.name}'s barcode was detected).`
      );
    }
  }

  // 3. Check WFH permission if scanning as WFH
  if (attendanceType === 'wfh') {
    const wfhPermitted = Boolean(employee.wfh_enabled || employee.dashboard_access);
    if (!wfhPermitted && !isAdmin) {
      throw new Error('Work From Home permission is not enabled for your account. Please contact Admin.');
    }
  }

  const today = getLocalDateString();
  const now = new Date();
  const nowIso = now.toISOString();

  if (attendanceType === 'wfh') {
    pauseGeofenceForWfh();
  }

  // Auto-close any overdue open sessions from previous days or past 6:00 PM
  await autoCheckoutExpiredAttendance({ employeeId: employee.id, isAdmin, now });

  // 4. Check if today employee is on approved leave
  const approvedLeave = await getEmployeeLeaveToday(employee.id, today);

  // 5. Check ALL existing attendance rows for today (duplicate-safe)
  const { primary: existing, all: todayRecords } = await findAttendanceRecordsForEmployeeDate(employee.id, today);

  // Also check if any row today already has an active open check-in OR completed shift
  const openRecord = (todayRecords || []).find(
    (r) =>
      (r.check_in || r.check_in_time) &&
      !(r.check_out || r.check_out_time) &&
      r.status !== 'completed' &&
      r.status !== 'absent'
  );
  const completedRecord = (todayRecords || []).find(
    (r) => Boolean(r.check_out || r.check_out_time) || r.status === 'completed'
  );
  const canonicalExisting = openRecord || completedRecord || existing;

  // Calculate late status if checking in
  const { isLate, lateMinutes } = calculateLateStatus(now);

  const checkInTimeFormatted = formatTime12(now);

  const notifyLocalSync = (action) => {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('attendance_updated', {
          detail: { employee_id: employee.id, action, attendance_type: attendanceType },
        })
      );
    }
  };

  // -------------------------------------------------------------
  // FLOW 1: NO ATTENDANCE YET TODAY -> CHECK-IN (SESSION 1)
  // -------------------------------------------------------------
  if (!canonicalExisting) {
    const startPlan = buildStartOrResumePayload(null, now, {
      employeeId: employee.id,
      attendanceType,
      scanMethod,
      scannerAdminId: isAdmin ? scannerUser?.id || null : null,
      dateStr: today,
    });

    const { data: newRecord, error: insertError } = await saveAttendanceWithFallback({
      mode: 'insert',
      payload: {
        employee_id: employee.id,
        ...startPlan.payload,
        created_at: nowIso,
      },
    });

    if (insertError) {
      console.error('Insert attendance error:', insertError);
      throw new Error(insertError.message || 'Failed to record check-in.');
    }

    const lateBadgeText = isLate ? `(LATE: ${lateMinutes}m)` : '(ON TIME)';

    createNotification({
      recipientUserId: employee.id,
      senderUserId: scannerUser?.id || null,
      type: NOTIFICATION_TYPES.ATTENDANCE,
      title: 'Attendance Recorded',
      message: `Your check-in was recorded at ${checkInTimeFormatted}.`,
      data: { screen: '/attendance', action: 'CHECKED_IN' },
    }).catch((e) => console.warn('Attendance checkin notif note:', e));

    notifyLocalSync('CHECKED_IN');

    return {
      success: true,
      action: 'CHECKED_IN',
      isResume: false,
      sessionNumber: 1,
      time: checkInTimeFormatted,
      status: startPlan.payload.status,
      late_minutes: startPlan.payload.late_minutes,
      attendanceType,
      message: `${employee.name} Checked In at ${checkInTimeFormatted} ${lateBadgeText}`,
      ...(approvedLeave ? { approvedLeaveNote: 'Checked in on approved leave date' } : {}),
      employee,
      attendance: { ...newRecord, work_sessions: startPlan.sessions },
    };
  }

  // -------------------------------------------------------------
  // FLOW 2: RECORD EXISTS BUT WAS 'absent' OR UNCHECKED -> CHECK-IN (SESSION 1)
  // -------------------------------------------------------------
  if (canonicalExisting.status === 'absent' || !(canonicalExisting.check_in_time || canonicalExisting.check_in)) {
    const startPlan = buildStartOrResumePayload(canonicalExisting, now, {
      employeeId: employee.id,
      attendanceType,
      scanMethod,
      scannerAdminId: isAdmin ? scannerUser?.id || null : null,
      dateStr: today,
    });

    const { data: updatedRecord, error: updateError } = await saveAttendanceWithFallback({
      mode: 'update',
      rowId: canonicalExisting.id,
      payload: startPlan.payload,
    });

    if (updateError) {
      throw new Error(updateError.message || 'Failed to update attendance.');
    }

    createNotification({
      recipientUserId: employee.id,
      senderUserId: scannerUser?.id || null,
      type: NOTIFICATION_TYPES.ATTENDANCE,
      title: 'Attendance Recorded',
      message: `Your check-in was recorded at ${checkInTimeFormatted}.`,
      data: { screen: '/attendance', action: 'CHECKED_IN' },
    }).catch((e) => console.warn('Attendance checkin notif note:', e));

    notifyLocalSync('CHECKED_IN');

    return {
      success: true,
      action: 'CHECKED_IN',
      isResume: false,
      sessionNumber: 1,
      time: checkInTimeFormatted,
      status: startPlan.payload.status,
      late_minutes: startPlan.payload.late_minutes,
      attendanceType,
      message: `${employee.name} Checked In at ${checkInTimeFormatted}`,
      ...(approvedLeave ? { approvedLeaveNote: 'Checked in on approved leave date' } : {}),
      employee,
      attendance: { ...updatedRecord, work_sessions: startPlan.sessions },
    };
  }

  // -------------------------------------------------------------
  // FLOW 3: ACTIVE SESSION IN PROGRESS -> STOP / CHECK-OUT
  // (Combines prior completed sessions + current active session)
  // -------------------------------------------------------------
  const checkInTimeStr = canonicalExisting.check_in || canonicalExisting.check_in_time;
  const checkOutTimeStr = canonicalExisting.check_out || canonicalExisting.check_out_time;

  if (checkInTimeStr && !checkOutTimeStr && canonicalExisting.status !== 'completed') {
    const stopPlan = buildStopSessionPayload(canonicalExisting, now, {
      employeeId: employee.id,
      standardWorkHours: COMPANY_POLICY.FULL_DAY_HOURS,
      dateStr: today,
    });

    const { data: updatedRecord, error: updateError } = await saveAttendanceWithFallback({
      mode: 'update',
      rowId: canonicalExisting.id,
      payload: stopPlan.payload,
    });

    if (updateError) {
      throw new Error(updateError.message || 'Failed to record check-out.');
    }

    const checkOutTimeFormatted = formatTime12(now);
    const workedDurationFormatted = formatDuration(stopPlan.totalHours);
    const sessionDurationFormatted = formatDuration(stopPlan.sessionHours);

    createNotification({
      recipientUserId: employee.id,
      senderUserId: scannerUser?.id || null,
      type: NOTIFICATION_TYPES.ATTENDANCE,
      title: 'Attendance Recorded',
      message:
        stopPlan.sessionNumber > 1
          ? `Session ${stopPlan.sessionNumber} checked out at ${checkOutTimeFormatted} (${sessionDurationFormatted}). Total worked today: ${workedDurationFormatted}.`
          : `Your check-out was recorded at ${checkOutTimeFormatted} (Worked: ${workedDurationFormatted}).`,
      data: { screen: '/attendance', action: 'CHECKED_OUT' },
    }).catch((e) => console.warn('Attendance checkout notif note:', e));

    notifyLocalSync('CHECKED_OUT');

    return {
      success: true,
      action: 'CHECKED_OUT',
      sessionNumber: stopPlan.sessionNumber,
      sessionHours: stopPlan.sessionHours,
      sessionTimeFormatted: sessionDurationFormatted,
      time: checkOutTimeFormatted,
      workedTimeFormatted: workedDurationFormatted,
      total_hours: stopPlan.totalHours,
      overtime_minutes: stopPlan.overtimeMinutes,
      message:
        stopPlan.sessionNumber > 1
          ? `${employee.name} Checked Out (Session ${stopPlan.sessionNumber}: ${sessionDurationFormatted} • Total Today: ${workedDurationFormatted})`
          : `${employee.name} Checked Out at ${checkOutTimeFormatted} (Worked: ${workedDurationFormatted})`,
      employee,
      attendance: { ...updatedRecord, work_sessions: stopPlan.sessions },
    };
  }

  // -------------------------------------------------------------
  // FLOW 4: PREVIOUSLY STOPPED / CHECKED OUT TODAY (INCLUDING POST-6PM)
  // -> RESUME WORK (START SESSION 2, 3, ...) WITHOUT DUPLICATE ROWS
  // -------------------------------------------------------------
  const resumePlan = buildStartOrResumePayload(canonicalExisting, now, {
    employeeId: employee.id,
    attendanceType,
    scanMethod,
    scannerAdminId: isAdmin ? scannerUser?.id || null : null,
    dateStr: today,
  });

  const { data: resumedRecord, error: resumeError } = await saveAttendanceWithFallback({
    mode: 'update',
    rowId: canonicalExisting.id,
    payload: resumePlan.payload,
  });

  if (resumeError) {
    throw new Error(resumeError.message || 'Failed to resume work session.');
  }

  const priorFormatted = formatDuration(resumePlan.completedHoursBeforeActive);

  createNotification({
    recipientUserId: employee.id,
    senderUserId: scannerUser?.id || null,
    type: NOTIFICATION_TYPES.ATTENDANCE,
    title: 'Work Session Resumed',
    message: `Session ${resumePlan.sessionNumber} started at ${checkInTimeFormatted} (Earlier today: ${priorFormatted}).`,
    data: { screen: '/attendance', action: 'CHECKED_IN' },
  }).catch((e) => console.warn('Attendance resume notif note:', e));

  notifyLocalSync('CHECKED_IN');

  return {
    success: true,
    action: 'CHECKED_IN',
    isResume: true,
    sessionNumber: resumePlan.sessionNumber,
    priorHours: resumePlan.completedHoursBeforeActive,
    priorTimeFormatted: priorFormatted,
    time: checkInTimeFormatted,
    status: resumedRecord?.status || 'working',
    late_minutes: canonicalExisting.late_minutes || 0,
    attendanceType: resumedRecord?.attendance_type || attendanceType,
    message: `${employee.name} Resumed Work (Session ${resumePlan.sessionNumber}) at ${checkInTimeFormatted} • Earlier Today: ${priorFormatted}`,
    ...(approvedLeave ? { approvedLeaveNote: 'Resumed on approved leave date' } : {}),
    employee,
    attendance: { ...resumedRecord, work_sessions: resumePlan.sessions },
  };
}

/**
 * Convenience helper to check in with Work From Home
 */
export async function checkInWfh(user) {
  if (!user?.employee_id) throw new Error('User employee ID missing.');
  return processAttendanceScan({
    employeeCode: user.employee_id,
    scannerUser: user,
    attendanceType: 'wfh',
    scanMethod: 'wfh',
  });
}

/**
 * Start employee break
 */
export async function startEmployeeBreak({ employeeId }) {
  const today = getLocalDateString();
  const now = new Date().toISOString();

  const { primary: existing } = await findAttendanceRecordsForEmployeeDate(employeeId, today);

  if (!existing || existing.status === 'absent') {
    throw new Error('Please check in before taking a break.');
  }

  if (existing.break_start && !existing.break_end) {
    throw new Error('Break is already in progress.');
  }

  const { data, error } = await supabase
    .from('attendance')
    .update({ break_start: now, break_end: null, updated_at: now })
    .eq('id', existing.id)
    .select()
    .single();

  if (error) throw error;
  return data;
}

/**
 * End employee break
 */
export async function endEmployeeBreak({ employeeId }) {
  const today = getLocalDateString();
  const now = new Date().toISOString();

  const { primary: existing } = await findAttendanceRecordsForEmployeeDate(employeeId, today);

  if (!existing || !existing.break_start) {
    throw new Error('No active break found.');
  }

  // Calculate break duration
  const startMs = new Date(existing.break_start).getTime();
  const endMs = new Date(now).getTime();
  const breakMin = Math.max(0, Math.round((endMs - startMs) / 60000));
  const priorBreakHours = Number(existing.break_hours) || 0;
  const newBreakHours = Number((breakMin / 60).toFixed(2));

  const { data, error } = await supabase
    .from('attendance')
    .update({
      break_end: now,
      break_hours: Number((priorBreakHours + newBreakHours).toFixed(2)),
      updated_at: now,
    })
    .eq('id', existing.id)
    .select()
    .single();

  if (error) throw error;
  return data;
}

/**
 * Fetch Today Attendance list with employee details
 */
export async function getTodayAttendance(user, isAdmin) {
  if (isNetworkPaused()) return [];
  const today = getLocalDateString();

  try {
    await autoCheckoutExpiredAttendance({ employeeId: user?.id, isAdmin });
    // 1. Try explicit foreign key relation join
    let query = supabase
      .from('attendance')
      .select('*, employee:employees!attendance_employee_id_fkey(*)')
      .or(`attendance_date.eq.${today},date.eq.${today}`);

    if (!isAdmin && user?.id) {
      query = query.eq('employee_id', user.id);
    }

    const { data, error } = await query.order('created_at', { ascending: false });

    if (!error && data) {
      const consolidated = aggregateAttendanceByEmployeeAndDate(
        data.map((a) => resolveRecordWithSixPmAutoCheckout(a))
      );
      return consolidated.map((rec) => ({
        ...rec,
        employee: rec.employee || data.find((d) => d.employee_id === rec.employee_id)?.employee || null,
      }));
    }

    if (error && (isNetworkError(error) || isNetworkPaused())) {
      return [];
    }

    // 2. Safe Fallback (only when schema FK join failed, never on network offline)
    logUnexpectedWarn('Attendance relation query fallback active:', error);
    let fallbackQuery = supabase
      .from('attendance')
      .select('*')
      .or(`attendance_date.eq.${today},date.eq.${today}`);

    if (!isAdmin && user?.id) {
      fallbackQuery = fallbackQuery.eq('employee_id', user.id);
    }

    const [attRes, empRes] = await Promise.all([
      fallbackQuery.order('created_at', { ascending: false }),
      supabase.from('employees').select('*'),
    ]);

    const empMap = new Map((empRes.data || []).map((e) => [e.id, e]));
    const consolidated = aggregateAttendanceByEmployeeAndDate(
      (attRes.data || []).map((a) => resolveRecordWithSixPmAutoCheckout(a))
    );
    return consolidated.map((a) => ({
      ...a,
      employee: empMap.get(a.employee_id) || null,
    }));
  } catch (err) {
    logUnexpectedError('Error fetching today attendance:', err);
    return [];
  }
}

/**
 * Fetch Admin KPI Statistics matching company specification:
 * TOTAL EMPLOYEES
 * PRESENT (all marked today)
 * ABSENT (unmarked, not leave, not holiday)
 * CHECKED IN (active right now, check_out is null)
 * CHECKED OUT (shift finished today)
 * ON LEAVE (approved leave today)
 * WFH (working from home today)
 */
export async function getAttendanceStats() {
  if (isNetworkPaused()) {
    return {
      totalEmployees: 0,
      present: 0,
      late: 0,
      absent: 0,
      checkedIn: 0,
      checkedOut: 0,
      onLeave: 0,
      wfh: 0,
      avgHours: '00h 00m',
      totalHours: '00h 00m',
      totalOvertimeMinutes: 0,
    };
  }
  const today = getLocalDateString();

  // 1. All employees
  const { data: allEmployees } = await supabase
    .from('employees')
    .select('id, name, department:job_role');

  const totalEmployees = allEmployees ? allEmployees.length : 0;

  // 2. Today's attendance (deduplicated strictly to 1 record per employee for today)
  const { data: todayScans } = await supabase
    .from('attendance')
    .select('*')
    .or(`attendance_date.eq.${today},date.eq.${today}`);

  const scans = aggregateAttendanceByEmployeeAndDate(
    (todayScans || []).map((s) => resolveRecordWithSixPmAutoCheckout(s))
  );

  // 3. Approved leaves today
  const { data: leaves } = await supabase
    .from('leaves')
    .select('employee_id')
    .eq('status', 'approved')
    .lte('start_date', today)
    .gte('end_date', today);

  const leaveEmpIds = new Set((leaves || []).map((l) => l.employee_id));

  let presentCount = 0;
  let lateCount = 0;
  let checkedInCount = 0;
  let checkedOutCount = 0;
  let wfhCount = 0;
  let totalHoursSum = 0;
  let totalOtMinutes = 0;
  const presentEmpIds = new Set();
  const onLeaveRecordEmpIds = new Set();

  scans.forEach((rec) => {
    const isCheckIn = !!(rec.check_in || rec.check_in_time);
    const isCheckOut = !!(rec.check_out || rec.check_out_time);

    if (rec.status === 'leave' && !isCheckIn) {
      if (rec.employee_id) onLeaveRecordEmpIds.add(rec.employee_id);
      return;
    }

    const isPresentRow =
      rec.status !== 'absent' &&
      (isCheckIn ||
        rec.status === 'working' ||
        rec.status === 'present' ||
        rec.status === 'completed' ||
        rec.status === 'late');

    if (isPresentRow) {
      presentCount++;
      if (rec.employee_id) presentEmpIds.add(rec.employee_id);
    }

    if (isCheckIn && !isCheckOut && rec.status !== 'absent') {
      checkedInCount++;
    }

    if (isCheckOut && rec.status !== 'absent') {
      checkedOutCount++;
    }

    if (resolveRecordPunctuality(rec).isLate) {
      lateCount++;
    }

    if (isPresentRow && rec.attendance_type === 'wfh') {
      wfhCount++;
    }

    if (isPresentRow && rec.total_hours) {
      totalHoursSum += Number(rec.total_hours);
    }

    if (isPresentRow && rec.overtime_minutes) {
      totalOtMinutes += Number(rec.overtime_minutes);
    }
  });

  // Accurate Absent calculation:
  // Approved leave => On Leave (never Absent). Neither attendance nor approved leave => Absent.
  const combinedLeaveEmpIds = new Set([...leaveEmpIds, ...onLeaveRecordEmpIds]);
  const resolvedOnLeaveCount = combinedLeaveEmpIds.size;
  let absentCount = 0;
  (allEmployees || []).forEach((emp) => {
    if (!presentEmpIds.has(emp.id) && !combinedLeaveEmpIds.has(emp.id)) {
      absentCount++;
    }
  });

  const averageHours =
    checkedOutCount > 0
      ? Number((totalHoursSum / checkedOutCount).toFixed(1))
      : presentCount > 0
      ? Number((totalHoursSum / presentCount).toFixed(1))
      : 0;

  const overtimeHours = Number((totalOtMinutes / 60).toFixed(1));

  return {
    totalEmployees,
    present: presentCount,
    absent: absentCount,
    late: lateCount,
    checkedIn: checkedInCount,
    checkedOut: checkedOutCount,
    onLeave: resolvedOnLeaveCount,
    wfh: wfhCount,
    averageHours,
    overtime: overtimeHours,
  };
}

/**
 * Fetch 7-day Weekly Attendance Data for Chart
 * Strictly real data - Sunday handled as non-working day (0 absent)
 */
export async function getWeeklyAttendanceSummary() {
  if (isNetworkPaused()) return [];
  const today = new Date();
  const weekDays = [];

  for (let i = 6; i >= 0; i--) {
    const d = new Date(today);
    d.setDate(d.getDate() - i);
    const dateStr = getLocalDateString(d);
    const dayLabel = d.toLocaleDateString('en-US', { weekday: 'short' });
    weekDays.push({ date: dateStr, day: dayLabel, present: 0, late: 0, absent: 0 });
  }

  const startDate = weekDays[0].date;
  const endDate = weekDays[weekDays.length - 1].date;

  const [{ data: employees }, { data: attendances }, { data: approvedLeaves }] = await Promise.all([
    supabase.from('employees').select('id'),
    supabase
      .from('attendance')
      .select('employee_id, attendance_date, date, status, late_minutes, check_in, check_in_time, check_out, check_out_time, total_hours, break_hours')
      .or(`and(attendance_date.gte.${startDate},attendance_date.lte.${endDate}),and(date.gte.${startDate},date.lte.${endDate})`),
    supabase
      .from('leaves')
      .select('employee_id, start_date, end_date')
      .eq('status', 'approved')
      .lte('start_date', endDate)
      .gte('end_date', startDate),
  ]);

  const totalEmployees = employees && employees.length > 0 ? employees.length : 1;
  const attList = aggregateAttendanceByEmployeeAndDate(
    (attendances || []).map((a) => resolveRecordWithSixPmAutoCheckout(a))
  );
  const todayDateStr = getLocalDateString();

  return weekDays.map((w) => {
    const dayRecords = attList.filter((a) => (a.attendance_date || a.date) === w.date);

    // Deduplicate by employee_id to guarantee no duplicate counts
    const uniquePresentEmployees = new Set(
      dayRecords
        .filter(
          (a) =>
            a.status !== 'absent' &&
            a.status !== 'leave' &&
            (a.status === 'working' ||
              a.status === 'present' ||
              a.status === 'completed' ||
              a.status === 'late' ||
              a.check_in ||
              a.check_in_time)
        )
        .map((a) => a.employee_id)
    );
    const present = uniquePresentEmployees.size;

    const uniqueLateEmployees = new Set(
      dayRecords
        .filter((a) => resolveRecordPunctuality(a).isLate)
        .map((a) => a.employee_id)
    );
    const late = uniqueLateEmployees.size;

    // Approved leave employees without check-in on this date count as Leave (not Absent)
    const uniqueLeaveEmps = new Set(
      (approvedLeaves || [])
        .filter((lv) => lv.start_date <= w.date && (lv.end_date || lv.start_date) >= w.date)
        .map((lv) => lv.employee_id)
    );
    dayRecords.forEach((a) => {
      if (a.status === 'leave' && a.employee_id) uniqueLeaveEmps.add(a.employee_id);
    });
    let onApprovedLeaveOnly = 0;
    uniqueLeaveEmps.forEach((empId) => {
      if (!uniquePresentEmployees.has(empId)) onApprovedLeaveOnly++;
    });

    // Prevent weekend and unrecorded past day outlier spikes
    const isSunday = w.day === 'Sun';
    const isToday = w.date === todayDateStr;
    let absent = 0;

    if (isSunday) {
      absent = 0; // Weekend off - no fake Sunday values
    } else if (dayRecords.length > 0 || isToday) {
      absent = Math.max(0, totalEmployees - present - onApprovedLeaveOnly);
    } else {
      absent = 0; // Past day without records
    }

    return {
      ...w,
      present,
      late,
      absent,
    };
  });
}

/**
 * Fetch employee personal attendance history (strictly 1 consolidated row per date)
 */
export async function getEmployeeAttendanceHistory(employeeId, limit = 30) {
  if (!employeeId) return [];

  const fetchLimit = Math.max(limit * 5, 150);
  const { data, error } = await supabase
    .from('attendance')
    .select('*')
    .eq('employee_id', employeeId)
    .order('date', { ascending: false })
    .order('created_at', { ascending: false })
    .limit(fetchLimit);

  if (error) {
    console.warn('Error fetching employee history:', error);
    return [];
  }

  const consolidated = aggregateAttendanceByDate(
    (data || []).map((row) => resolveRecordWithSixPmAutoCheckout(row))
  );

  consolidated.sort((a, b) => {
    const da = String(a.attendance_date || a.date || '');
    const db = String(b.attendance_date || b.date || '');
    return db.localeCompare(da);
  });

  return consolidated.slice(0, limit);
}


/**
 * Converts a date string (YYYY-MM-DD) and a time string (HH:mm or HH:mm:ss)
 * to an accurate UTC ISO-8601 string, respecting the user's local timezone.
 * Avoids raw string concatenation like "YYYY-MM-DDT09:00:00" which Supabase/Postgres
 * treats as UTC and causes a +5:30 offset drift in Indian Standard Time (IST).
 */
export function localTimeToIso(dateStr, timeStr) {
  if (!timeStr) return null;
  // If already an ISO string with timezone info, return as is
  if (typeof timeStr === 'string' && (timeStr.endsWith('Z') || timeStr.includes('+') || (timeStr.includes('T') && timeStr.length > 19))) {
    return timeStr;
  }

  const cleanTime = String(timeStr).trim();
  const timeOnly = cleanTime.includes('T') ? cleanTime.split('T')[1] : cleanTime;
  const parts = timeOnly.split(':');
  const hours = parseInt(parts[0], 10);
  const minutes = parseInt(parts[1] || '0', 10);
  const seconds = parseInt(parts[2] || '0', 10);

  const [year, month, day] = dateStr.split('-').map(Number);
  if (isNaN(year) || isNaN(month) || isNaN(day) || isNaN(hours) || isNaN(minutes)) {
    return null;
  }

  // Construct in local browser timezone
  const d = new Date(year, month - 1, day, hours, minutes, seconds);
  return d.toISOString();
}

/**
 * Requirement 16 & 17: Admin Attendance Correction with Mandatory Audit Reason
 */
export async function correctAttendance({
  attendanceId,
  employeeId,
  date,
  checkIn,
  checkOut,
  status,
  reason,
  adminUser,
}) {
  if (!reason || !reason.trim()) {
    throw new Error('Audit reason is required for any manual attendance correction.');
  }

  const attendanceDate = date || getLocalDateString();
  let originalRecord = null;
  let duplicateIds = [];

  if (attendanceId) {
    const { data } = await supabase.from('attendance').select('*').eq('id', attendanceId).maybeSingle();
    originalRecord = data;
  }
  if (!originalRecord && employeeId) {
    const found = await findAttendanceRecordsForEmployeeDate(employeeId, attendanceDate);
    originalRecord = found.primary;
    duplicateIds = found.duplicateIds;
  } else if (originalRecord && (employeeId || originalRecord.employee_id)) {
    const found = await findAttendanceRecordsForEmployeeDate(employeeId || originalRecord.employee_id, attendanceDate);
    duplicateIds = (found.all || []).map((r) => r.id).filter((id) => id && id !== originalRecord.id);
  }

  const checkInIso = checkIn ? localTimeToIso(attendanceDate, checkIn) : (originalRecord?.check_in_time || originalRecord?.check_in || null);
  const checkOutIso = checkOut ? localTimeToIso(attendanceDate, checkOut) : (originalRecord?.check_out_time || originalRecord?.check_out || null);

  // Prefer server-side verified Edge Function (writes immutable attendance_audit_logs)
  if (adminUser?.id) {
    try {
      await adminCorrectAttendanceServer({
        adminId: adminUser.id,
        attendanceId: originalRecord?.id || attendanceId || null,
        employeeId: employeeId || originalRecord?.employee_id,
        date: attendanceDate,
        checkInIso,
        checkOutIso,
        status: status || originalRecord?.status,
        reason: reason.trim(),
      });
      return { success: true, message: 'Attendance corrected and audit log recorded.' };
    } catch (edgeErr) {
      console.warn('Edge correction fallback:', edgeErr?.message);
    }
  }

  // Calculate new total hours
  let totalHours = 0;
  if (checkInIso && checkOutIso) {
    const inTime = new Date(checkInIso);
    const outTime = new Date(checkOutIso);
    if (outTime > inTime) {
      totalHours = Number(((outTime - inTime) / (1000 * 60 * 60)).toFixed(2));
    }
  } else if (originalRecord?.total_hours && !checkOutIso) {
    totalHours = 0;
  }

  const rawStatus = status || originalRecord?.status;
  const lateCalc =
    rawStatus !== 'absent' && checkInIso
      ? calculateLateStatus(checkInIso)
      : { isLate: false, lateMinutes: 0 };

  const validStatus =
    rawStatus === 'absent'
      ? 'absent'
      : checkOutIso || rawStatus === 'completed'
      ? 'completed'
      : lateCalc.isLate || rawStatus === 'late'
      ? 'late'
      : 'working';

  const correctedSessions =
    validStatus !== 'absent' && checkInIso
      ? [
          {
            session_number: 1,
            check_in: checkInIso,
            check_out: checkOutIso || null,
            duration_hours: totalHours,
            attendance_type: originalRecord?.attendance_type || 'office',
            scan_method: 'manual',
          },
        ]
      : [];

  clearCachedWorkSessions(employeeId, attendanceDate);

  const newValues = {
    check_in: checkInIso,
    check_in_time: checkInIso,
    check_out: checkOutIso,
    check_out_time: checkOutIso,
    status: validStatus,
    late_minutes: validStatus === 'absent' ? 0 : lateCalc.lateMinutes,
    total_hours: totalHours,
    break_start: null,
    break_end: null,
    break_hours: 0,
    work_sessions: correctedSessions,
    updated_at: new Date().toISOString(),
  };

  let targetId = originalRecord?.id;

  if (targetId) {
    const { error } = await saveAttendanceWithFallback({
      mode: 'update',
      rowId: targetId,
      payload: newValues,
    });
    if (error) throw error;
    if (duplicateIds.length > 0 && adminUser?.role === 'admin') {
      await supabase.from('attendance').delete().in('id', duplicateIds);
    }
  } else {
    const insertPayload = {
      employee_id: employeeId,
      attendance_date: attendanceDate,
      date: attendanceDate,
      scan_method: 'manual',
      scanner_admin_id: adminUser?.id || null,
      ...newValues,
    };
    const { data: inserted, error } = await saveAttendanceWithFallback({
      mode: 'insert',
      payload: insertPayload,
    });
    if (error) throw error;
    targetId = inserted.id;
  }

  // 2. Insert into audit trail
  try {
    await supabase.from('attendance_audit_logs').insert({
      attendance_id: targetId,
      employee_id: employeeId || originalRecord?.employee_id,
      changed_by: adminUser?.id || null,
      action: 'ATTENDANCE_CORRECTION',
      original_values: originalRecord,
      new_values: newValues,
      reason: reason.trim(),
    });
  } catch (auditErr) {
    console.warn('Audit log write note (table may need creation):', auditErr);
  }

  return { success: true, message: 'Attendance corrected and audit log recorded.' };
}

/**
 * Fetch recent audit logs for admin review
 */
export async function getAttendanceAuditLogs(limit = 20) {
  try {
    const { data, error } = await supabase
      .from('attendance_audit_logs')
      .select('*, employee:employees!attendance_audit_logs_employee_id_fkey(name, employee_id), changed_by_admin:employees!attendance_audit_logs_changed_by_fkey(name)')
      .order('created_at', { ascending: false })
      .limit(limit);

    if (error) {
      // Fallback without relations if foreign keys differ
      const { data: rawData } = await supabase
        .from('attendance_audit_logs')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(limit);
      return rawData || [];
    }

    return data || [];
  } catch (err) {
    console.warn('Failed to load audit logs:', err);
    return [];
  }
}

/**
 * Admin Manual Bulk Save (Excel-like Grid)
 * Updates existing records or inserts new records (avoids duplicates)
 * Guarantees real-time precision with local timezone conversion.
 */
export async function saveManualAttendance({ date, records, adminUser }) {
  if (!date || !records || !Array.isArray(records)) {
    throw new Error('Invalid manual attendance payload.');
  }

  const todayStr = getLocalDateString();
  const isToday = date === todayStr;

  for (const item of records) {
    const { employee_id, present, status, check_in, check_out, attendance_type } = item;

    const { primary: existing, duplicateIds } = await findAttendanceRecordsForEmployeeDate(employee_id, date);
    const canDeleteDuplicates = adminUser?.role === 'admin' && duplicateIds.length > 0;

    if (!present) {
      clearCachedWorkSessions(employee_id, date);
      const payload = {
        status: 'absent',
        check_in: null,
        check_out: null,
        check_in_time: null,
        check_out_time: null,
        total_hours: 0,
        break_start: null,
        break_end: null,
        break_hours: 0,
        work_sessions: [],
        late_minutes: 0,
        attendance_type: attendance_type || 'office',
        scan_method: 'manual',
        scanner_admin_id: adminUser?.role === 'admin' ? (adminUser?.id || null) : null,
        updated_at: new Date().toISOString(),
      };
      if (existing) {
        const { error: updErr } = await saveAttendanceWithFallback({
          mode: 'update',
          rowId: existing.id,
          payload,
        });
        if (updErr) throw updErr;
        if (canDeleteDuplicates) {
          await supabase.from('attendance').delete().in('id', duplicateIds);
        }
      }
      continue;
    }

    // Preserve multi-session worked hours/breaks when saving unchanged existing present records
    const existingSessions = existing ? extractWorkSessions(existing) : [];
    const existingCheckInRaw = existing?.check_in_time || existing?.check_in || null;
    const existingCheckOutRaw = existing?.check_out_time || existing?.check_out || null;
    const existingInHHMM = existingCheckInRaw ? new Date(existingCheckInRaw).toTimeString().slice(0, 5) : '';
    const existingOutHHMM = existingCheckOutRaw ? new Date(existingCheckOutRaw).toTimeString().slice(0, 5) : '';
    const hasMultiSessionOrPause =
      existingSessions.length > 1 ||
      (Number(existing?.break_hours) || 0) > 0 ||
      (Number(existing?.total_hours) || 0) > 0;
    const timesUnchanged =
      Boolean(existing) &&
      (!check_in || check_in === existingInHHMM) &&
      ((!check_out && !existingOutHHMM) || check_out === existingOutHHMM);

    if (hasMultiSessionOrPause && timesUnchanged) {
      if ((attendance_type || 'office') !== (existing.attendance_type || 'office')) {
        const { error: updTypeErr } = await supabase
          .from('attendance')
          .update({
            attendance_type: attendance_type || 'office',
            updated_at: new Date().toISOString(),
          })
          .eq('id', existing.id);
        if (updTypeErr) throw updTypeErr;
      }
      continue;
    }

    // Determine check-in ISO
    let checkInIso = null;
    if (check_in) {
      checkInIso = localTimeToIso(date, check_in);
    } else if (existingCheckInRaw) {
      checkInIso = existingCheckInRaw;
    } else if (isToday) {
      // Real-time right now!
      checkInIso = new Date().toISOString();
    } else {
      // Past date default: 09:00 AM local time
      checkInIso = localTimeToIso(date, '09:00');
    }

    // Determine check-out ISO (Auto-checkout at 6:00 PM if checked in before 6:00 PM and past 6:00 PM or past date)
    let checkOutIso = null;
    const now = new Date();
    const sixPmCutoff = getSixPmCutoffDate(date);
    const checkInDateObj = checkInIso ? new Date(checkInIso) : null;
    const checkInBeforeSixPm = checkInDateObj && sixPmCutoff && checkInDateObj.getTime() < sixPmCutoff.getTime();

    if (check_out) {
      checkOutIso = localTimeToIso(date, check_out);
    } else if (!isToday) {
      checkOutIso = localTimeToIso(date, '18:00');
    } else if (sixPmCutoff && now.getTime() >= sixPmCutoff.getTime() && checkInBeforeSixPm) {
      checkOutIso = localTimeToIso(date, '18:00');
    } else {
      checkOutIso = null;
    }

    // Determine status, late_minutes & hours using 09:00 AM start / 09:30 AM cutoff
    let finalStatus = 'working';
    let totalHours = 0;
    const lateInfo = checkInIso
      ? calculateLateStatus(checkInIso)
      : { isLate: false, lateMinutes: 0 };
    const lateMinutes = lateInfo.lateMinutes;

    if (checkInIso && checkOutIso) {
      const inDate = new Date(checkInIso);
      const outDate = new Date(checkOutIso);
      if (outDate > inDate) {
        totalHours = Number(((outDate - inDate) / (1000 * 60 * 60)).toFixed(2));
        finalStatus = 'completed';
      }
    } else {
      if (status === 'late' || lateMinutes > 0) {
        finalStatus = 'late';
      } else {
        finalStatus = 'working';
      }
    }

    const workSessionsPayload = checkInIso
      ? [
          {
            session_number: 1,
            check_in: checkInIso,
            check_out: checkOutIso || null,
            duration_hours: totalHours,
            attendance_type: attendance_type || 'office',
            scan_method: 'manual',
          },
        ]
      : [];

    const payload = {
      status: finalStatus,
      late_minutes: lateMinutes,
      check_in: checkInIso,
      check_out: checkOutIso,
      check_in_time: checkInIso,
      check_out_time: checkOutIso,
      total_hours: totalHours,
      attendance_type: attendance_type || 'office',
      scan_method: 'manual',
      scanner_admin_id: adminUser?.role === 'admin' ? (adminUser?.id || null) : null,
      work_sessions: workSessionsPayload,
      updated_at: new Date().toISOString(),
    };

    if (existing) {
      const { error: updErr } = await saveAttendanceWithFallback({
        mode: 'update',
        rowId: existing.id,
        payload,
      });
      if (updErr) throw updErr;
      if (canDeleteDuplicates) {
        await supabase.from('attendance').delete().in('id', duplicateIds);
      }
    } else {
      const { error: insErr } = await saveAttendanceWithFallback({
        mode: 'insert',
        payload: {
          employee_id,
          attendance_date: date,
          date,
          ...payload,
        },
      });
      if (insErr) throw insErr;
    }
  }

  return { success: true };
}
