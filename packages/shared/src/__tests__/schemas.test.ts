import { describe, expect, it } from "vitest";
import {
  SARAI_COLORS,
  SARAI_RADIUS,
  SARAI_TYPOGRAPHY,
  amendStayFinancialsInputSchema,
  createCheckinInputSchema,
  forensicCalendarResponseSchema,
  forensicDayDetailSchema,
  guestOrderNudgeRequestSchema,
  guestOrderStatusResponseSchema,
  guestQrReadonlyPayloadSchema,
  handleQrActionInputSchema,
  indianPhoneE164Schema,
  membershipInviteSchema,
  normalizeIndianPhoneE164,
  offlineMutationEnvelopeSchema,
  ownerAlertPreferencesSchema,
  ownerAlertResolutionDetailSchema,
  roleHomePayloadSchema,
  roomOperationalDetailSchema,
  whitelistedPhonesListSchema,
} from "../index";

const UUID_1 = "11111111-1111-4111-8111-111111111111";
const UUID_2 = "22222222-2222-4222-8222-222222222222";
const UUID_3 = "33333333-3333-4333-8333-333333333333";
const ISO_NOW = "2026-12-22T06:00:00.000Z";

describe("Indian phone normalization", () => {
  it("normalizes 10-digit, 0-prefixed, 91-prefixed, and spaced +91 numbers", () => {
    expect(normalizeIndianPhoneE164("9876543210")).toBe("+919876543210");
    expect(normalizeIndianPhoneE164("09876543210")).toBe("+919876543210");
    expect(normalizeIndianPhoneE164("919876543210")).toBe("+919876543210");
    expect(normalizeIndianPhoneE164("+91 98765-43210")).toBe("+919876543210");
    expect(indianPhoneE164Schema.parse("98765 43210")).toBe("+919876543210");
  });

  it("rejects invalid prefixes, short numbers, and non-Indian codes", () => {
    expect(() => normalizeIndianPhoneE164("+911234567890")).toThrow();
    expect(() => normalizeIndianPhoneE164("5876543210")).toThrow();
    expect(() => normalizeIndianPhoneE164("987654321")).toThrow();
    expect(indianPhoneE164Schema.safeParse("+14155551234").success).toBe(false);
    expect(indianPhoneE164Schema.safeParse("+910000000000").success).toBe(false);
  });
});

describe("Sarai design tokens guard", () => {
  it("enforces 0px border radius and approved non-serif font pairing", () => {
    expect(SARAI_RADIUS.none).toBe(0);
    expect(SARAI_COLORS.canvasDark).toBe("#0A0A0A");
    expect(SARAI_COLORS.surfaceLight).toBe("#FFFFFF");
    expect(SARAI_TYPOGRAPHY.displayFont).toBe("Plus Jakarta Sans");
    expect(SARAI_TYPOGRAPHY.monoFont).toBe("JetBrains Mono");
    expect(SARAI_TYPOGRAPHY.tabularNums).toBe(true);

    const serialized = JSON.stringify({
      SARAI_RADIUS,
      SARAI_COLORS,
      SARAI_TYPOGRAPHY,
    }).toLowerCase();

    for (const banned of [
      "playfair",
      "georgia",
      "times",
      "merriweather",
      "serif",
    ]) {
      expect(serialized).not.toContain(banned);
    }
  });
});

describe("QR guest action & department/delivery_mode schemas", () => {
  it("defaults sarai_marketing_opt_in to false for wifi_unlock and forbids order items", () => {
    const parsed = handleQrActionInputSchema.parse({
      qr_token: UUID_1,
      qr_session_version: 1,
      action_type: "wifi_unlock",
      guest_name: "Aarav",
      guest_phone_e164: "9876543210",
    });

    expect(parsed.sarai_marketing_opt_in).toBe(false);
    expect(parsed.guest_phone_e164).toBe("+919876543210");

    const withItems = handleQrActionInputSchema.safeParse({
      qr_token: UUID_1,
      qr_session_version: 1,
      action_type: "wifi_unlock",
      guest_name: "Aarav",
      guest_phone_e164: "9876543210",
      items: [
        {
          menu_item_id: UUID_2,
          name: "Masala Chai",
          quantity: 1,
          unit_price: 40,
        },
      ],
    });
    expect(withItems.success).toBe(false);
  });

  it("validates food_order department='kitchen' and morning_scheduled slot requirement", () => {
    const validMorning = handleQrActionInputSchema.safeParse({
      qr_token: UUID_1,
      qr_session_version: 2,
      action_type: "food_order",
      department: "kitchen",
      delivery_mode: "morning_scheduled",
      scheduled_slot: "08:00-08:30",
      guest_name: "Meera",
      guest_phone_e164: "9876543210",
      items: [
        {
          menu_item_id: UUID_2,
          name: "Aloo Paratha",
          quantity: 2,
          unit_price: 120,
        },
      ],
    });
    expect(validMorning.success).toBe(true);

    const missingSlot = handleQrActionInputSchema.safeParse({
      qr_token: UUID_1,
      qr_session_version: 2,
      action_type: "food_order",
      department: "kitchen",
      delivery_mode: "morning_scheduled",
      guest_name: "Meera",
      guest_phone_e164: "9876543210",
      items: [
        {
          menu_item_id: UUID_2,
          name: "Aloo Paratha",
          quantity: 2,
          unit_price: 120,
        },
      ],
    });
    expect(missingSlot.success).toBe(false);

    const wrongDepartment = handleQrActionInputSchema.safeParse({
      qr_token: UUID_1,
      qr_session_version: 2,
      action_type: "food_order",
      department: "room_service",
      delivery_mode: "live",
      guest_name: "Meera",
      guest_phone_e164: "9876543210",
      items: [
        {
          menu_item_id: UUID_2,
          name: "Maggi",
          quantity: 1,
          unit_price: 80,
        },
      ],
    });
    expect(wrongDepartment.success).toBe(false);
  });

  it("enforces department='room_service' and delivery_mode='live' for waiter_call and room_service_request", () => {
    const validWaiter = handleQrActionInputSchema.safeParse({
      qr_token: UUID_1,
      qr_session_version: 1,
      action_type: "waiter_call",
      department: "room_service",
      delivery_mode: "live",
      guest_name: "Kabir",
      guest_phone_e164: "9876543210",
    });
    expect(validWaiter.success).toBe(true);

    const wrongWaiterDept = handleQrActionInputSchema.safeParse({
      qr_token: UUID_1,
      qr_session_version: 1,
      action_type: "waiter_call",
      department: "kitchen",
      delivery_mode: "live",
      guest_name: "Kabir",
      guest_phone_e164: "9876543210",
    });
    expect(wrongWaiterDept.success).toBe(false);
  });
});

describe("Check-in, financial amendments, and membership pre-invites", () => {
  it("rejects negative tariffs or advances in check-ins", () => {
    const negTariff = createCheckinInputSchema.safeParse({
      hotel_id: UUID_1,
      room_id: UUID_2,
      guest_name: "Rohan",
      guest_phone_e164: "9876543210",
      nightly_tariff: -500,
      planned_checkout_date: "2026-12-24",
      source: "walk_in",
      guest_count: 2,
      advance_paid: 0,
      advance_payment_mode: "cash",
      client_recorded_at: ISO_NOW,
      mutation_uuid: UUID_3,
    });
    expect(negTariff.success).toBe(false);

    const negAdvance = createCheckinInputSchema.safeParse({
      hotel_id: UUID_1,
      room_id: UUID_2,
      guest_name: "Rohan",
      guest_phone_e164: "9876543210",
      nightly_tariff: 2500,
      planned_checkout_date: "2026-12-24",
      source: "walk_in",
      guest_count: 2,
      advance_paid: -100,
      advance_payment_mode: "cash",
      client_recorded_at: ISO_NOW,
      mutation_uuid: UUID_3,
    });
    expect(negAdvance.success).toBe(false);
  });

  it("requires amendment reason and at least one changed financial field", () => {
    const noFields = amendStayFinancialsInputSchema.safeParse({
      hotel_id: UUID_1,
      stay_id: UUID_2,
      reason: "Owner approved discount",
    });
    expect(noFields.success).toBe(false);

    const shortReason = amendStayFinancialsInputSchema.safeParse({
      hotel_id: UUID_1,
      stay_id: UUID_2,
      new_nightly_tariff: 1800,
      reason: "ok",
    });
    expect(shortReason.success).toBe(false);

    const valid = amendStayFinancialsInputSchema.safeParse({
      hotel_id: UUID_1,
      stay_id: UUID_2,
      new_nightly_tariff: 1800,
      reason: "Early bird negotiated rate",
    });
    expect(valid.success).toBe(true);
  });

  it("supports pre-invited co-owner membership with nullable user_id while requiring user_id for active status", () => {
    const invited = membershipInviteSchema.safeParse({
      hotel_id: UUID_1,
      user_id: null,
      phone_e164: "9876543210",
      role: "owner",
      status: "invited",
      display_name: "Co-Owner Rajesh",
    });
    expect(invited.success).toBe(true);

    const activeWithoutUser = membershipInviteSchema.safeParse({
      hotel_id: UUID_1,
      user_id: null,
      phone_e164: "9876543210",
      role: "owner",
      status: "active",
      display_name: "Co-Owner Rajesh",
    });
    expect(activeWithoutUser.success).toBe(false);
  });
});

describe("Offline mutation envelope & strict role payload isolation", () => {
  it("requires mutation_uuid and ISO client_recorded_at", () => {
    const valid = offlineMutationEnvelopeSchema.safeParse({
      type: "toggle_night_lock",
      mutation_uuid: UUID_1,
      client_recorded_at: ISO_NOW,
      payload: {
        hotel_id: UUID_2,
        accepting_live_orders: false,
        client_recorded_at: ISO_NOW,
        mutation_uuid: UUID_1,
      },
    });
    expect(valid.success).toBe(true);

    const missingUuid = offlineMutationEnvelopeSchema.safeParse({
      type: "toggle_night_lock",
      client_recorded_at: ISO_NOW,
      payload: {
        hotel_id: UUID_2,
        accepting_live_orders: false,
        client_recorded_at: ISO_NOW,
        mutation_uuid: UUID_1,
      },
    });
    expect(missingUuid.success).toBe(false);
  });

  it("rejects forbidden revenue/alert fields on front_desk payloads", () => {
    const leaked = roleHomePayloadSchema.safeParse({
      role: "front_desk",
      hotel_id: UUID_1,
      active_season: "off_season",
      snapshot: {
        occupied_rooms: 4,
        total_rooms: 10,
        upcoming_bookings_today: 1,
        next_arrival_time: "14:00",
        upcoming_bookings_tomorrow: 2,
        active_kitchen_orders: 1,
        active_room_service_orders: 0,
        logged_revenue_today: 12000,
      },
      rooms: [],
      desk_nudges: [],
      bookings: [],
      orders: [],
      accepting_live_orders: true,
    });
    expect(leaked.success).toBe(false);

    const leakedAlerts = roleHomePayloadSchema.safeParse({
      role: "front_desk",
      hotel_id: UUID_1,
      active_season: "off_season",
      snapshot: {
        occupied_rooms: 4,
        total_rooms: 10,
        upcoming_bookings_today: 1,
        next_arrival_time: "14:00",
        upcoming_bookings_tomorrow: 2,
        active_kitchen_orders: 1,
        active_room_service_orders: 0,
      },
      rooms: [],
      desk_nudges: [],
      bookings: [],
      orders: [],
      accepting_live_orders: true,
      alerts: [],
    });
    expect(leakedAlerts.success).toBe(false);

    const validDesk = roleHomePayloadSchema.safeParse({
      role: "front_desk",
      hotel_id: UUID_1,
      active_season: "off_season",
      snapshot: {
        occupied_rooms: 1,
        total_rooms: 10,
        upcoming_bookings_today: 1,
        next_arrival_time: "14:00",
        upcoming_bookings_tomorrow: 0,
        active_kitchen_orders: 1,
        active_room_service_orders: 0,
      },
      rooms: [
        {
          id: UUID_2,
          label: "101",
          tier: "deluxe",
          status: "occupied",
          grid_order: 0,
          active_stay_id: UUID_3,
          active_guest_name: "Aarav",
        },
      ],
      desk_nudges: [],
      bookings: [
        {
          id: UUID_3,
          room_id: null,
          guest_name: "Meera",
          guest_phone_e164: "+919876543210",
          check_in_date: "2026-12-23",
          expected_arrival_time: "14:00",
          planned_checkout_date: "2026-12-25",
          quoted_tariff: 2500,
          advance_paid: 1000,
          status: "confirmed",
        },
      ],
      orders: [],
      accepting_live_orders: true,
    });
    expect(validDesk.success).toBe(true);
  });

  it("rejects phone numbers, room matrix, sponsor cards, and room_service orders on kitchen payloads", () => {
    const leakedPhone = roleHomePayloadSchema.safeParse({
      role: "kitchen",
      hotel_id: UUID_1,
      snapshot: {
        new_orders: 1,
        preparing_orders: 0,
        done_today: 4,
        late_orders_over_20m: 0,
        out_of_stock_count: 1,
      },
      live_orders: [
        {
          id: UUID_2,
          room_label: "102",
          department: "kitchen",
          delivery_mode: "live",
          scheduled_slot: null,
          status: "new",
          note: null,
          moved_from_room_label: null,
          items: [{ name: "Chai", quantity: 2, notes: null }],
          created_at: ISO_NOW,
          guest_phone_e164: "+919876543210",
        },
      ],
      morning_preorders: [],
      menu_stock: [],
    });
    expect(leakedPhone.success).toBe(false);

    const leakedRoomService = roleHomePayloadSchema.safeParse({
      role: "kitchen",
      hotel_id: UUID_1,
      snapshot: {
        new_orders: 1,
        preparing_orders: 0,
        done_today: 4,
        late_orders_over_20m: 0,
        out_of_stock_count: 0,
      },
      live_orders: [
        {
          id: UUID_2,
          room_label: "102",
          department: "room_service",
          delivery_mode: "live",
          scheduled_slot: null,
          status: "new",
          note: null,
          moved_from_room_label: null,
          items: [{ name: "Extra Quilt", quantity: 1, notes: null }],
          created_at: ISO_NOW,
        },
      ],
      morning_preorders: [],
      menu_stock: [],
    });
    expect(leakedRoomService.success).toBe(false);

    const leakedSponsor = roleHomePayloadSchema.safeParse({
      role: "kitchen",
      hotel_id: UUID_1,
      snapshot: {
        new_orders: 0,
        preparing_orders: 0,
        done_today: 0,
        late_orders_over_20m: 0,
        out_of_stock_count: 0,
      },
      live_orders: [],
      morning_preorders: [],
      menu_stock: [],
      sponsor_card: null,
    });
    expect(leakedSponsor.success).toBe(false);

    const validKitchen = roleHomePayloadSchema.safeParse({
      role: "kitchen",
      hotel_id: UUID_1,
      snapshot: {
        new_orders: 1,
        preparing_orders: 0,
        done_today: 2,
        late_orders_over_20m: 1,
        out_of_stock_count: 0,
      },
      live_orders: [
        {
          id: UUID_2,
          room_label: "103",
          department: "kitchen",
          delivery_mode: "live",
          scheduled_slot: null,
          status: "new",
          note: "No onion",
          moved_from_room_label: "102",
          items: [{ name: "Pahadi Maggi", quantity: 2, notes: "Extra hot" }],
          created_at: ISO_NOW,
        },
      ],
      morning_preorders: [],
      menu_stock: [
        {
          id: UUID_3,
          name: "Masala Chai",
          category: "Hot Beverages",
          dietary: "veg",
          is_available: true,
        },
      ],
    });
    expect(validKitchen.success).toBe(true);

    const leakedRoomDetailAlert = roomOperationalDetailSchema.safeParse({
      room: {
        id: UUID_1,
        label: "101",
        tier: "deluxe",
        status: "vacant",
        grid_order: 0,
        floor_rate_off_season: 1500,
        floor_rate_peak_season: 3000,
        short_code: "MDW101",
      },
      active_season: "off_season",
      hotel_meta: {
        name: "Hotel Midway",
        wifi_ssid: "Midway-5G",
        upi_vpa: null,
        reception_phone: "+919800000001",
      },
      active_stay: null,
      room_orders: [],
      upcoming_bookings: [],
      alerts: [],
    });
    expect(leakedRoomDetailAlert.success).toBe(false);

    const validOwner = roleHomePayloadSchema.safeParse({
      role: "owner",
      hotel_id: UUID_1,
      reception_phone: "+919800000001",
      accepting_live_orders: true,
      active_season: "off_season",
      snapshot: {
        logged_revenue_today: 18500,
        occupied_rooms: 7,
        total_rooms: 10,
        active_kitchen_orders: 2,
        active_room_service_orders: 1,
      },
      setup_counts: {
        menu_items_count: 72,
        non_owner_staff_count: 2,
      },
      alerts: [],
      upcoming_bookings: [],
      rooms: [],
      sponsor_card: null,
    });
    expect(validOwner.success).toBe(true);
  });
});

describe("Step 3 guest QR schemas", () => {
  it("accepts valid read-only QR payload and rejects leaked wifi_password", () => {
    const base = {
      short_code: "MDW101",
      hotel_name: "Hotel Midway",
      room_label: "101",
      qr_token: UUID_1,
      qr_session_version: 1,
      accepting_live_orders: true,
      reception_phone: "+919800000001",
      wifi_ssid: "Midway-WiFi",
      checkout_cutoff_time: "11:00",
      morning_slots: ["07:30-08:00", "08:00-08:30"],
      categories: [{ id: UUID_2, name: "Hot Drinks", sort_order: 0 }],
      items: [
        {
          id: UUID_3,
          category_id: UUID_2,
          name: "Masala Chai",
          description: null,
          price: 40,
          dietary: "veg",
          department: "kitchen",
          is_available: true,
          is_morning_preorder_eligible: true,
        },
      ],
      post_order_sponsor: null,
    };

    expect(guestQrReadonlyPayloadSchema.safeParse(base).success).toBe(true);
    expect(
      guestQrReadonlyPayloadSchema.safeParse({
        ...base,
        wifi_password: "secret-password",
      }).success,
    ).toBe(false);
  });

  it("validates guest order notes, status payload, and nudge request", () => {
    const foodWithNote = handleQrActionInputSchema.safeParse({
      qr_token: UUID_1,
      qr_session_version: 1,
      action_type: "food_order",
      department: "kitchen",
      delivery_mode: "live",
      guest_name: "Riya",
      guest_phone_e164: "9876543210",
      note: "Less spicy, Extra hot",
      items: [
        {
          menu_item_id: UUID_2,
          name: "Masala Chai",
          quantity: 1,
          unit_price: 40,
        },
      ],
    });
    expect(foodWithNote.success).toBe(true);

    const status = guestOrderStatusResponseSchema.safeParse({
      room_label: "101",
      qr_session_version: 1,
      accepting_live_orders: true,
      orders: [
        {
          id: UUID_2,
          department: "kitchen",
          delivery_mode: "live",
          request_kind: "food_order",
          status: "preparing",
          scheduled_slot: null,
          total_amount: 80,
          items: [{ name: "Masala Chai", quantity: 2, unit_price: 40, notes: null }],
          note: "Less spicy",
          nudge_count: 0,
          last_nudged_at: null,
          created_at: ISO_NOW,
          can_nudge: true,
        },
      ],
      post_order_sponsor: null,
    });
    expect(status.success).toBe(true);

    expect(
      guestOrderNudgeRequestSchema.safeParse({
        qr_token: UUID_1,
        qr_session_version: 1,
        order_id: UUID_2,
      }).success,
    ).toBe(true);
  });
});

describe("Step 4 Owner forensic, whitelist, and alert preference schemas", () => {
  it("validates alert detail, whitelist list, forensic calendar, day detail, and alert prefs", () => {
    expect(
      ownerAlertResolutionDetailSchema.safeParse({
        id: UUID_1,
        hotel_id: UUID_2,
        room_id: UUID_3,
        room_label: "103",
        alert_type: "unregistered_qr_activity",
        severity: "crimson",
        status: "open",
        summary: "Room 103 placed kitchen order while vacant",
        trigger_phone_e164: "+919876543210",
        is_phone_whitelisted: false,
        action_count: 1,
        grace_expires_at: null,
        owner_note: null,
        metadata: { total_amount: 80 },
        reception_phone: "+919800000001",
        resolved_by_name: null,
        resolved_at: null,
        created_at: ISO_NOW,
        linked_stay: null,
        linked_order: null,
      }).success,
    ).toBe(true);

    expect(
      whitelistedPhonesListSchema.safeParse({
        manual: [
          {
            id: UUID_1,
            phone_e164: "+919876543210",
            reason: "Owner wife phone",
            created_at: ISO_NOW,
          },
        ],
        staff_auto: [
          {
            membership_id: UUID_2,
            display_name: "Reception",
            role: "front_desk",
            phone_e164: "+919800000002",
          },
        ],
      }).success,
    ).toBe(true);

    expect(
      forensicCalendarResponseSchema.safeParse({
        window_days: 60,
        today_ist: "2026-12-22",
        month_start: "2026-12-01",
        month_end: "2026-12-31",
        alert_days_count: 1,
        alert_dates: ["2026-12-22"],
        days: [
          {
            date: "2026-12-22",
            critical_count: 1,
            override_count: 0,
            clean_activity_count: 3,
            occupied_stays_count: 2,
            orders_count: 4,
            day_status: "critical",
          },
        ],
      }).success,
    ).toBe(true);

    expect(
      forensicDayDetailSchema.safeParse({
        date: "2026-12-22",
        context: {
          total_rooms: 10,
          occupied_rooms_count: 2,
          checkins_count: 1,
          checkouts_count: 0,
          orders_count: 3,
          kitchen_orders_count: 2,
          room_service_orders_count: 1,
          critical_count: 1,
          override_count: 0,
        },
        alerts_on_day: [],
        timeline: [
          {
            id: UUID_1,
            event_type: "checkin_created",
            severity: "amber",
            summary: "Checked in guest",
            room_label: "101",
            actor_role: "front_desk",
            actor_name: "Reception",
            client_recorded_at: ISO_NOW,
            server_received_at: ISO_NOW,
            is_backfilled: true,
            gap_minutes: 12.5,
            payload: { nightly_tariff: 2000 },
            owner_note: null,
            created_at: ISO_NOW,
          },
        ],
      }).success,
    ).toBe(true);

    expect(
      ownerAlertPreferencesSchema.safeParse({
        membership_id: UUID_1,
        hotel_id: UUID_2,
        hotel_name: "Hotel Midway",
        telegram_chat_id: "123456789",
        alert_prefs: { fcm: true, telegram: true, crimson_alarm: true },
        fcm_token_registered: false,
        recent_deliveries: [],
      }).success,
    ).toBe(true);
  });
});
