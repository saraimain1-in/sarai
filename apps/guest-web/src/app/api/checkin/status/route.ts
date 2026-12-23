import { NextResponse } from "next/server";
import type { SelfCheckinStatusDto } from "@/lib/checkin-helpers";
import { callGuestRpc, toSafeErrorJson } from "@/lib/supabase-rpc";

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const hotelCode = (searchParams.get("hotel_code") ?? "").trim();
    const requestId = (searchParams.get("request_id") ?? "").trim();

    if (!hotelCode || !requestId) {
      return NextResponse.json(
        { error: { code: "INVALID_REQUEST", message: "Missing hotel_code or request_id." } },
        { status: 400 },
      );
    }

    const result = await callGuestRpc<SelfCheckinStatusDto>("get_self_checkin_status", {
      p_checkin_short_code: hotelCode,
      p_request_id: requestId,
    });

    return NextResponse.json(result, { status: 200 });
  } catch (err) {
    const safe = toSafeErrorJson(err);
    return NextResponse.json(safe.body, { status: safe.status });
  }
}
