import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createClient } from "@supabase/supabase-js";
import { randomUUID } from "node:crypto";
import { HILL_STATION_STARTER_CATALOG, ownerHomePayloadSchema } from "@sarai/shared";
import {
  SUPABASE_ANON_KEY,
  SUPABASE_URL,
  createTestEnv,
  type TestEnv,
} from "./helpers/test-env";

describe("05 — Step 1 Owner App Part A (Setup RPCs, Recovery, Portfolio, Catalog & Phone OTP)", () => {
  let env: TestEnv;
  const createdHotelIds: string[] = [];
  const createdUserIds: string[] = [];

  beforeAll(async () => {
    env = await createTestEnv();
  });

  afterAll(async () => {
    await env.pg.query(
      `ALTER TABLE public.hotel_activity_logs DISABLE TRIGGER trg_hotel_activity_logs_immutable`,
    );
    if (createdHotelIds.length > 0) {
      await env.pg.query(`DELETE FROM public.hotels WHERE id = ANY($1::uuid[])`, [
        createdHotelIds,
      ]);
    }
    await env.pg.query(
      `ALTER TABLE public.hotel_activity_logs ENABLE TRIGGER trg_hotel_activity_logs_immutable`,
    );
    for (const id of createdUserIds) {
      await env.service.auth.admin.deleteUser(id).catch(() => {});
    }
    await env.cleanup();
  });

  it("TS-01: validates Owner recovery setup, stores bcrypt hash only, verifies positive match, and regenerates code", async () => {
    const badEmail = await env.ownerA1.client.rpc("complete_owner_recovery_setup", {
      p_full_name: "Ashish Belwal",
      p_recovery_email: "not-an-email",
    });
    expect(badEmail.error?.message).toContain("INVALID_RECOVERY_EMAIL");

    const ok = await env.ownerA1.client.rpc("complete_owner_recovery_setup", {
      p_full_name: "Ashish Belwal",
      p_recovery_email: "ashish@hotelmidway.in",
    });
    expect(ok.error).toBeNull();
    const code1: string = ok.data.recovery_code;
    expect(code1).toMatch(/^[A-HJ-NP-Z2-9]{8}$/);

    // Verify ONLY bcrypt hash stored + positive crypt match
    const check1 = await env.pg.query<{
      recovery_code_hash: string;
      matches: boolean;
      completed: boolean;
    }>(
      `SELECT recovery_code_hash,
              (extensions.crypt($1, recovery_code_hash) = recovery_code_hash) AS matches,
              (recovery_setup_completed_at IS NOT NULL) AS completed
       FROM public.users WHERE id = $2`,
      [code1, env.ownerA1.userId],
    );
    expect(check1.rows[0]!.recovery_code_hash).not.toBe(code1);
    expect(check1.rows[0]!.recovery_code_hash).toMatch(/^\$2/);
    expect(check1.rows[0]!.matches).toBe(true);
    expect(check1.rows[0]!.completed).toBe(true);

    // Regenerate recovery code -> old code no longer matches, new code matches!
    const regen = await env.ownerA1.client.rpc("regenerate_owner_recovery_code");
    expect(regen.error).toBeNull();
    const code2: string = regen.data.recovery_code;
    expect(code2).toMatch(/^[A-HJ-NP-Z2-9]{8}$/);
    expect(code2).not.toBe(code1);

    const check2 = await env.pg.query<{ old_match: boolean; new_match: boolean }>(
      `SELECT (extensions.crypt($1, recovery_code_hash) = recovery_code_hash) AS old_match,
              (extensions.crypt($2, recovery_code_hash) = recovery_code_hash) AS new_match
       FROM public.users WHERE id = $3`,
      [code1, code2, env.ownerA1.userId],
    );
    expect(check2.rows[0]!.old_match).toBe(false);
    expect(check2.rows[0]!.new_match).toBe(true);
  });

  it("TS-02: atomically creates 10-room Hotel Midway with seasonal floor rates, UPI VPA, Wi-Fi & 10 immutable QR shortlinks", async () => {
    const rooms = Array.from({ length: 10 }, (_, idx) => ({
      label: String(101 + idx),
      tier: idx >= 8 ? "suite" : "deluxe",
      grid_order: idx,
      floor_rate_off_season: idx >= 8 ? 2500 : 1500,
      floor_rate_peak_season: idx >= 8 ? 4500 : 3000,
    }));

    const res = await env.ownerA1.client.rpc("create_hotel_with_rooms", {
      p_name: "Hotel Midway Dhanaulti",
      p_city: "Dhanaulti",
      p_state: "Uttarakhand",
      p_corridor_zone: "dhanaulti",
      p_address: "Main Chamba Road, Dhanaulti",
      p_wifi_ssid: "Midway-5G",
      p_wifi_password: "hills-stay-2026",
      p_reception_phone: "+919800000099",
      p_upi_vpa: "hotelmidway@upi",
      p_active_season: "off_season",
      p_rooms: rooms,
    });
    expect(res.error).toBeNull();
    const midwayId: string = res.data.hotel_id;
    createdHotelIds.push(midwayId);
    expect(res.data.room_count).toBe(10);

    const qrRows = await env.pg.query<{ short_code: string; qr_token: string }>(
      `SELECT short_code, qr_token FROM public.qr_shortlinks WHERE hotel_id = $1`,
      [midwayId],
    );
    expect(qrRows.rows.length).toBe(10);
    expect(new Set(qrRows.rows.map((r) => r.short_code)).size).toBe(10);
    expect(new Set(qrRows.rows.map((r) => r.qr_token)).size).toBe(10);

    // Owner home payload validates against enriched strict ownerHomePayloadSchema
    const payload = await env.ownerA1.client.rpc("get_role_home_payload", {
      p_hotel_id: midwayId,
    });
    expect(payload.error).toBeNull();
    const parsed = ownerHomePayloadSchema.parse(payload.data);
    expect(parsed.setup_counts.menu_items_count).toBe(0);
    expect(parsed.setup_counts.non_owner_staff_count).toBe(0);
    expect(parsed.rooms.length).toBe(10);
  });

  it("TS-03: Multi-Hotel Portfolio Hub, Co-Owner pre-invite auto-claim, and Invited Staff Routing Guard", async () => {
    const portfolio = await env.ownerA1.client.rpc("get_owner_portfolio_summary");
    expect(portfolio.error).toBeNull();
    expect(portfolio.data.hotels.length).toBeGreaterThanOrEqual(2);

    // Pre-invite a Co-Owner to Hotel A
    const coPhone = `+9197${Math.floor(10000000 + Math.random() * 89999999)}`;
    const preInv = await env.ownerA1.client.rpc("manage_hotel_membership", {
      p_hotel_id: env.hotelA.hotelId,
      p_action: "invite",
      p_role: "owner",
      p_phone_e164: coPhone,
      p_display_name: "Second Owner",
    });
    expect(preInv.error).toBeNull();
    expect(preInv.data.status).toBe("invited");

    // Simulate Co-Owner logging in via OTP (creates auth.users row with phone)
    const coEmail = `coowner-s1-${randomUUID().slice(0, 6)}@sarai.test`;
    const coPass = `Sarai!${randomUUID().slice(0, 8)}`;
    const coAuth = await env.service.auth.admin.createUser({
      email: coEmail,
      password: coPass,
      phone: coPhone,
      phone_confirm: true,
      email_confirm: true,
    });
    createdUserIds.push(coAuth.data.user!.id);

    const coClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    await coClient.auth.signInWithPassword({ email: coEmail, password: coPass });

    // bootstrap_owner_profile auto-claims the 'invited' membership!
    const boot = await coClient.rpc("bootstrap_owner_profile", {
      p_phone_e164: coPhone,
    });
    expect(boot.error).toBeNull();
    expect(boot.data.claimed_count).toBe(1);
    expect(boot.data.recovery_setup_completed).toBe(false);
    expect(boot.data.owner_memberships.length).toBe(1);
    expect(boot.data.owner_memberships[0].hotel_id).toBe(env.hotelA.hotelId);

    // Invited Staff Routing Guard: Front Desk A has 0 owner memberships and 1 staff membership
    const staffBoot = await env.frontDeskA.client.rpc("bootstrap_owner_profile");
    expect(staffBoot.error).toBeNull();
    expect(staffBoot.data.owner_memberships).toEqual([]);
    expect(staffBoot.data.staff_memberships.length).toBe(1);
    expect(staffBoot.data.staff_memberships[0].role).toBe("front_desk");
  });

  it("TS-04: publishes all 72 Starter Catalog items via bulk_upsert_menu_items and clears setup count", async () => {
    const targetHotel = createdHotelIds[0]!;
    const payloadItems = HILL_STATION_STARTER_CATALOG.map((item) => ({
      category: item.category,
      department: item.department,
      name: item.name,
      price: item.defaultPrice,
      dietary: item.dietary,
      is_morning_preorder_eligible: item.isMorningPreorderEligible,
      sort_order: item.sortOrder,
    }));

    const res = await env.ownerA1.client.rpc("bulk_upsert_menu_items", {
      p_hotel_id: targetHotel,
      p_items: payloadItems,
    });
    expect(res.error).toBeNull();
    expect(res.data.upserted_count).toBe(HILL_STATION_STARTER_CATALOG.length);
    expect(res.data.menu_items_count).toBe(HILL_STATION_STARTER_CATALOG.length);

    // Idempotent re-publish with edited price updates in-place (no duplicate rows)
    const edited = await env.ownerA1.client.rpc("bulk_upsert_menu_items", {
      p_hotel_id: targetHotel,
      p_items: [
        {
          category: "Tea, Coffee & Hot Drinks",
          department: "kitchen",
          name: "Masala Chai",
          price: 55,
          dietary: "veg",
          is_morning_preorder_eligible: true,
          sort_order: 1,
        },
      ],
    });
    expect(edited.error).toBeNull();
    expect(edited.data.menu_items_count).toBe(HILL_STATION_STARTER_CATALOG.length);

    const home = await env.ownerA1.client.rpc("get_role_home_payload", {
      p_hotel_id: targetHotel,
    });
    expect(home.data.setup_counts.menu_items_count).toBe(
      HILL_STATION_STARTER_CATALOG.length,
    );
  });

  it("TS-05: updates seasonal floor rates, active season, and rejects non-owner callers", async () => {
    const r101 = env.hotelA.rooms.r101.id;
    const rateRes = await env.ownerA1.client.rpc("update_room_floor_rates_and_order", {
      p_hotel_id: env.hotelA.hotelId,
      p_rooms: [
        {
          id: r101,
          tier: "valley_view",
          grid_order: 0,
          floor_rate_off_season: 1800,
          floor_rate_peak_season: 3600,
        },
      ],
    });
    expect(rateRes.error).toBeNull();
    expect(rateRes.data.updated_count).toBe(1);

    const seasonRes = await env.ownerA1.client.rpc("update_hotel_settings", {
      p_hotel_id: env.hotelA.hotelId,
      p_active_season: "peak_season",
      p_upi_vpa: "midway.peak@upi",
    });
    expect(seasonRes.error).toBeNull();
    expect(seasonRes.data.active_season).toBe("peak_season");

    // Non-owner blocked
    const deskAttempt = await env.frontDeskA.client.rpc("update_hotel_settings", {
      p_hotel_id: env.hotelA.hotelId,
      p_active_season: "off_season",
    });
    expect(deskAttempt.error?.message).toContain("UNAUTHORIZED_ROLE");
  });

  it("TS-06: Owner invites staff, generates 6-digit pairing code + 4-digit PIN, updates setup_counts, and revokes", async () => {
    const targetHotel = createdHotelIds[0]!;
    const deskPhone = `+9196${Math.floor(10000000 + Math.random() * 89999999)}`;

    const inv = await env.ownerA1.client.rpc("manage_hotel_membership", {
      p_hotel_id: targetHotel,
      p_action: "invite",
      p_role: "front_desk",
      p_phone_e164: deskPhone,
      p_display_name: "Reception Ravi",
    });
    expect(inv.error).toBeNull();
    const membershipId: string = inv.data.membership_id;

    // setup_counts.non_owner_staff_count now 1 (auto-clears Add Your Staff card)
    const home = await env.ownerA1.client.rpc("get_role_home_payload", {
      p_hotel_id: targetHotel,
    });
    expect(home.data.setup_counts.non_owner_staff_count).toBe(1);

    // 6-digit pairing code
    const pair = await env.ownerA1.client.rpc("create_device_pairing_code", {
      p_hotel_id: targetHotel,
      p_membership_id: membershipId,
    });
    expect(pair.error).toBeNull();
    expect(pair.data.pairing_code).toMatch(/^\d{6}$/);

    // 4-digit daily PIN hashed with bcrypt
    const pin = await env.ownerA1.client.rpc("set_staff_daily_pin", {
      p_hotel_id: targetHotel,
      p_membership_id: membershipId,
      p_pin: "2580",
    });
    expect(pin.error).toBeNull();
    expect(pin.data.pin_set).toBe(true);

    const pinCheck = await env.pg.query<{ matches: boolean }>(
      `SELECT (extensions.crypt('2580', pin_hash) = pin_hash) AS matches
       FROM public.hotel_memberships WHERE id = $1`,
      [membershipId],
    );
    expect(pinCheck.rows[0]!.matches).toBe(true);

    // Revoke in 1 tap -> non_owner_staff_count returns to 0
    const rev = await env.ownerA1.client.rpc("manage_hotel_membership", {
      p_hotel_id: targetHotel,
      p_action: "revoke",
      p_membership_id: membershipId,
    });
    expect(rev.error).toBeNull();

    const homeAfter = await env.ownerA1.client.rpc("get_role_home_payload", {
      p_hotel_id: targetHotel,
    });
    expect(homeAfter.data.setup_counts.non_owner_staff_count).toBe(0);
  });

  it("TS-07: real local GoTrue Phone OTP (+919800000001 / 123456) issues JWT and runs bootstrap_owner_profile", async () => {
    const otpClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const send = await otpClient.auth.signInWithOtp({ phone: "+919800000001" });
    expect(send.error).toBeNull();

    const verify = await otpClient.auth.verifyOtp({
      phone: "+919800000001",
      token: "123456",
      type: "sms",
    });
    expect(verify.error).toBeNull();
    expect(verify.data.session?.access_token).toBeTruthy();
    createdUserIds.push(verify.data.user!.id);

    const boot = await otpClient.rpc("bootstrap_owner_profile", {
      p_phone_e164: "+919800000001",
    });
    expect(boot.error).toBeNull();
    expect(boot.data.phone_e164).toBe("+919800000001");
    expect(boot.data.owner_memberships).toEqual([]);
    expect(boot.data.staff_memberships).toEqual([]);
  });
});
