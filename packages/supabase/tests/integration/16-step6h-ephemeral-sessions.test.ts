import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  guestQrSessionResolutionSchema,
  mintQrSessionResponseSchema,
  roomOperationalDetailSchema,
} from "@sarai/shared";
import { createTestEnv, type TestEnv } from "./helpers/test-env";

describe("16 — Step 6H Ephemeral Room Session Links (/c/<code> -> /s/<token>)", () => {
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

  async function seedTwoRoomHotel(labelSuffix: string) {
    const res = await env.ownerA1.client.rpc("create_hotel_with_rooms", {
      p_name: `Midway Session Test ${labelSuffix}`,
      p_city: "Dhanaulti",
      p_wifi_ssid: "Midway-5G",
      p_wifi_password: "SecretWifiPassword#99",
      p_reception_phone: "+919800000088",
      p_rooms: [
        {
          label: "101",
          tier: "deluxe",
          grid_order: 0,
          floor_rate_off_season: 1500,
          floor_rate_peak_season: 2500,
        },
        {
          label: "102",
          tier: "deluxe",
          grid_order: 1,
          floor_rate_off_season: 1500,
          floor_rate_peak_season: 2500,
        },
      ],
    });
    expect(res.error).toBeNull();
    const hotelId = res.data.hotel_id as string;
    const { rows: hotelRows } = await env.pg.query<{ checkin_short_code: string }>(
      `SELECT checkin_short_code FROM public.hotels WHERE id = $1`,
      [hotelId],
    );
    const checkinShortCode = hotelRows[0]!.checkin_short_code;
    createdHotelIds.push(hotelId);

    const { rows: roomRows } = await env.pg.query<{
      id: string;
      label: string;
      short_code: string;
    }>(
      `SELECT r.id, r.label, qs.short_code
       FROM public.rooms r
       JOIN public.qr_shortlinks qs ON qs.room_id = r.id
       WHERE r.hotel_id = $1
       ORDER BY r.grid_order ASC`,
      [hotelId],
    );
    return {
      hotelId,
      checkinShortCode,
      room101: roomRows[0]!,
      room102: roomRows[1]!,
    };
  }

  it("T6H-01: occupied stay mints st_<token>, tracks scans without leaking wifi_password, and expires cleanly on checkout", async () => {
    const fx = await seedTwoRoomHotel("T01");

    const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
    const checkin = await env.ownerA1.client.rpc("create_checkin", {
      p_hotel_id: fx.hotelId,
      p_room_id: fx.room101.id,
      p_guest_name: "Aarav Guest",
      p_guest_phone_e164: "+919876543201",
      p_nightly_tariff: 1800,
      p_planned_checkout_date: tomorrow,
    });
    expect(checkin.error).toBeNull();
    const stayId = checkin.data.stay_id as string;
    const stayToken = checkin.data.stay_session_token as string;
    expect(stayToken).toMatch(/^st_[0-9a-f-]{36}$/i);

    // Operational detail includes matching stay_session_token
    const detail = await env.ownerA1.client.rpc("get_room_operational_detail", {
      p_hotel_id: fx.hotelId,
      p_room_id: fx.room101.id,
    });
    expect(detail.error).toBeNull();
    const parsedDetail = roomOperationalDetailSchema.parse(detail.data);
    expect(parsedDetail.active_stay?.stay_session_token).toBe(stayToken);

    // Public mint returns same stay session token
    const minted = await env.anon.rpc("mint_qr_room_session", {
      p_short_code: fx.room101.short_code,
    });
    expect(minted.error).toBeNull();
    const parsedMint = mintQrSessionResponseSchema.parse(minted.data);
    expect(parsedMint.mode).toBe("stay");
    expect(parsedMint.session_token).toBe(stayToken);

    // Resolve active st_<token>: no wifi_password leaked, increments qr_scan_count
    const resolved = await env.anon.rpc("resolve_qr_session", {
      p_session_token: stayToken,
    });
    expect(resolved.error).toBeNull();
    expect(JSON.stringify(resolved.data)).not.toContain("SecretWifiPassword#99");
    const parsedActive = guestQrSessionResolutionSchema.parse(resolved.data);
    expect(parsedActive.session_expired).toBe(false);
    if (!parsedActive.session_expired) {
      expect(parsedActive.session_mode).toBe("stay");
      expect(parsedActive.room_label).toBe("101");
    }

    const { rows: scanRows } = await env.pg.query<{ qr_scan_count: number; had_qr_activity: boolean }>(
      `SELECT qr_scan_count, had_qr_activity FROM public.stays WHERE id = $1`,
      [stayId],
    );
    expect(scanRows[0]?.had_qr_activity).toBe(true);
    expect(scanRows[0]?.qr_scan_count).toBe(1);

    const checkout = await env.ownerA1.client.rpc("checkout_stay", {
      p_hotel_id: fx.hotelId,
      p_stay_id: stayId,
      p_next_room_status: "cleaning",
    });
    expect(checkout.error).toBeNull();

    // Capture counts AFTER checkout (short_stay_under_8h fires on <8h checkout)
    // and assert re-resolving the expired st_<token> adds ZERO alerts/nudges.
    const alertsAfterCheckout = await env.pg.query<{ cnt: string }>(
      `SELECT COUNT(*)::text AS cnt FROM public.alerts WHERE hotel_id = $1`,
      [fx.hotelId],
    );
    const nudgesAfterCheckout = await env.pg.query<{ cnt: string }>(
      `SELECT COUNT(*)::text AS cnt FROM public.desk_nudges WHERE hotel_id = $1`,
      [fx.hotelId],
    );

    // Re-resolving expired st_<token> returns session_expired: true with ZERO new alerts/nudges
    const expiredRes = await env.anon.rpc("resolve_qr_session", {
      p_session_token: stayToken,
    });
    expect(expiredRes.error).toBeNull();
    const parsedExpired = guestQrSessionResolutionSchema.parse(expiredRes.data);
    expect(parsedExpired.session_expired).toBe(true);
    expect(parsedExpired.room_label).toBe("101");
    expect(parsedExpired.reception_phone).toBe("+919800000088");

    const alertsAfter = await env.pg.query<{ cnt: string }>(
      `SELECT COUNT(*)::text AS cnt FROM public.alerts WHERE hotel_id = $1`,
      [fx.hotelId],
    );
    const nudgesAfter = await env.pg.query<{ cnt: string }>(
      `SELECT COUNT(*)::text AS cnt FROM public.desk_nudges WHERE hotel_id = $1`,
      [fx.hotelId],
    );
    expect(alertsAfter.rows[0]?.cnt).toBe(alertsAfterCheckout.rows[0]?.cnt);
    expect(nudgesAfter.rows[0]?.cnt).toBe(nudgesAfterCheckout.rows[0]?.cnt);
  });

  it("T6H-02: vacant room mints vc_<token>, stays silent on resolve, triggers tripwire on POST, survives check-in, and expires on checkout", async () => {
    const fx = await seedTwoRoomHotel("T02");

    const minted = await env.anon.rpc("mint_qr_room_session", {
      p_short_code: fx.room101.short_code,
    });
    expect(minted.error).toBeNull();
    const parsedMint = mintQrSessionResponseSchema.parse(minted.data);
    expect(parsedMint.mode).toBe("vacant");
    expect(parsedMint.session_token).toMatch(/^vc_[0-9a-f-]{36}$/i);

    // Passive resolve creates ZERO alerts & ZERO nudges, hides wifi_password
    const resolved = await env.anon.rpc("resolve_qr_session", {
      p_session_token: parsedMint.session_token,
    });
    expect(resolved.error).toBeNull();
    expect(JSON.stringify(resolved.data)).not.toContain("SecretWifiPassword#99");
    const parsedActive = guestQrSessionResolutionSchema.parse(resolved.data);
    expect(parsedActive.session_expired).toBe(false);
    if (parsedActive.session_expired) throw new Error("Expected active vacant session");

    const alerts0 = await env.pg.query<{ cnt: string }>(
      `SELECT COUNT(*)::text AS cnt FROM public.alerts WHERE hotel_id = $1`,
      [fx.hotelId],
    );
    const nudges0 = await env.pg.query<{ cnt: string }>(
      `SELECT COUNT(*)::text AS cnt FROM public.desk_nudges WHERE hotel_id = $1`,
      [fx.hotelId],
    );
    expect(alerts0.rows[0]?.cnt).toBe("0");
    expect(nudges0.rows[0]?.cnt).toBe("0");

    // Interactive action on vacant room STILL fires pending_grace alert
    const actionRes = await env.anon.rpc("handle_qr_action", {
      p_qr_token: parsedActive.qr_token,
      p_qr_session_version: parsedActive.qr_session_version,
      p_action_type: "wifi_unlock",
      p_guest_name: "Walkin WiFi",
      p_guest_phone_e164: "+919876543211",
      p_sarai_marketing_opt_in: false,
    });
    expect(actionRes.error).toBeNull();
    const alerts1 = await env.pg.query<{ status: string }>(
      `SELECT status FROM public.alerts WHERE hotel_id = $1`,
      [fx.hotelId],
    );
    expect(alerts1.rows[0]?.status).toBe("pending_grace");

    // Check-in keeps vc_<token> valid (qr_session_version unchanged on check-in)
    const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
    const checkin = await env.ownerA1.client.rpc("create_checkin", {
      p_hotel_id: fx.hotelId,
      p_room_id: fx.room101.id,
      p_guest_name: "Walkin WiFi",
      p_guest_phone_e164: "+919876543211",
      p_nightly_tariff: 1800,
      p_planned_checkout_date: tomorrow,
    });
    expect(checkin.error).toBeNull();

    const stillValid = await env.anon.rpc("resolve_qr_session", {
      p_session_token: parsedMint.session_token,
    });
    expect(stillValid.error).toBeNull();
    expect(guestQrSessionResolutionSchema.parse(stillValid.data).session_expired).toBe(false);

    // Checkout bumps qr_session_version -> vc_<token> expires cleanly
    const checkout = await env.ownerA1.client.rpc("checkout_stay", {
      p_hotel_id: fx.hotelId,
      p_stay_id: checkin.data.stay_id as string,
      p_next_room_status: "vacant",
    });
    expect(checkout.error).toBeNull();

    const afterCheckout = await env.anon.rpc("resolve_qr_session", {
      p_session_token: parsedMint.session_token,
    });
    expect(afterCheckout.error).toBeNull();
    expect(guestQrSessionResolutionSchema.parse(afterCheckout.data).session_expired).toBe(true);
  });

  it("T6H-03: shift_room rotates stay_qr_token so old st_<old> expires and new st_<new> resolves to target room", async () => {
    const fx = await seedTwoRoomHotel("T03");
    const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);

    const checkin = await env.ownerA1.client.rpc("create_checkin", {
      p_hotel_id: fx.hotelId,
      p_room_id: fx.room101.id,
      p_guest_name: "Shift Guest",
      p_guest_phone_e164: "+919876543222",
      p_nightly_tariff: 1800,
      p_planned_checkout_date: tomorrow,
    });
    expect(checkin.error).toBeNull();
    const oldToken = checkin.data.stay_session_token as string;
    const stayId = checkin.data.stay_id as string;

    const shift = await env.ownerA1.client.rpc("shift_room", {
      p_hotel_id: fx.hotelId,
      p_stay_id: stayId,
      p_to_room_id: fx.room102.id,
      p_reason: "Geyser repair",
    });
    expect(shift.error).toBeNull();
    const newToken = shift.data.stay_session_token as string;
    expect(newToken).toMatch(/^st_[0-9a-f-]{36}$/i);
    expect(newToken).not.toBe(oldToken);

    const oldResolved = await env.anon.rpc("resolve_qr_session", {
      p_session_token: oldToken,
    });
    expect(guestQrSessionResolutionSchema.parse(oldResolved.data).session_expired).toBe(true);

    const newResolved = await env.anon.rpc("resolve_qr_session", {
      p_session_token: newToken,
    });
    const parsedNew = guestQrSessionResolutionSchema.parse(newResolved.data);
    expect(parsedNew.session_expired).toBe(false);
    if (!parsedNew.session_expired) {
      expect(parsedNew.room_label).toBe("102");
    }
  });

  it("T6H-04: self check-in approval and status polling return stay_session_token", async () => {
    const fx = await seedTwoRoomHotel("T04");
    const prefix = `pending/${fx.checkinShortCode}/sub-1`;
    const nowIso = new Date().toISOString();
    const tomorrowIso = new Date(Date.now() + 86_400_000).toISOString();

    const submit = await env.anon.rpc("submit_self_checkin_request", {
      p_checkin_short_code: fx.checkinShortCode,
      p_room_id: fx.room101.id,
      p_checkin_mode: "walk_in",
      p_guest_name: "Self Guest",
      p_father_name: "Father Name",
      p_nationality: "Indian",
      p_guest_address: "Mall Road, Dehradun",
      p_guest_phone_e164: "+919876543233",
      p_checkin_datetime: nowIso,
      p_checkout_datetime: tomorrowIso,
      p_coming_from: "Dehradun",
      p_going_to: "Kanatal",
      p_id_type: "passport",
      p_id_front_path: `${prefix}/id-front.jpg`,
      p_signature_path: `${prefix}/signature.png`,
      p_no_vehicle: true,
      p_men_count: 1,
      p_women_count: 1,
      p_boys_count: 0,
      p_girls_count: 0,
    });
    expect(submit.error).toBeNull();
    const reqId = submit.data.request_id as string;

    const approve = await env.ownerA1.client.rpc("approve_self_checkin_request", {
      p_hotel_id: fx.hotelId,
      p_request_id: reqId,
      p_nightly_tariff: 2000,
      p_advance_paid: 500,
      p_advance_payment_mode: "upi",
      p_guest_count: 2,
    });
    expect(approve.error).toBeNull();
    const approvedToken = approve.data.stay_session_token as string;
    expect(approvedToken).toMatch(/^st_[0-9a-f-]{36}$/i);

    const status = await env.anon.rpc("get_self_checkin_status", {
      p_checkin_short_code: fx.checkinShortCode,
      p_request_id: reqId,
    });
    expect(status.error).toBeNull();
    expect(status.data.status).toBe("approved");
    expect(status.data.stay_session_token).toBe(approvedToken);

    // Invalid token format returns expired without raising
    const invalid = await env.anon.rpc("resolve_qr_session", {
      p_session_token: "bad-token",
    });
    expect(invalid.error).toBeNull();
    expect(guestQrSessionResolutionSchema.parse(invalid.data).session_expired).toBe(true);
  });
});
