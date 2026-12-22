import {
  guestOrderStatusRequestSchema,
  guestOrderStatusResponseSchema,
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

  const parsed = guestOrderStatusRequestSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: {
          code: "INVALID_REQUEST",
          message: "Unable to check order status for this request.",
        },
      },
      { status: 400 },
    );
  }

  try {
    const raw = await callGuestRpc<unknown>("get_guest_order_status", {
      p_qr_token: parsed.data.qr_token,
      p_qr_session_version: parsed.data.qr_session_version,
      p_order_ids: parsed.data.order_ids,
    });
    const validated = guestOrderStatusResponseSchema.parse(raw);
    return NextResponse.json(validated, { status: 200 });
  } catch (err) {
    const { status, body } = toSafeErrorJson(err);
    return NextResponse.json(body, { status });
  }
}
