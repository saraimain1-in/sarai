import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createClient } from "@supabase/supabase-js";
import { randomUUID } from "node:crypto";
import {
  SUPABASE_ANON_KEY,
  SUPABASE_URL,
  createTestEnv,
  tomorrowIstDate,
  type TestEnv,
} from "./helpers/test-env";

describe("03 — Multi-Owner Fan-Out, Pre-Invites, PIN-to-RLS Bridge & Additive Memberships", () => {
  let env: TestEnv;
  const extraUserIds: string[] = [];

  beforeAll(async () => {
    env = await createTestEnv();
  });

  afterAll(async () => {
    for (const id of extraUserIds) {
      await env.service.auth.admin.deleteUser(id).catch(() => {});
    }
    await env.cleanup();
  });

  it("fans out crimson alert notifications to multiple owners respecting independent alert_prefs", async () => {
    // Owner A1: fcm=true, telegram=true | Owner A2: fcm=true, telegram=false
    const checkin = await env.frontDeskA.client.rpc("create_checkin", {
      p_hotel_id: env.hotelA.hotelId,
      p_room_id: env.hotelA.rooms.r101.id,
      p_guest_name: "Floor Breach Guest",
      p_guest_phone_e164: "+919822334455",
      p_nightly_tariff: 900, // below 1500 off-season floor
      p_planned_checkout_date: tomorrowIstDate(),
      p_mutation_uuid: randomUUID(),
    });
    expect(checkin.error).toBeNull();

    // Both owners can read the alert
    const a1Alerts = await env.ownerA1.client
      .from("alerts")
      .select("id, alert_type")
      .eq("hotel_id", env.hotelA.hotelId);
    const a2Alerts = await env.ownerA2.client
      .from("alerts")
      .select("id, alert_type")
      .eq("hotel_id", env.hotelA.hotelId);
    expect(a1Alerts.data?.some((a) => a.alert_type === "below_floor_tariff")).toBe(true);
    expect(a2Alerts.data?.some((a) => a.alert_type === "below_floor_tariff")).toBe(true);

    // Check notification_outbox honours independent preferences
    const outbox = await env.pg.query<{ recipient_user_id: string; channel: string }>(
      `SELECT recipient_user_id, channel
       FROM public.notification_outbox
       WHERE hotel_id = $1 AND alert_id IS NOT NULL`,
      [env.hotelA.hotelId],
    );
    const a1Channels = outbox.rows
      .filter((r) => r.recipient_user_id === env.ownerA1.userId)
      .map((r) => r.channel)
      .sort();
    const a2Channels = outbox.rows
      .filter((r) => r.recipient_user_id === env.ownerA2.userId)
      .map((r) => r.channel)
      .sort();

    expect(a1Channels).toEqual(["fcm_owner", "telegram_owner"]);
    expect(a2Channels).toEqual(["fcm_owner"]);
  });

  it("supports pre-inviting a Co-Owner by phone (status='invited', user_id NULL) and claiming on first login", async () => {
    const coOwnerPhone = `+9197${Math.floor(10000000 + Math.random() * 89999999)}`;

    const inviteRes = await env.ownerA1.client.rpc("manage_hotel_membership", {
      p_hotel_id: env.hotelA.hotelId,
      p_action: "invite",
      p_role: "owner",
      p_phone_e164: coOwnerPhone,
      p_display_name: "Pre-Invited Co-Owner",
    });
    expect(inviteRes.error).toBeNull();
    expect(inviteRes.data.status).toBe("invited");
    expect(inviteRes.data.user_id).toBeNull();

    // Simulate Co-Owner's first OTP login creating an auth.users + public.users row
    const email = `coowner-${randomUUID().slice(0, 8)}@sarai.test`;
    const password = `CoOwner!${randomUUID().slice(0, 8)}`;
    const created = await env.service.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
    });
    const coUserId = created.data.user!.id;
    extraUserIds.push(coUserId);
    await env.pg.query(
      `INSERT INTO public.users (id, phone_e164, full_name) VALUES ($1, $2, 'Co-Owner')`,
      [coUserId, coOwnerPhone],
    );

    const coClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    await coClient.auth.signInWithPassword({ email, password });

    // Before claiming -> cannot see Hotel A rooms
    const beforeClaim = await coClient
      .from("rooms")
      .select("id")
      .eq("hotel_id", env.hotelA.hotelId);
    expect(beforeClaim.data).toEqual([]);

    // Claim invited membership
    const claimRes = await coClient.rpc("claim_invited_memberships");
    expect(claimRes.error).toBeNull();
    expect(claimRes.data.claimed_count).toBe(1);

    // After claiming -> full active Owner RLS access
    const afterClaim = await coClient
      .from("rooms")
      .select("id")
      .eq("hotel_id", env.hotelA.hotelId);
    expect(afterClaim.data?.length).toBe(3);
  });

  it("bridges 6-digit pairing code + 4-digit PIN to a real auth.users identity with 5-attempt lockout", async () => {
    const deviceId = `android-device-${randomUUID().slice(0, 8)}`;

    // Owner generates 15-min pairing code for Front Desk A membership
    const pairingRes = await env.ownerA1.client.rpc("create_device_pairing_code", {
      p_hotel_id: env.hotelA.hotelId,
      p_membership_id: env.frontDeskA.membershipId,
    });
    expect(pairingRes.error).toBeNull();
    const pairingCode: string = pairingRes.data.pairing_code;
    expect(pairingCode).toMatch(/^\d{6}$/);

    // Service-role auth bridge claims pairing code + sets 4-digit PIN
    const claimRes = await env.service.rpc("claim_device_pairing_code", {
      p_pairing_code: pairingCode,
      p_device_id: deviceId,
      p_new_pin: "4829",
      p_auth_user_id: env.frontDeskA.userId,
    });
    expect(claimRes.error).toBeNull();
    expect(claimRes.data.status).toBe("active");

    // Reusing consumed pairing code fails
    const reuseRes = await env.service.rpc("claim_device_pairing_code", {
      p_pairing_code: pairingCode,
      p_device_id: deviceId,
      p_new_pin: "1234",
      p_auth_user_id: env.frontDeskA.userId,
    });
    expect(reuseRes.error?.message).toContain("INVALID_OR_EXPIRED_PAIRING_CODE");

    // Authenticated Front Desk verifies correct PIN
    const okPin = await env.frontDeskA.client.rpc("verify_staff_pin", {
      p_membership_id: env.frontDeskA.membershipId,
      p_device_id: deviceId,
      p_pin: "4829",
    });
    expect(okPin.error).toBeNull();
    expect(okPin.data.verified).toBe(true);

    // 5 consecutive wrong PINs trigger 15-minute lockout
    for (let i = 1; i <= 4; i++) {
      const bad = await env.frontDeskA.client.rpc("verify_staff_pin", {
        p_membership_id: env.frontDeskA.membershipId,
        p_device_id: deviceId,
        p_pin: "0000",
      });
      expect(bad.data.verified).toBe(false);
      expect(bad.data.locked).toBe(false);
      expect(bad.data.remaining_attempts).toBe(5 - i);
    }

    const locked = await env.frontDeskA.client.rpc("verify_staff_pin", {
      p_membership_id: env.frontDeskA.membershipId,
      p_device_id: deviceId,
      p_pin: "0000",
    });
    expect(locked.data.verified).toBe(false);
    expect(locked.data.locked).toBe(true);

    // Even the correct PIN is rejected while locked
    const duringLock = await env.frontDeskA.client.rpc("verify_staff_pin", {
      p_membership_id: env.frontDeskA.membershipId,
      p_device_id: deviceId,
      p_pin: "4829",
    });
    expect(duringLock.data.verified).toBe(false);
    expect(duringLock.data.locked).toBe(true);
  });

  it("supports additive multi-hotel invite and non-destructive per-hotel revocation", async () => {
    // Invite Front Desk A additively to Hotel B
    const inv = await env.ownerB.client.rpc("manage_hotel_membership", {
      p_hotel_id: env.hotelB.hotelId,
      p_action: "invite",
      p_role: "front_desk",
      p_user_id: env.frontDeskA.userId,
      p_phone_e164: env.frontDeskA.phone,
    });
    expect(inv.error).toBeNull();
    const hotelBMembershipId: string = inv.data.membership_id;

    // Front Desk A can now read BOTH Hotel A and Hotel B rooms
    const roomsA1 = await env.frontDeskA.client
      .from("rooms")
      .select("id")
      .eq("hotel_id", env.hotelA.hotelId);
    const roomsB1 = await env.frontDeskA.client
      .from("rooms")
      .select("id")
      .eq("hotel_id", env.hotelB.hotelId);
    expect(roomsA1.data?.length).toBe(3);
    expect(roomsB1.data?.length).toBe(3);

    // Revoke ONLY Hotel B membership
    const rev = await env.ownerB.client.rpc("manage_hotel_membership", {
      p_hotel_id: env.hotelB.hotelId,
      p_action: "revoke",
      p_membership_id: hotelBMembershipId,
    });
    expect(rev.error).toBeNull();

    // Hotel B access is immediately cut off; Hotel A access remains intact!
    const roomsB2 = await env.frontDeskA.client
      .from("rooms")
      .select("id")
      .eq("hotel_id", env.hotelB.hotelId);
    const roomsA2 = await env.frontDeskA.client
      .from("rooms")
      .select("id")
      .eq("hotel_id", env.hotelA.hotelId);
    expect(roomsB2.data).toEqual([]);
    expect(roomsA2.data?.length).toBe(3);
  });

  it("auto-whitelists active staff phones against vacant-room QR false alarms", async () => {
    const res = await env.anon.rpc("handle_qr_action", {
      p_qr_token: env.hotelA.rooms.r103.qrToken,
      p_qr_session_version: 1,
      p_action_type: "wifi_unlock",
      p_guest_name: "Staff Testing Wi-Fi",
      p_guest_phone_e164: env.frontDeskA.phone,
    });
    expect(res.error).toBeNull();
    expect(res.data.wifi_password).toBe("snowy-peaks-2026");

    const alerts = await env.pg.query(
      `SELECT COUNT(*)::int AS cnt FROM public.alerts WHERE hotel_id = $1 AND room_id = $2`,
      [env.hotelA.hotelId, env.hotelA.rooms.r103.id],
    );
    const nudges = await env.pg.query(
      `SELECT COUNT(*)::int AS cnt FROM public.desk_nudges WHERE hotel_id = $1 AND room_id = $2`,
      [env.hotelA.hotelId, env.hotelA.rooms.r103.id],
    );
    expect(alerts.rows[0].cnt).toBe(0);
    expect(nudges.rows[0].cnt).toBe(0);
  });
});
