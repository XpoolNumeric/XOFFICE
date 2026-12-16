import React, { useState, useEffect, useCallback } from 'react';
import {
  Radar,
  MapPin,
  ShieldCheck,
  AlertTriangle,
  CheckCircle2,
  XCircle,
  Settings,
  RefreshCw,
  Navigation,
  Clock,
} from 'lucide-react';
import {
  fetchGeofenceSettings,
  getNativeGeofenceStatus,
  requestForegroundLocationPermission,
  requestBackgroundLocationPermission,
  openDeviceLocationSettings,
  openAppLocationSettings,
  syncEmployeeGeofence,
  triggerOneShotGpsAttendance,
  fetchEmployeeGeofenceHistory,
  isAndroidNative,
  isSpuriousWfhExitEvent,
} from '../../../services/geofenceService';
import { formatTime12 } from '../attendanceService';
import { isNetworkPaused, logUnexpectedWarn, onNetworkRecovered } from '../../../utils/networkGuard';
import { useToast } from '../../../context/ToastContext';

export default function GpsGeofenceStatusCard({ user, todayRecord, onAttendanceUpdated }) {
  const toast = useToast();
  const [settings, setSettings] = useState(null);
  const [nativeStatus, setNativeStatus] = useState(null);
  const [events, setEvents] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState(false);
  const [showBgDisclosure, setShowBgDisclosure] = useState(false);

  const loadGpsState = useCallback(async () => {
    if (!user?.id || isNetworkPaused()) {
      setLoading(false);
      return;
    }
    try {
      setLoading(true);
      const [settingsRes, statusRes, historyRes] = await Promise.all([
        fetchGeofenceSettings(),
        getNativeGeofenceStatus(),
        fetchEmployeeGeofenceHistory(user.id, 5),
      ]);
      setSettings(settingsRes?.settings || null);
      setNativeStatus(statusRes || null);
      setEvents(historyRes || []);
    } catch (err) {
      logUnexpectedWarn('[GPS Card] Status load note:', err);
    } finally {
      setLoading(false);
    }
  }, [user?.id]);

  useEffect(() => {
    loadGpsState();
    const handleRefresh = () => loadGpsState();
    window.addEventListener('xoffice:geofence-event', handleRefresh);
    window.addEventListener('xoffice:geofence-settings-updated', handleRefresh);
    const unsubRecover = onNetworkRecovered(handleRefresh);
    return () => {
      window.removeEventListener('xoffice:geofence-event', handleRefresh);
      window.removeEventListener('xoffice:geofence-settings-updated', handleRefresh);
      unsubRecover();
    };
  }, [loadGpsState]);

  const handleGrantForeground = async () => {
    try {
      setBusyAction(true);
      await requestForegroundLocationPermission();
      await syncEmployeeGeofence(user);
      await loadGpsState();
    } finally {
      setBusyAction(false);
    }
  };

  const handleGrantBackground = async () => {
    setShowBgDisclosure(true);
  };

  const confirmAndRequestBackgroundLocation = async () => {
    setShowBgDisclosure(false);
    try {
      setBusyAction(true);
      const status = await requestBackgroundLocationPermission();
      // On Android 11+ (SDK >= 30), if still not granted after OS dialog, direct to App Settings -> Permissions -> Location -> Allow all the time
      if (isAndroidNative() && status && !status.backgroundLocationGranted && status.sdkInt >= 30) {
        toast?.info?.(
          'Select Permissions -> Location -> "Allow all the time" for automatic campus geofencing.',
          'Background Location'
        );
        await openAppLocationSettings();
      }
      await syncEmployeeGeofence(user);
      await loadGpsState();
    } finally {
      setBusyAction(false);
    }
  };

  const handleSyncGeofence = async () => {
    try {
      setBusyAction(true);
      const res = await syncEmployeeGeofence(user);
      await loadGpsState();
      if (res?.status?.registered) {
        toast?.success?.('Campus geofence synchronized and active.', 'Geofence Ready');
      } else if (res?.status?.registrationError) {
        toast?.warning?.(res.status.registrationError, 'Geofence Status');
      }
    } finally {
      setBusyAction(false);
    }
  };

  const handleOneShotCheckIn = async () => {
    try {
      setBusyAction(true);
      const res = await triggerOneShotGpsAttendance(user, 'ENTRY');
      if (res?.status === 'CHECKED_IN') {
        toast?.success?.('GPS location verified and attendance checked in!', 'GPS_AUTO Check-In');
      } else if (res?.status === 'IGNORED_DUPLICATE') {
        toast?.info?.('Your attendance session is already recorded for today.', 'Already Recorded');
      } else if (res?.error) {
        toast?.warning?.(res.error, 'Outside Campus or Low Accuracy');
      }
      await loadGpsState();
      if (onAttendanceUpdated) onAttendanceUpdated();
    } catch (err) {
      toast?.error?.(err.message || 'Unable to verify GPS attendance. Use manual fallback below.', 'GPS Fallback');
    } finally {
      setBusyAction(false);
    }
  };

  const checkInTime = todayRecord?.check_in || todayRecord?.check_in_time;
  const checkOutTime = todayRecord?.check_out || todayRecord?.check_out_time;
  const isWfhToday = Boolean(
    todayRecord &&
    todayRecord.status !== 'absent' &&
    todayRecord.status !== 'leave' &&
    todayRecord.attendance_type === 'wfh'
  );

  // Re-sync native geofence whenever today's attendance type changes (e.g., WFH exempts campus EXIT)
  useEffect(() => {
    if (user?.id && isWfhToday) {
      syncEmployeeGeofence(user).catch(() => {});
    }
  }, [user, isWfhToday]);

  const isAndroid = isAndroidNative();
  const fineOk = Boolean(nativeStatus?.fineLocationGranted);
  const bgOk = Boolean(nativeStatus?.backgroundLocationGranted);
  const gpsOn = Boolean(nativeStatus?.locationServicesEnabled);
  const regState = nativeStatus?.registrationState || 'UNREGISTERED';
  const geofenceActive = Boolean(settings?.is_enabled);

  const visibleEvents = (events || []).filter(
    (ev) => !(isWfhToday && isSpuriousWfhExitEvent(ev, todayRecord, user, false))
  );

  const hasActionButtons =
    !isWfhToday &&
    ((isAndroid && (!fineOk || !bgOk || !gpsOn || geofenceActive)) || (geofenceActive && !checkInTime));

  let statusBadge = { label: 'Initializing...', bg: 'var(--muted)', color: 'var(--muted-foreground)' };
  if (isWfhToday) {
    statusBadge = { label: 'WFH Active • Off-Campus', bg: 'rgba(139, 92, 246, 0.16)', color: '#8b5cf6' };
  } else if (!geofenceActive) {
    statusBadge = { label: 'Geofence Paused by Admin', bg: 'var(--muted)', color: 'var(--muted-foreground)' };
  } else if (!isAndroid) {
    statusBadge = { label: 'Web Mode (Manual / One-Shot GPS)', bg: 'rgba(59, 130, 246, 0.14)', color: '#3b82f6' };
  } else if (regState === 'REGISTERED' && bgOk && gpsOn) {
    statusBadge = { label: 'GPS Geofence Monitoring Active', bg: 'rgba(16, 185, 129, 0.15)', color: '#10b981' };
  } else if (!gpsOn) {
    statusBadge = { label: 'Device GPS Disabled', bg: 'rgba(239, 68, 68, 0.15)', color: '#ef4444' };
  } else if (!fineOk || !bgOk) {
    statusBadge = { label: 'Location Permission Required', bg: 'rgba(245, 158, 11, 0.16)', color: '#f59e0b' };
  } else if (regState === 'ERROR') {
    statusBadge = { label: 'Geofence Registration Error', bg: 'rgba(239, 68, 68, 0.15)', color: '#ef4444' };
  }

  return (
    <section
      className="glass-card"
      style={{
        padding: '1.15rem 1.25rem',
        borderRadius: '16px',
        marginBottom: '1rem',
        border: '1px solid var(--border)',
        background: 'var(--card)',
      }}
    >
      {/* Header Row */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: '0.75rem',
          marginBottom: '0.9rem',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem' }}>
          <div
            style={{
              width: 38,
              height: 38,
              borderRadius: '11px',
              background: 'rgba(245, 158, 11, 0.16)',
              color: '#f59e0b',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0,
            }}
          >
            <Radar size={20} />
          </div>
          <div>
            <h3 style={{ margin: 0, fontSize: '0.98rem', fontWeight: 800, color: 'var(--foreground)' }}>
              GPS Campus Geofencing Attendance
            </h3>
            <p style={{ margin: '2px 0 0', fontSize: '0.78rem', color: 'var(--muted-foreground)' }}>
              {settings
                ? `${settings.campus_name} (${settings.radius_meters}m perimeter)`
                : 'Loading campus geofence configuration...'}
            </p>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
          <span
            style={{
              fontSize: '0.74rem',
              fontWeight: 700,
              padding: '4px 10px',
              borderRadius: '999px',
              background: statusBadge.bg,
              color: statusBadge.color,
            }}
          >
            {statusBadge.label}
          </span>
          <button
            type="button"
            onClick={loadGpsState}
            disabled={loading || busyAction}
            style={{
              border: '1px solid var(--border)',
              background: 'var(--muted)',
              borderRadius: '9px',
              padding: '5px 8px',
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              color: 'var(--muted-foreground)',
            }}
            title="Refresh GPS Status"
          >
            <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
          </button>
        </div>
      </div>

      {/* Today's Check-In / Out & Source Row */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(145px, 1fr))',
          gap: '0.65rem',
          marginBottom: '0.9rem',
        }}
      >
        <div style={{ background: 'var(--surface-subtle)', padding: '0.65rem 0.85rem', borderRadius: '11px', border: '1px solid var(--border)' }}>
          <div style={{ fontSize: '0.72rem', color: 'var(--muted-foreground)', fontWeight: 600 }}>Today&apos;s Check-In</div>
          <div style={{ fontSize: '0.95rem', fontWeight: 800, color: 'var(--foreground)', marginTop: 2 }}>
            {checkInTime ? formatTime12(checkInTime) : '--:--'}
          </div>
        </div>

        <div style={{ background: 'var(--surface-subtle)', padding: '0.65rem 0.85rem', borderRadius: '11px', border: '1px solid var(--border)' }}>
          <div style={{ fontSize: '0.72rem', color: 'var(--muted-foreground)', fontWeight: 600 }}>Today&apos;s Check-Out</div>
          <div style={{ fontSize: '0.95rem', fontWeight: 800, color: 'var(--foreground)', marginTop: 2 }}>
            {checkOutTime ? formatTime12(checkOutTime) : checkInTime ? 'Shift Active' : '--:--'}
          </div>
        </div>
      </div>

      {/* Permission & Hardware Diagnostics Pills */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', marginBottom: hasActionButtons || visibleEvents.length > 0 ? '0.85rem' : 0, fontSize: '0.76rem' }}>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, padding: '3px 9px', borderRadius: 8, background: fineOk ? 'rgba(16, 185, 129, 0.14)' : 'rgba(239, 68, 68, 0.14)', color: fineOk ? '#10b981' : '#ef4444', fontWeight: 600 }}>
          {fineOk ? <CheckCircle2 size={13} /> : <XCircle size={13} />}
          Location: {fineOk ? 'Granted' : 'Denied'}
        </span>

        {isAndroid && (
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, padding: '3px 9px', borderRadius: 8, background: bgOk ? 'rgba(16, 185, 129, 0.14)' : 'rgba(245, 158, 11, 0.16)', color: bgOk ? '#10b981' : '#f59e0b', fontWeight: 600 }}>
            {bgOk ? <CheckCircle2 size={13} /> : <AlertTriangle size={13} />}
            Background Access: {bgOk ? 'Allow All Time' : 'Foreground Only'}
          </span>
        )}

        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, padding: '3px 9px', borderRadius: 8, background: gpsOn ? 'rgba(16, 185, 129, 0.14)' : 'rgba(239, 68, 68, 0.14)', color: gpsOn ? '#10b981' : '#ef4444', fontWeight: 600 }}>
          {gpsOn ? <CheckCircle2 size={13} /> : <XCircle size={13} />}
          GPS Services: {gpsOn ? 'ON' : 'OFF'}
        </span>

        {nativeStatus?.pendingQueueCount > 0 && (
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, padding: '3px 9px', borderRadius: 8, background: 'rgba(245, 158, 11, 0.16)', color: '#f59e0b', fontWeight: 600 }}>
            <Clock size={13} />
            {nativeStatus.pendingQueueCount} Offline Event(s) Queued
          </span>
        )}
      </div>

      {/* Action Buttons & Setup Guidance */}
      {hasActionButtons && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.55rem', marginBottom: visibleEvents.length > 0 ? '0.85rem' : 0 }}>
        {isAndroid && !fineOk && (
          <button
            type="button"
            disabled={busyAction}
            onClick={handleGrantForeground}
            style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '0.5rem 0.9rem', borderRadius: 10, border: 'none', background: '#f59e0b', color: '#0f172a', fontWeight: 700, fontSize: '0.82rem', cursor: 'pointer' }}
          >
            <MapPin size={14} />
            <span>Grant Location Permission</span>
          </button>
        )}

        {isAndroid && fineOk && !bgOk && (
          <button
            type="button"
            disabled={busyAction}
            onClick={handleGrantBackground}
            style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '0.5rem 0.9rem', borderRadius: 10, border: 'none', background: '#d97706', color: '#fff', fontWeight: 700, fontSize: '0.82rem', cursor: 'pointer' }}
          >
            <ShieldCheck size={14} />
            <span>Enable Background Location (Allow All Time)</span>
          </button>
        )}

        {isAndroid && !gpsOn && (
          <button
            type="button"
            onClick={() => openDeviceLocationSettings()}
            style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '0.5rem 0.9rem', borderRadius: 10, border: '1px solid var(--border)', background: 'var(--card)', color: 'var(--foreground)', fontWeight: 600, fontSize: '0.82rem', cursor: 'pointer' }}
          >
            <Settings size={14} />
            <span>Turn On Device GPS</span>
          </button>
        )}

        {isAndroid && fineOk && gpsOn && geofenceActive && (
          <button
            type="button"
            disabled={busyAction}
            onClick={handleSyncGeofence}
            style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '0.5rem 0.9rem', borderRadius: 10, border: '1px solid var(--border)', background: 'var(--muted)', color: 'var(--foreground)', fontWeight: 600, fontSize: '0.82rem', cursor: 'pointer' }}
          >
            <RefreshCw size={14} />
            <span>Re-Sync Geofence</span>
          </button>
        )}

        {geofenceActive && !checkInTime && (
          <button
            type="button"
            disabled={busyAction}
            onClick={handleOneShotCheckIn}
            style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '0.5rem 0.95rem', borderRadius: 10, border: 'none', background: 'linear-gradient(135deg, #10b981, #059669)', color: '#fff', fontWeight: 700, fontSize: '0.82rem', cursor: 'pointer' }}
          >
            <Navigation size={14} />
            <span>{busyAction ? 'Verifying GPS...' : 'Verify Campus GPS & Check In'}</span>
          </button>
        )}
        </div>
      )}

      {/* Recent Personal Geofence Events */}
      {visibleEvents.length > 0 && (
        <div style={{ marginTop: '0.8rem', borderTop: '1px solid var(--border)', paddingTop: '0.65rem' }}>
          <div style={{ fontSize: '0.75rem', fontWeight: 700, color: 'var(--muted-foreground)', marginBottom: '0.35rem' }}>
            Recent Campus GPS Events
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.3rem' }}>
            {visibleEvents.slice(0, 3).map((ev) => (
              <div
                key={ev.id}
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  fontSize: '0.76rem',
                  color: 'var(--foreground)',
                  background: 'var(--surface-subtle)',
                  padding: '4px 8px',
                  borderRadius: '7px',
                }}
              >
                <span>
                  <strong>{ev.event_type}</strong> • {formatTime12(ev.event_timestamp)}
                  {ev.distance_meters !== null && ev.distance_meters !== undefined ? ` (${ev.distance_meters}m)` : ''}
                </span>
                <span style={{ fontWeight: 700, color: ev.processing_status === 'CHECKED_IN' ? '#10b981' : 'var(--muted-foreground)' }}>
                  {ev.processing_status}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
      {/* Play Store Compliant Prominent Disclosure before Background Location OS Permission */}
      {showBgDisclosure && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="gps-disclosure-title"
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(15, 23, 42, 0.72)',
            zIndex: 9999,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '1rem',
          }}
        >
          <div
            style={{
              width: '100%',
              maxWidth: 420,
              background: 'var(--card)',
              color: 'var(--foreground)',
              borderRadius: '16px',
              border: '1px solid var(--border)',
              padding: '1.25rem',
              boxShadow: '0 20px 45px rgba(0, 0, 0, 0.35)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', marginBottom: '0.75rem' }}>
              <ShieldCheck size={22} color="#f59e0b" />
              <h4 id="gps-disclosure-title" style={{ margin: 0, fontSize: '1rem', fontWeight: 800 }}>
                Background Location Disclosure
              </h4>
            </div>
            <p style={{ margin: '0 0 0.75rem', fontSize: '0.84rem', lineHeight: 1.5, color: 'var(--muted-foreground)' }}>
              Xoffice collects location data in the background to enable automatic campus geofence check-in and exit attendance tracking even when the app is closed or not in use.
            </p>
            <p style={{ margin: '0 0 1rem', fontSize: '0.8rem', lineHeight: 1.45, color: 'var(--muted-foreground)' }}>
              Location events are recorded solely against your official office geofence boundary for attendance verification and are not shared with third parties for advertising.
            </p>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.6rem', flexWrap: 'wrap' }}>
              <button
                type="button"
                onClick={() => setShowBgDisclosure(false)}
                style={{
                  padding: '0.5rem 0.9rem',
                  borderRadius: '10px',
                  border: '1px solid var(--border)',
                  background: 'var(--muted)',
                  color: 'var(--foreground)',
                  fontWeight: 600,
                  fontSize: '0.82rem',
                  cursor: 'pointer',
                }}
              >
                Not Now
              </button>
              <button
                type="button"
                onClick={confirmAndRequestBackgroundLocation}
                style={{
                  padding: '0.5rem 1rem',
                  borderRadius: '10px',
                  border: 'none',
                  background: '#d97706',
                  color: '#ffffff',
                  fontWeight: 700,
                  fontSize: '0.82rem',
                  cursor: 'pointer',
                }}
              >
                Continue & Grant
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
