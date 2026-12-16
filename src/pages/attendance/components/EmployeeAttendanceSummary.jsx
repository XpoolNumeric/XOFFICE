import React, { useState, useEffect, useCallback } from 'react';
import {
  Clock,
  Play,
  Square,
  RotateCcw,
  Home,
} from 'lucide-react';
import {
  getEmployeeAttendanceHistory,
  formatDuration,
  formatTime12,
} from '../attendanceService';
import { resolveRecordWithSixPmAutoCheckout } from '../../../services/autoCheckoutService';
import { aggregateAttendanceByDate } from '../../../utils/attendance';
import { computeSessionsSummary } from '../../../utils/attendanceSessions';
import { resolveRecordPunctuality } from '../../../utils/attendancePolicy';
import { isNetworkPaused, logUnexpectedWarn, onNetworkRecovered } from '../../../utils/networkGuard';
import { useAuth } from '../../../context/AuthContext';

export default function EmployeeAttendanceSummary({
  scans = [],
  user: propUser,
  onPerformScan,
}) {
  const { user: authUser } = useAuth();
  const user = propUser || authUser;

  const [history, setHistory] = useState([]);
  const [loadingHistory, setLoadingHistory] = useState(true);
  const [sessionTimer, setSessionTimer] = useState('00:00:00');
  const [todayWorkedFormatted, setTodayWorkedFormatted] = useState('00h 00m');
  const [actionBusy, setActionBusy] = useState(false);

  // WFH Permission status
  const wfhEnabled = Boolean(user?.wfh_enabled || user?.dashboard_access);

  // Find today's record for this employee
  const todayRecord = scans.find(
    (s) =>
      s.employee_id === user?.id ||
      (user?.employee_id && s.employee?.employee_id?.toLowerCase() === user.employee_id.toLowerCase())
  );

  const sessionSummary = computeSessionsSummary(todayRecord);
  const workSessions = sessionSummary.sessions || [];
  const checkInTime = sessionSummary.firstCheckIn || todayRecord?.check_in || todayRecord?.check_in_time;
  const checkOutTime = todayRecord?.check_out || todayRecord?.check_out_time;
  const activeSessionStart = sessionSummary.activeSessionStart || checkInTime;
  const completedHoursBeforeActive = Number(sessionSummary.completedHours || 0);

  const isCheckedIn = !!checkInTime;
  const isCheckedOut = !!checkOutTime || todayRecord?.status === 'completed';
  const isOnBreak = !!(todayRecord?.break_start && !todayRecord?.break_end);
  const isWfh = todayRecord?.attendance_type === 'wfh';

  // Live Timer for Current Active Session + Cumulative Today Total (Session 1 + Session 2 + live)
  useEffect(() => {
    if (!isCheckedIn || isCheckedOut) {
      setSessionTimer('00:00:00');
      const closedHours = Math.max(completedHoursBeforeActive, Number(todayRecord?.total_hours || 0));
      setTodayWorkedFormatted(closedHours > 0 ? formatDuration(closedHours) : '00h 00m');
      return;
    }

    const updateTick = () => {
      const start = new Date(activeSessionStart || checkInTime).getTime();
      const now = Date.now();
      const diffSec = Math.max(0, Math.floor((now - start) / 1000));

      const h = Math.floor(diffSec / 3600);
      const m = Math.floor((diffSec % 3600) / 60);
      const s = diffSec % 60;

      // Current active session timer: HH:MM:SS
      setSessionTimer(
        `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
      );

      // Total worked today: prior sessions + current live session
      const totalTodayHours = completedHoursBeforeActive + (diffSec / 3600);
      setTodayWorkedFormatted(formatDuration(totalTodayHours));
    };

    updateTick();
    const interval = setInterval(updateTick, 1000);
    return () => clearInterval(interval);
  }, [activeSessionStart, checkInTime, isCheckedIn, isCheckedOut, completedHoursBeforeActive, todayRecord]);

  // Load employee's personal history (strictly deduplicated: max 1 row per date)
  const loadHistory = useCallback(async () => {
    if (!user?.id || isNetworkPaused()) {
      setLoadingHistory(false);
      return;
    }
    try {
      setLoadingHistory(true);
      const records = await getEmployeeAttendanceHistory(user.id, 30);
      const uniqueByDate = aggregateAttendanceByDate(
        (records || []).map((r) => resolveRecordWithSixPmAutoCheckout(r))
      );
      uniqueByDate.sort((a, b) =>
        String(b.attendance_date || b.date || '').localeCompare(
          String(a.attendance_date || a.date || '')
        )
      );
      setHistory(uniqueByDate);
    } catch (err) {
      logUnexpectedWarn('Error loading employee history:', err);
    } finally {
      setLoadingHistory(false);
    }
  }, [user?.id]);

  useEffect(() => {
    loadHistory();
    return onNetworkRecovered(() => {
      loadHistory();
    });
  }, [loadHistory, todayRecord]);

  // Check In / Stop / Resume handler
  const handleCheckInClick = async (isWfhAction = false) => {
    if (!user?.employee_id || actionBusy) return;
    try {
      setActionBusy(true);
      await onPerformScan(user.employee_id, isWfhAction ? 'wfh' : 'office');
    } finally {
      setActionBusy(false);
    }
  };

  // Greeting based on hour
  const currentHour = new Date().getHours();
  const greeting = currentHour < 12 ? 'Good Morning' : currentHour < 17 ? 'Good Afternoon' : 'Good Evening';

  return (
    <section className="employee-attendance-container" style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
      {/* 1. Personalized Header Banner */}
      <div className="glass-card" style={{ padding: '1.5rem', borderRadius: '16px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '1rem' }}>
        <div>
          <h2 style={{ fontSize: '1.4rem', fontWeight: 700, margin: 0, color: 'var(--foreground)' }}>
            {greeting}, <span style={{ color: '#f59e0b' }}>{user?.name}</span> 👋
          </h2>
          <p style={{ margin: '0.25rem 0 0 0', fontSize: '0.85rem', color: 'var(--muted-foreground)' }}>
            {user?.job_role || 'Employee'} • ID: <code>{user?.employee_id}</code>
          </p>
        </div>

        <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'center' }}>
          <span
            className={`live-state-pill ${
              isCheckedOut
                ? 'completed'
                : isCheckedIn
                ? isOnBreak
                  ? 'break'
                  : 'working'
                : 'ready'
            }`}
            style={{ padding: '6px 14px', borderRadius: '20px', fontSize: '12px', fontWeight: 700 }}
          >
            {isCheckedOut
              ? '✓ SHIFT COMPLETED'
              : isCheckedIn
              ? isOnBreak
                ? '☕ BREAK IN PROGRESS'
                : '● LIVE WORKING'
              : '○ NOT CHECKED IN'}
          </span>
          {isWfh && (
            <span style={{ background: '#ede9fe', color: '#6d28d9', padding: '6px 12px', borderRadius: '20px', fontSize: '12px', fontWeight: 600, display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
              <Home size={13} /> WFH
            </span>
          )}
        </div>
      </div>

      {/* 2. Today's Attendance Primary Control Panel (Supports Start, Stop & Unlimited Same-Day Resumes) */}
      <div className="employee-status-card glass-card" style={{ padding: '1.5rem', borderRadius: '20px' }}>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: '1rem', marginBottom: '1.25rem' }}>
          {/* First Check-In Today */}
          <div style={{ background: 'var(--surface-subtle)', padding: '1rem', borderRadius: '14px', border: '1px solid var(--border)' }}>
            <span style={{ fontSize: '11px', textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--muted-foreground)', fontWeight: 600 }}>
              First Check-In Today
            </span>
            <div style={{ fontSize: '1.5rem', fontWeight: 800, marginTop: '0.25rem', color: isCheckedIn ? '#10b981' : 'var(--muted-foreground)' }}>
              {formatTime12(checkInTime)}
            </div>
            {resolveRecordPunctuality(todayRecord).isLate && (
              <span style={{ fontSize: '11px', color: '#f59e0b', fontWeight: 600 }}>
                ⚠️ Late by {resolveRecordPunctuality(todayRecord).lateMinutes}m
              </span>
            )}
          </div>

          {/* Current Session Live Timer */}
          <div style={{ background: 'var(--surface-subtle)', padding: '1rem', borderRadius: '14px', border: '1px solid var(--border)' }}>
            <span style={{ fontSize: '11px', textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--muted-foreground)', fontWeight: 600 }}>
              {isCheckedIn && !isCheckedOut
                ? `Current Session (Session ${Math.max(1, workSessions.length)})`
                : 'Current Session Timer'}
            </span>
            <div style={{ fontSize: '1.5rem', fontWeight: 800, marginTop: '0.25rem', fontFamily: 'monospace', color: isCheckedIn && !isCheckedOut ? '#3b82f6' : 'var(--muted-foreground)' }}>
              {sessionTimer}
            </div>
            <span style={{ fontSize: '11px', color: 'var(--muted-foreground)' }}>
              {isCheckedIn && !isCheckedOut
                ? `Started ${formatTime12(activeSessionStart)}`
                : isCheckedOut
                ? 'Stopped • Click Resume to continue'
                : 'Starts on check-in'}
            </span>
          </div>

          {/* Total Worked Today (Session 1 + Session 2 + live) */}
          <div style={{ background: 'var(--surface-subtle)', padding: '1rem', borderRadius: '14px', border: '1px solid var(--border)' }}>
            <span style={{ fontSize: '11px', textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--muted-foreground)', fontWeight: 600 }}>
              Total Worked Today
            </span>
            <div style={{ fontSize: '1.5rem', fontWeight: 800, marginTop: '0.25rem', color: '#8b5cf6' }}>
              {todayWorkedFormatted}
            </div>
            <span style={{ fontSize: '11px', color: 'var(--muted-foreground)' }}>
              {workSessions.length > 1
                ? `Combined (${workSessions.length} sessions)`
                : 'Live session included'}
            </span>
          </div>
        </div>

        {/* Multi-Session Breakdown Pills */}
        {workSessions.length > 0 && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', marginBottom: '1.15rem' }}>
            {workSessions.map((sess, idx) => {
              const sNum = idx + 1;
              const sIn = formatTime12(sess.check_in);
              const sOut = sess.check_out ? formatTime12(sess.check_out) : 'Working...';
              const sDur = sess.check_out ? formatDuration(sess.duration_hours) : 'Live';
              return (
                <div
                  key={`emp-sess-${sNum}-${sess.check_in}`}
                  style={{
                    fontSize: '12px',
                    padding: '5px 11px',
                    borderRadius: '10px',
                    border: '1px solid var(--border)',
                    background: sess.check_out ? 'var(--surface-subtle)' : 'rgba(16, 185, 129, 0.12)',
                    color: 'var(--foreground)',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '6px',
                  }}
                >
                  <strong style={{ color: sess.check_out ? '#f59e0b' : '#10b981' }}>S{sNum}:</strong>
                  <span>{sIn} → {sOut}</span>
                  <span style={{ color: 'var(--muted-foreground)', fontWeight: 600 }}>({sDur})</span>
                </div>
              );
            })}
          </div>
        )}

        {/* Session Control Actions */}
        {!isCheckedIn ? (
          <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap', justifyContent: 'center' }}>
            <button
              type="button"
              className="emp-btn btn-checkin"
              disabled={actionBusy}
              onClick={() => handleCheckInClick(false)}
              style={{ display: 'inline-flex', alignItems: 'center', gap: '0.5rem', padding: '0.75rem 1.75rem', borderRadius: '12px', fontSize: '14px', fontWeight: 700, background: 'linear-gradient(135deg, #10b981 0%, #059669 100%)', color: '#fff', border: 'none', cursor: actionBusy ? 'wait' : 'pointer', minHeight: '44px' }}
            >
              <Play size={16} fill="white" />
              <span>Check-In (Office)</span>
            </button>

            <button
              type="button"
              className="emp-btn btn-wfh"
              onClick={() => handleCheckInClick(true)}
              disabled={!wfhEnabled || actionBusy}
              title={!wfhEnabled ? 'Work From Home is not enabled for your account by Admin' : 'Clock in with Work From Home status'}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '0.5rem',
                padding: '0.75rem 1.5rem',
                borderRadius: '12px',
                fontSize: '14px',
                fontWeight: 700,
                background: wfhEnabled ? 'linear-gradient(135deg, #8b5cf6 0%, #6d28d9 100%)' : 'var(--muted)',
                color: wfhEnabled ? '#fff' : 'var(--muted-foreground)',
                border: 'none',
                cursor: wfhEnabled ? 'pointer' : 'not-allowed',
                minHeight: '44px',
              }}
            >
              <Home size={16} />
              <span>Work From Home (WFH)</span>
            </button>
          </div>
        ) : !isCheckedOut ? (
          <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap', justifyContent: 'center' }}>
            <button
              type="button"
              disabled={actionBusy}
              onClick={() => handleCheckInClick(isWfh)}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '0.5rem',
                padding: '0.75rem 1.75rem',
                borderRadius: '12px',
                fontSize: '14px',
                fontWeight: 700,
                background: 'linear-gradient(135deg, #ef4444 0%, #dc2626 100%)',
                color: '#fff',
                border: 'none',
                cursor: actionBusy ? 'wait' : 'pointer',
                minHeight: '44px',
              }}
            >
              <Square size={15} fill="white" />
              <span>Stop / Check-Out (Session {Math.max(1, workSessions.length)})</span>
            </button>
          </div>
        ) : (
          <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap', justifyContent: 'center' }}>
            <button
              type="button"
              disabled={actionBusy}
              onClick={() => handleCheckInClick(false)}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '0.5rem',
                padding: '0.75rem 1.75rem',
                borderRadius: '12px',
                fontSize: '14px',
                fontWeight: 700,
                background: 'linear-gradient(135deg, #10b981 0%, #059669 100%)',
                color: '#fff',
                border: 'none',
                cursor: actionBusy ? 'wait' : 'pointer',
                minHeight: '44px',
              }}
            >
              <RotateCcw size={16} />
              <span>Resume Work (Start Session {workSessions.length + 1})</span>
            </button>

            {wfhEnabled && (
              <button
                type="button"
                disabled={actionBusy}
                onClick={() => handleCheckInClick(true)}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '0.5rem',
                  padding: '0.75rem 1.5rem',
                  borderRadius: '12px',
                  fontSize: '14px',
                  fontWeight: 700,
                  background: 'linear-gradient(135deg, #8b5cf6 0%, #6d28d9 100%)',
                  color: '#fff',
                  border: 'none',
                  cursor: actionBusy ? 'wait' : 'pointer',
                  minHeight: '44px',
                }}
              >
                <Home size={16} />
                <span>Resume WFH</span>
              </button>
            )}
          </div>
        )}
      </div>

      {/* 3. Personal History Table (Strictly 1 consolidated row per date) */}
      <div className="glass-card" style={{ padding: '1.5rem', borderRadius: '16px' }}>
        <h3 style={{ fontSize: '1rem', fontWeight: 700, marginBottom: '1rem', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
          <Clock size={18} className="text-amber-500" />
          <span>My Personal Attendance History</span>
        </h3>

        {loadingHistory ? (
          <div style={{ textAlign: 'center', padding: '2rem', color: 'var(--muted-foreground)' }}>Loading personal history...</div>
        ) : history.length === 0 ? (
          <div style={{ textAlign: 'center', padding: '2rem', color: 'var(--muted-foreground)' }}>No attendance records recorded yet.</div>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '13px' }}>
              <thead>
                <tr style={{ borderBottom: '1px solid var(--border)', color: 'var(--muted-foreground)' }}>
                  <th style={{ padding: '10px 12px' }}>Date</th>
                  <th style={{ padding: '10px 12px' }}>Check In</th>
                  <th style={{ padding: '10px 12px' }}>Check Out</th>
                  <th style={{ padding: '10px 12px' }}>Hours</th>
                  <th style={{ padding: '10px 12px' }}>Status</th>
                  <th style={{ padding: '10px 12px' }}>Type</th>
                </tr>
              </thead>
              <tbody>
                {history.map((rec) => {
                  const dateStr = rec.attendance_date || rec.date;
                  const cIn = rec.check_in || rec.check_in_time;
                  const cOut = rec.check_out || rec.check_out_time;
                  const hrs = rec.total_hours ? `${rec.total_hours}h` : '--';
                  const isCompletedRec = Boolean(cOut) || rec.status === 'completed';
                  const isWorkingRec = !isCompletedRec && rec.status === 'working';
                  const isLeaveRec = rec.status === 'leave';
                  const recPunctuality = resolveRecordPunctuality(rec);
                  const isLateRec = !isCompletedRec && recPunctuality.isLate;

                  const badgeBg = isCompletedRec || isWorkingRec || rec.status === 'present'
                    ? 'rgba(16, 185, 129, 0.16)'
                    : isLeaveRec
                    ? 'rgba(59, 130, 246, 0.16)'
                    : isLateRec
                    ? 'rgba(245, 158, 11, 0.16)'
                    : 'rgba(239, 68, 68, 0.16)';

                  const badgeColor = isCompletedRec || isWorkingRec || rec.status === 'present'
                    ? '#10b981'
                    : isLeaveRec
                    ? '#3b82f6'
                    : isLateRec
                    ? '#f59e0b'
                    : '#ef4444';

                  const badgeLabel = isCompletedRec
                    ? 'COMPLETED'
                    : isWorkingRec
                    ? 'WORKING'
                    : isLateRec
                    ? `Late (${recPunctuality.lateMinutes || 0}m)`
                    : (rec.status?.toUpperCase() || 'PRESENT');

                  return (
                    <tr key={dateStr || rec.id} style={{ borderBottom: '1px solid var(--border)' }}>
                      <td style={{ padding: '10px 12px', fontWeight: 600, whiteSpace: 'nowrap' }}>{dateStr}</td>
                      <td style={{ padding: '10px 12px', whiteSpace: 'nowrap' }}>{formatTime12(cIn)}</td>
                      <td style={{ padding: '10px 12px', whiteSpace: 'nowrap' }}>{formatTime12(cOut)}</td>
                      <td style={{ padding: '10px 12px', fontWeight: 600, whiteSpace: 'nowrap' }}>{hrs}</td>
                      <td style={{ padding: '10px 12px', whiteSpace: 'nowrap' }}>
                        <span style={{
                          padding: '3px 8px',
                          borderRadius: '10px',
                          fontSize: '11px',
                          fontWeight: 700,
                          background: badgeBg,
                          color: badgeColor,
                        }}>
                          {badgeLabel}
                        </span>
                      </td>
                      <td style={{ padding: '10px 12px' }}>
                        <span style={{ fontSize: '11px', fontWeight: 600, color: rec.attendance_type === 'wfh' ? '#8b5cf6' : 'var(--muted-foreground)' }}>
                          {rec.attendance_type === 'wfh' ? 'WFH' : 'Office'}
                        </span>
                        {(rec.source === 'GPS_AUTO' || rec.scan_method === 'GPS_AUTO') && (
                          <span style={{ marginLeft: 6, fontSize: '10px', fontWeight: 700, background: 'rgba(16, 185, 129, 0.16)', color: '#10b981', padding: '1px 6px', borderRadius: '999px' }}>
                            GPS_AUTO
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
}
