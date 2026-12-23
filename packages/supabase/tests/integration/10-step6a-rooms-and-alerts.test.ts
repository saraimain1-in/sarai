import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { frontDeskHomePayloadSchema, ownerHomePayloadSchema } from "@sarai/shared";
import { createTestEnv, todayIstDate, tomorrowIstDate, type TestEnv } from "./helpers/test-env";

describe("10 — Step 6A Room Lifecycle, Do-Not-Book, Pending Order Badges & Realtime Reliability", () => {
  let env: TestEnv;

  beforeAll(async () => {
    env = await createTestEnv();
  });

  afterAll(async () => {
    await env.cleanup();
  });

  it("T6A-01: add_hotel_room provisions immutable Wall QR and blocks Desk/Kitchen (42501)", async () => {
    for (const denied of [env.frontDeskA.client, env.kitchenA.client, env.ownerB.client]) {
      const bad = await denied.rpc("add_hotel_room", {
        p_hotel_id: env.hotelA.hotelId,
        p_label: "999",
        p_tier: "deluxe",
        p_floor_rate_off_season: 1500,
        p_floor_rate_peak_season: 3000,
      });
      expect(bad.error?.code).toBe("42501");
    }

    const res = await env.ownerA1.client.rpc("add_hotel_room", {
      p_hotel_id: env.hotelA.hotelId,
      p_label: "111",
      p_tier: "suite",
      p_floor_rate_off_season: 2200,
      p_floor_rate_peak_season: 4200,
    });
    expect(res.error).toBeNull();
    expect(res.data.label).toBe("111");
    expect(res.data.short_code).toBeTruthy();
    expect(res.data.qr_token).toBeTruthy();

    const qrCheck = await env.anon.rpc("resolve_qr_readonly", {
      p_short_code: res.data.short_code,
    });
    expect(qrCheck.error).toBeNull();
    expect(qrCheck.data.room_label).toBe("111");

    const logCheck = await env.pg.query<{ cnt: number }>(
      `SELECT COUNT(*)::int AS cnt FROM public.hotel_activity_logs
       WHERE hotel_id = $1 AND room_id = $2 AND event_type = 'room_added'`,
      [env.hotelA.hotelId, res.data.id],
    );
    expect(logCheck.rows[0]!.cnt).toBe(1);
  });

  it("T6A-02: archive_hotel_room hides vacant room, allows re-adding label, and blocks occupied rooms", async () => {
    const added = await env.ownerA1.client.rpc("add_hotel_room", {
      p_hotel_id: env.hotelA.hotelId,
      p_label: "Cottage 1",
      p_tier: "suite",
      p_floor_rate_off_season: 2500,
      p_floor_rate_peak_season: 4500,
    });
    expect(added.error).toBeNull();
    const roomId = added.data.id as string;

    // Archive vacant room
    const arcRes = await env.ownerA1.client.rpc("archive_hotel_room", {
      p_hotel_id: env.hotelA.hotelId,
      p_room_id: roomId,
      p_reason: "Seasonal renovation",
    });
    expect(arcRes.error).toBeNull();
    expect(arcRes.data.archived).toBe(true);

    // Hidden from live Owner payload
    const home = ownerHomePayloadSchema.parse(
      (
        await env.ownerA1.client.rpc("get_role_home_payload", {
          p_hotel_id: env.hotelA.hotelId,
          p_requested_role: "owner",
        })
      ).data,
    );
    expect(home.rooms.some((r) => r.id === roomId)).toBe(false);

    // Re-adding the same label succeeds (archived room label was suffixed)
    const reAdd = await env.ownerA1.client.rpc("add_hotel_room", {
      p_hotel_id: env.hotelA.hotelId,
      p_label: "Cottage 1",
      p_tier: "suite",
      p_floor_rate_off_season: 2600,
      p_floor_rate_peak_season: 4600,
    });
    expect(reAdd.error).toBeNull();

    // Check in room 101 and confirm archiving an occupied room fails
    const ci = await env.frontDeskA.client.rpc("create_checkin", {
      p_hotel_id: env.hotelA.hotelId,
      p_room_id: env.hotelA.rooms.r101.id,
      p_guest_name: "Occupied Guest",
      p_guest_phone_e164: "+919855001122",
      p_nightly_tariff: 1800,
      p_planned_checkout_date: tomorrowIstDate(),
      p_source: "walk_in",
      p_guest_count: 2,
      p_mutation_uuid: randomUUID(),
    });
    expect(ci.error).toBeNull();

    const arcOcc = await env.ownerA1.client.rpc("archive_hotel_room", {
      p_hotel_id: env.hotelA.hotelId,
      p_room_id: env.hotelA.rooms.r101.id,
    });
    expect(arcOcc.error?.message).toContain("ROOM_HAS_ACTIVE_STAY");
  });

  it("T6A-03: Do Not Book (maintenance) blocks both create_checkin and room-assigned create_booking", async () => {
    const setDnb = await env.ownerA1.client.rpc("set_room_status", {
      p_hotel_id: env.hotelA.hotelId,
      p_room_id: env.hotelA.rooms.r102.id,
      p_status: "maintenance",
    });
    expect(setDnb.error).toBeNull();

    const badCi = await env.frontDeskA.client.rpc("create_checkin", {
      p_hotel_id: env.hotelA.hotelId,
      p_room_id: env.hotelA.rooms.r102.id,
      p_guest_name: "Blocked Guest",
      p_guest_phone_e164: "+919855002233",
      p_nightly_tariff: 1800,
      p_planned_checkout_date: tomorrowIstDate(),
      p_source: "walk_in",
      p_guest_count: 1,
      p_mutation_uuid: randomUUID(),
    });
    expect(badCi.error?.message).toContain("ROOM_DO_NOT_BOOK");

    const badBk = await env.frontDeskA.client.rpc("create_booking", {
      p_hotel_id: env.hotelA.hotelId,
      p_room_id: env.hotelA.rooms.r102.id,
      p_guest_name: "Blocked Booking",
      p_guest_phone_e164: "+919855002233",
      p_check_in_date: todayIstDate(),
      p_planned_checkout_date: tomorrowIstDate(),
      p_quoted_tariff: 1800,
      p_mutation_uuid: randomUUID(),
    });
    expect(badBk.error?.message).toContain("ROOM_DO_NOT_BOOK");

    // Switching back to vacant allows check-in again
    await env.ownerA1.client.rpc("set_room_status", {
      p_hotel_id: env.hotelA.hotelId,
      p_room_id: env.hotelA.rooms.r102.id,
      p_status: "vacant",
    });
    const okCi = await env.frontDeskA.client.rpc("create_checkin", {
      p_hotel_id: env.hotelA.hotelId,
      p_room_id: env.hotelA.rooms.r102.id,
      p_guest_name: "Allowed Guest",
      p_guest_phone_e164: "+919855002233",
      p_nightly_tariff: 1800,
      p_planned_checkout_date: tomorrowIstDate(),
      p_source: "walk_in",
      p_guest_count: 1,
      p_mutation_uuid: randomUUID(),
    });
    expect(okCi.error).toBeNull();
  });

  it("T6A-04: pending_orders_count and oldest_pending_order_at track undelivered orders on Owner & Desk payloads", async () => {
    const ordRes = await env.anon.rpc("handle_qr_action", {
      p_qr_token: env.hotelA.rooms.r101.qrToken,
      p_qr_session_version: 1,
      p_action_type: "food_order",
      p_guest_name: "Occupied Guest",
      p_guest_phone_e164: "+919855001122",
      p_delivery_mode: "live",
      p_items: [{ menu_item_id: env.hotelA.menu.chaiId, quantity: 2 }],
      p_idempotency_key: randomUUID(),
    });
    expect(ordRes.error).toBeNull();
    const orderId = ordRes.data.order_id as string;

    const ownerHome = ownerHomePayloadSchema.parse(
      (
        await env.ownerA1.client.rpc("get_role_home_payload", {
          p_hotel_id: env.hotelA.hotelId,
          p_requested_role: "owner",
        })
      ).data,
    );
    const deskHome = frontDeskHomePayloadSchema.parse(
      (
        await env.frontDeskA.client.rpc("get_role_home_payload", {
          p_hotel_id: env.hotelA.hotelId,
          p_requested_role: "front_desk",
        })
      ).data,
    );

    const oRoom = ownerHome.rooms.find((r) => r.id === env.hotelA.rooms.r101.id)!;
    const dRoom = deskHome.rooms.find((r) => r.id === env.hotelA.rooms.r101.id)!;
    expect(oRoom.pending_orders_count).toBe(1);
    expect(oRoom.oldest_pending_order_at).toBeTruthy();
    expect(dRoom.pending_orders_count).toBe(1);
    expect(dRoom.oldest_pending_order_at).toBeTruthy();

    // Mark delivered -> count resets to 0 and oldest timestamp resets to null
    await env.frontDeskA.client.rpc("update_order_status", {
      p_hotel_id: env.hotelA.hotelId,
      p_order_id: orderId,
      p_new_status: "delivered",
    });

    const ownerAfter = ownerHomePayloadSchema.parse(
      (
        await env.ownerA1.client.rpc("get_role_home_payload", {
          p_hotel_id: env.hotelA.hotelId,
          p_requested_role: "owner",
        })
      ).data,
    );
    const oRoomAfter = ownerAfter.rooms.find((r) => r.id === env.hotelA.rooms.r101.id)!;
    expect(oRoomAfter.pending_orders_count).toBe(0);
    expect(oRoomAfter.oldest_pending_order_at).toBeNull();
  });

  it("T6A-05: verifies REPLICA IDENTITY FULL on alerts/orders and bookings in supabase_realtime", async () => {
    const rep = await env.pg.query<{ relname: string; relreplident: string }>(
      `SELECT relname, relreplident::text FROM pg_class
       WHERE relnamespace = 'public'::regnamespace
         AND relname IN ('alerts', 'orders')
       ORDER BY relname`,
    );
    expect(rep.rows).toEqual([
      { relname: "alerts", relreplident: "f" },
      { relname: "orders", relreplident: "f" },
    ]);

    const pub = await env.pg.query<{ tablename: string }>(
      `SELECT tablename FROM pg_publication_tables
       WHERE pubname = 'supabase_realtime' AND schemaname = 'public'
         AND tablename IN ('bookings', 'order_contacts', 'platform_guests')`,
    );
    expect(pub.rows.map((r) => r.tablename)).toEqual(["bookings"]);
  });
});
