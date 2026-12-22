import {
  guestOrderNudgeRequestSchema,
  guestOrderNudgeResponseSchema,
} from "@sarai/shared";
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

  const parsed = guestOrderNudgeRequestSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: {
          code: "INVALID_REQUEST",
          message: "Invalid nudge request.",
        },
      },
      { status: 400 },
    );
  }

  try {
    const raw = await callGuestRpc<unknown>("nudge_guest_order", {
      p_qr_token: parsed.data.qr_token,
      p_qr_session_version: parsed.data.qr_session_version,
      p_order_id: parsed.data.order_id,
    });
    const validated = guestOrderNudgeResponseSchema.parse(raw);
    return NextResponse.json(validated, { status: 200 });
  } catch (err) {
    const { status, body } = toSafeErrorJson(err);
    return NextResponse.json(body, { status });
  }
}
