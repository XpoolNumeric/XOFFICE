// Supabase Edge Function: "send-push-notification"
// Supports Firebase Cloud Messaging (FCM) HTTP v1 API and Legacy fallback.
// Multi-device safe, automatic token resolution via service_role, and token cleanup.

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

let cachedAccessToken: { token: string; expiresAt: number } | null = null;

/**
 * Generates an OAuth 2.0 Access Token from a Firebase Service Account JSON
 * using pure Web Crypto (RS256 PKCS#8).
 */
async function getGoogleOAuthAccessToken(serviceAccount: {
  project_id: string;
  client_email: string;
  private_key: string;
}): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  if (cachedAccessToken && cachedAccessToken.expiresAt > now + 300) {
    return cachedAccessToken.token;
  }

  let rawKey = serviceAccount.private_key;
  if (rawKey.includes("\\n")) {
    rawKey = rawKey.replace(/\\n/g, "\n");
  }
  const pemHeader = "-----BEGIN PRIVATE KEY-----";
  const pemFooter = "-----END PRIVATE KEY-----";
  const pemContents = rawKey
    .replace(pemHeader, "")
    .replace(pemFooter, "")
    .replace(/\s+/g, "");

  const binaryDer = Uint8Array.from(atob(pemContents), (c) => c.charCodeAt(0));

  const cryptoKey = await crypto.subtle.importKey(
    "pkcs8",
    binaryDer.buffer,
    {
      name: "RSASSA-PKCS1-v1_5",
      hash: "SHA-256",
    },
    false,
    ["sign"]
  );

  const header = { alg: "RS256", typ: "JWT" };
  const claims = {
    iss: serviceAccount.client_email,
    scope: "https://www.googleapis.com/auth/firebase.messaging",
    aud: "https://oauth2.googleapis.com/token",
    iat: now,
    exp: now + 3600,
  };

  const toBase64Url = (str: string) =>
    btoa(str).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

  const encodedHeader = toBase64Url(JSON.stringify(header));
  const encodedClaims = toBase64Url(JSON.stringify(claims));
  const unsignedToken = `${encodedHeader}.${encodedClaims}`;

  const signature = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    cryptoKey,
    new TextEncoder().encode(unsignedToken)
  );

  const encodedSignature = btoa(String.fromCharCode(...new Uint8Array(signature)))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");

  const jwt = `${unsignedToken}.${encodedSignature}`;

  const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: jwt,
    }),
  });

  const tokenData = await tokenRes.json();
  if (!tokenRes.ok || !tokenData.access_token) {
    throw new Error(`Google OAuth2 Error: ${JSON.stringify(tokenData)}`);
  }

  cachedAccessToken = {
    token: tokenData.access_token,
    expiresAt: now + (tokenData.expires_in || 3600),
  };

  return tokenData.access_token;
}

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const body = await req.json();
    const {
      tokens: providedTokens,
      recipientUserId,
      recipientUserIds,
      broadcast,
      title,
      message,
      priority: bodyPriority,
      data = {}
    } = body;

    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const supabaseServiceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
    const strictJwt = Deno.env.get("XOFFICE_STRICT_JWT") === "true";
    const supabase = createClient(supabaseUrl ?? "", supabaseServiceKey ?? "");

    const authHeader = req.headers.get("Authorization") || "";
    const bearerToken = authHeader.startsWith("Bearer ") ? authHeader.replace("Bearer ", "").trim() : "";
    const isServiceCaller = Boolean(supabaseServiceKey && bearerToken && bearerToken === supabaseServiceKey);
    let callerEmployee: { id: string; role?: string } | null = null;

    if (!isServiceCaller && bearerToken && bearerToken !== anonKey) {
      const { data: { user: authUser } } = await supabase.auth.getUser(bearerToken);
      if (authUser?.id) {
        const { data: empRow } = await supabase
          .from("employees")
          .select("id, role")
          .or(`auth_user_id.eq.${authUser.id},google_auth_user_id.eq.${authUser.id}`)
          .maybeSingle();
        callerEmployee = empRow || null;
      }
      if (strictJwt && !callerEmployee) {
        return new Response(
          JSON.stringify({ success: false, error: "Unauthorized: valid employee session required." }),
          { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }
    } else if (strictJwt && !isServiceCaller) {
      return new Response(
        JSON.stringify({ success: false, error: "Unauthorized: Authorization bearer token required." }),
        { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    if (broadcast === "all" && !isServiceCaller && callerEmployee && callerEmployee.role?.toLowerCase() !== "admin") {
      return new Response(
        JSON.stringify({ success: false, error: "Forbidden: only admins may send organization broadcasts." }),
        { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // 1. Resolve Target Tokens (from client array or DB query via service_role)
    const tokenSet = new Set<string>();
    if (Array.isArray(providedTokens)) {
      providedTokens.forEach((t: string) => {
        if (t && typeof t === "string") tokenSet.add(t);
      });
    }

    if (broadcast === "all" && supabaseUrl && supabaseServiceKey) {
      // Broadcast to all active devices in the organization
      const { data: allDevices, error: devErr } = await supabase
        .from("user_devices")
        .select("device_token")
        .eq("is_active", true);

      if (!devErr && Array.isArray(allDevices)) {
        allDevices.forEach((d: { device_token: string }) => {
          if (d?.device_token) tokenSet.add(d.device_token);
        });
      }
    } else {
      const targetUserIds: string[] = [];
      if (recipientUserId && typeof recipientUserId === "string") {
        targetUserIds.push(recipientUserId);
      }
      if (Array.isArray(recipientUserIds)) {
        recipientUserIds.forEach((uid: string) => {
          if (uid && typeof uid === "string" && !targetUserIds.includes(uid)) {
            targetUserIds.push(uid);
          }
        });
      }

      if (targetUserIds.length > 0 && supabaseUrl && supabaseServiceKey) {
        const chunkSize = 100;
        for (let i = 0; i < targetUserIds.length; i += chunkSize) {
          const chunk = targetUserIds.slice(i, i + chunkSize);
          const { data: dbDevices, error: devErr } = await supabase
            .from("user_devices")
            .select("device_token")
            .in("user_id", chunk)
            .eq("is_active", true);

          if (!devErr && Array.isArray(dbDevices)) {
            dbDevices.forEach((d: { device_token: string }) => {
              if (d?.device_token) tokenSet.add(d.device_token);
            });
          }
        }
      }
    }

    const targetTokens = Array.from(tokenSet);

    if (targetTokens.length === 0) {
      return new Response(
        JSON.stringify({
          success: true,
          count: 0,
          sent: 0,
          message: "Notification recorded; 0 active mobile devices currently connected."
        }),
        { headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // 2. Identify Firebase Credentials (must match google-services.json project_id, e.g. xoffice-app)
    const serviceAccountRaw =
      Deno.env.get("FIREBASE_SERVICE_ACCOUNT") ||
      Deno.env.get("FIREBASE_SERVICE_ACCOUNT_JSON") ||
      Deno.env.get("FIREBASE_SERVICE_ACCOUNT_KEY") ||
      Deno.env.get("GOOGLE_APPLICATION_CREDENTIALS");

    // Priority B: Legacy Server Key fallback
    const legacyServerKey =
      Deno.env.get("FIREBASE_SERVER_KEY") || Deno.env.get("FCM_SERVER_KEY");

    let serviceAccount: any = null;
    if (serviceAccountRaw) {
      try {
        serviceAccount = typeof serviceAccountRaw === "string"
          ? JSON.parse(serviceAccountRaw)
          : serviceAccountRaw;
      } catch (err) {
        console.warn("Failed to parse FIREBASE_SERVICE_ACCOUNT as JSON:", err);
      }
    }

    // Ensure all data values are stringified for FCM data payload
    const stringifiedData: Record<string, string> = {};
    for (const [key, value] of Object.entries(data || {})) {
      stringifiedData[key] = typeof value === "object" ? JSON.stringify(value) : String(value);
    }
    stringifiedData["title"] = title || "Xoffice Update";
    stringifiedData["message"] = message || "";

    const results: any[] = [];
    const invalidTokens: string[] = [];

    // -------------------------------------------------------------
    // FCM HTTP v1 DELIVERY (RECOMMENDED)
    // -------------------------------------------------------------
    if (serviceAccount?.project_id && serviceAccount?.client_email && serviceAccount?.private_key) {
      let accessToken = "";
      try {
        accessToken = await getGoogleOAuthAccessToken(serviceAccount);
      } catch (oauthErr: any) {
        return new Response(
          JSON.stringify({
            success: false,
            error: "OAuth2 authentication failed: " + oauthErr.message,
          }),
          { headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      const projectId = serviceAccount.project_id;
      const fcmV1Endpoint = `https://fcm.googleapis.com/v1/projects/${projectId}/messages:send`;

      for (const token of targetTokens) {
        try {
          const chatChannelId = stringifiedData["channelId"];
          const broadcastType = stringifiedData["broadcastType"];
          const effectivePriority = String(bodyPriority || stringifiedData["priority"] || "high").toLowerCase();
          const isNormalPriority = effectivePriority === "normal" && stringifiedData["type"] !== "CHAT";
          const androidNotification: Record<string, any> = {
            channel_id: "xoffice_channel",
            sound: "default",
            color: "#F59E0B",
            click_action: "FCM_PLUGIN_ACTIVITY",
            default_sound: true,
            default_vibrate_timings: true,
            default_light_settings: true,
            notification_priority: isNormalPriority ? "PRIORITY_DEFAULT" : "PRIORITY_MAX",
            visibility: "PUBLIC"
          };

          if (chatChannelId) {
            androidNotification.tag = `xoffice_${chatChannelId}`;
          } else if (broadcastType) {
            androidNotification.tag = `broadcast_${broadcastType}_${Date.now()}`;
          }

          const payload = {
            message: {
              token,
              notification: {
                title: title || "Xoffice Update",
                body: message || "",
              },
              data: stringifiedData,
              android: {
                priority: isNormalPriority ? "NORMAL" : "HIGH",
                ttl: "86400s",
                notification: androidNotification,
              },
            },
          };

          const res = await fetch(fcmV1Endpoint, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${accessToken}`,
            },
            body: JSON.stringify(payload),
          });

          const resData = await res.json();

          if (!res.ok) {
            const errCode = resData?.error?.details?.[0]?.errorCode || resData?.error?.status;
            if (
              errCode === "UNREGISTERED" ||
              errCode === "NOT_FOUND" ||
              errCode === "INVALID_ARGUMENT" ||
              errCode === "SENDER_ID_MISMATCH"
            ) {
              invalidTokens.push(token);
            }
            results.push({ targetIndex: results.length, success: false, error: resData?.error?.status || "FCM_SEND_FAILED" });
          } else {
            results.push({ targetIndex: results.length, success: true, messageId: resData.name });
          }
        } catch (deliveryErr: any) {
          results.push({ targetIndex: results.length, success: false, error: deliveryErr.message });
        }
      }
    }
    // -------------------------------------------------------------
    // LEGACY FCM DELIVERY FALLBACK
    // -------------------------------------------------------------
    else if (legacyServerKey) {
      for (const token of targetTokens) {
        try {
          const legacyPayload = {
            to: token,
            notification: {
              title: title || "Xoffice Update",
              body: message || "",
              sound: "default",
              click_action: "FCM_PLUGIN_ACTIVITY",
              channel_id: "xoffice_channel",
            },
            data: stringifiedData,
            priority: "high",
          };

          const fcmRes = await fetch("https://fcm.googleapis.com/fcm/send", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `key=${legacyServerKey}`,
            },
            body: JSON.stringify(legacyPayload),
          });

          const fcmData = await fcmRes.json();
          if (fcmData.failure > 0 && fcmData.results?.[0]) {
            const err = fcmData.results[0].error;
            if (err === "NotRegistered" || err === "InvalidRegistration") {
              invalidTokens.push(token);
            }
            results.push({ targetIndex: results.length, success: false, error: err });
          } else {
            results.push({ targetIndex: results.length, success: true });
          }
        } catch (fcmErr: any) {
          results.push({ targetIndex: results.length, success: false, error: fcmErr.message });
        }
      }
    }
    // -------------------------------------------------------------
    // NO FCM CREDENTIALS CONFIGURED
    // -------------------------------------------------------------
    else {
      return new Response(
        JSON.stringify({
          success: false,
          error:
            "No Firebase credentials configured. Please set FIREBASE_SERVICE_ACCOUNT (for FCM HTTP v1) in Supabase Project Secrets.",
          queuedCount: targetTokens.length,
        }),
        { headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // 3. Mark Invalid / Expired Tokens as Inactive in Database
    if (invalidTokens.length > 0 && supabaseUrl && supabaseServiceKey) {
      await supabase
        .from("user_devices")
        .update({ is_active: false, updated_at: new Date().toISOString() })
        .in("device_token", invalidTokens);
    }

    const successCount = results.filter((r) => r.success).length;

    return new Response(
      JSON.stringify({
        success: successCount > 0,
        projectId: serviceAccount?.project_id || null,
        total: targetTokens.length,
        sent: successCount,
        invalidCount: invalidTokens.length,
        results,
      }),
      { headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (error: any) {
    return new Response(
      JSON.stringify({ success: false, error: error.message || String(error) }),
      { headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});
