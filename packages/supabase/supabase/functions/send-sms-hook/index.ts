// Supabase Edge Function: send-sms-hook
// Receives Supabase GoTrue "Send SMS Hook" events (Standard Webhooks HMAC-SHA256 signed)
// and forwards real, random, 5-minute-expiring login OTPs to the Founder's Telegram chat.
// Later, swap the single sendTelegramMessage() call for Meta WhatsApp Cloud API or MSG91
// with ZERO Android APK changes.

import {
  formatFounderOtpTelegramMessage,
  normalizeAllowedIndianPhone,
  verifyStandardWebhookSignature,
} from "./logic.ts";

interface SendSmsHookPayload {
  user?: { phone?: string };
  sms?: { otp?: string };
}

function jsonResponse(status: number, body: Record<string, unknown>) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function hookError(status: number, message: string) {
  return jsonResponse(status, {
    error: { http_code: status, message },
  });
}

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") {
    return hookError(405, "Method not allowed");
  }

  const hookSecret = Deno.env.get("SEND_SMS_HOOK_SECRET")?.trim() ?? "";
  if (!hookSecret) {
    return hookError(500, "SEND_SMS_HOOK_SECRET is not configured");
  }

  const telegramBotToken = Deno.env.get("TELEGRAM_BOT_TOKEN")?.trim() ?? "";
  const founderChatId = Deno.env.get("FOUNDER_TELEGRAM_CHAT_ID")?.trim() ?? "";
  if (!telegramBotToken || !founderChatId) {
    return hookError(503, "Telegram OTP relay is not configured");
  }

  const rawBody = await req.text();
  const verification = await verifyStandardWebhookSignature({
    rawBody,
    webhookId: req.headers.get("webhook-id"),
    webhookTimestamp: req.headers.get("webhook-timestamp"),
    webhookSignature: req.headers.get("webhook-signature"),
    secret: hookSecret,
  });

  if (!verification.ok) {
    return hookError(401, `Invalid webhook signature (${verification.reason})`);
  }

  let payload: SendSmsHookPayload;
  try {
    payload = JSON.parse(rawBody) as SendSmsHookPayload;
  } catch {
    return hookError(400, "Invalid JSON payload");
  }

  const rawPhone = typeof payload.user?.phone === "string" ? payload.user.phone : "";
  const phoneE164 = normalizeAllowedIndianPhone(rawPhone);
  if (!phoneE164) {
    return hookError(400, "Only valid Indian (+91) mobile numbers are allowed");
  }

  const otp = typeof payload.sms?.otp === "string" ? payload.sms.otp.trim() : "";
  if (!/^\d{4,8}$/.test(otp)) {
    return hookError(400, "Invalid OTP payload");
  }

  const text = formatFounderOtpTelegramMessage(phoneE164, otp);
  try {
    const res = await fetch(
      `https://api.telegram.org/bot${telegramBotToken}/sendMessage`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chat_id: founderChatId, text }),
      },
    );
    if (!res.ok) {
      const errText = await res.text();
      return hookError(502, `Telegram relay failed (${res.status}): ${errText.slice(0, 120)}`);
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message.slice(0, 120) : "Network error";
    return hookError(502, `Telegram relay error: ${msg}`);
  }

  // Supabase GoTrue Send SMS Hook expects HTTP 200 with an empty JSON object on success.
  return jsonResponse(200, {});
});
