import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { ownerCheckinRecordsResponseSchema } from "@sarai/shared";
import {
  createTestEnv,
  todayIstDate,
  tomorrowIstDate,
  type TestEnv,
} from "./helpers/test-env";

function addDaysIstDate(days: number): string {
  const base = new Date(`${todayIstDate()}T00:00:00Z`);
  base.setUTCDate(base.getUTCDate() + days);
  return base.toISOString().slice(0, 10);
}

describe("13 — Step 6E Full Staff Check-in Register, Amend Checkout Date & Actual Checkout Timestamp", () => {
  let env: TestEnv;

  beforeAll(async () => {
    env = await createTestEnv();
  });

  afterAll(async () => {
    await env.cleanup();
  });

  it("T6E-01: full staff check-in stores complete register + KYC paths and stays owner-only in records", async () => {
    const subId = randomUUID();
    const frontPath = `${env.hotelA.hotelId}/${subId}/id-front.png`;
    const backPath = `${env.hotelA.hotelId}/${subId}/id-back.png`;
    const sigPath = `${env.hotelA.hotelId}/${subId}/signature.png`;

    const checkinIso = new Date().toISOString();
    const checkoutIso = new Date(Date.now() + 2 * 86_400_000).toISOString();
    const checkoutDate = addDaysIstDate(2);

    const res = await env.frontDeskA.client.rpc("create_checkin", {
      p_hotel_id: env.hotelA.hotelId,
      p_room_id: env.hotelA.rooms.r101.id,
      p_guest_name: "Ankit Rawat",
      p_guest_phone_e164: "+919877665544",
      p_nightly_tariff: 2500,
      p_planned_checkout_date: checkoutDate,
      p_source: "walk_in",
      p_guest_count: 2,
      p_advance_paid: 1000,
      p_advance_payment_mode: "upi",
      p_mutation_uuid: randomUUID(),
      p_register_data: {
        father_name: "Mahesh Rawat",
        nationality: "Indian",
        guest_address: "22 Rajpur Road, Dehradun, UK",
        checkin_datetime: checkinIso,
        checkout_datetime: checkoutIso,
        coming_from: "Dehradun",
        going_to: "Tehri",
        id_type: "aadhaar",
        id_front_path: frontPath,
        id_back_path: backPath,
        vehicle_number: "UK07CD5566",
        signature_path: sigPath,
      },
    });
    expect(res.error).toBeNull();
    const stayId = res.data.stay_id as string;

    // Owner sees every register field
    const ownerRecords = await env.ownerA1.client.rpc("get_owner_checkin_records", {
      p_hotel_id: env.hotelA.hotelId,
      p_search: "Ankit Rawat",
    });
    expect(ownerRecords.error).toBeNull();
    const parsed = ownerCheckinRecordsResponseSchema.parse(ownerRecords.data);
    const rec = parsed.records.find((r) => r.stay_id === stayId)!;
    expect(rec.father_name).toBe("Mahesh Rawat");
    expect(rec.coming_from).toBe("Dehradun");
    expect(rec.going_to).toBe("Tehri");
    expect(rec.vehicle_number).toBe("UK07CD5566");
    expect(rec.id_type).toBe("aadhaar");
    expect(rec.id_front_path).toBe(frontPath);
    expect(rec.id_back_path).toBe(backPath);
    expect(rec.signature_path).toBe(sigPath);
    expect(rec.planned_checkout_date).toBe(checkoutDate);

    // Front Desk remains strictly blocked from Owner guest register (42501)
    const deskAttempt = await env.frontDeskA.client.rpc("get_owner_checkin_records", {
      p_hotel_id: env.hotelA.hotelId,
    });
    expect(deskAttempt.error).not.toBeNull();
    expect(deskAttempt.error?.code).toBe("42501");
  });

  it("T6E-02: amend_stay_financials updates planned_checkout_date & checkout_datetime, logs diff, and does NOT fire false reduced alert", async () => {
    const initialCheckout = tomorrowIstDate();
    const extendedCheckout = addDaysIstDate(3);

    const checkin = await env.frontDeskA.client.rpc("create_checkin", {
      p_hotel_id: env.hotelA.hotelId,
      p_room_id: env.hotelA.rooms.r102.id,
      p_guest_name: "Neha Joshi",
      p_guest_phone_e164: "+919855443322",
      p_nightly_tariff: 2400,
      p_planned_checkout_date: initialCheckout,
      p_source: "walk_in",
      p_guest_count: 2,
      p_advance_paid: 500,
      p_advance_payment_mode: "cash",
      p_mutation_uuid: randomUUID(),
    });
    expect(checkin.error).toBeNull();
    const stayId = checkin.data.stay_id as string;

    // Invalid checkout date before check-in date must fail cleanly
    const badDate = await env.frontDeskA.client.rpc("amend_stay_financials", {
      p_hotel_id: env.hotelA.hotelId,
      p_stay_id: stayId,
      p_new_planned_checkout_date: addDaysIstDate(-2),
      p_reason: "Invalid test date",
    });
    expect(badDate.error?.message).toContain("INVALID_CHECKOUT_DATE");

    // Valid extension without reducing tariff/advance
    const extendRes = await env.frontDeskA.client.rpc("amend_stay_financials", {
      p_hotel_id: env.hotelA.hotelId,
      p_stay_id: stayId,
      p_new_planned_checkout_date: extendedCheckout,
      p_reason: "Guest extended stay by 2 nights",
    });
    expect(extendRes.error).toBeNull();
    expect(extendRes.data.planned_checkout_date).toBe(extendedCheckout);
    expect(extendRes.data.reduced).toBe(false);
    expect(extendRes.data.checkout_datetime).toBeTruthy();

    // Check DB row & activity log diff
    const logRes = await env.pg.query<{
      event_type: string;
      severity: string;
      payload: Record<string, unknown>;
    }>(
      `SELECT event_type, severity, payload
       FROM public.hotel_activity_logs
       WHERE stay_id = $1 AND event_type = 'stay_financials_amended'
       ORDER BY created_at DESC LIMIT 1`,
      [stayId],
    );
    expect(logRes.rows.length).toBe(1);
    expect(logRes.rows[0]!.severity).toBe("amber");
    expect(logRes.rows[0]!.payload.old_planned_checkout_date).toBe(initialCheckout);
    expect(logRes.rows[0]!.payload.new_planned_checkout_date).toBe(extendedCheckout);

    // NO crimson tariff_or_advance_reduced alert
    const alertRes = await env.pg.query(
      `SELECT id FROM public.alerts WHERE stay_id = $1 AND alert_type = 'tariff_or_advance_reduced'`,
      [stayId],
    );
    expect(alertRes.rows.length).toBe(0);

    // Owner records show extended planned_checkout_date
    const recs = await env.ownerA1.client.rpc("get_owner_checkin_records", {
      p_hotel_id: env.hotelA.hotelId,
      p_search: "Neha Joshi",
    });
    expect(recs.error).toBeNull();
    const parsed = ownerCheckinRecordsResponseSchema.parse(recs.data);
    const rec = parsed.records.find((r) => r.stay_id === stayId)!;
    expect(rec.planned_checkout_date).toBe(extendedCheckout);
    expect(rec.checkout_datetime).toBeTruthy();

    // Now perform ACTUAL checkout -> checkout_datetime MUST update to actual checked_out_at
    const beforeCo = Date.now() - 2000;
    const coRes = await env.frontDeskA.client.rpc("checkout_stay", {
      p_hotel_id: env.hotelA.hotelId,
      p_stay_id: stayId,
      p_next_room_status: "cleaning",
      p_mutation_uuid: randomUUID(),
    });
    expect(coRes.error).toBeNull();

    const recsAfter = await env.ownerA1.client.rpc("get_owner_checkin_records", {
      p_hotel_id: env.hotelA.hotelId,
      p_search: "Neha Joshi",
    });
    const afterParsed = ownerCheckinRecordsResponseSchema.parse(recsAfter.data);
    const afterRec = afterParsed.records.find((r) => r.stay_id === stayId)!;
    expect(afterRec.status).toBe("checked_out");
    expect(afterRec.checked_out_at).toBeTruthy();
    expect(afterRec.checkout_datetime).toBe(afterRec.checked_out_at);
    expect(Date.parse(afterRec.checkout_datetime!)).toBeGreaterThanOrEqual(beforeCo);
  });

  it("T6E-03: sync_offline_mutations forwards register_data & new_planned_checkout_date", async () => {
    const checkinUuid = randomUUID();
    const amendUuid = randomUUID();
    const subId = randomUUID();
    const frontPath = `${env.hotelA.hotelId}/${subId}/id-front.png`;
    const sigPath = `${env.hotelA.hotelId}/${subId}/signature.png`;

    const syncCheckin = await env.frontDeskA.client.rpc("sync_offline_mutations", {
      p_hotel_id: env.hotelA.hotelId,
      p_mutations: [
        {
          mutation_uuid: checkinUuid,
          type: "create_checkin",
          client_recorded_at: new Date().toISOString(),
          payload: {
            room_id: env.hotelA.rooms.r103.id,
            guest_name: "Offline Sync Guest",
            guest_phone_e164: "+919844332211",
            nightly_tariff: 2100,
            planned_checkout_date: tomorrowIstDate(),
            source: "walk_in",
            guest_count: 1,
            advance_paid: 0,
            advance_payment_mode: "unpaid",
            register_data: {
              father_name: "Test Offline Father",
              nationality: "Indian",
              guest_address: "Offline Street, Mussoorie",
              coming_from: "Delhi",
              going_to: "Kanatal",
              id_type: "passport",
              id_front_path: frontPath,
              signature_path: sigPath,
            },
          },
        },
      ],
    });
    expect(syncCheckin.error).toBeNull();
    const cRes = (syncCheckin.data.results as Array<{ status: string; result?: { stay_id?: string } }>)[0]!;
    expect(cRes.status).toBe("applied");
    const stayId = cRes.result!.stay_id!;

    const extDate = addDaysIstDate(4);
    const syncAmend = await env.frontDeskA.client.rpc("sync_offline_mutations", {
      p_hotel_id: env.hotelA.hotelId,
      p_mutations: [
        {
          mutation_uuid: amendUuid,
          type: "amend_stay_financials",
          client_recorded_at: new Date().toISOString(),
          payload: {
            stay_id: stayId,
            new_planned_checkout_date: extDate,
            reason: "Offline extension test",
          },
        },
      ],
    });
    expect(syncAmend.error).toBeNull();
    const aRes = (syncAmend.data.results as Array<{ status: string }>)[0]!;
    expect(aRes.status).toBe("applied");

    const dbRow = await env.pg.query<{
      father_name: string;
      planned_checkout_date: string;
      signature_path: string;
      id_type: string;
    }>(
      `SELECT father_name, planned_checkout_date::text, signature_path, id_type
       FROM public.stays WHERE id = $1`,
      [stayId],
    );
    expect(dbRow.rows[0]!.father_name).toBe("Test Offline Father");
    expect(dbRow.rows[0]!.id_type).toBe("passport");
    expect(dbRow.rows[0]!.signature_path).toBe(sigPath);
    expect(dbRow.rows[0]!.planned_checkout_date).toBe(extDate);

    // Confirm todayIstDate helper import is clean
    expect(todayIstDate()).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});
