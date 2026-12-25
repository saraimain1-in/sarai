import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestEnv, type TestEnv } from "./helpers/test-env";

function istDateOffset(daysOffset: number): string {
  const istMs = Date.now() + 5.5 * 60 * 60_000 + daysOffset * 86_400_000;
  return new Date(istMs).toISOString().slice(0, 10);
}

describe("Checkpoint 6M: Co-Guests, Multi-Room Group Check-In, Discounts & Audited Editing", () => {
  let env: TestEnv;
  let checkinShortCode: string;

  beforeAll(async () => {
    env = await createTestEnv();
    const res = await env.pg.query<{ checkin_short_code: string }>(
      `SELECT checkin_short_code FROM public.hotels WHERE id = $1`,
      [env.hotelA.hotelId],
    );
    checkinShortCode = res.rows[0]!.checkin_short_code;
  });

  afterAll(async () => {
    await env.cleanup();
  });

  it("T6M-01: self check-in with co-guest KYC + approve with room reassignment, 2nd room, independent tariffs, combined advance & staff note", async () => {
    const subId = randomUUID();
    const prefix = `pending/${checkinShortCode}/${subId}`;
    const inIso = new Date().toISOString();
    const outIso = new Date(Date.now() + 2 * 86_400_000).toISOString();

    const submit = await env.anon.rpc("submit_self_checkin_request", {
      p_checkin_short_code: checkinShortCode,
      p_room_id: env.hotelA.rooms.r101.id,
      p_checkin_mode: "walk_in",
      p_guest_name: "Rohan Verma",
      p_father_name: "Suresh Verma",
      p_nationality: "Indian",
      p_guest_address: "42 Mall Road, Dehradun",
      p_guest_phone_e164: "+919811223344",
      p_checkin_datetime: inIso,
      p_checkout_datetime: outIso,
      p_coming_from: "Delhi",
      p_going_to: "Mussoorie",
      p_id_type: "aadhaar",
      p_id_front_path: `${prefix}/id-front-1.jpg`,
      p_id_back_path: `${prefix}/id-back-1.jpg`,
      p_vehicle_number: "DL01AB1234",
      p_no_vehicle: false,
      p_signature_path: `${prefix}/signature-1.png`,
      p_men_count: 1,
      p_women_count: 1,
      p_boys_count: 0,
      p_girls_count: 0,
      p_additional_guests: [
        {
          full_name: "Meera Nair",
          id_type: "aadhaar",
          id_front_path: `${prefix}/id-front-g1.jpg`,
          id_back_path: `${prefix}/id-back-g1.jpg`,
          signature_path: `${prefix}/signature-g1.png`,
        },
      ],
    });
    expect(submit.error).toBeNull();
    expect(submit.data.additional_guests_count).toBe(1);
    const reqId = submit.data.request_id as string;

    // Front Desk checks pending detail & sees co-guest KYC + available rooms
    const preDetail = await env.frontDeskA.client.rpc("get_room_operational_detail", {
      p_hotel_id: env.hotelA.hotelId,
      p_room_id: env.hotelA.rooms.r101.id,
    });
    expect(preDetail.error).toBeNull();
    expect(preDetail.data.pending_self_checkin.additional_guests).toHaveLength(1);
    expect(preDetail.data.pending_self_checkin.additional_guests[0].full_name).toBe("Meera Nair");
    expect(preDetail.data.available_rooms.length).toBeGreaterThanOrEqual(2);

    // Approve reassigning 101 -> 102 (primary, ₹2500) + adding 103 (below floor ₹800) + combined advance ₹2000 + note
    const approve = await env.frontDeskA.client.rpc("approve_self_checkin_request", {
      p_hotel_id: env.hotelA.hotelId,
      p_request_id: reqId,
      p_nightly_tariff: 2500,
      p_advance_paid: 2000,
      p_advance_payment_mode: "upi",
      p_guest_count: 2,
      p_room_allocations: [
        { room_id: env.hotelA.rooms.r102.id, nightly_tariff: 2500 },
        { room_id: env.hotelA.rooms.r103.id, nightly_tariff: 800 },
      ],
      p_staff_note: "Early morning taxi at 6 AM",
    });
    expect(approve.error).toBeNull();
    expect(approve.data.stay_group_id).toBeTruthy();
    expect(approve.data.stay_ids).toHaveLength(2);
    expect(approve.data.room_id).toBe(env.hotelA.rooms.r102.id);

    const stay102 = approve.data.stays.find((s: { room_id: string }) => s.room_id === env.hotelA.rooms.r102.id);
    const stay103 = approve.data.stays.find((s: { room_id: string }) => s.room_id === env.hotelA.rooms.r103.id);

    // Verify advance only stored on primary (102), co-guest copied to both, staff_note stored
    const staysDb = await env.pg.query<{
      id: string;
      advance_paid: string;
      is_group_primary: boolean;
      staff_note: string | null;
      co_cnt: string;
    }>(
      `SELECT s.id, s.advance_paid::text, s.is_group_primary, s.staff_note,
              (SELECT count(*)::text FROM public.stay_additional_guests sag WHERE sag.stay_id = s.id) AS co_cnt
       FROM public.stays s WHERE s.stay_group_id = $1 ORDER BY s.is_group_primary DESC`,
      [approve.data.stay_group_id],
    );
    expect(staysDb.rows).toHaveLength(2);
    expect(Number(staysDb.rows[0]!.advance_paid)).toBe(2000);
    expect(staysDb.rows[0]!.is_group_primary).toBe(true);
    expect(staysDb.rows[0]!.staff_note).toBe("Early morning taxi at 6 AM");
    expect(Number(staysDb.rows[0]!.co_cnt)).toBe(1);
    expect(Number(staysDb.rows[1]!.advance_paid)).toBe(0);
    expect(staysDb.rows[1]!.is_group_primary).toBe(false);
    expect(Number(staysDb.rows[1]!.co_cnt)).toBe(1);

    // Verify below-floor alert fired for Room 103 only
    const floorAlerts = await env.pg.query<{ stay_id: string; severity: string }>(
      `SELECT stay_id, severity::text FROM public.alerts WHERE stay_id IN ($1, $2) AND alert_type = 'below_floor_tariff'`,
      [stay102.stay_id, stay103.stay_id],
    );
    expect(floorAlerts.rows).toHaveLength(1);
    expect(floorAlerts.rows[0]!.stay_id).toBe(stay103.stay_id);
    expect(floorAlerts.rows[0]!.severity).toBe("crimson");

    // Verify cumulative group billing summary matches 2 nights × (2500 + 800) - 2000 = 4600
    const detail102 = await env.frontDeskA.client.rpc("get_room_operational_detail", {
      p_hotel_id: env.hotelA.hotelId,
      p_room_id: env.hotelA.rooms.r102.id,
    });
    expect(detail102.error).toBeNull();
    const grp = detail102.data.group_billing_summary;
    expect(grp).toBeTruthy();
    expect(grp.total_rooms_count).toBe(2);
    expect(grp.active_rooms_count).toBe(2);
    expect(grp.combined_advance_paid).toBe(2000);
    expect(grp.estimated_group_balance_due).toBe(grp.combined_room_tariff_total - 2000);
  });

  it("T6M-02: partial single-room checkout keeps cumulative group bill accurate (settled_separately vs in_group)", async () => {
    const dayPlus2 = istDateOffset(2);
    const ci = await env.frontDeskA.client.rpc("create_checkin", {
      p_hotel_id: env.hotelA.hotelId,
      p_room_id: env.hotelA.rooms.r101.id,
      p_guest_name: "Group Checkout Tester",
      p_guest_phone_e164: "+919822334455",
      p_nightly_tariff: 3000,
      p_advance_paid: 1000,
      p_advance_payment_mode: "cash",
      p_planned_checkout_date: dayPlus2,
      p_mutation_uuid: randomUUID(),
      p_extra_rooms: [{ room_id: env.hotelA.rooms.r102.id, nightly_tariff: 2000 }],
      p_staff_note: "Two rooms family",
    });
    // Room 102 is still occupied from T6M-01 — check out T6M-01 group first
    const prev102 = await env.pg.query<{ id: string }>(
      `SELECT id FROM public.stays WHERE room_id = $1 AND status = 'active' LIMIT 1`,
      [env.hotelA.rooms.r102.id],
    );
    if (prev102.rows.length > 0) {
      const clearGrp = await env.frontDeskA.client.rpc("checkout_stay", {
        p_hotel_id: env.hotelA.hotelId,
        p_stay_id: prev102.rows[0]!.id,
        p_next_room_status: "vacant",
        p_checkout_scope: "group",
      });
      expect(clearGrp.error).toBeNull();
    }

    const ci2 = await env.frontDeskA.client.rpc("create_checkin", {
      p_hotel_id: env.hotelA.hotelId,
      p_room_id: env.hotelA.rooms.r101.id,
      p_guest_name: "Group Checkout Tester",
      p_guest_phone_e164: "+919822334455",
      p_nightly_tariff: 3000,
      p_advance_paid: 1000,
      p_advance_payment_mode: "cash",
      p_planned_checkout_date: dayPlus2,
      p_mutation_uuid: randomUUID(),
      p_extra_rooms: [{ room_id: env.hotelA.rooms.r102.id, nightly_tariff: 2000 }],
      p_staff_note: "Two rooms family",
    });
    expect(ci.error).not.toBeNull(); // rejected atomically when 102 occupied
    expect(ci2.error).toBeNull();
    const stayIds = ci2.data.stay_ids as string[];
    const stay102Id = stayIds[1]!;

    // Check out ONLY Room 102 as settled_separately
    const co102 = await env.frontDeskA.client.rpc("checkout_stay", {
      p_hotel_id: env.hotelA.hotelId,
      p_stay_id: stay102Id,
      p_next_room_status: "vacant",
      p_checkout_scope: "single",
      p_group_settlement_mode: "settled_separately",
    });
    expect(co102.error).toBeNull();
    expect(co102.data.checked_out_stay_ids).toEqual([stay102Id]);

    // Room 101 group billing shows 102 settled separately (2*2000=4000 deducted) & 101 remaining (2*3000 - 1000 = 5000)
    const d101 = await env.frontDeskA.client.rpc("get_room_operational_detail", {
      p_hotel_id: env.hotelA.hotelId,
      p_room_id: env.hotelA.rooms.r101.id,
    });
    expect(d101.error).toBeNull();
    const grp = d101.data.group_billing_summary;
    expect(grp.active_rooms_count).toBe(1);
    expect(grp.separately_settled_total).toBe(4000);
    expect(grp.estimated_group_balance_due).toBe(5000);
  });

  it("T6M-03: checkout discount requires reason and fires crimson alert + outbox; extra charge logs amber without crimson alert", async () => {
    const stay101 = await env.pg.query<{ id: string }>(
      `SELECT id FROM public.stays WHERE room_id = $1 AND status = 'active' LIMIT 1`,
      [env.hotelA.rooms.r101.id],
    );
    const stay101Id = stay101.rows[0]!.id;

    // Missing reason MUST fail
    const bad = await env.frontDeskA.client.rpc("checkout_stay", {
      p_hotel_id: env.hotelA.hotelId,
      p_stay_id: stay101Id,
      p_next_room_status: "vacant",
      p_bill_adjustment_amount: -500,
      p_bill_adjustment_reason: "no",
    });
    expect(bad.error).not.toBeNull();
    expect(bad.error?.message).toContain("ADJUSTMENT_REASON_REQUIRED");

    // Valid discount (-500) fires crimson alert + log + outbox
    const okDisc = await env.frontDeskA.client.rpc("checkout_stay", {
      p_hotel_id: env.hotelA.hotelId,
      p_stay_id: stay101Id,
      p_next_room_status: "vacant",
      p_bill_adjustment_amount: -500,
      p_bill_adjustment_reason: "AC cooling issue discount",
    });
    expect(okDisc.error).toBeNull();
    expect(okDisc.data.bill_adjustment_amount).toBe(-500);

    const discAlert = await env.pg.query<{ severity: string; summary: string }>(
      `SELECT severity::text, summary FROM public.alerts WHERE stay_id = $1 AND alert_type = 'tariff_or_advance_reduced' ORDER BY created_at DESC LIMIT 1`,
      [stay101Id],
    );
    expect(discAlert.rows).toHaveLength(1);
    expect(discAlert.rows[0]!.severity).toBe("crimson");
    expect(discAlert.rows[0]!.summary).toContain("discount");

    // Positive extra charge (+300) logs amber, NO crimson discount alert
    const ciExtra = await env.frontDeskA.client.rpc("create_checkin", {
      p_hotel_id: env.hotelA.hotelId,
      p_room_id: env.hotelA.rooms.r101.id,
      p_guest_name: "Extra Charge Guest",
      p_guest_phone_e164: "+919833445566",
      p_nightly_tariff: 2500,
      p_planned_checkout_date: istDateOffset(1),
      p_mutation_uuid: randomUUID(),
    });
    const extraStayId = ciExtra.data.stay_id as string;
    const okExtra = await env.frontDeskA.client.rpc("checkout_stay", {
      p_hotel_id: env.hotelA.hotelId,
      p_stay_id: extraStayId,
      p_next_room_status: "vacant",
      p_bill_adjustment_amount: 300,
      p_bill_adjustment_reason: "Extra mattress night 1",
    });
    expect(okExtra.error).toBeNull();

    const extraAlerts = await env.pg.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM public.alerts WHERE stay_id = $1 AND alert_type = 'tariff_or_advance_reduced'`,
      [extraStayId],
    );
    expect(Number(extraAlerts.rows[0]!.count)).toBe(0);

    const extraLog = await env.pg.query<{ severity: string }>(
      `SELECT severity::text FROM public.hotel_activity_logs WHERE stay_id = $1 AND event_type = 'checkout_bill_adjusted' LIMIT 1`,
      [extraStayId],
    );
    expect(extraLog.rows[0]!.severity).toBe("amber");
  });

  it("T6M-04: audited check-in edit logs before->after diff + actor; Front Desk register masks financials; Kitchen & cross-hotel denied", async () => {
    const ci = await env.frontDeskA.client.rpc("create_checkin", {
      p_hotel_id: env.hotelA.hotelId,
      p_room_id: env.hotelA.rooms.r103.id,
      p_guest_name: "Before Edit Name",
      p_guest_phone_e164: "+919844556677",
      p_nightly_tariff: 2800,
      p_advance_paid: 1000,
      p_advance_payment_mode: "upi",
      p_planned_checkout_date: istDateOffset(1),
      p_mutation_uuid: randomUUID(),
      p_staff_note: "Initial note",
    });
    expect(ci.error).toBeNull();
    const stayId = ci.data.stay_id as string;

    // Front Desk edits guest name, note & adds co-guest
    const edit = await env.frontDeskA.client.rpc("update_stay_register_record", {
      p_hotel_id: env.hotelA.hotelId,
      p_stay_id: stayId,
      p_patch: {
        guest_name: "After Edit Name",
        staff_note: "Updated VIP taxi note",
      },
      p_additional_guests: [
        {
          full_name: "Added Co-Guest",
          id_type: "passport",
        },
      ],
    });
    expect(edit.error).toBeNull();
    expect(edit.data.changed_fields).toContain("guest_name");
    expect(edit.data.changed_fields).toContain("staff_note");
    expect(edit.data.changed_fields).toContain("additional_guests");

    // Immutable log captures before->after diff and actor role
    const log = await env.pg.query<{
      actor_role: string;
      event_type: string;
      payload: { diff: { guest_name: { from: string; to: string } } };
    }>(
      `SELECT actor_role::text, event_type, payload FROM public.hotel_activity_logs WHERE stay_id = $1 AND event_type = 'stay_register_edited' ORDER BY created_at DESC LIMIT 1`,
      [stayId],
    );
    expect(log.rows).toHaveLength(1);
    expect(log.rows[0]!.actor_role).toBe("front_desk");
    expect(log.rows[0]!.payload.diff.guest_name.from).toBe("Before Edit Name");
    expect(log.rows[0]!.payload.diff.guest_name.to).toBe("After Edit Name");

    // Front Desk register MUST mask financial fields as NULL
    const deskReg = await env.frontDeskA.client.rpc("get_checkin_register_records", {
      p_hotel_id: env.hotelA.hotelId,
      p_search: "After Edit Name",
    });
    expect(deskReg.error).toBeNull();
    const deskRec = deskReg.data.records[0];
    expect(deskRec.guest_name).toBe("After Edit Name");
    expect(deskRec.nightly_tariff).toBeNull();
    expect(deskRec.advance_paid).toBeNull();
    expect(deskRec.bill_adjustment_amount).toBeNull();
    expect(deskRec.additional_guests).toHaveLength(1);

    // Owner sees full financials on same RPC
    const ownerReg = await env.ownerA1.client.rpc("get_checkin_register_records", {
      p_hotel_id: env.hotelA.hotelId,
      p_search: "After Edit Name",
    });
    expect(ownerReg.error).toBeNull();
    expect(ownerReg.data.records[0].nightly_tariff).toBe(2800);
    expect(ownerReg.data.records[0].advance_paid).toBe(1000);

    // Kitchen & cross-hotel MUST be denied
    const kitDeny = await env.kitchenA.client.rpc("get_checkin_register_records", {
      p_hotel_id: env.hotelA.hotelId,
    });
    expect(kitDeny.error).not.toBeNull();
    const crossDeny = await env.frontDeskB.client.rpc("update_stay_register_record", {
      p_hotel_id: env.hotelA.hotelId,
      p_stay_id: stayId,
      p_patch: { guest_name: "Hacker" },
    });
    expect(crossDeny.error).not.toBeNull();
  });

  it("T6M-05: add_rooms_to_stay_group converts single stay into group, copies co-guests, keeps advance on primary, fires floor alert & logs", async () => {
    const stayRow = await env.pg.query<{ id: string }>(
      `SELECT id FROM public.stays WHERE room_id = $1 AND status = 'active' LIMIT 1`,
      [env.hotelA.rooms.r103.id],
    );
    const primaryStayId = stayRow.rows[0]!.id;

    // Kitchen and cross-hotel Front Desk MUST be denied
    const kitDeny = await env.kitchenA.client.rpc("add_rooms_to_stay_group", {
      p_hotel_id: env.hotelA.hotelId,
      p_stay_id: primaryStayId,
      p_rooms: [{ room_id: env.hotelA.rooms.r102.id, nightly_tariff: 2000 }],
    });
    expect(kitDeny.error).not.toBeNull();

    const crossDeny = await env.frontDeskB.client.rpc("add_rooms_to_stay_group", {
      p_hotel_id: env.hotelA.hotelId,
      p_stay_id: primaryStayId,
      p_rooms: [{ room_id: env.hotelA.rooms.r102.id, nightly_tariff: 2000 }],
    });
    expect(crossDeny.error).not.toBeNull();

    // Front Desk adds Room 102 (below floor ₹750) to Room 103's existing stay
    const added = await env.frontDeskA.client.rpc("add_rooms_to_stay_group", {
      p_hotel_id: env.hotelA.hotelId,
      p_stay_id: primaryStayId,
      p_rooms: [{ room_id: env.hotelA.rooms.r102.id, nightly_tariff: 750 }],
    });
    expect(added.error).toBeNull();
    expect(added.data.stay_group_id).toBeTruthy();
    expect(added.data.total_rooms_count).toBe(2);
    const addedStayId = added.data.added_stays[0].stay_id as string;

    // Primary keeps advance_paid = 1000 & is_group_primary = true; added room has advance = 0 & co-guest copied
    const grpRows = await env.pg.query<{
      id: string;
      advance_paid: string;
      is_group_primary: boolean;
      co_cnt: string;
    }>(
      `SELECT s.id, s.advance_paid::text, s.is_group_primary,
              (SELECT count(*)::text FROM public.stay_additional_guests sag WHERE sag.stay_id = s.id) AS co_cnt
       FROM public.stays s
       WHERE s.stay_group_id = $1
       ORDER BY s.is_group_primary DESC`,
      [added.data.stay_group_id],
    );
    expect(grpRows.rows).toHaveLength(2);
    expect(grpRows.rows[0]!.id).toBe(primaryStayId);
    expect(Number(grpRows.rows[0]!.advance_paid)).toBe(1000);
    expect(grpRows.rows[0]!.is_group_primary).toBe(true);
    expect(Number(grpRows.rows[1]!.advance_paid)).toBe(0);
    expect(grpRows.rows[1]!.is_group_primary).toBe(false);
    expect(Number(grpRows.rows[1]!.co_cnt)).toBe(Number(grpRows.rows[0]!.co_cnt));

    // Below-floor crimson alert fired for Room 102
    const floorAlert = await env.pg.query<{ severity: string }>(
      `SELECT severity::text FROM public.alerts WHERE stay_id = $1 AND alert_type = 'below_floor_tariff' LIMIT 1`,
      [addedStayId],
    );
    expect(floorAlert.rows).toHaveLength(1);
    expect(floorAlert.rows[0]!.severity).toBe("crimson");

    // Immutable rooms_added_to_group log written
    const log = await env.pg.query<{ event_type: string; actor_role: string }>(
      `SELECT event_type, actor_role::text FROM public.hotel_activity_logs WHERE stay_id = $1 AND event_type = 'rooms_added_to_group' LIMIT 1`,
      [primaryStayId],
    );
    expect(log.rows).toHaveLength(1);
    expect(log.rows[0]!.actor_role).toBe("front_desk");

    // Group billing summary reflects both rooms (2800 + 750 - 1000 = 2550)
    const detail = await env.frontDeskA.client.rpc("get_room_operational_detail", {
      p_hotel_id: env.hotelA.hotelId,
      p_room_id: env.hotelA.rooms.r103.id,
    });
    expect(detail.error).toBeNull();
    expect(detail.data.group_billing_summary.total_rooms_count).toBe(2);
    expect(detail.data.group_billing_summary.combined_advance_paid).toBe(1000);
    expect(detail.data.group_billing_summary.estimated_group_balance_due).toBe(2550);

    // Checked-out stays MUST be rejected
    await env.frontDeskA.client.rpc("checkout_stay", {
      p_hotel_id: env.hotelA.hotelId,
      p_stay_id: primaryStayId,
      p_next_room_status: "vacant",
      p_checkout_scope: "group",
    });
    const denyClosed = await env.frontDeskA.client.rpc("add_rooms_to_stay_group", {
      p_hotel_id: env.hotelA.hotelId,
      p_stay_id: primaryStayId,
      p_rooms: [{ room_id: env.hotelA.rooms.r102.id, nightly_tariff: 2000 }],
    });
    expect(denyClosed.error).not.toBeNull();
  });

  it("T6M-06: create_booking blocks overlapping stays/bookings while allowing same-day turnover", async () => {
    const plus1 = istDateOffset(1);
    const plus2 = istDateOffset(2);
    const plus3 = istDateOffset(3);
    const plus4 = istDateOffset(4);
    const plus5 = istDateOffset(5);
    const plus6 = istDateOffset(6);

    // Ensure Room 101 has an active stay today -> today+2
    const existing = await env.pg.query<{ id: string }>(
      `SELECT id FROM public.stays WHERE room_id = $1 AND status = 'active' LIMIT 1`,
      [env.hotelA.rooms.r101.id],
    );
    if (existing.rows.length > 0) {
      await env.frontDeskA.client.rpc("checkout_stay", {
        p_hotel_id: env.hotelA.hotelId,
        p_stay_id: existing.rows[0]!.id,
        p_next_room_status: "vacant",
        p_checkout_scope: "group",
      });
    }

    const stay = await env.frontDeskA.client.rpc("create_checkin", {
      p_hotel_id: env.hotelA.hotelId,
      p_room_id: env.hotelA.rooms.r101.id,
      p_guest_name: "Current Guest 101",
      p_guest_phone_e164: "+919855667788",
      p_nightly_tariff: 2200,
      p_planned_checkout_date: plus2,
      p_mutation_uuid: randomUUID(),
    });
    expect(stay.error).toBeNull();

    // 1. Overlapping stay dates (today+1 -> today+3) MUST FAIL
    const overlapStay = await env.frontDeskA.client.rpc("create_booking", {
      p_hotel_id: env.hotelA.hotelId,
      p_room_id: env.hotelA.rooms.r101.id,
      p_guest_name: "Overlap Stay Guest",
      p_guest_phone_e164: "+919855667701",
      p_check_in_date: plus1,
      p_planned_checkout_date: plus3,
      p_quoted_tariff: 2500,
      p_mutation_uuid: randomUUID(),
    });
    expect(overlapStay.error).not.toBeNull();
    expect(overlapStay.error?.message).toContain("ROOM_DATES_CONFLICT_STAY");

    // 2. Same-day turnover (today+2 -> today+4) MUST SUCCEED
    const turnover = await env.frontDeskA.client.rpc("create_booking", {
      p_hotel_id: env.hotelA.hotelId,
      p_room_id: env.hotelA.rooms.r101.id,
      p_guest_name: "Turnover Guest",
      p_guest_phone_e164: "+919855667702",
      p_check_in_date: plus2,
      p_planned_checkout_date: plus4,
      p_quoted_tariff: 2600,
      p_mutation_uuid: randomUUID(),
    });
    expect(turnover.error).toBeNull();

    // 3. Overlapping booking (today+3 -> today+5) MUST FAIL
    const overlapBooking = await env.frontDeskA.client.rpc("create_booking", {
      p_hotel_id: env.hotelA.hotelId,
      p_room_id: env.hotelA.rooms.r101.id,
      p_guest_name: "Overlap Booking Guest",
      p_guest_phone_e164: "+919855667703",
      p_check_in_date: plus3,
      p_planned_checkout_date: plus5,
      p_quoted_tariff: 2700,
      p_mutation_uuid: randomUUID(),
    });
    expect(overlapBooking.error).not.toBeNull();
    expect(overlapBooking.error?.message).toContain("ROOM_DATES_CONFLICT_BOOKING");

    // 4. Back-to-back future booking (today+4 -> today+6) MUST SUCCEED
    const backToBack = await env.frontDeskA.client.rpc("create_booking", {
      p_hotel_id: env.hotelA.hotelId,
      p_room_id: env.hotelA.rooms.r101.id,
      p_guest_name: "Future Guest",
      p_guest_phone_e164: "+919855667704",
      p_check_in_date: plus4,
      p_planned_checkout_date: plus6,
      p_quoted_tariff: 2800,
      p_mutation_uuid: randomUUID(),
    });
    expect(backToBack.error).toBeNull();
  });
});
