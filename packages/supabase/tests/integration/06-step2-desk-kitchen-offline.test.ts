import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import {
  roleHomePayloadSchema,
  roomOperationalDetailSchema,
} from "@sarai/shared";
import {
  SUPABASE_ANON_KEY,
  SUPABASE_URL,
  createTestEnv,
  todayIstDate,
  tomorrowIstDate,
  type TestEnv,
} from "./helpers/test-env";

describe("06 — Step 2 Front Desk, Kitchen KDS, Pairing Race & Offline Sync", () => {
  let env: TestEnv;

  beforeAll(async () => {
    env = await createTestEnv();
  });

  afterAll(async () => {
    await env.cleanup();
  });

  it("T2-01: enforces atomic single-use pairing code under concurrent claims, PIN lockout, and revocation", async () => {
    // Owner pre-invites a new Front Desk member
    const inv = await env.ownerA1.client.rpc("manage_hotel_membership", {
      p_hotel_id: env.hotelA.hotelId,
      p_action: "invite",
      p_phone_e164: "+919822334455",
      p_role: "front_desk",
      p_display_name: "Evening Desk",
    });
    expect(inv.error).toBeNull();
    const membershipId: string = inv.data.membership_id;

    // Owner generates 6-digit pairing code
    const codeRes = await env.ownerA1.client.rpc("create_device_pairing_code", {
      p_hotel_id: env.hotelA.hotelId,
      p_membership_id: membershipId,
    });
    expect(codeRes.error).toBeNull();
    const pairingCode: string = codeRes.data.pairing_code;
    expect(pairingCode).toMatch(/^\d{6}$/);

    // Peek returns membership metadata without consuming
    const peek = await env.service.rpc("peek_pairing_code_membership", {
      p_pairing_code: pairingCode,
    });
    expect(peek.error).toBeNull();
    expect(peek.data.membership_id).toBe(membershipId);

    // Concurrent claim race: create one synthetic auth user and race two claims
    const authRes = await env.service.auth.admin.createUser({
      email: `desk-race-${randomUUID().slice(0, 8)}@device.sarai.internal`,
      password: `StrongPass-${randomUUID()}`,
      email_confirm: true,
    });
    expect(authRes.error).toBeNull();
    const authUserId = authRes.data.user!.id;

    await env.service.from("users").upsert({
      id: authUserId,
      full_name: "Evening Desk",
    });

    const [claim1, claim2] = await Promise.all([
      env.service.rpc("claim_device_pairing_code", {
        p_pairing_code: pairingCode,
        p_device_id: "device-race-1",
        p_new_pin: "2580",
        p_auth_user_id: authUserId,
      }),
      env.service.rpc("claim_device_pairing_code", {
        p_pairing_code: pairingCode,
        p_device_id: "device-race-2",
        p_new_pin: "1357",
        p_auth_user_id: authUserId,
      }),
    ]);

    const succeeded = [claim1, claim2].filter((c) => c.error === null);
    const failed = [claim1, claim2].filter((c) => c.error !== null);
    expect(succeeded).toHaveLength(1);
    expect(failed).toHaveLength(1);
    expect(failed[0]!.error!.message).toContain("INVALID_OR_EXPIRED_PAIRING_CODE");

    const winningDevice = succeeded[0] === claim1 ? "device-race-1" : "device-race-2";
    const winningPin = succeeded[0] === claim1 ? "2580" : "1357";

    // Authenticate as the paired user via real GoTrue password grant
    const email = authRes.data.user!.email!;
    const pwd = `PinTest-${randomUUID()}`;
    const upd = await env.service.auth.admin.updateUserById(authUserId, { password: pwd });
    expect(upd.error).toBeNull();

    const { createClient } = await import("@supabase/supabase-js");
    const staffClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const signIn = await staffClient.auth.signInWithPassword({ email, password: pwd });
    expect(signIn.error).toBeNull();

    // Valid PIN works
    const okPin = await staffClient.rpc("verify_staff_pin", {
      p_membership_id: membershipId,
      p_device_id: winningDevice,
      p_pin: winningPin,
    });
    expect(okPin.error).toBeNull();
    expect(okPin.data.verified).toBe(true);

    // 5 wrong PINs trigger 15-minute lockout
    for (let i = 0; i < 5; i += 1) {
      const bad = await staffClient.rpc("verify_staff_pin", {
        p_membership_id: membershipId,
        p_device_id: winningDevice,
        p_pin: "0000",
      });
      expect(bad.error).toBeNull();
      if (i === 4) {
        expect(bad.data.locked).toBe(true);
      } else {
        expect(bad.data.verified).toBe(false);
        expect(bad.data.remaining_attempts).toBe(4 - i);
      }
    }

    // Owner revoking membership immediately blocks PIN + payload access
    const revoke = await env.ownerA1.client.rpc("manage_hotel_membership", {
      p_hotel_id: env.hotelA.hotelId,
      p_action: "revoke",
      p_membership_id: membershipId,
    });
    expect(revoke.error).toBeNull();

    const afterRevokePin = await staffClient.rpc("verify_staff_pin", {
      p_membership_id: membershipId,
      p_device_id: winningDevice,
      p_pin: winningPin,
    });
    expect(afterRevokePin.error?.message).toContain("MEMBERSHIP_NOT_ACTIVE");

    const afterRevokePayload = await staffClient.rpc("get_role_home_payload", {
      p_hotel_id: env.hotelA.hotelId,
      p_requested_role: "front_desk",
    });
    expect(afterRevokePayload.error).not.toBeNull();
  });

  it("T2-02: blocks Kitchen from get_room_operational_detail, create_checkin, and room_service order updates", async () => {
    const kitchenDetail = await env.kitchenA.client.rpc(
      "get_room_operational_detail",
      {
        p_hotel_id: env.hotelA.hotelId,
        p_room_id: env.hotelA.rooms.r101.id,
      },
    );
    expect(kitchenDetail.error).not.toBeNull();
    expect(kitchenDetail.error!.code).toBe("42501");

    const deskDetail = await env.frontDeskA.client.rpc(
      "get_room_operational_detail",
      {
        p_hotel_id: env.hotelA.hotelId,
        p_room_id: env.hotelA.rooms.r101.id,
      },
    );
    expect(deskDetail.error).toBeNull();
    expect(deskDetail.data.room.short_code).toBe(env.hotelA.rooms.r101.shortCode);

    const kitchenCheckin = await env.kitchenA.client.rpc("create_checkin", {
      p_hotel_id: env.hotelA.hotelId,
      p_room_id: env.hotelA.rooms.r101.id,
      p_guest_name: "Blocked Guest",
      p_guest_phone_e164: "+919800001122",
      p_nightly_tariff: 2000,
      p_planned_checkout_date: tomorrowIstDate(),
    });
    expect(kitchenCheckin.error).not.toBeNull();

    // Front Desk payload strictly matches Zod schema with zero revenue/alerts/ads
    const deskRes = await env.frontDeskA.client.rpc("get_role_home_payload", {
      p_hotel_id: env.hotelA.hotelId,
      p_requested_role: "front_desk",
    });
    expect(deskRes.error).toBeNull();
    const desk = roleHomePayloadSchema.parse(deskRes.data);
    expect(desk.role).toBe("front_desk");
    expect("logged_revenue_today" in deskRes.data.snapshot).toBe(false);
    expect("alerts" in deskRes.data).toBe(false);
    expect("sponsor_card" in deskRes.data).toBe(false);

    // Kitchen payload strictly matches Zod schema with zero PII/tariffs/rooms
    const kdsRes = await env.kitchenA.client.rpc("get_role_home_payload", {
      p_hotel_id: env.hotelA.hotelId,
      p_requested_role: "kitchen",
    });
    expect(kdsRes.error).toBeNull();
    const kds = roleHomePayloadSchema.parse(kdsRes.data);
    expect(kds.role).toBe("kitchen");
    expect("rooms" in kdsRes.data).toBe(false);
    expect("alerts" in kdsRes.data).toBe(false);
  });

  it("T2-03 -> T2-05: Booking -> Check-in -> Room Shift (with moved order badge) -> Order Lifecycle -> Checkout Return Code", async () => {
    // 1. Create upcoming booking for today with Rs.1000 UPI advance
    const bRes = await env.frontDeskA.client.rpc("create_booking", {
      p_hotel_id: env.hotelA.hotelId,
      p_guest_name: "Priya Booking",
      p_guest_phone_e164: "+919811112233",
      p_check_in_date: todayIstDate(),
      p_expected_arrival_time: "14:00",
      p_planned_checkout_date: tomorrowIstDate(),
      p_quoted_tariff: 2600,
      p_room_id: env.hotelA.rooms.r101.id,
      p_advance_paid: 1000,
      p_advance_payment_mode: "upi",
      p_source: "booking",
    });
    expect(bRes.error).toBeNull();
    const bookingId: string = bRes.data.booking_id;

    // Booking appears in Desk payload
    const deskBefore = await env.frontDeskA.client.rpc("get_role_home_payload", {
      p_hotel_id: env.hotelA.hotelId,
      p_requested_role: "front_desk",
    });
    expect(
      deskBefore.data.bookings.some(
        (b: { id: string; quoted_tariff: number }) =>
          b.id === bookingId && b.quoted_tariff === 2600,
      ),
    ).toBe(true);

    // 2. Convert booking to check-in
    const ci = await env.frontDeskA.client.rpc("create_checkin", {
      p_hotel_id: env.hotelA.hotelId,
      p_room_id: env.hotelA.rooms.r101.id,
      p_guest_name: "Priya Booking",
      p_guest_phone_e164: "+919811112233",
      p_nightly_tariff: 2600,
      p_planned_checkout_date: tomorrowIstDate(),
      p_source: "booking",
      p_guest_count: 2,
      p_advance_paid: 1000,
      p_advance_payment_mode: "upi",
      p_booking_id: bookingId,
      p_mutation_uuid: randomUUID(),
    });
    expect(ci.error).toBeNull();
    const stayId: string = ci.data.stay_id;

    const bookingRow = await env.pg.query<{ status: string }>(
      `SELECT status FROM public.bookings WHERE id = $1`,
      [bookingId],
    );
    expect(bookingRow.rows[0]!.status).toBe("checked_in");

    // 3. Place one kitchen food order & one room_service waiter call on Room 101
    const r101Detail = await env.pg.query<{ qr_session_version: number }>(
      `SELECT qr_session_version FROM public.rooms WHERE id = $1`,
      [env.hotelA.rooms.r101.id],
    );
    const v1 = r101Detail.rows[0]!.qr_session_version;

    const food = await env.anon.rpc("handle_qr_action", {
      p_qr_token: env.hotelA.rooms.r101.qrToken,
      p_qr_session_version: v1,
      p_action_type: "food_order",
      p_guest_name: "Priya Booking",
      p_guest_phone_e164: "+919811112233",
      p_delivery_mode: "live",
      p_items: [{ menu_item_id: env.hotelA.menu.chaiId, quantity: 2 }],
      p_idempotency_key: randomUUID(),
    });
    expect(food.error).toBeNull();
    const kitchenOrderId: string = food.data.order_id;

    const rmSvc = await env.anon.rpc("handle_qr_action", {
      p_qr_token: env.hotelA.rooms.r101.qrToken,
      p_qr_session_version: v1,
      p_action_type: "waiter_call",
      p_guest_name: "Priya Booking",
      p_guest_phone_e164: "+919811112233",
      p_delivery_mode: "live",
      p_note: "Extra blanket",
      p_idempotency_key: randomUUID(),
    });
    expect(rmSvc.error).toBeNull();
    const rmSvcOrderId: string = rmSvc.data.order_id;

    // Kitchen CANNOT update room_service order
    const blockedRm = await env.kitchenA.client.rpc("update_order_status", {
      p_hotel_id: env.hotelA.hotelId,
      p_order_id: rmSvcOrderId,
      p_new_status: "preparing",
    });
    expect(blockedRm.error?.code).toBe("42501");

    // 4. Mid-stay room shift 101 -> 102 moves in-flight orders & sets moved_from_room_label
    const shift = await env.frontDeskA.client.rpc("shift_room", {
      p_hotel_id: env.hotelA.hotelId,
      p_stay_id: stayId,
      p_to_room_id: env.hotelA.rooms.r102.id,
      p_reason: "Geyser maintenance",
    });
    expect(shift.error).toBeNull();
    expect(shift.data.moved_orders_count).toBe(2);

    const r101After = await env.pg.query<{ status: string }>(
      `SELECT status FROM public.rooms WHERE id = $1`,
      [env.hotelA.rooms.r101.id],
    );
    expect(r101After.rows[0]!.status).toBe("vacant");

    // Kitchen KDS sees moved_from_room_label = "101" and room_label = "102"
    const kds = await env.kitchenA.client.rpc("get_role_home_payload", {
      p_hotel_id: env.hotelA.hotelId,
      p_requested_role: "kitchen",
    });
    expect(kds.error).toBeNull();
    const movedOrder = kds.data.live_orders.find(
      (o: { id: string }) => o.id === kitchenOrderId,
    );
    expect(movedOrder.room_label).toBe("102");
    expect(movedOrder.moved_from_room_label).toBe("101");

    // Room Operational Detail validates cleanly for Front Desk
    const opDetail = await env.frontDeskA.client.rpc(
      "get_room_operational_detail",
      {
        p_hotel_id: env.hotelA.hotelId,
        p_room_id: env.hotelA.rooms.r102.id,
      },
    );
    expect(opDetail.error).toBeNull();
    const parsedDetail = roomOperationalDetailSchema.parse(opDetail.data);
    expect(parsedDetail.active_stay?.id).toBe(stayId);
    expect(parsedDetail.room_orders.length).toBe(2);
    expect("alerts" in opDetail.data).toBe(false);

    // 5. Kitchen advances kitchen order new -> preparing -> ready -> delivered
    for (const nextStatus of ["preparing", "ready", "delivered"] as const) {
      const adv = await env.kitchenA.client.rpc("update_order_status", {
        p_hotel_id: env.hotelA.hotelId,
        p_order_id: kitchenOrderId,
        p_new_status: nextStatus,
      });
      expect(adv.error).toBeNull();
      expect(adv.data.status).toBe(nextStatus);
    }

    // Cannot mark occupied room vacant via set_room_status
    const blockedStatus = await env.frontDeskA.client.rpc("set_room_status", {
      p_hotel_id: env.hotelA.hotelId,
      p_room_id: env.hotelA.rooms.r102.id,
      p_status: "vacant",
    });
    expect(blockedStatus.error?.message).toContain("ROOM_HAS_ACTIVE_STAY");

    // 6. Checkout returns Return Code & sets room cleaning
    const co = await env.frontDeskA.client.rpc("checkout_stay", {
      p_hotel_id: env.hotelA.hotelId,
      p_stay_id: stayId,
      p_next_room_status: "cleaning",
    });
    expect(co.error).toBeNull();
    expect(co.data.return_code).toMatch(/^SARAI-/);

    // Can mark cleaning room vacant now
    const toVacant = await env.frontDeskA.client.rpc("set_room_status", {
      p_hotel_id: env.hotelA.hotelId,
      p_room_id: env.hotelA.rooms.r102.id,
      p_status: "vacant",
    });
    expect(toVacant.error).toBeNull();
    expect(toVacant.data.status).toBe("vacant");
  });

  it("T2-06: sync_offline_mutations isolates rejected items, computes Postgres is_backfilled, and deduplicates replays", async () => {
    const checkinUuid = randomUUID();
    const badShiftUuid = randomUUID();
    const nightLockUuid = randomUUID();
    const tenMinAgo = new Date(Date.now() - 10 * 60_000).toISOString();

    const syncRes = await env.frontDeskA.client.rpc("sync_offline_mutations", {
      p_hotel_id: env.hotelA.hotelId,
      p_mutations: [
        {
          type: "create_checkin",
          mutation_uuid: checkinUuid,
          client_recorded_at: tenMinAgo,
          payload: {
            room_id: env.hotelA.rooms.r103.id,
            guest_name: "Offline Guest",
            guest_phone_e164: "+919855556666",
            nightly_tariff: 2200,
            planned_checkout_date: tomorrowIstDate(),
            source: "walk_in",
            guest_count: 2,
            advance_paid: 500,
            advance_payment_mode: "cash",
          },
        },
        {
          type: "shift_room",
          mutation_uuid: badShiftUuid,
          client_recorded_at: new Date().toISOString(),
          payload: {
            stay_id: randomUUID(), // non-existent stay -> must be isolated & rejected
            to_room_id: env.hotelA.rooms.r101.id,
            reason: "Should fail gracefully",
          },
        },
        {
          type: "toggle_night_lock",
          mutation_uuid: nightLockUuid,
          client_recorded_at: new Date().toISOString(),
          payload: {
            accepting_live_orders: false,
          },
        },
      ],
    });

    expect(syncRes.error).toBeNull();
    const results = syncRes.data.results as Array<{
      mutation_uuid: string;
      status: string;
      is_backfilled?: boolean;
      replayed?: boolean;
    }>;
    expect(results).toHaveLength(3);
    expect(results[0]!.status).toBe("applied");
    expect(results[0]!.is_backfilled).toBe(true);
    expect(results[1]!.status).toBe("rejected");
    expect(results[2]!.status).toBe("applied"); // NOT blocked by rejected item 2!

    // Replay same checkinUuid -> idempotent replayed:true, zero duplicate stays
    const replay = await env.frontDeskA.client.rpc("sync_offline_mutations", {
      p_hotel_id: env.hotelA.hotelId,
      p_mutations: [
        {
          type: "create_checkin",
          mutation_uuid: checkinUuid,
          client_recorded_at: tenMinAgo,
          payload: {
            room_id: env.hotelA.rooms.r103.id,
            guest_name: "Offline Guest",
            guest_phone_e164: "+919855556666",
            nightly_tariff: 2200,
            planned_checkout_date: tomorrowIstDate(),
          },
        },
      ],
    });
    expect(replay.error).toBeNull();
    expect(replay.data.results[0].status).toBe("replayed");
    expect(replay.data.results[0].replayed).toBe(true);

    const stayCount = await env.pg.query<{ cnt: number }>(
      `SELECT COUNT(*)::int AS cnt FROM public.stays WHERE mutation_uuid = $1`,
      [checkinUuid],
    );
    expect(stayCount.rows[0]!.cnt).toBe(1);
  });
});
