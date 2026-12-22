import { sponsorCampaignInputSchema } from "@sarai/shared";
import { NextResponse } from "next/server";
import {
  assertLocalhostRequest,
  getFounderSupabaseClient,
  toSafeFounderErrorResponse,
} from "@/lib/founder-supabase";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  const blocked = assertLocalhostRequest(req);
  if (blocked) return blocked;

  const { id } = await context.params;
  if (!UUID_REGEX.test(id)) {
    return NextResponse.json(
      { error: { code: "INVALID_ID", message: "Invalid campaign ID." } },
      { status: 400 },
    );
  }

  let rawBody: unknown;
  try {
    rawBody = await req.json();
  } catch {
    return NextResponse.json(
      { error: { code: "INVALID_JSON", message: "Invalid JSON body." } },
      { status: 400 },
    );
  }

  try {
    const client = getFounderSupabaseClient();

    // Fast path: 1-tap Pause / Resume toggle
    if (
      rawBody &&
      typeof rawBody === "object" &&
      Object.keys(rawBody).length === 1 &&
      typeof (rawBody as { is_active?: unknown }).is_active === "boolean"
    ) {
      const { data, error } = await client.rpc("founder_toggle_sponsor_campaign", {
        p_campaign_id: id,
        p_is_active: (rawBody as { is_active: boolean }).is_active,
      });
      if (error) throw new Error(error.message);
      return NextResponse.json(data, { status: 200 });
    }

    const parsed = sponsorCampaignInputSchema.safeParse({
      ...(rawBody as Record<string, unknown>),
      campaign_id: id,
    });
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: {
            code: "VALIDATION_ERROR",
            message: parsed.error.issues[0]?.message ?? "Invalid campaign update.",
          },
        },
        { status: 400 },
      );
    }

    const c = parsed.data;
    const { data, error } = await client.rpc("founder_upsert_sponsor_campaign", {
      p_campaign_id: id,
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
    if (error) throw new Error(error.message);
    return NextResponse.json(data, { status: 200 });
  } catch (err) {
    return toSafeFounderErrorResponse(err, 400);
  }
}

export async function DELETE(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  const blocked = assertLocalhostRequest(req);
  if (blocked) return blocked;

  const { id } = await context.params;
  if (!UUID_REGEX.test(id)) {
    return NextResponse.json(
      { error: { code: "INVALID_ID", message: "Invalid campaign ID." } },
      { status: 400 },
    );
  }

  try {
    const client = getFounderSupabaseClient();
    const { data, error } = await client.rpc("founder_delete_sponsor_campaign", {
      p_campaign_id: id,
    });
    if (error) throw new Error(error.message);
    return NextResponse.json(data, { status: 200 });
  } catch (err) {
    return toSafeFounderErrorResponse(err, 400);
  }
}
