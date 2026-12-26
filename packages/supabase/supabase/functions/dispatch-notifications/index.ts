// Supabase Edge Function: dispatch-notifications
// Drains notification_outbox (telegram_owner, fcm_owner, fcm_desk, fcm_kitchen, web_push_guest)
// with atomic FOR UPDATE SKIP LOCKED claiming, retry backoff, multi-recipient
// data-only HIGH-priority FCM V1 wakeups, Google Service Account OAuth2 JWT
// minting, RFC 8291/8292 Web Push delivery, and safe local 'release' (no retry_count increment) when unset.
// Also supports authenticated Owner 'test_telegram' ping from Settings.

import { createClient } from "npm:@supabase/supabase-js@2.121.0";
import { z } from "npm:zod@4.6.7";
import {
  sendWebPushNotification,
  type GuestWebPushSubscription,
} from "./web-push.ts";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-sarai-cron-secret",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const requestSchema = z.discriminatedUnion("mode", [
  z.strictObject({
    mode: z.literal("test_telegram"),
    hotel_id: z.uuid(),
  }),
  z.strictObject({
    mode: z.literal("drain").optional().default("drain"),
    limit: z.number().int().min(1).max(100).optional().default(25),
  }),
]);

interface ClaimedOutboxRow {
  id: string;
  hotel_id: string;
  hotel_name: string;
  alert_id: string | null;
  order_id: string | null;
  channel: "fcm_owner" | "telegram_owner" | "fcm_desk" | "fcm_kitchen" | "web_push_guest";
  recipient_user_id: string | null;
  recipient_telegram_chat_id: string | null;
  recipient_fcm_token: string | null;
  recipient_fcm_tokens?: string[];
  recipient_web_push_subscriptions?: GuestWebPushSubscription[];
  guest_short_code?: string | null;
  payload: Record<string, unknown>;
  retry_count: number;
}

interface FcmServiceAccount {
  project_id: string;
  client_email: string;
  private_key: string;
  token_uri?: string;
}

interface CachedFcmAuth {
  projectId: string;
  accessToken: string;
  expiresAtMs: number;
}

let cachedFcmAuth: CachedFcmAuth | null = null;

function jsonResponse(status: number, body: Record<string, unknown>) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
  });
}

function base64UrlEncodeBytes(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function base64UrlEncodeJson(obj: Record<string, unknown>): string {
  return base64UrlEncodeBytes(new TextEncoder().encode(JSON.stringify(obj)));
}

function pemToPkcs8Bytes(pem: string): Uint8Array {
  const normalized = pem
    .replace(/\\n/g, "\n")
    .replace(/-----BEGIN [A-Z ]+-----/g, "")
    .replace(/-----END [A-Z ]+-----/g, "")
    .replace(/\s+/g, "");
  const binary = atob(normalized);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function getFcmCredentials(): Promise<{ projectId: string; accessToken: string } | null> {
  const saRaw = Deno.env.get("FCM_SERVICE_ACCOUNT_JSON")?.trim() || "";
  if (saRaw) {
    if (cachedFcmAuth && Date.now() < cachedFcmAuth.expiresAtMs) {
      return {
        projectId: cachedFcmAuth.projectId,
        accessToken: cachedFcmAuth.accessToken,
      };
    }

    const sa = JSON.parse(saRaw) as FcmServiceAccount;
    const tokenUri = sa.token_uri?.trim() || "https://oauth2.googleapis.com/token";
    const nowSec = Math.floor(Date.now() / 1000);

    const header = base64UrlEncodeJson({ alg: "RS256", typ: "JWT" });
    const claims = base64UrlEncodeJson({
      iss: sa.client_email,
      sub: sa.client_email,
      aud: tokenUri,
      scope: "https://www.googleapis.com/auth/firebase.messaging",
      iat: nowSec,
      exp: nowSec + 3600,
    });
    const signingInput = `${header}.${claims}`;

    const key = await crypto.subtle.importKey(
      "pkcs8",
      pemToPkcs8Bytes(sa.private_key),
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      false,
      ["sign"],
    );
    const sigBuffer = await crypto.subtle.sign(
      "RSASSA-PKCS1-v1_5",
      key,
      new TextEncoder().encode(signingInput),
    );
    const assertion = `${signingInput}.${base64UrlEncodeBytes(new Uint8Array(sigBuffer))}`;

    const tokenRes = await fetch(tokenUri, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
        assertion,
      }),
    });

    if (!tokenRes.ok) {
      const errText = await tokenRes.text();
      throw new Error(`FCM_OAUTH_HTTP_${tokenRes.status}: ${errText.slice(0, 180)}`);
    }

    const tokenData = (await tokenRes.json()) as { access_token?: string };
    if (!tokenData.access_token) {
      throw new Error("FCM_OAUTH_MISSING_ACCESS_TOKEN");
    }

    // Cache minted token for 50 minutes (Google OAuth2 tokens live for 60 minutes)
    cachedFcmAuth = {
      projectId: sa.project_id,
      accessToken: tokenData.access_token,
      expiresAtMs: Date.now() + 50 * 60_000,
    };

    return {
      projectId: cachedFcmAuth.projectId,
      accessToken: cachedFcmAuth.accessToken,
    };
  }

  const projectId = Deno.env.get("FCM_PROJECT_ID")?.trim() || "";
  const accessToken = Deno.env.get("FCM_ACCESS_TOKEN")?.trim() || "";
  if (projectId && accessToken) {
    return { projectId, accessToken };
  }

  return null;
}

function formatTelegramMessage(row: ClaimedOutboxRow): string {
  const alertType = String(row.payload.alert_type ?? row.channel).replaceAll("_", " ").toUpperCase();
  const room = String(row.payload.room_label ?? "—");
  const severity = String(row.payload.severity ?? "info").toUpperCase();
  const summary = typeof row.payload.summary === "string" ? `\n${row.payload.summary}` : "";
  return `🚨 [${severity}] ${row.hotel_name}\n${alertType} · Room ${room}${summary}`;
}

async function sendTelegramMessage(
  botToken: string,
  chatId: string,
  text: string,
): Promise<{ ok: boolean; error?: string }> {
  try {
    const res = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: chatId, text }),
    });
    if (!res.ok) {
      const errText = await res.text();
      return { ok: false, error: `TELEGRAM_HTTP_${res.status}: ${errText.slice(0, 180)}` };
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message.slice(0, 180) : "TELEGRAM_FETCH_ERROR" };
  }
}

interface FcmSendResult {
  ok: boolean;
  permanent: boolean;
  error?: string;
}

function isPermanentFcmError(status: number, bodyText: string): boolean {
  return (
    status === 404 ||
    bodyText.includes("UNREGISTERED") ||
    bodyText.includes("INVALID_ARGUMENT")
  );
}

/**
 * Sends a HIGH-priority data-only FCM V1 message so Android always invokes
 * SaraiFirebaseMessagingService.onMessageReceived even when the app is killed
 * or the phone is locked in Doze mode.
 */
async function sendFcmV1Message(
  projectId: string,
  accessToken: string,
  fcmToken: string,
  row: ClaimedOutboxRow,
): Promise<FcmSendResult> {
  const isOwnerTripwire = row.channel === "fcm_owner";
  const roomLabel = String(row.payload.room_label ?? "");
  const title = isOwnerTripwire
    ? `${row.hotel_name} — ${String(row.payload.alert_type ?? "ALERT").replaceAll("_", " ").toUpperCase()}`
    : `${row.hotel_name} — Room ${roomLabel}`;
  const subtitle =
    typeof row.payload.summary === "string"
      ? row.payload.summary
      : isOwnerTripwire
        ? `Check Room ${roomLabel || "—"} in Sarai Desk`
        : "New incoming room request";

  try {
    const res = await fetch(
      `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/messages:send`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({
          message: {
            token: fcmToken,
            data: {
              channel: isOwnerTripwire ? "owner_tripwire" : "orders_urgent",
              title: String(title),
              subtitle: String(subtitle),
              hotelId: String(row.hotel_id),
              alertId: String(row.alert_id ?? ""),
              orderId: String(row.order_id ?? ""),
              roomLabel: String(roomLabel),
            },
            android: {
              priority: "HIGH",
              ttl: "60s",
            },
          },
        }),
      },
    );
    if (!res.ok) {
      const errText = await res.text();
      return {
        ok: false,
        permanent: isPermanentFcmError(res.status, errText),
        error: `FCM_HTTP_${res.status}: ${errText.slice(0, 180)}`,
      };
    }
    return { ok: true, permanent: false };
  } catch (err) {
    return {
      ok: false,
      permanent: false,
      error: err instanceof Error ? err.message.slice(0, 180) : "FCM_FETCH_ERROR",
    };
  }
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: CORS_HEADERS });
  }
  if (req.method !== "POST") {
    return jsonResponse(405, { code: "METHOD_NOT_ALLOWED", message: "Use POST" });
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceRoleKey) {
    return jsonResponse(500, { code: "SERVER_MISCONFIGURED", message: "Supabase env vars missing." });
  }

  let rawBody: unknown = { mode: "drain" };
  try {
    const txt = await req.text();
    if (txt.trim()) {
      rawBody = JSON.parse(txt);
    }
  } catch {
    return jsonResponse(400, { code: "INVALID_JSON", message: "Request body must be valid JSON." });
  }

  const parsed = requestSchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonResponse(400, {
      code: "INVALID_REQUEST",
      message: parsed.error.issues[0]?.message ?? "Invalid request payload.",
    });
  }

  const adminClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const telegramBotToken = Deno.env.get("TELEGRAM_BOT_TOKEN")?.trim() || "";
  const vapidPublicKey = Deno.env.get("VAPID_PUBLIC_KEY")?.trim() || "";
  const vapidPrivateKey = Deno.env.get("VAPID_PRIVATE_KEY")?.trim() || "";
  const vapidSubject = Deno.env.get("VAPID_SUBJECT")?.trim() || "mailto:ops@saraidesk.in";

  // Mode A: Owner test Telegram ping
  if (parsed.data.mode === "test_telegram") {
    const authHeader = req.headers.get("Authorization") ?? "";
    const jwt = authHeader.replace(/^Bearer\s+/i, "").trim();
    if (!jwt) {
      return jsonResponse(401, { code: "UNAUTHORIZED", message: "Owner session required." });
    }

    const { data: userRes, error: userErr } = await adminClient.auth.getUser(jwt);
    if (userErr || !userRes.user) {
      return jsonResponse(401, { code: "UNAUTHORIZED", message: "Invalid Owner session." });
    }

    const { data: membership, error: memErr } = await adminClient
      .from("hotel_memberships")
      .select("id, telegram_chat_id, hotels(name)")
      .eq("hotel_id", parsed.data.hotel_id)
      .eq("user_id", userRes.user.id)
      .eq("role", "owner")
      .eq("status", "active")
      .maybeSingle();

    if (memErr || !membership) {
      return jsonResponse(403, { code: "FORBIDDEN", message: "Owner access required for this hotel." });
    }

    const chatId = membership.telegram_chat_id?.trim() ?? "";
    if (!chatId) {
      return jsonResponse(400, {
        code: "TELEGRAM_CHAT_ID_MISSING",
        message: "Save your Telegram Chat ID first before sending a test alert.",
      });
    }

    if (!telegramBotToken) {
      return jsonResponse(503, {
        code: "NOT_CONFIGURED",
        message:
          "TELEGRAM_BOT_TOKEN is not configured on this local server. Your Chat ID is saved and ready for production.",
      });
    }

    const hotelName =
      (membership.hotels as unknown as { name?: string } | null)?.name ?? "Sarai Hotel";
    const sendRes = await sendTelegramMessage(
      telegramBotToken,
      chatId,
      `✅ Sarai Desk Telegram test connected for ${hotelName}. Tripwire alerts will arrive here.`,
    );
    if (!sendRes.ok) {
      return jsonResponse(502, {
        code: "TELEGRAM_SEND_FAILED",
        message: sendRes.error ?? "Failed to send Telegram test message.",
      });
    }
    return jsonResponse(200, { sent: true, hotel_name: hotelName });
  }

  // Mode B: Batch drain (service_role or cron secret)
  const cronSecret = Deno.env.get("DISPATCH_CRON_SECRET")?.trim();
  const authHeader = req.headers.get("Authorization") ?? "";
  const reqCronSecret = req.headers.get("x-sarai-cron-secret")?.trim();
  const authorizedDrain =
    authHeader === `Bearer ${serviceRoleKey}` ||
    (Boolean(cronSecret) && reqCronSecret === cronSecret);

  if (!authorizedDrain) {
    return jsonResponse(401, { code: "UNAUTHORIZED", message: "Service role or cron secret required." });
  }

  const { data: claimedData, error: claimErr } = await adminClient.rpc(
    "claim_notification_outbox_batch",
    { p_limit: parsed.data.limit },
  );
  if (claimErr) {
    return jsonResponse(500, { code: "CLAIM_FAILED", message: "Failed to claim notification batch." });
  }

  const rows = (claimedData ?? []) as ClaimedOutboxRow[];
  if (rows.length === 0) {
    return jsonResponse(200, { claimed: 0, sent: 0, released: 0, retried: 0, failed: 0 });
  }

  let fcmCreds: { projectId: string; accessToken: string } | null = null;
  let fcmCredsAttempted = false;
  let fcmCredsError: string | null = null;

  async function resolveFcmCredsOnce(): Promise<{ projectId: string; accessToken: string } | null> {
    if (fcmCredsAttempted) return fcmCreds;
    fcmCredsAttempted = true;
    try {
      fcmCreds = await getFcmCredentials();
    } catch (err) {
      fcmCredsError = err instanceof Error ? err.message.slice(0, 180) : "FCM_AUTH_ERROR";
      fcmCreds = null;
    }
    return fcmCreds;
  }

  let sent = 0;
  let released = 0;
  let retried = 0;
  let failed = 0;
  let sawUnconfigured = false;

  for (const row of rows) {
    if (row.channel === "telegram_owner") {
      if (!telegramBotToken) {
        sawUnconfigured = true;
        // Release back to 'pending' WITHOUT incrementing retry_count
        await adminClient.rpc("mark_notification_outbox_result", {
          p_outbox_id: row.id,
          p_status: "release",
          p_error: "TELEGRAM_NOT_CONFIGURED",
        });
        released += 1;
        continue;
      }

      if (!row.recipient_telegram_chat_id) {
        await adminClient.rpc("mark_notification_outbox_result", {
          p_outbox_id: row.id,
          p_status: "failed",
          p_error: "NO_TELEGRAM_CHAT_ID",
        });
        failed += 1;
        continue;
      }

      const res = await sendTelegramMessage(
        telegramBotToken,
        row.recipient_telegram_chat_id,
        formatTelegramMessage(row),
      );
      if (res.ok) {
        await adminClient.rpc("mark_notification_outbox_result", {
          p_outbox_id: row.id,
          p_status: "sent",
        });
        sent += 1;
      } else {
        await adminClient.rpc("mark_notification_outbox_result", {
          p_outbox_id: row.id,
          p_status: "retry",
          p_error: res.error ?? "TELEGRAM_ERROR",
        });
        retried += 1;
      }
      continue;
    }

    if (row.channel === "web_push_guest") {
      if (!vapidPublicKey || !vapidPrivateKey) {
        sawUnconfigured = true;
        // Release back to 'pending' WITHOUT incrementing retry_count
        await adminClient.rpc("mark_notification_outbox_result", {
          p_outbox_id: row.id,
          p_status: "release",
          p_error: "WEB_PUSH_VAPID_NOT_CONFIGURED",
        });
        released += 1;
        continue;
      }

      const subs = Array.isArray(row.recipient_web_push_subscriptions)
        ? row.recipient_web_push_subscriptions
        : [];
      if (subs.length === 0) {
        await adminClient.rpc("mark_notification_outbox_result", {
          p_outbox_id: row.id,
          p_status: "failed",
          p_error: "NO_GUEST_PUSH_SUBSCRIPTION",
        });
        failed += 1;
        continue;
      }

      const pushPayload = {
        title: String(row.payload.title ?? row.hotel_name),
        message: String(row.payload.message ?? "You have a new update from the front desk."),
        guest_alert_id: String(row.payload.guest_alert_id ?? row.id),
        url: row.guest_short_code ? `/c/${row.guest_short_code}` : "/",
      };

      const pushResults = await Promise.all(
        subs.map((subscription) =>
          sendWebPushNotification({
            subscription,
            payload: pushPayload,
            vapid: {
              publicKey: vapidPublicKey,
              privateKey: vapidPrivateKey,
              subject: vapidSubject,
            },
          }),
        ),
      );

      const goneIds = subs
        .filter((_, idx) => pushResults[idx]?.gone)
        .map((sub) => sub.id);
      if (goneIds.length > 0) {
        await adminClient.rpc("deactivate_guest_push_subscriptions", {
          p_subscription_ids: goneIds,
        });
      }

      const anyOk = pushResults.some((r) => r.ok);
      if (anyOk) {
        await adminClient.rpc("mark_notification_outbox_result", {
          p_outbox_id: row.id,
          p_status: "sent",
        });
        sent += 1;
      } else {
        const allPermanent = pushResults.every((r) => r.permanent);
        const firstErr = pushResults.find((r) => r.error)?.error ?? "WEB_PUSH_ERROR";
        await adminClient.rpc("mark_notification_outbox_result", {
          p_outbox_id: row.id,
          p_status: allPermanent ? "failed" : "retry",
          p_error: firstErr,
        });
        if (allPermanent) {
          failed += 1;
        } else {
          retried += 1;
        }
      }
      continue;
    }

    // FCM channels (fcm_owner, fcm_desk, fcm_kitchen)
    const creds = await resolveFcmCredsOnce();
    if (!creds) {
      if (fcmCredsError) {
        await adminClient.rpc("mark_notification_outbox_result", {
          p_outbox_id: row.id,
          p_status: "retry",
          p_error: fcmCredsError,
        });
        retried += 1;
      } else {
        sawUnconfigured = true;
        // Release back to 'pending' WITHOUT incrementing retry_count
        await adminClient.rpc("mark_notification_outbox_result", {
          p_outbox_id: row.id,
          p_status: "release",
          p_error: "FCM_NOT_CONFIGURED",
        });
        released += 1;
      }
      continue;
    }

    const tokens =
      Array.isArray(row.recipient_fcm_tokens) && row.recipient_fcm_tokens.length > 0
        ? row.recipient_fcm_tokens
        : row.recipient_fcm_token
          ? [row.recipient_fcm_token]
          : [];

    if (tokens.length === 0) {
      await adminClient.rpc("mark_notification_outbox_result", {
        p_outbox_id: row.id,
        p_status: "failed",
        p_error: "NO_FCM_TOKEN",
      });
      failed += 1;
      continue;
    }

    const results = await Promise.all(
      tokens.map((tok) => sendFcmV1Message(creds.projectId, creds.accessToken, tok, row)),
    );
    const anyOk = results.some((r) => r.ok);
    if (anyOk) {
      await adminClient.rpc("mark_notification_outbox_result", {
        p_outbox_id: row.id,
        p_status: "sent",
      });
      sent += 1;
    } else {
      const allPermanent = results.every((r) => r.permanent);
      const firstErr = results.find((r) => r.error)?.error ?? "FCM_ERROR";
      await adminClient.rpc("mark_notification_outbox_result", {
        p_outbox_id: row.id,
        p_status: allPermanent ? "failed" : "retry",
        p_error: firstErr,
      });
      if (allPermanent) {
        failed += 1;
      } else {
        retried += 1;
      }
    }
  }

  if (sent === 0 && released > 0 && sawUnconfigured) {
    return jsonResponse(503, {
      code: "NOT_CONFIGURED",
      claimed: rows.length,
      sent,
      released,
      retried,
      failed,
    });
  }

  return jsonResponse(200, {
    claimed: rows.length,
    sent,
    released,
    retried,
    failed,
  });
});
