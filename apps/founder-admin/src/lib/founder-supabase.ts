import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import {
  founderAdStudioMetricsSchema,
  founderDashboardPayloadSchema,
  founderDpdpTravelerPoolSchema,
  founderHabitPulseSchema,
  founderHotelMapSchema,
  founderIntercomTripwireProofSchema,
  type FounderDashboardPayload,
} from "@sarai/shared";
import { isAllowedLocalHost } from "./founder-helpers";

// Hard runtime fence: this module holds service_role credentials and MUST NEVER execute in a browser.
if (typeof window !== "undefined") {
  throw new Error("SECURITY: founder-supabase.ts is server-only and cannot be imported in client code.");
}

export function isFounderSupabaseConfigured(): boolean {
  const url = process.env.SUPABASE_URL?.trim();
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  return Boolean(url && key);
}

export function assertLocalhostRequest(req: Request): Response | null {
  const host = req.headers.get("host");
  if (!isAllowedLocalHost(host)) {
    return new Response(
      JSON.stringify({
        error: {
          code: "FORBIDDEN_HOST",
          message: "Founder Admin API accepts loopback requests only (127.0.0.1:3001 / localhost:3001).",
        },
      }),
      {
        status: 403,
        headers: { "Content-Type": "application/json" },
      },
    );
  }
  return null;
}

export function getFounderSupabaseClient(): SupabaseClient {
  const url = process.env.SUPABASE_URL?.trim();
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();

  if (!url || !serviceRoleKey) {
    throw new Error(
      "FOUNDER_SUPABASE_NOT_CONFIGURED: Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in apps/founder-admin/.env.local.",
    );
  }

  return createClient(url.replace(/\/+$/, ""), serviceRoleKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
}

export async function fetchFounderDashboardServer(): Promise<FounderDashboardPayload> {
  const client = getFounderSupabaseClient();

  const [adRes, pulseRes, proofRes, poolRes, mapRes] = await Promise.all([
    client.rpc("founder_get_ad_studio_metrics"),
    client.rpc("founder_get_hotel_habit_pulse"),
    client.rpc("founder_get_intercom_and_tripwire_proof"),
    client.rpc("founder_get_dpdp_traveler_pool"),
    client.rpc("founder_get_hotel_map_and_duplicates"),
  ]);

  if (adRes.error) throw new Error(`Ad Studio RPC failed: ${adRes.error.message}`);
  if (pulseRes.error) throw new Error(`Habit Pulse RPC failed: ${pulseRes.error.message}`);
  if (proofRes.error) throw new Error(`Proof RPC failed: ${proofRes.error.message}`);
  if (poolRes.error) throw new Error(`DPDP Pool RPC failed: ${poolRes.error.message}`);
  if (mapRes.error) throw new Error(`Hotel Map RPC failed: ${mapRes.error.message}`);

  return founderDashboardPayloadSchema.parse({
    fetched_at: new Date().toISOString(),
    ad_studio: founderAdStudioMetricsSchema.parse(adRes.data),
    habit_pulse: founderHabitPulseSchema.parse(pulseRes.data),
    proof: founderIntercomTripwireProofSchema.parse(proofRes.data),
    dpdp_pool: founderDpdpTravelerPoolSchema.parse(poolRes.data),
    hotel_map: founderHotelMapSchema.parse(mapRes.data),
  });
}

export function toSafeFounderErrorResponse(err: unknown, fallbackStatus = 500): Response {
  const msg = err instanceof Error ? err.message : "Unexpected server error.";
  if (msg.includes("FOUNDER_SUPABASE_NOT_CONFIGURED")) {
    return new Response(
      JSON.stringify({
        error: {
          code: "NOT_CONFIGURED",
          message: "Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in apps/founder-admin/.env.local.",
        },
      }),
      { status: 503, headers: { "Content-Type": "application/json" } },
    );
  }
  if (msg.includes("SPONSOR_CAMPAIGN_NOT_FOUND")) {
    return new Response(
      JSON.stringify({
        error: { code: "NOT_FOUND", message: "Campaign not found." },
      }),
      { status: 404, headers: { "Content-Type": "application/json" } },
    );
  }
  return new Response(
    JSON.stringify({
      error: {
        code: "REQUEST_FAILED",
        message: "Unable to complete Founder Admin request. Check local Supabase status and try again.",
      },
    }),
    { status: fallbackStatus, headers: { "Content-Type": "application/json" } },
  );
}
