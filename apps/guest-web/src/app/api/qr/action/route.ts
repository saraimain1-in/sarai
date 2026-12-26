import { handleQrActionInputSchema } from "@sarai/shared";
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

  const parsed = handleQrActionInputSchema.safeParse(rawBody);
  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0];
    return NextResponse.json(
      {
        error: {
          code: "INVALID_REQUEST",
          message: firstIssue?.message ?? "Please check your details and try again.",
        },
      },
      { status: 400 },
    );
  }

  const data = parsed.data;
  const rpcArgs: Record<string, unknown> = {
    p_qr_token: data.qr_token,
    p_qr_session_version: data.qr_session_version,
    p_action_type: data.action_type,
    p_guest_name: data.guest_name,
    p_guest_phone_e164: data.guest_phone_e164,
    p_sarai_marketing_opt_in: data.sarai_marketing_opt_in,
    p_delivery_mode:
      data.action_type === "wifi_unlock" ? "live" : data.delivery_mode,
    p_scheduled_slot:
      data.action_type === "food_order" ? (data.scheduled_slot ?? null) : null,
    p_items:
      data.action_type === "food_order" || data.action_type === "room_service_request"
        ? data.items
        : [],
    p_note:
      data.action_type === "wifi_unlock" ? null : (data.note ?? null),
    p_idempotency_key: data.idempotency_key ?? null,
    p_dining_mode:
      data.action_type === "food_order" ? (data.dining_mode ?? "room_delivery") : "room_delivery",
    p_dine_in_arrival_minutes:
      data.action_type === "food_order" && data.dining_mode === "dine_in"
        ? (data.dine_in_arrival_minutes ?? null)
        : null,
  };

  try {
    const result = await callGuestRpc<Record<string, unknown>>("handle_qr_action", rpcArgs);
    return NextResponse.json(result, { status: 200 });
  } catch (err) {
    const { status, body } = toSafeErrorJson(err);
    return NextResponse.json(body, { status });
  }
}
