import React, { useEffect, useState, useMemo, useCallback, useRef } from 'react';
import { supabase } from '../../../lib/supabase';
import { useToast } from '../../../context/ToastContext';
import { isNetworkPaused, logUnexpectedError, onNetworkRecovered } from '../../../utils/networkGuard';
import { autoCheckoutExpiredAttendance, resolveRecordWithSixPmAutoCheckout } from '../../../services/autoCheckoutService';
import {
  saveManualAttendance,
  getLocalDateString,
  correctAttendance,
} from '../attendanceService';
import {
  Calendar,
  Filter,
  Search,
  Save,
  CheckCircle2,
  Users,
  Edit3,
  X,
  AlertCircle,
} from 'lucide-react';

function normalizeDepartment(roleStr) {
  if (!roleStr) return 'General';
  const clean = roleStr.trim();
  const lower = clean.toLowerCase();

  if (lower.includes('research') && lower.includes('development')) {
    return 'Research & Development';
  }
  if (lower.includes('marketing')) {
    return 'Marketing';
  }
  if (
    lower.includes('operation') ||
    lower.includes('operational') ||
    lower.includes('ea and')
  ) {
    return 'Operations & EA';
  }
  if (lower === 'developer' || lower === 'software developer') {
    return 'Developer';
  }
  if (lower === 'software engineer') {
    return 'Software Engineer';
  }
  if (lower === 'ceo' || lower.includes('chief executive')) {
    return 'CEO';
  }
  if (lower === 'cto' || lower.includes('chief technology')) {
    return 'CTO';
  }
  if (lower === 'hr' || lower.includes('human resource')) {
    return 'HR';
  }

  return clean
    .split(' ')
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
    .join(' ');
}

export default function ManualAttendance({ onSaved, onInstantStatsUpdate, user, isAdmin: propIsAdmin }) {
  const toast = useToast();
  const isAdmin = typeof propIsAdmin === 'boolean' ? propIsAdmin : (user?.role === 'admin');
  const todayStr = getLocalDateString();
  const [selectedDate, setSelectedDate] = useState(() => getLocalDateString());
  const [departmentFilter, setDepartmentFilter] = useState('All');
  const [searchQuery, setSearchQuery] = useState('');
  const [employees, setEmployees] = useState([]);
  const [attendanceState, setAttendanceState] = useState({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saveSuccess, setSaveSuccess] = useState(false);
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const hasUnsavedChangesRef = useRef(false);

  const markUnsaved = (val) => {
    hasUnsavedChangesRef.current = val;
    setHasUnsavedChanges(val);
  };

  // Correction Modal State (Requirement 16)
  const [correctionTarget, setCorrectionTarget] = useState(null);
  const [corrCheckIn, setCorrCheckIn] = useState('');
  const [corrCheckOut, setCorrCheckOut] = useState('');
  const [corrStatus, setCorrStatus] = useState('present');
  const [corrReason, setCorrReason] = useState('');
  const [corrSaving, setCorrSaving] = useState(false);
  const [corrError, setCorrError] = useState('');

  // Load employees & attendance records for selected date
  const loadData = useCallback(async () => {
    if (isNetworkPaused()) {
      setLoading(false);
      return;
    }
    try {
      setLoading(true);
      markUnsaved(false);

      await autoCheckoutExpiredAttendance({ isAdmin, employeeId: user?.id });

      const { data: emps, error: empErr } = await supabase
        .from('employees')
        .select('*')
        .order('name');

      if (empErr) throw empErr;

      let attQuery = supabase
        .from('attendance')
        .select('*')
        .or(`attendance_date.eq.${selectedDate},date.eq.${selectedDate}`);

      if (!isAdmin && user?.id) {
        attQuery = attQuery.eq('employee_id', user.id);
      }

      const { data: attRecords } = await attQuery;

      const scoreRecord = (r) => {
        let s = 0;
        if (r.status !== 'absent') s += 10;
        if (r.check_in || r.check_in_time) s += 20;
        if (r.check_out || r.check_out_time) s += 40;
        if (r.status === 'completed') s += 15;
        return s;
      };

      const stateMap = {};
      (emps || []).forEach((emp) => {
        const empRecords = (attRecords || []).filter((a) => a.employee_id === emp.id);
        empRecords.sort((a, b) => scoreRecord(b) - scoreRecord(a));
        const rawExisting = empRecords[0] || null;
        const existing = rawExisting ? resolveRecordWithSixPmAutoCheckout(rawExisting) : null;

        if (existing) {
          const cInTime = existing.check_in || existing.check_in_time;
          const cOutTime = existing.check_out || existing.check_out_time;

          stateMap[emp.id] = {
            id: existing.id,
            present:
              existing.status === 'working' ||
              existing.status === 'present' ||
              existing.status === 'completed' ||
              existing.status === 'late' ||
              existing.status === 'leave',
            status: existing.status || 'working',
            attendance_type: existing.attendance_type || 'office',
            check_in: cInTime ? new Date(cInTime).toTimeString().slice(0, 5) : '',
            check_out: cOutTime ? new Date(cOutTime).toTimeString().slice(0, 5) : '',
            rawRecord: existing,
          };
        } else {
          stateMap[emp.id] = {
            id: null,
            present: false,
            status: 'absent',
            attendance_type: 'office',
            check_in: '',
            check_out: '',
            rawRecord: null,
          };
        }
      });

      setEmployees(emps || []);
      setAttendanceState(stateMap);
    } catch (err) {
      logUnexpectedError('Error loading manual attendance:', err);
    } finally {
      setLoading(false);
    }
  }, [selectedDate, isAdmin, user?.id]);

  useEffect(() => {
    loadData();

    // Instant real-time listener for employee attendance updates (skip reset while editing unsaved ticks)
    const channel = supabase
      .channel(`admin-manual-attendance-${selectedDate}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'attendance' },
        () => {
          if (!hasUnsavedChangesRef.current) {
            loadData();
          }
        }
      )
      .subscribe();

    const handleLocalUpdate = () => {
      if (!hasUnsavedChangesRef.current) {
        loadData();
      }
    };
    window.addEventListener('attendance_updated', handleLocalUpdate);
    const unsubRecover = onNetworkRecovered(() => {
      if (!hasUnsavedChangesRef.current) {
        loadData();
      }
    });

    return () => {
      supabase.removeChannel(channel);
      unsubRecover();
      window.removeEventListener('attendance_updated', handleLocalUpdate);
    };
  }, [loadData, selectedDate]);

  // Clean, unique, deduplicated department list
  const departments = useMemo(() => {
    const set = new Set();
    employees.forEach((emp) => {
      const norm = normalizeDepartment(emp.job_role);
      set.add(norm);
    });
    return ['All', ...Array.from(set).sort()];
  }, [employees]);

  // Filtered employees list - regular employees ONLY see their own attendance record!
  const filteredEmployees = useMemo(() => {
    if (!isAdmin) {
      return employees.filter(
        (emp) =>
          emp.id === user?.id ||
          (user?.employee_id && emp.employee_id?.toLowerCase() === user.employee_id.toLowerCase())
      );
    }

    const list = employees.filter((emp) => {
      const normDept = normalizeDepartment(emp.job_role);
      const matchesDept =
        departmentFilter === 'All' || normDept === departmentFilter;
      const matchesSearch =
        !searchQuery.trim() ||
        emp.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
        emp.employee_id.toLowerCase().includes(searchQuery.toLowerCase()) ||
        normDept.toLowerCase().includes(searchQuery.toLowerCase());
      return matchesDept && matchesSearch;
    });

    if (user?.id) {
      return [...list].sort((a, b) => {
        if (a.id === user.id) return -1;
        if (b.id === user.id) return 1;
        return 0;
      });
    }
    return list;
  }, [employees, departmentFilter, searchQuery, user?.id, user?.employee_id, isAdmin]);

  // Helper for current local time string "HH:MM"
  const getCurrentLocalTime = () => {
    const now = new Date();
    return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  };

  const isPastDateReadOnly = !isAdmin && selectedDate < todayStr;
  const selfEmployee = !isAdmin ? filteredEmployees[0] : null;
  const selfState = selfEmployee ? attendanceState[selfEmployee.id] : attendanceState[user?.id];
  const isSelfShiftCompleted = Boolean(
    !isAdmin &&
      selfState?.rawRecord &&
      (selfState.rawRecord.check_out ||
        selfState.rawRecord.check_out_time ||
        selfState.rawRecord.status === 'completed')
  );
  const canEmployeeEditSelectedRow = isAdmin || (!isPastDateReadOnly && !isSelfShiftCompleted);

  const formatHHMMDisplay = (hhmm) => {
    if (!hhmm || !hhmm.includes(':')) return '--:--';
    const [hStr, mStr] = hhmm.split(':');
    const h = parseInt(hStr, 10);
    if (isNaN(h)) return hhmm;
    const ampm = h >= 12 ? 'PM' : 'AM';
    const h12 = h % 12 || 12;
    return `${String(h12).padStart(2, '0')}:${mStr} ${ampm}`;
  };

  // Toggle present / absent on 1-click
  const toggleEmployee = (empId) => {
    if (!isAdmin && (!canEmployeeEditSelectedRow)) return;
    markUnsaved(true);
    setAttendanceState((prev) => {
      const current = prev[empId] || { present: false, status: 'absent' };
      const currentlyPresent =
        current.present ||
        current.status === 'present' ||
        current.status === 'completed' ||
        current.status === 'working' ||
        current.status === 'late';
      const nextPresent = !currentlyPresent;
      const isToday = selectedDate === getLocalDateString();
      const now = new Date();
      const isPastSixPmToday = isToday && now.getHours() >= 18;
      const shouldAutoCloseAtSix = !isToday || isPastSixPmToday;
      const currentLocalTime = getCurrentLocalTime();
      const effectiveIn = current.check_in || (isToday ? currentLocalTime : '09:00');
      const checkedInBeforeSix = effectiveIn < '18:00';

      return {
        ...prev,
        [empId]: {
          ...current,
          present: nextPresent,
          status: nextPresent ? (shouldAutoCloseAtSix && checkedInBeforeSix ? 'completed' : 'working') : 'absent',
          check_in: nextPresent ? effectiveIn : '',
          check_out: nextPresent ? (current.check_out || (shouldAutoCloseAtSix && checkedInBeforeSix ? '18:00' : '')) : '',
        },
      };
    });
  };

  // Update check-in time for employee
  const setEmployeeTime = (empId, newTime) => {
    if (!canEmployeeEditSelectedRow) return;
    markUnsaved(true);
    setAttendanceState((prev) => ({
      ...prev,
      [empId]: {
        ...(prev[empId] || {}),
        check_in: newTime,
      },
    }));
  };

  // Update attendance type (office / wfh)
  const setEmployeeType = (empId, newType) => {
    if (!canEmployeeEditSelectedRow) return;
    markUnsaved(true);
    setAttendanceState((prev) => ({
      ...prev,
      [empId]: {
        ...(prev[empId] || {}),
        attendance_type: newType,
      },
    }));
  };

  // Bulk mark all
  const markAll = (present) => {
    markUnsaved(true);
    const isToday = selectedDate === getLocalDateString();
    const now = new Date();
    const isPastSixPmToday = isToday && now.getHours() >= 18;
    const shouldAutoCloseAtSix = !isToday || isPastSixPmToday;
    const currentLocalTime = getCurrentLocalTime();

    setAttendanceState((prev) => {
      const updated = { ...prev };
      filteredEmployees.forEach((emp) => {
        const cur = updated[emp.id] || {};
        const effectiveIn = cur.check_in || (isToday ? currentLocalTime : '09:00');
        const checkedInBeforeSix = effectiveIn < '18:00';
        updated[emp.id] = {
          ...cur,
          present,
          status: present ? (shouldAutoCloseAtSix && checkedInBeforeSix ? 'completed' : 'working') : 'absent',
          check_in: present ? effectiveIn : '',
          check_out: present ? (cur.check_out || (shouldAutoCloseAtSix && checkedInBeforeSix ? '18:00' : '')) : '',
        };
      });
      return updated;
    });
  };

  // Save manual attendance (upsert without duplicates)
  const handleSave = async () => {
    if (!isAdmin && !canEmployeeEditSelectedRow) {
      toast?.warning?.('Past or completed attendance can only be edited by Admin.', 'Read-Only');
      return;
    }

    try {
      setSaving(true);
      setSaveSuccess(false);

      const targetEmps = isAdmin ? employees : filteredEmployees;
      const recordsToSave = targetEmps.map((emp) => {
        const state = attendanceState[emp.id] || { present: false };
        return {
          employee_id: emp.id,
          present: state.present,
          status: state.status,
          attendance_type: state.attendance_type || 'office',
          check_in: state.check_in || null,
          check_out: state.check_out || null,
        };
      });

      const newPresentCount = Object.values(attendanceState).filter((s) => s.present).length;
      const newAbsentCount = Math.max(0, employees.length - newPresentCount);

      if (onInstantStatsUpdate) {
        onInstantStatsUpdate({
          present: newPresentCount,
          absent: newAbsentCount,
          totalEmployees: employees.length,
          checkedIn: newPresentCount,
        });
      }

      await saveManualAttendance({
        date: selectedDate,
        records: recordsToSave,
        adminUser: user,
      });

      markUnsaved(false);
      setSaveSuccess(true);
      toast?.success?.('Attendance saved successfully.', 'Attendance Updated');
      setTimeout(() => setSaveSuccess(false), 3000);

      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('attendance_updated', { detail: { date: selectedDate } }));
      }

      if (onSaved) {
        await onSaved();
      }
    } catch (err) {
      console.error('Failed to save manual attendance:', err);
      toast?.error?.(err.message || 'Failed to save attendance.', 'Save Error');
    } finally {
      setSaving(false);
    }
  };

  // Open Correction Modal
  const openCorrectionModal = (emp) => {
    const state = attendanceState[emp.id] || {};
    const isToday = selectedDate === getLocalDateString();
    const currentLocalTime = getCurrentLocalTime();
    setCorrectionTarget({ emp, state });
    setCorrCheckIn(state.check_in || (isToday ? currentLocalTime : '09:00'));
    setCorrCheckOut(state.check_out || (isToday ? '' : '18:00'));
    setCorrStatus(state.status || (isToday ? 'working' : 'completed'));
    setCorrReason('');
    setCorrError('');
  };

  // Submit Correction (Requirement 16 & 17)
  const handleSaveCorrection = async () => {
    if (!corrReason.trim()) {
      setCorrError('Please provide a reason for this attendance correction.');
      return;
    }

    try {
      setCorrSaving(true);
      setCorrError('');

      await correctAttendance({
        attendanceId: correctionTarget.state.id,
        employeeId: correctionTarget.emp.id,
        date: selectedDate,
        checkIn: corrCheckIn,
        checkOut: corrCheckOut,
        status: corrStatus,
        reason: corrReason,
        adminUser: user,
      });

      setCorrectionTarget(null);
      await loadData();
      if (onSaved) onSaved();
    } catch (err) {
      console.error('Error saving correction:', err);
      setCorrError(err.message || 'Failed to save correction.');
    } finally {
      setCorrSaving(false);
    }
  };

  const presentCount = Object.values(attendanceState).filter((s) => s.present).length;
  const selfIsPresent = Boolean(selfState?.present);

  return (
    <section className="manual-attendance">
      {/* Top Heading */}
      <div className="section-heading-mobile">
        <div className="manual-heading-left">
          <Users className="text-amber-500 shrink-0" size={19} />
          <h3 className="font-extrabold text-base m-0">
            {isAdmin ? 'Manual Attendance & Corrections' : 'My Manual Attendance'}
          </h3>
        </div>
      </div>

      {/* Date Selector + Present Status Pill Placed Side-by-Side */}
      <div className="manual-date-present-row">
        <div className="heading-date-badge">
          <Calendar size={13} />
          <input
            type="date"
            value={selectedDate}
            max={todayStr}
            onChange={(e) => setSelectedDate(e.target.value)}
            className="date-selector-input"
          />
        </div>

        {isAdmin ? (
          <span className="summary-text-pill" style={{ background: 'var(--surface-subtle)', border: '1px solid var(--border)', borderRadius: '12px', padding: '6px 12px', fontSize: '12px' }}>
            <span style={{ color: '#10b981', fontWeight: '800' }}>✓ {presentCount} Present</span>
            <span style={{ margin: '0 6px', color: 'var(--border)' }}>|</span>
            <span style={{ color: '#ef4444', fontWeight: '800' }}>✕ {Math.max(0, employees.length - presentCount)} Absent</span>
          </span>
        ) : (
          <button
            type="button"
            onClick={() => {
              if (selfEmployee && canEmployeeEditSelectedRow) {
                toggleEmployee(selfEmployee.id);
              }
            }}
            disabled={!selfEmployee || !canEmployeeEditSelectedRow}
            className="summary-text-pill employee-present-pill-btn"
            style={{
              background: selfIsPresent ? 'rgba(16, 185, 129, 0.14)' : 'rgba(239, 68, 68, 0.12)',
              border: `1px solid ${selfIsPresent ? 'rgba(16, 185, 129, 0.35)' : 'rgba(239, 68, 68, 0.35)'}`,
              borderRadius: '12px',
              padding: '6px 14px',
              fontSize: '12px',
              color: selfIsPresent ? '#10b981' : '#ef4444',
              fontWeight: '800',
              cursor: selfEmployee && canEmployeeEditSelectedRow ? 'pointer' : 'default',
            }}
            title={
              canEmployeeEditSelectedRow
                ? 'Tap to toggle Present / Absent for today'
                : 'Read-only status for selected date'
            }
          >
            {selfIsPresent ? '✓ Marked Present' : '✕ Marked Absent'}
          </button>
        )}
      </div>

      {/* Filter and Search Bar (Admin Only) */}
      {isAdmin && (
        <div className="manual-toolbar-mobile">
          <div className="toolbar-search-box">
            <Search size={15} className="text-slate-400 flex-shrink-0" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search staff..."
            />
          </div>

          <div className="toolbar-filter-box">
            <Filter size={13} className="text-slate-400 flex-shrink-0" />
            <select
              value={departmentFilter}
              onChange={(e) => setDepartmentFilter(e.target.value)}
              className="department-select"
            >
              {departments.map((dept) => (
                <option key={dept} value={dept}>
                  {dept}
                </option>
              ))}
            </select>
          </div>
        </div>
      )}

      {/* Admin Quick Bulk Action Pills (Duplicate Top Save Attendance Removed) */}
      {isAdmin && (
        <div className="manual-quick-row" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.75rem', padding: '0.25rem 0 0.5rem' }}>
          <div className="quick-action-pills" style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
            <button
              type="button"
              className="quick-pill-btn green"
              onClick={() => markAll(true)}
              title="Tick all employees present"
            >
              ✓ Tick All Present
            </button>
            <button
              type="button"
              className="quick-pill-btn red"
              onClick={() => markAll(false)}
              title="Untick all employees"
            >
              ✕ Untick All
            </button>
          </div>
        </div>
      )}

      {!isAdmin && isPastDateReadOnly && (
        <div style={{ background: 'var(--surface-subtle)', color: 'var(--muted-foreground)', border: '1px solid var(--border)', padding: '7px 12px', borderRadius: '10px', fontSize: '12px', margin: '0.35rem 0 0.6rem' }}>
          Past date records are view-only. Please contact Admin if any correction is needed.
        </div>
      )}

      {!isAdmin && isSelfShiftCompleted && (
        <div style={{ background: 'rgba(16, 185, 129, 0.1)', color: '#10b981', border: '1px solid rgba(16, 185, 129, 0.25)', padding: '7px 12px', borderRadius: '10px', fontSize: '12px', margin: '0.35rem 0 0.6rem', fontWeight: 600 }}>
          ✓ Today&apos;s attendance shift is already completed and locked.
        </div>
      )}

      {hasUnsavedChanges && (
        <div style={{ background: 'rgba(245, 158, 11, 0.14)', color: 'var(--warning)', border: '1px solid rgba(245, 158, 11, 0.35)', padding: '8px 14px', borderRadius: '10px', fontSize: '12px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', margin: '0.25rem 0 0.65rem' }}>
          <span>⚠ You have unsaved checkbox changes. Tap <strong>&quot;SAVE ATTENDANCE&quot;</strong> below to save.</span>
        </div>
      )}

      {saveSuccess && (
        <div className="save-toast-banner" style={{ background: 'rgba(16, 185, 129, 0.15)', color: '#10b981', border: '1px solid rgba(16, 185, 129, 0.35)', padding: '8px 14px', borderRadius: '10px', fontSize: '13px', display: 'flex', alignItems: 'center', gap: '6px', margin: '0.5rem 0' }}>
          <CheckCircle2 size={16} /> Attendance Saved Successfully! Admin Portal updated.
        </div>
      )}

      {/* Excel-Style Attendance Spreadsheet Table */}
      <div 
        className="attendance-table-container custom-horizontal-scrollbar" 
        style={{ 
          width: '100%',
          maxWidth: '100%',
          minWidth: 0,
          border: '1px solid var(--border)', 
          borderRadius: '12px', 
          overflowX: 'auto', 
          overflowY: 'hidden',
          WebkitOverflowScrolling: 'touch',
          boxShadow: 'var(--shadow)', 
          background: 'var(--card)',
          scrollbarWidth: 'auto',
          scrollbarColor: '#64748b transparent'
        }}
      >
        <table className="attendance-table-clean" style={{ width: '100%', minWidth: '780px', borderCollapse: 'collapse', textAlign: 'left' }}>
          <thead style={{ background: 'var(--surface-subtle)', borderBottom: '2px solid var(--border)' }}>
            <tr>
              <th style={{ width: '45px', textAlign: 'center', padding: '10px 6px', borderRight: '1px solid var(--border)' }}>
                {/* Header tick box removed as requested - row tickboxes remain */}
                <span style={{ fontSize: '10px', fontWeight: '800', color: 'var(--muted-foreground)' }}>MARK</span>
              </th>
              <th style={{ width: '38px', textAlign: 'center', padding: '10px 4px', fontSize: '11px', fontWeight: '800', color: 'var(--muted-foreground)', borderRight: '1px solid var(--border)' }}>#</th>
              <th style={{ width: '85px', padding: '10px 8px', fontSize: '11px', fontWeight: '800', color: 'var(--muted-foreground)', borderRight: '1px solid var(--border)' }}>EMP ID</th>
              <th style={{ minWidth: '150px', padding: '10px 10px', fontSize: '11px', fontWeight: '800', color: 'var(--muted-foreground)', borderRight: '1px solid var(--border)' }}>EMPLOYEE</th>
              <th style={{ minWidth: '110px', padding: '10px 8px', fontSize: '11px', fontWeight: '800', color: 'var(--muted-foreground)', textAlign: 'center', borderRight: '1px solid var(--border)' }}>DEPARTMENT</th>
              <th style={{ width: '90px', padding: '10px 8px', fontSize: '11px', fontWeight: '800', color: 'var(--muted-foreground)', textAlign: 'center', borderRight: '1px solid var(--border)' }}>STATUS</th>
              <th style={{ width: '95px', padding: '10px 8px', fontSize: '11px', fontWeight: '800', color: 'var(--muted-foreground)', textAlign: 'center', borderRight: '1px solid var(--border)' }}>TIME IN</th>
              <th style={{ width: '95px', padding: '10px 8px', fontSize: '11px', fontWeight: '800', color: 'var(--muted-foreground)', textAlign: 'center', borderRight: '1px solid var(--border)' }}>TIME OUT</th>
              <th style={{ width: '105px', padding: '10px 8px', fontSize: '11px', fontWeight: '800', color: 'var(--muted-foreground)', textAlign: 'center', borderRight: isAdmin ? '1px solid var(--border)' : 'none' }}>MODE</th>
              {isAdmin && <th style={{ width: '70px', padding: '10px 6px', fontSize: '11px', fontWeight: '800', color: 'var(--muted-foreground)', textAlign: 'center' }}>ACTION</th>}
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr>
                <td colSpan={isAdmin ? 10 : 9} className="table-loading-cell" style={{ textAlign: 'center', padding: '2.5rem' }}>
                  Loading attendance records...
                </td>
              </tr>
            ) : filteredEmployees.length === 0 ? (
              <tr>
                <td colSpan={isAdmin ? 10 : 9} className="table-empty-cell" style={{ textAlign: 'center', padding: '2.5rem' }}>
                  No staff found matching selected filter.
                </td>
              </tr>
            ) : (
              filteredEmployees.map((emp, idx) => {
                const state = attendanceState[emp.id] || { present: false };
                const isPresent = !!state.present;
                const normRole = normalizeDepartment(emp.job_role);
                const isSelf = emp.id === user?.id || (user?.employee_id && emp.employee_id?.toLowerCase() === user.employee_id.toLowerCase());
                const wfhPermittedForEmp = Boolean(isAdmin || emp.wfh_enabled || emp.dashboard_access);
                const rowLocked = !isAdmin && !canEmployeeEditSelectedRow;

                return (
                  <tr
                    key={emp.id}
                    style={{
                      background: isSelf ? 'rgba(245, 158, 11, 0.12)' : (isPresent ? 'rgba(16, 185, 129, 0.08)' : 'var(--card)'),
                      borderBottom: '1px solid var(--border)',
                      borderLeft: isSelf ? '4px solid #f59e0b' : 'none',
                      transition: 'background 0.15s',
                    }}
                  >
                    {/* Excel Checkbox Tick */}
                    <td style={{ textAlign: 'center', padding: '8px 4px', borderRight: '1px solid var(--border)' }}>
                      <input
                        type="checkbox"
                        checked={isPresent}
                        disabled={rowLocked}
                        onChange={() => toggleEmployee(emp.id)}
                        style={{
                          width: '18px',
                          height: '18px',
                          accentColor: '#16a34a',
                          cursor: rowLocked ? 'not-allowed' : 'pointer',
                        }}
                        title={rowLocked ? 'Attendance locked for this date' : isPresent ? 'Tick (Present) - click to mark absent' : 'Unticked (Absent) - click to mark present'}
                      />
                    </td>

                    {/* Serial Number */}
                    <td style={{ textAlign: 'center', fontSize: '11px', fontWeight: '700', color: 'var(--muted-foreground)', borderRight: '1px solid var(--border)' }}>
                      {idx + 1}
                    </td>

                    {/* Employee ID */}
                    <td style={{ fontSize: '11px', fontWeight: '800', color: 'var(--foreground)', borderRight: '1px solid var(--border)', padding: '8px' }}>
                      <span style={{ background: 'var(--muted)', padding: '2px 6px', borderRadius: '4px' }}>
                        {emp.employee_id}
                      </span>
                    </td>

                    {/* Employee Details */}
                    <td style={{ borderRight: '1px solid var(--border)', padding: '8px' }}>
                      <div className="emp-row-info" style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <div className="emp-avatar-circle" style={{ width: '28px', height: '28px', borderRadius: '50%', background: 'var(--muted)', overflow: 'hidden', flexShrink: 0 }}>
                          {emp.avatar_url ? (
                            <img src={emp.avatar_url} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                          ) : (
                            <span style={{ fontSize: '12px', fontWeight: '800' }}>{emp.name.charAt(0).toUpperCase()}</span>
                          )}
                        </div>
                        <strong className="emp-name-text" style={{ fontSize: '12px', color: 'var(--foreground)' }}>{emp.name}</strong>
                        {isSelf && (
                          <span style={{ fontSize: '9px', fontWeight: '800', background: '#f59e0b', color: '#0f172a', padding: '1px 5px', borderRadius: '4px', flexShrink: 0 }}>
                            YOU
                          </span>
                        )}
                      </div>
                    </td>

                    {/* Department / Role */}
                    <td style={{ textAlign: 'center', borderRight: '1px solid var(--border)', padding: '6px 8px' }}>
                      <span className="emp-role-center-badge" style={{ fontSize: '10px', padding: '2px 8px', borderRadius: '999px', background: 'var(--muted)', color: 'var(--foreground)' }}>
                        {normRole}
                      </span>
                    </td>

                    {/* Status Badge */}
                    <td style={{ textAlign: 'center', borderRight: '1px solid var(--border)', padding: '6px 8px' }}>
                      <span
                        onClick={() => {
                          if (!rowLocked) toggleEmployee(emp.id);
                        }}
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '4px',
                          padding: '3px 8px',
                          borderRadius: '6px',
                          fontSize: '11px',
                          fontWeight: '800',
                          cursor: rowLocked ? 'default' : 'pointer',
                          background: isPresent ? 'rgba(16, 185, 129, 0.16)' : 'rgba(239, 68, 68, 0.16)',
                          color: isPresent ? '#10b981' : '#ef4444',
                          border: isPresent ? '1px solid rgba(16, 185, 129, 0.35)' : '1px solid rgba(239, 68, 68, 0.35)',
                        }}
                      >
                        {isPresent ? '✓ Present' : '✕ Absent'}
                      </span>
                    </td>

                    {/* Time In */}
                    <td style={{ textAlign: 'center', borderRight: '1px solid var(--border)', padding: '4px 6px' }}>
                      <input
                        type="time"
                        value={state.check_in || '09:00'}
                        disabled={!isPresent || rowLocked}
                        onChange={(e) => setEmployeeTime(emp.id, e.target.value)}
                        style={{
                          fontSize: '11px',
                          padding: '3px 4px',
                          borderRadius: '6px',
                          border: '1px solid var(--border)',
                          width: '82px',
                          background: isPresent ? 'var(--input-bg, var(--card))' : 'var(--surface-subtle)',
                          color: isPresent ? 'var(--foreground)' : 'var(--muted-foreground)',
                        }}
                      />
                    </td>

                    {/* Time Out */}
                    <td style={{ textAlign: 'center', borderRight: '1px solid var(--border)', padding: '4px 6px', fontSize: '11px', fontWeight: 700, color: state.check_out ? 'var(--foreground)' : 'var(--muted-foreground)' }}>
                      {isPresent && state.check_out ? formatHHMMDisplay(state.check_out) : '--:--'}
                    </td>

                    {/* Mode (Office / WFH) */}
                    <td style={{ textAlign: 'center', borderRight: isAdmin ? '1px solid var(--border)' : 'none', padding: '4px 6px' }}>
                      <select
                        value={state.attendance_type || 'office'}
                        disabled={!isPresent || rowLocked}
                        onChange={(e) => setEmployeeType(emp.id, e.target.value)}
                        style={{
                          fontSize: '11px',
                          padding: '3px 6px',
                          borderRadius: '6px',
                          border: '1px solid var(--border)',
                          background: isPresent ? 'var(--input-bg, var(--card))' : 'var(--surface-subtle)',
                          color: isPresent ? 'var(--foreground)' : 'var(--muted-foreground)',
                          cursor: isPresent && !rowLocked ? 'pointer' : 'default',
                        }}
                      >
                        <option value="office">Office</option>
                        <option value="wfh" disabled={!wfhPermittedForEmp}>
                          {wfhPermittedForEmp ? 'WFH' : 'WFH (Admin Only)'}
                        </option>
                      </select>
                    </td>

                    {/* Action (Correct) - Admin Only */}
                    {isAdmin && (
                      <td style={{ textAlign: 'center', padding: '6px 4px' }}>
                        <button
                          type="button"
                          onClick={() => openCorrectionModal(emp)}
                          title="Edit / Correct record"
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '2px',
                            padding: '3px 7px',
                            borderRadius: '6px',
                            fontSize: '11px',
                            fontWeight: 600,
                            background: 'var(--surface-subtle)',
                            border: '1px solid var(--border)',
                            color: 'var(--foreground)',
                            cursor: 'pointer',
                          }}
                        >
                          <Edit3 size={11} />
                          <span>Edit</span>
                        </button>
                      </td>
                    )}
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Prominent Single Bottom Save Button */}
      {canEmployeeEditSelectedRow && (
        <div style={{ marginTop: '0.85rem', width: '100%', display: 'flex', flexDirection: 'column', gap: '0.5rem', alignItems: 'center' }}>
          {hasUnsavedChanges && (
            <span style={{ fontSize: '12px', color: 'var(--warning)', fontWeight: 600 }}>
              * Changes pending. Tap below to save attendance.
            </span>
          )}
          <button
            type="button"
            className="mobile-save-attendance-btn"
            onClick={handleSave}
            disabled={saving || loading}
            style={{
              width: '100%',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '8px',
              padding: '14px 24px',
              borderRadius: '12px',
              background: hasUnsavedChanges ? '#16a34a' : '#0f172a',
              color: '#ffffff',
              fontWeight: '800',
              fontSize: '14px',
              boxShadow: hasUnsavedChanges ? '0 6px 18px rgba(22, 163, 74, 0.4)' : '0 4px 12px rgba(0,0,0,0.15)',
              border: 'none',
              cursor: saving ? 'wait' : 'pointer',
              transition: 'all 0.2s ease',
            }}
          >
            <Save size={18} />
            {saving ? 'SAVING ATTENDANCE...' : hasUnsavedChanges ? 'SAVE ATTENDANCE (CHANGES PENDING *)' : 'SAVE ATTENDANCE'}
          </button>
        </div>
      )}

      {/* ------------------------------------------------------------- */}
      {/* ATTENDANCE CORRECTION MODAL (Requirement 16) */}
      {/* ------------------------------------------------------------- */}
      {correctionTarget && (
        <div className="custom-toast-backdrop" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 9999 }}>
          <div className="glass-card" style={{ background: 'var(--card)', maxWidth: '440px', width: '92%', borderRadius: '20px', padding: '1.75rem', boxShadow: 'var(--shadow-lg)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
              <div>
                <h3 style={{ fontSize: '1.2rem', fontWeight: 800, margin: 0, color: 'var(--foreground)' }}>
                  Attendance Correction
                </h3>
                <span style={{ fontSize: '12px', color: 'var(--muted-foreground)' }}>
                  {correctionTarget.emp.name} ({correctionTarget.emp.employee_id})
                </span>
              </div>
              <button
                onClick={() => setCorrectionTarget(null)}
                style={{ background: 'transparent', border: 'none', cursor: 'pointer', padding: '4px' }}
              >
                <X size={20} className="text-slate-400" />
              </button>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
              <div>
                <label style={{ fontSize: '11px', fontWeight: 700, color: 'var(--muted-foreground)', textTransform: 'uppercase' }}>
                  Date
                </label>
                <input
                  type="text"
                  disabled
                  value={selectedDate}
                  style={{ width: '100%', padding: '8px 12px', borderRadius: '8px', border: '1px solid var(--border)', background: 'var(--input-bg)', color: 'var(--foreground)', fontSize: '13px', fontWeight: 600 }}
                />
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem' }}>
                <div>
                  <label style={{ fontSize: '11px', fontWeight: 700, color: 'var(--muted-foreground)', textTransform: 'uppercase' }}>
                    Check-In Time
                  </label>
                  <input
                    type="time"
                    value={corrCheckIn}
                    onChange={(e) => setCorrCheckIn(e.target.value)}
                    style={{ width: '100%', padding: '8px 10px', borderRadius: '8px', border: '1px solid var(--border)', background: 'var(--input-bg, var(--card))', color: 'var(--foreground)', fontSize: '13px' }}
                  />
                </div>

                <div>
                  <label style={{ fontSize: '11px', fontWeight: 700, color: 'var(--muted-foreground)', textTransform: 'uppercase' }}>
                    Check-Out Time
                  </label>
                  <input
                    type="time"
                    value={corrCheckOut}
                    onChange={(e) => setCorrCheckOut(e.target.value)}
                    style={{ width: '100%', padding: '8px 10px', borderRadius: '8px', border: '1px solid var(--border)', background: 'var(--input-bg, var(--card))', color: 'var(--foreground)', fontSize: '13px' }}
                  />
                </div>
              </div>

              <div>
                <label style={{ fontSize: '11px', fontWeight: 700, color: 'var(--muted-foreground)', textTransform: 'uppercase' }}>
                  Attendance Status
                </label>
                <select
                  value={corrStatus === 'absent' ? 'absent' : 'present'}
                  onChange={(e) => setCorrStatus(e.target.value)}
                  style={{ width: '100%', padding: '8px 12px', borderRadius: '8px', border: '1px solid var(--border)', background: 'var(--input-bg, var(--card))', color: 'var(--foreground)', fontSize: '13px', fontWeight: 600 }}
                >
                  <option value="present">✓ Present</option>
                  <option value="absent">✕ Absent</option>
                </select>
              </div>

              <div>
                <label style={{ fontSize: '11px', fontWeight: 700, color: '#ef4444', textTransform: 'uppercase', display: 'flex', alignItems: 'center', gap: '4px' }}>
                  <AlertCircle size={13} /> Reason for Correction (Mandatory Audit Trail)
                </label>
                <textarea
                  value={corrReason}
                  onChange={(e) => setCorrReason(e.target.value)}
                  placeholder="e.g. Forgot to scan barcode at checkout, system maintenance, verified by manager..."
                  rows={3}
                  style={{ width: '100%', padding: '8px 10px', borderRadius: '8px', border: '1px solid var(--border)', background: 'var(--input-bg, var(--card))', color: 'var(--foreground)', fontSize: '12px', marginTop: '4px', resize: 'vertical' }}
                />
              </div>

              {corrError && (
                <div style={{ color: '#ef4444', fontSize: '12px', fontWeight: 600, background: 'rgba(239, 68, 68, 0.12)', border: '1px solid rgba(239, 68, 68, 0.3)', padding: '6px 10px', borderRadius: '8px' }}>
                  {corrError}
                </div>
              )}

              <div style={{ display: 'flex', gap: '0.5rem', justifyContent: 'flex-end', marginTop: '0.5rem' }}>
                <button
                  type="button"
                  onClick={() => setCorrectionTarget(null)}
                  style={{ padding: '8px 16px', borderRadius: '10px', border: '1px solid var(--border)', background: 'var(--surface-subtle)', color: 'var(--foreground)', fontSize: '13px', cursor: 'pointer', fontWeight: 600 }}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleSaveCorrection}
                  disabled={corrSaving}
                  style={{ padding: '8px 20px', borderRadius: '10px', border: 'none', background: 'linear-gradient(135deg, #10b981 0%, #059669 100%)', color: '#fff', fontSize: '13px', cursor: 'pointer', fontWeight: 700 }}
                >
                  {corrSaving ? 'Saving...' : 'Save & Record Audit'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
