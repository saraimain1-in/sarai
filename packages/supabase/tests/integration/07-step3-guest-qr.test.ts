import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { createTestEnv, tomorrowIstDate, type TestEnv } from "./helpers/test-env";

describe("07 — Step 3 Guest Wall QR RPCs, Night Lock Suppression, Order Tracker & 20m Late Nudge", () => {
  let env: TestEnv;

  beforeAll(async () => {
    env = await createTestEnv();
  });

  afterAll(async () => {
    await env.cleanup();
  });

  it("T3-01: resolve_qr_readonly caps morning_slots by checkout_cutoff_time, omits wifi_password/tariffs, returns active post-order sponsor, and fires 0 alerts on vacant rooms", async () => {
    // Default cutoff 11:00 -> all 4 slots
    const resDefault = await env.anon.rpc("resolve_qr_readonly", {
      p_short_code: env.hotelA.rooms.r101.shortCode,
    });
    expect(resDefault.error).toBeNull();
    expect(resDefault.data.checkout_cutoff_time).toBe("11:00");
    expect(resDefault.data.morning_slots).toEqual([
      "07:30-08:00",
      "08:00-08:30",
      "08:30-09:00",
      "09:00-09:30",
    ]);
    expect("wifi_password" in resDefault.data).toBe(false);
    expect("status" in resDefault.data).toBe(false);
    expect("floor_rate_off_season" in resDefault.data).toBe(false);
    expect(resDefault.data.post_order_sponsor).toBeNull();

    // Custom cutoff 09:00 -> caps out 09:00-09:30
    await env.pg.query(
      `UPDATE public.hotels SET checkout_cutoff_time = '09:00:00' WHERE id = $1`,
      [env.hotelA.hotelId],
    );
    const resNine = await env.anon.rpc("resolve_qr_readonly", {
      p_short_code: env.hotelA.rooms.r101.shortCode,
    });
    expect(resNine.error).toBeNull();
    expect(resNine.data.morning_slots).toEqual([
      "07:30-08:00",
      "08:00-08:30",
      "08:30-09:00",
    ]);

    // Early cutoff 07:00 -> empty morning_slots array
    await env.pg.query(
      `UPDATE public.hotels SET checkout_cutoff_time = '07:00:00' WHERE id = $1`,
      [env.hotelA.hotelId],
    );
    const resSeven = await env.anon.rpc("resolve_qr_readonly", {
      p_short_code: env.hotelA.rooms.r101.shortCode,
    });
    expect(resSeven.error).toBeNull();
    expect(resSeven.data.morning_slots).toEqual([]);

    // Restore cutoff 11:00 and insert active guest_post_order campaign
    await env.pg.query(
      `UPDATE public.hotels SET checkout_cutoff_time = '11:00:00' WHERE id = $1`,
      [env.hotelA.hotelId],
    );
    const campaignRes = await env.pg.query<{ id: string }>(
      `INSERT INTO public.sponsor_campaigns (
         corridor_zone, placement, headline, body, cta_label, cta_url, is_active
       ) VALUES ($1, 'guest_post_order', 'Local Cafe Dhanaulti', 'Hot momos 5 min away', 'Visit', 'https://example.com/cafe', true)
       RETURNING id`,
      [`dhanaulti-test-${env.hotelA.hotelId.slice(0, 8)}`],
    );
    // Match hotelA corridor_zone
    await env.pg.query(
      `UPDATE public.sponsor_campaigns
       SET corridor_zone = (SELECT corridor_zone FROM public.hotels WHERE id = $1)
       WHERE id = $2`,
      [env.hotelA.hotelId, campaignRes.rows[0]!.id],
    );

    const resWithSponsor = await env.anon.rpc("resolve_qr_readonly", {
      p_short_code: env.hotelA.rooms.r101.shortCode,
    });
    expect(resWithSponsor.error).toBeNull();
    expect(resWithSponsor.data.post_order_sponsor?.headline).toBe("Local Cafe Dhanaulti");

    // Clean up campaign so other tests see null sponsor
    await env.pg.query(`DELETE FROM public.sponsor_campaigns WHERE id = $1`, [
      campaignRes.rows[0]!.id,
    ]);

    // Still 0 alerts and 0 nudges on vacant room 101
    const alerts = await env.pg.query(
      `SELECT COUNT(*)::int AS cnt FROM public.alerts WHERE hotel_id = $1 AND room_id = $2`,
      [env.hotelA.hotelId, env.hotelA.rooms.r101.id],
    );
    const nudges = await env.pg.query(
      `SELECT COUNT(*)::int AS cnt FROM public.desk_nudges WHERE hotel_id = $1 AND room_id = $2`,
      [env.hotelA.hotelId, env.hotelA.rooms.r101.id],
    );
    expect(alerts.rows[0].cnt).toBe(0);
    expect(nudges.rows[0].cnt).toBe(0);
  });

  it("T3-02: handle_qr_action rejects out-of-stock & past-cutoff slots, suppresses live outbox rows for morning_scheduled, and still triggers vacant-room tripwire", async () => {
    // Mark paratha out of stock temporarily
    await env.pg.query(`UPDATE public.menu_items SET is_available = false WHERE id = $1`, [
      env.hotelA.menu.parathaId,
    ]);
    const oosRes = await env.anon.rpc("handle_qr_action", {
      p_qr_token: env.hotelA.rooms.r101.qrToken,
      p_qr_session_version: 1,
      p_action_type: "food_order",
      p_guest_name: "OOS Guest",
      p_guest_phone_e164: "+919866660001",
      p_delivery_mode: "live",
      p_items: [{ menu_item_id: env.hotelA.menu.parathaId, quantity: 1 }],
      p_idempotency_key: randomUUID(),
    });
    expect(oosRes.error?.message).toContain("MENU_ITEM_OUT_OF_STOCK");

    await env.pg.query(`UPDATE public.menu_items SET is_available = true WHERE id = $1`, [
      env.hotelA.menu.parathaId,
    ]);

    // Set Night Lock + cutoff 08:30 -> reject 09:00-09:30 slot
    await env.pg.query(
      `UPDATE public.hotels SET accepting_live_orders = false, checkout_cutoff_time = '08:30:00' WHERE id = $1`,
      [env.hotelA.hotelId],
    );
    const badSlot = await env.anon.rpc("handle_qr_action", {
      p_qr_token: env.hotelA.rooms.r101.qrToken,
      p_qr_session_version: 1,
      p_action_type: "food_order",
      p_guest_name: "Night Guest",
      p_guest_phone_e164: "+919866660002",
      p_delivery_mode: "morning_scheduled",
      p_scheduled_slot: "09:00-09:30",
      p_items: [{ menu_item_id: env.hotelA.menu.chaiId, quantity: 1 }],
      p_idempotency_key: randomUUID(),
    });
    expect(badSlot.error?.message).toContain("SLOT_AFTER_CHECKOUT_CUTOFF");

    // Valid morning pre-order on vacant room 101 -> 0 live fcm_desk/fcm_kitchen outbox rows,
    // BUT STILL triggers vacant-room pending_grace alert + desk_nudge
    const morningRes = await env.anon.rpc("handle_qr_action", {
      p_qr_token: env.hotelA.rooms.r101.qrToken,
      p_qr_session_version: 1,
      p_action_type: "food_order",
      p_guest_name: "Night Guest",
      p_guest_phone_e164: "+919866660002",
      p_delivery_mode: "morning_scheduled",
      p_scheduled_slot: "08:00-08:30",
      p_items: [{ menu_item_id: env.hotelA.menu.chaiId, quantity: 2 }],
      p_note: "Sugar separate",
      p_idempotency_key: randomUUID(),
    });
    expect(morningRes.error).toBeNull();
    expect(morningRes.data.delivery_mode).toBe("morning_scheduled");

    // Live kitchen/desk siren outbox MUST stay 0 for morning_scheduled
    const liveOutbox = await env.pg.query(
      `SELECT COUNT(*)::int AS cnt FROM public.notification_outbox
       WHERE order_id = $1 AND channel IN ('fcm_desk', 'fcm_kitchen')`,
      [morningRes.data.order_id],
    );
    expect(liveOutbox.rows[0].cnt).toBe(0);

    // Vacant-room order emits its OWN open Crimson alert with order_id + owner fan-out
    const orderAlert = await env.pg.query(
      `SELECT id, order_id, status, severity FROM public.alerts
       WHERE room_id = $1 AND order_id = $2 AND alert_type = 'unregistered_qr_activity'`,
      [env.hotelA.rooms.r101.id, morningRes.data.order_id],
    );
    expect(orderAlert.rows.length).toBe(1);
    expect(orderAlert.rows[0].status).toBe("open");
    expect(orderAlert.rows[0].severity).toBe("crimson");

    const deskNudge = await env.pg.query(
      `SELECT COUNT(*)::int AS cnt FROM public.desk_nudges
       WHERE room_id = $1 AND nudge_type = 'vacant_qr_checkin' AND is_resolved = false`,
      [env.hotelA.rooms.r101.id],
    );
    expect(deskNudge.rows[0].cnt).toBe(1);

    // Restore live orders & cutoff
    await env.pg.query(
      `UPDATE public.hotels SET accepting_live_orders = true, checkout_cutoff_time = '11:00:00' WHERE id = $1`,
      [env.hotelA.hotelId],
    );
  });

  it("T3-03 & T3-04: idempotent order replay, get_guest_order_status lifecycle/scoping, and STALE_QR_SESSION after checkout/shift", async () => {
    // Check in room 102 and room 103
    const ci102 = await env.frontDeskA.client.rpc("create_checkin", {
      p_hotel_id: env.hotelA.hotelId,
      p_room_id: env.hotelA.rooms.r102.id,
      p_guest_name: "Meera R102",
      p_guest_phone_e164: "+919866660010",
      p_nightly_tariff: 2000,
      p_planned_checkout_date: tomorrowIstDate(),
      p_mutation_uuid: randomUUID(),
    });
    expect(ci102.error).toBeNull();
    const stay102Id: string = ci102.data.stay_id;

    // Place order on 102 with idempotency key
    const idemKey = randomUUID();
    const o1 = await env.anon.rpc("handle_qr_action", {
      p_qr_token: env.hotelA.rooms.r102.qrToken,
      p_qr_session_version: 1,
      p_action_type: "food_order",
      p_guest_name: "Meera R102",
      p_guest_phone_e164: "+919866660010",
      p_delivery_mode: "live",
      p_items: [{ menu_item_id: env.hotelA.menu.chaiId, quantity: 1 }],
      p_idempotency_key: idemKey,
    });
    expect(o1.error).toBeNull();
    const order102Id: string = o1.data.order_id;

    // Replay same idempotency_key
    const o1Dup = await env.anon.rpc("handle_qr_action", {
      p_qr_token: env.hotelA.rooms.r102.qrToken,
      p_qr_session_version: 1,
      p_action_type: "food_order",
      p_guest_name: "Meera R102",
      p_guest_phone_e164: "+919866660010",
      p_delivery_mode: "live",
      p_items: [{ menu_item_id: env.hotelA.menu.chaiId, quantity: 1 }],
      p_idempotency_key: idemKey,
    });
    expect(o1Dup.error).toBeNull();
    expect(o1Dup.data.replayed).toBe(true);
    expect(o1Dup.data.order_id).toBe(order102Id);

    // Place a separate order in room 101 to verify room scoping
    const oOther = await env.pg.query<{ id: string }>(
      `SELECT id FROM public.orders WHERE room_id = $1 LIMIT 1`,
      [env.hotelA.rooms.r101.id],
    );
    const foreignOrderId = oOther.rows[0]!.id;

    // Transition order102 new -> preparing -> delivered
    const stNew = await env.anon.rpc("get_guest_order_status", {
      p_qr_token: env.hotelA.rooms.r102.qrToken,
      p_qr_session_version: 1,
      p_order_ids: [order102Id, foreignOrderId],
    });
    expect(stNew.error).toBeNull();
    expect(stNew.data.orders.length).toBe(1); // foreign room order excluded!
    expect(stNew.data.orders[0].id).toBe(order102Id);
    expect(stNew.data.orders[0].status).toBe("new");

    const prepRes = await env.kitchenA.client.rpc("update_order_status", {
      p_hotel_id: env.hotelA.hotelId,
      p_order_id: order102Id,
      p_new_status: "preparing",
    });
    expect(prepRes.error).toBeNull();
    const stPrep = await env.anon.rpc("get_guest_order_status", {
      p_qr_token: env.hotelA.rooms.r102.qrToken,
      p_qr_session_version: 1,
      p_order_ids: [order102Id],
    });
    expect(stPrep.data.orders[0].status).toBe("preparing");

    // Shift 102 -> 103: stale session on 102 must reject without creating alerts
    const alertsBefore = await env.pg.query(
      `SELECT COUNT(*)::int AS cnt FROM public.alerts WHERE hotel_id = $1`,
      [env.hotelA.hotelId],
    );
    const shift = await env.frontDeskA.client.rpc("shift_room", {
      p_hotel_id: env.hotelA.hotelId,
      p_stay_id: stay102Id,
      p_to_room_id: env.hotelA.rooms.r103.id,
      p_reason: "Geyser check",
    });
    expect(shift.error).toBeNull();

    const staleStatus = await env.anon.rpc("get_guest_order_status", {
      p_qr_token: env.hotelA.rooms.r102.qrToken,
      p_qr_session_version: 1,
      p_order_ids: [order102Id],
    });
    expect(staleStatus.error?.message).toContain("STALE_QR_SESSION");

    const alertsAfter = await env.pg.query(
      `SELECT COUNT(*)::int AS cnt FROM public.alerts WHERE hotel_id = $1`,
      [env.hotelA.hotelId],
    );
    expect(alertsAfter.rows[0].cnt).toBe(alertsBefore.rows[0].cnt);
  });

  it("T3-05: nudge_guest_order enforces 20m unlock, increments nudge_count + inserts desk_nudges/outbox, and enforces 10m cooldown", async () => {
    // Get the moved order now attached to room 103 (qr_session_version = 2)
    const ordRes = await env.pg.query<{ id: string }>(
      `SELECT id FROM public.orders WHERE room_id = $1 LIMIT 1`,
      [env.hotelA.rooms.r103.id],
    );
    const orderId = ordRes.rows[0]!.id;

    // Too early (< 20 min)
    const early = await env.anon.rpc("nudge_guest_order", {
      p_qr_token: env.hotelA.rooms.r103.qrToken,
      p_qr_session_version: 2,
      p_order_id: orderId,
    });
    expect(early.error?.message).toContain("NUDGE_TOO_EARLY");

    // Backdate created_at by 25 minutes
    await env.pg.query(
      `UPDATE public.orders SET created_at = now() - interval '25 minutes' WHERE id = $1`,
      [orderId],
    );

    const statusReady = await env.anon.rpc("get_guest_order_status", {
      p_qr_token: env.hotelA.rooms.r103.qrToken,
      p_qr_session_version: 2,
      p_order_ids: [orderId],
    });
    expect(statusReady.data.orders[0].can_nudge).toBe(true);

    const nudge1 = await env.anon.rpc("nudge_guest_order", {
      p_qr_token: env.hotelA.rooms.r103.qrToken,
      p_qr_session_version: 2,
      p_order_id: orderId,
    });
    expect(nudge1.error).toBeNull();
    expect(nudge1.data.nudge_count).toBe(1);

    const nudgeRows = await env.pg.query(
      `SELECT nudge_type FROM public.desk_nudges WHERE order_id = $1`,
      [orderId],
    );
    expect(nudgeRows.rows.length).toBe(1);
    expect(nudgeRows.rows[0].nudge_type).toBe("order_late_nudge");

    const outboxRows = await env.pg.query(
      `SELECT channel, payload->>'type' AS kind FROM public.notification_outbox
       WHERE order_id = $1 AND payload->>'type' = 'guest_order_nudge'`,
      [orderId],
    );
    expect(outboxRows.rows.length).toBe(1);
    expect(outboxRows.rows[0].channel).toBe("fcm_desk");

    // Immediate second nudge blocked by 10m cooldown
    const cooldown = await env.anon.rpc("nudge_guest_order", {
      p_qr_token: env.hotelA.rooms.r103.qrToken,
      p_qr_session_version: 2,
      p_order_id: orderId,
    });
    expect(cooldown.error?.message).toContain("NUDGE_COOLDOWN_ACTIVE");
  });

  it("T3-06: DPDP consent stores NULL raw_phone_e164 when unchecked and persists phone when explicitly opted in", async () => {
    const noOptPhone = "+919866660091";
    const yesOptPhone = "+919866660092";

    await env.anon.rpc("handle_qr_action", {
      p_qr_token: env.hotelA.rooms.r103.qrToken,
      p_qr_session_version: 2,
      p_action_type: "wifi_unlock",
      p_guest_name: "Private Guest",
      p_guest_phone_e164: noOptPhone,
      p_sarai_marketing_opt_in: false,
    });

    await env.anon.rpc("handle_qr_action", {
      p_qr_token: env.hotelA.rooms.r103.qrToken,
      p_qr_session_version: 2,
      p_action_type: "wifi_unlock",
      p_guest_name: "Opted Guest",
      p_guest_phone_e164: yesOptPhone,
      p_sarai_marketing_opt_in: true,
    });

    const noOpt = await env.pg.query(
      `SELECT sarai_marketing_opt_in, raw_phone_e164 FROM public.platform_guests WHERE guest_name = 'Private Guest'`,
    );
    expect(noOpt.rows.length).toBe(1);
    expect(noOpt.rows[0].sarai_marketing_opt_in).toBe(false);
    expect(noOpt.rows[0].raw_phone_e164).toBeNull();

    const yesOpt = await env.pg.query(
      `SELECT sarai_marketing_opt_in, raw_phone_e164 FROM public.platform_guests WHERE guest_name = 'Opted Guest'`,
    );
    expect(yesOpt.rows.length).toBe(1);
    expect(yesOpt.rows[0].sarai_marketing_opt_in).toBe(true);
    expect(yesOpt.rows[0].raw_phone_e164).toBe(yesOptPhone);

    // Cleanup platform_guests created by test
    await env.pg.query(
      `DELETE FROM public.platform_guests WHERE guest_name IN ('Private Guest', 'Opted Guest')`,
    );
  });
});
