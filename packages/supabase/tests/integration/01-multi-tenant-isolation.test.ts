import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { createTestEnv, tomorrowIstDate, type TestEnv } from "./helpers/test-env";

describe("01 — Multi-Tenant Isolation & DPDP platform_guests Vault", () => {
  let env: TestEnv;
  let stayBId: string;
  let guestBPhone = "+919899112233";
  let optInPhone = "+919899114455";
  let unconsentedPhone = "+919899116677";

  beforeAll(async () => {
    env = await createTestEnv();

    // Seed real operational records in Hotel B via Front Desk B RPCs
    const checkin = await env.frontDeskB.client.rpc("create_checkin", {
      p_hotel_id: env.hotelB.hotelId,
      p_room_id: env.hotelB.rooms.r101.id,
      p_guest_name: "Hotel B Secret Guest",
      p_guest_phone_e164: guestBPhone,
      p_nightly_tariff: 1000, // intentionally below 1500 floor to create an alert in Hotel B
      p_planned_checkout_date: tomorrowIstDate(),
      p_source: "walk_in",
      p_guest_count: 2,
      p_advance_paid: 500,
      p_advance_payment_mode: "cash",
      p_mutation_uuid: randomUUID(),
    });
    expect(checkin.error).toBeNull();
    stayBId = checkin.data.stay_id;

    // Seed an order & order_contact in Hotel B
    const orderRes = await env.anon.rpc("handle_qr_action", {
      p_qr_token: env.hotelB.rooms.r101.qrToken,
      p_qr_session_version: 1,
      p_action_type: "food_order",
      p_guest_name: "Hotel B Secret Guest",
      p_guest_phone_e164: guestBPhone,
      p_sarai_marketing_opt_in: false,
      p_delivery_mode: "live",
      p_items: [{ menu_item_id: env.hotelB.menu.chaiId, quantity: 1 }],
      p_idempotency_key: randomUUID(),
    });
    expect(orderRes.error).toBeNull();

    // Seed a booking in Hotel B
    const dayAfterTomorrow = new Date(Date.now() + 5.5 * 60 * 60 * 1000 + 2 * 24 * 60 * 60 * 1000)
      .toISOString()
      .slice(0, 10);
    const bookingRes = await env.frontDeskB.client.rpc("create_booking", {
      p_hotel_id: env.hotelB.hotelId,
      p_guest_name: "Hotel B Future Guest",
      p_guest_phone_e164: "+919899119999",
      p_check_in_date: tomorrowIstDate(),
      p_planned_checkout_date: dayAfterTomorrow,
      p_quoted_tariff: 2500,
      p_advance_paid: 1000,
      p_advance_payment_mode: "upi",
      p_source: "booking",
      p_mutation_uuid: randomUUID(),
    });
    expect(bookingRes.error).toBeNull();

    // Seed one DPDP un-consented guest and one opted-in guest via QR action
    await env.anon.rpc("handle_qr_action", {
      p_qr_token: env.hotelA.rooms.r101.qrToken,
      p_qr_session_version: 1,
      p_action_type: "wifi_unlock",
      p_guest_name: "No Consent Guest",
      p_guest_phone_e164: unconsentedPhone,
      p_sarai_marketing_opt_in: false,
    });
    await env.anon.rpc("handle_qr_action", {
      p_qr_token: env.hotelA.rooms.r102.qrToken,
      p_qr_session_version: 1,
      p_action_type: "wifi_unlock",
      p_guest_name: "Opted In Guest",
      p_guest_phone_e164: optInPhone,
      p_sarai_marketing_opt_in: true,
    });
  });

  afterAll(async () => {
    await env.pg.query(
      `DELETE FROM public.platform_guests WHERE raw_phone_e164 = $1`,
      [optInPhone],
    );
    await env.cleanup();
  });

  it("Hotel A Owner & Front Desk receive 0 rows when querying Hotel B operational tables", async () => {
    const tables = [
      "rooms",
      "stays",
      "bookings",
      "orders",
      "order_contacts",
      "return_codes",
      "menu_items",
      "desk_nudges",
      "qr_sessions",
    ];

    for (const actor of [env.ownerA1.client, env.frontDeskA.client]) {
      for (const table of tables) {
        const res = await actor.from(table).select("*").eq("hotel_id", env.hotelB.hotelId);
        expect(res.error).toBeNull();
        expect(res.data, `${table} leaked across hotels`).toEqual([]);
      }
    }
  });

  it("Hotel A Owner receives 0 rows when querying Hotel B alerts, activity logs, and whitelists", async () => {
    for (const table of ["alerts", "hotel_activity_logs", "whitelisted_phones"]) {
      const res = await env.ownerA1.client
        .from(table)
        .select("*")
        .eq("hotel_id", env.hotelB.hotelId);
      expect(res.error).toBeNull();
      expect(res.data, `Owner A saw Hotel B ${table}`).toEqual([]);
    }
  });

  it("rejects cross-hotel RPC attacks from Hotel A Front Desk targeting Hotel B", async () => {
    const checkinAttack = await env.frontDeskA.client.rpc("create_checkin", {
      p_hotel_id: env.hotelB.hotelId,
      p_room_id: env.hotelB.rooms.r102.id,
      p_guest_name: "Attacker",
      p_guest_phone_e164: "+919877665544",
      p_nightly_tariff: 2000,
      p_planned_checkout_date: tomorrowIstDate(),
    });
    expect(checkinAttack.error?.message).toContain("UNAUTHORIZED_ROLE");

    const shiftAttack = await env.frontDeskA.client.rpc("shift_room", {
      p_hotel_id: env.hotelB.hotelId,
      p_stay_id: stayBId,
      p_to_room_id: env.hotelB.rooms.r102.id,
    });
    expect(shiftAttack.error?.message).toContain("UNAUTHORIZED_ROLE");

    const checkoutAttack = await env.frontDeskA.client.rpc("checkout_stay", {
      p_hotel_id: env.hotelB.hotelId,
      p_stay_id: stayBId,
    });
    expect(checkoutAttack.error?.message).toContain("UNAUTHORIZED_ROLE");

    const amendAttack = await env.frontDeskA.client.rpc("amend_stay_financials", {
      p_hotel_id: env.hotelB.hotelId,
      p_stay_id: stayBId,
      p_new_nightly_tariff: 1,
      p_reason: "tamper attempt",
    });
    expect(amendAttack.error?.message).toContain("UNAUTHORIZED_ROLE");

    const payloadAttack = await env.frontDeskA.client.rpc("get_role_home_payload", {
      p_hotel_id: env.hotelB.hotelId,
    });
    expect(payloadAttack.error?.message).toContain("UNAUTHORIZED_ROLE");
  });

  it("locks platform_guests to service_role and stores raw phone ONLY on DPDP opt-in", async () => {
    const anonRes = await env.anon.from("platform_guests").select("*");
    expect(anonRes.error).not.toBeNull();

    const ownerRes = await env.ownerA1.client.from("platform_guests").select("*");
    expect(ownerRes.error).not.toBeNull();

    const optInRow = await env.pg.query(
      `SELECT phone_sha256, raw_phone_e164, sarai_marketing_opt_in
       FROM public.platform_guests WHERE raw_phone_e164 = $1`,
      [optInPhone],
    );
    expect(optInRow.rows.length).toBe(1);
    expect(optInRow.rows[0].sarai_marketing_opt_in).toBe(true);
    expect(optInRow.rows[0].phone_sha256).toMatch(/^[0-9a-f]{64}$/);

    const unconsentedRow = await env.pg.query(
      `SELECT phone_sha256, raw_phone_e164, sarai_marketing_opt_in
       FROM public.platform_guests WHERE guest_name = 'No Consent Guest'`,
    );
    expect(unconsentedRow.rows.length).toBe(1);
    expect(unconsentedRow.rows[0].sarai_marketing_opt_in).toBe(false);
    expect(unconsentedRow.rows[0].raw_phone_e164).toBeNull();
    expect(unconsentedRow.rows[0].phone_sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it("prevents Hotel A from reading or auto-filling Hotel B guest records", async () => {
    const staysRes = await env.ownerA1.client
      .from("stays")
      .select("guest_name, guest_phone_e164")
      .eq("guest_phone_e164", guestBPhone);
    expect(staysRes.error).toBeNull();
    expect(staysRes.data).toEqual([]);

    const contactsRes = await env.ownerA1.client
      .from("order_contacts")
      .select("*")
      .eq("guest_phone_e164", guestBPhone);
    expect(contactsRes.error).toBeNull();
    expect(contactsRes.data).toEqual([]);
  });
});
