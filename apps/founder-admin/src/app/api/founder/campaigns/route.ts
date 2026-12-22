import { sponsorCampaignInputSchema } from "@sarai/shared";
import { NextResponse } from "next/server";
import {
  assertLocalhostRequest,
  getFounderSupabaseClient,
  toSafeFounderErrorResponse,
} from "@/lib/founder-supabase";

export async function POST(req: Request) {
  const blocked = assertLocalhostRequest(req);
  if (blocked) return blocked;

  let rawBody: unknown;
  try {
    rawBody = await req.json();
  } catch {
    return NextResponse.json(
      { error: { code: "INVALID_JSON", message: "Invalid JSON body." } },
      { status: 400 },
    );
  }

  const parsed = sponsorCampaignInputSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: {
          code: "VALIDATION_ERROR",
          message: parsed.error.issues[0]?.message ?? "Invalid campaign fields.",
        },
      },
      { status: 400 },
    );
  }

  const c = parsed.data;
  try {
    const client = getFounderSupabaseClient();
    const { data, error } = await client.rpc("founder_upsert_sponsor_campaign", {
      p_campaign_id: c.campaign_id ?? null,
      p_corridor_zone: c.corridor_zone,
      p_placement: c.placement,
      p_provider_mode: c.provider_mode,
      p_headline: c.headline,
      p_body: c.body,
      p_cta_label: c.cta_label,
      p_cta_url: c.cta_url,
      p_vendor_whatsapp: c.vendor_whatsapp ?? null,
      p_is_active: c.is_active,
      p_starts_at: c.starts_at ?? new Date().toISOString(),
      p_ends_at: c.ends_at ?? null,
    });
    if (error) {
      throw new Error(error.message);
    }
    return NextResponse.json(data, { status: 201 });
  } catch (err) {
    return toSafeFounderErrorResponse(err, 400);
  }
}
