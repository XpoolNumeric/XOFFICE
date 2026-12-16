import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import Layout from '../components/Layout';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import {
  MapPin,
  Radar,
  ShieldCheck,
  Users,
  LogIn,
  LogOut,
  Activity,
  Save,
  Crosshair,
  Search,
  Edit3,
  AlertTriangle,
  CheckCircle2,
  X,
  ExternalLink,
} from 'lucide-react';
import {
  DEFAULT_GEOFENCE_SETTINGS,
  fetchGeofenceSettings,
  saveGeofenceSettings,
  getCurrentDevicePosition,
  openAppLocationSettings,
  isAndroidNative,
  fetchAdminGpsMonitoring,
  adminCorrectAttendanceServer,
  syncEmployeeGeofence,
} from '../services/geofenceService';
import { formatTime12, getLocalDateString } from './attendance/attendanceService';
import './AdminGpsAttendance.css';

function buildOsmEmbedUrl(lat, lng, radiusMeters) {
  if (lat === '' || lng === '' || lat === null || lat === undefined || lng === null || lng === undefined) {
    return null;
  }
  const nLat = Number(lat);
  const nLng = Number(lng);
  if (!Number.isFinite(nLat) || !Number.isFinite(nLng)) return null;
  // Scale map span roughly with geofence radius
  const delta = Math.max(0.0018, Math.min(0.03, (Number(radiusMeters || 100) / 111000) * 3.5));
  const left = (nLng - delta).toFixed(6);
  const bottom = (nLat - delta).toFixed(6);
  const right = (nLng + delta).toFixed(6);
  const top = (nLat + delta).toFixed(6);
  return `https://www.openstreetmap.org/export/embed.html?bbox=${left}%2C${bottom}%2C${right}%2C${top}&layer=mapnik&marker=${nLat.toFixed(6)}%2C${nLng.toFixed(6)}`;
}

function toLocalTimeInput(isoStr) {
  if (!isoStr) return '';
  const d = new Date(isoStr);
  if (isNaN(d.getTime())) return '';
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export default function AdminGpsAttendance() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();

  const [activeTab, setActiveTab] = useState('monitoring'); // 'monitoring' | 'settings'
  const [schemaReady, setSchemaReady] = useState(true);
  const [schemaError, setSchemaError] = useState('');

  // Geofence Settings State
  const [form, setForm] = useState({ ...DEFAULT_GEOFENCE_SETTINGS });
  const [savingSettings, setSavingSettings] = useState(false);
  const [locatingGps, setLocatingGps] = useState(false);
  const [lastCapturedFix, setLastCapturedFix] = useState(null);

  // Monitoring State
  const [loadingMonitor, setLoadingMonitor] = useState(true);
  const [selectedDate, setSelectedDate] = useState(() => getLocalDateString());
  const [searchQuery, setSearchQuery] = useState('');
  const [eventTypeFilter, setEventTypeFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [kpis, setKpis] = useState({
    totalGpsEventsToday: 0,
    gpsCheckInsToday: 0,
    gpsCheckOutsToday: 0,
    campusExitsToday: 0,
    currentlyCheckedInCount: 0,
  });
  const [events, setEvents] = useState([]);
  const [currentlyCheckedIn, setCurrentlyCheckedIn] = useState([]);

  // Manual Correction Modal
  const [correctionTarget, setCorrectionTarget] = useState(null);
  const [corrCheckIn, setCorrCheckIn] = useState('');
  const [corrCheckOut, setCorrCheckOut] = useState('');
  const [corrStatus, setCorrStatus] = useState('working');
  const [corrReason, setCorrReason] = useState('');
  const [corrSaving, setCorrSaving] = useState(false);

  useEffect(() => {
    if (user && user.role !== 'admin') {
      navigate('/');
    }
  }, [user, navigate]);

  const loadAll = useCallback(async () => {
    if (!user?.id || user.role !== 'admin') return;
    try {
      setLoadingMonitor(true);
      const settingsRes = await fetchGeofenceSettings();
      if (settingsRes?.settings) {
        setForm({ ...DEFAULT_GEOFENCE_SETTINGS, ...settingsRes.settings });
      }
      if (settingsRes && settingsRes.schemaReady === false) {
        setSchemaReady(false);
        setSchemaError(settingsRes.error || 'Geofence migration / Edge Function not deployed yet.');
      }

      const mon = await fetchAdminGpsMonitoring(user.id, selectedDate);
      if (mon?.success) {
        setSchemaReady(true);
        setSchemaError('');
        setKpis(mon.kpis || {});
        setEvents(mon.events || []);
        setCurrentlyCheckedIn(mon.currentlyCheckedIn || []);
      }
    } catch (err) {
      console.warn('GPS Monitoring load note:', err?.message || err);
      setSchemaError(err?.message || 'Unable to reach gps-attendance backend function.');
    } finally {
      setLoadingMonitor(false);
    }
  }, [user?.id, user?.role, selectedDate]);

  useEffect(() => {
    loadAll();
    const handleUpdate = () => loadAll();
    window.addEventListener('attendance_updated', handleUpdate);
    return () => window.removeEventListener('attendance_updated', handleUpdate);
  }, [loadAll]);

  const handleUseCurrentLocation = async () => {
    try {
      setLocatingGps(true);
      const pos = await getCurrentDevicePosition();
      const capturedLat = Number(pos.latitude.toFixed(6));
      const capturedLng = Number(pos.longitude.toFixed(6));
      const acc = pos.accuracy ? Math.round(pos.accuracy) : null;

      setForm((prev) => ({
        ...prev,
        latitude: capturedLat,
        longitude: capturedLng,
      }));
      setLastCapturedFix({
        latitude: capturedLat,
        longitude: capturedLng,
        accuracy: acc,
        capturedAt: new Date().toLocaleTimeString(),
      });

      if (!isAndroidNative() && acc && acc > 150) {
        toast?.warning?.(
          `Browser estimated ${capturedLat}, ${capturedLng} (±${acc}m via Wi-Fi/ISP). Use Xoffice mobile app for exact satellite GPS or verify on map.`,
          'Low Desktop Accuracy'
        );
      } else {
        toast?.success?.(
          `Original GPS locked: ${capturedLat}, ${capturedLng}${acc ? ` (±${acc}m)` : ''}. Click Save to apply.`,
          'Location Captured'
        );
      }
    } catch (err) {
      const msg = err.message || 'Unable to acquire device GPS fix.';
      toast?.error?.(msg, 'GPS Error');
      if (isAndroidNative() && (msg.toLowerCase().includes('denied') || msg.toLowerCase().includes('precise'))) {
        openAppLocationSettings().catch(() => {});
      }
    } finally {
      setLocatingGps(false);
    }
  };

  const handleSaveSettings = async (e) => {
    e.preventDefault();
    const lat = form.latitude === '' ? NaN : Number(form.latitude);
    const lng = form.longitude === '' ? NaN : Number(form.longitude);
    const radius = Number(form.radius_meters);
    const grace = Number(form.grace_period_minutes);

    if (!form.campus_name?.trim()) {
      toast?.warning?.('Campus name is required.', 'Validation');
      return;
    }
    if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lng) || lng < -180 || lng > 180) {
      toast?.warning?.('Capture or enter valid campus latitude and longitude first.', 'Coordinates Required');
      return;
    }
    if (!Number.isFinite(radius) || radius < 20 || radius > 5000) {
      toast?.warning?.('Radius must be between 20 and 5000 metres.', 'Invalid Radius');
      return;
    }
    if (!Number.isFinite(grace) || grace < 0 || grace > 180) {
      toast?.warning?.('Grace period must be between 0 and 180 minutes.', 'Invalid Grace Period');
      return;
    }

    try {
      setSavingSettings(true);
      const saved = await saveGeofenceSettings({
        adminId: user.id,
        settings: form,
      });
      if (saved) {
        setForm({ ...DEFAULT_GEOFENCE_SETTINGS, ...saved });
        // Re-sync native geofence immediately on this admin device if applicable
        syncEmployeeGeofence(user).catch(() => {});
      }
      toast?.success?.('Campus geofence configuration saved in Supabase.', 'Settings Saved');
      setSchemaReady(true);
      setSchemaError('');
    } catch (err) {
      toast?.error?.(err.message || 'Failed to save geofence settings.', 'Save Failed');
    } finally {
      setSavingSettings(false);
    }
  };

  const filteredEvents = useMemo(() => {
    return (events || []).filter((ev) => {
      const evDate = ev.metadata?.localDate || getLocalDateString(ev.event_timestamp);
      if (selectedDate && evDate !== selectedDate) return false;
      if (eventTypeFilter !== 'ALL' && ev.event_type !== eventTypeFilter) return false;
      if (statusFilter !== 'ALL' && ev.processing_status !== statusFilter) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase().trim();
        const nameMatch = ev.employee?.name?.toLowerCase().includes(q);
        const codeMatch = (ev.employee?.employee_id || ev.employee_code || '').toLowerCase().includes(q);
        if (!nameMatch && !codeMatch) return false;
      }
      return true;
    });
  }, [events, selectedDate, eventTypeFilter, statusFilter, searchQuery]);

  const openCorrectionModal = (ev) => {
    const att = ev.attendance || {};
    setCorrectionTarget(ev);
    setCorrCheckIn(toLocalTimeInput(att.check_in_time || att.check_in || ev.event_timestamp));
    setCorrCheckOut(toLocalTimeInput(att.check_out_time || att.check_out));
    setCorrStatus(att.status || 'working');
    setCorrReason('');
  };

  const submitCorrection = async (e) => {
    e.preventDefault();
    if (!corrReason.trim()) {
      toast?.warning?.('Audit reason is mandatory for corrections.', 'Reason Required');
      return;
    }

    const evDate = correctionTarget.metadata?.localDate || selectedDate || getLocalDateString();
    const toIso = (hhmm) => {
      if (!hhmm) return null;
      const [h, m] = hhmm.split(':').map(Number);
      const [y, mo, d] = evDate.split('-').map(Number);
      return new Date(y, mo - 1, d, h, m, 0).toISOString();
    };

    try {
      setCorrSaving(true);
      await adminCorrectAttendanceServer({
        adminId: user.id,
        attendanceId: correctionTarget.attendance_id || null,
        employeeId: correctionTarget.employee_id,
        date: evDate,
        checkInIso: corrCheckIn ? toIso(corrCheckIn) : null,
        checkOutIso: corrCheckOut ? toIso(corrCheckOut) : null,
        status: corrStatus,
        reason: corrReason.trim(),
      });
      toast?.success?.('Attendance corrected and audit log saved.', 'Correction Applied');
      setCorrectionTarget(null);
      loadAll();
    } catch (err) {
      toast?.error?.(err.message || 'Correction failed.', 'Error');
    } finally {
      setCorrSaving(false);
    }
  };

  const osmUrl = useMemo(
    () => buildOsmEmbedUrl(form.latitude, form.longitude, form.radius_meters),
    [form.latitude, form.longitude, form.radius_meters]
  );

  const renderStatusPill = (status) => {
    switch (status) {
      case 'CHECKED_IN':
        return <span className="gps-pill green">CHECKED IN</span>;
      case 'CHECKED_OUT':
        return <span className="gps-pill blue">CHECKED OUT</span>;
      case 'EXIT_LOGGED':
        return <span className="gps-pill amber">EXIT LOGGED</span>;
      case 'IGNORED_DUPLICATE':
        return <span className="gps-pill slate">DUPLICATE IGNORED</span>;
      case 'IGNORED_ACCURACY':
      case 'IGNORED_OUT_OF_RANGE':
      case 'FAILED':
        return <span className="gps-pill red">{status}</span>;
      default:
        return <span className="gps-pill slate">{status}</span>;
    }
  };

  if (!user || user.role !== 'admin') return null;

  return (
    <Layout>
      <div className="gps-admin-container">
        {/* HEADER */}
        <header className="gps-admin-header">
          <div className="gps-header-left">
            <div className="gps-title-symbol" aria-hidden="true">
              <MapPin size={20} />
            </div>
            <h1 className="gps-page-title">GPS Attendance &amp; Geofence Console</h1>
          </div>

          <div className="gps-header-actions">
            <div className="gps-tab-switch">
              <button
                type="button"
                className={`gps-tab-btn ${activeTab === 'monitoring' ? 'active' : ''}`}
                onClick={() => setActiveTab('monitoring')}
              >
                <Activity size={15} />
                <span>Live Monitor</span>
              </button>
              <button
                type="button"
                className={`gps-tab-btn ${activeTab === 'settings' ? 'active' : ''}`}
                onClick={() => setActiveTab('settings')}
              >
                <MapPin size={15} />
                <span>Geofence Settings</span>
              </button>
            </div>
          </div>
        </header>

        {/* BACKEND DEPLOYMENT BANNER (ONLY SHOWN IF MIGRATION / EDGE FUNCTION MISSING) */}
        {(!schemaReady || schemaError) && (
          <div
            className="gps-card"
            style={{
              background: '#fffbeb',
              borderColor: '#fcd34d',
              display: 'flex',
              alignItems: 'flex-start',
              gap: '0.75rem',
            }}
          >
            <AlertTriangle size={20} style={{ color: '#b45309', flexShrink: 0, marginTop: 2 }} />
            <div style={{ fontSize: '0.85rem', color: '#78350f' }}>
              <strong>Backend Setup Notice:</strong> {schemaError || 'Apply 014_gps_geofence_attendance.sql & deploy gps-attendance Edge Function.'}
            </div>
          </div>
        )}

        {/* KPI SUMMARY ROW */}
        <section className="gps-kpi-grid">
          <div className="gps-kpi-card">
            <div className="gps-kpi-icon" style={{ background: '#fef3c7', color: '#b45309' }}>
              <Radar size={20} />
            </div>
            <div>
              <div className="gps-kpi-label">Total GPS Events Today</div>
              <div className="gps-kpi-value">{kpis.totalGpsEventsToday || 0}</div>
            </div>
          </div>

          <div className="gps-kpi-card">
            <div className="gps-kpi-icon" style={{ background: '#dcfce7', color: '#15803d' }}>
              <LogIn size={20} />
            </div>
            <div>
              <div className="gps-kpi-label">GPS Check-Ins Today</div>
              <div className="gps-kpi-value">{kpis.gpsCheckInsToday || 0}</div>
            </div>
          </div>

          <div className="gps-kpi-card">
            <div className="gps-kpi-icon" style={{ background: '#dbeafe', color: '#1d4ed8' }}>
              <LogOut size={20} />
            </div>
            <div>
              <div className="gps-kpi-label">GPS Check-Outs Today</div>
              <div className="gps-kpi-value">{kpis.gpsCheckOutsToday || 0}</div>
            </div>
          </div>

          <div className="gps-kpi-card">
            <div className="gps-kpi-icon" style={{ background: '#f3e8ff', color: '#7e22ce' }}>
              <Users size={20} />
            </div>
            <div>
              <div className="gps-kpi-label">Currently Checked-In</div>
              <div className="gps-kpi-value">{kpis.currentlyCheckedInCount || 0}</div>
            </div>
          </div>
        </section>

        {/* TAB 1: MONITORING */}
        {activeTab === 'monitoring' && (
          <>
            {/* CURRENTLY CHECKED IN STRIP */}
            <section className="gps-card">
              <h2 className="gps-section-title">
                <CheckCircle2 size={18} style={{ color: '#16a34a' }} />
                Currently Checked-In Employees ({currentlyCheckedIn.length})
              </h2>
              {currentlyCheckedIn.length === 0 ? (
                <p style={{ margin: 0, fontSize: '0.85rem', color: '#64748b' }}>
                  No active open attendance sessions for {selectedDate}.
                </p>
              ) : (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.6rem' }}>
                  {currentlyCheckedIn.map((att) => (
                    <div
                      key={att.id}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '0.55rem',
                        padding: '0.45rem 0.85rem',
                        borderRadius: '12px',
                        border: '1px solid #e2e8f0',
                        background: '#f8fafc',
                        fontSize: '0.82rem',
                      }}
                    >
                      <strong>{att.employee?.name || 'Employee'}</strong>
                      <span style={{ color: '#64748b' }}>
                        {att.employee?.employee_id || ''} • {formatTime12(att.check_in_time || att.check_in)}
                      </span>
                      <span className={`gps-pill ${att.attendance_type === 'wfh' ? 'purple' : att.source === 'GPS_AUTO' || att.scan_method === 'GPS_AUTO' ? 'green' : 'slate'}`}>
                        {att.attendance_type === 'wfh'
                          ? 'WFH (HOME)'
                          : att.source || att.scan_method || 'MANUAL'}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* EVENT HISTORY + FILTERS */}
            <section className="gps-card">
              <h2 className="gps-section-title">
                <Activity size={18} style={{ color: '#d97706' }} />
                Recent GPS Geofence Activity
              </h2>

              <div className="gps-filter-bar">
                <div className="gps-search-box">
                  <Search size={15} />
                  <input
                    type="text"
                    className="gps-input"
                    placeholder="Search employee name or ID..."
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                  />
                </div>

                <input
                  type="date"
                  className="gps-input"
                  style={{ width: 'auto' }}
                  value={selectedDate}
                  onChange={(e) => setSelectedDate(e.target.value)}
                />

                <select
                  className="gps-select"
                  style={{ width: 'auto' }}
                  value={eventTypeFilter}
                  onChange={(e) => setEventTypeFilter(e.target.value)}
                >
                  <option value="ALL">All Events</option>
                  <option value="ENTRY">ENTRY Only</option>
                  <option value="EXIT">EXIT Only</option>
                </select>

                <select
                  className="gps-select"
                  style={{ width: 'auto' }}
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                >
                  <option value="ALL">All Statuses</option>
                  <option value="CHECKED_IN">CHECKED_IN</option>
                  <option value="CHECKED_OUT">CHECKED_OUT</option>
                  <option value="EXIT_LOGGED">EXIT_LOGGED</option>
                  <option value="IGNORED_DUPLICATE">IGNORED_DUPLICATE</option>
                  <option value="IGNORED_OUT_OF_RANGE">IGNORED_OUT_OF_RANGE</option>
                  <option value="IGNORED_ACCURACY">IGNORED_ACCURACY</option>
                  <option value="FAILED">FAILED</option>
                </select>
              </div>

              <div className="gps-table-wrap">
                <table className="gps-table">
                  <thead>
                    <tr>
                      <th>Employee</th>
                      <th>Event</th>
                      <th>Time</th>
                      <th>Source &amp; Status</th>
                      <th>Accuracy / Distance</th>
                      <th>Processing</th>
                      <th>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredEvents.length === 0 ? (
                      <tr>
                        <td colSpan={7} style={{ textAlign: 'center', color: '#64748b', padding: '2rem' }}>
                          No GPS geofence events recorded matching current filters.
                        </td>
                      </tr>
                    ) : (
                      filteredEvents.map((ev) => (
                        <tr key={ev.id}>
                          <td>
                            <div style={{ fontWeight: 700 }}>{ev.employee?.name || 'Employee'}</div>
                            <div style={{ fontSize: '0.75rem', color: '#64748b' }}>
                              {ev.employee?.employee_id || ev.employee_code || '-'}
                            </div>
                          </td>
                          <td>
                            <span className={`gps-pill ${ev.event_type === 'ENTRY' ? 'green' : 'amber'}`}>
                              {ev.event_type}
                            </span>
                          </td>
                          <td>{formatTime12(ev.event_timestamp)}</td>
                          <td>
                            <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap' }}>
                              <span className="gps-pill blue">{ev.source || 'GPS_AUTO'}</span>
                              {ev.attendance?.status && (
                                <span className="gps-pill slate">{ev.attendance.status.toUpperCase()}</span>
                              )}
                            </div>
                          </td>
                          <td>
                            {ev.accuracy_meters !== null && ev.accuracy_meters !== undefined
                              ? `±${Math.round(ev.accuracy_meters)}m`
                              : '—'}
                            {ev.distance_meters !== null && ev.distance_meters !== undefined
                              ? ` • ${ev.distance_meters}m away`
                              : ''}
                          </td>
                          <td>
                            {renderStatusPill(ev.processing_status)}
                            {ev.error_message && (
                              <div style={{ fontSize: '0.72rem', color: '#64748b', marginTop: 3 }}>
                                {ev.error_message}
                              </div>
                            )}
                          </td>
                          <td>
                            <button
                              type="button"
                              className="gps-btn-secondary"
                              style={{ padding: '0.35rem 0.65rem', fontSize: '0.76rem' }}
                              onClick={() => openCorrectionModal(ev)}
                            >
                              <Edit3 size={13} />
                              <span>Correct</span>
                            </button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </section>
          </>
        )}

        {/* TAB 2: GEOFENCE SETTINGS */}
        {activeTab === 'settings' && (
          <form onSubmit={handleSaveSettings} className="gps-settings-layout">
            <section className="gps-card">
              <h2 className="gps-section-title">
                <ShieldCheck size={18} style={{ color: '#d97706' }} />
                Campus Coordinates &amp; Attendance Policy
              </h2>

              <div className="gps-form-grid">
                <div className="gps-field full">
                  <label>Campus / Office Name</label>
                  <input
                    type="text"
                    className="gps-input"
                    value={form.campus_name}
                    onChange={(e) => setForm({ ...form, campus_name: e.target.value })}
                    placeholder="e.g., Xpool Main Office Campus"
                    required
                  />
                </div>

                <div className="gps-field">
                  <label>Campus Latitude</label>
                  <input
                    type="number"
                    step="0.000001"
                    className="gps-input"
                    value={form.latitude}
                    onChange={(e) => setForm({ ...form, latitude: e.target.value })}
                    required
                  />
                </div>

                <div className="gps-field">
                  <label>Campus Longitude</label>
                  <input
                    type="number"
                    step="0.000001"
                    className="gps-input"
                    value={form.longitude}
                    onChange={(e) => setForm({ ...form, longitude: e.target.value })}
                    required
                  />
                </div>

                <div className="gps-field full">
                  <button
                    type="button"
                    className="gps-btn-secondary"
                    onClick={handleUseCurrentLocation}
                    disabled={locatingGps}
                  >
                    <Crosshair size={15} className={locatingGps ? 'animate-spin' : ''} />
                    <span>{locatingGps ? 'Acquiring Live Precise GPS...' : 'Use My Current Location as Campus Center'}</span>
                  </button>
                  {lastCapturedFix && (
                    <div style={{ marginTop: 6, fontSize: '0.78rem', color: lastCapturedFix.accuracy > 150 ? '#b45309' : '#15803d', fontWeight: 600 }}>
                      Live fix ({lastCapturedFix.capturedAt}): {lastCapturedFix.latitude}, {lastCapturedFix.longitude}
                      {lastCapturedFix.accuracy ? ` (±${lastCapturedFix.accuracy}m)` : ''}
                    </div>
                  )}
                </div>

                <div className="gps-field">
                  <label>Geofence Radius (metres, default 100m)</label>
                  <input
                    type="number"
                    min="20"
                    max="5000"
                    className="gps-input"
                    value={form.radius_meters}
                    onChange={(e) => setForm({ ...form, radius_meters: Number(e.target.value) })}
                    required
                  />
                  <div className="gps-radius-chips">
                    {[50, 100, 150, 250, 500].map((r) => (
                      <button
                        key={r}
                        type="button"
                        className={`gps-chip-btn ${Number(form.radius_meters) === r ? 'active' : ''}`}
                        onClick={() => setForm({ ...form, radius_meters: r })}
                      >
                        {r}m
                      </button>
                    ))}
                  </div>
                </div>

                <div className="gps-field">
                  <label>Late Grace Period (minutes)</label>
                  <input
                    type="number"
                    min="0"
                    max="180"
                    className="gps-input"
                    value={form.grace_period_minutes}
                    onChange={(e) => setForm({ ...form, grace_period_minutes: Number(e.target.value) })}
                  />
                </div>

                <div className="gps-field">
                  <label>Office Start Time (24h Hour : Min)</label>
                  <div style={{ display: 'flex', gap: '0.5rem' }}>
                    <input
                      type="number"
                      min="0"
                      max="23"
                      className="gps-input"
                      value={form.work_start_hour}
                      onChange={(e) => setForm({ ...form, work_start_hour: Number(e.target.value) })}
                    />
                    <input
                      type="number"
                      min="0"
                      max="59"
                      className="gps-input"
                      value={form.work_start_minute}
                      onChange={(e) => setForm({ ...form, work_start_minute: Number(e.target.value) })}
                    />
                  </div>
                </div>

                <div className="gps-field">
                  <label>Campus Exit Check-Out Policy</label>
                  <select
                    className="gps-select"
                    value={form.check_out_policy}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        check_out_policy: e.target.value,
                        auto_check_out_enabled: e.target.value !== 'exit_disabled',
                      })
                    }
                  >
                    <option value="exit_disabled">Log Exit Only — No Auto Check-Out (Recommended)</option>
                    <option value="end_of_shift_only">Auto Check-Out Only After 6:00 PM</option>
                    <option value="after_grace_exit">Auto Check-Out After Min Shift Dwell</option>
                    <option value="immediate_on_exit">Immediate Auto Check-Out on Campus Exit</option>
                  </select>
                </div>
              </div>

              <div className="gps-toggle-list">
                <label className="gps-toggle-item">
                  <div>
                    <strong>Enable Campus GPS Geofence Attendance</strong>
                    <span>Master switch allowing employees&apos; devices to register this campus geofence.</span>
                  </div>
                  <input
                    type="checkbox"
                    checked={Boolean(form.is_enabled)}
                    onChange={(e) => setForm({ ...form, is_enabled: e.target.checked })}
                  />
                </label>

                <label className="gps-toggle-item">
                  <div>
                    <strong>Enable Automatic Check-In on Entry</strong>
                    <span>Automatically mark check-in (GPS_AUTO) when employee enters campus geofence.</span>
                  </div>
                  <input
                    type="checkbox"
                    checked={Boolean(form.auto_check_in_enabled)}
                    onChange={(e) => setForm({ ...form, auto_check_in_enabled: e.target.checked })}
                  />
                </label>

                <label className="gps-toggle-item">
                  <div>
                    <strong>Enable Automatic Check-Out on Exit</strong>
                    <span>Disabled by default so brief daytime campus exits do not prematurely close shifts.</span>
                  </div>
                  <input
                    type="checkbox"
                    checked={Boolean(form.auto_check_out_enabled)}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        auto_check_out_enabled: e.target.checked,
                        check_out_policy: e.target.checked
                          ? form.check_out_policy === 'exit_disabled'
                            ? 'end_of_shift_only'
                            : form.check_out_policy
                          : 'exit_disabled',
                      })
                    }
                  />
                </label>

                <label className="gps-toggle-item">
                  <div>
                    <strong>Enable Admin FCM Push Alerts</strong>
                    <span>Send real-time push alerts to System Admins on GPS check-ins, check-outs &amp; exits.</span>
                  </div>
                  <input
                    type="checkbox"
                    checked={Boolean(form.admin_push_alerts_enabled)}
                    onChange={(e) => setForm({ ...form, admin_push_alerts_enabled: e.target.checked })}
                  />
                </label>
              </div>

              <div style={{ marginTop: '1.25rem', display: 'flex', justifyContent: 'flex-end' }}>
                <button type="submit" className="gps-btn-primary" disabled={savingSettings}>
                  <Save size={16} />
                  <span>{savingSettings ? 'Saving Configuration...' : 'Save Geofence Configuration'}</span>
                </button>
              </div>
            </section>

            {/* INTERACTIVE MAP PREVIEW CARD */}
            <section className="gps-card">
              <h2 className="gps-section-title">
                <MapPin size={18} style={{ color: '#d97706' }} />
                Interactive Campus Radius Preview
              </h2>

              <div className="gps-map-frame-wrap">
                {osmUrl ? (
                  <iframe
                    key={osmUrl}
                    title="Campus Geofence Map Preview"
                    className="gps-map-frame"
                    src={osmUrl}
                  />
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6, height: '100%', alignItems: 'center', justifyContent: 'center', color: '#64748b', textAlign: 'center', padding: '1rem' }}>
                    <MapPin size={28} style={{ color: '#d97706' }} />
                    <span style={{ fontSize: '0.85rem', fontWeight: 600 }}>No original campus coordinates set yet.</span>
                    <span style={{ fontSize: '0.77rem' }}>Tap &quot;Use My Current Location&quot; or enter real coordinates.</span>
                  </div>
                )}
                {osmUrl && (
                  <div className="gps-map-overlay-ring">
                    <div className="gps-map-overlay-dot" />
                  </div>
                )}
              </div>

              <div style={{ marginTop: '0.85rem', fontSize: '0.82rem', color: '#475569', display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
                <div>
                  <strong>Selected Center:</strong>{' '}
                  {form.latitude !== '' && form.longitude !== '' ? `${form.latitude}, ${form.longitude}` : 'Not set'}
                </div>
                <div>
                  <strong>Active Perimeter:</strong> {form.radius_meters}m radius around <em>{form.campus_name || 'Campus'}</em>
                </div>
                {osmUrl && (
                  <a
                    href={`https://www.openstreetmap.org/?mlat=${form.latitude}&mlon=${form.longitude}#map=18/${form.latitude}/${form.longitude}`}
                    target="_blank"
                    rel="noreferrer"
                    style={{ display: 'inline-flex', alignItems: 'center', gap: 5, color: '#b45309', fontWeight: 600, textDecoration: 'none', marginTop: 4 }}
                  >
                    <span>Open Coordinates in Full Map</span>
                    <ExternalLink size={13} />
                  </a>
                )}
              </div>
            </section>
          </form>
        )}

        {/* CORRECTION MODAL */}
        {correctionTarget && (
          <div className="gps-modal-backdrop" onClick={() => setCorrectionTarget(null)}>
            <div className="gps-modal-card" onClick={(e) => e.stopPropagation()}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
                <h3 style={{ margin: 0, fontSize: '1.05rem', fontWeight: 800 }}>
                  Correct Attendance — {correctionTarget.employee?.name || 'Employee'}
                </h3>
                <button
                  type="button"
                  onClick={() => setCorrectionTarget(null)}
                  style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#64748b' }}
                >
                  <X size={18} />
                </button>
              </div>

              <form onSubmit={submitCorrection} style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
                <div className="gps-field">
                  <label>Check-In Time</label>
                  <input
                    type="time"
                    className="gps-input"
                    value={corrCheckIn}
                    onChange={(e) => setCorrCheckIn(e.target.value)}
                  />
                </div>

                <div className="gps-field">
                  <label>Check-Out Time</label>
                  <input
                    type="time"
                    className="gps-input"
                    value={corrCheckOut}
                    onChange={(e) => setCorrCheckOut(e.target.value)}
                  />
                </div>

                <div className="gps-field">
                  <label>Status</label>
                  <select
                    className="gps-select"
                    value={corrStatus}
                    onChange={(e) => setCorrStatus(e.target.value)}
                  >
                    <option value="working">working</option>
                    <option value="late">late</option>
                    <option value="completed">completed</option>
                    <option value="absent">absent</option>
                  </select>
                </div>

                <div className="gps-field">
                  <label>Mandatory Audit Reason</label>
                  <textarea
                    rows={3}
                    className="gps-input"
                    placeholder="Explain reason for GPS/manual adjustment..."
                    value={corrReason}
                    onChange={(e) => setCorrReason(e.target.value)}
                    required
                  />
                </div>

                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.5rem', marginTop: '0.25rem' }}>
                  <button type="button" className="gps-btn-secondary" onClick={() => setCorrectionTarget(null)}>
                    Cancel
                  </button>
                  <button type="submit" className="gps-btn-primary" disabled={corrSaving}>
                    <Save size={15} />
                    <span>{corrSaving ? 'Saving...' : 'Save Correction'}</span>
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}
      </div>
    </Layout>
  );
}
