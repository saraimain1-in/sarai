import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import {
  frontDeskHomePayloadSchema,
  guestOrderStatusResponseSchema,
  kitchenHomePayloadSchema,
  roomOperationalDetailSchema,
} from "@sarai/shared";
import { createTestEnv, type TestEnv } from "./helpers/test-env";

describe("18 — Step 6K Manual Orders, Stay-Linked Guest Feed, Order Contest & Billing Summary", () => {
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

  async function seedHotel(suffix: string, checkIn = true) {
    const res = await env.ownerA1.client.rpc("create_hotel_with_rooms", {
      p_name: `Midway 6K ${suffix}`,
      p_city: "Dhanaulti",
      p_wifi_ssid: "Midway-5G",
      p_wifi_password: "Wifi6KPassword#1",
      p_reception_phone: "+919800000066",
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

    await env.pg.query(
      `INSERT INTO public.hotel_memberships (hotel_id, user_id, role, status, display_name)
       VALUES ($1, $2, 'front_desk', 'active', 'Desk 6K'),
              ($1, $3, 'kitchen', 'active', 'Chef 6K')`,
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

    const { rows: menuRows } = await env.pg.query<{
      id: string;
      name: string;
    }>(
      `INSERT INTO public.menu_items (hotel_id, name, price, dietary, department, is_available)
       VALUES
         ($1, 'Butter Maggie', 150, 'veg', 'kitchen', true),
         ($1, 'Ginger Tea', 40, 'veg', 'kitchen', true)
       RETURNING id, name`,
      [hotelId],
    );

    if (checkIn) {
      // 2-night stay at ₹2000/night with ₹1000 advance
      const twoDaysLater = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10);
      const ci = await env.ownerA1.client.rpc("create_checkin", {
        p_hotel_id: hotelId,
        p_room_id: room.id,
        p_guest_name: "Kiran Guest",
        p_guest_phone_e164: "+919876543299",
        p_nightly_tariff: 2000,
        p_advance_paid: 1000,
        p_planned_checkout_date: twoDaysLater,
      });
      expect(ci.error).toBeNull();
    }

    return {
      hotelId,
      room,
      maggie: menuRows.find((m) => m.name === "Butter Maggie")!,
      tea: menuRows.find((m) => m.name === "Ginger Tea")!,
    };
  }

  it("T6K-01: create_manual_order enforces role/occupancy guards, idempotency, menu+custom pricing, and immutable logs", async () => {
    const vacantFx = await seedHotel("Vacant", false);
    const vacantAttempt = await env.frontDeskA.client.rpc("create_manual_order", {
      p_hotel_id: vacantFx.hotelId,
      p_room_id: vacantFx.room.id,
      p_items: [{ menu_item_id: vacantFx.tea.id, quantity: 1 }],
    });
    expect(vacantAttempt.error?.message).toContain("ROOM_NOT_OCCUPIED");

    const fx = await seedHotel("T01", true);

    // Kitchen cannot create manual orders
    const kitDenied = await env.kitchenA.client.rpc("create_manual_order", {
      p_hotel_id: fx.hotelId,
      p_room_id: fx.room.id,
      p_items: [{ menu_item_id: fx.tea.id, quantity: 1 }],
    });
    expect(kitDenied.error?.code).toBe("42501");

    const idemKey = randomUUID();
    const res1 = await env.frontDeskA.client.rpc("create_manual_order", {
      p_hotel_id: fx.hotelId,
      p_room_id: fx.room.id,
      p_items: [
        { menu_item_id: fx.maggie.id, quantity: 2 }, // 2 * 150 = 300
        { name: "Bonfire Setup", quantity: 1, unit_price: 500 }, // 500
      ],
      p_department: "kitchen",
      p_note: "Ordered on intercom",
      p_initial_status: "delivered",
      p_idempotency_key: idemKey,
    });
    expect(res1.error).toBeNull();
    expect(res1.data.replayed).toBe(false);
    expect(res1.data.source).toBe("staff_manual");
    expect(res1.data.total_amount).toBe(800);
    expect(res1.data.status).toBe("delivered");

    // Idempotent replay returns exact same order_id
    const res2 = await env.frontDeskA.client.rpc("create_manual_order", {
      p_hotel_id: fx.hotelId,
      p_room_id: fx.room.id,
      p_items: [{ menu_item_id: fx.maggie.id, quantity: 2 }],
      p_idempotency_key: idemKey,
    });
    expect(res2.error).toBeNull();
    expect(res2.data.replayed).toBe(true);
    expect(res2.data.order_id).toBe(res1.data.order_id);

    const { rows: logs } = await env.pg.query(
      `SELECT event_type FROM public.hotel_activity_logs WHERE hotel_id = $1 AND event_type = 'manual_order_created'`,
      [fx.hotelId],
    );
    expect(logs).toHaveLength(1);
  });

  it("T6K-02: get_guest_order_status returns stay-linked Desk manual orders even when p_order_ids is empty", async () => {
    const fx = await seedHotel("T02", true);

    const manual = await env.ownerA1.client.rpc("create_manual_order", {
      p_hotel_id: fx.hotelId,
      p_room_id: fx.room.id,
      p_items: [{ menu_item_id: fx.tea.id, quantity: 3 }], // 120
      p_initial_status: "new",
    });
    expect(manual.error).toBeNull();

    const guestFeed = await env.anon.rpc("get_guest_order_status", {
      p_qr_token: fx.room.qr_token,
      p_qr_session_version: fx.room.qr_session_version,
      p_order_ids: [],
    });
    expect(guestFeed.error).toBeNull();
    const parsed = guestOrderStatusResponseSchema.parse(guestFeed.data);
    expect(parsed.orders).toHaveLength(1);
    expect(parsed.orders[0]?.id).toBe(manual.data.order_id);
    expect(parsed.orders[0]?.source).toBe("staff_manual");
    expect(parsed.orders[0]?.contest_status).toBe("none");
  });

  it("T6K-03: guest contest creates desk nudge & log; Kitchen blocked from resolving; Desk cancel on delivered alerts Owner; keep_order retains bill", async () => {
    const fx = await seedHotel("T03", true);

    const ordA = await env.frontDeskA.client.rpc("create_manual_order", {
      p_hotel_id: fx.hotelId,
      p_room_id: fx.room.id,
      p_items: [{ menu_item_id: fx.maggie.id, quantity: 1 }], // 150
      p_initial_status: "delivered",
    });
    expect(ordA.error).toBeNull();

    const ordB = await env.frontDeskA.client.rpc("create_manual_order", {
      p_hotel_id: fx.hotelId,
      p_room_id: fx.room.id,
      p_items: [{ menu_item_id: fx.tea.id, quantity: 2 }], // 80
      p_initial_status: "new",
    });
    expect(ordB.error).toBeNull();

    // Guest contests both
    const c1 = await env.anon.rpc("contest_guest_order", {
      p_qr_token: fx.room.qr_token,
      p_qr_session_version: fx.room.qr_session_version,
      p_order_id: ordA.data.order_id,
      p_reason: "I didn't order this",
    });
    expect(c1.error).toBeNull();
    expect(c1.data.contest_status).toBe("contested");

    const c2 = await env.anon.rpc("contest_guest_order", {
      p_qr_token: fx.room.qr_token,
      p_qr_session_version: fx.room.qr_session_version,
      p_order_id: ordB.data.order_id,
      p_reason: "Wrong room number",
    });
    expect(c2.error).toBeNull();

    // Verify desk_nudges created
    const { rows: nudges } = await env.pg.query(
      `SELECT id FROM public.desk_nudges WHERE hotel_id = $1 AND nudge_type = 'order_contested' AND is_resolved = false`,
      [fx.hotelId],
    );
    expect(nudges).toHaveLength(2);

    // Kitchen blocked from resolving contests
    const kitResolve = await env.kitchenA.client.rpc("resolve_order_contest", {
      p_hotel_id: fx.hotelId,
      p_order_id: ordA.data.order_id,
      p_resolution: "cancel_order",
    });
    expect(kitResolve.error?.code).toBe("42501");

    // Front Desk cancels delivered contested order -> 0 total + silent amber Owner alert
    const resCancel = await env.frontDeskA.client.rpc("resolve_order_contest", {
      p_hotel_id: fx.hotelId,
      p_order_id: ordA.data.order_id,
      p_resolution: "cancel_order",
      p_note: "Billed to wrong room",
    });
    expect(resCancel.error).toBeNull();
    expect(resCancel.data.new_total).toBe(0);
    expect(resCancel.data.status).toBe("cancelled");
    expect(resCancel.data.contest_status).toBe("resolved_cancelled");

    // Front Desk keeps ordB after phone confirmation
    const resKeep = await env.frontDeskA.client.rpc("resolve_order_contest", {
      p_hotel_id: fx.hotelId,
      p_order_id: ordB.data.order_id,
      p_resolution: "keep_order",
      p_note: "Guest confirmed on call",
    });
    expect(resKeep.error).toBeNull();
    expect(resKeep.data.new_total).toBe(80);
    expect(resKeep.data.contest_status).toBe("resolved_kept");

    const { rows: alerts } = await env.pg.query<{ alert_type: string; severity: string }>(
      `SELECT alert_type, severity FROM public.alerts WHERE hotel_id = $1 AND order_id = $2`,
      [fx.hotelId, ordA.data.order_id],
    );
    expect(alerts).toEqual([{ alert_type: "tariff_or_advance_reduced", severity: "amber" }]);

    // Verify all role payloads parse cleanly with 6K fields
    const desk = await env.frontDeskA.client.rpc("get_role_home_payload", {
      p_hotel_id: fx.hotelId,
      p_requested_role: "front_desk",
    });
    expect(desk.error).toBeNull();
    frontDeskHomePayloadSchema.parse(desk.data);

    const kds = await env.kitchenA.client.rpc("get_role_home_payload", {
      p_hotel_id: fx.hotelId,
      p_requested_role: "kitchen",
    });
    expect(kds.error).toBeNull();
    kitchenHomePayloadSchema.parse(kds.data);
  });

  it("T6K-04: get_room_operational_detail returns hotel_menu_items and exact non-GST billing_summary", async () => {
    const fx = await seedHotel("T04", true);

    // 1 delivered order (300) + 1 pending order (120)
    await env.frontDeskA.client.rpc("create_manual_order", {
      p_hotel_id: fx.hotelId,
      p_room_id: fx.room.id,
      p_items: [{ menu_item_id: fx.maggie.id, quantity: 2 }], // 300
      p_initial_status: "delivered",
    });
    await env.frontDeskA.client.rpc("create_manual_order", {
      p_hotel_id: fx.hotelId,
      p_room_id: fx.room.id,
      p_items: [{ menu_item_id: fx.tea.id, quantity: 3 }], // 120
      p_initial_status: "new",
    });

    const detail = await env.frontDeskA.client.rpc("get_room_operational_detail", {
      p_hotel_id: fx.hotelId,
      p_room_id: fx.room.id,
    });
    expect(detail.error).toBeNull();
    const parsed = roomOperationalDetailSchema.parse(detail.data);
    expect(parsed.hotel_menu_items.length).toBe(2);
    expect(parsed.billing_summary).toEqual({
      nights: 2,
      room_tariff_total: 4000,
      delivered_orders_count: 1,
      delivered_orders_total: 300,
      pending_orders_count: 1,
      pending_orders_total: 120,
      contested_orders_count: 0,
      advance_paid: 1000,
      bill_adjustment_amount: 0,
      bill_adjustment_reason: null,
      estimated_balance_due: 3300, // 4000 + 300 - 1000
    });
  });
});
