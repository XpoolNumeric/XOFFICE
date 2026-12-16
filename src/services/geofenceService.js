import { Capacitor, registerPlugin } from '@capacitor/core';
import { supabase } from '../lib/supabase';
import { getLocalDateStr } from './autoCheckoutService';
import { hasWfhAccess, parsePermissionsFromRecord } from './permissionService';
import { isNetworkError, isNetworkPaused } from '../utils/networkGuard';

const CampusGeofence = registerPlugin('CampusGeofence');

const SUPABASE_URL = import.meta.env?.VITE_SUPABASE_URL || 'https://ezemmoffwkryumflibuj.supabase.co';
const SUPABASE_ANON_KEY =
  import.meta.env?.VITE_SUPABASE_ANON_KEY ||
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImV6ZW1tb2Zmd2tyeXVtZmxpYnVqIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODM0NzQ5NTgsImV4cCI6MjA5OTA1MDk1OH0.uVc-7UKTOIWHEQq2Vk8e43Qwxjq6GJTlkRPif4xCTjE';

let nativeEventListenerAttached = false;

export const DEFAULT_GEOFENCE_SETTINGS = {
  campus_name: '',
  latitude: '',
  longitude: '',
  radius_meters: 100,
  is_enabled: false,
  auto_check_in_enabled: true,
  auto_check_out_enabled: false,
  check_out_policy: 'exit_disabled',
  work_start_hour: 9,
  work_start_minute: 0,
  grace_period_minutes: 30,
  exit_dwell_minutes: 10,
  admin_push_alerts_enabled: true,
  alert_on_entry: true,
  alert_on_exit: true,
};

export function isAndroidNative() {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
}

export function haversineDistanceMeters(lat1, lon1, lat2, lon2) {
  const nLat1 = Number(lat1);
  const nLon1 = Number(lon1);
  const nLat2 = Number(lat2);
  const nLon2 = Number(lon2);
  if (![nLat1, nLon1, nLat2, nLon2].every(Number.isFinite)) return null;

  const toRad = (deg) => (deg * Math.PI) / 180;
  const R = 6371000;
  const dLat = toRad(nLat2 - nLat1);
  const dLon = toRad(nLon2 - nLon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(nLat1)) * Math.cos(toRad(nLat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c);
}

async function invokeGpsFunction(body) {
  const { data, error } = await supabase.functions.invoke('gps-attendance', { body });
  if (error) {
    let detailedMsg = error.message || 'GPS attendance service error';
    try {
      if (error.context && typeof error.context.json === 'function') {
        const errJson = await error.context.json();
        if (errJson?.error) detailedMsg = errJson.error;
      }
    } catch {
      // keep default error message
    }
    throw new Error(detailedMsg);
  }
  if (data && data.success === false && data.error) {
    throw new Error(data.error);
  }
  return data;
}

export async function fetchGeofenceSettings() {
  if (isNetworkPaused()) {
    return { settings: null, schemaReady: false, error: 'Offline' };
  }
  try {
    const res = await invokeGpsFunction({ action: 'get_settings' });
    return {
      settings: res?.settings || null,
      schemaReady: true,
    };
  } catch (fnErr) {
    if (isNetworkError(fnErr) || isNetworkPaused()) {
      return { settings: null, schemaReady: false, error: fnErr.message };
    }
    // Fallback direct read if edge function is not yet deployed
    try {
      const { data, error } = await supabase
        .from('geofence_settings')
        .select('*')
        .order('updated_at', { ascending: false })
        .limit(1)
        .maybeSingle();

      if (error) {
        return { settings: null, schemaReady: false, error: error.message };
      }
      return { settings: data || null, schemaReady: true };
    } catch {
      return { settings: null, schemaReady: false, error: fnErr.message };
    }
  }
}

export async function saveGeofenceSettings({ adminId, settings }) {
  const res = await invokeGpsFunction({
    action: 'save_settings',
    adminId,
    settings,
  });
  window.dispatchEvent(new CustomEvent('xoffice:geofence-settings-updated', { detail: res?.settings }));
  return res?.settings;
}

export async function getNativeGeofenceStatus() {
  if (!isAndroidNative()) {
    let browserGeoState = 'prompt';
    try {
      if (navigator.permissions?.query) {
        const p = await navigator.permissions.query({ name: 'geolocation' });
        browserGeoState = p.state;
      }
    } catch {
      // ignore unsupported permissions API
    }
    return {
      platform: 'web',
      nativeSupported: false,
      fineLocationGranted: browserGeoState === 'granted',
      coarseLocationGranted: browserGeoState === 'granted',
      backgroundLocationGranted: false,
      notificationsGranted: typeof Notification !== 'undefined' && Notification.permission === 'granted',
      locationServicesEnabled: typeof navigator !== 'undefined' && 'geolocation' in navigator,
      registrationState: 'WEB_FALLBACK_ONLY',
      registrationError: 'Background campus geofencing runs natively on the Android app.',
      pendingQueueCount: 0,
    };
  }

  try {
    const status = await CampusGeofence.getStatus();
    return { ...status, nativeSupported: true };
  } catch (err) {
    return {
      platform: 'android',
      nativeSupported: false,
      registrationState: 'ERROR',
      registrationError: err?.message || 'Unable to read native geofence status.',
    };
  }
}

export async function requestForegroundLocationPermission() {
  if (!isAndroidNative()) {
    return new Promise((resolve) => {
      if (!navigator.geolocation) {
        resolve({ fineLocationGranted: false, error: 'Geolocation unavailable in browser.' });
        return;
      }
      navigator.geolocation.getCurrentPosition(
        () => resolve({ fineLocationGranted: true }),
        (err) => resolve({ fineLocationGranted: false, error: err.message }),
        { enableHighAccuracy: true, timeout: 8000 }
      );
    });
  }
  return CampusGeofence.requestForegroundPermissions();
}

export async function requestBackgroundLocationPermission() {
  if (!isAndroidNative()) {
    return getNativeGeofenceStatus();
  }
  return CampusGeofence.requestBackgroundPermission();
}

export async function openDeviceLocationSettings() {
  if (!isAndroidNative()) return;
  return CampusGeofence.openLocationSettings();
}

export async function openAppLocationSettings() {
  if (!isAndroidNative()) return;
  return CampusGeofence.openAppSettings();
}

export async function getCurrentDevicePosition() {
  if (isAndroidNative()) {
    const status = await getNativeGeofenceStatus();
    if (!status?.fineLocationGranted) {
      const requested = await CampusGeofence.requestForegroundPermissions();
      if (!requested?.fineLocationGranted) {
        if (requested?.coarseLocationGranted) {
          throw new Error('Precise location is required. Enable "Precise" in App Settings -> Location.');
        }
        throw new Error('Location permission denied. Allow Precise Location in App Settings.');
      }
    }
    const postStatus = await getNativeGeofenceStatus();
    if (postStatus && postStatus.locationServicesEnabled === false) {
      await openDeviceLocationSettings();
      throw new Error('Device GPS is turned off. Enable Location and try again.');
    }
    return CampusGeofence.getCurrentPosition();
  }

  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) {
      reject(new Error('Geolocation is not supported in this browser.'));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        resolve({
          latitude: pos.coords.latitude,
          longitude: pos.coords.longitude,
          accuracy: pos.coords.accuracy,
          timestamp: pos.timestamp,
        });
      },
      (err) => reject(new Error(err.message || 'Unable to get current location.')),
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 }
    );
  });
}

function attachNativeEventListener() {
  if (!isAndroidNative() || nativeEventListenerAttached) return;
  nativeEventListenerAttached = true;

  CampusGeofence.addListener('geofenceEventProcessed', (payload) => {
    console.log('[Geofence] Native background event processed:', payload);
    window.dispatchEvent(new CustomEvent('attendance_updated', { detail: payload }));
    window.dispatchEvent(new CustomEvent('xoffice:geofence-event', { detail: payload }));
  }).catch((err) => {
    console.warn('[Geofence] Native listener warning:', err);
  });
}

/**
 * Configures and registers the native Android GeofencingClient for the signed-in employee.
 * Safe to invoke on startup, after login, after permission grant, or after Admin updates settings.
 */
export async function syncEmployeeGeofence(user) {
  if (!user?.id) return null;
  attachNativeEventListener();

  const { settings } = await fetchGeofenceSettings();
  if (!isAndroidNative()) {
    return { settings, status: await getNativeGeofenceStatus() };
  }

  if (!settings) {
    return { settings: null, status: await getNativeGeofenceStatus() };
  }

  let accessToken = '';
  try {
    const { data } = await supabase.auth.getSession();
    accessToken = data?.session?.access_token || '';
  } catch {
    // Fallback when using legacy employee session
  }

  try {
    const todayStr = getLocalDateStr(new Date());
    let isWorkingWfhToday = false;
    let hasOfficeCheckInToday = false;

    try {
      const { data: todayRows } = await supabase
        .from('attendance')
        .select('attendance_type, status, check_in, check_in_time')
        .eq('employee_id', user.id)
        .or(`attendance_date.eq.${todayStr},date.eq.${todayStr}`);

      (todayRows || []).forEach((r) => {
        if (r.status === 'absent' || r.status === 'leave') return;
        if (r.attendance_type === 'wfh') {
          isWorkingWfhToday = true;
        } else if (r.check_in || r.check_in_time) {
          hasOfficeCheckInToday = true;
        }
      });
    } catch {
      // ignore offline check
    }

    // Fallback check against active local timer session
    try {
      const cached = localStorage.getItem('active_shift_session');
      if (cached) {
        const parsed = JSON.parse(cached);
        if (
          parsed?.employee_id === user.id &&
          (parsed?.date === todayStr || parsed?.attendance_date === todayStr) &&
          parsed?.attendance_type === 'wfh'
        ) {
          isWorkingWfhToday = true;
        }
      }
    } catch {
      // ignore
    }

    // Never register campus EXIT geofence for employees actively working WFH from home
    if (isWorkingWfhToday) {
      await CampusGeofence.unregisterGeofence({ clearSession: false }).catch(() => {});
      const baseStatus = await getNativeGeofenceStatus();
      return {
        settings,
        status: {
          ...baseStatus,
          registrationState: 'WFH_EXEMPT',
          isWfhExempt: true,
        },
      };
    }

    // For WFH-enabled employees logging in from home before office attendance:
    // monitor campus ENTRY only (never EXIT) until they actually check in at campus
    const wfhAuthorized = hasWfhAccess(user) || parsePermissionsFromRecord(user)?.wfh_enabled;
    const monitorExit = !wfhAuthorized || hasOfficeCheckInToday;

    // Prompt foreground location once cleanly when campus geofencing is enabled
    // Delayed slightly so it never collides with Android notification permission dialog on login
    const currentStatus = await getNativeGeofenceStatus();
    const locPromptKey = `xoffice_loc_perm_prompted_${user.id}`;
    if (
      settings.is_enabled &&
      monitorExit &&
      !currentStatus?.fineLocationGranted &&
      !currentStatus?.coarseLocationGranted &&
      !localStorage.getItem(locPromptKey)
    ) {
      localStorage.setItem(locPromptKey, 'true');
      await new Promise((r) => setTimeout(r, 2500));
      try {
        await CampusGeofence.requestForegroundPermissions();
      } catch {
        // Continue cleanly to registration status update
      }
    }

    const status = await CampusGeofence.configureAndRegister({
      employeeId: user.id,
      employeeCode: user.employee_id || '',
      accessToken,
      supabaseUrl: SUPABASE_URL,
      supabaseAnonKey: SUPABASE_ANON_KEY,
      geofenceId: settings.id || 'xoffice_campus_geofence',
      campusName: settings.campus_name || 'Main Campus',
      latitude: Number(settings.latitude),
      longitude: Number(settings.longitude),
      radiusMeters: Number(settings.radius_meters || 100),
      isEnabled: Boolean(settings.is_enabled),
      monitorExit,
    });

    // Attempt flushing any queued offline transitions now that we are online/syncing
    if (status?.pendingQueueCount > 0) {
      CampusGeofence.flushPendingEvents().catch(() => {});
    }

    return { settings, status };
  } catch (err) {
    console.warn('[Geofence] Native configureAndRegister note:', err?.message || err);
    return { settings, status: await getNativeGeofenceStatus() };
  }
}

export async function pauseGeofenceForWfh() {
  if (!isAndroidNative()) return;
  try {
    await CampusGeofence.unregisterGeofence({ clearSession: false });
  } catch {
    // ignore
  }
}

export async function unregisterEmployeeGeofence() {
  if (!isAndroidNative()) return;
  try {
    await CampusGeofence.unregisterGeofence({ clearSession: true });
  } catch (err) {
    console.warn('[Geofence] Unregister note:', err);
  }
}

/**
 * One-shot GPS position check & server-validated check-in/exit (used on manual GPS trigger).
 */
export async function triggerOneShotGpsAttendance(user, eventType = 'ENTRY') {
  if (!user?.id) throw new Error('Authenticated employee required.');
  if (String(eventType).toUpperCase() === 'EXIT') {
    const todayStr = getLocalDateStr(new Date());
    const { data: todayRows } = await supabase
      .from('attendance')
      .select('attendance_type, status')
      .eq('employee_id', user.id)
      .or(`attendance_date.eq.${todayStr},date.eq.${todayStr}`);
    const isWfh = (todayRows || []).some((r) => r.status !== 'absent' && r.attendance_type === 'wfh');
    if (isWfh) {
      return { success: true, ignored: true, status: 'IGNORED_WFH' };
    }
  }

  const pos = await getCurrentDevicePosition();
  const now = new Date();
  const eventKey = `${user.id}_${eventType}_MANUAL_${Math.floor(now.getTime() / (2 * 60 * 1000))}`;

  const res = await invokeGpsFunction({
    action: 'process_geofence_event',
    employeeId: user.id,
    employeeCode: user.employee_id,
    eventType,
    eventKey,
    latitude: pos.latitude,
    longitude: pos.longitude,
    accuracy: pos.accuracy,
    eventTimestamp: now.toISOString(),
    tzOffsetMinutes: now.getTimezoneOffset(),
    triggerSource: 'foreground_manual_gps_check',
  });

  window.dispatchEvent(new CustomEvent('attendance_updated', { detail: res }));
  return res;
}

export function isSpuriousWfhExitEvent(ev, attForDate, emp, hasCampusEntryOnDate = false) {
  if (!ev || ev.event_type !== 'EXIT') return false;
  if (ev.processing_status === 'IGNORED_WFH') return true;
  if (String(ev.error_message || '').toLowerCase().includes('wfh')) return true;
  if (attForDate && attForDate.attendance_type === 'wfh' && attForDate.status !== 'absent') {
    return true;
  }
  const wfhAuth = Boolean(emp && (hasWfhAccess(emp) || parsePermissionsFromRecord(emp)?.wfh_enabled));
  if (wfhAuth) {
    const hasOfficeCheckIn =
      attForDate &&
      attForDate.status !== 'absent' &&
      attForDate.status !== 'leave' &&
      attForDate.attendance_type !== 'wfh' &&
      Boolean(attForDate.check_in_time || attForDate.check_in);
    if (!hasOfficeCheckIn && !hasCampusEntryOnDate) {
      return true;
    }
  }
  return false;
}

export async function fetchEmployeeGeofenceHistory(employeeId, limit = 15) {
  try {
    const [res, attRes, empRes] = await Promise.all([
      invokeGpsFunction({
        action: 'get_employee_events',
        employeeId,
        limit,
      }),
      supabase
        .from('attendance')
        .select('attendance_date, date, attendance_type, status, check_in, check_in_time')
        .eq('employee_id', employeeId)
        .order('created_at', { ascending: false })
        .limit(30),
      supabase.from('employees').select('*').eq('id', employeeId).maybeSingle(),
    ]);

    const rawEvents = res?.events || [];
    const attByDate = {};
    (attRes?.data || []).forEach((a) => {
      const dStr = a.attendance_date || a.date;
      if (dStr && !attByDate[dStr]) attByDate[dStr] = a;
    });
    const entryDates = new Set();
    rawEvents.forEach((ev) => {
      if (ev.event_type === 'ENTRY') {
        const dStr = ev.metadata?.localDate || getLocalDateStr(new Date(ev.event_timestamp));
        entryDates.add(dStr);
      }
    });

    return rawEvents.filter((ev) => {
      const dStr = ev.metadata?.localDate || getLocalDateStr(new Date(ev.event_timestamp));
      return !isSpuriousWfhExitEvent(ev, attByDate[dStr], empRes?.data || null, entryDates.has(dStr));
    });
  } catch {
    return [];
  }
}

export async function fetchAdminGpsMonitoring(adminId, date) {
  const [mon, attRes, empRes] = await Promise.all([
    invokeGpsFunction({
      action: 'get_admin_monitoring',
      adminId,
      date,
    }),
    supabase
      .from('attendance')
      .select('id, employee_id, date, attendance_date, attendance_type, status, check_in, check_in_time, check_out, check_out_time')
      .or(`attendance_date.eq.${date},date.eq.${date}`),
    supabase.from('employees').select('*'),
  ]);

  if (!mon?.success) return mon;

  const empMap = {};
  (empRes?.data || []).forEach((e) => {
    empMap[e.id] = e;
  });

  const attByEmpDate = {};
  (attRes?.data || []).forEach((a) => {
    const dStr = a.attendance_date || a.date || date;
    attByEmpDate[`${a.employee_id}_${dStr}`] = a;
  });

  const rawEvents = mon.events || [];
  const entryEmpDates = new Set();
  rawEvents.forEach((ev) => {
    if (ev.event_type === 'ENTRY') {
      const evDate = ev.metadata?.localDate || getLocalDateStr(new Date(ev.event_timestamp));
      entryEmpDates.add(`${ev.employee_id}_${evDate}`);
    }
  });

  const cleanedEvents = rawEvents.filter((ev) => {
    const evDate = ev.metadata?.localDate || getLocalDateStr(new Date(ev.event_timestamp));
    const emp = empMap[ev.employee_id] || ev.employee || null;
    const att = ev.attendance || attByEmpDate[`${ev.employee_id}_${evDate}`] || null;
    return !isSpuriousWfhExitEvent(ev, att, emp, entryEmpDates.has(`${ev.employee_id}_${evDate}`));
  });

  const targetDateEvents = cleanedEvents.filter((ev) => {
    const evDate = ev.metadata?.localDate || getLocalDateStr(new Date(ev.event_timestamp));
    return evDate === date;
  });

  return {
    ...mon,
    events: cleanedEvents,
    kpis: {
      ...(mon.kpis || {}),
      totalGpsEventsToday: targetDateEvents.length,
      gpsCheckInsToday: targetDateEvents.filter((e) => e.processing_status === 'CHECKED_IN').length,
      gpsCheckOutsToday: targetDateEvents.filter((e) => e.processing_status === 'CHECKED_OUT').length,
      campusExitsToday: targetDateEvents.filter((e) => e.event_type === 'EXIT').length,
      currentlyCheckedInCount: (mon.currentlyCheckedIn || []).length,
    },
  };
}

export async function adminCorrectAttendanceServer({
  adminId,
  attendanceId,
  employeeId,
  date,
  checkInIso,
  checkOutIso,
  status,
  reason,
}) {
  const res = await invokeGpsFunction({
    action: 'admin_correct_attendance',
    adminId,
    attendanceId,
    employeeId,
    date,
    checkInIso,
    checkOutIso,
    status,
    reason,
    tzOffsetMinutes: new Date().getTimezoneOffset(),
  });
  window.dispatchEvent(new CustomEvent('attendance_updated'));
  return res;
}
