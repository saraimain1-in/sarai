// Pure Web Standard helpers for the Supabase GoTrue Send SMS Hook.
// Kept free of Deno globals so both Deno Edge Functions and Node Vitest/tsc run it cleanly.

export interface StandardWebhookVerifyInput {
  rawBody: string;
  webhookId: string | null;
  webhookTimestamp: string | null;
  webhookSignature: string | null;
  secret: string;
  nowMs?: number;
  toleranceSeconds?: number;
}

export type StandardWebhookVerifyResult =
  | { ok: true }
  | { ok: false; reason: string };

const DEFAULT_TOLERANCE_SECONDS = 300;
const INDIAN_PHONE_RE = /^\+?91([6-9]\d{9})$/;

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary);
}

function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a[i]! ^ b[i]!;
  }
  return diff === 0;
}

/**
 * Extracts raw HMAC secret bytes from a Supabase Auth Hook secret
 * (supports both `v1,whsec_<base64>` and `whsec_<base64>`).
 */
export function parseWebhookSecret(secret: string): Uint8Array {
  let cleaned = secret.trim();
  if (cleaned.startsWith("v1,")) {
    cleaned = cleaned.slice(3);
  }
  if (cleaned.startsWith("whsec_")) {
    cleaned = cleaned.slice(6);
  }
  if (!cleaned) {
    throw new Error("EMPTY_WEBHOOK_SECRET");
  }
  return base64ToBytes(cleaned);
}

/**
 * Verifies a Standard Webhooks HMAC-SHA256 signature sent by Supabase GoTrue Auth Hooks.
 */
export async function verifyStandardWebhookSignature(
  input: StandardWebhookVerifyInput,
): Promise<StandardWebhookVerifyResult> {
  const id = input.webhookId?.trim() ?? "";
  const timestamp = input.webhookTimestamp?.trim() ?? "";
  const sigHeader = input.webhookSignature?.trim() ?? "";

  if (!id || !timestamp || !sigHeader) {
    return { ok: false, reason: "MISSING_WEBHOOK_HEADERS" };
  }

  if (!/^\d+$/.test(timestamp)) {
    return { ok: false, reason: "INVALID_WEBHOOK_TIMESTAMP" };
  }

  const tsSec = Number.parseInt(timestamp, 10);
  const nowSec = Math.floor((input.nowMs ?? Date.now()) / 1000);
  const tolerance = input.toleranceSeconds ?? DEFAULT_TOLERANCE_SECONDS;
  if (!Number.isFinite(tsSec) || Math.abs(nowSec - tsSec) > tolerance) {
    return { ok: false, reason: "EXPIRED_WEBHOOK_TIMESTAMP" };
  }

  let secretBytes: Uint8Array;
  try {
    secretBytes = parseWebhookSecret(input.secret);
  } catch {
    return { ok: false, reason: "INVALID_WEBHOOK_SECRET" };
  }

  const signedContent = `${id}.${timestamp}.${input.rawBody}`;
  const cryptoKey = await crypto.subtle.importKey(
    "raw",
    secretBytes as BufferSource,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const expectedMac = new Uint8Array(
    await crypto.subtle.sign(
      "HMAC",
      cryptoKey,
      new TextEncoder().encode(signedContent),
    ),
  );
  const expectedBase64 = bytesToBase64(expectedMac);
  const expectedBytes = new TextEncoder().encode(expectedBase64);

  const candidates = sigHeader.split(/\s+/).filter(Boolean);
  for (const candidate of candidates) {
    if (!candidate.startsWith("v1,")) continue;
    const provided = candidate.slice(3);
    const providedBytes = new TextEncoder().encode(provided);
    if (timingSafeEqual(expectedBytes, providedBytes)) {
      return { ok: true };
    }
  }

  return { ok: false, reason: "SIGNATURE_MISMATCH" };
}

/**
 * Accepts `+91XXXXXXXXXX` or GoTrue's `+`-less `91XXXXXXXXXX` format for Indian mobile numbers.
 * Rejects non-Indian or malformed numbers with `null`.
 */
export function normalizeAllowedIndianPhone(rawPhone: string): string | null {
  const compact = rawPhone.replace(/[\s\-()]/g, "");
  const match = INDIAN_PHONE_RE.exec(compact);
  if (!match) return null;
  return `+91${match[1]}`;
}

export function formatFounderOtpTelegramMessage(
  phoneE164: string,
  otp: string,
): string {
  return `🔐 Sarai Desk Login OTP\nPhone: ${phoneE164}\nOTP: ${otp}\nValid for 5 minutes — share only with verified hotel owner/staff.`;
}
