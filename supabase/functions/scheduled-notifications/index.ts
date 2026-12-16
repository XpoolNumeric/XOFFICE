// Supabase Edge Function: "scheduled-notifications"
// Atomically claims and dispatches due scheduled announcements into `notifications`
// and forwards FCM pushes via `send-push-notification`.

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

function jsonResponse(payload: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function normalizeTeamName(jobRole: string | null | undefined): string {
  const raw = String(jobRole || "").trim();
  return raw || "General";
}

async function resolveRecipientsForDraft(
  supabaseAdmin: any,
  {
    targetType,
    targetEmployeeIds = [],
    targetTeamNames = [],
  }: {
    targetType: string;
    targetEmployeeIds?: string[];
    targetTeamNames?: string[];
  }
) {
  if (targetType === "all") {
    const { data, error } = await supabaseAdmin
      .from("employees")
      .select("id, employee_id, name, role, job_role");
    if (error) throw error;
    return data || [];
  }

  if (targetType === "admins") {
    const { data, error } = await supabaseAdmin
      .from("employees")
      .select("id, employee_id, name, role, job_role")
      .ilike("role", "admin");
    if (error) throw error;
    return (data || []).filter((e: any) => String(e?.role || "").trim().toLowerCase() === "admin");
  }

  if (Array.isArray(targetEmployeeIds) && targetEmployeeIds.length > 0) {
    const cleanIds = Array.from(new Set(targetEmployeeIds.map(String).filter(Boolean)));
    const { data, error } = await supabaseAdmin
      .from("employees")
      .select("id, employee_id, name, role, job_role")
      .in("id", cleanIds);
    if (error) throw error;
    return data || [];
  }

  if (targetType === "team" && Array.isArray(targetTeamNames) && targetTeamNames.length > 0) {
    const wanted = new Set(targetTeamNames.map((n) => String(n || "").trim().toLowerCase()));
    const { data, error } = await supabaseAdmin
      .from("employees")
      .select("id, employee_id, name, role, job_role");
    if (error) throw error;
    return (data || []).filter((e: any) => wanted.has(normalizeTeamName(e.job_role).toLowerCase()));
  }

  return [];
}

async function dispatchSingleBroadcast(
  supabaseAdmin: any,
  supabaseUrl: string,
  serviceKey: string,
  {
    senderId,
    senderEmpId,
    senderName,
    targetType,
    targetEmployeeIds,
    targetTeamNames,
    title,
    message,
    priority,
    targetScreen,
    category,
    scheduledJobId,
  }: any
) {
  const recipients = await resolveRecipientsForDraft(supabaseAdmin, {
    targetType,
    targetEmployeeIds,
    targetTeamNames,
  });

  if (!recipients || recipients.length === 0) {
    return { recipientCount: 0, devicesNotified: 0, pushError: "No recipients matched" };
  }

  const nowIso = new Date().toISOString();
  const teamLabel = Array.isArray(targetTeamNames) && targetTeamNames.length > 0 ? targetTeamNames.join(", ") : null;
  const rows = recipients.map((emp: any) => ({
    recipient_user_id: emp.id,
    recipient_employee_id: emp.employee_id || null,
    sender_user_id: senderId || null,
    sender_employee_id: senderEmpId || null,
    type: category || "ANNOUNCEMENT",
    title: String(title || "").trim(),
    message: String(message || "").trim(),
    data: {
      screen: targetScreen || "/notifications",
      broadcastType: targetType,
      ...(teamLabel ? { teamName: teamLabel, teamNames: targetTeamNames } : {}),
      senderName: senderName || "Administrator",
      scheduledJobId,
      sentAt: nowIso,
    },
    priority: priority || "high",
    is_read: false,
    created_at: nowIso,
  }));

  const chunkSize = 50;
  for (let i = 0; i < rows.length; i += chunkSize) {
    const { error: insErr } = await supabaseAdmin
      .from("notifications")
      .insert(rows.slice(i, i + chunkSize));
    if (insErr) {
      throw new Error(`Notification insert failed: ${insErr.message}`);
    }
  }

  const recipientIds = recipients.map((e: any) => e.id).filter(Boolean);
  let devicesNotified = 0;
  let pushError: string | null = null;

  try {
    const pushRes = await fetch(`${supabaseUrl}/functions/v1/send-push-notification`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${serviceKey}`,
        apikey: serviceKey,
      },
      body: JSON.stringify({
        broadcast: targetType === "all" ? "all" : undefined,
        recipientUserIds: targetType === "all" ? undefined : recipientIds,
        title: String(title || "").trim(),
        message: String(message || "").trim(),
        priority: priority || "high",
        data: {
          screen: targetScreen || "/notifications",
          broadcastType: targetType,
          ...(teamLabel ? { teamName: teamLabel, teamNames: targetTeamNames } : {}),
          priority: priority || "high",
          senderName: senderName || "Administrator",
          scheduledJobId,
        },
      }),
    });
    const pushJson = await pushRes.json();
    if (typeof pushJson?.sent === "number") {
      devicesNotified = pushJson.sent;
    }
    if (pushJson?.success === false && pushJson?.error) {
      pushError = pushJson.error;
    }
  } catch (err: any) {
    pushError = err?.message || String(err);
  }

  return {
    recipientCount: recipients.length,
    devicesNotified,
    pushError,
  };
}

async function processClaimedJob(
  supabaseAdmin: any,
  supabaseUrl: string,
  serviceKey: string,
  job: any
) {
  try {
    let totalRecipients = 0;
    let totalDevices = 0;
    let lastPushError: string | null = null;

    if (
      job.target_type === "team" &&
      job.team_message_mode === "separate" &&
      Array.isArray(job.per_team_drafts) &&
      job.per_team_drafts.length > 0
    ) {
      const seenEmpIds = new Set<string>();
      for (const draft of job.per_team_drafts) {
        const res = await dispatchSingleBroadcast(supabaseAdmin, supabaseUrl, serviceKey, {
          senderId: job.created_by,
          senderEmpId: job.created_by_employee_id,
          senderName: job.created_by_name,
          targetType: "team",
          targetEmployeeIds: draft.targetEmployeeIds || [],
          targetTeamNames: draft.teamName ? [draft.teamName] : [],
          title: draft.title,
          message: draft.message,
          priority: job.priority,
          targetScreen: job.target_screen,
          category: job.category,
          scheduledJobId: job.id,
        });
        (draft.targetEmployeeIds || []).forEach((id: string) => seenEmpIds.add(String(id)));
        totalDevices += res.devicesNotified;
        if (res.pushError) lastPushError = res.pushError;
      }
      totalRecipients = seenEmpIds.size || job.per_team_drafts.length;
    } else {
      const res = await dispatchSingleBroadcast(supabaseAdmin, supabaseUrl, serviceKey, {
        senderId: job.created_by,
        senderEmpId: job.created_by_employee_id,
        senderName: job.created_by_name,
        targetType: job.target_type,
        targetEmployeeIds: job.target_employee_ids || [],
        targetTeamNames: job.target_team_names || [],
        title: job.title,
        message: job.message,
        priority: job.priority,
        targetScreen: job.target_screen,
        category: job.category,
        scheduledJobId: job.id,
      });
      totalRecipients = res.recipientCount;
      totalDevices = res.devicesNotified;
      lastPushError = res.pushError;
    }

    const finalStatus = totalRecipients > 0 && lastPushError && totalDevices === 0 ? "partial" : "sent";
    const sentAt = new Date().toISOString();
    await supabaseAdmin
      .from("scheduled_notifications")
      .update({
        status: finalStatus,
        sent_at: sentAt,
        recipient_count: totalRecipients,
        devices_notified: totalDevices,
        error_message: lastPushError,
        updated_at: sentAt,
      })
      .eq("id", job.id);

    return {
      id: job.id,
      status: finalStatus,
      recipientCount: totalRecipients,
      devicesNotified: totalDevices,
      error: lastPushError,
    };
  } catch (jobErr: any) {
    const errMsg = jobErr?.message || String(jobErr);
    await supabaseAdmin
      .from("scheduled_notifications")
      .update({
        status: "failed",
        error_message: errMsg,
        updated_at: new Date().toISOString(),
      })
      .eq("id", job.id);

    return { id: job.id, status: "failed", error: errMsg };
  }
}

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
    const strictJwt = Deno.env.get("XOFFICE_STRICT_JWT") === "true";

    if (!supabaseUrl || !serviceKey) {
      return jsonResponse({ success: false, error: "Supabase service environment missing" }, 500);
    }

    const supabaseAdmin = createClient(supabaseUrl, serviceKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const authHeader = req.headers.get("Authorization") || "";
    const token = authHeader.startsWith("Bearer ") ? authHeader.replace("Bearer ", "").trim() : "";
    const isServiceCaller = Boolean(token && token === serviceKey);
    let verifiedAdmin: { id: string; name?: string; employee_id?: string; role?: string } | null = null;

    if (!isServiceCaller && token && token !== anonKey) {
      const { data: { user: authUser } } = await supabaseAdmin.auth.getUser(token);
      if (authUser?.id) {
        const { data: empRow } = await supabaseAdmin
          .from("employees")
          .select("id, name, employee_id, role")
          .or(`auth_user_id.eq.${authUser.id},google_auth_user_id.eq.${authUser.id}`)
          .maybeSingle();
        if (!empRow || empRow.role?.toLowerCase() !== "admin") {
          return jsonResponse({ success: false, error: "Forbidden: Admin privileges required." }, 403);
        }
        verifiedAdmin = empRow;
      } else if (strictJwt) {
        return jsonResponse({ success: false, error: "Unauthorized token" }, 401);
      }
    } else if (strictJwt && !isServiceCaller) {
      return jsonResponse({ success: false, error: "Authorization required" }, 401);
    }

    const body = await req.json().catch(() => ({}));
    const action = body?.action || "dispatch_due";

    if (action === "create_job") {
      let actingAdmin = verifiedAdmin;
      if (!actingAdmin && (!strictJwt || isServiceCaller) && body?.adminId) {
        const { data: empById } = await supabaseAdmin
          .from("employees")
          .select("id, name, employee_id, role")
          .eq("id", body.adminId)
          .maybeSingle();
        if (empById && empById.role?.toLowerCase() === "admin") {
          actingAdmin = empById;
        }
      }

      if (!actingAdmin) {
        return jsonResponse({ success: false, error: "Forbidden: Admin privileges required to schedule announcements." }, 403);
      }

      const rawPayload = body?.payload || {};
      const scheduledIso = rawPayload.scheduled_for ? new Date(rawPayload.scheduled_for).toISOString() : "";
      if (!scheduledIso || Number.isNaN(new Date(scheduledIso).getTime())) {
        return jsonResponse({ success: false, error: "Invalid scheduled_for timestamp." }, 400);
      }

      const safeInsert = {
        created_by: actingAdmin.id,
        created_by_employee_id: actingAdmin.employee_id || rawPayload.created_by_employee_id || null,
        created_by_name: actingAdmin.name || rawPayload.created_by_name || "Administrator",
        target_type: rawPayload.target_type || "all",
        target_employee_ids: Array.isArray(rawPayload.target_employee_ids) ? rawPayload.target_employee_ids : [],
        target_team_names: Array.isArray(rawPayload.target_team_names) ? rawPayload.target_team_names : [],
        team_message_mode: rawPayload.team_message_mode === "separate" ? "separate" : "shared",
        per_team_drafts: Array.isArray(rawPayload.per_team_drafts) ? rawPayload.per_team_drafts : [],
        title: String(rawPayload.title || "").trim(),
        message: String(rawPayload.message || "").trim(),
        target_screen: rawPayload.target_screen || "/notifications",
        priority: ["low", "normal", "high", "urgent"].includes(rawPayload.priority) ? rawPayload.priority : "high",
        category: rawPayload.category || "ANNOUNCEMENT",
        scheduled_for: scheduledIso,
        scheduled_timezone: rawPayload.scheduled_timezone || "Asia/Kolkata",
        status: "scheduled",
        recipient_count: Number(rawPayload.recipient_count) || 0,
        devices_notified: 0,
      };

      const { data: createdJob, error: insertErr } = await supabaseAdmin
        .from("scheduled_notifications")
        .insert([safeInsert])
        .select("*")
        .single();

      if (insertErr || !createdJob) {
        return jsonResponse({ success: false, error: insertErr?.message || "Failed to insert scheduled notification." }, 500);
      }

      return jsonResponse({ success: true, job: createdJob });
    }

    if (action === "dispatch_job" && body?.jobId) {
      const { data: claimed, error: claimErr } = await supabaseAdmin
        .from("scheduled_notifications")
        .update({ status: "processing", updated_at: new Date().toISOString() })
        .eq("id", body.jobId)
        .eq("status", "scheduled")
        .select("*")
        .maybeSingle();

      if (claimErr) {
        return jsonResponse({ success: false, error: claimErr.message }, 500);
      }
      if (!claimed) {
        return jsonResponse({ success: true, alreadyHandled: true, dispatched: [] });
      }

      const result = await processClaimedJob(supabaseAdmin, supabaseUrl, serviceKey, claimed);
      return jsonResponse({ success: true, dispatched: [result] });
    }

    // Default: dispatch all due scheduled notifications (scheduled_for <= NOW() + 2s grace)
    const dueCutoff = new Date(Date.now() + 2000).toISOString();
    const { data: dueJobs, error: dueErr } = await supabaseAdmin
      .from("scheduled_notifications")
      .select("*")
      .eq("status", "scheduled")
      .lte("scheduled_for", dueCutoff)
      .order("scheduled_for", { ascending: true })
      .limit(25);

    if (dueErr) {
      return jsonResponse({ success: false, error: dueErr.message }, 500);
    }

    const results = [];
    for (const candidate of dueJobs || []) {
      const { data: claimed } = await supabaseAdmin
        .from("scheduled_notifications")
        .update({ status: "processing", updated_at: new Date().toISOString() })
        .eq("id", candidate.id)
        .eq("status", "scheduled")
        .select("*")
        .maybeSingle();

      if (claimed) {
        const res = await processClaimedJob(supabaseAdmin, supabaseUrl, serviceKey, claimed);
        results.push(res);
      }
    }

    return jsonResponse({
      success: true,
      dispatchedCount: results.length,
      dispatched: results,
    });
  } catch (err: any) {
    return jsonResponse({ success: false, error: err?.message || String(err) }, 500);
  }
});
