// Supabase Edge Function: staff-pair-device
// Auth bridge consuming a single-use 6-digit Owner pairing code, binding a
// device_id + hashed 4-digit daily PIN + synthetic GoTrue RLS user so Front Desk
// and Kitchen devices run genuine auth.uid() Postgres RLS without SMS OTP.

import { createClient } from "npm:@supabase/supabase-js@2.121.0";
import { z } from "npm:zod@4.6.7";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const requestSchema = z.strictObject({
  pairing_code: z.string().regex(/^\d{6}$/, "Pairing code must be 6 digits"),
  device_id: z.string().trim().min(6).max(120),
  new_pin: z.string().regex(/^\d{4}$/, "Daily PIN must be 4 digits"),
});

function jsonResponse(status: number, body: Record<string, unknown>) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
  });
}

function generateRandomPassword(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: CORS_HEADERS });
  }

  if (req.method !== "POST") {
    return jsonResponse(405, { code: "METHOD_NOT_ALLOWED", message: "Use POST" });
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const supabaseAnonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");

  if (!supabaseUrl || !supabaseAnonKey || !serviceRoleKey) {
    return jsonResponse(500, {
      code: "SERVER_MISCONFIGURED",
      message: "Supabase environment variables are missing.",
    });
  }

  let bodyJson: unknown;
  try {
    bodyJson = await req.json();
  } catch {
    return jsonResponse(400, {
      code: "INVALID_JSON",
      message: "Request body must be valid JSON.",
    });
  }

  const parsed = requestSchema.safeParse(bodyJson);
  if (!parsed.success) {
    return jsonResponse(400, {
      code: "INVALID_REQUEST",
      message: parsed.error.issues[0]?.message ?? "Invalid pairing payload.",
    });
  }

  const { pairing_code, device_id, new_pin } = parsed.data;

  const adminClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const anonClient = createClient(supabaseUrl, supabaseAnonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  // 1. Peek membership associated with unconsumed, unexpired pairing code
  const { data: peekData, error: peekErr } = await adminClient.rpc(
    "peek_pairing_code_membership",
    { p_pairing_code: pairing_code },
  );

  if (peekErr || !peekData) {
    return jsonResponse(400, {
      code: "INVALID_OR_EXPIRED_PAIRING_CODE",
      message: "Invalid or expired 6-digit pairing code.",
    });
  }

  const peek = peekData as {
    membership_id: string;
    user_id: string | null;
    hotel_id: string;
    hotel_name: string;
    role: "owner" | "front_desk" | "kitchen";
    status: "invited" | "active" | "revoked";
    display_name: string;
  };

  if (peek.status === "revoked") {
    return jsonResponse(403, {
      code: "MEMBERSHIP_REVOKED",
      message: "This staff membership has been revoked by the Hotel Owner.",
    });
  }

  if (peek.role === "owner") {
    return jsonResponse(400, {
      code: "OWNER_USES_PHONE_OTP",
      message: "Hotel Owners sign in with Mobile OTP, not a staff pairing code.",
    });
  }

  // 2. Provision or rotate credentials on synthetic GoTrue device identity
  const deviceEmail = `staff-${peek.membership_id}@device.sarai.internal`;
  const password = generateRandomPassword();
  let authUserId = peek.user_id;
  let loginEmail = deviceEmail;

  try {
    if (!authUserId) {
      const created = await adminClient.auth.admin.createUser({
        email: deviceEmail,
        password,
        email_confirm: true,
        user_metadata: {
          sarai_device_staff: true,
          membership_id: peek.membership_id,
          hotel_id: peek.hotel_id,
          role: peek.role,
        },
      });
      if (created.error || !created.data.user) {
        // Fallback if synthetic user already exists from an earlier aborted attempt
        const listRes = await adminClient.auth.admin.listUsers({ perPage: 200 });
        const existing = listRes.data?.users?.find((u) => u.email === deviceEmail);
        if (!existing) {
          throw new Error(created.error?.message ?? "Failed to create device auth user");
        }
        authUserId = existing.id;
        await adminClient.auth.admin.updateUserById(authUserId, {
          password,
          email_confirm: true,
        });
      } else {
        authUserId = created.data.user.id;
      }

      await adminClient.from("users").upsert(
        { id: authUserId, full_name: peek.display_name || "Staff Device" },
        { onConflict: "id" },
      );
    } else {
      const existingRes = await adminClient.auth.admin.getUserById(authUserId);
      const existingEmail = existingRes.data?.user?.email;
      loginEmail = existingEmail || deviceEmail;
      const updated = await adminClient.auth.admin.updateUserById(authUserId, {
        email: loginEmail,
        password,
        email_confirm: true,
      });
      if (updated.error) {
        throw new Error(updated.error.message);
      }
    }
  } catch (err) {
    return jsonResponse(500, {
      code: "AUTH_BRIDGE_ERROR",
      message: err instanceof Error ? err.message : "Could not provision staff session.",
    });
  }

  // 3. Atomically consume pairing code and bind device_id + PIN + auth user_id
  const { data: claimData, error: claimErr } = await adminClient.rpc(
    "claim_device_pairing_code",
    {
      p_pairing_code: pairing_code,
      p_device_id: device_id,
      p_new_pin: new_pin,
      p_auth_user_id: authUserId,
    },
  );

  if (claimErr || !claimData) {
    const code = claimErr?.message?.includes("MEMBERSHIP_REVOKED")
      ? "MEMBERSHIP_REVOKED"
      : "INVALID_OR_EXPIRED_PAIRING_CODE";
    const status = code === "MEMBERSHIP_REVOKED" ? 403 : 409;
    return jsonResponse(status, {
      code,
      message:
        code === "MEMBERSHIP_REVOKED"
          ? "This staff membership has been revoked."
          : "Pairing code was already used or expired. Request a new 6-digit code.",
    });
  }

  // 4. Mint genuine GoTrue JWT session for native RLS + Realtime
  const { data: signInData, error: signInErr } =
    await anonClient.auth.signInWithPassword({
      email: loginEmail,
      password,
    });

  if (signInErr || !signInData.session) {
    return jsonResponse(500, {
      code: "SESSION_MINT_FAILED",
      message: signInErr?.message ?? "Could not mint staff session JWT.",
    });
  }

  const claimed = claimData as {
    membership_id: string;
    hotel_id: string;
    hotel_name: string;
    user_id: string;
    role: "front_desk" | "kitchen";
    display_name: string;
    status: string;
  };

  return jsonResponse(200, {
    session: {
      access_token: signInData.session.access_token,
      refresh_token: signInData.session.refresh_token,
    },
    membership_id: claimed.membership_id,
    hotel_id: claimed.hotel_id,
    hotel_name: claimed.hotel_name || peek.hotel_name,
    role: claimed.role,
    display_name: claimed.display_name || peek.display_name,
  });
});
