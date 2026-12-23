import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import {
  ownerCheckinRecordsResponseSchema,
  roomOperationalDetailSchema,
} from "@sarai/shared";
import { createTestEnv, todayIstDate, type TestEnv } from "./helpers/test-env";

function addDaysIstDate(days: number): string {
  const base = new Date(`${todayIstDate()}T00:00:00Z`);
  base.setUTCDate(base.getUTCDate() + days);
  return base.toISOString().slice(0, 10);
}

describe("14 — Step 6F Guest Demographics (Men / Women / Boys / Girls)", () => {
  let env: TestEnv;

  beforeAll(async () => {
    env = await createTestEnv();
  });

  afterAll(async () => {
    await env.cleanup();
  });

  it("T6F-01: create_checkin persists demographics, derives guest_count, and rejects all-zero breakdown", async () => {
    const subId = randomUUID();
    const frontPath = `${env.hotelA.hotelId}/${subId}/id-front.png`;
    const backPath = `${env.hotelA.hotelId}/${subId}/id-back.png`;
    const sigPath = `${env.hotelA.hotelId}/${subId}/signature.png`;

    // All-zero demographics MUST be rejected
    const bad = await env.frontDeskA.client.rpc("create_checkin", {
      p_hotel_id: env.hotelA.hotelId,
      p_room_id: env.hotelA.rooms.r101.id,
      p_guest_name: "Zero Guest",
      p_guest_phone_e164: "+919871112233",
      p_nightly_tariff: 2500,
      p_planned_checkout_date: addDaysIstDate(1),
      p_source: "walk_in",
      p_guest_count: 1,
      p_advance_paid: 0,
      p_advance_payment_mode: "unpaid",
      p_mutation_uuid: randomUUID(),
      p_register_data: {
        father_name: "Test Father",
        nationality: "Indian",
        guest_address: "Test Address, Dehradun",
        coming_from: "Delhi",
        going_to: "Dhanaulti",
        id_type: "aadhaar",
        id_front_path: frontPath,
        id_back_path: backPath,
        signature_path: sigPath,
        men_count: 0,
        women_count: 0,
        boys_count: 0,
        girls_count: 0,
      },
    });
    expect(bad.error?.message).toContain("INVALID_GUEST_COUNT");

    // Valid breakdown: 2 men, 1 woman, 1 boy, 0 girls => guest_count = 4
    const ok = await env.frontDeskA.client.rpc("create_checkin", {
      p_hotel_id: env.hotelA.hotelId,
      p_room_id: env.hotelA.rooms.r101.id,
      p_guest_name: "Family Rawat",
      p_guest_phone_e164: "+919871112244",
      p_nightly_tariff: 2600,
      p_planned_checkout_date: addDaysIstDate(2),
      p_source: "walk_in",
      p_guest_count: 2, // RPC must derive 4 from breakdown
      p_advance_paid: 500,
      p_advance_payment_mode: "upi",
      p_mutation_uuid: randomUUID(),
      p_register_data: {
        father_name: "Devendra Rawat",
        nationality: "Indian",
        guest_address: "18 Mall Road, Mussoorie",
        coming_from: "Dehradun",
        going_to: "Kanatal",
        id_type: "aadhaar",
        id_front_path: frontPath,
        id_back_path: backPath,
        signature_path: sigPath,
        men_count: 2,
        women_count: 1,
        boys_count: 1,
        girls_count: 0,
      },
    });
    expect(ok.error).toBeNull();
    const stayId = ok.data.stay_id as string;

    const detail = await env.frontDeskA.client.rpc("get_room_operational_detail", {
      p_hotel_id: env.hotelA.hotelId,
      p_room_id: env.hotelA.rooms.r101.id,
    });
    expect(detail.error).toBeNull();
    const parsedDetail = roomOperationalDetailSchema.parse(detail.data);
    expect(parsedDetail.active_stay?.guest_count).toBe(4);
    expect(parsedDetail.active_stay?.men_count).toBe(2);
    expect(parsedDetail.active_stay?.women_count).toBe(1);
    expect(parsedDetail.active_stay?.boys_count).toBe(1);
    expect(parsedDetail.active_stay?.girls_count).toBe(0);

    const recs = await env.ownerA1.client.rpc("get_owner_checkin_records", {
      p_hotel_id: env.hotelA.hotelId,
      p_search: "Family Rawat",
    });
    expect(recs.error).toBeNull();
    const parsedRecs = ownerCheckinRecordsResponseSchema.parse(recs.data);
    const rec = parsedRecs.records.find((r) => r.stay_id === stayId)!;
    expect(rec.guest_count).toBe(4);
    expect(rec.men_count).toBe(2);
    expect(rec.women_count).toBe(1);
    expect(rec.boys_count).toBe(1);
    expect(rec.girls_count).toBe(0);
  });

  it("T6F-02: self check-in request -> approve copies men/women/boys/girls into stays and rejects all-zero", async () => {
    const codeRes = await env.pg.query<{ checkin_short_code: string }>(
      `SELECT checkin_short_code FROM public.hotels WHERE id = $1`,
      [env.hotelA.hotelId],
    );
    const hotelCode = codeRes.rows[0]!.checkin_short_code;
    const subId = randomUUID();
    const prefix = `pending/${hotelCode}/${subId}`;
    const checkinIso = new Date().toISOString();
    const checkoutIso = new Date(Date.now() + 86_400_000).toISOString();

    const zeroReq = await env.anon.rpc("submit_self_checkin_request", {
      p_checkin_short_code: hotelCode,
      p_room_id: env.hotelA.rooms.r102.id,
      p_checkin_mode: "walk_in",
      p_guest_name: "Zero Self",
      p_father_name: "Zero Father",
      p_nationality: "Indian",
      p_guest_address: "Test Lane, Delhi",
      p_guest_phone_e164: "+919822223344",
      p_checkin_datetime: checkinIso,
      p_checkout_datetime: checkoutIso,
      p_coming_from: "Delhi",
      p_going_to: "Dhanaulti",
      p_id_type: "passport",
      p_id_front_path: `${prefix}/id-front.jpg`,
      p_signature_path: `${prefix}/signature.png`,
      p_booking_id: undefined,
      p_id_back_path: undefined,
      p_vehicle_number: undefined,
      p_no_vehicle: true,
      p_men_count: 0,
      p_women_count: 0,
      p_boys_count: 0,
      p_girls_count: 0,
    });
    expect(zeroReq.error?.message).toContain("INVALID_GUEST_COUNT");

    const validReq = await env.anon.rpc("submit_self_checkin_request", {
      p_checkin_short_code: hotelCode,
      p_room_id: env.hotelA.rooms.r102.id,
      p_checkin_mode: "walk_in",
      p_guest_name: "Self Family Bisht",
      p_father_name: "Harish Bisht",
      p_nationality: "Indian",
      p_guest_address: "21 Clock Tower, Dehradun",
      p_guest_phone_e164: "+919822223355",
      p_checkin_datetime: checkinIso,
      p_checkout_datetime: checkoutIso,
      p_coming_from: "Dehradun",
      p_going_to: "Chamba",
      p_id_type: "passport",
      p_id_front_path: `${prefix}/id-front.jpg`,
      p_signature_path: `${prefix}/signature.png`,
      p_booking_id: undefined,
      p_id_back_path: undefined,
      p_vehicle_number: undefined,
      p_no_vehicle: true,
      p_men_count: 1,
      p_women_count: 2,
      p_boys_count: 0,
      p_girls_count: 1,
    });
    expect(validReq.error).toBeNull();
    const requestId = validReq.data.request_id as string;

    const pendingDetail = await env.frontDeskA.client.rpc("get_room_operational_detail", {
      p_hotel_id: env.hotelA.hotelId,
      p_room_id: env.hotelA.rooms.r102.id,
    });
    expect(pendingDetail.error).toBeNull();
    const parsedPending = roomOperationalDetailSchema.parse(pendingDetail.data);
    expect(parsedPending.pending_self_checkin?.men_count).toBe(1);
    expect(parsedPending.pending_self_checkin?.women_count).toBe(2);
    expect(parsedPending.pending_self_checkin?.boys_count).toBe(0);
    expect(parsedPending.pending_self_checkin?.girls_count).toBe(1);

    const approve = await env.frontDeskA.client.rpc("approve_self_checkin_request", {
      p_hotel_id: env.hotelA.hotelId,
      p_request_id: requestId,
      p_nightly_tariff: 2500,
      p_advance_paid: 1000,
      p_advance_payment_mode: "upi",
      p_guest_count: 2, // Must be overridden by sum = 4
    });
    expect(approve.error).toBeNull();
    const stayId = approve.data.stay_id as string;

    const recs = await env.ownerA1.client.rpc("get_owner_checkin_records", {
      p_hotel_id: env.hotelA.hotelId,
      p_search: "Self Family Bisht",
    });
    expect(recs.error).toBeNull();
    const parsedRecs = ownerCheckinRecordsResponseSchema.parse(recs.data);
    const rec = parsedRecs.records.find((r) => r.stay_id === stayId)!;
    expect(rec.guest_count).toBe(4);
    expect(rec.men_count).toBe(1);
    expect(rec.women_count).toBe(2);
    expect(rec.boys_count).toBe(0);
    expect(rec.girls_count).toBe(1);
  });
});
