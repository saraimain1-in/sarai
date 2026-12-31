import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { createTestEnv, todayIstDate, tomorrowIstDate, type TestEnv } from "./helpers/test-env";

describe("08 — Step 4 Owner Forensics, Alert Resolution, Whitelist, Multi-Owner Prefs & Outbox Drain", () => {
  let env: TestEnv;

  beforeAll(async () => {
    env = await createTestEnv();
  });

  afterAll(async () => {
    await env.cleanup();
  });

  it("T4-01: enforces independent multi-owner Telegram/alert prefs and blocks Desk, Kitchen & Owner B with 42501", async () => {
    const a1Update = await env.ownerA1.client.rpc("update_owner_alert_preferences", {
      p_hotel_id: env.hotelA.hotelId,
      p_telegram_chat_id: "111222333",
      p_alert_prefs: { fcm: true, telegram: true, crimson_alarm: true },
    });
    expect(a1Update.error).toBeNull();
    expect(a1Update.data.telegram_chat_id).toBe("111222333");

    const a2Update = await env.ownerA2.client.rpc("update_owner_alert_preferences", {
      p_hotel_id: env.hotelA.hotelId,
      p_telegram_chat_id: "444555666",
      p_alert_prefs: { fcm: true, telegram: false, crimson_alarm: false },
    });
    expect(a2Update.error).toBeNull();
    expect(a2Update.data.telegram_chat_id).toBe("444555666");
    expect(a2Update.data.alert_prefs.crimson_alarm).toBe(false);

    // Owner A1's prefs must remain completely untouched
    const a1Read = await env.ownerA1.client.rpc("get_owner_alert_preferences", {
      p_hotel_id: env.hotelA.hotelId,
    });
    expect(a1Read.data.telegram_chat_id).toBe("111222333");
    expect(a1Read.data.alert_prefs.telegram).toBe(true);
    expect(a1Read.data.alert_prefs.crimson_alarm).toBe(true);

    // Desk, Kitchen, and Hotel B Owner blocked on every Step 4 RPC
    for (const denied of [env.frontDeskA.client, env.kitchenA.client, env.ownerB.client]) {
      const r1 = await denied.rpc("get_owner_forensic_calendar", {
        p_hotel_id: env.hotelA.hotelId,
        p_days: 30,
      });
      expect(r1.error?.code).toBe("42501");

      const r2 = await denied.rpc("get_owner_forensic_day_detail", {
        p_hotel_id: env.hotelA.hotelId,
        p_date: todayIstDate(),
      });
      expect(r2.error?.code).toBe("42501");

      const r3 = await denied.rpc("manage_whitelisted_phone", {
        p_hotel_id: env.hotelA.hotelId,
        p_action: "list",
      });
      expect(r3.error?.code).toBe("42501");

      const r4 = await denied.rpc("get_owner_alert_preferences", {
        p_hotel_id: env.hotelA.hotelId,
      });
      expect(r4.error?.code).toBe("42501");
    }
  });

  it("T4-02 & T4-03: resolve_owner_alert stores private owner_note, whitelist bypasses tripwires, removal re-enables them, and logs remain strictly append-only", async () => {
    const testPhone = "+919877771122";
    // Vacant-room order on 101 emits Crimson alert immediately
    const ordRes = await env.anon.rpc("handle_qr_action", {
      p_qr_token: env.hotelA.rooms.r101.qrToken,
      p_qr_session_version: 1,
      p_action_type: "food_order",
      p_guest_name: "Family Member",
      p_guest_phone_e164: testPhone,
      p_delivery_mode: "live",
      p_items: [{ menu_item_id: env.hotelA.menu.chaiId, quantity: 1 }],
      p_idempotency_key: randomUUID(),
    });
    expect(ordRes.error).toBeNull();

    const alertRow = await env.pg.query<{ id: string }>(
      `SELECT id FROM public.alerts WHERE hotel_id = $1 AND order_id = $2`,
      [env.hotelA.hotelId, ordRes.data.order_id],
    );
    const alertId = alertRow.rows[0]!.id;

    // Owner detail works; Front Desk blocked
    const deskDetail = await env.frontDeskA.client.rpc("get_alert_resolution_detail", {
      p_hotel_id: env.hotelA.hotelId,
      p_alert_id: alertId,
    });
    expect(deskDetail.error?.code).toBe("42501");

    const ownerDetail = await env.ownerA1.client.rpc("get_alert_resolution_detail", {
      p_hotel_id: env.hotelA.hotelId,
      p_alert_id: alertId,
    });
    expect(ownerDetail.error).toBeNull();
    expect(ownerDetail.data.room_label).toBe("101");

    const logsBefore = await env.pg.query<{ cnt: number }>(
      `SELECT COUNT(*)::int AS cnt FROM public.hotel_activity_logs WHERE hotel_id = $1`,
      [env.hotelA.hotelId],
    );

    // Resolve with private note & whitelist phone
    const resWl = await env.ownerA1.client.rpc("resolve_owner_alert", {
      p_hotel_id: env.hotelA.hotelId,
      p_alert_id: alertId,
      p_action: "whitelist_phone",
      p_owner_note: "Verified owner cousin testing Wi-Fi",
    });
    expect(resWl.error).toBeNull();
    expect(resWl.data.status).toBe("false_alarm_whitelisted");

    // Private owner_note completely invisible to Front Desk & Kitchen via RLS
    const deskAlerts = await env.frontDeskA.client
      .from("alerts")
      .select("id, owner_note")
      .eq("hotel_id", env.hotelA.hotelId);
    expect(deskAlerts.data ?? []).toEqual([]);

    const deskLogs = await env.frontDeskA.client
      .from("hotel_activity_logs")
      .select("id, payload")
      .eq("hotel_id", env.hotelA.hotelId);
    expect(deskLogs.data ?? []).toEqual([]);

    // Append-only log count increased, and UPDATE/DELETE raises 42501
    const logsAfter = await env.pg.query<{ cnt: number }>(
      `SELECT COUNT(*)::int AS cnt FROM public.hotel_activity_logs WHERE hotel_id = $1`,
      [env.hotelA.hotelId],
    );
    expect(logsAfter.rows[0]!.cnt).toBeGreaterThan(logsBefore.rows[0]!.cnt);

    await expect(
      env.pg.query(`UPDATE public.hotel_activity_logs SET summary = 'tamper' WHERE hotel_id = $1`, [
        env.hotelA.hotelId,
      ]),
    ).rejects.toThrow(/append-only/i);

    // Whitelisted phone generates 0 new alerts on vacant room
    await env.anon.rpc("handle_qr_action", {
      p_qr_token: env.hotelA.rooms.r101.qrToken,
      p_qr_session_version: 1,
      p_action_type: "wifi_unlock",
      p_guest_name: "Family Member",
      p_guest_phone_e164: testPhone,
    });
    const openAfterWl = await env.pg.query<{ cnt: number }>(
      `SELECT COUNT(*)::int AS cnt FROM public.alerts
       WHERE hotel_id = $1 AND trigger_phone_e164 = $2 AND status IN ('pending_grace', 'open')`,
      [env.hotelA.hotelId, testPhone],
    );
    expect(openAfterWl.rows[0]!.cnt).toBe(0);

    // Remove from whitelist -> tripwires re-enabled!
    const listBeforeRemove = await env.ownerA1.client.rpc("manage_whitelisted_phone", {
      p_hotel_id: env.hotelA.hotelId,
      p_action: "list",
    });
    const entry = (listBeforeRemove.data.manual as Array<{ id: string; phone_e164: string }>).find(
      (m) => m.phone_e164 === testPhone,
    );
    expect(entry).toBeDefined();

    const removed = await env.ownerA1.client.rpc("manage_whitelisted_phone", {
      p_hotel_id: env.hotelA.hotelId,
      p_action: "remove",
      p_whitelist_id: entry!.id,
    });
    expect(removed.error).toBeNull();

    await env.anon.rpc("handle_qr_action", {
      p_qr_token: env.hotelA.rooms.r101.qrToken,
      p_qr_session_version: 1,
      p_action_type: "wifi_unlock",
      p_guest_name: "Family Member",
      p_guest_phone_e164: testPhone,
    });
    const openAfterRemove = await env.pg.query<{ cnt: number }>(
      `SELECT COUNT(*)::int AS cnt FROM public.alerts
       WHERE hotel_id = $1 AND trigger_phone_e164 = $2 AND status = 'pending_grace'`,
      [env.hotelA.hotelId, testPhone],
    );
    expect(openAfterRemove.rows[0]!.cnt).toBe(1);
  });

  it("T4-04: notification_outbox drain state machine handles release (no retry bump), retry backoff -> failed at 5, sent, and denies anon/authenticated", async () => {
    // Denied to anon & authenticated
    const anonClaim = await env.anon.rpc("claim_notification_outbox_batch", { p_limit: 5 });
    expect(anonClaim.error).not.toBeNull();
    const ownerClaim = await env.ownerA1.client.rpc("claim_notification_outbox_batch", { p_limit: 5 });
    expect(ownerClaim.error).not.toBeNull();

    // Insert synthetic pending row for Hotel A Owner A1 with old created_at so batch claiming is deterministic
    const ins = await env.pg.query<{ id: string }>(
      `INSERT INTO public.notification_outbox (hotel_id, channel, recipient_user_id, payload, created_at)
       VALUES ($1, 'telegram_owner', $2, '{"alert_type":"test_drain"}'::jsonb, '2020-01-01T00:00:00Z'::timestamptz)
       RETURNING id`,
      [env.hotelA.hotelId, env.ownerA1.userId],
    );
    const outboxId = ins.rows[0]!.id;

    // Claim batch
    const claimed = await env.service.rpc("claim_notification_outbox_batch", { p_limit: 50 });
    expect(claimed.error).toBeNull();
    const mine = (claimed.data as Array<{ id: string; recipient_telegram_chat_id: string | null }>).find(
      (r) => r.id === outboxId,
    );
    expect(mine).toBeDefined();
    expect(mine!.recipient_telegram_chat_id).toBe("111222333");

    // Refinement 1: 'release' resets to pending WITHOUT incrementing retry_count
    const rel = await env.service.rpc("mark_notification_outbox_result", {
      p_outbox_id: outboxId,
      p_status: "release",
      p_error: "TELEGRAM_NOT_CONFIGURED",
    });
    expect(rel.error).toBeNull();
    expect(rel.data.status).toBe("pending");
    expect(rel.data.retry_count).toBe(0);

    // 4 retries keep status pending with incrementing retry_count; 5th retry moves to 'failed'
    for (let i = 1; i <= 4; i += 1) {
      const r = await env.service.rpc("mark_notification_outbox_result", {
        p_outbox_id: outboxId,
        p_status: "retry",
        p_error: `HTTP_500_${i}`,
      });
      expect(r.data.status).toBe("pending");
      expect(r.data.retry_count).toBe(i);
    }
    const r5 = await env.service.rpc("mark_notification_outbox_result", {
      p_outbox_id: outboxId,
      p_status: "retry",
      p_error: "HTTP_500_5",
    });
    expect(r5.data.status).toBe("failed");
    expect(r5.data.retry_count).toBe(5);

    // Verify 'sent' stamps sent_at
    const insSent = await env.pg.query<{ id: string }>(
      `INSERT INTO public.notification_outbox (hotel_id, channel, recipient_user_id, payload)
       VALUES ($1, 'telegram_owner', $2, '{"alert_type":"test_sent"}'::jsonb)
       RETURNING id`,
      [env.hotelA.hotelId, env.ownerA1.userId],
    );
    const sentRes = await env.service.rpc("mark_notification_outbox_result", {
      p_outbox_id: insSent.rows[0]!.id,
      p_status: "sent",
    });
    expect(sentRes.data.status).toBe("sent");
    expect(sentRes.data.sent_at).not.toBeNull();
  });

  it("T4-05: 30/60/90-day forensic calendar & day detail expose critical/override classification, backfilled gap_minutes, and owner_note", async () => {
    // Seed a backfilled check-in (18 minutes ago) on room 102
    const clientTs = new Date(Date.now() - 18 * 60_000).toISOString();
    const ci = await env.frontDeskA.client.rpc("create_checkin", {
      p_hotel_id: env.hotelA.hotelId,
      p_room_id: env.hotelA.rooms.r102.id,
      p_guest_name: "Backfill Guest",
      p_guest_phone_e164: "+919877773344",
      p_nightly_tariff: 2000,
      p_planned_checkout_date: tomorrowIstDate(),
      p_client_recorded_at: clientTs,
      p_mutation_uuid: randomUUID(),
    });
    expect(ci.error).toBeNull();
    expect(ci.data.is_backfilled).toBe(true);

    const cal = await env.ownerA1.client.rpc("get_owner_forensic_calendar", {
      p_hotel_id: env.hotelA.hotelId,
      p_days: 90,
    });
    expect(cal.error).toBeNull();
    expect(cal.data.window_days).toBe(90);
    expect(cal.data.alert_days_count).toBeGreaterThanOrEqual(1);
    const todayEntry = (cal.data.days as Array<{ date: string; day_status: string }>).find(
      (d) => d.date === cal.data.today_ist,
    );
    // Under v2 synced calendar dots, T4-02's crimson alert is resolved (false_alarm_whitelisted),
    // while T4-05 seeds a backfilled check-in (override), so today's dot reflects 'override' (not stuck red).
    expect(todayEntry?.day_status).toBe("override");

    const detail = await env.ownerA1.client.rpc("get_owner_forensic_day_detail", {
      p_hotel_id: env.hotelA.hotelId,
      p_date: cal.data.today_ist,
    });
    expect(detail.error).toBeNull();
    expect(detail.data.context.occupied_rooms_count).toBeGreaterThanOrEqual(1);
    expect(
      (detail.data.alerts_on_day as Array<{ owner_note: string | null }>).some(
        (a) => a.owner_note === "Verified owner cousin testing Wi-Fi",
      ),
    ).toBe(true);

    const backfilledEvent = (
      detail.data.timeline as Array<{ is_backfilled: boolean; gap_minutes: number }>
    ).find((e) => e.is_backfilled);
    expect(backfilledEvent).toBeDefined();
    expect(backfilledEvent!.gap_minutes).toBeGreaterThanOrEqual(17);

    // Owner home payload now carries reception_phone + room_label on alerts
    const home = await env.ownerA1.client.rpc("get_role_home_payload", {
      p_hotel_id: env.hotelA.hotelId,
      p_requested_role: "owner",
    });
    expect(home.error).toBeNull();
    expect(home.data.reception_phone).toBe("+919800000001");
  });
});
