import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { roleHomePayloadSchema } from "@sarai/shared";
import { createTestEnv, tomorrowIstDate, type TestEnv } from "./helpers/test-env";

describe("02 — Role Secret Isolation, Hard Delete Bans & Immutability", () => {
  let env: TestEnv;
  let stayAId: string;

  beforeAll(async () => {
    env = await createTestEnv();

    // Check in room 101 below floor to generate an alert + activity log + logged revenue
    const checkin = await env.frontDeskA.client.rpc("create_checkin", {
      p_hotel_id: env.hotelA.hotelId,
      p_room_id: env.hotelA.rooms.r101.id,
      p_guest_name: "Aarav Guest",
      p_guest_phone_e164: "+919812345670",
      p_nightly_tariff: 1200,
      p_planned_checkout_date: tomorrowIstDate(),
      p_source: "walk_in",
      p_guest_count: 2,
      p_advance_paid: 600,
      p_advance_payment_mode: "upi",
      p_mutation_uuid: randomUUID(),
    });
    expect(checkin.error).toBeNull();
    stayAId = checkin.data.stay_id;

    // One kitchen food order + one room_service waiter call
    const food = await env.anon.rpc("handle_qr_action", {
      p_qr_token: env.hotelA.rooms.r101.qrToken,
      p_qr_session_version: 1,
      p_action_type: "food_order",
      p_guest_name: "Aarav Guest",
      p_guest_phone_e164: "+919812345670",
      p_delivery_mode: "live",
      p_items: [{ menu_item_id: env.hotelA.menu.chaiId, quantity: 2 }],
      p_idempotency_key: randomUUID(),
    });
    expect(food.error).toBeNull();

    const waiter = await env.anon.rpc("handle_qr_action", {
      p_qr_token: env.hotelA.rooms.r101.qrToken,
      p_qr_session_version: 1,
      p_action_type: "waiter_call",
      p_guest_name: "Aarav Guest",
      p_guest_phone_e164: "+919812345670",
      p_delivery_mode: "live",
      p_note: "Need drinking water",
      p_idempotency_key: randomUUID(),
    });
    expect(waiter.error).toBeNull();
  });

  afterAll(async () => {
    await env.cleanup();
  });

  it("blocks Front Desk from reading alerts, hotel_activity_logs, whitelisted_phones, and notification_outbox", async () => {
    for (const table of ["alerts", "hotel_activity_logs", "whitelisted_phones"]) {
      const res = await env.frontDeskA.client
        .from(table)
        .select("*")
        .eq("hotel_id", env.hotelA.hotelId);
      expect(res.error).toBeNull();
      expect(res.data, `Front Desk read ${table}`).toEqual([]);
    }

    const outbox = await env.frontDeskA.client.from("notification_outbox").select("*");
    expect(outbox.error).not.toBeNull();
  });

  it("isolates Kitchen from alerts, logs, rooms, stays, bookings, return_codes, order_contacts, sponsor_campaigns, and room_service orders", async () => {
    const blockedTables = [
      "alerts",
      "hotel_activity_logs",
      "rooms",
      "stays",
      "bookings",
      "return_codes",
      "order_contacts",
      "sponsor_campaigns",
    ];
    for (const table of blockedTables) {
      const res = await env.kitchenA.client.from(table).select("*");
      expect(res.error).toBeNull();
      expect(res.data, `Kitchen saw ${table}`).toEqual([]);
    }

    // Kitchen sees ONLY department='kitchen' orders (never waiter_call / room_service)
    const kitchenOrders = await env.kitchenA.client
      .from("orders")
      .select("id, department, request_kind")
      .eq("hotel_id", env.hotelA.hotelId);
    expect(kitchenOrders.error).toBeNull();
    expect(kitchenOrders.data!.length).toBe(1);
    expect(kitchenOrders.data![0]!.department).toBe("kitchen");
  });

  it("validates get_role_home_payload against strict @sarai/shared roleHomePayloadSchema for all 3 roles", async () => {
    const ownerRes = await env.ownerA1.client.rpc("get_role_home_payload", {
      p_hotel_id: env.hotelA.hotelId,
    });
    expect(ownerRes.error).toBeNull();
    const parsedOwner = roleHomePayloadSchema.parse(ownerRes.data);
    expect(parsedOwner.role).toBe("owner");
    if (parsedOwner.role === "owner") {
      expect(parsedOwner.snapshot.logged_revenue_today).toBe(1200);
      expect(parsedOwner.snapshot.active_kitchen_orders).toBe(1);
      expect(parsedOwner.snapshot.active_room_service_orders).toBe(1);
      expect(parsedOwner.alerts.length).toBeGreaterThanOrEqual(1);
      expect(parsedOwner.sponsor_card?.campaign_id).toBe(env.campaignId);
    }

    const deskRes = await env.frontDeskA.client.rpc("get_role_home_payload", {
      p_hotel_id: env.hotelA.hotelId,
    });
    expect(deskRes.error).toBeNull();
    const parsedDesk = roleHomePayloadSchema.parse(deskRes.data);
    expect(parsedDesk.role).toBe("front_desk");
    expect("logged_revenue_today" in deskRes.data.snapshot).toBe(false);
    expect("alerts" in deskRes.data).toBe(false);
    expect("sponsor_card" in deskRes.data).toBe(false);

    const kitchenRes = await env.kitchenA.client.rpc("get_role_home_payload", {
      p_hotel_id: env.hotelA.hotelId,
    });
    expect(kitchenRes.error).toBeNull();
    const parsedKitchen = roleHomePayloadSchema.parse(kitchenRes.data);
    expect(parsedKitchen.role).toBe("kitchen");
    if (parsedKitchen.role === "kitchen") {
      expect(parsedKitchen.live_orders.length).toBe(1);
      expect(parsedKitchen.live_orders[0]!.department).toBe("kitchen");
    }
    expect("rooms" in kitchenRes.data).toBe(false);
    expect("alerts" in kitchenRes.data).toBe(false);
    expect("sponsor_card" in kitchenRes.data).toBe(false);
    expect(JSON.stringify(kitchenRes.data)).not.toContain("+919812345670");
  });

  it("blocks hard DELETE for Owner, Front Desk, and Kitchen across protected tables", async () => {
    const protectedTables = [
      "stays",
      "bookings",
      "orders",
      "order_contacts",
      "rooms",
      "alerts",
      "hotel_activity_logs",
      "return_codes",
    ];
    for (const actor of [env.ownerA1.client, env.frontDeskA.client, env.kitchenA.client]) {
      for (const table of protectedTables) {
        const res = await actor.from(table).delete().eq("hotel_id", env.hotelA.hotelId);
        expect(res.error, `${table} DELETE should fail`).not.toBeNull();
      }
    }
  });

  it("blocks direct DML bypass on stays and enforces append-only trigger on hotel_activity_logs", async () => {
    const bypass = await env.frontDeskA.client
      .from("stays")
      .update({ nightly_tariff: 1 })
      .eq("id", stayAId);
    expect(bypass.error).not.toBeNull();

    const logRow = await env.pg.query<{ id: string }>(
      `SELECT id FROM public.hotel_activity_logs WHERE hotel_id = $1 LIMIT 1`,
      [env.hotelA.hotelId],
    );
    const logId = logRow.rows[0]!.id;

    await expect(
      env.pg.query(`UPDATE public.hotel_activity_logs SET summary = 'tampered' WHERE id = $1`, [
        logId,
      ]),
    ).rejects.toThrow(/append-only/i);

    await expect(
      env.pg.query(`DELETE FROM public.hotel_activity_logs WHERE id = $1`, [logId]),
    ).rejects.toThrow(/append-only/i);
  });

  it("blocks Kitchen from editing menu prices while allowing Out of Stock & Turn all back on", async () => {
    const priceAttempt = await env.kitchenA.client.rpc("update_menu_item_price_or_stock", {
      p_hotel_id: env.hotelA.hotelId,
      p_menu_item_id: env.hotelA.menu.chaiId,
      p_new_price: 99,
    });
    expect(priceAttempt.error?.message).toContain("KITCHEN_CANNOT_EDIT_PRICE");

    const stockOff = await env.kitchenA.client.rpc("update_menu_item_price_or_stock", {
      p_hotel_id: env.hotelA.hotelId,
      p_menu_item_id: env.hotelA.menu.chaiId,
      p_is_available: false,
    });
    expect(stockOff.error).toBeNull();
    expect(stockOff.data.is_available).toBe(false);

    const turnAllOn = await env.kitchenA.client.rpc("update_menu_item_price_or_stock", {
      p_hotel_id: env.hotelA.hotelId,
      p_turn_all_on: true,
    });
    expect(turnAllOn.error).toBeNull();
    expect(turnAllOn.data.turn_all_on).toBe(true);
  });
});
