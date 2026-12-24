import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  frontDeskHomePayloadSchema,
  guestOrderStatusResponseSchema,
  kitchenHomePayloadSchema,
  ownerHomePayloadSchema,
} from "@sarai/shared";
import { createTestEnv, type TestEnv } from "./helpers/test-env";

describe("17 — Step 6J Rush-Hour Delay, Order Hold, Approx. ETA & Per-Item OOS", () => {
  let env: TestEnv;
  const createdHotelIds: string[] = [];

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
    await env.cleanup();
  });

  async function seedHotelWithMenu(suffix: string) {
    const res = await env.ownerA1.client.rpc("create_hotel_with_rooms", {
      p_name: `Midway Rush Test ${suffix}`,
      p_city: "Dhanaulti",
      p_wifi_ssid: "Midway-5G",
      p_wifi_password: "RushWifiPassword#1",
      p_reception_phone: "+919800000077",
      p_rooms: [
        {
          label: "101",
          tier: "deluxe",
          grid_order: 0,
          floor_rate_off_season: 1500,
          floor_rate_peak_season: 2500,
        },
      ],
    });
    expect(res.error).toBeNull();
    const hotelId = res.data.hotel_id as string;
    createdHotelIds.push(hotelId);

    // Add Front Desk A & Kitchen A memberships on this fresh hotel
    await env.pg.query(
      `INSERT INTO public.hotel_memberships (hotel_id, user_id, role, status, display_name)
       VALUES ($1, $2, 'front_desk', 'active', 'Desk Rush'),
              ($1, $3, 'kitchen', 'active', 'Chef Rush')`,
      [hotelId, env.frontDeskA.userId, env.kitchenA.userId],
    );

    const { rows: roomRows } = await env.pg.query<{
      id: string;
      qr_token: string;
      qr_session_version: number;
    }>(
      `SELECT r.id, qs.qr_token, r.qr_session_version
       FROM public.rooms r
       JOIN public.qr_shortlinks qs ON qs.room_id = r.id
       WHERE r.hotel_id = $1`,
      [hotelId],
    );
    const room = roomRows[0]!;

    // Seed 2 kitchen items & 1 room_service item
    const { rows: menuRows } = await env.pg.query<{
      id: string;
      name: string;
      department: string;
    }>(
      `INSERT INTO public.menu_items (hotel_id, name, price, dietary, department, is_available)
       VALUES
         ($1, 'Masala Maggi', 120, 'veg', 'kitchen', true),
         ($1, 'Paneer Pakora', 220, 'veg', 'kitchen', true),
         ($1, 'Extra Quilt', 0, 'veg', 'room_service', true)
       RETURNING id, name, department`,
      [hotelId],
    );

    const maggi = menuRows.find((m) => m.name === "Masala Maggi")!;
    const pakora = menuRows.find((m) => m.name === "Paneer Pakora")!;
    const quilt = menuRows.find((m) => m.name === "Extra Quilt")!;

    // Check in Room 101 so QR orders don't trip vacant alerts
    const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
    const checkin = await env.ownerA1.client.rpc("create_checkin", {
      p_hotel_id: hotelId,
      p_room_id: room.id,
      p_guest_name: "Rush Guest",
      p_guest_phone_e164: "+919876543211",
      p_nightly_tariff: 1800,
      p_planned_checkout_date: tomorrow,
    });
    expect(checkin.error).toBeNull();

    return { hotelId, room, maggi, pakora, quilt };
  }

  it("T6J-01: normal order starts with NULL ETA; set_order_eta sets/clears ETA; set_kitchen_busy_delay bumps active live orders, boosts new order ETA, shifts nudge window, and resets cleanly", async () => {
    const fx = await seedHotelWithMenu("T01");

    // Place order #1 before busy delay -> opt-in ETA starts NULL (no scary fake 20m!)
    const ord1 = await env.anon.rpc("handle_qr_action", {
      p_qr_token: fx.room.qr_token,
      p_qr_session_version: fx.room.qr_session_version,
      p_action_type: "food_order",
      p_guest_name: "Rush Guest",
      p_guest_phone_e164: "+919876543211",
      p_delivery_mode: "live",
      p_items: [{ menu_item_id: fx.maggi.id, quantity: 2 }],
    });
    expect(ord1.error).toBeNull();
    const order1Id = ord1.data.order_id as string;
    expect(ord1.data.eta_minutes).toBeNull();

    // Staff manually sets 35 min ETA on order #1 via set_order_eta
    const setEtaRes = await env.frontDeskA.client.rpc("set_order_eta", {
      p_hotel_id: fx.hotelId,
      p_order_id: order1Id,
      p_eta_minutes: 35,
    });
    expect(setEtaRes.error).toBeNull();
    expect(setEtaRes.data.eta_minutes).toBe(35);
    expect(setEtaRes.data.estimated_ready_at).toBeTruthy();

    // Clearing ETA back to NULL removes ETA from guest tracker
    const clearEtaRes = await env.frontDeskA.client.rpc("set_order_eta", {
      p_hotel_id: fx.hotelId,
      p_order_id: order1Id,
      p_eta_minutes: null as unknown as number,
    });
    expect(clearEtaRes.error).toBeNull();
    expect(clearEtaRes.data.eta_minutes).toBeNull();
    expect(clearEtaRes.data.estimated_ready_at).toBeNull();

    // Owner/Kitchen sets +30 min busy delay with apply_to_active_orders = true
    const delayRes = await env.kitchenA.client.rpc("set_kitchen_busy_delay", {
      p_hotel_id: fx.hotelId,
      p_delay_minutes: 30,
      p_duration_minutes: 60,
      p_apply_to_active_orders: true,
    });
    expect(delayRes.error).toBeNull();
    expect(delayRes.data.kitchen_delay_minutes).toBe(30);
    expect(delayRes.data.updated_orders_count).toBe(1);

    // Place order #2 during busy delay -> gets 20 + 30 = 50 min ETA
    const ord2 = await env.anon.rpc("handle_qr_action", {
      p_qr_token: fx.room.qr_token,
      p_qr_session_version: fx.room.qr_session_version,
      p_action_type: "food_order",
      p_guest_name: "Rush Guest",
      p_guest_phone_e164: "+919876543211",
      p_delivery_mode: "live",
      p_items: [{ menu_item_id: fx.pakora.id, quantity: 1 }],
    });
    expect(ord2.error).toBeNull();
    const order2Id = ord2.data.order_id as string;
    expect(ord2.data.eta_minutes).toBe(50);

    // Backdate order #2 by 25 mins: normally nudge unlocks at 20m,
    // but with 50m ETA it must still be blocked (can_nudge = false)
    await env.pg.query(
      `UPDATE public.orders SET created_at = now() - interval '25 minutes' WHERE id = $1`,
      [order2Id],
    );

    const statusRes = await env.anon.rpc("get_guest_order_status", {
      p_qr_token: fx.room.qr_token,
      p_qr_session_version: fx.room.qr_session_version,
      p_order_ids: [order1Id, order2Id],
    });
    expect(statusRes.error).toBeNull();
    const parsedStatus = guestOrderStatusResponseSchema.parse(statusRes.data);
    expect(parsedStatus.kitchen_delay_minutes).toBe(30);
    expect(parsedStatus.base_prep_minutes).toBe(20);
    const o1 = parsedStatus.orders.find((o) => o.id === order1Id)!;
    const o2 = parsedStatus.orders.find((o) => o.id === order2Id)!;
    expect(o1.eta_minutes).toBe(50);
    expect(o2.eta_minutes).toBe(50);
    expect(o2.can_nudge).toBe(false);

    const nudgeEarly = await env.anon.rpc("nudge_guest_order", {
      p_qr_token: fx.room.qr_token,
      p_qr_session_version: fx.room.qr_session_version,
      p_order_id: order2Id,
    });
    expect(nudgeEarly.error?.message).toContain("NUDGE_TOO_EARLY");

    // Backdate past 50m -> nudge now succeeds
    await env.pg.query(
      `UPDATE public.orders SET created_at = now() - interval '55 minutes' WHERE id = $1`,
      [order2Id],
    );
    const nudgeOk = await env.anon.rpc("nudge_guest_order", {
      p_qr_token: fx.room.qr_token,
      p_qr_session_version: fx.room.qr_session_version,
      p_order_id: order2Id,
    });
    expect(nudgeOk.error).toBeNull();

    // Verify all 3 role payloads parse with new 6J fields
    const ownerHome = await env.ownerA1.client.rpc("get_role_home_payload", {
      p_hotel_id: fx.hotelId,
      p_requested_role: "owner",
    });
    expect(ownerHome.error).toBeNull();
    expect(ownerHomePayloadSchema.parse(ownerHome.data).kitchen_delay_minutes).toBe(30);

    const deskHome = await env.frontDeskA.client.rpc("get_role_home_payload", {
      p_hotel_id: fx.hotelId,
      p_requested_role: "front_desk",
    });
    expect(deskHome.error).toBeNull();
    expect(frontDeskHomePayloadSchema.parse(deskHome.data).kitchen_delay_minutes).toBe(30);

    const kdsHome = await env.kitchenA.client.rpc("get_role_home_payload", {
      p_hotel_id: fx.hotelId,
      p_requested_role: "kitchen",
    });
    expect(kdsHome.error).toBeNull();
    expect(kitchenHomePayloadSchema.parse(kdsHome.data).kitchen_delay_minutes).toBe(30);

    // Reset back to normal (0)
    const resetRes = await env.frontDeskA.client.rpc("set_kitchen_busy_delay", {
      p_hotel_id: fx.hotelId,
      p_delay_minutes: 0,
      p_duration_minutes: 60,
      p_apply_to_active_orders: false,
    });
    expect(resetRes.error).toBeNull();
    expect(resetRes.data.kitchen_delay_minutes).toBe(0);
    expect(resetRes.data.kitchen_delay_expires_at).toBeNull();
  });

  it("T6J-02: toggle_order_hold works on kitchen live orders and blocks Kitchen from room_service (42501)", async () => {
    const fx = await seedHotelWithMenu("T02");

    const kitOrd = await env.anon.rpc("handle_qr_action", {
      p_qr_token: fx.room.qr_token,
      p_qr_session_version: fx.room.qr_session_version,
      p_action_type: "food_order",
      p_guest_name: "Rush Guest",
      p_guest_phone_e164: "+919876543211",
      p_delivery_mode: "live",
      p_items: [{ menu_item_id: fx.maggi.id, quantity: 1 }],
    });
    expect(kitOrd.error).toBeNull();
    const kitOrderId = kitOrd.data.order_id as string;

    const rmOrd = await env.anon.rpc("handle_qr_action", {
      p_qr_token: fx.room.qr_token,
      p_qr_session_version: fx.room.qr_session_version,
      p_action_type: "room_service_request",
      p_guest_name: "Rush Guest",
      p_guest_phone_e164: "+919876543211",
      p_delivery_mode: "live",
      p_items: [{ menu_item_id: fx.quilt.id, quantity: 1 }],
    });
    expect(rmOrd.error).toBeNull();
    const rmOrderId = rmOrd.data.order_id as string;

    // Kitchen holds kitchen order -> succeeds
    const holdOk = await env.kitchenA.client.rpc("toggle_order_hold", {
      p_hotel_id: fx.hotelId,
      p_order_id: kitOrderId,
      p_is_held: true,
    });
    expect(holdOk.error).toBeNull();
    expect(holdOk.data.is_held).toBe(true);

    // Kitchen tries to hold room_service order -> 42501
    const holdDenied = await env.kitchenA.client.rpc("toggle_order_hold", {
      p_hotel_id: fx.hotelId,
      p_order_id: rmOrderId,
      p_is_held: true,
    });
    expect(holdDenied.error?.code).toBe("42501");

    // Kitchen tries to set ETA on room_service order -> 42501
    const etaDenied = await env.kitchenA.client.rpc("set_order_eta", {
      p_hotel_id: fx.hotelId,
      p_order_id: rmOrderId,
      p_eta_minutes: 20,
    });
    expect(etaDenied.error?.code).toBe("42501");

    // Kitchen resumes kitchen order -> succeeds
    const resumeOk = await env.kitchenA.client.rpc("toggle_order_hold", {
      p_hotel_id: fx.hotelId,
      p_order_id: kitOrderId,
      p_is_held: false,
    });
    expect(resumeOk.error).toBeNull();
    expect(resumeOk.data.is_held).toBe(false);
  });

  it("T6J-03: adjust_order_items removes OOS item, marks menu OOS, auto-cancels last item, logs immutably, and alerts Owner on Desk post-delivery reduction", async () => {
    const fx = await seedHotelWithMenu("T03");

    // Place order with 2 items: Maggi (120) + Pakora (220) = 340
    const ordRes = await env.anon.rpc("handle_qr_action", {
      p_qr_token: fx.room.qr_token,
      p_qr_session_version: fx.room.qr_session_version,
      p_action_type: "food_order",
      p_guest_name: "Rush Guest",
      p_guest_phone_e164: "+919876543211",
      p_delivery_mode: "live",
      p_items: [
        { menu_item_id: fx.maggi.id, quantity: 1 },
        { menu_item_id: fx.pakora.id, quantity: 1 },
      ],
    });
    expect(ordRes.error).toBeNull();
    const orderId = ordRes.data.order_id as string;

    // Kitchen removes Pakora (OOS) + marks live menu item OOS
    const adj1 = await env.kitchenA.client.rpc("adjust_order_items", {
      p_hotel_id: fx.hotelId,
      p_order_id: orderId,
      p_remove_item_ref: fx.pakora.id,
      p_remove_quantity: 1,
      p_reason: "Paneer finished",
      p_mark_menu_item_oos: true,
    });
    expect(adj1.error).toBeNull();
    expect(adj1.data.old_total).toBe(340);
    expect(adj1.data.new_total).toBe(120);
    expect(adj1.data.status).toBe("new");
    expect(adj1.data.marked_menu_oos).toBe(true);
    expect(adj1.data.removed_items).toHaveLength(1);

    // Confirm menu item was marked out of stock
    const { rows: menuCheck } = await env.pg.query<{ is_available: boolean }>(
      `SELECT is_available FROM public.menu_items WHERE id = $1`,
      [fx.pakora.id],
    );
    expect(menuCheck[0]?.is_available).toBe(false);

    // Deliver the order, then have Front Desk remove the last item (Maggi)
    const deliv = await env.frontDeskA.client.rpc("update_order_status", {
      p_hotel_id: fx.hotelId,
      p_order_id: orderId,
      p_new_status: "delivered",
    });
    expect(deliv.error).toBeNull();

    const adj2 = await env.frontDeskA.client.rpc("adjust_order_items", {
      p_hotel_id: fx.hotelId,
      p_order_id: orderId,
      p_remove_item_ref: fx.maggi.id,
      p_remove_quantity: 1,
      p_reason: "Guest refused cold Maggi",
      p_mark_menu_item_oos: false,
    });
    expect(adj2.error).toBeNull();
    expect(adj2.data.old_total).toBe(120);
    expect(adj2.data.new_total).toBe(0);
    expect(adj2.data.status).toBe("cancelled");

    // Verify immutable activity log entries were recorded
    const { rows: logs } = await env.pg.query<{ event_type: string; severity: string }>(
      `SELECT event_type, severity
       FROM public.hotel_activity_logs
       WHERE hotel_id = $1 AND event_type = 'order_items_adjusted'
       ORDER BY created_at ASC`,
      [fx.hotelId],
    );
    expect(logs.length).toBe(2);

    // Verify silent amber Owner alert was fired for Front Desk post-delivery reduction
    const { rows: alerts } = await env.pg.query<{ alert_type: string; severity: string }>(
      `SELECT alert_type, severity
       FROM public.alerts
       WHERE hotel_id = $1 AND order_id = $2`,
      [fx.hotelId, orderId],
    );
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toEqual({
      alert_type: "tariff_or_advance_reduced",
      severity: "amber",
    });
  });
});
