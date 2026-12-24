import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  formatFounderOtpTelegramMessage,
  normalizeAllowedIndianPhone,
  parseWebhookSecret,
  verifyStandardWebhookSignature,
} from "../../supabase/functions/send-sms-hook/logic";

const RAW_SECRET_BYTES = Buffer.from("sarai-desk-super-secret-hook-key-32b", "utf8");
const SECRET_B64 = RAW_SECRET_BYTES.toString("base64");
const SUPABASE_HOOK_SECRET = `v1,whsec_${SECRET_B64}`;

function signWebhook(
  id: string,
  timestamp: string,
  rawBody: string,
  secretBytes: Buffer = RAW_SECRET_BYTES,
): string {
  const digest = createHmac("sha256", secretBytes)
    .update(`${id}.${timestamp}.${rawBody}`)
    .digest("base64");
  return `v1,${digest}`;
}

describe("send-sms-hook logic (Standard Webhooks + +91 Indian phone guard)", () => {
  const body = JSON.stringify({
    user: { phone: "919876543210" },
    sms: { otp: "482913" },
  });
  const nowMs = 1_766_560_000_000;
  const nowSec = String(Math.floor(nowMs / 1000));

  it("parses Supabase v1,whsec_ and whsec_ secrets cleanly", () => {
    const fromV1 = parseWebhookSecret(SUPABASE_HOOK_SECRET);
    const fromWhsec = parseWebhookSecret(`whsec_${SECRET_B64}`);
    expect(Buffer.from(fromV1).equals(RAW_SECRET_BYTES)).toBe(true);
    expect(Buffer.from(fromWhsec).equals(RAW_SECRET_BYTES)).toBe(true);
  });

  it("verifies a valid HMAC-SHA256 signature and supports space-separated rotation headers", async () => {
    const validSig = signWebhook("msg_123", nowSec, body);
    const oldSig = signWebhook("msg_123", nowSec, body, Buffer.from("old-rotated-secret"));

    const single = await verifyStandardWebhookSignature({
      rawBody: body,
      webhookId: "msg_123",
      webhookTimestamp: nowSec,
      webhookSignature: validSig,
      secret: SUPABASE_HOOK_SECRET,
      nowMs,
    });
    expect(single).toEqual({ ok: true });

    const rotated = await verifyStandardWebhookSignature({
      rawBody: body,
      webhookId: "msg_123",
      webhookTimestamp: nowSec,
      webhookSignature: `${oldSig} ${validSig}`,
      secret: SUPABASE_HOOK_SECRET,
      nowMs,
    });
    expect(rotated).toEqual({ ok: true });
  });

  it("rejects tampered body, expired timestamp (>5m), and missing headers", async () => {
    const validSig = signWebhook("msg_123", nowSec, body);

    const tampered = await verifyStandardWebhookSignature({
      rawBody: body.replace("482913", "000000"),
      webhookId: "msg_123",
      webhookTimestamp: nowSec,
      webhookSignature: validSig,
      secret: SUPABASE_HOOK_SECRET,
      nowMs,
    });
    expect(tampered).toEqual({ ok: false, reason: "SIGNATURE_MISMATCH" });

    const staleSec = String(Math.floor(nowMs / 1000) - 301);
    const staleSig = signWebhook("msg_123", staleSec, body);
    const expired = await verifyStandardWebhookSignature({
      rawBody: body,
      webhookId: "msg_123",
      webhookTimestamp: staleSec,
      webhookSignature: staleSig,
      secret: SUPABASE_HOOK_SECRET,
      nowMs,
    });
    expect(expired).toEqual({ ok: false, reason: "EXPIRED_WEBHOOK_TIMESTAMP" });

    const missing = await verifyStandardWebhookSignature({
      rawBody: body,
      webhookId: null,
      webhookTimestamp: nowSec,
      webhookSignature: validSig,
      secret: SUPABASE_HOOK_SECRET,
      nowMs,
    });
    expect(missing).toEqual({ ok: false, reason: "MISSING_WEBHOOK_HEADERS" });
  });

  it("normalizes +91 and GoTrue +-less 91 Indian numbers and rejects non-Indian numbers", () => {
    expect(normalizeAllowedIndianPhone("+919876543210")).toBe("+919876543210");
    expect(normalizeAllowedIndianPhone("919876543210")).toBe("+919876543210");
    expect(normalizeAllowedIndianPhone("+91 98765-43210")).toBe("+919876543210");

    expect(normalizeAllowedIndianPhone("+14155551234")).toBeNull();
    expect(normalizeAllowedIndianPhone("+447700900123")).toBeNull();
    expect(normalizeAllowedIndianPhone("+915555555555")).toBeNull();
    expect(normalizeAllowedIndianPhone("9876543210")).toBeNull();
  });

  it("formats a clear founder Telegram OTP message", () => {
    const msg = formatFounderOtpTelegramMessage("+919876543210", "482913");
    expect(msg).toContain("🔐 Sarai Desk Login OTP");
    expect(msg).toContain("Phone: +919876543210");
    expect(msg).toContain("OTP: 482913");
    expect(msg).toContain("5 minutes");
  });
});
