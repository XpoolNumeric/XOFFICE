// Supabase Edge Function: "gps-attendance"
// Handles TSK-002 Server-Side Campus Geofence Configuration, Event Validation,
// Idempotent GPS_AUTO Check-In / Exit / Configurable Check-Out, Monitoring,
// Audit Corrections, and Admin Push Alerts via existing send-push-notification.

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const COMPANY_FULL_DAY_HOURS = 8.0;
const COMPANY_WORK_START_HOUR = 9;
const COMPANY_WORK_START_MINUTE = 0;
const COMPANY_GRACE_PERIOD_MINUTES = 30; // 09:00 AM - 09:30 AM On Time; > 09:30 AM Late

function jsonResponse(payload: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function toRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

function haversineDistanceMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371000;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c);
}

/**
 * Formats an ISO timestamp in Asia/Kolkata (+05:30) or requested offset
 * so notifications show accurate local office time.
 */
function formatLocalTime12(date: Date, tzOffsetMinutes = -330): string {
  const localMs = date.getTime() - tzOffsetMinutes * 60 * 1000;
  const local = new Date(localMs);
  let hours = local.getUTCHours();
  const minutes = String(local.getUTCMinutes()).padStart(2, "0");
  const ampm = hours >= 12 ? "PM" : "AM";
  hours = hours % 12 || 12;
  return `${String(hours).padStart(2, "0")}:${minutes} ${ampm}`;
}

function getLocalDateStr(date: Date, tzOffsetMinutes = -330): string {
  const localMs = date.getTime() - tzOffsetMinutes * 60 * 1000;
  return new Date(localMs).toISOString().split("T")[0];
}

function getLocalClockMinutes(date: Date, tzOffsetMinutes = -330): { hour: number; minute: number } {
  const localMs = date.getTime() - tzOffsetMinutes * 60 * 1000;
  const local = new Date(localMs);
  return { hour: local.getUTCHours(), minute: local.getUTCMinutes() };
}

function isEmployeeWfhEnabledProfile(emp: any): boolean {
  if (!emp) return false;
  if (emp.wfh_enabled === true || emp.dashboard_access === true) return true;
  if (typeof emp.phone === "string" && emp.phone.includes("PERMS:")) {
    try {
      const idx = emp.phone.indexOf("PERMS:");
      const parsed = JSON.parse(emp.phone.slice(idx + 6).trim());
      if (parsed?.w) return true;
    } catch {
      // ignore malformed phone tag
    }
  }
  const role = String(emp.role || "").toLowerCase();
  const jobRole = String(emp.job_role || "").toLowerCase();
  return role === "admin" || role === "hr" || jobRole.includes("hr");
}

function isSpuriousWfhExitEvent(
  ev: any,
  evDate: string,
  attForEmpDate: any,
  emp: any,
  hasEntryOnEmpDate: boolean
): boolean {
  if (!ev || ev.event_type !== "EXIT") return false;
  if (ev.processing_status === "IGNORED_WFH") return true;
  if (String(ev.error_message || "").toLowerCase().includes("wfh")) return true;
  if (attForEmpDate && attForEmpDate.attendance_type === "wfh" && attForEmpDate.status !== "absent") {
    return true;
  }
  if (isEmployeeWfhEnabledProfile(emp)) {
    const hasOfficeCheckIn =
      attForEmpDate &&
      attForEmpDate.status !== "absent" &&
      attForEmpDate.status !== "leave" &&
      attForEmpDate.attendance_type !== "wfh" &&
      Boolean(attForEmpDate.check_in_time || attForEmpDate.check_in);
    if (!hasOfficeCheckIn && !hasEntryOnEmpDate) {
      return true;
    }
  }
  return false;
}

/**
 * Server-side employee identity resolution.
 * Never trusts client-supplied role flags.
 */
async function resolveVerifiedEmployee(
  supabaseAdmin: any,
  authHeader: string | null,
  claimedEmployeeId?: string | null
) {
  const strictJwt = Deno.env.get("XOFFICE_STRICT_JWT") === "true";
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";

  // 1. If a GoTrue JWT is provided and maps via auth_user_id or google_auth_user_id, verify authoritatively
  if (authHeader && authHeader.startsWith("Bearer ")) {
    const token = authHeader.replace("Bearer ", "").trim();
    if (token && serviceKey && token === serviceKey && claimedEmployeeId && typeof claimedEmployeeId === "string") {
      const { data: svcEmp } = await supabaseAdmin
        .from("employees")
        .select("id, employee_id, name, role, job_role")
        .eq("id", claimedEmployeeId)
        .maybeSingle();
      if (svcEmp) return svcEmp;
    }
    if (token && token !== anonKey) {
      try {
        const { data: { user: authUser } } = await supabaseAdmin.auth.getUser(token);
        if (authUser?.id) {
          const { data: jwtEmp } = await supabaseAdmin
            .from("employees")
            .select("id, employee_id, name, role, job_role")
            .or(`auth_user_id.eq.${authUser.id},google_auth_user_id.eq.${authUser.id}`)
            .maybeSingle();
          if (jwtEmp) return jwtEmp;
        }
        if (strictJwt) return null;
      } catch {
        if (strictJwt) return null;
        // Fallback when strict JWT mode is disabled for legacy/hybrid logins
      }
    }
  }

  if (strictJwt) {
    return null;
  }

  // 2. Legacy/Hybrid auth lookup (disable via XOFFICE_STRICT_JWT=true after full GoTrue provisioning)
  if (claimedEmployeeId && typeof claimedEmployeeId === "string") {
    const { data: emp } = await supabaseAdmin
      .from("employees")
      .select("id, employee_id, name, role, job_role")
      .eq("id", claimedEmployeeId)
      .maybeSingle();
    if (emp) return emp;
  }

  return null;
}

/**
 * Sends in-app notifications + server-side FCM push via existing send-push-notification Edge Function
 */
async function dispatchNotificationsAndPush(
  supabaseAdmin: any,
  supabaseUrl: string,
  serviceKey: string,
  {
    recipientUserIds,
    senderUserId = null,
    title,
    message,
    type = "ATTENDANCE",
    priority = "high",
    data = {},
  }: {
    recipientUserIds: string[];
    senderUserId?: string | null;
    title: string;
    message: string;
    type?: string;
    priority?: string;
    data?: Record<string, unknown>;
  }
) {
  const uniqueIds = Array.from(new Set(recipientUserIds.filter(Boolean)));
  if (uniqueIds.length === 0) return { sent: 0 };

  const nowIso = new Date().toISOString();

  // 1. Insert in-app notifications
  const rows = uniqueIds.map((uid) => ({
    recipient_user_id: uid,
    sender_user_id: senderUserId,
    type,
    title,
    message,
    data,
    priority,
    is_read: false,
    created_at: nowIso,
  }));

  const { error: notifErr } = await supabaseAdmin.from("notifications").insert(rows);
  if (notifErr) {
    console.warn("[gps-attendance] Notification DB insert warning:", notifErr.message);
  }

  // 2. Delegate FCM HTTP v1 delivery to existing send-push-notification Edge Function
  try {
    const pushRes = await fetch(`${supabaseUrl}/functions/v1/send-push-notification`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${serviceKey}`,
        apikey: serviceKey,
      },
      body: JSON.stringify({
        recipientUserIds: uniqueIds,
        title,
        message,
        data: {
          ...data,
          priority,
        },
      }),
    });
    const pushJson = await pushRes.json();
    return pushJson;
  } catch (err: any) {
    console.warn("[gps-attendance] Push dispatch error:", err?.message || err);
    return { success: false, error: err?.message || String(err) };
  }
}

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";

    if (!supabaseUrl || !serviceKey) {
      return jsonResponse({ success: false, error: "Supabase environment not configured." }, 500);
    }

    const supabaseAdmin = createClient(supabaseUrl, serviceKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const authHeader = req.headers.get("Authorization");
    const body = await req.json();
    const action = body?.action;

    // -------------------------------------------------------------------------
    // ACTION 1: GET ACTIVE GEOFENCE SETTINGS
    // -------------------------------------------------------------------------
    if (action === "get_settings") {
      const { data: settings, error } = await supabaseAdmin
        .from("geofence_settings")
        .select("*")
        .order("updated_at", { ascending: false })
        .limit(1)
        .maybeSingle();

      if (error) {
        return jsonResponse({ success: false, error: error.message }, 400);
      }

      return jsonResponse({ success: true, settings: settings || null });
    }

    // -------------------------------------------------------------------------
    // ACTION 2: SAVE / UPDATE GEOFENCE SETTINGS (ADMIN ONLY)
    // -------------------------------------------------------------------------
    if (action === "save_settings") {
      const caller = await resolveVerifiedEmployee(supabaseAdmin, authHeader, body?.adminId);
      if (!caller || caller.role?.toLowerCase() !== "admin") {
        return jsonResponse({ success: false, error: "Forbidden: System Admin authorization required." }, 403);
      }

      const input = body?.settings || {};
      const campusName = String(input.campus_name || "").trim();
      const latitude = Number(input.latitude);
      const longitude = Number(input.longitude);
      const radiusMeters = Number(input.radius_meters ?? 100);
      const graceMinutes = Number(input.grace_period_minutes ?? COMPANY_GRACE_PERIOD_MINUTES);
      const exitDwellMinutes = Number(input.exit_dwell_minutes ?? 10);
      const workStartHour = Number(input.work_start_hour ?? COMPANY_WORK_START_HOUR);
      const workStartMinute = Number(input.work_start_minute ?? COMPANY_WORK_START_MINUTE);
      const checkOutPolicy = String(input.check_out_policy || "exit_disabled");

      if (!campusName) {
        return jsonResponse({ success: false, error: "Campus name is required." }, 400);
      }
      if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90) {
        return jsonResponse({ success: false, error: "Invalid campus latitude (-90 to 90)." }, 400);
      }
      if (!Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
        return jsonResponse({ success: false, error: "Invalid campus longitude (-180 to 180)." }, 400);
      }
      if (!Number.isFinite(radiusMeters) || radiusMeters < 20 || radiusMeters > 5000) {
        return jsonResponse({ success: false, error: "Geofence radius must be between 20 and 5000 metres." }, 400);
      }
      if (!Number.isFinite(graceMinutes) || graceMinutes < 0 || graceMinutes > 180) {
        return jsonResponse({ success: false, error: "Grace period must be between 0 and 180 minutes." }, 400);
      }

      const validPolicies = ["exit_disabled", "immediate_on_exit", "after_grace_exit", "end_of_shift_only"];
      const safePolicy = validPolicies.includes(checkOutPolicy) ? checkOutPolicy : "exit_disabled";
      const autoCheckOutEnabled = Boolean(input.auto_check_out_enabled) && safePolicy !== "exit_disabled";

      const { data: existing } = await supabaseAdmin
        .from("geofence_settings")
        .select("id")
        .order("updated_at", { ascending: false })
        .limit(1)
        .maybeSingle();

      const payload = {
        campus_name: campusName,
        latitude,
        longitude,
        radius_meters: Math.round(radiusMeters),
        is_enabled: Boolean(input.is_enabled),
        auto_check_in_enabled: input.auto_check_in_enabled !== false,
        auto_check_out_enabled: autoCheckOutEnabled,
        check_out_policy: autoCheckOutEnabled ? safePolicy : "exit_disabled",
        work_start_hour: Math.min(23, Math.max(0, Math.round(workStartHour))),
        work_start_minute: Math.min(59, Math.max(0, Math.round(workStartMinute))),
        grace_period_minutes: Math.round(graceMinutes),
        exit_dwell_minutes: Math.min(240, Math.max(0, Math.round(exitDwellMinutes))),
        admin_push_alerts_enabled: input.admin_push_alerts_enabled !== false,
        alert_on_entry: input.alert_on_entry !== false,
        alert_on_exit: input.alert_on_exit !== false,
        updated_by: caller.id,
        updated_at: new Date().toISOString(),
      };

      const res = existing?.id
        ? await supabaseAdmin.from("geofence_settings").update(payload).eq("id", existing.id).select().single()
        : await supabaseAdmin.from("geofence_settings").insert(payload).select().single();

      if (res.error) {
        return jsonResponse({ success: false, error: res.error.message }, 400);
      }

      return jsonResponse({ success: true, settings: res.data });
    }

    // -------------------------------------------------------------------------
    // ACTION 3: PROCESS GEOFENCE EVENT (ENTRY / EXIT / DWELL)
    // -------------------------------------------------------------------------
    if (action === "process_geofence_event") {
      const employee = await resolveVerifiedEmployee(supabaseAdmin, authHeader, body?.employeeId);
      if (!employee) {
        return jsonResponse({ success: false, error: "Unauthorized: Valid employee identity required." }, 401);
      }

      const rawType = String(body?.eventType || "").toUpperCase();
      const eventType = rawType === "EXIT" ? "EXIT" : rawType === "DWELL" ? "DWELL" : "ENTRY";
      const tzOffsetMinutes = Number.isFinite(Number(body?.tzOffsetMinutes))
        ? Number(body.tzOffsetMinutes)
        : -330; // Default IST (+05:30)

      // Timestamp validation
      const parsedTs = body?.eventTimestamp ? new Date(body.eventTimestamp) : new Date();
      const now = new Date();
      if (isNaN(parsedTs.getTime())) {
        return jsonResponse({ success: false, error: "Invalid event timestamp." }, 400);
      }
      const driftMs = parsedTs.getTime() - now.getTime();
      if (driftMs > 5 * 60 * 1000 || now.getTime() - parsedTs.getTime() > 24 * 60 * 60 * 1000) {
        return jsonResponse({ success: false, error: "Event timestamp outside accepted verification window." }, 400);
      }

      const eventIso = parsedTs.toISOString();
      const localDate = getLocalDateStr(parsedTs, tzOffsetMinutes);
      const timeFormatted = formatLocalTime12(parsedTs, tzOffsetMinutes);

      // Unique idempotency key
      const minuteBucket = Math.floor(parsedTs.getTime() / (2 * 60 * 1000));
      const eventKey = String(
        body?.eventKey || `${employee.id}_${eventType}_${localDate}_${minuteBucket}`
      ).slice(0, 180);

      // Check existing event by eventKey (idempotency)
      const { data: dupByKey } = await supabaseAdmin
        .from("geofence_events")
        .select("*")
        .eq("event_key", eventKey)
        .maybeSingle();

      if (dupByKey) {
        return jsonResponse({
          success: true,
          duplicate: true,
          status: dupByKey.processing_status,
          event: dupByKey,
        });
      }

      // Fetch active geofence settings
      const { data: settings } = await supabaseAdmin
        .from("geofence_settings")
        .select("*")
        .order("updated_at", { ascending: false })
        .limit(1)
        .maybeSingle();

      const lat = body?.latitude !== undefined && body?.latitude !== null ? Number(body.latitude) : null;
      const lng = body?.longitude !== undefined && body?.longitude !== null ? Number(body.longitude) : null;
      const accuracy = body?.accuracy !== undefined && body?.accuracy !== null ? Number(body.accuracy) : null;

      let distanceMeters: number | null = null;
      if (
        settings &&
        lat !== null &&
        lng !== null &&
        Number.isFinite(lat) &&
        Number.isFinite(lng)
      ) {
        distanceMeters = haversineDistanceMeters(lat, lng, settings.latitude, settings.longitude);
      }

      const insertEventLog = async (
        processingStatus: string,
        attendanceId: string | null = null,
        errorMessage: string | null = null,
        adminAlertSent = false
      ) => {
        const { data: ev, error: evErr } = await supabaseAdmin
          .from("geofence_events")
          .insert({
            event_key: eventKey,
            employee_id: employee.id,
            employee_code: employee.employee_id,
            geofence_id: settings?.id || null,
            event_type: eventType,
            latitude: lat,
            longitude: lng,
            accuracy_meters: accuracy,
            distance_meters: distanceMeters,
            event_timestamp: eventIso,
            source: "GPS_AUTO",
            processing_status: processingStatus,
            attendance_id: attendanceId,
            admin_alert_sent: adminAlertSent,
            error_message: errorMessage,
            metadata: {
              triggerSource: body?.triggerSource || "android_geofence",
              localDate,
            },
          })
          .select()
          .single();

        if (evErr && evErr.code === "23505") {
          const { data: existingEv } = await supabaseAdmin
            .from("geofence_events")
            .select("*")
            .eq("event_key", eventKey)
            .maybeSingle();
          return { event: existingEv, isDup: true };
        }
        return { event: ev, isDup: false };
      };

      // 1. Check if geofencing is enabled globally
      if (!settings || !settings.is_enabled) {
        const { event } = await insertEventLog("IGNORED_DISABLED", null, "Campus geofencing is disabled by Admin.");
        return jsonResponse({ success: true, status: "IGNORED_DISABLED", event });
      }

      // 2. Rate limiting / anti-bounce guard (same employee + eventType within last 2 minutes)
      const twoMinsAgo = new Date(parsedTs.getTime() - 2 * 60 * 1000).toISOString();
      const { data: recentSame } = await supabaseAdmin
        .from("geofence_events")
        .select("id, processing_status")
        .eq("employee_id", employee.id)
        .eq("event_type", eventType)
        .gte("event_timestamp", twoMinsAgo)
        .limit(1)
        .maybeSingle();

      if (recentSame) {
        const { event } = await insertEventLog("IGNORED_DUPLICATE", null, "Debounced duplicate geofence transition.");
        return jsonResponse({ success: true, duplicate: true, status: "IGNORED_DUPLICATE", event });
      }

      // 3. Signal accuracy & distance checks for ENTRY
      const maxAcceptableAccuracy = Math.max(300, settings.radius_meters * 2.5);
      if (eventType === "ENTRY" || eventType === "DWELL") {
        if (!settings.auto_check_in_enabled) {
          const { event } = await insertEventLog("IGNORED_DISABLED", null, "Automatic GPS check-in is disabled.");
          return jsonResponse({ success: true, status: "IGNORED_DISABLED", event });
        }

        if (accuracy !== null && accuracy > maxAcceptableAccuracy) {
          const { event } = await insertEventLog(
            "IGNORED_ACCURACY",
            null,
            `GPS accuracy (${Math.round(accuracy)}m) exceeded reliability threshold (${Math.round(maxAcceptableAccuracy)}m).`
          );
          return jsonResponse({ success: false, status: "IGNORED_ACCURACY", error: event?.error_message, event });
        }

        // Tolerance allows boundary GPS jitter up to min(accuracy, 60m)
        const allowedMaxDistance = settings.radius_meters + Math.min(accuracy ?? 35, 60);
        if (distanceMeters !== null && distanceMeters > allowedMaxDistance) {
          const { event } = await insertEventLog(
            "IGNORED_OUT_OF_RANGE",
            null,
            `Detected distance ${distanceMeters}m is outside campus geofence (${settings.radius_meters}m).`
          );
          return jsonResponse({ success: false, status: "IGNORED_OUT_OF_RANGE", error: event?.error_message, event });
        }

        // Check existing today attendance record
        const { data: todayRecords } = await supabaseAdmin
          .from("attendance")
          .select("*")
          .eq("employee_id", employee.id)
          .or(`attendance_date.eq.${localDate},date.eq.${localDate}`)
          .order("created_at", { ascending: false });

        const todayExisting = (todayRecords || [])[0] || null;

        // Also check any open session today
        const activeSession = (todayRecords || []).find(
          (r: any) => (r.check_in_time || r.check_in) && !(r.check_out_time || r.check_out) && r.status !== "completed"
        );

        if (activeSession) {
          const { event } = await insertEventLog(
            "IGNORED_DUPLICATE",
            activeSession.id,
            "Employee already has an active attendance session today."
          );
          return jsonResponse({
            success: true,
            duplicate: true,
            status: "IGNORED_DUPLICATE",
            attendance: activeSession,
            event,
          });
        }

        if (todayExisting && (todayExisting.check_out_time || todayExisting.check_out || todayExisting.status === "completed")) {
          const { event } = await insertEventLog(
            "IGNORED_DUPLICATE",
            todayExisting.id,
            "Today's attendance shift is already completed."
          );
          return jsonResponse({
            success: true,
            duplicate: true,
            status: "IGNORED_DUPLICATE",
            attendance: todayExisting,
            event,
          });
        }

        // Compute late status using configured policy (default: 09:00 AM start, 09:00 AM - 09:30 AM on time)
        const { hour, minute } = getLocalClockMinutes(parsedTs, tzOffsetMinutes);
        const currentTotalMin = hour * 60 + minute;
        const baseStartMin = (settings.work_start_hour ?? COMPANY_WORK_START_HOUR) * 60 + (settings.work_start_minute ?? COMPANY_WORK_START_MINUTE);
        const graceLimitMin = baseStartMin + (settings.grace_period_minutes ?? COMPANY_GRACE_PERIOD_MINUTES);
        const isLate = currentTotalMin > graceLimitMin;
        const lateMinutes = isLate ? Math.max(1, currentTotalMin - baseStartMin) : 0;
        const checkInStatus = isLate ? "late" : "working";

        // Log event first to obtain geofence_event_id
        const { event: createdEvent, isDup } = await insertEventLog("RECEIVED");
        if (isDup || !createdEvent) {
          return jsonResponse({ success: true, duplicate: true, status: "IGNORED_DUPLICATE" });
        }

        let attendanceRecord = null;
        if (todayExisting && (todayExisting.status === "absent" || !todayExisting.check_in_time)) {
          const { data: updated, error: updErr } = await supabaseAdmin
            .from("attendance")
            .update({
              status: checkInStatus,
              check_in: eventIso,
              check_in_time: eventIso,
              late_minutes: lateMinutes,
              attendance_type: "office",
              scan_method: "GPS_AUTO",
              source: "GPS_AUTO",
              geofence_event_id: createdEvent.id,
              location_accuracy: accuracy,
              event_status: "CHECKED_IN",
              check_in_lat: lat,
              check_in_lng: lng,
              notes: `Auto checked in via ${settings.campus_name} geofence`,
              updated_at: new Date().toISOString(),
            })
            .eq("id", todayExisting.id)
            .select()
            .single();

          if (updErr) {
            await supabaseAdmin
              .from("geofence_events")
              .update({ processing_status: "FAILED", error_message: updErr.message })
              .eq("id", createdEvent.id);
            return jsonResponse({ success: false, error: updErr.message }, 500);
          }
          attendanceRecord = updated;
        } else {
          const { data: inserted, error: insErr } = await supabaseAdmin
            .from("attendance")
            .insert({
              employee_id: employee.id,
              attendance_date: localDate,
              date: localDate,
              check_in: eventIso,
              check_in_time: eventIso,
              status: checkInStatus,
              late_minutes: lateMinutes,
              attendance_type: "office",
              scan_method: "GPS_AUTO",
              source: "GPS_AUTO",
              geofence_event_id: createdEvent.id,
              location_accuracy: accuracy,
              event_status: "CHECKED_IN",
              check_in_lat: lat,
              check_in_lng: lng,
              total_hours: 0,
              overtime_minutes: 0,
              break_hours: 0,
              notes: `Auto checked in via ${settings.campus_name} geofence`,
              created_at: new Date().toISOString(),
              updated_at: new Date().toISOString(),
            })
            .select()
            .single();

          if (insErr) {
            await supabaseAdmin
              .from("geofence_events")
              .update({ processing_status: "FAILED", error_message: insErr.message })
              .eq("id", createdEvent.id);
            return jsonResponse({ success: false, error: insErr.message }, 500);
          }
          attendanceRecord = inserted;
        }

        // Send Employee confirmation notification
        await dispatchNotificationsAndPush(supabaseAdmin, supabaseUrl, serviceKey, {
          recipientUserIds: [employee.id],
          title: "GPS Attendance Check-In",
          message: `You were automatically checked in at ${timeFormatted} (${settings.campus_name}).`,
          type: "ATTENDANCE",
          priority: "high",
          data: {
            screen: "/attendance",
            action: "CHECKED_IN",
            source: "GPS_AUTO",
            attendanceId: attendanceRecord?.id,
            geofenceEventId: createdEvent.id,
            employeeId: employee.id,
          },
        });

        // Send System Admin alert if enabled
        let adminAlertSent = false;
        if (settings.admin_push_alerts_enabled && settings.alert_on_entry) {
          const { data: admins } = await supabaseAdmin
            .from("employees")
            .select("id")
            .eq("role", "admin");
          const adminIds = (admins || []).map((a: any) => a.id).filter(Boolean);
          if (adminIds.length > 0) {
            await dispatchNotificationsAndPush(supabaseAdmin, supabaseUrl, serviceKey, {
              recipientUserIds: adminIds,
              senderUserId: employee.id,
              title: "GPS Attendance Check-In",
              message: `${employee.name} automatically checked in at ${timeFormatted} through campus geofencing.`,
              type: "ATTENDANCE",
              priority: "high",
              data: {
                screen: "/admin/gps-attendance",
                attendanceId: attendanceRecord?.id,
                geofenceEventId: createdEvent.id,
                employeeId: employee.id,
                eventType: "ENTRY",
              },
            });
            adminAlertSent = true;
          }
        }

        const { data: finalEvent } = await supabaseAdmin
          .from("geofence_events")
          .update({
            processing_status: "CHECKED_IN",
            attendance_id: attendanceRecord?.id || null,
            admin_alert_sent: adminAlertSent,
          })
          .eq("id", createdEvent.id)
          .select()
          .single();

        return jsonResponse({
          success: true,
          status: "CHECKED_IN",
          attendance: attendanceRecord,
          event: finalEvent,
        });
      }

      // -----------------------------------------------------------------------
      // EXIT EVENT PROCESSING (Never log or check out WFH / off-campus remote workers)
      // -----------------------------------------------------------------------
      const { data: todayRecords } = await supabaseAdmin
        .from("attendance")
        .select("*")
        .eq("employee_id", employee.id)
        .or(`attendance_date.eq.${localDate},date.eq.${localDate}`)
        .order("created_at", { ascending: false });

      const activeSession = (todayRecords || []).find(
        (r: any) => (r.check_in_time || r.check_in) && !(r.check_out_time || r.check_out) && r.status !== "completed"
      );

      const isWorkingWfhToday = (todayRecords || []).some(
        (r: any) => r.status !== "absent" && r.status !== "leave" && r.attendance_type === "wfh"
      );

      if (isWorkingWfhToday) {
        return jsonResponse({
          success: true,
          ignored: true,
          status: "IGNORED_WFH",
          message: "Skipped campus exit: Employee is working from home (WFH).",
          attendance: activeSession || (todayRecords || [])[0] || null,
        });
      }

      // Check full employee profile + whether an office ENTRY occurred today
      const { data: empProfile } = await supabaseAdmin
        .from("employees")
        .select("*")
        .eq("id", employee.id)
        .maybeSingle();

      if (isEmployeeWfhEnabledProfile(empProfile || employee)) {
        const hasOfficeCheckInToday = (todayRecords || []).some(
          (r: any) =>
            r.status !== "absent" &&
            r.status !== "leave" &&
            r.attendance_type !== "wfh" &&
            Boolean(r.check_in_time || r.check_in)
        );
        if (!hasOfficeCheckInToday) {
          const { data: entryEvents } = await supabaseAdmin
            .from("geofence_events")
            .select("id")
            .eq("employee_id", employee.id)
            .eq("event_type", "ENTRY")
            .gte("event_timestamp", `${localDate}T00:00:00+05:30`)
            .limit(1);

          if (!entryEvents || entryEvents.length === 0) {
            return jsonResponse({
              success: true,
              ignored: true,
              status: "IGNORED_WFH",
              message: "Skipped campus exit: WFH-enabled employee is working off-campus.",
            });
          }
        }
      }

      const { event: createdExitEvent, isDup: isExitDup } = await insertEventLog("RECEIVED");
      if (isExitDup || !createdExitEvent) {
        return jsonResponse({ success: true, duplicate: true, status: "IGNORED_DUPLICATE" });
      }

      let canAutoCheckOut =
        Boolean(settings.auto_check_out_enabled) &&
        settings.check_out_policy !== "exit_disabled" &&
        Boolean(activeSession);

      if (canAutoCheckOut && settings.check_out_policy === "end_of_shift_only") {
        const { hour } = getLocalClockMinutes(parsedTs, tzOffsetMinutes);
        if (hour < 18) {
          canAutoCheckOut = false;
        }
      }

      if (canAutoCheckOut && settings.check_out_policy === "after_grace_exit" && activeSession) {
        const checkInMs = new Date(activeSession.check_in_time || activeSession.check_in).getTime();
        const minShiftMs = Math.max(10, settings.exit_dwell_minutes || 10) * 60 * 1000;
        if (parsedTs.getTime() - checkInMs < minShiftMs) {
          canAutoCheckOut = false;
        }
      }

      // Case A: Record Exit Only (Auto check-out disabled or policy defers check-out)
      if (!canAutoCheckOut) {
        let adminAlertSent = false;
        if (settings.admin_push_alerts_enabled && settings.alert_on_exit) {
          const { data: admins } = await supabaseAdmin
            .from("employees")
            .select("id")
            .eq("role", "admin");
          const adminIds = (admins || []).map((a: any) => a.id).filter(Boolean);
          if (adminIds.length > 0) {
            await dispatchNotificationsAndPush(supabaseAdmin, supabaseUrl, serviceKey, {
              recipientUserIds: adminIds,
              senderUserId: employee.id,
              title: "Campus Exit Detected",
              message: `${employee.name} exited the campus geofence at ${timeFormatted}.`,
              type: "ATTENDANCE",
              priority: "normal",
              data: {
                screen: "/admin/gps-attendance",
                attendanceId: activeSession?.id || null,
                geofenceEventId: createdExitEvent.id,
                employeeId: employee.id,
                eventType: "EXIT",
              },
            });
            adminAlertSent = true;
          }
        }

        const { data: exitUpdated } = await supabaseAdmin
          .from("geofence_events")
          .update({
            processing_status: "EXIT_LOGGED",
            attendance_id: activeSession?.id || null,
            admin_alert_sent: adminAlertSent,
          })
          .eq("id", createdExitEvent.id)
          .select()
          .single();

        return jsonResponse({
          success: true,
          status: "EXIT_LOGGED",
          event: exitUpdated,
          attendance: activeSession || null,
        });
      }

      // Case B: Auto Check-Out Enabled & Policy Satisfied
      const checkInDate = new Date(activeSession.check_in_time || activeSession.check_in);
      const diffMs = Math.max(0, parsedTs.getTime() - checkInDate.getTime());
      const grossHours = diffMs / (1000 * 60 * 60);

      let breakHours = Number(activeSession.break_hours) || 0;
      if (activeSession.break_start && activeSession.break_end) {
        const bDiff = Math.max(
          0,
          new Date(activeSession.break_end).getTime() - new Date(activeSession.break_start).getTime()
        );
        breakHours = bDiff / (1000 * 60 * 60);
      }

      const netHours = Math.max(0, grossHours - breakHours);
      const overtimeHours = netHours > COMPANY_FULL_DAY_HOURS ? netHours - COMPANY_FULL_DAY_HOURS : 0;
      const overtimeMinutes = Math.round(overtimeHours * 60);

      const { data: checkedOutAtt, error: outErr } = await supabaseAdmin
        .from("attendance")
        .update({
          check_out: eventIso,
          check_out_time: eventIso,
          total_hours: Number(netHours.toFixed(2)),
          overtime_minutes: overtimeMinutes,
          status: activeSession.status === "late" ? "late" : "completed",
          source: "GPS_AUTO",
          event_status: "CHECKED_OUT",
          check_out_lat: lat,
          check_out_lng: lng,
          updated_at: new Date().toISOString(),
        })
        .eq("id", activeSession.id)
        .select()
        .single();

      if (outErr) {
        await supabaseAdmin
          .from("geofence_events")
          .update({ processing_status: "FAILED", error_message: outErr.message })
          .eq("id", createdExitEvent.id);
        return jsonResponse({ success: false, error: outErr.message }, 500);
      }

      // Employee checkout confirmation
      await dispatchNotificationsAndPush(supabaseAdmin, supabaseUrl, serviceKey, {
        recipientUserIds: [employee.id],
        title: "GPS Attendance Check-Out",
        message: `You were checked out at ${timeFormatted} upon exiting ${settings.campus_name}.`,
        type: "ATTENDANCE",
        priority: "normal",
        data: {
          screen: "/attendance",
          action: "CHECKED_OUT",
          source: "GPS_AUTO",
          attendanceId: checkedOutAtt.id,
          geofenceEventId: createdExitEvent.id,
          employeeId: employee.id,
        },
      });

      // Admin checkout alert
      let adminAlertSent = false;
      if (settings.admin_push_alerts_enabled && settings.alert_on_exit) {
        const { data: admins } = await supabaseAdmin
          .from("employees")
          .select("id")
          .eq("role", "admin");
        const adminIds = (admins || []).map((a: any) => a.id).filter(Boolean);
        if (adminIds.length > 0) {
          await dispatchNotificationsAndPush(supabaseAdmin, supabaseUrl, serviceKey, {
            recipientUserIds: adminIds,
            senderUserId: employee.id,
            title: "GPS Attendance Check-Out",
            message: `${employee.name} checked out at ${timeFormatted} through campus geofencing.`,
            type: "ATTENDANCE",
            priority: "high",
            data: {
              screen: "/admin/gps-attendance",
              attendanceId: checkedOutAtt.id,
              geofenceEventId: createdExitEvent.id,
              employeeId: employee.id,
              eventType: "EXIT",
            },
          });
          adminAlertSent = true;
        }
      }

      const { data: finalExitEvent } = await supabaseAdmin
        .from("geofence_events")
        .update({
          processing_status: "CHECKED_OUT",
          attendance_id: checkedOutAtt.id,
          admin_alert_sent: adminAlertSent,
        })
        .eq("id", createdExitEvent.id)
        .select()
        .single();

      return jsonResponse({
        success: true,
        status: "CHECKED_OUT",
        attendance: checkedOutAtt,
        event: finalExitEvent,
      });
    }

    // -------------------------------------------------------------------------
    // ACTION 4: GET EMPLOYEE PERSONAL GEOFENCE EVENTS
    // -------------------------------------------------------------------------
    if (action === "get_employee_events") {
      const employee = await resolveVerifiedEmployee(supabaseAdmin, authHeader, body?.employeeId);
      if (!employee) {
        return jsonResponse({ success: false, error: "Unauthorized" }, 401);
      }

      const limit = Math.min(50, Math.max(1, Number(body?.limit || 15)));
      const [{ data: empFull }, { data: events, error }, { data: recentAtts }] = await Promise.all([
        supabaseAdmin.from("employees").select("*").eq("id", employee.id).maybeSingle(),
        supabaseAdmin
          .from("geofence_events")
          .select("*")
          .eq("employee_id", employee.id)
          .order("event_timestamp", { ascending: false })
          .limit(limit),
        supabaseAdmin
          .from("attendance")
          .select("*")
          .eq("employee_id", employee.id)
          .order("created_at", { ascending: false })
          .limit(30),
      ]);

      if (error) {
        return jsonResponse({ success: false, error: error.message }, 400);
      }

      const attByDate: Record<string, any> = {};
      (recentAtts || []).forEach((a: any) => {
        const dStr = a.attendance_date || a.date;
        if (dStr && !attByDate[dStr]) attByDate[dStr] = a;
      });
      const entryDates = new Set<string>();
      (events || []).forEach((ev: any) => {
        if (ev.event_type === "ENTRY") {
          const dStr = ev.metadata?.localDate || getLocalDateStr(new Date(ev.event_timestamp));
          entryDates.add(dStr);
        }
      });

      const cleanEvents = (events || []).filter((ev: any) => {
        const dStr = ev.metadata?.localDate || getLocalDateStr(new Date(ev.event_timestamp));
        return !isSpuriousWfhExitEvent(ev, dStr, attByDate[dStr], empFull || employee, entryDates.has(dStr));
      });

      return jsonResponse({ success: true, events: cleanEvents });
    }

    // -------------------------------------------------------------------------
    // ACTION 5: GET ADMIN GPS MONITORING DATA
    // -------------------------------------------------------------------------
    if (action === "get_admin_monitoring") {
      const caller = await resolveVerifiedEmployee(supabaseAdmin, authHeader, body?.adminId);
      if (!caller || caller.role?.toLowerCase() !== "admin") {
        return jsonResponse({ success: false, error: "Forbidden: System Admin authorization required." }, 403);
      }

      const targetDate = body?.date || getLocalDateStr(new Date());

      const [{ data: employees }, { data: events }, { data: attendances }, { data: auditLogs }] =
        await Promise.all([
          supabaseAdmin
            .from("employees")
            .select("id, employee_id, name, role, job_role, avatar_url, email"),
          supabaseAdmin
            .from("geofence_events")
            .select("*")
            .order("event_timestamp", { ascending: false })
            .limit(200),
          supabaseAdmin
            .from("attendance")
            .select("*")
            .or(`attendance_date.eq.${targetDate},date.eq.${targetDate}`)
            .order("created_at", { ascending: false }),
          supabaseAdmin
            .from("attendance_audit_logs")
            .select("*")
            .order("created_at", { ascending: false })
            .limit(50),
        ]);

      const empMap: Record<string, any> = {};
      (employees || []).forEach((e: any) => {
        empMap[e.id] = e;
      });

      const attMap: Record<string, any> = {};
      const attByEmpDate: Record<string, any> = {};
      (attendances || []).forEach((a: any) => {
        attMap[a.id] = a;
        const dStr = a.attendance_date || a.date || targetDate;
        attByEmpDate[`${a.employee_id}_${dStr}`] = a;
      });

      const entryEmpDates = new Set<string>();
      (events || []).forEach((ev: any) => {
        if (ev.event_type === "ENTRY") {
          const evDate = ev.metadata?.localDate || getLocalDateStr(new Date(ev.event_timestamp));
          entryEmpDates.add(`${ev.employee_id}_${evDate}`);
        }
      });

      const filteredRawEvents = (events || []).filter((ev: any) => {
        const evDate = ev.metadata?.localDate || getLocalDateStr(new Date(ev.event_timestamp));
        const att = (ev.attendance_id ? attMap[ev.attendance_id] : null) || attByEmpDate[`${ev.employee_id}_${evDate}`];
        const emp = empMap[ev.employee_id] || null;
        return !isSpuriousWfhExitEvent(ev, evDate, att, emp, entryEmpDates.has(`${ev.employee_id}_${evDate}`));
      });

      const enrichedEvents = filteredRawEvents.map((ev: any) => ({
        ...ev,
        employee: empMap[ev.employee_id] || null,
        attendance: ev.attendance_id ? attMap[ev.attendance_id] || null : (attByEmpDate[`${ev.employee_id}_${targetDate}`] || null),
      }));

      const enrichedAuditLogs = (auditLogs || []).map((log: any) => ({
        ...log,
        employee: empMap[log.employee_id] || null,
        changed_by_admin: log.changed_by ? empMap[log.changed_by] || null : null,
      }));

      const todayEvents = enrichedEvents.filter((ev: any) => {
        const metaDate = ev.metadata?.localDate;
        const evDate = metaDate || getLocalDateStr(new Date(ev.event_timestamp));
        return evDate === targetDate;
      });

      const currentlyCheckedIn = (attendances || [])
        .filter((a: any) => (a.check_in_time || a.check_in) && !(a.check_out_time || a.check_out) && a.status !== "completed")
        .map((a: any) => ({
          ...a,
          employee: empMap[a.employee_id] || null,
        }));

      const kpis = {
        totalGpsEventsToday: todayEvents.length,
        gpsCheckInsToday: todayEvents.filter((e: any) => e.processing_status === "CHECKED_IN").length,
        gpsCheckOutsToday: todayEvents.filter((e: any) => e.processing_status === "CHECKED_OUT").length,
        campusExitsToday: todayEvents.filter((e: any) => e.event_type === "EXIT").length,
        currentlyCheckedInCount: currentlyCheckedIn.length,
      };

      return jsonResponse({
        success: true,
        kpis,
        events: enrichedEvents,
        currentlyCheckedIn,
        auditLogs: enrichedAuditLogs,
      });
    }

    // -------------------------------------------------------------------------
    // ACTION 6: ADMIN MANUAL CORRECTION WITH IMMUTABLE AUDIT LOG
    // -------------------------------------------------------------------------
    if (action === "admin_correct_attendance") {
      const caller = await resolveVerifiedEmployee(supabaseAdmin, authHeader, body?.adminId);
      if (!caller || caller.role?.toLowerCase() !== "admin") {
        return jsonResponse({ success: false, error: "Forbidden: System Admin authorization required." }, 403);
      }

      const reason = String(body?.reason || "").trim();
      if (!reason) {
        return jsonResponse({ success: false, error: "Audit reason is required." }, 400);
      }

      const employeeId = body?.employeeId;
      const attendanceId = body?.attendanceId;
      const date = body?.date || getLocalDateStr(new Date());

      let original = null;
      if (attendanceId) {
        const { data } = await supabaseAdmin.from("attendance").select("*").eq("id", attendanceId).maybeSingle();
        original = data;
      } else if (employeeId) {
        const { data } = await supabaseAdmin
          .from("attendance")
          .select("*")
          .eq("employee_id", employeeId)
          .or(`attendance_date.eq.${date},date.eq.${date}`)
          .maybeSingle();
        original = data;
      }

      const checkInIso = body?.checkInIso ?? original?.check_in_time ?? original?.check_in ?? null;
      const checkOutIso = body?.checkOutIso ?? original?.check_out_time ?? original?.check_out ?? null;

      let totalHours = 0;
      if (checkInIso && checkOutIso) {
        const diff = new Date(checkOutIso).getTime() - new Date(checkInIso).getTime();
        if (diff > 0) totalHours = Number((diff / (1000 * 60 * 60)).toFixed(2));
      }

      const tzOffsetMinutes = Number.isFinite(Number(body?.tzOffsetMinutes))
        ? Number(body.tzOffsetMinutes)
        : -330; // Default IST (+05:30)
      const rawStatus = body?.status || original?.status;
      let correctedLateMinutes = 0;
      let isLateCorrection = false;

      if (rawStatus !== "absent" && checkInIso) {
        const inDate = new Date(checkInIso);
        if (!Number.isNaN(inDate.getTime())) {
          const { hour, minute } = getLocalClockMinutes(inDate, tzOffsetMinutes);
          const currentTotalMin = hour * 60 + minute;
          const baseStartMin = COMPANY_WORK_START_HOUR * 60 + COMPANY_WORK_START_MINUTE;
          const graceLimitMin = baseStartMin + COMPANY_GRACE_PERIOD_MINUTES;
          isLateCorrection = currentTotalMin > graceLimitMin;
          correctedLateMinutes = isLateCorrection ? Math.max(1, currentTotalMin - baseStartMin) : 0;
        }
      }

      const validStatus =
        rawStatus === "absent"
          ? "absent"
          : checkOutIso || rawStatus === "completed"
          ? "completed"
          : isLateCorrection || rawStatus === "late"
          ? "late"
          : "working";

      const updateFields = {
        check_in: checkInIso,
        check_in_time: checkInIso,
        check_out: checkOutIso,
        check_out_time: checkOutIso,
        status: validStatus,
        late_minutes: validStatus === "absent" ? 0 : correctedLateMinutes,
        total_hours: totalHours,
        source: original?.source || "MANUAL",
        updated_at: new Date().toISOString(),
      };

      let targetAttendanceId = original?.id || null;
      if (targetAttendanceId) {
        const { error: updErr } = await supabaseAdmin.from("attendance").update(updateFields).eq("id", targetAttendanceId);
        if (updErr) return jsonResponse({ success: false, error: updErr.message }, 400);
      } else if (employeeId) {
        const { data: ins, error: insErr } = await supabaseAdmin
          .from("attendance")
          .insert({
            employee_id: employeeId,
            attendance_date: date,
            date,
            scan_method: "manual",
            scanner_admin_id: caller.id,
            ...updateFields,
          })
          .select()
          .single();
        if (insErr) return jsonResponse({ success: false, error: insErr.message }, 400);
        targetAttendanceId = ins.id;
      }

      await supabaseAdmin.from("attendance_audit_logs").insert({
        attendance_id: targetAttendanceId,
        employee_id: employeeId || original?.employee_id,
        changed_by: caller.id,
        action: "ADMIN_ATTENDANCE_CORRECTION",
        original_values: original,
        new_values: updateFields,
        reason,
      });

      return jsonResponse({ success: true, attendanceId: targetAttendanceId });
    }

    // -------------------------------------------------------------------------
    // ACTION 7: AUTOMATIC 06:00 PM SHIFT END CHECK-OUT SWEEP
    // -------------------------------------------------------------------------
    if (action === "run_six_pm_auto_checkout") {
      const tzOffsetMinutes = Number.isFinite(Number(body?.tzOffsetMinutes))
        ? Number(body.tzOffsetMinutes)
        : -330; // Default IST (+05:30)
      const now = new Date();
      const todayLocalStr = getLocalDateStr(now, tzOffsetMinutes);

      let query = supabaseAdmin
        .from("attendance")
        .select("*")
        .is("check_out_time", null)
        .is("check_out", null)
        .neq("status", "absent");

      if (body?.employeeId && !body?.isAdmin) {
        query = query.eq("employee_id", body.employeeId);
      }

      const { data: openRows, error: fetchErr } = await query;
      if (fetchErr) {
        return jsonResponse({ success: false, error: fetchErr.message }, 400);
      }

      let closedCount = 0;
      const updatedAtIso = now.toISOString();

      for (const row of openRows || []) {
        const wsList = Array.isArray(row.work_sessions) ? row.work_sessions : [];
        const openSessionItem = [...wsList].reverse().find((s: any) => s && s.check_in && !s.check_out);
        const earliestInRaw = row.check_in_time || row.check_in;
        if (!earliestInRaw && !openSessionItem?.check_in) continue;

        let activeStartRaw = openSessionItem?.check_in || null;
        if (!activeStartRaw && Number(row.total_hours || 0) > 0 && row.break_end) {
          activeStartRaw = row.break_end;
        }
        if (!activeStartRaw) {
          activeStartRaw = earliestInRaw;
        }

        const activeStartDate = new Date(activeStartRaw);
        const checkInDate = new Date(earliestInRaw || activeStartRaw);
        if (isNaN(activeStartDate.getTime()) || isNaN(checkInDate.getTime())) continue;

        const recDateRaw = row.attendance_date || row.date;
        const recDate = recDateRaw ? String(recDateRaw).split("T")[0] : getLocalDateStr(checkInDate, tzOffsetMinutes);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(recDate)) continue;

        const [y, m, d] = recDate.split("-").map(Number);
        // Local 18:00:00 converted back cleanly to UTC via tzOffsetMinutes (-330 for IST -> 12:30 UTC)
        const sixPmUtcMs = Date.UTC(y, m - 1, d, 18, 0, 0, 0) + tzOffsetMinutes * 60 * 1000;
        const midnightUtcMs = Date.UTC(y, m - 1, d, 23, 59, 59, 0) + tzOffsetMinutes * 60 * 1000;

        let targetOutMs: number | null = null;
        if (activeStartDate.getTime() < sixPmUtcMs) {
          if (now.getTime() >= sixPmUtcMs) targetOutMs = sixPmUtcMs;
        } else if (recDate < todayLocalStr || now.getTime() > midnightUtcMs) {
          targetOutMs = midnightUtcMs;
        }

        if (targetOutMs === null) continue;

        const targetOutIso = new Date(targetOutMs).toISOString();
        const grossHours = Math.max(0, (targetOutMs - checkInDate.getTime()) / (1000 * 60 * 60));
        const breakHours = Number(row.break_hours) || 0;
        const netHours = Number(Math.max(0, grossHours - breakHours).toFixed(2));
        const otMins = Math.max(0, Math.round((netHours - COMPANY_FULL_DAY_HOURS) * 60));

        const updatedWs = wsList.map((item: any) => {
          if (item && !item.check_out) {
            const sInMs = new Date(item.check_in || activeStartRaw).getTime();
            const sHours = Number(Math.max(0, (targetOutMs! - sInMs) / 3600000).toFixed(2));
            return { ...item, check_out: targetOutIso, duration_hours: sHours, auto_checked_out: true };
          }
          return item;
        });

        const { error: updErr } = await supabaseAdmin
          .from("attendance")
          .update({
            check_out: targetOutIso,
            check_out_time: targetOutIso,
            status: "completed",
            total_hours: netHours,
            overtime_minutes: row.overtime_minutes || otMins,
            ...(updatedWs.length > 0 ? { work_sessions: updatedWs } : {}),
            updated_at: updatedAtIso,
          })
          .eq("id", row.id)
          .is("check_out_time", null)
          .is("check_out", null);

        if (!updErr) closedCount++;
      }

      return jsonResponse({ success: true, closedCount });
    }

    return jsonResponse({ success: false, error: `Unknown action: ${action}` }, 400);
  } catch (error: any) {
    return jsonResponse({ success: false, error: error?.message || String(error) }, 500);
  }
});
