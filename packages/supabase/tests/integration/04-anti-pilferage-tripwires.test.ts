import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { createTestEnv, todayIstDate, tomorrowIstDate, type TestEnv } from "./helpers/test-env";

describe("04 — Anti-Pilferage Tripwires, Wi-Fi Split, Grace Window, No-Scan Overstay & Offline Sync", () => {
  let env: TestEnv;

  beforeAll(async () => {
    env = await createTestEnv();
  });

  afterAll(async () => {
    await env.cleanup();
  });

  it("read-only QR scan returns menu without wifi_password and fires ZERO alerts/nudges on vacant room", async () => {
    const res = await env.anon.rpc("resolve_qr_readonly", {
      p_short_code: env.hotelA.rooms.r101.shortCode,
    });
    expect(res.error).toBeNull();
    expect(res.data.room_label).toBe("101");
    expect("wifi_password" in res.data).toBe(false);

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

  it("wifi_unlock creates ZERO orders, tracks on qr_sessions, and STILL triggers vacant-room pending_grace tripwire", async () => {
    const wifiRes = await env.anon.rpc("handle_qr_action", {
      p_qr_token: env.hotelA.rooms.r101.qrToken,
      p_qr_session_version: 1,
      p_action_type: "wifi_unlock",
      p_guest_name: "Walk-in WiFi Guest",
      p_guest_phone_e164: "+919811112222",
    });
    expect(wifiRes.error).toBeNull();
    expect(wifiRes.data.wifi_password).toBe("snowy-peaks-2026");

    const orders = await env.pg.query(
      `SELECT COUNT(*)::int AS cnt FROM public.orders WHERE room_id = $1`,
      [env.hotelA.rooms.r101.id],
    );
    expect(orders.rows[0].cnt).toBe(0);

    const sessions = await env.pg.query(
      `SELECT wifi_unlock_count FROM public.qr_sessions WHERE room_id = $1`,
      [env.hotelA.rooms.r101.id],
    );
    expect(sessions.rows[0].wifi_unlock_count).toBe(1);

    const alerts = await env.pg.query(
      `SELECT id, status, severity, action_count FROM public.alerts WHERE room_id = $1 AND alert_type = 'unregistered_qr_activity'`,
      [env.hotelA.rooms.r101.id],
    );
    expect(alerts.rows.length).toBe(1);
    expect(alerts.rows[0].status).toBe("pending_grace");
    expect(alerts.rows[0].action_count).toBe(1);

    // Zero Owner outbox rows yet during grace window
    const outbox = await env.pg.query(
      `SELECT COUNT(*)::int AS cnt FROM public.notification_outbox WHERE alert_id = $1`,
      [alerts.rows[0].id],
    );
    expect(outbox.rows[0].cnt).toBe(0);
  });

  it("deduplicates wifi_unlocks, emits separate Crimson alerts for every vacant-room order/waiter call, enforces idempotency_key, splits department outbox, and clears grace alert + desk_nudges on check-in", async () => {
    // Repeat wifi_unlock on vacant room 101 deduplicates into the SAME single pending_grace alert (action_count = 2)
    await env.anon.rpc("handle_qr_action", {
      p_qr_token: env.hotelA.rooms.r101.qrToken,
      p_qr_session_version: 1,
      p_action_type: "wifi_unlock",
      p_guest_name: "Walk-in WiFi Guest",
      p_guest_phone_e164: "+919811112222",
    });

    const wifiOnly = await env.pg.query(
      `SELECT id, action_count, status FROM public.alerts
       WHERE room_id = $1 AND alert_type = 'unregistered_qr_activity' AND order_id IS NULL`,
      [env.hotelA.rooms.r101.id],
    );
    expect(wifiOnly.rows.length).toBe(1);
    expect(wifiOnly.rows[0].status).toBe("pending_grace");
    expect(wifiOnly.rows[0].action_count).toBe(2);

    const foodKey = randomUUID();
    const firstFood = await env.anon.rpc("handle_qr_action", {
      p_qr_token: env.hotelA.rooms.r101.qrToken,
      p_qr_session_version: 1,
      p_action_type: "food_order",
      p_guest_name: "Walk-in WiFi Guest",
      p_guest_phone_e164: "+919811112222",
      p_delivery_mode: "live",
      p_items: [{ menu_item_id: env.hotelA.menu.chaiId, quantity: 2 }],
      p_idempotency_key: foodKey,
    });
    expect(firstFood.error).toBeNull();
    expect(firstFood.data.department).toBe("kitchen");
    expect(firstFood.data.total_amount).toBe(80);

    // Retry with identical idempotency_key -> replayed, no duplicate order or duplicate alert
    const dupFood = await env.anon.rpc("handle_qr_action", {
      p_qr_token: env.hotelA.rooms.r101.qrToken,
      p_qr_session_version: 1,
      p_action_type: "food_order",
      p_guest_name: "Walk-in WiFi Guest",
      p_guest_phone_e164: "+919811112222",
      p_delivery_mode: "live",
      p_items: [{ menu_item_id: env.hotelA.menu.chaiId, quantity: 2 }],
      p_idempotency_key: foodKey,
    });
    expect(dupFood.error).toBeNull();
    expect(dupFood.data.replayed).toBe(true);
    expect(dupFood.data.order_id).toBe(firstFood.data.order_id);

    // Room-service request -> fcm_desk ONLY (zero fcm_kitchen)
    const rsRes = await env.anon.rpc("handle_qr_action", {
      p_qr_token: env.hotelA.rooms.r101.qrToken,
      p_qr_session_version: 1,
      p_action_type: "room_service_request",
      p_guest_name: "Walk-in WiFi Guest",
      p_guest_phone_e164: "+919811112222",
      p_delivery_mode: "live",
      p_items: [{ menu_item_id: env.hotelA.menu.quiltId, quantity: 1 }],
      p_idempotency_key: randomUUID(),
    });
    expect(rsRes.error).toBeNull();
    expect(rsRes.data.department).toBe("room_service");

    const rsOutbox = await env.pg.query<{ channel: string }>(
      `SELECT channel FROM public.notification_outbox WHERE order_id = $1 AND channel IN ('fcm_desk', 'fcm_kitchen')`,
      [rsRes.data.order_id],
    );
    expect(rsOutbox.rows.map((r) => r.channel)).toEqual(["fcm_desk"]);

    const kitOutbox = await env.pg.query<{ channel: string }>(
      `SELECT channel FROM public.notification_outbox WHERE order_id = $1 AND channel IN ('fcm_desk', 'fcm_kitchen')`,
      [firstFood.data.order_id],
    );
    expect(kitOutbox.rows.map((r) => r.channel).sort()).toEqual(["fcm_desk", "fcm_kitchen"]);

    // Waiter call also emits its own separate Crimson alert
    const waiterRes = await env.anon.rpc("handle_qr_action", {
      p_qr_token: env.hotelA.rooms.r101.qrToken,
      p_qr_session_version: 1,
      p_action_type: "waiter_call",
      p_guest_name: "Walk-in WiFi Guest",
      p_guest_phone_e164: "+919811112222",
      p_delivery_mode: "live",
      p_idempotency_key: randomUUID(),
    });
    expect(waiterRes.error).toBeNull();

    // Separate Crimson alerts exist for food, room_service, and waiter_call (3 alerts) + 1 Wi-Fi grace alert
    const orderAlerts = await env.pg.query(
      `SELECT id, order_id, status, severity FROM public.alerts
       WHERE room_id = $1 AND alert_type = 'unregistered_qr_activity' AND order_id IS NOT NULL`,
      [env.hotelA.rooms.r101.id],
    );
    expect(orderAlerts.rows.length).toBe(3);
    for (const row of orderAlerts.rows) {
      expect(row.status).toBe("open");
      expect(row.severity).toBe("crimson");
      // Owner A1 (fcm+tg) + Owner A2 (fcm) = 3 owner outbox rows per order alert
      const ownerPush = await env.pg.query(
        `SELECT COUNT(*)::int AS cnt FROM public.notification_outbox
         WHERE alert_id = $1 AND channel IN ('fcm_owner', 'telegram_owner')`,
        [row.id],
      );
      expect(ownerPush.rows[0].cnt).toBe(3);
    }

    // Check in within 10-min grace window -> resolves Wi-Fi grace alert quietly as info, links orders, and resolves desk_nudge
    const checkin = await env.frontDeskA.client.rpc("create_checkin", {
      p_hotel_id: env.hotelA.hotelId,
      p_room_id: env.hotelA.rooms.r101.id,
      p_guest_name: "Walk-in WiFi Guest",
      p_guest_phone_e164: "+919811112222",
      p_nightly_tariff: 2000,
      p_planned_checkout_date: tomorrowIstDate(),
      p_mutation_uuid: randomUUID(),
    });
    expect(checkin.error).toBeNull();
    expect(checkin.data.resolved_grace_alerts).toBe(1);
    expect(checkin.data.linked_orders).toBe(3);

    const resolved = await env.pg.query(
      `SELECT status, severity FROM public.alerts
       WHERE room_id = $1 AND alert_type = 'unregistered_qr_activity' AND order_id IS NULL`,
      [env.hotelA.rooms.r101.id],
    );
    expect(resolved.rows[0].status).toBe("resolved_auto");
    expect(resolved.rows[0].severity).toBe("info");

    const openNudges = await env.pg.query(
      `SELECT COUNT(*)::int AS cnt FROM public.desk_nudges
       WHERE room_id = $1 AND nudge_type = 'vacant_qr_checkin' AND is_resolved = false`,
      [env.hotelA.rooms.r101.id],
    );
    expect(openNudges.rows[0].cnt).toBe(0);
  });

  it("escalates expired grace-window alert to Crimson + Owner fan-out, and supports 1-tap False Alarm Whitelist", async () => {
    const roguePhone = "+919833334444";
    await env.anon.rpc("handle_qr_action", {
      p_qr_token: env.hotelA.rooms.r102.qrToken,
      p_qr_session_version: 1,
      p_action_type: "wifi_unlock",
      p_guest_name: "Unregistered Guest",
      p_guest_phone_e164: roguePhone,
    });

    // Expire grace window & run escalator
    await env.pg.query(
      `UPDATE public.alerts SET grace_expires_at = now() - interval '1 minute'
       WHERE room_id = $1 AND status = 'pending_grace'`,
      [env.hotelA.rooms.r102.id],
    );
    const esc = await env.service.rpc("escalate_expired_grace_alerts");
    expect(esc.error).toBeNull();
    expect(esc.data.escalated_grace).toBeGreaterThanOrEqual(1);

    const escalated = await env.pg.query(
      `SELECT id, status, severity FROM public.alerts
       WHERE room_id = $1 AND alert_type = 'unregistered_qr_activity'`,
      [env.hotelA.rooms.r102.id],
    );
    expect(escalated.rows[0].status).toBe("open");
    expect(escalated.rows[0].severity).toBe("crimson");

    // Verify multi-owner outbox fan-out was generated
    const outbox = await env.pg.query(
      `SELECT COUNT(*)::int AS cnt FROM public.notification_outbox WHERE alert_id = $1`,
      [escalated.rows[0].id],
    );
    expect(outbox.rows[0].cnt).toBe(3); // Owner A1 (fcm+tg) + Owner A2 (fcm)

    // 1-tap False Alarm Whitelist by Owner
    const wl = await env.ownerA1.client.rpc("resolve_alert_whitelist_phone", {
      p_hotel_id: env.hotelA.hotelId,
      p_alert_id: escalated.rows[0].id,
    });
    expect(wl.error).toBeNull();

    // Repeat QR action from whitelisted phone generates ZERO new alerts
    await env.anon.rpc("handle_qr_action", {
      p_qr_token: env.hotelA.rooms.r102.qrToken,
      p_qr_session_version: 1,
      p_action_type: "wifi_unlock",
      p_guest_name: "Whitelisted Guest",
      p_guest_phone_e164: roguePhone,
    });
    const openAfter = await env.pg.query(
      `SELECT COUNT(*)::int AS cnt FROM public.alerts
       WHERE room_id = $1 AND status IN ('pending_grace', 'open')`,
      [env.hotelA.rooms.r102.id],
    );
    expect(openAfter.rows[0].cnt).toBe(0);
  });

  it("unconditionally auto-clears Front Desk vacant_qr_checkin nudge on check-in even after grace expiry", async () => {
    const latePhone = "+919833339999";
    // Use room 103 (vacant)
    const wifiRes = await env.anon.rpc("handle_qr_action", {
      p_qr_token: env.hotelA.rooms.r103.qrToken,
      p_qr_session_version: 1,
      p_action_type: "wifi_unlock",
      p_guest_name: "Late Check-in Guest",
      p_guest_phone_e164: latePhone,
    });
    expect(wifiRes.error).toBeNull();

    // Expire grace window & escalate alert to 'open' (so v_resolved_grace will be 0 on check-in)
    await env.pg.query(
      `UPDATE public.alerts SET grace_expires_at = now() - interval '2 minutes'
       WHERE room_id = $1 AND status = 'pending_grace'`,
      [env.hotelA.rooms.r103.id],
    );
    await env.service.rpc("escalate_expired_grace_alerts");

    const beforeCheckin = await env.pg.query(
      `SELECT COUNT(*)::int AS cnt FROM public.desk_nudges
       WHERE room_id = $1 AND nudge_type = 'vacant_qr_checkin' AND is_resolved = false`,
      [env.hotelA.rooms.r103.id],
    );
    expect(beforeCheckin.rows[0].cnt).toBe(1);

    const checkin = await env.frontDeskA.client.rpc("create_checkin", {
      p_hotel_id: env.hotelA.hotelId,
      p_room_id: env.hotelA.rooms.r103.id,
      p_guest_name: "Late Check-in Guest",
      p_guest_phone_e164: latePhone,
      p_nightly_tariff: 2000,
      p_planned_checkout_date: tomorrowIstDate(),
      p_mutation_uuid: randomUUID(),
    });
    expect(checkin.error).toBeNull();
    expect(checkin.data.resolved_grace_alerts).toBe(0);

    const afterCheckin = await env.pg.query(
      `SELECT COUNT(*)::int AS cnt FROM public.desk_nudges
       WHERE room_id = $1 AND nudge_type = 'vacant_qr_checkin' AND is_resolved = false`,
      [env.hotelA.rooms.r103.id],
    );
    expect(afterCheckin.rows[0].cnt).toBe(0);

    // Checkout room 103 back to vacant so subsequent tests have a clean room
    const co = await env.frontDeskA.client.rpc("checkout_stay", {
      p_hotel_id: env.hotelA.hotelId,
      p_stay_id: checkin.data.stay_id,
      p_next_room_status: "vacant",
      p_mutation_uuid: randomUUID(),
    });
    expect(co.error).toBeNull();
    // Reset room 103 qr_session_version to 1 for downstream test in this file
    await env.pg.query(
      `UPDATE public.rooms SET qr_session_version = 1 WHERE id = $1`,
      [env.hotelA.rooms.r103.id],
    );
  });

  it("handles seasonal floor rates, room shift & checkout STALE_QR_SESSION, <8h short stay, and same-day return-code block", async () => {
    // Switch Hotel A to peak_season (floor rate ₹3000)
    await env.pg.query(`UPDATE public.hotels SET active_season = 'peak_season' WHERE id = $1`, [
      env.hotelA.hotelId,
    ]);

    const checkin = await env.frontDeskA.client.rpc("create_checkin", {
      p_hotel_id: env.hotelA.hotelId,
      p_room_id: env.hotelA.rooms.r102.id,
      p_guest_name: "Shift Guest",
      p_guest_phone_e164: "+919844445555",
      p_nightly_tariff: 2500, // above off-season (1500) but below peak_season (3000)!
      p_planned_checkout_date: tomorrowIstDate(),
      p_mutation_uuid: randomUUID(),
    });
    expect(checkin.error).toBeNull();
    const stayId: string = checkin.data.stay_id;

    const floorAlert = await env.pg.query(
      `SELECT alert_type, severity FROM public.alerts WHERE stay_id = $1 AND alert_type = 'below_floor_tariff'`,
      [stayId],
    );
    expect(floorAlert.rows.length).toBe(1);
    expect(floorAlert.rows[0].severity).toBe("crimson");

    // Guarded financial amendment lowering tariff triggers crimson alert
    const amend = await env.frontDeskA.client.rpc("amend_stay_financials", {
      p_hotel_id: env.hotelA.hotelId,
      p_stay_id: stayId,
      p_new_nightly_tariff: 2200,
      p_reason: "Guest requested late discount",
    });
    expect(amend.error).toBeNull();
    expect(amend.data.reduced).toBe(true);
    const amendAlert = await env.pg.query(
      `SELECT COUNT(*)::int AS cnt FROM public.alerts WHERE stay_id = $1 AND alert_type = 'tariff_or_advance_reduced'`,
      [stayId],
    );
    expect(amendAlert.rows[0].cnt).toBe(1);

    // Room shift 102 -> 103 invalidates stale QR session version 1 on BOTH rooms
    const shift = await env.frontDeskA.client.rpc("shift_room", {
      p_hotel_id: env.hotelA.hotelId,
      p_stay_id: stayId,
      p_to_room_id: env.hotelA.rooms.r103.id,
      p_reason: "AC upgrade",
    });
    expect(shift.error).toBeNull();

    const staleFrom = await env.anon.rpc("handle_qr_action", {
      p_qr_token: env.hotelA.rooms.r102.qrToken,
      p_qr_session_version: 1,
      p_action_type: "wifi_unlock",
      p_guest_name: "Stale Tab",
      p_guest_phone_e164: "+919844445555",
    });
    expect(staleFrom.error?.message).toContain("STALE_QR_SESSION");

    const staleTo = await env.anon.rpc("handle_qr_action", {
      p_qr_token: env.hotelA.rooms.r103.qrToken,
      p_qr_session_version: 1,
      p_action_type: "wifi_unlock",
      p_guest_name: "Stale Tab",
      p_guest_phone_e164: "+919844445555",
    });
    expect(staleTo.error?.message).toContain("STALE_QR_SESSION");

    // Checkout immediately (<8h) triggers short_stay_under_8h & issues Return Code for today
    const co = await env.frontDeskA.client.rpc("checkout_stay", {
      p_hotel_id: env.hotelA.hotelId,
      p_stay_id: stayId,
      p_next_room_status: "vacant",
    });
    expect(co.error).toBeNull();
    const returnCode: string = co.data.return_code;
    const postCheckoutQrVersion: number = co.data.qr_session_version;

    // Post-checkout stale tab rejected
    const staleAfterCo = await env.anon.rpc("handle_qr_action", {
      p_qr_token: env.hotelA.rooms.r103.qrToken,
      p_qr_session_version: postCheckoutQrVersion - 1,
      p_action_type: "wifi_unlock",
      p_guest_name: "Departed Guest",
      p_guest_phone_e164: "+919844445555",
    });
    expect(staleAfterCo.error?.message).toContain("STALE_QR_SESSION");

    const shortAlert = await env.pg.query(
      `SELECT severity FROM public.alerts WHERE stay_id = $1 AND alert_type = 'short_stay_under_8h'`,
      [stayId],
    );
    expect(shortAlert.rows[0].severity).toBe("crimson");

    // Same-day return code redemption is BLOCKED
    const sameDay = await env.frontDeskA.client.rpc("create_checkin", {
      p_hotel_id: env.hotelA.hotelId,
      p_room_id: env.hotelA.rooms.r103.id,
      p_guest_name: "Same Day Abuser",
      p_guest_phone_e164: "+919844445555",
      p_nightly_tariff: 3000,
      p_planned_checkout_date: tomorrowIstDate(),
      p_return_code: returnCode,
      p_mutation_uuid: randomUUID(),
    });
    expect(sameDay.error?.message).toContain("SAME_DAY_RETURN_CODE_BLOCKED");

    // Backdate issued_on_date to yesterday -> redemption succeeds ONCE, second reuse blocked
    await env.pg.query(
      `UPDATE public.return_codes SET issued_on_date = issued_on_date - 1 WHERE code = $1`,
      [returnCode],
    );
    const nextDay = await env.frontDeskA.client.rpc("create_checkin", {
      p_hotel_id: env.hotelA.hotelId,
      p_room_id: env.hotelA.rooms.r103.id,
      p_guest_name: "Returning Guest",
      p_guest_phone_e164: "+919844445555",
      p_nightly_tariff: 3000,
      p_planned_checkout_date: tomorrowIstDate(),
      p_return_code: returnCode,
      p_mutation_uuid: randomUUID(),
    });
    expect(nextDay.error).toBeNull();

    const reuse = await env.frontDeskA.client.rpc("create_checkin", {
      p_hotel_id: env.hotelA.hotelId,
      p_room_id: env.hotelA.rooms.r102.id,
      p_guest_name: "Second Abuse",
      p_guest_phone_e164: "+919844445555",
      p_nightly_tariff: 3000,
      p_planned_checkout_date: tomorrowIstDate(),
      p_return_code: returnCode,
      p_mutation_uuid: randomUUID(),
    });
    expect(reuse.error?.message).toContain("RETURN_CODE_ALREADY_REDEEMED");

    // Clean up room 103 stay for subsequent tests
    await env.frontDeskA.client.rpc("checkout_stay", {
      p_hotel_id: env.hotelA.hotelId,
      p_stay_id: nextDay.data.stay_id,
      p_next_room_status: "vacant",
    });
  });

  it("handles occupied phone mismatch (Amber -> Crimson overstay_or_resold_room) AND no-scan unresolved_overstay in pg_cron", async () => {
    // Check in room 102 with planned checkout tomorrow
    const ci = await env.frontDeskA.client.rpc("create_checkin", {
      p_hotel_id: env.hotelA.hotelId,
      p_room_id: env.hotelA.rooms.r102.id,
      p_guest_name: "Original Guest",
      p_guest_phone_e164: "+919855556666",
      p_nightly_tariff: 3000,
      p_planned_checkout_date: tomorrowIstDate(),
      p_mutation_uuid: randomUUID(),
    });
    expect(ci.error).toBeNull();
    const stayId: string = ci.data.stay_id;

    const qrVerRes = await env.pg.query<{ qr_session_version: number }>(
      `SELECT qr_session_version FROM public.rooms WHERE id = $1`,
      [env.hotelA.rooms.r102.id],
    );
    const ver = qrVerRes.rows[0]!.qr_session_version;

    // Different phone during active stay dates (companion/family) -> ZERO alerts
    await env.anon.rpc("handle_qr_action", {
      p_qr_token: env.hotelA.rooms.r102.qrToken,
      p_qr_session_version: ver,
      p_action_type: "wifi_unlock",
      p_guest_name: "Spouse Phone",
      p_guest_phone_e164: "+919855557777",
    });
    const mismatchAlerts = await env.pg.query(
      `SELECT id FROM public.alerts WHERE stay_id = $1 AND alert_type = 'phone_mismatch_occupied'`,
      [stayId],
    );
    expect(mismatchAlerts.rows.length).toBe(0);

    // Push planned_checkout_date to yesterday -> QR mismatch escalates to Crimson overstay_or_resold_room
    await env.pg.query(
      `UPDATE public.stays SET planned_checkout_date = $1 WHERE id = $2`,
      ["2020-01-01", stayId],
    );
    await env.anon.rpc("handle_qr_action", {
      p_qr_token: env.hotelA.rooms.r102.qrToken,
      p_qr_session_version: ver,
      p_action_type: "wifi_unlock",
      p_guest_name: "Resold Guest",
      p_guest_phone_e164: "+919855558888",
    });
    const crimson = await env.pg.query(
      `SELECT severity FROM public.alerts WHERE stay_id = $1 AND alert_type = 'overstay_or_resold_room'`,
      [stayId],
    );
    expect(crimson.rows[0].severity).toBe("crimson");

    // Refinement 3: NO-SCAN unresolved_overstay via pg_cron escalator
    const esc = await env.service.rpc("escalate_expired_grace_alerts");
    expect(esc.error).toBeNull();
    expect(esc.data.overstay_nudges).toBeGreaterThanOrEqual(1);
    expect(esc.data.overstay_alerts).toBeGreaterThanOrEqual(1);

    const noScanNudge = await env.pg.query(
      `SELECT nudge_type FROM public.desk_nudges WHERE stay_id = $1 AND nudge_type = 'overstay_checkout_due'`,
      [stayId],
    );
    const noScanAlert = await env.pg.query(
      `SELECT severity FROM public.alerts WHERE stay_id = $1 AND alert_type = 'unresolved_overstay'`,
      [stayId],
    );
    expect(noScanNudge.rows.length).toBe(1);
    expect(noScanAlert.rows[0].severity).toBe("crimson");

    await env.frontDeskA.client.rpc("checkout_stay", {
      p_hotel_id: env.hotelA.hotelId,
      p_stay_id: stayId,
      p_next_room_status: "vacant",
    });
  });

  it("flags 3 consecutive >=12h zero-scan stays, >70% staff zero-scan ratio, room rename immutability, offline backfill, and Night Lock", async () => {
    // 1. Create a fresh room in Hotel A for clean zero-scan streak counting
    const r = await env.pg.query<{ id: string }>(
      `INSERT INTO public.rooms (hotel_id, label, grid_order, floor_rate_off_season, floor_rate_peak_season)
       VALUES ($1, '204', 4, 1500, 3000) RETURNING id`,
      [env.hotelA.hotelId],
    );
    const roomId = r.rows[0]!.id;
    const sc = `sc-${randomUUID().slice(0, 6)}`;
    const qr = await env.pg.query<{ qr_token: string }>(
      `INSERT INTO public.qr_shortlinks (short_code, hotel_id, room_id) VALUES ($1, $2, $3) RETURNING qr_token`,
      [sc, env.hotelA.hotelId, roomId],
    );
    const qrToken = qr.rows[0]!.qr_token;

    // 3 consecutive >=12h zero-scan stays
    for (let i = 0; i < 3; i++) {
      const ci = await env.frontDeskA.client.rpc("create_checkin", {
        p_hotel_id: env.hotelA.hotelId,
        p_room_id: roomId,
        p_guest_name: `Zero Scan ${i}`,
        p_guest_phone_e164: "+919866661111",
        p_nightly_tariff: 3000,
        p_planned_checkout_date: tomorrowIstDate(),
        p_mutation_uuid: randomUUID(),
      });
      await env.pg.query(
        `UPDATE public.stays SET checked_in_at = now() - interval '14 hours', had_qr_activity = false WHERE id = $1`,
        [ci.data.stay_id],
      );
      await env.frontDeskA.client.rpc("checkout_stay", {
        p_hotel_id: env.hotelA.hotelId,
        p_stay_id: ci.data.stay_id,
        p_next_room_status: "vacant",
      });
    }

    const streakAlert = await env.pg.query(
      `SELECT COUNT(*)::int AS cnt FROM public.alerts WHERE room_id = $1 AND alert_type = 'zero_scan_room_streak'`,
      [roomId],
    );
    expect(streakAlert.rows[0].cnt).toBeGreaterThanOrEqual(1);

    // 2 more zero-scan >=12h stays (total >=5) push staff zero-scan ratio > 70%
    for (let i = 0; i < 2; i++) {
      const ci = await env.frontDeskA.client.rpc("create_checkin", {
        p_hotel_id: env.hotelA.hotelId,
        p_room_id: roomId,
        p_guest_name: `Ratio ${i}`,
        p_guest_phone_e164: "+919866662222",
        p_nightly_tariff: 3000,
        p_planned_checkout_date: tomorrowIstDate(),
        p_mutation_uuid: randomUUID(),
      });
      await env.pg.query(
        `UPDATE public.stays SET checked_in_at = now() - interval '14 hours', had_qr_activity = false WHERE id = $1`,
        [ci.data.stay_id],
      );
      await env.frontDeskA.client.rpc("checkout_stay", {
        p_hotel_id: env.hotelA.hotelId,
        p_stay_id: ci.data.stay_id,
        p_next_room_status: "vacant",
      });
    }
    const ratioAlert = await env.pg.query(
      `SELECT COUNT(*)::int AS cnt FROM public.alerts WHERE hotel_id = $1 AND alert_type = 'zero_scan_staff_ratio'`,
      [env.hotelA.hotelId],
    );
    expect(ratioAlert.rows[0].cnt).toBeGreaterThanOrEqual(1);

    // Read-only QR scan on an active >=12h stay resets consecutive_zero_scan_stays to 0
    const resetStay = await env.frontDeskA.client.rpc("create_checkin", {
      p_hotel_id: env.hotelA.hotelId,
      p_room_id: roomId,
      p_guest_name: "Scan Reset Guest",
      p_guest_phone_e164: "+919866663333",
      p_nightly_tariff: 3000,
      p_planned_checkout_date: tomorrowIstDate(),
      p_mutation_uuid: randomUUID(),
    });
    await env.anon.rpc("resolve_qr_readonly", { p_short_code: sc });
    await env.pg.query(
      `UPDATE public.stays SET checked_in_at = now() - interval '14 hours' WHERE id = $1`,
      [resetStay.data.stay_id],
    );
    await env.frontDeskA.client.rpc("checkout_stay", {
      p_hotel_id: env.hotelA.hotelId,
      p_stay_id: resetStay.data.stay_id,
      p_next_room_status: "vacant",
    });
    const afterReset = await env.pg.query(
      `SELECT consecutive_zero_scan_stays FROM public.rooms WHERE id = $1`,
      [roomId],
    );
    expect(afterReset.rows[0].consecutive_zero_scan_stays).toBe(0);

    // 2. Rename room label preserves short_code and logs Amber room_renamed
    const renamed = await env.frontDeskA.client.rpc("rename_room_label", {
      p_hotel_id: env.hotelA.hotelId,
      p_room_id: roomId,
      p_new_label: "G4",
    });
    expect(renamed.error).toBeNull();
    expect(renamed.data.short_code).toBe(sc);
    const qrLookup = await env.anon.rpc("resolve_qr_readonly", { p_short_code: sc });
    expect(qrLookup.data.room_label).toBe("G4");

    // 3. Offline FIFO sync: 2-min delta -> is_backfilled=false; 12-min delta -> is_backfilled=true + replayed idempotency
    const mFresh = randomUUID();
    const mOld = randomUUID();
    const freshTs = new Date(Date.now() - 2 * 60 * 1000).toISOString();
    const oldTs = new Date(Date.now() - 12 * 60 * 1000).toISOString();

    const sync1 = await env.frontDeskA.client.rpc("sync_offline_mutations", {
      p_hotel_id: env.hotelA.hotelId,
      p_mutations: [
        {
          type: "toggle_night_lock",
          mutation_uuid: mFresh,
          client_recorded_at: freshTs,
          payload: { accepting_live_orders: false },
        },
        {
          type: "create_checkin",
          mutation_uuid: mOld,
          client_recorded_at: oldTs,
          payload: {
            room_id: roomId,
            guest_name: "Backfilled Guest",
            guest_phone_e164: "+919866664444",
            nightly_tariff: 3000,
            planned_checkout_date: tomorrowIstDate(),
            source: "walk_in",
            guest_count: 2,
          },
        },
      ],
    });
    expect(sync1.error).toBeNull();
    expect(sync1.data.results[0].status).toBe("applied");
    expect(sync1.data.results[0].is_backfilled).toBe(false);
    expect(sync1.data.results[1].status).toBe("applied");
    expect(sync1.data.results[1].is_backfilled).toBe(true);

    // Resubmit same mutation_uuid -> replayed idempotently
    const sync2 = await env.frontDeskA.client.rpc("sync_offline_mutations", {
      p_hotel_id: env.hotelA.hotelId,
      p_mutations: [
        {
          type: "create_checkin",
          mutation_uuid: mOld,
          client_recorded_at: oldTs,
          payload: {
            room_id: roomId,
            guest_name: "Backfilled Guest",
            guest_phone_e164: "+919866664444",
            nightly_tariff: 3000,
            planned_checkout_date: tomorrowIstDate(),
          },
        },
      ],
    });
    expect(sync2.data.results[0].replayed).toBe(true);

    // 4. Master Night Lock is now OFF (set by sync1): live food_order rejected, morning_scheduled & wifi_unlock succeed
    const verNow = (
      await env.pg.query<{ qr_session_version: number }>(
        `SELECT qr_session_version FROM public.rooms WHERE id = $1`,
        [roomId],
      )
    ).rows[0]!.qr_session_version;

    const liveBlocked = await env.anon.rpc("handle_qr_action", {
      p_qr_token: qrToken,
      p_qr_session_version: verNow,
      p_action_type: "food_order",
      p_guest_name: "Backfilled Guest",
      p_guest_phone_e164: "+919866664444",
      p_delivery_mode: "live",
      p_items: [{ menu_item_id: env.hotelA.menu.chaiId, quantity: 1 }],
      p_idempotency_key: randomUUID(),
    });
    expect(liveBlocked.error?.message).toContain("NIGHT_LOCK_ACTIVE");

    const morningOk = await env.anon.rpc("handle_qr_action", {
      p_qr_token: qrToken,
      p_qr_session_version: verNow,
      p_action_type: "food_order",
      p_guest_name: "Backfilled Guest",
      p_guest_phone_e164: "+919866664444",
      p_delivery_mode: "morning_scheduled",
      p_scheduled_slot: "08:00-08:30",
      p_items: [{ menu_item_id: env.hotelA.menu.parathaId, quantity: 1 }],
      p_idempotency_key: randomUUID(),
    });
    expect(morningOk.error).toBeNull();
    expect(morningOk.data.delivery_mode).toBe("morning_scheduled");

    const wifiOk = await env.anon.rpc("handle_qr_action", {
      p_qr_token: qrToken,
      p_qr_session_version: verNow,
      p_action_type: "wifi_unlock",
      p_guest_name: "Backfilled Guest",
      p_guest_phone_e164: "+919866664444",
    });
    expect(wifiOk.error).toBeNull();
    expect(wifiOk.data.wifi_password).toBe("snowy-peaks-2026");

    // Verify todayIstDate helper unused lint avoided cleanly
    expect(todayIstDate()).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});
