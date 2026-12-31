import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import {
  orderHistoryResponseSchema,
  ownerEarningsSummarySchema,
  stayBillSchema,
} from "@sarai/shared";
import { createTestEnv, type TestEnv } from "./helpers/test-env";

describe("22 — Sarai Desk v2: Full Stay Bill, Short-Collection Rules, 3-State Alerts, Owner Earnings & Menu CRUD", () => {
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

  async function seedHotelWithStay(label: string, tariff = 1400, advance = 400) {
    const { data: hotelData, error: hotelErr } = await env.ownerA1.client.rpc(
      "create_hotel_with_rooms",
      {
        p_name: `V2 ${label}`,
        p_city: "Dhanaulti",
        p_wifi_ssid: "V2-WiFi",
        p_wifi_password: "V2Password",
        p_reception_phone: "+919800000099",
        p_rooms: [
          {
            label: "101",
            tier: "deluxe",
            grid_order: 0,
            floor_rate_off_season: 1000,
            floor_rate_peak_season: 2000,
          },
        ],
      },
    );
    expect(hotelErr).toBeNull();
    const hotelId = hotelData.hotel_id as string;
    const roomId = hotelData.rooms[0].id as string;
    createdHotelIds.push(hotelId);

    // Add front_desk & kitchen memberships using hotel fixtures users
    await env.pg.query(
      `INSERT INTO public.hotel_memberships (hotel_id, user_id, role, status, display_name)
       VALUES ($1, $2, 'front_desk', 'active', 'Desk V2'),
              ($1, $3, 'kitchen', 'active', 'Kitchen V2')`,
      [hotelId, env.frontDeskA.userId, env.kitchenA.userId],
    );

    const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
    const { data: stayData, error: stayErr } = await env.frontDeskA.client.rpc(
      "create_checkin",
      {
        p_hotel_id: hotelId,
        p_room_id: roomId,
        p_guest_name: "Mahendra Meena",
        p_guest_phone_e164: "+919876543210",
        p_planned_checkout_date: tomorrow,
        p_nightly_tariff: tariff,
        p_advance_paid: advance,
        p_advance_payment_mode: "upi",
        p_mutation_uuid: randomUUID(),
      },
    );
    expect(stayErr).toBeNull();
    return { hotelId, roomId, stayId: stayData.stay_id as string };
  }

  it("enforces stay_bills RLS (owner/desk SELECT; kitchen & cross-hotel 0 rows; zero DELETE)", async () => {
    const { hotelId, stayId } = await seedHotelWithStay("RLS", 1400, 400);

    const { data: saved, error: saveErr } = await env.frontDeskA.client.rpc(
      "save_stay_bill",
      {
        p_hotel_id: hotelId,
        p_stay_id: stayId,
        p_gst_enabled: true,
        p_gstin: "05ABCDE1234F1Z5",
        p_extra_charges: [{ label: "Room Heater", amount: 200 }],
        p_discount_amount: 0,
        p_discount_reason: null,
        p_payment_status: "pending",
        p_paid_amount: 0,
      },
    );
    expect(saveErr).toBeNull();
    const parsed = stayBillSchema.parse(saved);
    expect(parsed.gst_enabled).toBe(true);
    expect(parsed.hotel_gstin).toBe("05ABCDE1234F1Z5");
    expect(parsed.bill_number).toMatch(/^SM-\d{4}-\d{3}$/);

    // GSTIN auto-persisted to hotel
    const { rows: hRows } = await env.pg.query(
      `SELECT gstin FROM public.hotels WHERE id = $1`,
      [hotelId],
    );
    expect(hRows[0].gstin).toBe("05ABCDE1234F1Z5");

    // Owner & Desk can SELECT
    const { data: ownerRows } = await env.ownerA1.client
      .from("stay_bills")
      .select("id")
      .eq("stay_id", stayId);
    expect(ownerRows?.length).toBe(1);

    // Kitchen & cross-hotel Owner B get 0 rows
    const { data: kitchenRows } = await env.kitchenA.client
      .from("stay_bills")
      .select("id")
      .eq("stay_id", stayId);
    expect(kitchenRows?.length ?? 0).toBe(0);

    const { data: crossRows } = await env.ownerB.client
      .from("stay_bills")
      .select("id")
      .eq("stay_id", stayId);
    expect(crossRows?.length ?? 0).toBe(0);

    // Authenticated DELETE fails
    const { error: delErr } = await env.ownerA1.client
      .from("stay_bills")
      .delete()
      .eq("stay_id", stayId);
    expect(delErr).not.toBeNull();
  });

  it("applies hybrid percentage + rupee cap short-collection rules without Telegram or siren", async () => {
    // 1. Small round-off: ₹10 off ₹1,000 (1%, < ₹200) -> silent log only
    const s1 = await seedHotelWithStay("RoundOff", 1000, 0);
    await env.frontDeskA.client.rpc("save_stay_bill", {
      p_hotel_id: s1.hotelId,
      p_stay_id: s1.stayId,
      p_gst_enabled: false,
      p_extra_charges: [],
      p_discount_amount: 0,
      p_payment_status: "paid_cash",
      p_paid_amount: 990,
    });
    const { rows: a1 } = await env.pg.query(
      `SELECT id, severity FROM public.alerts WHERE hotel_id = $1 AND alert_type = 'short_collected_bill'`,
      [s1.hotelId],
    );
    expect(a1.length).toBe(0);

    // 2. Small bill big % gap: ₹90 missing on ₹300 (30%) -> crimson + quiet fcm_owner only
    const s2 = await seedHotelWithStay("SmallBillGap", 300, 0);
    await env.frontDeskA.client.rpc("save_stay_bill", {
      p_hotel_id: s2.hotelId,
      p_stay_id: s2.stayId,
      p_gst_enabled: false,
      p_extra_charges: [],
      p_discount_amount: 0,
      p_payment_status: "paid_upi",
      p_paid_amount: 210,
    });
    const { rows: a2 } = await env.pg.query(
      `SELECT id, severity, initial_severity, status FROM public.alerts WHERE hotel_id = $1 AND alert_type = 'short_collected_bill'`,
      [s2.hotelId],
    );
    expect(a2.length).toBe(1);
    expect(a2[0].severity).toBe("crimson");
    expect(a2[0].initial_severity).toBe("crimson");

    // Outbox must have fcm_owner with fullscreen=false and NO telegram_owner
    const { rows: ob } = await env.pg.query(
      `SELECT channel, payload FROM public.notification_outbox WHERE alert_id = $1`,
      [a2[0].id],
    );
    expect(ob.length).toBe(1);
    expect(ob[0].channel).toBe("fcm_owner");
    expect(ob[0].payload.fullscreen).toBe(false);

    // 3. Owner marks alert Review Later (🔴 -> 🟡)
    const { data: rl, error: rlErr } = await env.ownerA1.client.rpc(
      "mark_alert_review_later",
      {
        p_hotel_id: s2.hotelId,
        p_alert_id: a2[0].id,
        p_note: "Will check register tonight",
      },
    );
    expect(rlErr).toBeNull();
    expect(rl.status).toBe("review_later");
    expect(rl.initial_severity).toBe("crimson");

    // Front Desk cannot mark review_later
    const { error: fdErr } = await env.frontDeskA.client.rpc(
      "mark_alert_review_later",
      {
        p_hotel_id: s2.hotelId,
        p_alert_id: a2[0].id,
      },
    );
    expect(fdErr).not.toBeNull();
  });

  it("isolates Owner Earnings and hides food_total from Front Desk in Order History", async () => {
    const { hotelId, roomId } = await seedHotelWithStay("Earnings", 1500, 500);

    await env.frontDeskA.client.rpc("create_manual_order", {
      p_hotel_id: hotelId,
      p_room_id: roomId,
      p_items: [{ name: "Masala Chai", quantity: 2, unit_price: 40 }],
      p_department: "kitchen",
    });

    // Owner gets full earnings summary
    const { data: earn, error: earnErr } = await env.ownerA1.client.rpc(
      "get_owner_earnings_summary",
      { p_hotel_id: hotelId, p_period: "month" },
    );
    expect(earnErr).toBeNull();
    const parsedEarn = ownerEarningsSummarySchema.parse(earn);
    expect(parsedEarn.today.rooms_total).toBe(1500);
    expect(parsedEarn.today.orders_total).toBe(80);
    expect(parsedEarn.collected_upi).toBe(500);

    // Front Desk & Kitchen are strictly rejected
    const { error: fdEarnErr } = await env.frontDeskA.client.rpc(
      "get_owner_earnings_summary",
      { p_hotel_id: hotelId, p_period: "month" },
    );
    expect(fdEarnErr).not.toBeNull();

    // Order History: Owner sees food_total, Front Desk gets null
    const { data: ownerHist } = await env.ownerA1.client.rpc("get_order_history", {
      p_hotel_id: hotelId,
    });
    const parsedOwnerHist = orderHistoryResponseSchema.parse(ownerHist);
    expect(parsedOwnerHist.food_total).toBe(80);

    const { data: deskHist } = await env.frontDeskA.client.rpc("get_order_history", {
      p_hotel_id: hotelId,
    });
    const parsedDeskHist = orderHistoryResponseSchema.parse(deskHist);
    expect(parsedDeskHist.food_total).toBeNull();
    expect(parsedDeskHist.orders_count).toBe(1);
  });

  it("supports audited Menu Category rename/delete and Menu Item delete", async () => {
    const { hotelId } = await seedHotelWithStay("MenuCRUD", 1200, 0);

    const { rows: catRows } = await env.pg.query(
      `INSERT INTO public.menu_categories (hotel_id, name, sort_order)
       VALUES ($1, 'South Ind', 1) RETURNING id`,
      [hotelId],
    );
    const catId = catRows[0].id as string;

    const { data: upd, error: updErr } = await env.ownerA1.client.rpc(
      "update_menu_category",
      {
        p_hotel_id: hotelId,
        p_category_id: catId,
        p_name: "South Indian",
        p_available_from_time: "07:30:00",
        p_available_to_time: "11:00:00",
      },
    );
    expect(updErr).toBeNull();
    expect(upd.name).toBe("South Indian");

    const { rows: itemRows } = await env.pg.query(
      `INSERT INTO public.menu_items (hotel_id, category_id, name, price, dietary, department)
       VALUES ($1, $2, 'Masala Dosa', 140, 'veg', 'kitchen') RETURNING id`,
      [hotelId, catId],
    );
    const itemId = itemRows[0].id as string;

    // Deleting non-empty category without p_delete_items fails
    const { error: blockErr } = await env.ownerA1.client.rpc(
      "delete_menu_category",
      { p_hotel_id: hotelId, p_category_id: catId, p_delete_items: false },
    );
    expect(blockErr).not.toBeNull();

    // Delete item then empty category succeeds
    const { error: delItemErr } = await env.ownerA1.client.rpc("delete_menu_item", {
      p_hotel_id: hotelId,
      p_item_id: itemId,
    });
    expect(delItemErr).toBeNull();

    const { error: delCatErr } = await env.ownerA1.client.rpc(
      "delete_menu_category",
      { p_hotel_id: hotelId, p_category_id: catId },
    );
    expect(delCatErr).toBeNull();
  });

  it("syncs Calendar Log date dot transitions (critical -> override -> clean) and persists fullscreen_ring_enabled", async () => {
    const { hotelId, stayId } = await seedHotelWithStay("CalDots", 1200, 0);

    // Create a short-collection crimson alert (₹400 short on ₹1,200 = 33%, above ₹1,000 floor)
    await env.frontDeskA.client.rpc("save_stay_bill", {
      p_hotel_id: hotelId,
      p_stay_id: stayId,
      p_gst_enabled: false,
      p_extra_charges: [],
      p_discount_amount: 0,
      p_payment_status: "paid_cash",
      p_paid_amount: 800,
    });

    const { rows: alerts } = await env.pg.query(
      `SELECT id FROM public.alerts WHERE hotel_id = $1 AND alert_type = 'short_collected_bill'`,
      [hotelId],
    );
    const alertId = alerts[0].id as string;

    // 1. Open crimson -> day_status === 'critical'
    const cal1 = await env.ownerA1.client.rpc("get_owner_forensic_calendar", {
      p_hotel_id: hotelId,
      p_days: 30,
    });
    const todayIso = cal1.data.today_ist as string;
    const day1 = (cal1.data.days as Array<{ date: string; day_status: string }>).find(
      (d) => d.date === todayIso,
    );
    expect(day1?.day_status).toBe("critical");

    // 2. Review Later -> day_status === 'override'
    await env.ownerA1.client.rpc("mark_alert_review_later", {
      p_hotel_id: hotelId,
      p_alert_id: alertId,
      p_note: "Checking tonight",
    });
    const cal2 = await env.ownerA1.client.rpc("get_owner_forensic_calendar", {
      p_hotel_id: hotelId,
      p_days: 30,
    });
    const day2 = (cal2.data.days as Array<{ date: string; day_status: string }>).find(
      (d) => d.date === todayIso,
    );
    expect(day2?.day_status).toBe("override");

    // 3. Resolved -> day_status === 'clean' (no longer stuck red/yellow!)
    await env.ownerA1.client.rpc("resolve_owner_alert", {
      p_hotel_id: hotelId,
      p_alert_id: alertId,
      p_action: "acknowledge",
      p_owner_note: "Verified discount",
    });
    const cal3 = await env.ownerA1.client.rpc("get_owner_forensic_calendar", {
      p_hotel_id: hotelId,
      p_days: 30,
    });
    const day3 = (cal3.data.days as Array<{ date: string; day_status: string }>).find(
      (d) => d.date === todayIso,
    );
    expect(day3?.day_status).toBe("clean");

    // Day detail & resolution detail expose initial_severity
    const dd = await env.ownerA1.client.rpc("get_owner_forensic_day_detail", {
      p_hotel_id: hotelId,
      p_date: todayIso,
    });
    expect(dd.data.alerts_on_day[0].initial_severity).toBe("crimson");

    const rd = await env.ownerA1.client.rpc("get_alert_resolution_detail", {
      p_hotel_id: hotelId,
      p_alert_id: alertId,
    });
    expect(rd.data.initial_severity).toBe("crimson");

    // Owner alert prefs persist fullscreen_ring_enabled (default true -> false)
    const prefs0 = await env.ownerA1.client.rpc("get_owner_alert_preferences", {
      p_hotel_id: hotelId,
    });
    expect(prefs0.data.alert_prefs.fullscreen_ring_enabled).toBe(true);

    const prefs1 = await env.ownerA1.client.rpc("update_owner_alert_preferences", {
      p_hotel_id: hotelId,
      p_alert_prefs: { fullscreen_ring_enabled: false },
    });
    expect(prefs1.error).toBeNull();
    expect(prefs1.data.alert_prefs.fullscreen_ring_enabled).toBe(false);
  });
});
