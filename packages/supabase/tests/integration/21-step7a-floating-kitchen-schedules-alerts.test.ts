import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  guestOrderStatusResponseSchema,
  guestQrReadonlyPayloadSchema,
  kitchenMenuBoardPayloadSchema,
  roomGuestAlertReadinessSchema,
} from "@sarai/shared";
import { createTestEnv, type TestEnv } from "./helpers/test-env";

describe("21 — Step 7A Floating Kitchen, Schedules, Dining Policy & Guest Alerts", () => {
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

  async function seedHotel(suffix: string) {
    const res = await env.ownerA1.client.rpc("create_hotel_with_rooms", {
      p_name: `Midway Floating ${suffix}`,
      p_city: "Dhanaulti",
      p_wifi_ssid: "Midway-7A",
      p_wifi_password: "FloatPassword#1",
      p_reception_phone: "+919800000077",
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
          tier: "standard",
          grid_order: 1,
          floor_rate_off_season: 1200,
          floor_rate_peak_season: 2000,
        },
      ],
    });
    expect(res.error).toBeNull();
    const hotelId = res.data.hotel_id as string;
    createdHotelIds.push(hotelId);

    await env.pg.query(
      `INSERT INTO public.hotel_memberships (hotel_id, user_id, role, status, display_name)
       VALUES ($1, $2, 'front_desk', 'active', 'Desk 7A'),
              ($1, $3, 'kitchen', 'active', 'Chef 7A')`,
      [hotelId, env.frontDeskA.userId, env.kitchenA.userId],
    );

    const { rows: roomRows } = await env.pg.query<{
      id: string;
      label: string;
      short_code: string;
      qr_token: string;
      qr_session_version: number;
    }>(
      `SELECT r.id, r.label, qs.short_code, qs.qr_token, r.qr_session_version
       FROM public.rooms r
       JOIN public.qr_shortlinks qs ON qs.room_id = r.id
       WHERE r.hotel_id = $1
       ORDER BY r.grid_order ASC`,
      [hotelId],
    );
    const room101 = roomRows[0]!;
    const room102 = roomRows[1]!;

    // Seed categories: Breakfast, Mains, Tandoori, Amenities
    const { rows: catRows } = await env.pg.query<{ id: string; name: string }>(
      `INSERT INTO public.menu_categories (hotel_id, name, sort_order)
       VALUES ($1, 'Breakfast', 1),
              ($1, 'Mains', 2),
              ($1, 'Tandoori', 3),
              ($1, 'Amenities', 4)
       RETURNING id, name`,
      [hotelId],
    );
    const catBreakfast = catRows.find((c) => c.name === "Breakfast")!;
    const catMains = catRows.find((c) => c.name === "Mains")!;
    const catTandoori = catRows.find((c) => c.name === "Tandoori")!;
    const catAmenities = catRows.find((c) => c.name === "Amenities")!;

    // Seed Pan-India items via bulk_upsert_menu_items to also test new metadata fields
    const bulkRes = await env.ownerA1.client.rpc("bulk_upsert_menu_items", {
      p_hotel_id: hotelId,
      p_items: [
        {
          category: "Breakfast",
          name: "Masala Chai",
          price: 40,
          department: "kitchen",
          dietary: "veg",
          is_morning_preorder_eligible: true,
          service_preference: "room_ok",
          pairing_role: "hot_drink",
          is_core_always_on: true,
          ingredient_tags: [],
          sort_order: 1,
        },
        {
          category: "Breakfast",
          name: "Aloo Paratha",
          price: 110,
          department: "kitchen",
          dietary: "veg",
          is_morning_preorder_eligible: true,
          service_preference: "dining_preferred",
          pairing_role: "breakfast_tiffin",
          is_core_always_on: false,
          ingredient_tags: [],
          sort_order: 2,
        },
        {
          category: "Mains",
          name: "Dal Makhani",
          price: 240,
          department: "kitchen",
          dietary: "veg",
          service_preference: "dining_preferred",
          pairing_role: "curry_gravy",
          ingredient_tags: ["dal"],
          sort_order: 3,
        },
        {
          category: "Mains",
          name: "Chicken Curry",
          price: 320,
          department: "kitchen",
          dietary: "non_veg",
          service_preference: "dining_preferred",
          pairing_role: "curry_gravy",
          ingredient_tags: ["chicken"],
          sort_order: 4,
        },
        {
          category: "Mains",
          name: "Mutton Rogan Josh",
          price: 420,
          department: "kitchen",
          dietary: "non_veg",
          service_preference: "dining_preferred",
          pairing_role: "curry_gravy",
          ingredient_tags: ["mutton"],
          sort_order: 5,
        },
        {
          category: "Tandoori",
          name: "Butter Naan",
          price: 55,
          department: "kitchen",
          dietary: "veg",
          service_preference: "dining_preferred",
          pairing_role: "bread_staple",
          ingredient_tags: ["tandoor"],
          sort_order: 6,
        },
        {
          category: "Amenities",
          name: "Extra Quilt",
          price: 0,
          department: "room_service",
          dietary: "veg",
          service_preference: "room_ok",
          pairing_role: "amenity",
          is_core_always_on: true,
          ingredient_tags: [],
          sort_order: 7,
        },
      ],
    });
    expect(bulkRes.error).toBeNull();

    const { rows: itemRows } = await env.pg.query<{ id: string; name: string }>(
      `SELECT id, name FROM public.menu_items WHERE hotel_id = $1`,
      [hotelId],
    );
    const byName = (n: string) => itemRows.find((r) => r.name === n)!;

    // Check in Room 101 so QR orders don't trip vacant alerts
    const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
    const checkin = await env.ownerA1.client.rpc("create_checkin", {
      p_hotel_id: hotelId,
      p_room_id: room101.id,
      p_guest_name: "Meera Guest",
      p_guest_phone_e164: "+919876543211",
      p_nightly_tariff: 1800,
      p_planned_checkout_date: tomorrow,
    });
    expect(checkin.error).toBeNull();

    return {
      hotelId,
      room101,
      room102,
      catBreakfast,
      catMains,
      catTandoori,
      catAmenities,
      chai: byName("Masala Chai"),
      paratha: byName("Aloo Paratha"),
      dal: byName("Dal Makhani"),
      chicken: byName("Chicken Curry"),
      mutton: byName("Mutton Rogan Josh"),
      naan: byName("Butter Naan"),
      quilt: byName("Extra Quilt"),
    };
  }

  it("T7A-01: role permissions, dynamic chips, long-term closures logged for Owner, and peak_season_only", async () => {
    const fx = await seedHotel("T01");

    // Kitchen can load board (sees kitchen items only, no room_service)
    const boardRes = await env.kitchenA.client.rpc("get_kitchen_menu_board", {
      p_hotel_id: fx.hotelId,
    });
    expect(boardRes.error).toBeNull();
    const board = kitchenMenuBoardPayloadSchema.parse(boardRes.data);
    expect(board.hotel_kitchen_state.dining_hall_policy).toBe("none");
    expect(board.items.some((i) => i.department === "room_service")).toBe(false);
    expect(board.dynamic_ingredient_chips.map((c) => c.tag)).toContain("mutton");

    // Kitchen CANNOT edit room_service item, metadata, dining_hall_policy, or peak_season_only
    const rsErr = await env.kitchenA.client.rpc("update_floating_menu_item", {
      p_hotel_id: fx.hotelId,
      p_menu_item_id: fx.quilt.id,
      p_is_available: false,
    });
    expect(rsErr.error?.message).toContain("KITCHEN_STOCK_SCOPE_VIOLATION");

    const metaErr = await env.kitchenA.client.rpc("update_floating_menu_item", {
      p_hotel_id: fx.hotelId,
      p_menu_item_id: fx.dal.id,
      p_service_preference: "room_ok",
    });
    expect(metaErr.error?.message).toContain("KITCHEN_CANNOT_EDIT_MENU_METADATA");

    const policyErr = await env.kitchenA.client.rpc("update_kitchen_board_and_dining_policy", {
      p_hotel_id: fx.hotelId,
      p_dining_hall_policy: "tray_charge",
      p_room_service_tray_fee: 50,
    });
    expect(policyErr.error?.message).toContain("OWNER_ONLY_DINING_POLICY");

    const seasonErr = await env.kitchenA.client.rpc("set_category_availability_or_schedule", {
      p_hotel_id: fx.hotelId,
      p_category_id: fx.catTandoori.id,
      p_peak_season_only: true,
    });
    expect(seasonErr.error?.message).toContain("OWNER_ONLY_SEASON_SETTING");

    // Kitchen closes Tandoori indefinitely -> MUST write amber audit log for Owner
    const closeRes = await env.kitchenA.client.rpc("set_category_availability_or_schedule", {
      p_hotel_id: fx.hotelId,
      p_category_id: fx.catTandoori.id,
      p_override_status: "closed_indefinite",
      p_reason: "Tandoor cook on leave",
    });
    expect(closeRes.error).toBeNull();
    expect(closeRes.data.effective_status).toBe("closed_long_term");

    const logs = await env.ownerA1.client
      .from("hotel_activity_logs")
      .select("event_type, severity, actor_role")
      .eq("hotel_id", fx.hotelId)
      .eq("event_type", "menu_category_long_term_closed");
    expect(logs.data?.length).toBe(1);
    expect(logs.data?.[0]?.severity).toBe("amber");
    expect(logs.data?.[0]?.actor_role).toBe("kitchen");

    // Owner marks Tandoori peak_season_only and reopens override -> hidden in off_season, open in peak_season
    await env.ownerA1.client.rpc("set_category_availability_or_schedule", {
      p_hotel_id: fx.hotelId,
      p_category_id: fx.catTandoori.id,
      p_override_status: "normal",
      p_peak_season_only: true,
    });
    await env.ownerA1.client.rpc("update_hotel_settings", {
      p_hotel_id: fx.hotelId,
      p_active_season: "off_season",
    });
    const qrOff = await env.anon.rpc("resolve_qr_readonly", { p_short_code: fx.room101.short_code });
    expect(qrOff.error).toBeNull();
    const parsedOff = guestQrReadonlyPayloadSchema.parse(qrOff.data);
    expect(parsedOff.items.find((i) => i.id === fx.naan.id)?.is_available).toBe(false);
    expect(parsedOff.categories.find((c) => c.id === fx.catTandoori.id)?.effective_status).toBe(
      "closed_season",
    );

    await env.ownerA1.client.rpc("update_hotel_settings", {
      p_hotel_id: fx.hotelId,
      p_active_season: "peak_season",
    });
    const qrPeak = await env.anon.rpc("resolve_qr_readonly", { p_short_code: fx.room101.short_code });
    const parsedPeak = guestQrReadonlyPayloadSchema.parse(qrPeak.data);
    expect(parsedPeak.items.find((i) => i.id === fx.naan.id)?.is_available).toBe(true);

    // Ingredient group kill sweep
    const sweepRes = await env.frontDeskA.client.rpc("toggle_ingredient_group_availability", {
      p_hotel_id: fx.hotelId,
      p_ingredient_tag: "mutton",
      p_is_available: false,
      p_off_duration: "today",
    });
    expect(sweepRes.error).toBeNull();
    expect(sweepRes.data.updated_count).toBe(1);
    const qrAfterSweep = await env.anon.rpc("resolve_qr_readonly", { p_short_code: fx.room101.short_code });
    expect(
      guestQrReadonlyPayloadSchema.parse(qrAfterSweep.data).items.find((i) => i.id === fx.mutton.id)
        ?.is_available,
    ).toBe(false);
  });

  it("T7A-02: 8 PM Breakfast OFF -> 8:30 PM Chai ON (interactive AND scheduled) + latest override wins", async () => {
    const fx = await seedHotel("T02");

    // Interactive sequence: Breakfast OFF -> Chai ON -> Paratha stays hidden, Chai becomes available
    await env.kitchenA.client.rpc("set_category_availability_or_schedule", {
      p_hotel_id: fx.hotelId,
      p_category_id: fx.catBreakfast.id,
      p_override_status: "closed_today",
    });
    await env.kitchenA.client.rpc("update_floating_menu_item", {
      p_hotel_id: fx.hotelId,
      p_menu_item_id: fx.chai.id,
      p_is_available: true,
    });

    const qr1 = guestQrReadonlyPayloadSchema.parse(
      (await env.anon.rpc("resolve_qr_readonly", { p_short_code: fx.room101.short_code })).data,
    );
    expect(qr1.items.find((i) => i.id === fx.paratha.id)?.is_available).toBe(false);
    expect(qr1.items.find((i) => i.id === fx.chai.id)?.is_available).toBe(true);
    expect(qr1.items.find((i) => i.id === fx.chai.id)?.is_force_on_exception).toBe(true);

    // Subsequent Breakfast OFF supersedes earlier Chai Force ON
    await env.kitchenA.client.rpc("set_category_availability_or_schedule", {
      p_hotel_id: fx.hotelId,
      p_category_id: fx.catBreakfast.id,
      p_override_status: "closed_today",
    });
    const qr2 = guestQrReadonlyPayloadSchema.parse(
      (await env.anon.rpc("resolve_qr_readonly", { p_short_code: fx.room101.short_code })).data,
    );
    expect(qr2.items.find((i) => i.id === fx.chai.id)?.is_available).toBe(false);

    // Scheduled sequence applied together: t-60s Breakfast OFF, t-30s Chai ON -> Chai MUST win!
    const tMinus60 = new Date(Date.now() - 60_000).toISOString();
    const tMinus30 = new Date(Date.now() - 30_000).toISOString();
    const schedRes = await env.frontDeskA.client.rpc("schedule_menu_actions", {
      p_hotel_id: fx.hotelId,
      p_actions: [
        {
          target_kind: "category",
          category_id: fx.catBreakfast.id,
          action_type: "turn_off_today",
          effective_at: tMinus60,
        },
        {
          target_kind: "menu_item",
          menu_item_id: fx.chai.id,
          action_type: "turn_on",
          effective_at: tMinus30,
        },
      ],
    });
    expect(schedRes.error).toBeNull();
    expect(schedRes.data.created_count).toBe(2);

    const qr3 = guestQrReadonlyPayloadSchema.parse(
      (await env.anon.rpc("resolve_qr_readonly", { p_short_code: fx.room101.short_code })).data,
    );
    expect(qr3.items.find((i) => i.id === fx.paratha.id)?.is_available).toBe(false);
    expect(qr3.items.find((i) => i.id === fx.chai.id)?.is_available).toBe(true);

    // Future scheduled action appears pending and can be cancelled
    const futureAt = new Date(Date.now() + 3_600_000).toISOString();
    const futureRes = await env.kitchenA.client.rpc("schedule_menu_actions", {
      p_hotel_id: fx.hotelId,
      p_actions: [
        {
          target_kind: "category",
          category_id: fx.catMains.id,
          action_type: "turn_off_today",
          effective_at: futureAt,
        },
      ],
    });
    const actionId = futureRes.data.action_ids[0] as string;
    const cancelRes = await env.kitchenA.client.rpc("cancel_scheduled_menu_action", {
      p_hotel_id: fx.hotelId,
      p_action_id: actionId,
    });
    expect(cancelRes.error).toBeNull();
    expect(cancelRes.data.status).toBe("cancelled");
  });

  it("T7A-03: Night Lock keeps scheduled Breakfast orderable for morning slots while blocking long-term closed categories", async () => {
    const fx = await seedHotel("T03");

    // Set a tiny window that is definitely NOT now
    const nowUtc = new Date();
    const istMinutes = (nowUtc.getUTCHours() * 60 + nowUtc.getUTCMinutes() + 330) % 1440;
    const startH = String(Math.floor(((istMinutes + 180) % 1440) / 60)).padStart(2, "0");
    const endH = String(Math.floor(((istMinutes + 240) % 1440) / 60)).padStart(2, "0");

    await env.ownerA1.client.rpc("set_category_availability_or_schedule", {
      p_hotel_id: fx.hotelId,
      p_category_id: fx.catBreakfast.id,
      p_available_from_time: `${startH}:00`,
      p_available_to_time: `${endH}:00`,
    });

    // Live mode -> Breakfast scheduled closed
    const qrLive = guestQrReadonlyPayloadSchema.parse(
      (await env.anon.rpc("resolve_qr_readonly", { p_short_code: fx.room101.short_code })).data,
    );
    expect(qrLive.items.find((i) => i.id === fx.paratha.id)?.is_available).toBe(false);

    // Night Lock ON -> morning-eligible Breakfast becomes available for morning pre-order
    await env.frontDeskA.client.rpc("toggle_night_lock", {
      p_hotel_id: fx.hotelId,
      p_accepting_live_orders: false,
      p_client_recorded_at: new Date().toISOString(),
      p_mutation_uuid: crypto.randomUUID(),
    });
    const qrNight = guestQrReadonlyPayloadSchema.parse(
      (await env.anon.rpc("resolve_qr_readonly", { p_short_code: fx.room101.short_code })).data,
    );
    expect(qrNight.items.find((i) => i.id === fx.paratha.id)?.is_available).toBe(true);

    // Close Breakfast long-term -> blocked even during Night Lock
    await env.ownerA1.client.rpc("set_category_availability_or_schedule", {
      p_hotel_id: fx.hotelId,
      p_category_id: fx.catBreakfast.id,
      p_override_status: "closed_indefinite",
    });
    const qrClosed = guestQrReadonlyPayloadSchema.parse(
      (await env.anon.rpc("resolve_qr_readonly", { p_short_code: fx.room101.short_code })).data,
    );
    expect(qrClosed.items.find((i) => i.id === fx.paratha.id)?.is_available).toBe(false);
  });

  it("T7A-04: finite stock atomic decrement auto-sells out, todays_board mode, and dining_hall_policy", async () => {
    const fx = await seedHotel("T04");

    // Set Chicken Curry stock = 2, Dal Makhani = Fresh Today
    await env.kitchenA.client.rpc("update_floating_menu_item", {
      p_hotel_id: fx.hotelId,
      p_menu_item_id: fx.chicken.id,
      p_stock_remaining: 2,
    });
    await env.kitchenA.client.rpc("update_floating_menu_item", {
      p_hotel_id: fx.hotelId,
      p_menu_item_id: fx.dal.id,
      p_is_featured_fresh: true,
    });

    // Ordering 3 when only 2 left -> INSUFFICIENT_ITEM_STOCK
    const overErr = await env.anon.rpc("handle_qr_action", {
      p_qr_token: fx.room101.qr_token,
      p_qr_session_version: fx.room101.qr_session_version,
      p_action_type: "food_order",
      p_guest_name: "Meera Guest",
      p_guest_phone_e164: "+919876543211",
      p_delivery_mode: "live",
      p_items: [{ menu_item_id: fx.chicken.id, quantity: 3 }],
    });
    expect(overErr.error?.message).toContain("INSUFFICIENT_ITEM_STOCK");

    // Ordering 2 succeeds and auto-marks sold out (total = 640, tray fee = 0 while policy='none')
    const ok2 = await env.anon.rpc("handle_qr_action", {
      p_qr_token: fx.room101.qr_token,
      p_qr_session_version: fx.room101.qr_session_version,
      p_action_type: "food_order",
      p_guest_name: "Meera Guest",
      p_guest_phone_e164: "+919876543211",
      p_delivery_mode: "live",
      p_items: [{ menu_item_id: fx.chicken.id, quantity: 2 }],
    });
    expect(ok2.error).toBeNull();
    expect(ok2.data.total_amount).toBe(640);
    expect(ok2.data.tray_fee_amount).toBe(0);

    // 3rd order rejected as MENU_ITEM_OUT_OF_STOCK
    const thirdErr = await env.anon.rpc("handle_qr_action", {
      p_qr_token: fx.room101.qr_token,
      p_qr_session_version: fx.room101.qr_session_version,
      p_action_type: "food_order",
      p_guest_name: "Meera Guest",
      p_guest_phone_e164: "+919876543211",
      p_delivery_mode: "live",
      p_items: [{ menu_item_id: fx.chicken.id, quantity: 1 }],
    });
    expect(thirdErr.error?.message).toContain("MENU_ITEM_OUT_OF_STOCK");

    // todays_board mode keeps Fresh Today (Dal) & Core (Chai), hides non-featured (Mutton)
    await env.kitchenA.client.rpc("update_kitchen_board_and_dining_policy", {
      p_hotel_id: fx.hotelId,
      p_kitchen_board_mode: "todays_board",
    });
    const qrBoard = guestQrReadonlyPayloadSchema.parse(
      (await env.anon.rpc("resolve_qr_readonly", { p_short_code: fx.room101.short_code })).data,
    );
    expect(qrBoard.items.find((i) => i.id === fx.dal.id)?.is_available).toBe(true);
    expect(qrBoard.items.find((i) => i.id === fx.chai.id)?.is_available).toBe(true);
    expect(qrBoard.items.find((i) => i.id === fx.mutton.id)?.is_available).toBe(false);
    expect(qrBoard.items.find((i) => i.id === fx.mutton.id)?.hidden_reason).toBe(
      "todays_board_mode",
    );

    // Owner sets dining_hall_policy = 'tray_charge' with fee = 50
    await env.ownerA1.client.rpc("update_kitchen_board_and_dining_policy", {
      p_hotel_id: fx.hotelId,
      p_dining_hall_policy: "tray_charge",
      p_room_service_tray_fee: 50,
    });

    // Full meal room_delivery adds ₹50 tray fee
    const trayOrd = await env.anon.rpc("handle_qr_action", {
      p_qr_token: fx.room101.qr_token,
      p_qr_session_version: fx.room101.qr_session_version,
      p_action_type: "food_order",
      p_guest_name: "Meera Guest",
      p_guest_phone_e164: "+919876543211",
      p_delivery_mode: "live",
      p_items: [{ menu_item_id: fx.dal.id, quantity: 1 }],
      p_dining_mode: "room_delivery",
    });
    expect(trayOrd.error).toBeNull();
    expect(trayOrd.data.tray_fee_amount).toBe(50);
    expect(trayOrd.data.total_amount).toBe(290);

    // Full meal dine_in charges ₹0 tray fee
    const dineOrd = await env.anon.rpc("handle_qr_action", {
      p_qr_token: fx.room101.qr_token,
      p_qr_session_version: fx.room101.qr_session_version,
      p_action_type: "food_order",
      p_guest_name: "Meera Guest",
      p_guest_phone_e164: "+919876543211",
      p_delivery_mode: "live",
      p_items: [{ menu_item_id: fx.dal.id, quantity: 1 }],
      p_dining_mode: "dine_in",
      p_dine_in_arrival_minutes: 15,
    });
    expect(dineOrd.error).toBeNull();
    expect(dineOrd.data.tray_fee_amount).toBe(0);
    expect(dineOrd.data.total_amount).toBe(240);
    expect(dineOrd.data.dine_in_arrival_minutes).toBe(15);

    // Room-friendly Chai room_delivery charges ₹0 tray fee
    const chaiOrd = await env.anon.rpc("handle_qr_action", {
      p_qr_token: fx.room101.qr_token,
      p_qr_session_version: fx.room101.qr_session_version,
      p_action_type: "food_order",
      p_guest_name: "Meera Guest",
      p_guest_phone_e164: "+919876543211",
      p_delivery_mode: "live",
      p_items: [{ menu_item_id: fx.chai.id, quantity: 1 }],
      p_dining_mode: "room_delivery",
    });
    expect(chaiOrd.error).toBeNull();
    expect(chaiOrd.data.tray_fee_amount).toBe(0);
    expect(chaiOrd.data.total_amount).toBe(40);

    // Owner sets dining_hall_policy = 'dining_only' -> blocks full-meal room_delivery
    await env.ownerA1.client.rpc("update_kitchen_board_and_dining_policy", {
      p_hotel_id: fx.hotelId,
      p_dining_hall_policy: "dining_only",
    });
    const blockedOrd = await env.anon.rpc("handle_qr_action", {
      p_qr_token: fx.room101.qr_token,
      p_qr_session_version: fx.room101.qr_session_version,
      p_action_type: "food_order",
      p_guest_name: "Meera Guest",
      p_guest_phone_e164: "+919876543211",
      p_delivery_mode: "live",
      p_items: [{ menu_item_id: fx.dal.id, quantity: 1 }],
      p_dining_mode: "room_delivery",
    });
    expect(blockedOrd.error?.message).toContain("DINING_HALL_ONLY_FOR_MEALS");

    const allowedDine = await env.anon.rpc("handle_qr_action", {
      p_qr_token: fx.room101.qr_token,
      p_qr_session_version: fx.room101.qr_session_version,
      p_action_type: "food_order",
      p_guest_name: "Meera Guest",
      p_guest_phone_e164: "+919876543211",
      p_delivery_mode: "live",
      p_items: [{ menu_item_id: fx.dal.id, quantity: 1 }],
      p_dining_mode: "dine_in",
      p_dine_in_arrival_minutes: 20,
    });
    expect(allowedDine.error).toBeNull();
  });

  it("T7A-05: guest alerts (Web Push readiness, Desk command, outbox enqueue, guest response) + adversarial RLS", async () => {
    const fx = await seedHotel("T05");

    // Guest registers Web Push subscription on Room 101
    const subRes = await env.anon.rpc("register_guest_push_subscription", {
      p_qr_token: fx.room101.qr_token,
      p_qr_session_version: fx.room101.qr_session_version,
      p_endpoint: "https://fcm.googleapis.com/fcm/send/test-sub-101",
      p_p256dh: "BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U",
      p_auth_secret: "tBHItJI5svbpez7KI4CCXg",
      p_guest_phone_e164: "+919876543211",
    });
    expect(subRes.error).toBeNull();

    // Front Desk sees Room 101 push_ready=true, Room 102 push_ready=false
    const readyRes = await env.frontDeskA.client.rpc("get_room_guest_alert_readiness", {
      p_hotel_id: fx.hotelId,
    });
    expect(readyRes.error).toBeNull();
    const readiness = (readyRes.data as unknown[]).map((r) =>
      roomGuestAlertReadinessSchema.parse(r),
    );
    expect(readiness.find((r) => r.room_id === fx.room101.id)?.push_ready).toBe(true);
    expect(readiness.find((r) => r.room_id === fx.room102.id)?.push_ready).toBe(false);

    // Front Desk sends guest alert to Room 101 -> enqueues web_push_guest outbox row
    const alertRes = await env.frontDeskA.client.rpc("send_guest_desk_alert", {
      p_hotel_id: fx.hotelId,
      p_room_id: fx.room101.id,
      p_alert_kind: "item_swap_suggestion",
      p_title: "Chef Suggestion",
      p_message: "Mutton finished — swap with fresh Dal Makhani?",
      p_swap_payload: { suggested_item: "Dal Makhani" },
    });
    expect(alertRes.error).toBeNull();
    expect(alertRes.data.push_ready_count).toBe(1);
    expect(alertRes.data.whatsapp_recommended).toBe(false);
    const alertId = alertRes.data.alert_id as string;

    const { rows: outboxRows } = await env.pg.query<{ channel: string }>(
      `SELECT channel FROM public.notification_outbox
       WHERE hotel_id = $1 AND channel = 'web_push_guest'`,
      [fx.hotelId],
    );
    expect(outboxRows.length).toBe(1);

    // Guest sees alert in get_guest_order_status & responds accepted_swap
    const statusRes = await env.anon.rpc("get_guest_order_status", {
      p_qr_token: fx.room101.qr_token,
      p_qr_session_version: fx.room101.qr_session_version,
      p_order_ids: [],
    });
    expect(statusRes.error).toBeNull();
    const parsedStatus = guestOrderStatusResponseSchema.parse(statusRes.data);
    expect(parsedStatus.guest_alerts.length).toBe(1);
    expect(parsedStatus.guest_alerts[0]?.id).toBe(alertId);

    const respRes = await env.anon.rpc("respond_to_guest_alert", {
      p_qr_token: fx.room101.qr_token,
      p_qr_session_version: fx.room101.qr_session_version,
      p_alert_id: alertId,
      p_response: "accepted_swap",
    });
    expect(respRes.error).toBeNull();
    expect(respRes.data.guest_response).toBe("accepted_swap");

    // Adversarial RLS: Kitchen DENIED RPCs and gets 0 rows on guest_push_subscriptions & guest_alerts
    const kitSend = await env.kitchenA.client.rpc("send_guest_desk_alert", {
      p_hotel_id: fx.hotelId,
      p_room_id: fx.room101.id,
      p_alert_kind: "food_ready_dining",
      p_title: "Ready",
      p_message: "Food ready",
    });
    expect(kitSend.error).not.toBeNull();

    const kitReady = await env.kitchenA.client.rpc("get_room_guest_alert_readiness", {
      p_hotel_id: fx.hotelId,
    });
    expect(kitReady.error).not.toBeNull();

    const kitSubs = await env.kitchenA.client
      .from("guest_push_subscriptions")
      .select("id")
      .eq("hotel_id", fx.hotelId);
    expect(kitSubs.data?.length ?? 0).toBe(0);

    const kitAlerts = await env.kitchenA.client
      .from("guest_alerts")
      .select("id")
      .eq("hotel_id", fx.hotelId);
    expect(kitAlerts.data?.length ?? 0).toBe(0);

    // Cross-hotel isolation: Owner B gets 0 rows & denied RPC
    const ownerBAlerts = await env.ownerB.client
      .from("guest_alerts")
      .select("id")
      .eq("hotel_id", fx.hotelId);
    expect(ownerBAlerts.data?.length ?? 0).toBe(0);

    const ownerBSend = await env.ownerB.client.rpc("send_guest_desk_alert", {
      p_hotel_id: fx.hotelId,
      p_room_id: fx.room101.id,
      p_alert_kind: "custom",
      p_title: "Cross Hotel",
      p_message: "Should fail",
    });
    expect(ownerBSend.error).not.toBeNull();

    // Authenticated hard DELETE on guest_alerts must fail
    const delRes = await env.ownerA1.client
      .from("guest_alerts")
      .delete()
      .eq("id", alertId);
    expect(delRes.error).not.toBeNull();
  });

  it("T7A-10: claim_notification_outbox_batch resolves web_push_guest subscriptions & short_code; deactivate_guest_push_subscriptions is service_role-only", async () => {
    const fx = await seedHotel("t10");

    // Register an active Web Push subscription on Room 101
    const endpoint = `https://fcm.googleapis.com/fcm/send/sub-${Date.now()}`;
    const p256dh = "BFBfYLNgGgxLvseI7pvvW7qbenPu4XI4QaO8KIXq1KrKStIHLCGnqj6fa7cDKZm-Yv8-JPq3CdW84za5xtPx1Y4";
    const authSecret = "AAAAAAAAAAAAAAAAAAAAAA==";
    const subRes = await env.anon.rpc("register_guest_push_subscription", {
      p_qr_token: fx.room101.qr_token,
      p_qr_session_version: fx.room101.qr_session_version,
      p_endpoint: endpoint,
      p_p256dh: p256dh,
      p_auth_secret: authSecret,
      p_guest_phone_e164: "+919811112222",
      p_user_agent: "Android Chrome Test",
    });
    expect(subRes.error).toBeNull();
    const subId = subRes.data.subscription_id as string;

    // Front Desk sends a guest alert -> enqueues web_push_guest outbox row
    const alertRes = await env.frontDeskA.client.rpc("send_guest_desk_alert", {
      p_hotel_id: fx.hotelId,
      p_room_id: fx.room101.id,
      p_alert_kind: "food_ready_dining",
      p_title: "Food Ready",
      p_message: "Please come to the dining hall — dinner is served hot!",
    });
    expect(alertRes.error).toBeNull();
    expect(alertRes.data.push_ready_count).toBe(1);

    // Claim pending outbox rows and verify our web_push_guest row resolves subscriptions + short_code.
    const claimRes = await env.service.rpc("claim_notification_outbox_batch", {
      p_limit: 100,
    });
    expect(claimRes.error).toBeNull();
    const claimed = (claimRes.data ?? []) as Array<{
      id: string;
      hotel_id: string;
      channel: string;
      guest_short_code: string | null;
      recipient_web_push_subscriptions: Array<{
        id: string;
        endpoint: string;
        p256dh: string;
        auth_secret: string;
      }>;
    }>;
    const row = claimed.find(
      (r) => r.hotel_id === fx.hotelId && r.channel === "web_push_guest",
    );
    expect(row).toBeDefined();
    expect(row?.guest_short_code).toBe(fx.room101.short_code);
    expect(row?.recipient_web_push_subscriptions).toEqual([
      {
        id: subId,
        endpoint,
        p256dh,
        auth_secret: authSecret,
      },
    ]);

    // Authenticated roles MUST be denied deactivate_guest_push_subscriptions
    const deskDeact = await env.frontDeskA.client.rpc("deactivate_guest_push_subscriptions", {
      p_subscription_ids: [subId],
    });
    expect(deskDeact.error).not.toBeNull();

    const ownerDeact = await env.ownerA1.client.rpc("deactivate_guest_push_subscriptions", {
      p_subscription_ids: [subId],
    });
    expect(ownerDeact.error).not.toBeNull();

    // service_role deactivates dead subscription (e.g. HTTP 410 Gone)
    const svcDeact = await env.service.rpc("deactivate_guest_push_subscriptions", {
      p_subscription_ids: [subId],
    });
    expect(svcDeact.error).toBeNull();
    expect(svcDeact.data).toBe(1);

    // Readiness flips back to push_ready: false
    const readyRes = await env.frontDeskA.client.rpc("get_room_guest_alert_readiness", {
      p_hotel_id: fx.hotelId,
      p_room_id: fx.room101.id,
    });
    expect(readyRes.error).toBeNull();
    const readiness = (readyRes.data as unknown[]).map((r) =>
      roomGuestAlertReadinessSchema.parse(r),
    );
    expect(readiness[0]?.push_ready).toBe(false);
    expect(readiness[0]?.push_subscription_count).toBe(0);
  });
});
