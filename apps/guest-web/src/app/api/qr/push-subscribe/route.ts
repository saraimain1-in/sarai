import { guestPushSubscribeRequestSchema } from "@sarai/shared";
import { NextResponse } from "next/server";
import { callGuestRpc, toSafeErrorJson } from "@/lib/supabase-rpc";

export async function POST(req: Request) {
  let rawBody: unknown;
  try {
    rawBody = await req.json();
  } catch {
    return NextResponse.json(
      { error: { code: "INVALID_REQUEST", message: "Invalid JSON request body." } },
      { status: 400 },
    );
  }

  const parsed = guestPushSubscribeRequestSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: {
          code: "INVALID_REQUEST",
          message: "Unable to save notification subscription on this device.",
        },
      },
      { status: 400 },
    );
  }

  try {
    const result = await callGuestRpc<Record<string, unknown>>(
      "register_guest_push_subscription",
      {
        p_qr_token: parsed.data.qr_token,
        p_qr_session_version: parsed.data.qr_session_version,
        p_endpoint: parsed.data.endpoint,
        p_p256dh: parsed.data.p256dh,
        p_auth_secret: parsed.data.auth_secret,
        p_guest_phone_e164: parsed.data.guest_phone_e164 ?? null,
        p_user_agent: parsed.data.user_agent ?? null,
      },
    );
    return NextResponse.json(result, { status: 200 });
  } catch (err) {
    const { status, body } = toSafeErrorJson(err);
    return NextResponse.json(body, { status });
  }
}
