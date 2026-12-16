import React from 'react';
import {
  ScanLine,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  Clock,
  Briefcase,
  Home,
  Check,
} from 'lucide-react';

export default function ScannerResult({ result, onClear }) {
  if (!result) {
    return (
      <section className="scanner-result">
        <div className="card-top-header">
          <h3>Scanner HUD Result</h3>
          <span className="standby-tag">AWAITING SCAN</span>
        </div>

        <div className="awaiting-icon">
          <ScanLine size={32} />
        </div>

        <h4>Awaiting credential scans...</h4>
        <p className="awaiting-hint">
          Scan your Barcode or QR card, or use the camera viewfinder to authenticate.
        </p>

        <div className="scanner-shortcut-badge">
          Shortcut: <b>Alt + S</b> to focus scanner
        </div>
      </section>
    );
  }

  const isSuccess = result.success;
  const isCheckedIn = result.action === 'CHECKED_IN';
  const isResumed = Boolean(isCheckedIn && result.isResume);
  const isCheckedOut = result.action === 'CHECKED_OUT';
  const isWarning = result.action === 'ALREADY_COMPLETED';
  const isError = !isSuccess;

  const resultClass = isError ? 'error' : isWarning ? 'warning' : 'success';

  return (
    <section className={`scanner-result ${resultClass}`}>
      <div className="card-top-header">
        <h3>Scanner HUD Result</h3>
        {onClear && (
          <button className="clear-result-btn" onClick={onClear} title="Clear result">
            ✕ Clear
          </button>
        )}
      </div>

      <div className="result-body">
        {/* Status Icon Indicator */}
        <div className="result-status-badge">
          {isCheckedOut ? (
            <CheckCircle2 size={26} className="text-emerald-500" />
          ) : isCheckedIn ? (
            <Check size={26} className={result.status === 'late' && !isResumed ? 'text-amber-500' : 'text-emerald-500'} />
          ) : isWarning ? (
            <AlertTriangle size={26} className="text-amber-500" />
          ) : (
            <XCircle size={26} className="text-rose-500" />
          )}
        </div>

        {/* Employee Avatar */}
        <div className="result-avatar">
          {result.employee?.avatar_url ? (
            <img
              src={result.employee.avatar_url}
              alt={result.employee.name}
              className="avatar-img"
            />
          ) : (
            <span>
              {result.employee?.name?.charAt(0)?.toUpperCase() || '?'}
            </span>
          )}
        </div>

        <h2 className="result-name">{result.employee?.name || 'Unknown Employee'}</h2>

        <div className="result-meta">
          <span className="badge-emp-id">
            {result.employee?.employee_id || 'NO ID'}
          </span>
          {result.employee?.job_role && (
            <span className="badge-dept">{result.employee.job_role}</span>
          )}
          {result.attendanceType === 'wfh' && (
            <span className="badge-wfh flex items-center gap-1" style={{ background: '#ede9fe', color: '#6d28d9', padding: '2px 8px', borderRadius: '12px', fontSize: '11px', fontWeight: 600 }}>
              <Home size={11} /> WFH
            </span>
          )}
        </div>

        {/* Action Title / Status */}
        {isCheckedIn && (
          <div className="action-pill-wrapper" style={{ marginTop: '0.5rem' }}>
            <span className={`attendance-action-pill ${result.status === 'late' && !isResumed ? 'late' : 'checked_in'}`} style={{ fontSize: '13px', padding: '4px 12px' }}>
              {isResumed
                ? `✓ WORK RESUMED • SESSION ${result.sessionNumber || 2}`
                : `✓ CHECK-IN SUCCESSFUL • ${result.status === 'late' ? `LATE (${result.late_minutes}m)` : 'PRESENT'}`}
            </span>
          </div>
        )}

        {isCheckedOut && (
          <div className="action-pill-wrapper" style={{ marginTop: '0.5rem' }}>
            <span className="attendance-action-pill checked_out" style={{ fontSize: '13px', padding: '4px 12px' }}>
              {result.sessionNumber > 1
                ? `✓ SESSION ${result.sessionNumber} STOPPED`
                : '✓ CHECK-OUT SUCCESSFUL'}
            </span>
          </div>
        )}

        {isWarning && (
          <div className="action-pill-wrapper" style={{ marginTop: '0.5rem' }}>
            <span className="attendance-action-pill already_completed" style={{ fontSize: '13px', padding: '4px 12px' }}>
              ⚠ ATTENDANCE ALREADY COMPLETED
            </span>
          </div>
        )}

        <p className="result-message" style={{ margin: '0.5rem 0' }}>{result.message}</p>

        {/* Structured Info Box based on Scan Action */}
        {isCheckedIn && result.time && (
          <div className="result-timestamps" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '0.4rem', marginTop: '0.5rem' }}>
            <div className="time-stat">
              <Clock size={14} />
              <span>{isResumed ? 'Resumed At:' : 'Check-In Time:'} <b>{result.time}</b></span>
            </div>
            {isResumed && result.priorTimeFormatted && (
              <div className="time-stat highlight" style={{ background: '#ecfdf5', color: '#065f46', padding: '4px 14px', borderRadius: '8px', fontSize: '13px' }}>
                <Briefcase size={14} />
                <span>Earlier Today: <b>{result.priorTimeFormatted}</b></span>
              </div>
            )}
          </div>
        )}

        {isCheckedOut && (
          <div className="result-timestamps" style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem', marginTop: '0.5rem', alignItems: 'center' }}>
            <div className="time-stat" style={{ fontSize: '13px' }}>
              <Clock size={14} />
              <span>Check-Out Time: <b>{result.time}</b></span>
            </div>
            {result.sessionNumber > 1 && result.sessionTimeFormatted && (
              <div style={{ fontSize: '12px', color: 'var(--muted-foreground)' }}>
                Session {result.sessionNumber} Duration: <b>{result.sessionTimeFormatted}</b>
              </div>
            )}
            {result.workedTimeFormatted && (
              <div className="time-stat highlight" style={{ background: '#ecfdf5', color: '#065f46', padding: '4px 14px', borderRadius: '8px', fontSize: '13px' }}>
                <Briefcase size={14} />
                <span>Total Worked Today: <b>{result.workedTimeFormatted}</b></span>
              </div>
            )}
          </div>
        )}

        {isWarning && (
          <div className="result-timestamps" style={{ display: 'flex', flexDirection: 'column', gap: '0.3rem', marginTop: '0.5rem', alignItems: 'center' }}>
            <div style={{ display: 'flex', gap: '1rem', fontSize: '12px', color: '#475569' }}>
              {result.checkInFormatted && <span>Check-in: <b>{result.checkInFormatted}</b></span>}
              {result.checkOutFormatted && <span>Check-out: <b>{result.checkOutFormatted}</b></span>}
            </div>
            {result.workedTimeFormatted && (
              <div style={{ fontSize: '13px', fontWeight: 'bold', color: '#b45309', marginTop: '0.2rem' }}>
                Total Duration: {result.workedTimeFormatted}
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
