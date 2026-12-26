import { guestAlertRespondRequestSchema } from "@sarai/shared";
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

  const parsed = guestAlertRespondRequestSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: {
          code: "INVALID_REQUEST",
          message: "Unable to send your response for this update.",
        },
      },
      { status: 400 },
    );
  }

  try {
    const result = await callGuestRpc<Record<string, unknown>>(
      "respond_to_guest_alert",
      {
        p_qr_token: parsed.data.qr_token,
        p_qr_session_version: parsed.data.qr_session_version,
        p_alert_id: parsed.data.alert_id,
        p_response: parsed.data.response,
      },
    );
    return NextResponse.json(result, { status: 200 });
  } catch (err) {
    const { status, body } = toSafeErrorJson(err);
    return NextResponse.json(body, { status });
  }
}
