import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestEnv, type TestEnv } from "./helpers/test-env";

function istDateOffset(daysOffset: number): string {
  const istMs = Date.now() + 5.5 * 60 * 60_000 + daysOffset * 86_400_000;
  return new Date(istMs).toISOString().slice(0, 10);
}

describe("Checkpoint 6L: Pre-Pilot FCM, Outbox, Checkout Hardening & KYC Purge", () => {
  let env: TestEnv;

  beforeAll(async () => {
    env = await createTestEnv();
  });

  afterAll(async () => {
    await env.cleanup();
  });

  it("T6L-01: shortening planned_checkout_date fires crimson tariff_or_advance_reduced alert + outbox fan-out; extending does not", async () => {
    const dayPlus3 = istDateOffset(3);
    const dayPlus4 = istDateOffset(4);
    const dayPlus1 = istDateOffset(1);

    const ci = await env.frontDeskA.client.rpc("create_checkin", {
      p_hotel_id: env.hotelA.hotelId,
      p_room_id: env.hotelA.rooms.r101.id,
      p_guest_name: "Amend Hardening Guest",
      p_guest_phone_e164: "+919877665544",
      p_nightly_tariff: 2500,
      p_advance_paid: 2500,
      p_advance_payment_mode: "cash",
      p_planned_checkout_date: dayPlus3,
      p_mutation_uuid: randomUUID(),
    });
    expect(ci.error).toBeNull();
    const stayId = ci.data.stay_id as string;

    // Extending planned_checkout_date MUST NOT fire reduced crimson alert
    const ext = await env.frontDeskA.client.rpc("amend_stay_financials", {
      p_hotel_id: env.hotelA.hotelId,
      p_stay_id: stayId,
      p_new_planned_checkout_date: dayPlus4,
      p_reason: "Guest extended mountain stay",
    });
    expect(ext.error).toBeNull();
    expect(ext.data.reduced).toBe(false);
    expect(ext.data.checkout_shortened).toBe(false);

    const extAlerts = await env.pg.query<{ count: string }>(
      `SELECT count(*)::text AS count
       FROM public.alerts
       WHERE stay_id = $1 AND alert_type = 'tariff_or_advance_reduced'`,
      [stayId],
    );
    expect(Number(extAlerts.rows[0]!.count)).toBe(0);

    // Shortening planned_checkout_date MUST fire crimson alert + log + owner outbox fan-out
    const shorten = await env.frontDeskA.client.rpc("amend_stay_financials", {
      p_hotel_id: env.hotelA.hotelId,
      p_stay_id: stayId,
      p_new_planned_checkout_date: dayPlus1,
      p_reason: "Guest leaving early per clerk",
    });
    expect(shorten.error).toBeNull();
    expect(shorten.data.reduced).toBe(true);
    expect(shorten.data.checkout_shortened).toBe(true);

    const alertRow = await env.pg.query<{
      id: string;
      severity: string;
      summary: string;
      metadata: { checkout_shortened?: boolean };
    }>(
      `SELECT id, severity::text AS severity, summary, metadata
       FROM public.alerts
       WHERE stay_id = $1 AND alert_type = 'tariff_or_advance_reduced'
       ORDER BY created_at DESC LIMIT 1`,
      [stayId],
    );
    expect(alertRow.rows.length).toBe(1);
    expect(alertRow.rows[0]!.severity).toBe("crimson");
    expect(alertRow.rows[0]!.summary.toLowerCase()).toContain("checkout shortened");
    expect(alertRow.rows[0]!.metadata.checkout_shortened).toBe(true);

    const logRow = await env.pg.query<{
      severity: string;
      event_type: string;
      payload: { checkout_shortened?: boolean };
    }>(
      `SELECT severity::text AS severity, event_type, payload
       FROM public.hotel_activity_logs
       WHERE stay_id = $1 AND event_type = 'tariff_or_advance_reduced'
       ORDER BY server_received_at DESC LIMIT 1`,
      [stayId],
    );
    expect(logRow.rows.length).toBe(1);
    expect(logRow.rows[0]!.severity).toBe("crimson");
    expect(logRow.rows[0]!.payload.checkout_shortened).toBe(true);

    const outboxRow = await env.pg.query<{ count: string }>(
      `SELECT count(*)::text AS count
       FROM public.notification_outbox
       WHERE alert_id = $1`,
      [alertRow.rows[0]!.id],
    );
    expect(Number(outboxRow.rows[0]!.count)).toBeGreaterThanOrEqual(1);
  });

  it("T6L-02: register/unregister_device_fcm_token & multi-role claim_notification_outbox_batch respect mute and alert_scope", async () => {
    const ownerTok = `fcm-owner-${randomUUID()}`;
    const owner2Tok = `fcm-owner2-${randomUUID()}`;
    const deskTok = `fcm-desk-${randomUUID()}`;
    const kitchenTok = `fcm-kitchen-${randomUUID()}`;

    // Register across Owner, Co-Owner, Front Desk, and Kitchen
    const rOwner = await env.ownerA1.client.rpc("register_device_fcm_token", {
      p_fcm_token: ownerTok,
    });
    expect(rOwner.error).toBeNull();
    expect(rOwner.data.registered).toBe(true);
    expect(rOwner.data.updated_memberships).toBeGreaterThanOrEqual(1);

    const rOwner2 = await env.ownerA2.client.rpc("register_device_fcm_token", {
      p_fcm_token: owner2Tok,
    });
    expect(rOwner2.error).toBeNull();

    const rDesk = await env.frontDeskA.client.rpc("register_device_fcm_token", {
      p_fcm_token: deskTok,
    });
    expect(rDesk.error).toBeNull();

    const rKitchen = await env.kitchenA.client.rpc("register_device_fcm_token", {
      p_fcm_token: kitchenTok,
    });
    expect(rKitchen.error).toBeNull();

    // Anon blocked from registering FCM tokens
    const rAnon = await env.anon.rpc("register_device_fcm_token", {
      p_fcm_token: "anon-fake-token-123456",
    });
    expect(rAnon.error).not.toBeNull();

    // Set Owner A1 to all_alerts (should receive fcm_desk) and Owner A2 stays owner_only (excluded from fcm_desk)
    const prefRes = await env.ownerA1.client.rpc("update_owner_alert_preferences", {
      p_hotel_id: env.hotelA.hotelId,
      p_alert_prefs: { fcm: true, telegram: true, crimson_alarm: true, muted: false, alert_scope: "all_alerts" },
    });
    expect(prefRes.error).toBeNull();

    // Insert synthetic rows with old created_at so batch claiming deterministically picks them first
    // without touching any other hotel's pending rows.
    const deskOutbox = await env.pg.query<{ id: string }>(
      `INSERT INTO public.notification_outbox (hotel_id, channel, payload, created_at)
       VALUES ($1, 'fcm_desk', '{"room_label":"101","summary":"Desk test"}'::jsonb, '2020-01-01T00:00:00Z'::timestamptz)
       RETURNING id`,
      [env.hotelA.hotelId],
    );
    const kitchenOutbox = await env.pg.query<{ id: string }>(
      `INSERT INTO public.notification_outbox (hotel_id, channel, payload, created_at)
       VALUES ($1, 'fcm_kitchen', '{"room_label":"101","summary":"Kitchen test"}'::jsonb, '2020-01-01T00:00:01Z'::timestamptz)
       RETURNING id`,
      [env.hotelA.hotelId],
    );

    const batch = await env.service.rpc("claim_notification_outbox_batch", { p_limit: 25 });
    expect(batch.error).toBeNull();
    const rows = batch.data as Array<{
      id: string;
      channel: string;
      recipient_fcm_token: string | null;
      recipient_fcm_tokens: string[];
    }>;

    const deskRow = rows.find((r) => r.id === deskOutbox.rows[0]!.id);
    expect(deskRow).toBeDefined();
    expect(deskRow!.recipient_fcm_tokens).toContain(deskTok);
    expect(deskRow!.recipient_fcm_tokens).toContain(ownerTok);
    expect(deskRow!.recipient_fcm_tokens).not.toContain(owner2Tok);
    expect(deskRow!.recipient_fcm_tokens).not.toContain(kitchenTok);
    expect(deskRow!.recipient_fcm_token).not.toBeNull();

    const kitRow = rows.find((r) => r.id === kitchenOutbox.rows[0]!.id);
    expect(kitRow).toBeDefined();
    expect(kitRow!.recipient_fcm_tokens).toEqual([kitchenTok]);
    expect(kitRow!.recipient_fcm_token).toBe(kitchenTok);

    // Muted Front Desk MUST be excluded from fcm_desk
    await env.pg.query(
      `UPDATE public.hotel_memberships
       SET alert_prefs = COALESCE(alert_prefs, '{}'::jsonb) || '{"muted": true}'::jsonb
       WHERE hotel_id = $1 AND user_id = $2 AND role = 'front_desk'`,
      [env.hotelA.hotelId, env.frontDeskA.userId],
    );

    const deskOutbox2 = await env.pg.query<{ id: string }>(
      `INSERT INTO public.notification_outbox (hotel_id, channel, payload, created_at)
       VALUES ($1, 'fcm_desk', '{"room_label":"102","summary":"Desk muted test"}'::jsonb, '2020-01-01T00:00:02Z'::timestamptz)
       RETURNING id`,
      [env.hotelA.hotelId],
    );
    const batch2 = await env.service.rpc("claim_notification_outbox_batch", { p_limit: 25 });
    const deskRow2 = (batch2.data as Array<{ id: string; recipient_fcm_tokens: string[] }>).find(
      (r) => r.id === deskOutbox2.rows[0]!.id,
    );
    expect(deskRow2).toBeDefined();
    expect(deskRow2!.recipient_fcm_tokens).not.toContain(deskTok);
    expect(deskRow2!.recipient_fcm_tokens).toContain(ownerTok);

    // Unregister clears Kitchen token
    const clearKit = await env.kitchenA.client.rpc("unregister_device_fcm_token", {
      p_fcm_token: kitchenTok,
    });
    expect(clearKit.error).toBeNull();
    expect(clearKit.data.cleared_memberships).toBeGreaterThanOrEqual(1);

    const checkKit = await env.pg.query<{ fcm_token: string | null }>(
      `SELECT fcm_token FROM public.hotel_memberships
       WHERE hotel_id = $1 AND user_id = $2 AND role = 'kitchen'`,
      [env.hotelA.hotelId, env.kitchenA.userId],
    );
    expect(checkKit.rows[0]!.fcm_token).toBeNull();
  });

  it("T6L-03: submit_self_checkin_request automatically enqueues fcm_desk notification_outbox row", async () => {
    const hotelRes = await env.pg.query<{ checkin_short_code: string }>(
      `SELECT checkin_short_code FROM public.hotels WHERE id = $1`,
      [env.hotelA.hotelId],
    );
    const hotelCode = hotelRes.rows[0]!.checkin_short_code;
    const subId = randomUUID();
    const frontPath = `pending/${hotelCode}/${subId}/id-front.jpg`;
    const backPath = `pending/${hotelCode}/${subId}/id-back.jpg`;
    const sigPath = `pending/${hotelCode}/${subId}/signature.png`;

    const submit = await env.anon.rpc("submit_self_checkin_request", {
      p_checkin_short_code: hotelCode,
      p_checkin_mode: "walk_in",
      p_room_id: env.hotelA.rooms.r103.id,
      p_guest_name: "Self Checkin FCM Test",
      p_father_name: "Ramesh Kumar",
      p_nationality: "Indian",
      p_guest_address: "Dehradun, Uttarakhand",
      p_guest_phone_e164: "+919866554433",
      p_checkin_datetime: new Date().toISOString(),
      p_checkout_datetime: new Date(Date.now() + 86_400_000).toISOString(),
      p_coming_from: "Delhi",
      p_going_to: "Mussoorie",
      p_id_type: "aadhaar",
      p_id_front_path: frontPath,
      p_id_back_path: backPath,
      p_signature_path: sigPath,
      p_no_vehicle: true,
      p_men_count: 1,
      p_women_count: 1,
      p_boys_count: 0,
      p_girls_count: 0,
    });
    expect(submit.error).toBeNull();
    const requestId = submit.data.request_id as string;

    const outbox = await env.pg.query<{ channel: string; payload: { event_type?: string; request_id?: string; room_label?: string } }>(
      `SELECT channel, payload
       FROM public.notification_outbox
       WHERE hotel_id = $1 AND channel = 'fcm_desk' AND payload->>'request_id' = $2`,
      [env.hotelA.hotelId, requestId],
    );
    expect(outbox.rows.length).toBe(1);
    expect(outbox.rows[0]!.payload.event_type).toBe("self_checkin_approval");
    expect(outbox.rows[0]!.payload.room_label).toBe("103");
  });

  it("T6L-04: app_runtime_config blocks anon/authenticated and purge_expired_guest_kyc_metadata purges >180d stays only", async () => {
    const anonSel = await env.anon.from("app_runtime_config").select("*");
    expect(anonSel.error).not.toBeNull();

    const ownerSel = await env.ownerA1.client.from("app_runtime_config").select("*");
    expect(ownerSel.error).not.toBeNull();

    const deskSel = await env.frontDeskA.client.from("app_runtime_config").select("*");
    expect(deskSel.error).not.toBeNull();

    // Seed 1 old checked-out stay (200d ago) and 1 recent checked-out stay (5d ago) with KYC paths
    const oldFront = `${env.hotelA.hotelId}/old-${randomUUID()}/id-front.jpg`;
    const oldBack = `${env.hotelA.hotelId}/old-${randomUUID()}/id-back.jpg`;
    const oldSig = `${env.hotelA.hotelId}/old-${randomUUID()}/sig.png`;
    const recentFront = `${env.hotelA.hotelId}/recent-${randomUUID()}/id-front.jpg`;

    const oldStay = await env.pg.query<{ id: string }>(
      `INSERT INTO public.stays (
         hotel_id, room_id, guest_name, guest_phone_e164, nightly_tariff,
         status, checked_in_at, checked_out_at, planned_checkout_date,
         checked_in_by, id_front_path, id_back_path, signature_path
       ) VALUES (
         $1, $2, 'Old Guest', '+919800001111', 2000,
         'checked_out', now() - interval '202 days', now() - interval '200 days',
         (now() - interval '200 days')::date, $3, $4, $5, $6
       ) RETURNING id`,
      [env.hotelA.hotelId, env.hotelA.rooms.r102.id, env.ownerA1.userId, oldFront, oldBack, oldSig],
    );

    const recentStay = await env.pg.query<{ id: string }>(
      `INSERT INTO public.stays (
         hotel_id, room_id, guest_name, guest_phone_e164, nightly_tariff,
         status, checked_in_at, checked_out_at, planned_checkout_date,
         checked_in_by, id_front_path
       ) VALUES (
         $1, $2, 'Recent Guest', '+919800002222', 2000,
         'checked_out', now() - interval '6 days', now() - interval '5 days',
         (now() - interval '5 days')::date, $3, $4
       ) RETURNING id`,
      [env.hotelA.hotelId, env.hotelA.rooms.r102.id, env.ownerA1.userId, recentFront],
    );

    const purge = await env.service.rpc("purge_expired_guest_kyc_metadata", {
      p_retention_days: 180,
    });
    expect(purge.error).toBeNull();
    expect(purge.data.purged_stays).toBeGreaterThanOrEqual(1);
    expect(purge.data.queued_storage_objects).toBeGreaterThanOrEqual(3);
    expect(purge.data.paths_to_delete).toContain(oldFront);
    expect(purge.data.paths_to_delete).toContain(oldBack);
    expect(purge.data.paths_to_delete).toContain(oldSig);
    expect(purge.data.paths_to_delete).not.toContain(recentFront);

    // kyc_deletion_queue must stay blocked to anon & authenticated
    const anonQueue = await env.anon.from("kyc_deletion_queue").select("*");
    expect(anonQueue.error).not.toBeNull();
    const ownerQueue = await env.ownerA1.client.from("kyc_deletion_queue").select("*");
    expect(ownerQueue.error).not.toBeNull();

    const oldCheck = await env.pg.query<{
      id_front_path: string | null;
      id_back_path: string | null;
      signature_path: string | null;
    }>(`SELECT id_front_path, id_back_path, signature_path FROM public.stays WHERE id = $1`, [
      oldStay.rows[0]!.id,
    ]);
    expect(oldCheck.rows[0]!.id_front_path).toBeNull();
    expect(oldCheck.rows[0]!.id_back_path).toBeNull();
    expect(oldCheck.rows[0]!.signature_path).toBeNull();

    const recentCheck = await env.pg.query<{ id_front_path: string | null }>(
      `SELECT id_front_path FROM public.stays WHERE id = $1`,
      [recentStay.rows[0]!.id],
    );
    expect(recentCheck.rows[0]!.id_front_path).toBe(recentFront);
  });
});
