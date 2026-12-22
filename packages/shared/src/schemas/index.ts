import { z } from "zod";

/**
 * Normalizes Indian mobile numbers into strict E.164 format (+91XXXXXXXXXX).
 * Accepts 10-digit, 0-prefixed, 91-prefixed, or +91-prefixed strings with
 * optional spaces/hyphens/parentheses. Rejects anything outside [6-9]\d{9}.
 */
export function normalizeIndianPhoneE164(input: string): string {
  const cleaned = input.replace(/[\s\-()]/g, "");
  let digits = cleaned;

  if (cleaned.startsWith("+91")) {
    digits = cleaned.slice(3);
  } else if (cleaned.startsWith("91") && cleaned.length === 12) {
    digits = cleaned.slice(2);
  } else if (cleaned.startsWith("0") && cleaned.length === 11) {
    digits = cleaned.slice(1);
  }

  if (!/^[6-9]\d{9}$/.test(digits)) {
    throw new Error("Invalid Indian mobile number (expected +91 followed by 10 digits starting with 6-9)");
  }

  return `+91${digits}`;
}

export const indianPhoneE164Schema = z
  .string()
  .min(10, "Phone number is too short")
  .max(20, "Phone number is too long")
  .transform((value, ctx) => {
    try {
      return normalizeIndianPhoneE164(value);
    } catch {
      ctx.addIssue({
        code: "custom",
        message: "Must be a valid Indian +91 mobile number starting with 6-9",
      });
      return z.NEVER;
    }
  });

// Core domain enums (aligned with Checkpoint 0B-2 PostgreSQL enums)
export const staffRoleSchema = z.enum(["owner", "front_desk", "kitchen"]);
export const membershipStatusSchema = z.enum(["invited", "active", "revoked"]);
export const seasonModeSchema = z.enum(["off_season", "peak_season"]);
export const roomStatusSchema = z.enum([
  "vacant",
  "occupied",
  "cleaning",
  "maintenance",
]);
export const stayStatusSchema = z.enum(["active", "checked_out"]);
export const staySourceSchema = z.enum([
  "walk_in",
  "booking",
  "ota_mmt",
  "ota_booking",
  "ota_other",
  "direct_repeat",
]);
export const paymentModeSchema = z.enum([
  "cash",
  "upi",
  "ota_prepaid",
  "card",
  "unpaid",
]);
export const bookingStatusSchema = z.enum([
  "confirmed",
  "checked_in",
  "cancelled",
  "no_show",
]);
export const orderDepartmentSchema = z.enum(["kitchen", "room_service"]);
export const deliveryModeSchema = z.enum(["live", "morning_scheduled"]);
export const orderStatusSchema = z.enum([
  "new",
  "preparing",
  "ready",
  "delivered",
  "cancelled",
]);
export const qrActionTypeSchema = z.enum([
  "wifi_unlock",
  "food_order",
  "room_service_request",
  "waiter_call",
]);
export const morningSlotSchema = z.enum([
  "07:30-08:00",
  "08:00-08:30",
  "08:30-09:00",
  "09:00-09:30",
]);
export const dietaryTypeSchema = z.enum(["veg", "non_veg", "egg"]);
export const alertSeveritySchema = z.enum(["info", "amber", "crimson"]);
export const alertStatusSchema = z.enum([
  "pending_grace",
  "open",
  "resolved_auto",
  "acknowledged",
  "false_alarm_whitelisted",
]);
export const alertTypeSchema = z.enum([
  "unregistered_qr_activity",
  "below_floor_tariff",
  "short_stay_under_8h",
  "phone_mismatch_occupied",
  "overstay_or_resold_room",
  "unresolved_overstay",
  "zero_scan_room_streak",
  "zero_scan_staff_ratio",
  "tariff_or_advance_reduced",
  "return_code_redeemed",
  "room_renamed",
  "offline_backfill_detected",
  "menu_price_changed",
]);

// Auth, pre-invite & pairing schemas
export const pairingCodeSchema = z
  .string()
  .regex(/^\d{6}$/, "Pairing code must be exactly 6 digits");
export const staffPinSchema = z
  .string()
  .regex(/^\d{4}$/, "Staff PIN must be exactly 4 digits");
export const recoveryCodeSchema = z
  .string()
  .regex(/^[A-Z0-9]{8}$/, "Recovery code must be 8 uppercase alphanumeric characters");

export const membershipInviteSchema = z
  .strictObject({
    hotel_id: z.uuid(),
    user_id: z.uuid().nullable().optional(),
    phone_e164: indianPhoneE164Schema,
    role: staffRoleSchema,
    status: membershipStatusSchema.default("invited"),
    display_name: z.string().trim().min(1).max(80),
  })
  .superRefine((data, ctx) => {
    if (data.status === "active" && !data.user_id) {
      ctx.addIssue({
        code: "custom",
        path: ["user_id"],
        message: "Active memberships must be bound to an auth user_id",
      });
    }
  });

// QR Guest Action Input (Refinement 1: wifi_unlock never enters orders; department vs delivery_mode split)
export const qrOrderItemSchema = z.strictObject({
  menu_item_id: z.uuid(),
  name: z.string().trim().min(1).max(120),
  quantity: z.number().int().min(1).max(20),
  unit_price: z.number().nonnegative(),
  notes: z.string().trim().max(200).optional(),
});

const qrActionBaseShape = {
  qr_token: z.uuid(),
  qr_session_version: z.number().int().min(1),
  guest_name: z.string().trim().min(1).max(80),
  guest_phone_e164: indianPhoneE164Schema,
  sarai_marketing_opt_in: z.boolean().default(false),
  idempotency_key: z.uuid().optional(),
};

export const handleQrActionInputSchema = z.discriminatedUnion("action_type", [
  z.strictObject({
    ...qrActionBaseShape,
    action_type: z.literal("wifi_unlock"),
    items: z.array(qrOrderItemSchema).max(0).optional(),
  }),
  z
    .strictObject({
      ...qrActionBaseShape,
      action_type: z.literal("food_order"),
      department: z.literal("kitchen"),
      delivery_mode: deliveryModeSchema,
      scheduled_slot: morningSlotSchema.optional(),
      note: z.string().trim().max(200).optional(),
      items: z.array(qrOrderItemSchema).min(1),
    })
    .superRefine((data, ctx) => {
      if (data.delivery_mode === "morning_scheduled" && !data.scheduled_slot) {
        ctx.addIssue({
          code: "custom",
          path: ["scheduled_slot"],
          message: "Morning scheduled orders require a delivery time slot",
        });
      }
      if (data.delivery_mode === "live" && data.scheduled_slot) {
        ctx.addIssue({
          code: "custom",
          path: ["scheduled_slot"],
          message: "Live orders cannot specify a morning scheduled_slot",
        });
      }
    }),
  z.strictObject({
    ...qrActionBaseShape,
    action_type: z.literal("room_service_request"),
    department: z.literal("room_service"),
    delivery_mode: z.literal("live"),
    note: z.string().trim().max(200).optional(),
    items: z.array(qrOrderItemSchema).min(1),
  }),
  z.strictObject({
    ...qrActionBaseShape,
    action_type: z.literal("waiter_call"),
    department: z.literal("room_service"),
    delivery_mode: z.literal("live"),
    note: z.string().trim().max(200).optional(),
  }),
]);

// Operational & Offline RPC Input Schemas
export const createCheckinInputSchema = z.strictObject({
  hotel_id: z.uuid(),
  room_id: z.uuid(),
  guest_name: z.string().trim().min(1).max(80),
  guest_phone_e164: indianPhoneE164Schema,
  nightly_tariff: z.number().nonnegative(),
  planned_checkout_date: z.iso.date(),
  source: staySourceSchema,
  guest_count: z.number().int().min(1).max(20),
  advance_paid: z.number().nonnegative().default(0),
  advance_payment_mode: paymentModeSchema.default("unpaid"),
  booking_id: z.uuid().nullable().optional(),
  return_code: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9-]{4,20}$/)
    .optional(),
  client_recorded_at: z.iso.datetime(),
  mutation_uuid: z.uuid(),
});

export const createBookingInputSchema = z.strictObject({
  hotel_id: z.uuid(),
  room_id: z.uuid().nullable().optional(),
  guest_name: z.string().trim().min(1).max(80),
  guest_phone_e164: indianPhoneE164Schema,
  check_in_date: z.iso.date(),
  expected_arrival_time: z
    .string()
    .regex(/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/)
    .optional(),
  planned_checkout_date: z.iso.date(),
  quoted_tariff: z.number().nonnegative(),
  advance_paid: z.number().nonnegative().default(0),
  advance_payment_mode: paymentModeSchema.default("unpaid"),
  source: staySourceSchema,
  client_recorded_at: z.iso.datetime(),
  mutation_uuid: z.uuid(),
});

export const shiftRoomInputSchema = z.strictObject({
  hotel_id: z.uuid(),
  stay_id: z.uuid(),
  to_room_id: z.uuid(),
  reason: z.string().trim().min(1).max(200).optional(),
  client_recorded_at: z.iso.datetime(),
  mutation_uuid: z.uuid(),
});

export const checkoutStayInputSchema = z.strictObject({
  hotel_id: z.uuid(),
  stay_id: z.uuid(),
  next_room_status: z.enum(["vacant", "cleaning"]).default("cleaning"),
  client_recorded_at: z.iso.datetime(),
  mutation_uuid: z.uuid(),
});

export const amendStayFinancialsInputSchema = z
  .strictObject({
    hotel_id: z.uuid(),
    stay_id: z.uuid(),
    new_nightly_tariff: z.number().nonnegative().optional(),
    new_advance_paid: z.number().nonnegative().optional(),
    new_advance_mode: paymentModeSchema.optional(),
    reason: z.string().trim().min(3, "Amendment reason is required").max(250),
  })
  .superRefine((data, ctx) => {
    if (
      data.new_nightly_tariff === undefined &&
      data.new_advance_paid === undefined &&
      data.new_advance_mode === undefined
    ) {
      ctx.addIssue({
        code: "custom",
        message: "At least one financial field must be specified for amendment",
      });
    }
  });

export const toggleNightLockInputSchema = z.strictObject({
  hotel_id: z.uuid(),
  accepting_live_orders: z.boolean(),
  client_recorded_at: z.iso.datetime(),
  mutation_uuid: z.uuid(),
});

export const offlineMutationEnvelopeSchema = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("create_checkin"),
    mutation_uuid: z.uuid(),
    client_recorded_at: z.iso.datetime(),
    payload: createCheckinInputSchema,
  }),
  z.strictObject({
    type: z.literal("create_booking"),
    mutation_uuid: z.uuid(),
    client_recorded_at: z.iso.datetime(),
    payload: createBookingInputSchema,
  }),
  z.strictObject({
    type: z.literal("shift_room"),
    mutation_uuid: z.uuid(),
    client_recorded_at: z.iso.datetime(),
    payload: shiftRoomInputSchema,
  }),
  z.strictObject({
    type: z.literal("checkout_stay"),
    mutation_uuid: z.uuid(),
    client_recorded_at: z.iso.datetime(),
    payload: checkoutStayInputSchema,
  }),
  z.strictObject({
    type: z.literal("amend_stay_financials"),
    mutation_uuid: z.uuid(),
    client_recorded_at: z.iso.datetime(),
    payload: amendStayFinancialsInputSchema,
  }),
  z.strictObject({
    type: z.literal("toggle_night_lock"),
    mutation_uuid: z.uuid(),
    client_recorded_at: z.iso.datetime(),
    payload: toggleNightLockInputSchema,
  }),
]);

// Strict Role-Isolated Home Payload Schemas (.strict() rejects leaked forbidden fields)
const roomSummarySchema = z.strictObject({
  id: z.uuid(),
  label: z.string(),
  tier: z.string(),
  status: roomStatusSchema,
  grid_order: z.number().int(),
  active_stay_id: z.uuid().nullable(),
  active_guest_name: z.string().nullable(),
});

const alertCardSchema = z.strictObject({
  id: z.uuid(),
  room_id: z.uuid().nullable(),
  room_label: z.string().nullable(),
  trigger_phone_e164: z.string().nullable(),
  order_id: z.uuid().nullable(),
  alert_type: alertTypeSchema,
  severity: alertSeveritySchema,
  status: alertStatusSchema,
  summary: z.string(),
  action_count: z.number().int().min(1),
  grace_expires_at: z.iso.datetime().nullable(),
  created_at: z.iso.datetime(),
});

const deskNudgeSchema = z.strictObject({
  id: z.uuid(),
  room_id: z.uuid(),
  message: z.string(),
  created_at: z.iso.datetime(),
});

const bookingSummarySchema = z.strictObject({
  id: z.uuid(),
  room_id: z.uuid().nullable(),
  guest_name: z.string(),
  guest_phone_e164: z.string(),
  check_in_date: z.iso.date(),
  expected_arrival_time: z.string().nullable(),
  planned_checkout_date: z.iso.date(),
  quoted_tariff: z.number().nonnegative(),
  advance_paid: z.number().nonnegative(),
  status: bookingStatusSchema,
});

const deskOrderSummarySchema = z.strictObject({
  id: z.uuid(),
  room_label: z.string(),
  department: orderDepartmentSchema,
  delivery_mode: deliveryModeSchema,
  request_kind: z.enum(["food_order", "room_service_request", "waiter_call"]),
  note: z.string().nullable(),
  moved_from_room_label: z.string().nullable(),
  scheduled_slot: morningSlotSchema.nullable(),
  status: orderStatusSchema,
  total_amount: z.number().nonnegative(),
  created_at: z.iso.datetime(),
});

const kitchenOrderCardSchema = z.strictObject({
  id: z.uuid(),
  room_label: z.string(),
  department: z.literal("kitchen"),
  delivery_mode: deliveryModeSchema,
  scheduled_slot: morningSlotSchema.nullable(),
  status: orderStatusSchema,
  note: z.string().nullable(),
  moved_from_room_label: z.string().nullable(),
  items: z.array(
    z.strictObject({
      name: z.string(),
      quantity: z.number().int().min(1),
      notes: z.string().nullable(),
    }),
  ),
  created_at: z.iso.datetime(),
});

const kitchenStockItemSchema = z.strictObject({
  id: z.uuid(),
  name: z.string(),
  category: z.string(),
  dietary: dietaryTypeSchema,
  is_available: z.boolean(),
});

const sponsorCardSchema = z.strictObject({
  campaign_id: z.uuid(),
  headline: z.string(),
  body: z.string(),
  cta_label: z.string(),
  cta_url: z.url(),
});

// Step 1: Owner Recovery, Hotel Setup Wizard & Gemini Menu OCR Schemas
export const ownerRecoverySetupSchema = z.strictObject({
  full_name: z.string().trim().min(2, "Full name is required").max(80),
  recovery_email: z.email("Valid recovery email is required"),
});

export const roomSetupItemSchema = z.strictObject({
  label: z.string().trim().min(1, "Room label required").max(20),
  tier: z.string().trim().min(1).max(40).default("standard"),
  grid_order: z.number().int().min(0),
  floor_rate_off_season: z.number().nonnegative(),
  floor_rate_peak_season: z.number().nonnegative(),
});

export const hotelWizardInputSchema = z
  .strictObject({
    name: z.string().trim().min(2, "Hotel name is required").max(100),
    city: z.string().trim().min(2, "City is required").max(60),
    state: z.string().trim().min(2).max(60).default("Uttarakhand"),
    corridor_zone: z.string().trim().min(2).max(40).default("dhanaulti"),
    address: z.string().trim().max(200).optional(),
    wifi_ssid: z.string().trim().max(80).optional(),
    wifi_password: z.string().trim().max(80).optional(),
    reception_phone: indianPhoneE164Schema.optional(),
    upi_vpa: z
      .string()
      .trim()
      .max(100)
      .regex(/^[a-zA-Z0-9._-]+@[a-zA-Z0-9]+$/, "Invalid UPI VPA format (e.g. hotel@upi)")
      .optional(),
    active_season: seasonModeSchema.default("off_season"),
    rooms: z.array(roomSetupItemSchema).min(1).max(50),
  })
  .superRefine((data, ctx) => {
    const seen = new Set<string>();
    for (const room of data.rooms) {
      const key = room.label.toLowerCase();
      if (seen.has(key)) {
        ctx.addIssue({
          code: "custom",
          path: ["rooms"],
          message: `Duplicate room label: ${room.label}`,
        });
        return;
      }
      seen.add(key);
    }
  });

export const ocrMenuItemSchema = z.strictObject({
  category: z.string().trim().min(1).max(80),
  department: orderDepartmentSchema,
  name: z.string().trim().min(1).max(120),
  price: z.number().nonnegative().max(50000),
  dietary: dietaryTypeSchema,
  is_morning_preorder_eligible: z.boolean().optional().default(false),
});

export const ocrMenuResponseSchema = z.strictObject({
  items: z.array(ocrMenuItemSchema).min(1).max(200),
  model: z.string().min(1).max(120).optional(),
});

const ownerRoomSummarySchema = z.strictObject({
  id: z.uuid(),
  label: z.string(),
  tier: z.string(),
  status: roomStatusSchema,
  grid_order: z.number().int(),
  active_stay_id: z.uuid().nullable(),
  active_guest_name: z.string().nullable(),
  has_open_alert: z.boolean(),
});

export const ownerHomePayloadSchema = z.strictObject({
  role: z.literal("owner"),
  hotel_id: z.uuid(),
  reception_phone: z.string().nullable(),
  accepting_live_orders: z.boolean(),
  active_season: seasonModeSchema,
  snapshot: z.strictObject({
    logged_revenue_today: z.number().nonnegative(),
    occupied_rooms: z.number().int().nonnegative(),
    total_rooms: z.number().int().nonnegative(),
    active_kitchen_orders: z.number().int().nonnegative(),
    active_room_service_orders: z.number().int().nonnegative(),
  }),
  setup_counts: z.strictObject({
    menu_items_count: z.number().int().nonnegative(),
    non_owner_staff_count: z.number().int().nonnegative(),
  }),
  alerts: z.array(alertCardSchema),
  upcoming_bookings: z.array(bookingSummarySchema),
  rooms: z.array(ownerRoomSummarySchema),
  sponsor_card: sponsorCardSchema.nullable(),
});

export const roomOperationalDetailSchema = z.strictObject({
  room: z.strictObject({
    id: z.uuid(),
    label: z.string(),
    tier: z.string(),
    status: roomStatusSchema,
    grid_order: z.number().int(),
    floor_rate_off_season: z.number().nonnegative(),
    floor_rate_peak_season: z.number().nonnegative(),
    short_code: z.string().nullable(),
  }),
  active_season: seasonModeSchema,
  hotel_meta: z.strictObject({
    name: z.string(),
    wifi_ssid: z.string().nullable(),
    upi_vpa: z.string().nullable(),
    reception_phone: z.string().nullable(),
  }),
  active_stay: z
    .strictObject({
      id: z.uuid(),
      guest_name: z.string(),
      guest_phone_e164: z.string(),
      guest_count: z.number().int().min(1),
      nightly_tariff: z.number().nonnegative(),
      advance_paid: z.number().nonnegative(),
      advance_payment_mode: paymentModeSchema,
      source: staySourceSchema,
      checked_in_at: z.iso.datetime(),
      planned_checkout_date: z.iso.date(),
      is_backfilled: z.boolean(),
    })
    .nullable(),
  room_orders: z.array(
    z.strictObject({
      id: z.uuid(),
      department: orderDepartmentSchema,
      delivery_mode: deliveryModeSchema,
      request_kind: z.enum(["food_order", "room_service_request", "waiter_call"]),
      status: orderStatusSchema,
      total_amount: z.number().nonnegative(),
      note: z.string().nullable(),
      moved_from_room_label: z.string().nullable(),
      scheduled_slot: morningSlotSchema.nullable(),
      items: z.array(
        z.strictObject({
          name: z.string(),
          quantity: z.number().int().min(1),
          notes: z.string().nullable(),
        }),
      ),
      created_at: z.iso.datetime(),
    }),
  ),
  upcoming_bookings: z.array(
    z.strictObject({
      id: z.uuid(),
      room_id: z.uuid().nullable(),
      guest_name: z.string(),
      guest_phone_e164: z.string(),
      check_in_date: z.iso.date(),
      expected_arrival_time: z.string().nullable(),
      planned_checkout_date: z.iso.date(),
      quoted_tariff: z.number().nonnegative(),
      advance_paid: z.number().nonnegative(),
      advance_payment_mode: paymentModeSchema,
      status: bookingStatusSchema,
    }),
  ),
});

export const frontDeskHomePayloadSchema = z.strictObject({
  role: z.literal("front_desk"),
  hotel_id: z.uuid(),
  active_season: seasonModeSchema,
  snapshot: z.strictObject({
    occupied_rooms: z.number().int().nonnegative(),
    total_rooms: z.number().int().nonnegative(),
    upcoming_bookings_today: z.number().int().nonnegative(),
    next_arrival_time: z.string().nullable(),
    upcoming_bookings_tomorrow: z.number().int().nonnegative(),
    active_kitchen_orders: z.number().int().nonnegative(),
    active_room_service_orders: z.number().int().nonnegative(),
  }),
  rooms: z.array(roomSummarySchema),
  desk_nudges: z.array(deskNudgeSchema),
  bookings: z.array(bookingSummarySchema),
  orders: z.array(deskOrderSummarySchema),
  accepting_live_orders: z.boolean(),
});

export const kitchenHomePayloadSchema = z.strictObject({
  role: z.literal("kitchen"),
  hotel_id: z.uuid(),
  snapshot: z.strictObject({
    new_orders: z.number().int().nonnegative(),
    preparing_orders: z.number().int().nonnegative(),
    done_today: z.number().int().nonnegative(),
    late_orders_over_20m: z.number().int().nonnegative(),
    out_of_stock_count: z.number().int().nonnegative(),
  }),
  live_orders: z.array(kitchenOrderCardSchema),
  morning_preorders: z.array(kitchenOrderCardSchema),
  menu_stock: z.array(kitchenStockItemSchema),
});

export const roleHomePayloadSchema = z.discriminatedUnion("role", [
  ownerHomePayloadSchema,
  frontDeskHomePayloadSchema,
  kitchenHomePayloadSchema,
]);

// Step 3: Guest Wall QR Webapp Schemas
export const guestPostOrderSponsorSchema = sponsorCardSchema;

export const guestMenuCategorySchema = z.strictObject({
  id: z.uuid(),
  name: z.string(),
  sort_order: z.number().int(),
});

export const guestMenuItemSchema = z.strictObject({
  id: z.uuid(),
  category_id: z.uuid().nullable(),
  name: z.string(),
  description: z.string().nullable(),
  price: z.number().nonnegative(),
  dietary: dietaryTypeSchema,
  department: orderDepartmentSchema,
  is_available: z.boolean(),
  is_morning_preorder_eligible: z.boolean(),
});

export const guestQrReadonlyPayloadSchema = z.strictObject({
  short_code: z.string().min(1).max(64),
  hotel_name: z.string(),
  room_label: z.string(),
  qr_token: z.uuid(),
  qr_session_version: z.number().int().min(1),
  accepting_live_orders: z.boolean(),
  reception_phone: z.string().nullable(),
  wifi_ssid: z.string().nullable(),
  checkout_cutoff_time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  morning_slots: z.array(morningSlotSchema),
  categories: z.array(guestMenuCategorySchema),
  items: z.array(guestMenuItemSchema),
  post_order_sponsor: guestPostOrderSponsorSchema.nullable(),
});

export const guestOrderStatusItemSchema = z.strictObject({
  id: z.uuid(),
  department: orderDepartmentSchema,
  delivery_mode: deliveryModeSchema,
  request_kind: z.enum(["food_order", "room_service_request", "waiter_call"]),
  status: orderStatusSchema,
  scheduled_slot: morningSlotSchema.nullable(),
  total_amount: z.number().nonnegative(),
  items: z.array(
    z.strictObject({
      menu_item_id: z.uuid().optional(),
      name: z.string(),
      quantity: z.number().int().min(1),
      unit_price: z.number().nonnegative().optional(),
      notes: z.string().nullable().optional(),
    }),
  ),
  note: z.string().nullable(),
  nudge_count: z.number().int().nonnegative(),
  last_nudged_at: z.iso.datetime().nullable(),
  created_at: z.iso.datetime(),
  can_nudge: z.boolean(),
});

export const guestOrderStatusRequestSchema = z.strictObject({
  qr_token: z.uuid(),
  qr_session_version: z.number().int().min(1),
  order_ids: z.array(z.uuid()).max(50),
});

export const guestOrderStatusResponseSchema = z.strictObject({
  room_label: z.string(),
  qr_session_version: z.number().int().min(1),
  accepting_live_orders: z.boolean(),
  orders: z.array(guestOrderStatusItemSchema),
  post_order_sponsor: guestPostOrderSponsorSchema.nullable(),
});

export const guestOrderNudgeRequestSchema = z.strictObject({
  qr_token: z.uuid(),
  qr_session_version: z.number().int().min(1),
  order_id: z.uuid(),
});

export const guestOrderNudgeResponseSchema = z.strictObject({
  order_id: z.uuid(),
  nudge_count: z.number().int().min(1),
  last_nudged_at: z.iso.datetime(),
});

// Step 4: Owner Alert Resolution, Whitelisting, Forensic Calendar & Alert Preferences
export const ownerAlertResolutionDetailSchema = z.strictObject({
  id: z.uuid(),
  hotel_id: z.uuid(),
  room_id: z.uuid().nullable(),
  room_label: z.string().nullable(),
  alert_type: alertTypeSchema,
  severity: alertSeveritySchema,
  status: alertStatusSchema,
  summary: z.string(),
  trigger_phone_e164: z.string().nullable(),
  is_phone_whitelisted: z.boolean(),
  action_count: z.number().int().min(1),
  grace_expires_at: z.iso.datetime().nullable(),
  owner_note: z.string().nullable(),
  metadata: z.record(z.string(), z.unknown()),
  reception_phone: z.string().nullable(),
  resolved_by_name: z.string().nullable(),
  resolved_at: z.iso.datetime().nullable(),
  created_at: z.iso.datetime(),
  linked_stay: z
    .strictObject({
      id: z.uuid(),
      guest_name: z.string(),
      guest_phone_e164: z.string(),
      nightly_tariff: z.number().nonnegative(),
      advance_paid: z.number().nonnegative(),
      status: stayStatusSchema,
      checked_in_at: z.iso.datetime(),
      planned_checkout_date: z.iso.date(),
      checked_out_at: z.iso.datetime().nullable(),
    })
    .nullable(),
  linked_order: z
    .strictObject({
      id: z.uuid(),
      department: orderDepartmentSchema,
      delivery_mode: deliveryModeSchema,
      request_kind: z.enum(["food_order", "room_service_request", "waiter_call"]),
      status: orderStatusSchema,
      total_amount: z.number().nonnegative(),
      items: z.array(z.record(z.string(), z.unknown())),
      note: z.string().nullable(),
      created_at: z.iso.datetime(),
    })
    .nullable(),
});

export const whitelistedPhonesListSchema = z.strictObject({
  manual: z.array(
    z.strictObject({
      id: z.uuid(),
      phone_e164: z.string(),
      reason: z.string(),
      created_at: z.iso.datetime(),
    }),
  ),
  staff_auto: z.array(
    z.strictObject({
      membership_id: z.uuid(),
      display_name: z.string(),
      role: staffRoleSchema,
      phone_e164: z.string(),
    }),
  ),
});

export const forensicDayStatusSchema = z.enum(["critical", "override", "clean", "empty"]);

export const forensicCalendarDaySchema = z.strictObject({
  date: z.iso.date(),
  critical_count: z.number().int().nonnegative(),
  override_count: z.number().int().nonnegative(),
  clean_activity_count: z.number().int().nonnegative(),
  occupied_stays_count: z.number().int().nonnegative(),
  orders_count: z.number().int().nonnegative(),
  day_status: forensicDayStatusSchema,
});

export const forensicCalendarResponseSchema = z.strictObject({
  window_days: z.union([z.literal(30), z.literal(60), z.literal(90)]),
  today_ist: z.iso.date(),
  month_start: z.iso.date(),
  month_end: z.iso.date(),
  alert_days_count: z.number().int().nonnegative(),
  alert_dates: z.array(z.iso.date()),
  days: z.array(forensicCalendarDaySchema),
});

export const forensicDayAlertSchema = z.strictObject({
  id: z.uuid(),
  room_id: z.uuid().nullable(),
  room_label: z.string().nullable(),
  alert_type: alertTypeSchema,
  severity: alertSeveritySchema,
  status: alertStatusSchema,
  summary: z.string(),
  trigger_phone_e164: z.string().nullable(),
  owner_note: z.string().nullable(),
  resolved_by_name: z.string().nullable(),
  resolved_at: z.iso.datetime().nullable(),
  metadata: z.record(z.string(), z.unknown()),
  created_at: z.iso.datetime(),
});

export const forensicTimelineEventSchema = z.strictObject({
  id: z.uuid(),
  event_type: z.string(),
  severity: alertSeveritySchema,
  summary: z.string(),
  room_label: z.string().nullable(),
  actor_role: staffRoleSchema.nullable(),
  actor_name: z.string().nullable(),
  client_recorded_at: z.iso.datetime().nullable(),
  server_received_at: z.iso.datetime(),
  is_backfilled: z.boolean(),
  gap_minutes: z.number().nonnegative(),
  payload: z.record(z.string(), z.unknown()),
  owner_note: z.string().nullable(),
  created_at: z.iso.datetime(),
});

export const forensicDayDetailSchema = z.strictObject({
  date: z.iso.date(),
  context: z.strictObject({
    total_rooms: z.number().int().nonnegative(),
    occupied_rooms_count: z.number().int().nonnegative(),
    checkins_count: z.number().int().nonnegative(),
    checkouts_count: z.number().int().nonnegative(),
    orders_count: z.number().int().nonnegative(),
    kitchen_orders_count: z.number().int().nonnegative(),
    room_service_orders_count: z.number().int().nonnegative(),
    critical_count: z.number().int().nonnegative(),
    override_count: z.number().int().nonnegative(),
  }),
  alerts_on_day: z.array(forensicDayAlertSchema),
  timeline: z.array(forensicTimelineEventSchema),
});

export const ownerAlertPreferencesSchema = z.strictObject({
  membership_id: z.uuid(),
  hotel_id: z.uuid(),
  hotel_name: z.string(),
  telegram_chat_id: z.string().nullable(),
  alert_prefs: z.strictObject({
    fcm: z.boolean(),
    telegram: z.boolean(),
    crimson_alarm: z.boolean(),
  }),
  fcm_token_registered: z.boolean(),
  recent_deliveries: z.array(
    z.strictObject({
      id: z.uuid(),
      channel: z.string(),
      status: z.enum(["pending", "processing", "sent", "failed"]),
      retry_count: z.number().int().nonnegative(),
      last_error: z.string().nullable(),
      created_at: z.iso.datetime(),
      sent_at: z.iso.datetime().nullable(),
    }),
  ),
});

export type HandleQrActionInput = z.infer<typeof handleQrActionInputSchema>;
export type OwnerAlertResolutionDetail = z.infer<typeof ownerAlertResolutionDetailSchema>;
export type WhitelistedPhonesList = z.infer<typeof whitelistedPhonesListSchema>;
export type ForensicCalendarDay = z.infer<typeof forensicCalendarDaySchema>;
export type ForensicCalendarResponse = z.infer<typeof forensicCalendarResponseSchema>;
export type ForensicDayAlert = z.infer<typeof forensicDayAlertSchema>;
export type ForensicTimelineEvent = z.infer<typeof forensicTimelineEventSchema>;
export type ForensicDayDetail = z.infer<typeof forensicDayDetailSchema>;
export type OwnerAlertPreferences = z.infer<typeof ownerAlertPreferencesSchema>;
export type CreateCheckinInput = z.infer<typeof createCheckinInputSchema>;
export type OfflineMutationEnvelope = z.infer<typeof offlineMutationEnvelopeSchema>;
export type RoleHomePayload = z.infer<typeof roleHomePayloadSchema>;
export type OwnerHomePayload = z.infer<typeof ownerHomePayloadSchema>;
export type FrontDeskHomePayload = z.infer<typeof frontDeskHomePayloadSchema>;
export type KitchenHomePayload = z.infer<typeof kitchenHomePayloadSchema>;
export type RoomOperationalDetail = z.infer<typeof roomOperationalDetailSchema>;
export type MembershipInvite = z.infer<typeof membershipInviteSchema>;
export type OcrMenuItem = z.infer<typeof ocrMenuItemSchema>;
export type HotelWizardInput = z.infer<typeof hotelWizardInputSchema>;
export type RoomSetupItem = z.infer<typeof roomSetupItemSchema>;
export type OwnerRecoverySetup = z.infer<typeof ownerRecoverySetupSchema>;
export type GuestPostOrderSponsor = z.infer<typeof guestPostOrderSponsorSchema>;
export type GuestMenuCategory = z.infer<typeof guestMenuCategorySchema>;
export type GuestMenuItem = z.infer<typeof guestMenuItemSchema>;
export type GuestQrReadonlyPayload = z.infer<typeof guestQrReadonlyPayloadSchema>;
export type GuestOrderStatusItem = z.infer<typeof guestOrderStatusItemSchema>;
export type GuestOrderStatusRequest = z.infer<typeof guestOrderStatusRequestSchema>;
export type GuestOrderStatusResponse = z.infer<typeof guestOrderStatusResponseSchema>;
export type GuestOrderNudgeRequest = z.infer<typeof guestOrderNudgeRequestSchema>;
export type GuestOrderNudgeResponse = z.infer<typeof guestOrderNudgeResponseSchema>;
