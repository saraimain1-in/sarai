import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import {
  frontDeskHomePayloadSchema,
  ownerCheckinRecordsResponseSchema,
  ownerHomePayloadSchema,
  roomOperationalDetailSchema,
} from "@sarai/shared";
import {
  createTestEnv,
  todayIstDate,
  tomorrowIstDate,
  type TestEnv,
} from "./helpers/test-env";

describe("12 — Step 6C Digital Guest Register, Private guest-kyc Storage, Hotel Self-Check-in QR & Owner Records", () => {
  let env: TestEnv;
  let hotelACheckinCode = "";
  let hotelBCheckinCode = "";

  const TINY_PNG = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
    "base64",
  );

  beforeAll(async () => {
    env = await createTestEnv();
    const res = await env.pg.query<{ id: string; checkin_short_code: string }>(
      `SELECT id, checkin_short_code FROM public.hotels WHERE id = ANY($1::uuid[])`,
      [[env.hotelA.hotelId, env.hotelB.hotelId]],
    );
    hotelACheckinCode = res.rows.find((r) => r.id === env.hotelA.hotelId)!.checkin_short_code;
    hotelBCheckinCode = res.rows.find((r) => r.id === env.hotelB.hotelId)!.checkin_short_code;
  });

  afterAll(async () => {
    await env.cleanup();
  });

  it("T6C-01: resolve_hotel_checkin_qr returns only active vacant/cleaning rooms and masks booking phone", async () => {
    expect(hotelACheckinCode).toMatch(/^h-[0-9a-f]{8}$/);

    // Mark r103 occupied and add + mark room 104 maintenance (Do Not Book)
    await env.frontDeskA.client.rpc("create_checkin", {
      p_hotel_id: env.hotelA.hotelId,
      p_room_id: env.hotelA.rooms.r103.id,
      p_guest_name: "In House Guest",
      p_guest_phone_e164: "+919811110001",
      p_nightly_tariff: 2000,
      p_planned_checkout_date: tomorrowIstDate(),
      p_source: "walk_in",
      p_guest_count: 2,
      p_mutation_uuid: randomUUID(),
    });
    const r104Res = await env.ownerA1.client.rpc("add_hotel_room", {
      p_hotel_id: env.hotelA.hotelId,
      p_label: "104",
      p_tier: "standard",
      p_floor_rate_off_season: 1500,
      p_floor_rate_peak_season: 2800,
    });
    expect(r104Res.error).toBeNull();
    const r104Id = r104Res.data.id as string;
    await env.ownerA1.client.rpc("set_room_status", {
      p_hotel_id: env.hotelA.hotelId,
      p_room_id: r104Id,
      p_status: "maintenance",
    });

    // Confirmed booking on r102
    const bk = await env.frontDeskA.client.rpc("create_booking", {
      p_hotel_id: env.hotelA.hotelId,
      p_room_id: env.hotelA.rooms.r102.id,
      p_guest_name: "Priya Sharma",
      p_guest_phone_e164: "+919876544321",
      p_check_in_date: todayIstDate(),
      p_planned_checkout_date: tomorrowIstDate(),
      p_quoted_tariff: 2400,
      p_advance_paid: 500,
      p_advance_payment_mode: "upi",
      p_source: "booking",
      p_mutation_uuid: randomUUID(),
    });
    expect(bk.error).toBeNull();

    const qr = await env.anon.rpc("resolve_hotel_checkin_qr", {
      p_checkin_short_code: hotelACheckinCode,
    });
    expect(qr.error).toBeNull();
    const rooms = qr.data.rooms as Array<{
      id: string;
      label: string;
      has_confirmed_booking: boolean;
      booking_preview: { guest_name: string; masked_phone: string } | null;
    }>;

    // Occupied r103 and maintenance r104 MUST be omitted
    expect(rooms.some((r) => r.id === env.hotelA.rooms.r103.id)).toBe(false);
    expect(rooms.some((r) => r.id === r104Id)).toBe(false);

    // Booked r102 shows masked phone ONLY — never raw phone number
    const r102 = rooms.find((r) => r.id === env.hotelA.rooms.r102.id)!;
    expect(r102.has_confirmed_booking).toBe(true);
    expect(r102.booking_preview?.guest_name).toBe("Priya Sharma");
    expect(r102.booking_preview?.masked_phone).toBe("******4321");
    expect(JSON.stringify(qr.data)).not.toContain("9876544321");
  });

  it("T6C-02: guest-kyc Storage RLS allows anon INSERT under valid hotel pending path only, blocks anon SELECT, and enforces passport/vehicle rules", async () => {
    const subId = randomUUID();
    const frontPath = `pending/${hotelACheckinCode}/${subId}/id-front.png`;
    const backPath = `pending/${hotelACheckinCode}/${subId}/id-back.png`;
    const sigPath = `pending/${hotelACheckinCode}/${subId}/signature.png`;

    const upFront = await env.anon.storage
      .from("guest-kyc")
      .upload(frontPath, TINY_PNG, { contentType: "image/png", upsert: false });
    expect(upFront.error).toBeNull();

    // Invalid hotel code upload MUST be rejected by RLS
    const badUpload = await env.anon.storage
      .from("guest-kyc")
      .upload(`pending/h-00000000/${subId}/id-front.png`, TINY_PNG, {
        contentType: "image/png",
        upsert: false,
      });
    expect(badUpload.error).not.toBeNull();

    // anon cannot read/sign from private guest-kyc
    const anonSign = await env.anon.storage.from("guest-kyc").createSignedUrl(frontPath, 60);
    expect(anonSign.data?.signedUrl ?? null).toBeNull();

    // Cross-hotel KYC path rejected by submit_self_checkin_request
    const badPathRes = await env.anon.rpc("submit_self_checkin_request", {
      p_checkin_short_code: hotelACheckinCode,
      p_room_id: env.hotelA.rooms.r101.id,
      p_checkin_mode: "walk_in",
      p_guest_name: "Bad Path Guest",
      p_father_name: "Test Father",
      p_nationality: "Indian",
      p_guest_address: "12 Mall Road, Dehradun",
      p_guest_phone_e164: "+919822001100",
      p_checkin_datetime: new Date().toISOString(),
      p_checkout_datetime: new Date(Date.now() + 86_400_000).toISOString(),
      p_coming_from: "Dehradun",
      p_going_to: "Mussoorie",
      p_id_type: "passport",
      p_id_front_path: `pending/${hotelBCheckinCode}/${subId}/id-front.png`,
      p_signature_path: sigPath,
      p_no_vehicle: true,
    });
    expect(badPathRes.error?.message).toContain("INVALID_KYC_PATH");

    // Aadhaar requires id_back_path
    const noBackAadhaar = await env.anon.rpc("submit_self_checkin_request", {
      p_checkin_short_code: hotelACheckinCode,
      p_room_id: env.hotelA.rooms.r101.id,
      p_checkin_mode: "walk_in",
      p_guest_name: "No Back Aadhaar",
      p_father_name: "Father Name",
      p_nationality: "Indian",
      p_guest_address: "12 Mall Road, Dehradun",
      p_guest_phone_e164: "+919822001101",
      p_checkin_datetime: new Date().toISOString(),
      p_checkout_datetime: new Date(Date.now() + 86_400_000).toISOString(),
      p_coming_from: "Dehradun",
      p_going_to: "Dhanaulti",
      p_id_type: "aadhaar",
      p_id_front_path: frontPath,
      p_id_back_path: null,
      p_signature_path: sigPath,
      p_no_vehicle: true,
    });
    expect(noBackAadhaar.error?.message).toContain("ID_BACK_REQUIRED");

    // no_vehicle = false requires vehicle_number
    const noVeh = await env.anon.rpc("submit_self_checkin_request", {
      p_checkin_short_code: hotelACheckinCode,
      p_room_id: env.hotelA.rooms.r101.id,
      p_checkin_mode: "walk_in",
      p_guest_name: "No Vehicle Guest",
      p_father_name: "Father Name",
      p_nationality: "Indian",
      p_guest_address: "12 Mall Road, Dehradun",
      p_guest_phone_e164: "+919822001102",
      p_checkin_datetime: new Date().toISOString(),
      p_checkout_datetime: new Date(Date.now() + 86_400_000).toISOString(),
      p_coming_from: "Dehradun",
      p_going_to: "Dhanaulti",
      p_id_type: "passport",
      p_id_front_path: frontPath,
      p_signature_path: sigPath,
      p_no_vehicle: false,
      p_vehicle_number: "",
    });
    expect(noVeh.error?.message).toContain("VEHICLE_NUMBER_REQUIRED");

    // Passport with null id_back_path & no_vehicle = true succeeds
    await env.anon.storage
      .from("guest-kyc")
      .upload(sigPath, TINY_PNG, { contentType: "image/png", upsert: false });
    await env.anon.storage
      .from("guest-kyc")
      .upload(backPath, TINY_PNG, { contentType: "image/png", upsert: false });

    const okPassport = await env.anon.rpc("submit_self_checkin_request", {
      p_checkin_short_code: hotelACheckinCode,
      p_room_id: env.hotelA.rooms.r101.id,
      p_checkin_mode: "walk_in",
      p_guest_name: "Passport Guest",
      p_father_name: "Passport Father",
      p_nationality: "British",
      p_guest_address: "London SW1",
      p_guest_phone_e164: "+919822001103",
      p_checkin_datetime: new Date().toISOString(),
      p_checkout_datetime: new Date(Date.now() + 86_400_000).toISOString(),
      p_coming_from: "Delhi",
      p_going_to: "Kanatal",
      p_id_type: "passport",
      p_id_front_path: frontPath,
      p_id_back_path: null,
      p_signature_path: sigPath,
      p_no_vehicle: true,
    });
    expect(okPassport.error).toBeNull();
    expect(okPassport.data.status).toBe("pending");
  });

  it("T6C-03: Walk-in & Booking self-check-in approval preserves below_floor_tariff alert and revokes Front Desk KYC access post-approval", async () => {
    const subId = randomUUID();
    const frontPath = `pending/${hotelACheckinCode}/${subId}/id-front.png`;
    const backPath = `pending/${hotelACheckinCode}/${subId}/id-back.png`;
    const sigPath = `pending/${hotelACheckinCode}/${subId}/signature.png`;

    await env.anon.storage.from("guest-kyc").upload(frontPath, TINY_PNG, { contentType: "image/png", upsert: false });
    await env.anon.storage.from("guest-kyc").upload(backPath, TINY_PNG, { contentType: "image/png", upsert: false });
    await env.anon.storage.from("guest-kyc").upload(sigPath, TINY_PNG, { contentType: "image/png", upsert: false });

    const qr = await env.anon.rpc("resolve_hotel_checkin_qr", {
      p_checkin_short_code: hotelACheckinCode,
    });
    const r102Info = (qr.data.rooms as Array<{ id: string; booking_preview: { booking_id: string } | null }>).find(
      (r) => r.id === env.hotelA.rooms.r102.id,
    )!;

    const sub = await env.anon.rpc("submit_self_checkin_request", {
      p_checkin_short_code: hotelACheckinCode,
      p_room_id: env.hotelA.rooms.r102.id,
      p_checkin_mode: "booking",
      p_booking_id: r102Info.booking_preview!.booking_id,
      p_guest_name: "Amit Sharma (Husband)",
      p_father_name: "Ramesh Sharma",
      p_nationality: "Indian",
      p_guest_address: "42 Rajpur Road, Dehradun",
      p_guest_phone_e164: "+919876544322",
      p_checkin_datetime: new Date().toISOString(),
      p_checkout_datetime: new Date(Date.now() + 86_400_000).toISOString(),
      p_coming_from: "Dehradun",
      p_going_to: "Tehri",
      p_id_type: "aadhaar",
      p_id_front_path: frontPath,
      p_id_back_path: backPath,
      p_vehicle_number: "UK07AB9876",
      p_no_vehicle: false,
      p_signature_path: sigPath,
    });
    expect(sub.error).toBeNull();
    const requestId = sub.data.request_id as string;

    // Front Desk sees pending_checkins on home payload & pending_self_checkin in room detail
    const deskHome = frontDeskHomePayloadSchema.parse(
      (
        await env.frontDeskA.client.rpc("get_role_home_payload", {
          p_hotel_id: env.hotelA.hotelId,
          p_requested_role: "front_desk",
        })
      ).data,
    );
    expect(deskHome.checkin_short_code).toBe(hotelACheckinCode);
    expect(deskHome.pending_checkins.some((p) => p.id === requestId)).toBe(true);

    const detail = roomOperationalDetailSchema.parse(
      (
        await env.frontDeskA.client.rpc("get_room_operational_detail", {
          p_hotel_id: env.hotelA.hotelId,
          p_room_id: env.hotelA.rooms.r102.id,
        })
      ).data,
    );
    expect(detail.pending_self_checkin?.id).toBe(requestId);

    // While PENDING, Front Desk CAN sign the KYC photo to verify identity
    const deskPendingSign = await env.frontDeskA.client.storage
      .from("guest-kyc")
      .createSignedUrl(frontPath, 60);
    expect(deskPendingSign.error).toBeNull();
    expect(deskPendingSign.data?.signedUrl).toBeTruthy();

    // Approve BELOW floor tariff (100 < floor rate) -> preserves Crimson alert
    const approve = await env.frontDeskA.client.rpc("approve_self_checkin_request", {
      p_hotel_id: env.hotelA.hotelId,
      p_request_id: requestId,
      p_nightly_tariff: 100,
      p_advance_paid: 50,
      p_advance_payment_mode: "upi",
      p_guest_count: 2,
    });
    expect(approve.error).toBeNull();
    expect(approve.data.room_short_code).toBeTruthy();

    // Guest status endpoint now returns approved + room_short_code
    const status = await env.anon.rpc("get_self_checkin_status", {
      p_checkin_short_code: hotelACheckinCode,
      p_request_id: requestId,
    });
    expect(status.error).toBeNull();
    expect(status.data.status).toBe("approved");
    expect(status.data.room_short_code).toBe(approve.data.room_short_code);

    // AFTER approval (Checkpoint 6M), Front Desk keeps own-hotel KYC access for the Check-In Register,
    // while Kitchen and Hotel B Front Desk remain strictly denied.
    const deskAfterSign = await env.frontDeskA.client.storage
      .from("guest-kyc")
      .createSignedUrl(frontPath, 60);
    expect(deskAfterSign.error).toBeNull();
    expect(deskAfterSign.data?.signedUrl).toBeTruthy();

    const kitchenSign = await env.kitchenA.client.storage
      .from("guest-kyc")
      .createSignedUrl(frontPath, 60);
    expect(kitchenSign.data?.signedUrl ?? null).toBeNull();

    const crossDeskSign = await env.frontDeskB.client.storage
      .from("guest-kyc")
      .createSignedUrl(frontPath, 60);
    expect(crossDeskSign.data?.signedUrl ?? null).toBeNull();

    const ownerSign = await env.ownerA1.client.storage
      .from("guest-kyc")
      .createSignedUrl(frontPath, 60);
    expect(ownerSign.error).toBeNull();
    expect(ownerSign.data?.signedUrl).toBeTruthy();

    // Owner home payload includes checkin_short_code + below_floor_tariff alert
    const ownerHome = ownerHomePayloadSchema.parse(
      (
        await env.ownerA1.client.rpc("get_role_home_payload", {
          p_hotel_id: env.hotelA.hotelId,
          p_requested_role: "owner",
        })
      ).data,
    );
    expect(ownerHome.checkin_short_code).toBe(hotelACheckinCode);
    expect(ownerHome.alerts.some((a) => a.alert_type === "below_floor_tariff")).toBe(true);
  });

  it("T6C-04: get_owner_checkin_records is strictly Owner-only (42501 for Desk/Kitchen/Hotel B) and includes manual register data", async () => {
    for (const denied of [env.frontDeskA.client, env.kitchenA.client, env.ownerB.client]) {
      const bad = await denied.rpc("get_owner_checkin_records", {
        p_hotel_id: env.hotelA.hotelId,
      });
      expect(bad.error?.code).toBe("42501");
    }

    // Manual staff check-in with optional p_register_data
    const r105 = await env.ownerA1.client.rpc("add_hotel_room", {
      p_hotel_id: env.hotelA.hotelId,
      p_label: "105",
      p_tier: "standard",
      p_floor_rate_off_season: 1500,
      p_floor_rate_peak_season: 2800,
    });
    const manualCi = await env.frontDeskA.client.rpc("create_checkin", {
      p_hotel_id: env.hotelA.hotelId,
      p_room_id: r105.data.id,
      p_guest_name: "Manual Register Guest",
      p_guest_phone_e164: "+919811223344",
      p_nightly_tariff: 1800,
      p_planned_checkout_date: tomorrowIstDate(),
      p_source: "walk_in",
      p_guest_count: 2,
      p_mutation_uuid: randomUUID(),
      p_register_data: {
        father_name: "Suresh Kumar",
        vehicle_number: "DL01CA1234",
        coming_from: "Delhi",
      },
    });
    expect(manualCi.error).toBeNull();

    const recs = ownerCheckinRecordsResponseSchema.parse(
      (
        await env.ownerA1.client.rpc("get_owner_checkin_records", {
          p_hotel_id: env.hotelA.hotelId,
          p_search: "DL01CA1234",
        })
      ).data,
    );
    expect(recs.records.length).toBe(1);
    expect(recs.records[0]!.guest_name).toBe("Manual Register Guest");
    expect(recs.records[0]!.father_name).toBe("Suresh Kumar");

    // Date filter: today returns the stay, future range returns 0 records
    const todayRecs = ownerCheckinRecordsResponseSchema.parse(
      (
        await env.ownerA1.client.rpc("get_owner_checkin_records", {
          p_hotel_id: env.hotelA.hotelId,
          p_search: "DL01CA1234",
          p_from_date: todayIstDate(),
          p_to_date: todayIstDate(),
        })
      ).data,
    );
    expect(todayRecs.records.length).toBe(1);

    const futureRecs = ownerCheckinRecordsResponseSchema.parse(
      (
        await env.ownerA1.client.rpc("get_owner_checkin_records", {
          p_hotel_id: env.hotelA.hotelId,
          p_from_date: "2099-01-01",
          p_to_date: "2099-01-31",
        })
      ).data,
    );
    expect(futureRecs.records.length).toBe(0);

    // Kitchen and Hotel B see 0 rows on self_checkin_requests
    const kitchenSelect = await env.kitchenA.client
      .from("self_checkin_requests")
      .select("id")
      .eq("hotel_id", env.hotelA.hotelId);
    expect(kitchenSelect.data ?? []).toHaveLength(0);

    const otherHotelSelect = await env.ownerB.client
      .from("self_checkin_requests")
      .select("id")
      .eq("hotel_id", env.hotelA.hotelId);
    expect(otherHotelSelect.data ?? []).toHaveLength(0);
  });

  it("T6C-05: reject_self_checkin_request sets status=rejected and hides room_short_code", async () => {
    const pendingRes = await env.pg.query<{ id: string }>(
      `SELECT id FROM public.self_checkin_requests
       WHERE hotel_id = $1 AND status = 'pending' LIMIT 1`,
      [env.hotelA.hotelId],
    );
    const reqId = pendingRes.rows[0]!.id;

    const rej = await env.frontDeskA.client.rpc("reject_self_checkin_request", {
      p_hotel_id: env.hotelA.hotelId,
      p_request_id: reqId,
      p_reason: "Blurry passport photo",
    });
    expect(rej.error).toBeNull();
    expect(rej.data.rejected).toBe(true);

    const status = await env.anon.rpc("get_self_checkin_status", {
      p_checkin_short_code: hotelACheckinCode,
      p_request_id: reqId,
    });
    expect(status.error).toBeNull();
    expect(status.data.status).toBe("rejected");
    expect(status.data.room_short_code).toBeNull();
    expect(status.data.rejection_reason).toBe("Blurry passport photo");
  });
});
