import React, { useState, useEffect, useMemo } from 'react';
import { supabase } from '../../../lib/supabase';
import { useAuth } from '../../../context/AuthContext';
import { useAttendance } from '../../../context/AttendanceContext';
import { useToast } from '../../../context/ToastContext';
import { 
  CheckCircle2, 
  CheckSquare, 
  Square, 
  Save, 
  Clock, 
  Building2, 
  Home, 
  Loader2, 
  ShieldCheck, 
  Sparkles,
  Check,
  AlertCircle
} from 'lucide-react';
import { formatTime12 } from '../attendanceService';
import { calculateCheckInLateStatus, resolveRecordPunctuality } from '../../../utils/attendancePolicy';
import './EmployeeManualAttendance.css';

// Helper to get local date string YYYY-MM-DD
const getLocalDateString = (date = new Date()) => {
  const offset = date.getTimezoneOffset();
  const localDate = new Date(date.getTime() - (offset * 60 * 1000));
  return localDate.toISOString().split('T')[0];
};

export default function EmployeeManualAttendance({ todayRecord, onSaved }) {
  const { user } = useAuth();
  const { checkIn, isWorking } = useAttendance();
  const { success, error: toastError } = useToast();

  const [markedPresent, setMarkedPresent] = useState(true);
  const [attendanceType, setAttendanceType] = useState('office'); // 'office' | 'wfh'
  const [saving, setSaving] = useState(false);
  const [liveClock, setLiveClock] = useState(new Date());

  // WFH capability check
  const wfhAllowed = Boolean(user?.wfh_enabled || user?.dashboard_access);

  // Live ticking clock
  useEffect(() => {
    const timer = setInterval(() => setLiveClock(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  const checkInTime = todayRecord?.check_in || todayRecord?.check_in_time;
  const checkOutTime = todayRecord?.check_out || todayRecord?.check_out_time;
  const isAlreadyPresent = !!checkInTime || isWorking;
  const isCompleted = !!checkOutTime;

  // Handle manual attendance submission
  const handleSaveAttendance = async () => {
    if (!user?.id) {
      toastError('User session not found. Please log in again.', 'Auth Error');
      return;
    }

    if (!markedPresent) {
      toastError('Please tick "Mark as Present" before saving.', 'Attendance');
      return;
    }

    try {
      setSaving(true);
      const todayStr = getLocalDateString();
      const now = new Date();
      const nowIso = now.toISOString();

      // 09:00 AM start time, 09:00 AM - 09:30 AM on-time window (> 09:30 AM is Late)
      const { lateMinutes, status } = calculateCheckInLateStatus(now);

      // 1. Check if an attendance record exists for today
      const { data: existing } = await supabase
        .from('attendance')
        .select('id, check_in, check_in_time, status')
        .eq('employee_id', user.id)
        .or(`attendance_date.eq.${todayStr},date.eq.${todayStr}`)
        .maybeSingle();

      const recordPayload = {
        employee_id: user.id,
        date: todayStr,
        attendance_date: todayStr,
        status: status,
        check_in: existing?.check_in || existing?.check_in_time || nowIso,
        check_in_time: existing?.check_in || existing?.check_in_time || nowIso,
        check_out: null,
        check_out_time: null,
        total_hours: 0,
        late_minutes: lateMinutes,
        attendance_type: attendanceType,
        scan_method: 'manual',
        updated_at: nowIso,
      };

      if (existing) {
        const { error: updateErr } = await supabase
          .from('attendance')
          .update(recordPayload)
          .eq('id', existing.id);

        if (updateErr) throw updateErr;
      } else {
        const { error: insertErr } = await supabase
          .from('attendance')
          .insert(recordPayload);

        if (insertErr) throw insertErr;
      }

      // 2. Trigger instant local attendance context check-in so shift timer runs
      try {
        if (checkIn) {
          await checkIn(attendanceType);
        }
      } catch (ctxErr) {
        console.warn('Local AttendanceContext check-in notice:', ctxErr);
      }

      // 3. Notify Admin in notifications table for instant alert
      try {
        await supabase.from('notifications').insert({
          title: 'Manual Attendance Marked',
          message: `${user.name || 'Employee'} marked Present (${attendanceType.toUpperCase()}) at ${now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`,
          type: 'attendance',
          recipient_role: 'admin',
          is_read: false,
          created_at: nowIso,
        });
      } catch (notifErr) {
        console.warn('Admin notification insert notice:', notifErr.message);
      }

      // 4. Dispatch browser custom event for instant same-window component updates
      window.dispatchEvent(new CustomEvent('attendance_updated', {
        detail: { employee_id: user.id, status, attendance_type: attendanceType }
      }));

      // 5. Notify parent component to reload state
      if (onSaved) {
        await onSaved();
      }

      success(
        `Your attendance has been recorded as PRESENT (${attendanceType.toUpperCase()})! Admin portal updated instantly.`,
        'Attendance Saved ✓'
      );
    } catch (err) {
      console.error('Error saving manual attendance:', err);
      toastError(err.message || 'Failed to save attendance. Please try again.', 'Save Error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="emp-manual-att-card">
      <div className="emp-manual-header">
        <div className="emp-manual-header-left">
          <div className="emp-manual-icon-box">
            <CheckCircle2 size={20} className="text-emerald-500" />
          </div>
          <div>
            <h3 className="emp-manual-title">Manual Attendance Marking</h3>
            <p className="emp-manual-sub">
              Tick present and save to instantly update your status in the Admin Portal
            </p>
          </div>
        </div>
        <div className="emp-manual-sync-pill">
          <span className="emp-manual-pulse-dot"></span>
          <span>Instant Admin Sync</span>
        </div>
      </div>

      {/* IF ALREADY MARKED PRESENT TODAY */}
      {isAlreadyPresent ? (
        <div className="emp-manual-confirmed-box">
          <div className="emp-manual-confirmed-badge">
            <div className="emp-manual-check-circle">
              <Check size={22} className="text-white" />
            </div>
            <div>
              <div className="emp-manual-confirmed-title">
                {isCompleted ? 'Shift Completed Today' : 'You are marked PRESENT for Today'}
              </div>
              <div className="emp-manual-confirmed-meta">
                <span>Check-In: <strong>{formatTime12(checkInTime)}</strong></span>
                <span className="emp-manual-dot-sep">•</span>
                <span>Mode: <strong>{todayRecord?.attendance_type === 'wfh' ? 'Work From Home (WFH)' : 'Office'}</strong></span>
                {resolveRecordPunctuality(todayRecord).isLate && (
                  <>
                    <span className="emp-manual-dot-sep">•</span>
                    <span className="text-amber-600 font-semibold">Late ({resolveRecordPunctuality(todayRecord).lateMinutes}m)</span>
                  </>
                )}
              </div>
            </div>
          </div>
          <div className="emp-manual-confirmed-tag">
            <ShieldCheck size={14} />
            <span>Admin Portal: PRESENT (Live)</span>
          </div>
        </div>
      ) : (
        /* IF NOT YET CHECKED IN: SHOW TICK OPTION & SAVE BUTTON */
        <div className="emp-manual-body">
          {/* 1. TICK CHECKBOX CARD */}
          <div 
            className={`emp-manual-tick-row ${markedPresent ? 'active' : ''}`}
            onClick={() => setMarkedPresent(prev => !prev)}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === ' ' || e.key === 'Enter') {
                e.preventDefault();
                setMarkedPresent(prev => !prev);
              }
            }}
          >
            <div className={`emp-manual-custom-checkbox ${markedPresent ? 'checked' : ''}`}>
              {markedPresent ? <Check size={16} strokeWidth={3} className="text-white" /> : null}
            </div>

            <div className="emp-manual-tick-text">
              <span className="emp-manual-tick-label">Mark as Present</span>
              <span className="emp-manual-tick-hint">
                {markedPresent ? '✓ Marked as Present for today’s shift' : 'Click to tick and mark present'}
              </span>
            </div>

            <div className="emp-manual-time-badge">
              <Clock size={13} />
              <span>{liveClock.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
            </div>
          </div>

          {/* 2. MODE SELECTION (OFFICE / WFH) */}
          <div className="emp-manual-mode-section">
            <span className="emp-manual-mode-label">Working Mode:</span>
            <div className="emp-manual-mode-buttons">
              <button
                type="button"
                className={`emp-manual-mode-btn ${attendanceType === 'office' ? 'active' : ''}`}
                onClick={() => setAttendanceType('office')}
              >
                <Building2 size={16} />
                <span>Office</span>
              </button>

              <button
                type="button"
                className={`emp-manual-mode-btn ${attendanceType === 'wfh' ? 'active' : ''}`}
                onClick={() => {
                  if (!wfhAllowed) {
                    toastError('Work From Home is not enabled for your account. Please consult admin.', 'WFH Restricted');
                    return;
                  }
                  setAttendanceType('wfh');
                }}
                title={!wfhAllowed ? 'WFH permission not granted by Admin' : 'Work from home mode'}
              >
                <Home size={16} />
                <span>Work From Home (WFH)</span>
                {!wfhAllowed && <span className="emp-manual-locked-pill">Locked</span>}
              </button>
            </div>
          </div>

          {/* 3. SAVE ATTENDANCE BUTTON */}
          <div className="emp-manual-actions">
            <button
              type="button"
              className="emp-manual-save-btn"
              onClick={handleSaveAttendance}
              disabled={saving || !markedPresent}
            >
              {saving ? (
                <>
                  <Loader2 size={18} className="animate-spin" />
                  <span>Saving Attendance...</span>
                </>
              ) : (
                <>
                  <Check size={18} strokeWidth={2.5} />
                  <span>Save Attendance</span>
                </>
              )}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
