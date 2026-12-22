import { NextResponse } from "next/server";
import { callGuestRpc, toSafeErrorJson } from "@/lib/supabase-rpc";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(req: Request) {
  let rawBody: unknown;
  try {
    rawBody = await req.json();
  } catch {
    return NextResponse.json(
      { error: { code: "INVALID_REQUEST", message: "Invalid JSON body." } },
      { status: 400 },
    );
  }

  if (!rawBody || typeof rawBody !== "object") {
    return NextResponse.json(
      { error: { code: "INVALID_REQUEST", message: "Invalid request payload." } },
      { status: 400 },
    );
  }

  const { campaign_id, qr_token, clicked } = rawBody as {
    campaign_id?: unknown;
    qr_token?: unknown;
    clicked?: unknown;
  };

  if (
    typeof campaign_id !== "string" ||
    !UUID_REGEX.test(campaign_id) ||
    typeof qr_token !== "string" ||
    !UUID_REGEX.test(qr_token) ||
    (clicked !== undefined && typeof clicked !== "boolean")
  ) {
    return NextResponse.json(
      { error: { code: "INVALID_REQUEST", message: "Invalid sponsor event parameters." } },
      { status: 400 },
    );
  }

  try {
    const result = await callGuestRpc<Record<string, unknown>>("record_sponsor_event", {
      p_campaign_id: campaign_id,
      p_qr_token: qr_token,
      p_clicked: Boolean(clicked),
    });
    return NextResponse.json(result, { status: 200 });
  } catch (err) {
    const { status, body } = toSafeErrorJson(err);
    return NextResponse.json(body, { status });
  }
}
