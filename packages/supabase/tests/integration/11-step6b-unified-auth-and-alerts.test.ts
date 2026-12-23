import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import {
  frontDeskHomePayloadSchema,
  kitchenHomePayloadSchema,
  memberAlertPreferencesSchema,
  ownerAlertPreferencesSchema,
} from "@sarai/shared";
import {
  SUPABASE_ANON_KEY,
  SUPABASE_URL,
  createTestEnv,
  type TestEnv,
} from "./helpers/test-env";

describe("11 — Step 6B Unified Auth Hub, Skippable Email, Join Hotel With Code & Alert Controls", () => {
  let env: TestEnv;
  let extraUserId: string | null = null;
  let extraHotelId: string | null = null;

  beforeAll(async () => {
    env = await createTestEnv();
  });

  afterAll(async () => {
    if (extraHotelId) {
      await env.pg.query(`ALTER TABLE public.hotel_activity_logs DISABLE TRIGGER trg_hotel_activity_logs_immutable`);
      await env.pg.query(`DELETE FROM public.hotels WHERE id = $1`, [extraHotelId]);
      await env.pg.query(`ALTER TABLE public.hotel_activity_logs ENABLE TRIGGER trg_hotel_activity_logs_immutable`);
    }
    if (extraUserId) {
      await env.service.auth.admin.deleteUser(extraUserId).catch(() => {});
    }
    await env.cleanup();
  });

  it("T6B-01 & T6B-02: Phone-OTP user skips email, creates own hotel, joins Hotel A as Front Desk & Hotel B as Kitchen, and retains all roles across logout/login", async () => {
    const email = `unified-${randomUUID().slice(0, 8)}@sarai.test`;
    const password = `SaraiTest!${randomUUID().slice(0, 8)}`;
    const phone = `+919844${String(Math.floor(100000 + Math.random() * 899999))}`;

    const created = await env.service.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
    });
    expect(created.error).toBeNull();
    extraUserId = created.data.user!.id;

    const userClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
    const login1 = await userClient.auth.signInWithPassword({ email, password });
    expect(login1.error).toBeNull();

    // 1. Skip recovery email during onboarding
    const onboard = await userClient.rpc("complete_profile_onboarding", {
      p_full_name: "Multi Role User",
      p_phone_e164: phone,
      p_skip_recovery: true,
    });
    expect(onboard.error).toBeNull();
    expect(onboard.data.skipped).toBe(true);
    expect(onboard.data.recovery_email).toBeNull();

    // 2. User creates their own Hotel X as Owner (via Add Hotel)
    const hotelRes = await userClient.rpc("create_hotel_with_rooms", {
      p_name: "Own Hotel X",
      p_city: "Dhanaulti",
      p_rooms: [
        {
          label: "201",
          tier: "deluxe",
          grid_order: 0,
          floor_rate_off_season: 1500,
          floor_rate_peak_season: 2800,
        },
      ],
    });
    expect(hotelRes.error).toBeNull();
    extraHotelId = hotelRes.data.hotel_id as string;

    // 3. Owner A invites a Front Desk seat & issues a 6-digit Join Code
    const invDesk = await env.ownerA1.client.rpc("manage_hotel_membership", {
      p_hotel_id: env.hotelA.hotelId,
      p_action: "invite",
      p_role: "front_desk",
      p_display_name: "Evening Desk",
      p_phone_e164: `+919843${String(Math.floor(100000 + Math.random() * 899999))}`,
    });
    expect(invDesk.error).toBeNull();
    const codeDesk = await env.ownerA1.client.rpc("create_device_pairing_code", {
      p_hotel_id: env.hotelA.hotelId,
      p_membership_id: invDesk.data.membership_id,
    });
    expect(codeDesk.error).toBeNull();

    // 4. Owner B invites a Kitchen seat & issues a 6-digit Join Code
    const invKit = await env.ownerB.client.rpc("manage_hotel_membership", {
      p_hotel_id: env.hotelB.hotelId,
      p_action: "invite",
      p_role: "kitchen",
      p_display_name: "Main Chef",
      p_phone_e164: `+919842${String(Math.floor(100000 + Math.random() * 899999))}`,
    });
    expect(invKit.error).toBeNull();
    const codeKit = await env.ownerB.client.rpc("create_device_pairing_code", {
      p_hotel_id: env.hotelB.hotelId,
      p_membership_id: invKit.data.membership_id,
    });
    expect(codeKit.error).toBeNull();

    // 5. Same user joins BOTH Hotel A (front_desk) and Hotel B (kitchen) additively
    const joinedDesk = await userClient.rpc("join_hotel_with_code", {
      p_pairing_code: codeDesk.data.pairing_code,
    });
    expect(joinedDesk.error).toBeNull();
    expect(joinedDesk.data.role).toBe("front_desk");

    // Reusing the same code fails (single-use)
    const reuseDesk = await userClient.rpc("join_hotel_with_code", {
      p_pairing_code: codeDesk.data.pairing_code,
    });
    expect(reuseDesk.error?.message).toContain("INVALID_OR_EXPIRED_PAIRING_CODE");

    const joinedKit = await userClient.rpc("join_hotel_with_code", {
      p_pairing_code: codeKit.data.pairing_code,
    });
    expect(joinedKit.error).toBeNull();
    expect(joinedKit.data.role).toBe("kitchen");

    // 6. Logout and login again -> ALL 3 properties remain intact!
    await userClient.auth.signOut();
    const login2 = await userClient.auth.signInWithPassword({ email, password });
    expect(login2.error).toBeNull();

    const boot = await userClient.rpc("bootstrap_owner_profile");
    expect(boot.error).toBeNull();
    expect(boot.data.recovery_setup_completed).toBe(true);
    expect(boot.data.recovery_email).toBeNull();
    expect(boot.data.owner_memberships.length).toBe(1);
    expect(boot.data.owner_memberships[0].hotel_id).toBe(extraHotelId);
    expect(boot.data.staff_memberships.length).toBe(2);

    // Role isolation strictly preserved when switching into Hotel A Desk or Hotel B Kitchen
    const deskPayload = await userClient.rpc("get_role_home_payload", {
      p_hotel_id: env.hotelA.hotelId,
      p_requested_role: "front_desk",
    });
    expect(deskPayload.error).toBeNull();
    frontDeskHomePayloadSchema.parse(deskPayload.data);
    expect(deskPayload.data.sponsor_card).toBeUndefined();

    const kitPayload = await userClient.rpc("get_role_home_payload", {
      p_hotel_id: env.hotelB.hotelId,
      p_requested_role: "kitchen",
    });
    expect(kitPayload.error).toBeNull();
    kitchenHomePayloadSchema.parse(kitPayload.data);
  });

  it("T6B-03: Owner toggles alert_scope (owner_only <-> all_alerts) & mute; Desk/Kitchen can mute only (42501 on owner fields)", async () => {
    // Owner sets all_alerts + muted = true
    const ownerUp = await env.ownerA1.client.rpc("update_member_alert_preferences", {
      p_hotel_id: env.hotelA.hotelId,
      p_role: "owner",
      p_muted: true,
      p_alert_scope: "all_alerts",
    });
    expect(ownerUp.error).toBeNull();
    const ownerParsed = memberAlertPreferencesSchema.parse(ownerUp.data);
    expect(ownerParsed.muted).toBe(true);
    expect(ownerParsed.alert_scope).toBe("all_alerts");

    // Backward-compatible get_owner_alert_preferences reflects muted & alert_scope
    const ownerFull = ownerAlertPreferencesSchema.parse(
      (
        await env.ownerA1.client.rpc("get_owner_alert_preferences", {
          p_hotel_id: env.hotelA.hotelId,
        })
      ).data,
    );
    expect(ownerFull.alert_prefs.muted).toBe(true);
    expect(ownerFull.alert_prefs.alert_scope).toBe("all_alerts");

    // Front Desk & Kitchen can mute/unmute themselves
    const fdMute = await env.frontDeskA.client.rpc("update_member_alert_preferences", {
      p_hotel_id: env.hotelA.hotelId,
      p_role: "front_desk",
      p_muted: true,
    });
    expect(fdMute.error).toBeNull();
    expect(memberAlertPreferencesSchema.parse(fdMute.data).muted).toBe(true);

    const kMute = await env.kitchenA.client.rpc("update_member_alert_preferences", {
      p_hotel_id: env.hotelA.hotelId,
      p_role: "kitchen",
      p_muted: true,
    });
    expect(kMute.error).toBeNull();
    expect(memberAlertPreferencesSchema.parse(kMute.data).muted).toBe(true);

    // Front Desk & Kitchen blocked from changing Owner-only alert_scope or crimson_alarm
    for (const denied of [
      { client: env.frontDeskA.client, role: "front_desk" },
      { client: env.kitchenA.client, role: "kitchen" },
    ] as const) {
      const badScope = await denied.client.rpc("update_member_alert_preferences", {
        p_hotel_id: env.hotelA.hotelId,
        p_role: denied.role,
        p_alert_scope: "all_alerts",
      });
      expect(badScope.error?.code).toBe("42501");

      const badCrimson = await denied.client.rpc("update_member_alert_preferences", {
        p_hotel_id: env.hotelA.hotelId,
        p_role: denied.role,
        p_crimson_alarm: false,
      });
      expect(badCrimson.error?.code).toBe("42501");
    }
  });
});
