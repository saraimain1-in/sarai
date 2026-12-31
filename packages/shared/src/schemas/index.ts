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
export const diningModeSchema = z.enum(["room_delivery", "dine_in"]);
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
  "review_later",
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
  "short_collected_bill",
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
      dining_mode: diningModeSchema.optional().default("room_delivery"),
      dine_in_arrival_minutes: z.number().int().min(0).max(180).nullable().optional(),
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

export const kycIdTypeSchema = z.enum([
  "aadhaar",
  "passport",
  "driving_licence",
  "voter_id",
  "govt_id",
]);

export const guestRegisterOptionalSchema = z.strictObject({
  father_name: z.string().trim().max(100).nullable().optional(),
  nationality: z.string().trim().max(60).nullable().optional(),
  guest_address: z.string().trim().max(300).nullable().optional(),
  checkin_datetime: z.iso.datetime().nullable().optional(),
  checkout_datetime: z.iso.datetime().nullable().optional(),
  coming_from: z.string().trim().max(120).nullable().optional(),
  going_to: z.string().trim().max(120).nullable().optional(),
  id_type: kycIdTypeSchema.nullable().optional(),
  id_front_path: z.string().trim().max(300).nullable().optional(),
  id_back_path: z.string().trim().max(300).nullable().optional(),
  vehicle_number: z.string().trim().max(30).nullable().optional(),
  signature_path: z.string().trim().max(300).nullable().optional(),
  men_count: z.number().int().min(0).max(20).optional(),
  women_count: z.number().int().min(0).max(20).optional(),
  boys_count: z.number().int().min(0).max(20).optional(),
  girls_count: z.number().int().min(0).max(20).optional(),
});

export const additionalGuestSchema = z.object({
  id: z.uuid().optional(),
  sort_order: z.number().int().nonnegative().optional(),
  full_name: z.string().trim().min(1).max(120),
  id_type: kycIdTypeSchema,
  id_front_path: z.string().nullable().optional(),
  id_back_path: z.string().nullable().optional(),
  signature_path: z.string().nullable().optional(),
});

export type AdditionalGuest = z.infer<typeof additionalGuestSchema>;

export const availableRoomOptionSchema = z.object({
  id: z.uuid(),
  label: z.string(),
  tier: z.string(),
  status: roomStatusSchema,
  floor_rate_off_season: z.number().nonnegative(),
  floor_rate_peak_season: z.number().nonnegative(),
});

export type AvailableRoomOption = z.infer<typeof availableRoomOptionSchema>;

export const groupBillingRoomSchema = z.object({
  stay_id: z.uuid(),
  room_id: z.uuid(),
  room_label: z.string(),
  status: stayStatusSchema,
  is_group_primary: z.boolean(),
  group_settlement_mode: z.enum(["in_group", "settled_separately"]),
  nightly_tariff: z.number().nonnegative(),
  nights: z.number().int().min(1),
  room_tariff_total: z.number().nonnegative(),
  delivered_orders_count: z.number().int().nonnegative(),
  delivered_orders_total: z.number().nonnegative(),
  pending_orders_count: z.number().int().nonnegative(),
  pending_orders_total: z.number().nonnegative(),
  bill_adjustment_amount: z.number().default(0),
  bill_adjustment_reason: z.string().nullable().default(null),
  room_total: z.number(),
  orders: z
    .array(
      z.object({
        id: z.uuid(),
        status: orderStatusSchema,
        total_amount: z.number().nonnegative(),
        created_at: z.iso.datetime(),
        items: z.array(
          z.object({
            name: z.string(),
            quantity: z.number().int().min(1),
            unit_price: z.number().nonnegative(),
          }),
        ),
      }),
    )
    .default([]),
});

export const groupBillingSummarySchema = z.object({
  stay_group_id: z.uuid(),
  total_rooms_count: z.number().int().min(2),
  active_rooms_count: z.number().int().nonnegative(),
  combined_room_tariff_total: z.number().nonnegative(),
  combined_delivered_orders_total: z.number().nonnegative(),
  combined_pending_orders_total: z.number().nonnegative(),
  combined_adjustments_total: z.number().default(0),
  combined_advance_paid: z.number().nonnegative(),
  separately_settled_total: z.number().nonnegative().default(0),
  contested_orders_count: z.number().int().nonnegative().default(0),
  estimated_group_balance_due: z.number().nonnegative(),
  rooms: z.array(groupBillingRoomSchema),
});

export type GroupBillingSummary = z.infer<typeof groupBillingSummarySchema>;

export const pendingSelfCheckinSummarySchema = z.object({
  id: z.uuid(),
  room_id: z.uuid(),
  room_label: z.string(),
  guest_name: z.string(),
  checkin_mode: z.enum(["walk_in", "booking"]),
  created_at: z.iso.datetime(),
});

export const pendingSelfCheckinDetailSchema = z.object({
  id: z.uuid(),
  room_id: z.uuid(),
  booking_id: z.uuid().nullable(),
  checkin_mode: z.enum(["walk_in", "booking"]),
  guest_name: z.string(),
  father_name: z.string(),
  nationality: z.string(),
  guest_address: z.string(),
  guest_phone_e164: z.string(),
  men_count: z.number().int().min(0).max(20).default(0),
  women_count: z.number().int().min(0).max(20).default(0),
  boys_count: z.number().int().min(0).max(20).default(0),
  girls_count: z.number().int().min(0).max(20).default(0),
  checkin_datetime: z.iso.datetime(),
  checkout_datetime: z.iso.datetime(),
  coming_from: z.string(),
  going_to: z.string(),
  id_type: kycIdTypeSchema,
  id_front_path: z.string(),
  id_back_path: z.string().nullable(),
  vehicle_number: z.string().nullable(),
  no_vehicle: z.boolean(),
  signature_path: z.string(),
  additional_guests: z.array(additionalGuestSchema).default([]),
  created_at: z.iso.datetime(),
});

export const ownerCheckinRecordSchema = z.object({
  stay_id: z.uuid(),
  room_id: z.uuid(),
  room_label: z.string(),
  stay_group_id: z.uuid().nullable().optional().default(null),
  is_group_primary: z.boolean().optional().default(true),
  group_rooms_count: z.number().int().min(1).optional().default(1),
  status: stayStatusSchema,
  guest_name: z.string(),
  father_name: z.string().nullable(),
  nationality: z.string().nullable(),
  guest_address: z.string().nullable(),
  guest_phone_e164: z.string(),
  guest_count: z.number().int().min(1),
  men_count: z.number().int().min(0).max(20).default(0),
  women_count: z.number().int().min(0).max(20).default(0),
  boys_count: z.number().int().min(0).max(20).default(0),
  girls_count: z.number().int().min(0).max(20).default(0),
  checkin_datetime: z.iso.datetime().nullable(),
  checkout_datetime: z.iso.datetime().nullable(),
  checked_in_at: z.iso.datetime(),
  planned_checkout_date: z.iso.date(),
  checked_out_at: z.iso.datetime().nullable(),
  coming_from: z.string().nullable(),
  going_to: z.string().nullable(),
  vehicle_number: z.string().nullable(),
  id_type: kycIdTypeSchema.nullable(),
  id_front_path: z.string().nullable(),
  id_back_path: z.string().nullable(),
  signature_path: z.string().nullable(),
  staff_note: z.string().nullable().optional().default(null),
  additional_guests: z.array(additionalGuestSchema).optional().default([]),
  nightly_tariff: z.number().nonnegative().nullable(),
  advance_paid: z.number().nonnegative().nullable(),
  advance_payment_mode: paymentModeSchema.nullable(),
  bill_adjustment_amount: z.number().nullable().optional().default(null),
  bill_adjustment_reason: z.string().nullable().optional().default(null),
  source: staySourceSchema,
  checked_in_by_name: z.string(),
});

export const ownerCheckinRecordsResponseSchema = z.object({
  hotel_id: z.uuid(),
  records: z.array(ownerCheckinRecordSchema),
});

// Strict Role-Isolated Home Payload Schemas (.strict() rejects leaked forbidden fields)
export const todayBookingSummarySchema = z.strictObject({
  id: z.uuid(),
  guest_name: z.string(),
  expected_arrival_time: z.string().nullable(),
  advance_paid: z.number().nonnegative(),
});
export type TodayBookingSummary = z.infer<typeof todayBookingSummarySchema>;

const roomSummarySchema = z.strictObject({
  id: z.uuid(),
  label: z.string(),
  tier: z.string(),
  status: roomStatusSchema,
  grid_order: z.number().int(),
  active_floor_rate: z.number().nonnegative().optional(),
  active_stay_id: z.uuid().nullable(),
  active_guest_name: z.string().nullable(),
  active_guest_count: z.number().int().nonnegative().nullable().optional(),
  active_planned_checkout_date: z.string().nullable().optional(),
  today_booking: todayBookingSummarySchema.nullable().optional(),
  pending_orders_count: z.number().int().nonnegative().default(0),
  oldest_pending_order_at: z.iso.datetime().nullable().default(null),
  pending_order_preview: z.string().nullable().optional(),
  pending_checkin_count: z.number().int().nonnegative().default(0),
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

export const orderSourceSchema = z.enum(["guest_qr", "staff_manual"]);
export const orderContestStatusSchema = z.enum([
  "none",
  "contested",
  "resolved_cancelled",
  "resolved_kept",
]);

export const removedOrderItemSchema = z.strictObject({
  menu_item_id: z.string().nullable().optional(),
  name: z.string(),
  quantity: z.number().int().min(1),
  unit_price: z.number().nonnegative().optional(),
  reason: z.string(),
  removed_at: z.string(),
});

const orderLineItemEditableSchema = z.strictObject({
  menu_item_id: z.string().nullable().optional(),
  name: z.string(),
  quantity: z.number().int().min(1),
  unit_price: z.number().nonnegative().optional(),
  notes: z.string().nullable(),
});

const deskOrderSummarySchema = z.strictObject({
  id: z.uuid(),
  room_id: z.uuid().optional(),
  room_label: z.string(),
  department: orderDepartmentSchema,
  delivery_mode: deliveryModeSchema,
  dining_mode: diningModeSchema.optional().default("room_delivery"),
  dine_in_arrival_minutes: z.number().int().min(0).max(180).nullable().optional().default(null),
  tray_fee_amount: z.number().nonnegative().optional().default(0),
  request_kind: z.enum(["food_order", "room_service_request", "waiter_call"]),
  note: z.string().nullable(),
  moved_from_room_label: z.string().nullable(),
  scheduled_slot: morningSlotSchema.nullable(),
  status: orderStatusSchema,
  source: orderSourceSchema.default("guest_qr"),
  contest_status: orderContestStatusSchema.default("none"),
  contest_reason: z.string().nullable().default(null),
  contest_resolution_note: z.string().nullable().default(null),
  total_amount: z.number().nonnegative(),
  eta_minutes: z.number().int().min(5).max(240).nullable().default(null),
  estimated_ready_at: z.iso.datetime().nullable().default(null),
  is_held: z.boolean().default(false),
  removed_items: z.array(removedOrderItemSchema).default([]),
  items: z.array(orderLineItemEditableSchema).default([]),
  created_at: z.iso.datetime(),
});

const kitchenOrderCardSchema = z.strictObject({
  id: z.uuid(),
  room_label: z.string(),
  department: z.literal("kitchen"),
  delivery_mode: deliveryModeSchema,
  dining_mode: diningModeSchema.optional().default("room_delivery"),
  dine_in_arrival_minutes: z.number().int().min(0).max(180).nullable().optional().default(null),
  scheduled_slot: morningSlotSchema.nullable(),
  status: orderStatusSchema,
  source: orderSourceSchema.default("guest_qr"),
  contest_status: orderContestStatusSchema.default("none"),
  contest_reason: z.string().nullable().default(null),
  contest_resolution_note: z.string().nullable().default(null),
  note: z.string().nullable(),
  moved_from_room_label: z.string().nullable(),
  eta_minutes: z.number().int().min(5).max(240).nullable().default(null),
  estimated_ready_at: z.iso.datetime().nullable().default(null),
  is_held: z.boolean().default(false),
  removed_items: z.array(removedOrderItemSchema).default([]),
  items: z.array(orderLineItemEditableSchema),
  created_at: z.iso.datetime(),
});

const kitchenStockItemSchema = z.strictObject({
  id: z.uuid(),
  name: z.string(),
  category: z.string(),
  dietary: dietaryTypeSchema,
  is_available: z.boolean(),
});

export const adPlacementSchema = z.enum([
  "below_rooms",
  "below_queue",
  "guest_post_order",
  "disabled",
]);
export const adProviderModeSchema = z.enum([
  "direct",
  "house",
  "admob_native",
  "off",
]);

const sponsorCardSchema = z.strictObject({
  campaign_id: z.uuid(),
  placement: adPlacementSchema.optional(),
  provider_mode: adProviderModeSchema.optional(),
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
    external_place_id: z.string().trim().max(200).optional(),
    place_provider: z.enum(["google", "osm", "manual"]).optional(),
    latitude: z.number().min(-90).max(90).optional(),
    longitude: z.number().min(-180).max(180).optional(),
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
  service_preference: z.enum(["room_ok", "dining_preferred"]).optional(),
  pairing_role: z
    .enum([
      "curry_gravy",
      "bread_staple",
      "rice_staple",
      "accompaniment",
      "breakfast_tiffin",
      "hot_drink",
      "cold_drink",
      "snack_starter",
      "complete_meal",
      "dessert",
      "amenity",
      "other",
    ])
    .optional(),
  ingredient_tags: z.array(z.string().trim().min(1).max(40)).optional(),
  is_core_always_on: z.boolean().optional(),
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
  active_floor_rate: z.number().nonnegative().optional(),
  active_stay_id: z.uuid().nullable(),
  active_guest_name: z.string().nullable(),
  active_guest_count: z.number().int().nonnegative().nullable().optional(),
  active_planned_checkout_date: z.string().nullable().optional(),
  today_booking: todayBookingSummarySchema.nullable().optional(),
  has_open_alert: z.boolean(),
  pending_orders_count: z.number().int().nonnegative().default(0),
  oldest_pending_order_at: z.iso.datetime().nullable().default(null),
  pending_order_preview: z.string().nullable().optional(),
  pending_checkin_count: z.number().int().nonnegative().default(0),
});

export const addHotelRoomInputSchema = z.strictObject({
  hotel_id: z.uuid(),
  label: z.string().trim().min(1, "Room label is required").max(20),
  tier: z.string().trim().min(1).max(40).default("standard"),
  floor_rate_off_season: z.number().nonnegative().default(0),
  floor_rate_peak_season: z.number().nonnegative().default(0),
});
export type AddHotelRoomInput = z.infer<typeof addHotelRoomInputSchema>;

export const ownerHomePayloadSchema = z.object({
  role: z.literal("owner"),
  hotel_id: z.uuid(),
  checkin_short_code: z.string().nullable().default(null),
  reception_phone: z.string().nullable(),
  accepting_live_orders: z.boolean(),
  active_season: seasonModeSchema,
  base_prep_minutes: z.number().int().min(5).max(120).default(20),
  kitchen_delay_minutes: z.number().int().min(0).max(180).default(0),
  kitchen_delay_expires_at: z.iso.datetime().nullable().default(null),
  snapshot: z.object({
    logged_revenue_today: z.number().nonnegative(),
    logged_orders_today: z.number().nonnegative().optional(),
    balance_due_rooms: z.number().nonnegative().optional(),
    balance_due_orders: z.number().nonnegative().optional(),
    occupied_rooms: z.number().int().nonnegative(),
    total_rooms: z.number().int().nonnegative(),
    active_kitchen_orders: z.number().int().nonnegative(),
    active_room_service_orders: z.number().int().nonnegative(),
  }),
  setup_counts: z.object({
    menu_items_count: z.number().int().nonnegative(),
    non_owner_staff_count: z.number().int().nonnegative(),
  }),
  alerts: z.array(alertCardSchema),
  upcoming_bookings: z.array(bookingSummarySchema),
  rooms: z.array(ownerRoomSummarySchema),
  live_orders: z.array(deskOrderSummarySchema).optional(),
  pending_checkins: z.array(pendingSelfCheckinSummarySchema).default([]),
  sponsor_card: sponsorCardSchema.nullable(),
});

export const roomOperationalDetailSchema = z.object({
  room: z.object({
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
  hotel_meta: z.object({
    name: z.string(),
    wifi_ssid: z.string().nullable(),
    upi_vpa: z.string().nullable(),
    reception_phone: z.string().nullable(),
  }),
  active_stay: z
    .object({
      id: z.uuid(),
      guest_name: z.string(),
      guest_phone_e164: z.string(),
      guest_count: z.number().int().min(1),
      men_count: z.number().int().min(0).max(20).default(0),
      women_count: z.number().int().min(0).max(20).default(0),
      boys_count: z.number().int().min(0).max(20).default(0),
      girls_count: z.number().int().min(0).max(20).default(0),
      nightly_tariff: z.number().nonnegative(),
      advance_paid: z.number().nonnegative(),
      advance_payment_mode: paymentModeSchema,
      source: staySourceSchema,
      checked_in_at: z.iso.datetime(),
      planned_checkout_date: z.iso.date(),
      is_backfilled: z.boolean(),
      stay_session_token: z.string().nullable().optional(),
      father_name: z.string().nullable().optional().default(null),
      nationality: z.string().nullable().optional().default(null),
      guest_address: z.string().nullable().optional().default(null),
      coming_from: z.string().nullable().optional().default(null),
      going_to: z.string().nullable().optional().default(null),
      vehicle_number: z.string().nullable().optional().default(null),
      id_type: kycIdTypeSchema.nullable().optional().default(null),
      id_front_path: z.string().nullable().optional().default(null),
      id_back_path: z.string().nullable().optional().default(null),
      signature_path: z.string().nullable().optional().default(null),
      stay_group_id: z.uuid().nullable().optional().default(null),
      is_group_primary: z.boolean().optional().default(true),
      group_settlement_mode: z.enum(["in_group", "settled_separately"]).optional().default("in_group"),
      staff_note: z.string().nullable().optional().default(null),
      bill_adjustment_amount: z.number().optional().default(0),
      bill_adjustment_reason: z.string().nullable().optional().default(null),
      additional_guests: z.array(additionalGuestSchema).optional().default([]),
    })
    .nullable(),
  pending_self_checkin: pendingSelfCheckinDetailSchema.nullable().default(null),
  room_orders: z.array(
    z.object({
      id: z.uuid(),
      department: orderDepartmentSchema,
      delivery_mode: deliveryModeSchema,
      request_kind: z.enum(["food_order", "room_service_request", "waiter_call"]),
      status: orderStatusSchema,
      source: orderSourceSchema.default("guest_qr"),
      contest_status: orderContestStatusSchema.default("none"),
      contest_reason: z.string().nullable().default(null),
      contest_resolution_note: z.string().nullable().default(null),
      total_amount: z.number().nonnegative(),
      note: z.string().nullable(),
      moved_from_room_label: z.string().nullable(),
      scheduled_slot: morningSlotSchema.nullable(),
      eta_minutes: z.number().int().min(5).max(240).nullable().default(null),
      estimated_ready_at: z.iso.datetime().nullable().default(null),
      is_held: z.boolean().default(false),
      removed_items: z.array(removedOrderItemSchema).default([]),
      items: z.array(orderLineItemEditableSchema),
      created_at: z.iso.datetime(),
    }),
  ),
  hotel_menu_items: z
    .array(
      z.strictObject({
        id: z.uuid(),
        name: z.string(),
        price: z.number().nonnegative(),
        department: orderDepartmentSchema,
        is_available: z.boolean(),
      }),
    )
    .default([]),
  available_rooms: z.array(availableRoomOptionSchema).optional().default([]),
  billing_summary: z
    .object({
      nights: z.number().int().min(1),
      room_tariff_total: z.number().nonnegative(),
      delivered_orders_count: z.number().int().nonnegative(),
      delivered_orders_total: z.number().nonnegative(),
      pending_orders_count: z.number().int().nonnegative(),
      pending_orders_total: z.number().nonnegative(),
      contested_orders_count: z.number().int().nonnegative(),
      advance_paid: z.number().nonnegative(),
      bill_adjustment_amount: z.number().optional().default(0),
      bill_adjustment_reason: z.string().nullable().optional().default(null),
      estimated_balance_due: z.number().nonnegative(),
    })
    .nullable()
    .default(null),
  group_billing_summary: groupBillingSummarySchema.nullable().optional().default(null),
  upcoming_bookings: z.array(
    z.object({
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
  // Security boundary: room operational detail must never leak Owner alerts
  alerts: z.never().optional(),
});

export const frontDeskHomePayloadSchema = z.strictObject({
  role: z.literal("front_desk"),
  hotel_id: z.uuid(),
  checkin_short_code: z.string().nullable().default(null),
  active_season: seasonModeSchema,
  base_prep_minutes: z.number().int().min(5).max(120).default(20),
  kitchen_delay_minutes: z.number().int().min(0).max(180).default(0),
  kitchen_delay_expires_at: z.iso.datetime().nullable().default(null),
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
  pending_checkins: z.array(pendingSelfCheckinSummarySchema).default([]),
  accepting_live_orders: z.boolean(),
});

export const kitchenHomePayloadSchema = z.strictObject({
  role: z.literal("kitchen"),
  hotel_id: z.uuid(),
  base_prep_minutes: z.number().int().min(5).max(120).default(20),
  kitchen_delay_minutes: z.number().int().min(0).max(180).default(0),
  kitchen_delay_expires_at: z.iso.datetime().nullable().default(null),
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

// Step 7A: Floating Kitchen, Schedules, Dining Policy & Guest Alerts
export const diningHallPolicySchema = z.enum([
  "none",
  "soft_nudge",
  "tray_charge",
  "dining_only",
]);
export const kitchenBoardModeSchema = z.enum(["full_menu", "todays_board"]);
export const servicePreferenceSchema = z.enum(["room_ok", "dining_preferred"]);
export const pairingRoleSchema = z.enum([
  "curry_gravy",
  "bread_staple",
  "rice_staple",
  "accompaniment",
  "breakfast_tiffin",
  "hot_drink",
  "cold_drink",
  "snack_starter",
  "complete_meal",
  "dessert",
  "amenity",
  "other",
]);
export const categoryOverrideStatusSchema = z.enum([
  "normal",
  "closed_today",
  "closed_until",
  "closed_indefinite",
  "force_open_today",
]);
export const categoryEffectiveStatusSchema = z.enum([
  "open",
  "closed_manual",
  "closed_long_term",
  "closed_schedule",
  "closed_season",
]);
export const guestAlertKindSchema = z.enum([
  "food_ready_dining",
  "order_on_the_way",
  "item_swap_suggestion",
  "dining_announcement",
  "custom",
]);
export const guestAlertItemSchema = z.strictObject({
  id: z.uuid(),
  order_id: z.uuid().nullable(),
  alert_kind: guestAlertKindSchema,
  title: z.string(),
  message: z.string(),
  swap_payload: z.record(z.string(), z.unknown()).nullable().optional(),
  guest_response: z
    .enum(["accepted_swap", "declined_swap", "acknowledged"])
    .nullable()
    .optional(),
  guest_responded_at: z.iso.datetime().nullable().optional(),
  created_at: z.iso.datetime(),
});

export const kitchenMenuBoardPayloadSchema = z.strictObject({
  hotel_kitchen_state: z.strictObject({
    hotel_id: z.uuid(),
    active_season: seasonModeSchema,
    accepting_live_orders: z.boolean(),
    base_prep_minutes: z.number().int().min(5).max(120),
    kitchen_delay_minutes: z.number().int().min(0).max(180),
    kitchen_delay_expires_at: z.iso.datetime().nullable(),
    kitchen_board_mode: kitchenBoardModeSchema,
    kitchen_announcement: z.string().nullable(),
    kitchen_announcement_expires_at: z.iso.datetime().nullable(),
    dining_hall_policy: diningHallPolicySchema,
    room_service_tray_fee: z.number().nonnegative(),
  }),
  categories: z.array(
    z.strictObject({
      id: z.uuid(),
      name: z.string(),
      sort_order: z.number().int(),
      available_from_time: z.string().nullable(),
      available_to_time: z.string().nullable(),
      peak_season_only: z.boolean(),
      override_status: categoryOverrideStatusSchema,
      override_until: z.iso.datetime().nullable(),
      override_reason: z.string().nullable(),
      override_updated_by_role: staffRoleSchema.nullable(),
      override_updated_at: z.iso.datetime().nullable(),
      effective_status: categoryEffectiveStatusSchema,
    }),
  ),
  items: z.array(
    z.strictObject({
      id: z.uuid(),
      category_id: z.uuid().nullable(),
      category_name: z.string(),
      name: z.string(),
      description: z.string().nullable(),
      price: z.number().nonnegative(),
      dietary: dietaryTypeSchema,
      department: orderDepartmentSchema,
      is_available: z.boolean(),
      off_until: z.iso.datetime().nullable(),
      stock_remaining: z.number().int().nonnegative().nullable(),
      is_featured_fresh: z.boolean(),
      is_core_always_on: z.boolean(),
      is_morning_preorder_eligible: z.boolean(),
      force_available_until: z.iso.datetime().nullable(),
      is_force_on_exception: z.boolean(),
      is_effectively_available: z.boolean(),
      hidden_reason: z.string().nullable(),
      service_preference: servicePreferenceSchema,
      pairing_role: pairingRoleSchema,
      ingredient_tags: z.array(z.string()),
    }),
  ),
  dynamic_ingredient_chips: z.array(
    z.strictObject({
      tag: z.string(),
      count: z.number().int().nonnegative(),
      all_off: z.boolean(),
    }),
  ),
  scheduled_actions: z.array(
    z.strictObject({
      id: z.uuid(),
      target_kind: z.enum(["category", "menu_item", "ingredient", "kitchen_mode"]),
      category_id: z.uuid().nullable(),
      menu_item_id: z.uuid().nullable(),
      ingredient_tag: z.string().nullable(),
      action_type: z.enum([
        "turn_off_today",
        "turn_off_indefinite",
        "turn_off_until",
        "turn_on",
        "set_fresh",
        "clear_fresh",
        "set_stock_count",
        "night_lock_on",
        "night_lock_off",
      ]),
      action_payload: z.record(z.string(), z.unknown()),
      effective_at: z.iso.datetime(),
      created_by_role: staffRoleSchema.nullable(),
    }),
  ),
});

export const roomGuestAlertReadinessSchema = z.strictObject({
  room_id: z.uuid(),
  room_label: z.string(),
  push_ready: z.boolean(),
  push_subscription_count: z.number().int().nonnegative(),
  guest_name: z.string().nullable(),
  guest_phone_e164: z.string().nullable(),
});

// Step 7C: Kitchen Voice-IN Parsed Action Cards
export const kitchenVoiceActionSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("category_override"),
    category_id: z.uuid(),
    label: z.string(),
    override_status: categoryOverrideStatusSchema,
    override_until_iso: z.string().nullable().optional(),
    effective_at_iso: z.string().nullable().optional(),
    reason: z.string().nullable().optional(),
  }),
  z.strictObject({
    kind: z.literal("item_availability"),
    menu_item_id: z.uuid(),
    label: z.string(),
    is_available: z.boolean(),
    off_duration: z.enum(["today", "until", "indefinite"]).optional(),
    off_until_iso: z.string().nullable().optional(),
    effective_at_iso: z.string().nullable().optional(),
  }),
  z.strictObject({
    kind: z.literal("item_stock"),
    menu_item_id: z.uuid(),
    label: z.string(),
    stock_remaining: z.number().int().min(0).max(200).nullable(),
    effective_at_iso: z.string().nullable().optional(),
  }),
  z.strictObject({
    kind: z.literal("item_fresh"),
    menu_item_id: z.uuid(),
    label: z.string(),
    is_featured_fresh: z.boolean(),
    effective_at_iso: z.string().nullable().optional(),
  }),
  z.strictObject({
    kind: z.literal("ingredient_toggle"),
    ingredient_tag: z.string().min(1).max(40),
    label: z.string(),
    is_available: z.boolean(),
    off_duration: z.enum(["today", "until", "indefinite"]).optional(),
    off_until_iso: z.string().nullable().optional(),
    effective_at_iso: z.string().nullable().optional(),
  }),
  z.strictObject({
    kind: z.literal("kitchen_delay"),
    label: z.string(),
    delay_minutes: z.number().int().min(0).max(120),
    duration_minutes: z.number().int().min(15).max(360).optional(),
  }),
  z.strictObject({
    kind: z.literal("night_lock"),
    label: z.string(),
    accepting_live_orders: z.boolean(),
    effective_at_iso: z.string().nullable().optional(),
  }),
  z.strictObject({
    kind: z.literal("board_mode"),
    label: z.string(),
    kitchen_board_mode: kitchenBoardModeSchema,
  }),
  z.strictObject({
    kind: z.literal("announcement"),
    label: z.string(),
    message: z.string().max(240).optional(),
    clear: z.boolean().optional(),
    duration_minutes: z.number().int().min(15).max(1440).optional(),
  }),
]);

export const kitchenVoiceConversationStateSchema = z.enum([
  "clarify",
  "confirm",
  "apply_now",
  "done",
]);

export const kitchenVoiceParseResponseSchema = z.strictObject({
  transcript: z.string(),
  summary: z.string(),
  actions: z.array(kitchenVoiceActionSchema),
  source: z.enum(["gemini", "local_fallback"]).optional(),
  reply_text: z.string().optional(),
  reply_audio_base64: z.string().optional(),
  reply_audio_mime: z.string().optional(),
  conversation_state: kitchenVoiceConversationStateSchema.optional(),
});

export type KitchenVoiceAction = z.infer<typeof kitchenVoiceActionSchema>;
export type KitchenVoiceConversationState = z.infer<typeof kitchenVoiceConversationStateSchema>;
export type KitchenVoiceParseResponse = z.infer<typeof kitchenVoiceParseResponseSchema>;
export type KitchenMenuBoardPayload = z.infer<typeof kitchenMenuBoardPayloadSchema>;
export type RoomGuestAlertReadiness = z.infer<typeof roomGuestAlertReadinessSchema>;

// Step 3: Guest Wall QR Webapp Schemas
export const guestPostOrderSponsorSchema = sponsorCardSchema;

export const guestMenuCategorySchema = z.strictObject({
  id: z.uuid(),
  name: z.string(),
  sort_order: z.number().int(),
  available_from_time: z.string().nullable().optional(),
  available_to_time: z.string().nullable().optional(),
  effective_status: categoryEffectiveStatusSchema.optional(),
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
  stock_remaining: z.number().int().nonnegative().nullable().optional(),
  is_featured_fresh: z.boolean().optional(),
  is_core_always_on: z.boolean().optional(),
  is_force_on_exception: z.boolean().optional(),
  hidden_reason: z.string().nullable().optional(),
  service_preference: servicePreferenceSchema.optional(),
  pairing_role: pairingRoleSchema.optional(),
  ingredient_tags: z.array(z.string()).optional(),
  custom_pairing_item_ids: z.array(z.uuid()).optional(),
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
  base_prep_minutes: z.number().int().min(5).max(120).default(20),
  kitchen_delay_minutes: z.number().int().min(0).max(180).default(0),
  kitchen_delay_expires_at: z.iso.datetime().nullable().default(null),
  dining_hall_policy: diningHallPolicySchema.optional().default("none"),
  room_service_tray_fee: z.number().nonnegative().optional().default(0),
  kitchen_board_mode: kitchenBoardModeSchema.optional().default("full_menu"),
  kitchen_announcement: z.string().nullable().optional().default(null),
  kitchen_announcement_expires_at: z.iso.datetime().nullable().optional().default(null),
  morning_slots: z.array(morningSlotSchema),
  categories: z.array(guestMenuCategorySchema),
  items: z.array(guestMenuItemSchema),
  post_order_sponsor: guestPostOrderSponsorSchema.nullable(),
});

// Step 6H: Ephemeral Room Session Links (/c/<code> -> /s/<session_token>)
export const mintQrSessionResponseSchema = z.strictObject({
  mode: z.enum(["stay", "vacant"]),
  session_token: z.string().min(4).max(80),
});

export const guestQrSessionExpiredSchema = z.strictObject({
  session_expired: z.literal(true),
  hotel_name: z.string().nullable(),
  room_label: z.string().nullable(),
  reception_phone: z.string().nullable(),
});

export const guestQrSessionActiveSchema = guestQrReadonlyPayloadSchema.extend({
  session_expired: z.literal(false),
  session_mode: z.enum(["stay", "vacant"]),
  session_token: z.string().min(4).max(80),
});

export const guestQrSessionResolutionSchema = z.discriminatedUnion("session_expired", [
  guestQrSessionExpiredSchema,
  guestQrSessionActiveSchema,
]);

export const guestOrderStatusItemSchema = z.strictObject({
  id: z.uuid(),
  department: orderDepartmentSchema,
  delivery_mode: deliveryModeSchema,
  request_kind: z.enum(["food_order", "room_service_request", "waiter_call"]),
  status: orderStatusSchema,
  source: orderSourceSchema.default("guest_qr"),
  contest_status: orderContestStatusSchema.default("none"),
  contest_reason: z.string().nullable().default(null),
  contest_resolution_note: z.string().nullable().default(null),
  scheduled_slot: morningSlotSchema.nullable(),
  total_amount: z.number().nonnegative(),
  dining_mode: diningModeSchema.optional().default("room_delivery"),
  dine_in_arrival_minutes: z.number().int().min(0).max(180).nullable().optional().default(null),
  tray_fee_amount: z.number().nonnegative().optional().default(0),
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
  eta_minutes: z.number().int().min(5).max(240).nullable().default(null),
  estimated_ready_at: z.iso.datetime().nullable().default(null),
  is_held: z.boolean().default(false),
  removed_items: z.array(removedOrderItemSchema).default([]),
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

export const guestContestOrderRequestSchema = z.strictObject({
  qr_token: z.uuid(),
  qr_session_version: z.number().int().min(1),
  order_id: z.uuid(),
  reason: z.string().trim().min(2).max(240),
});

export const guestOrderStatusResponseSchema = z.strictObject({
  room_label: z.string(),
  qr_session_version: z.number().int().min(1),
  accepting_live_orders: z.boolean(),
  base_prep_minutes: z.number().int().min(5).max(120).default(20),
  kitchen_delay_minutes: z.number().int().min(0).max(180).default(0),
  kitchen_delay_expires_at: z.iso.datetime().nullable().default(null),
  orders: z.array(guestOrderStatusItemSchema),
  guest_alerts: z.array(guestAlertItemSchema).optional().default([]),
  post_order_sponsor: guestPostOrderSponsorSchema.nullable(),
});

export const guestOrderNudgeRequestSchema = z.strictObject({
  qr_token: z.uuid(),
  qr_session_version: z.number().int().min(1),
  order_id: z.uuid(),
});

export const guestPushSubscribeRequestSchema = z.strictObject({
  qr_token: z.uuid(),
  qr_session_version: z.number().int().min(1),
  endpoint: z.string().url().max(1000),
  p256dh: z.string().min(10).max(500),
  auth_secret: z.string().min(6).max(200),
  guest_phone_e164: indianPhoneE164Schema.optional(),
  user_agent: z.string().max(300).optional(),
});

export const guestAlertRespondRequestSchema = z.strictObject({
  qr_token: z.uuid(),
  qr_session_version: z.number().int().min(1),
  alert_id: z.uuid(),
  response: z.enum(["accepted_swap", "declined_swap", "acknowledged"]),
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
  initial_severity: alertSeveritySchema.optional(),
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
  initial_severity: alertSeveritySchema.optional(),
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

export const ownerAlertScopeSchema = z.enum(["owner_only", "all_alerts"]);

export const memberAlertPreferencesSchema = z.strictObject({
  membership_id: z.uuid(),
  hotel_id: z.uuid(),
  role: staffRoleSchema,
  muted: z.boolean(),
  fullscreen_ring_enabled: z.boolean().optional(),
  alert_scope: z.enum(["owner_only", "all_alerts", "desk_only"]),
  crimson_alarm: z.boolean(),
});

export type OwnerAlertScope = z.infer<typeof ownerAlertScopeSchema>;
export type MemberAlertPreferences = z.infer<typeof memberAlertPreferencesSchema>;

export const ownerAlertPreferencesSchema = z.strictObject({
  membership_id: z.uuid(),
  hotel_id: z.uuid(),
  hotel_name: z.string(),
  telegram_chat_id: z.string().nullable(),
  alert_prefs: z.strictObject({
    fcm: z.boolean(),
    telegram: z.boolean(),
    crimson_alarm: z.boolean(),
    fullscreen_ring_enabled: z.boolean().optional(),
    muted: z.boolean().default(false),
    alert_scope: ownerAlertScopeSchema.default("owner_only"),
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

// Step 5: Local Founder Admin (127.0.0.1:3001) Schemas
export const sponsorCampaignInputSchema = z
  .strictObject({
    campaign_id: z.uuid().nullable().optional(),
    corridor_zone: z
      .string()
      .trim()
      .min(2, "Corridor zone is required")
      .max(40)
      .transform((v) => v.toLowerCase()),
    placement: adPlacementSchema.default("below_rooms"),
    provider_mode: adProviderModeSchema.default("direct"),
    headline: z.string().trim().min(2, "Headline is required").max(80),
    body: z.string().trim().min(4, "Body copy is required").max(220),
    cta_label: z.string().trim().min(2, "CTA label is required").max(40),
    cta_url: z
      .string()
      .trim()
      .url("CTA URL must be a valid http(s) URL")
      .refine((v) => /^https?:\/\//i.test(v), "CTA URL must start with http:// or https://"),
    vendor_whatsapp: z.string().trim().max(24).nullable().optional(),
    is_active: z.boolean().default(true),
    starts_at: z.iso.datetime().optional(),
    ends_at: z.iso.datetime().nullable().optional(),
  })
  .superRefine((data, ctx) => {
    if (data.starts_at && data.ends_at) {
      if (new Date(data.ends_at).getTime() <= new Date(data.starts_at).getTime()) {
        ctx.addIssue({
          code: "custom",
          path: ["ends_at"],
          message: "End time must be after start time",
        });
      }
    }
  });

export const founderCampaignHotelBreakdownSchema = z.strictObject({
  hotel_id: z.uuid(),
  hotel_name: z.string(),
  corridor_zone: z.string(),
  impressions: z.number().int().nonnegative(),
  clicks: z.number().int().nonnegative(),
  ctr_pct: z.number().nonnegative(),
});

export const founderCampaignRowSchema = z.strictObject({
  id: z.uuid(),
  corridor_zone: z.string(),
  placement: adPlacementSchema,
  provider_mode: adProviderModeSchema,
  headline: z.string(),
  body: z.string(),
  cta_label: z.string(),
  cta_url: z.string(),
  vendor_whatsapp: z.string().nullable(),
  is_active: z.boolean(),
  starts_at: z.iso.datetime(),
  ends_at: z.iso.datetime().nullable(),
  created_at: z.iso.datetime(),
  updated_at: z.iso.datetime(),
  impressions: z.number().int().nonnegative(),
  clicks: z.number().int().nonnegative(),
  ctr_pct: z.number().nonnegative(),
  hotel_breakdown: z.array(founderCampaignHotelBreakdownSchema),
});

export const founderAdStudioMetricsSchema = z.strictObject({
  summary: z.strictObject({
    total_campaigns: z.number().int().nonnegative(),
    active_campaigns: z.number().int().nonnegative(),
    total_impressions: z.number().int().nonnegative(),
    total_clicks: z.number().int().nonnegative(),
    blended_ctr_pct: z.number().nonnegative(),
  }),
  known_corridors: z.array(z.string()),
  campaigns: z.array(founderCampaignRowSchema),
});

export const founderHotelPulseRowSchema = z.strictObject({
  hotel_id: z.uuid(),
  name: z.string(),
  city: z.string(),
  corridor_zone: z.string(),
  total_rooms: z.number().int().nonnegative(),
  owner_count: z.number().int().nonnegative(),
  active_staff_count: z.number().int().nonnegative(),
  accepting_live_orders: z.boolean(),
  created_at: z.iso.datetime(),
  last_checkin_at: z.iso.datetime().nullable(),
  days_since_last_checkin: z.number().int().nonnegative(),
  checkins_today: z.number().int().nonnegative(),
  checkins_7d: z.number().int().nonnegative(),
  qr_scans_today: z.number().int().nonnegative(),
  qr_scans_7d: z.number().int().nonnegative(),
  is_at_risk_3d: z.boolean(),
  never_checked_in: z.boolean(),
});

export const founderHabitPulseSchema = z.strictObject({
  summary: z.strictObject({
    total_hotels: z.number().int().nonnegative(),
    at_risk_3d_count: z.number().int().nonnegative(),
    healthy_count: z.number().int().nonnegative(),
    active_staff_total: z.number().int().nonnegative(),
  }),
  hotels: z.array(founderHotelPulseRowSchema),
});

export const founderAlertTypeCountSchema = z.strictObject({
  alert_type: alertTypeSchema,
  total_count: z.number().int().nonnegative(),
  open_count: z.number().int().nonnegative(),
  resolved_count: z.number().int().nonnegative(),
  crimson_count: z.number().int().nonnegative(),
  amber_count: z.number().int().nonnegative(),
});

export const founderIntercomTripwireProofSchema = z.strictObject({
  intercom: z.strictObject({
    total_stays: z.number().int().nonnegative(),
    stays_with_qr_activity: z.number().int().nonnegative(),
    total_qr_scans: z.number().int().nonnegative(),
    total_orders: z.number().int().nonnegative(),
    scan_to_order_conversion_pct: z.number().nonnegative(),
    kitchen_orders: z.number().int().nonnegative(),
    room_service_orders: z.number().int().nonnegative(),
    live_orders: z.number().int().nonnegative(),
    morning_scheduled_orders: z.number().int().nonnegative(),
  }),
  tripwires: z.strictObject({
    total_alerts: z.number().int().nonnegative(),
    open_or_grace_alerts: z.number().int().nonnegative(),
    resolved_alerts: z.number().int().nonnegative(),
    crimson_alerts: z.number().int().nonnegative(),
    amber_alerts: z.number().int().nonnegative(),
    info_alerts: z.number().int().nonnegative(),
    alerts_by_type: z.array(founderAlertTypeCountSchema),
  }),
  by_hotel: z.array(
    z.strictObject({
      hotel_id: z.uuid(),
      hotel_name: z.string(),
      corridor_zone: z.string(),
      total_orders: z.number().int().nonnegative(),
      kitchen_orders: z.number().int().nonnegative(),
      room_service_orders: z.number().int().nonnegative(),
      total_alerts: z.number().int().nonnegative(),
      crimson_alerts: z.number().int().nonnegative(),
    }),
  ),
});

export const founderOptedInTravelerSchema = z.strictObject({
  id: z.uuid(),
  guest_name: z.string().nullable(),
  raw_phone_e164: z.string(),
  corridor_stay_count: z.number().int().min(1),
  opt_in_hotel_name: z.string().nullable(),
  opt_in_recorded_at: z.iso.datetime().nullable(),
  last_seen_at: z.iso.datetime(),
});

export const founderDpdpTravelerPoolSchema = z.strictObject({
  total_unique_travelers: z.number().int().nonnegative(),
  dpdp_opt_in_count: z.number().int().nonnegative(),
  unconsented_hashed_count: z.number().int().nonnegative(),
  dpdp_opt_in_rate_pct: z.number().nonnegative(),
  repeat_corridor_travelers: z.number().int().nonnegative(),
  return_codes_issued: z.number().int().nonnegative(),
  return_codes_redeemed: z.number().int().nonnegative(),
  return_code_redemption_rate_pct: z.number().nonnegative(),
  opted_in_travelers: z.array(founderOptedInTravelerSchema),
});

export const placeProviderSchema = z.enum(["google", "osm", "manual"]);

export const hotelPlaceCandidateSchema = z.strictObject({
  place_id: z.string().min(1).max(200),
  provider: z.enum(["google", "osm"]),
  name: z.string().min(1).max(200),
  formatted_address: z.string().max(400),
  city: z.string().max(100),
  state: z.string().max(100),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
});

export const placesSearchResponseSchema = z.strictObject({
  provider: placeProviderSchema,
  results: z.array(hotelPlaceCandidateSchema),
  fallback_reason: z.string().optional(),
});

export const duplicateReasonSchema = z.enum([
  "same_place_id",
  "within_100m",
  "same_name_and_city",
]);

export const founderMapHotelRowSchema = z.strictObject({
  hotel_id: z.uuid(),
  name: z.string(),
  city: z.string(),
  state: z.string().nullable(),
  corridor_zone: z.string(),
  address: z.string().nullable(),
  external_place_id: z.string().nullable(),
  place_provider: placeProviderSchema.nullable(),
  latitude: z.number().min(-90).max(90).nullable(),
  longitude: z.number().min(-180).max(180).nullable(),
  total_rooms: z.number().int().nonnegative(),
  owner_names: z.array(z.string()),
  owner_phones: z.array(z.string()),
  active_staff_count: z.number().int().nonnegative(),
  checkins_7d: z.number().int().nonnegative(),
  qr_scans_7d: z.number().int().nonnegative(),
  last_checkin_at: z.iso.datetime().nullable(),
  created_at: z.iso.datetime(),
  is_at_risk_3d: z.boolean(),
  duplicate_cluster_key: z.string().nullable(),
  duplicate_reason: duplicateReasonSchema.nullable(),
});

export const founderDuplicateMemberSchema = z.strictObject({
  hotel_id: z.uuid(),
  name: z.string(),
  city: z.string(),
  address: z.string().nullable(),
  external_place_id: z.string().nullable(),
  place_provider: placeProviderSchema.nullable(),
  latitude: z.number().nullable(),
  longitude: z.number().nullable(),
  total_rooms: z.number().int().nonnegative(),
  owner_names: z.array(z.string()),
  owner_phones: z.array(z.string()),
  active_staff_count: z.number().int().nonnegative(),
  checkins_7d: z.number().int().nonnegative(),
  qr_scans_7d: z.number().int().nonnegative(),
  created_at: z.iso.datetime(),
  is_at_risk_3d: z.boolean(),
});

export const founderDuplicateClusterSchema = z.strictObject({
  cluster_key: z.string(),
  reason: duplicateReasonSchema,
  confidence: z.enum(["high", "medium"]),
  distance_meters: z.number().nonnegative().nullable(),
  hotels: z.array(founderDuplicateMemberSchema).min(2),
});

export const founderHotelMapSchema = z.strictObject({
  summary: z.strictObject({
    total_hotels: z.number().int().nonnegative(),
    mapped_hotels: z.number().int().nonnegative(),
    unmapped_hotels: z.number().int().nonnegative(),
    duplicate_clusters_count: z.number().int().nonnegative(),
    hotels_in_duplicates_count: z.number().int().nonnegative(),
  }),
  hotels: z.array(founderMapHotelRowSchema),
  duplicate_clusters: z.array(founderDuplicateClusterSchema),
});

export const founderDashboardPayloadSchema = z.strictObject({
  fetched_at: z.iso.datetime(),
  ad_studio: founderAdStudioMetricsSchema,
  habit_pulse: founderHabitPulseSchema,
  proof: founderIntercomTripwireProofSchema,
  dpdp_pool: founderDpdpTravelerPoolSchema,
  hotel_map: founderHotelMapSchema,
});

export type PlaceProvider = z.infer<typeof placeProviderSchema>;
export type HotelPlaceCandidate = z.infer<typeof hotelPlaceCandidateSchema>;
export type PlacesSearchResponse = z.infer<typeof placesSearchResponseSchema>;
export type DuplicateReason = z.infer<typeof duplicateReasonSchema>;
export type FounderMapHotelRow = z.infer<typeof founderMapHotelRowSchema>;
export type FounderDuplicateMember = z.infer<typeof founderDuplicateMemberSchema>;
export type FounderDuplicateCluster = z.infer<typeof founderDuplicateClusterSchema>;
export type FounderHotelMap = z.infer<typeof founderHotelMapSchema>;

export type AdPlacement = z.infer<typeof adPlacementSchema>;
export type AdProviderMode = z.infer<typeof adProviderModeSchema>;
export type SponsorCampaignInput = z.infer<typeof sponsorCampaignInputSchema>;
export type FounderCampaignHotelBreakdown = z.infer<typeof founderCampaignHotelBreakdownSchema>;
export type FounderCampaignRow = z.infer<typeof founderCampaignRowSchema>;
export type FounderAdStudioMetrics = z.infer<typeof founderAdStudioMetricsSchema>;
export type FounderHotelPulseRow = z.infer<typeof founderHotelPulseRowSchema>;
export type FounderHabitPulse = z.infer<typeof founderHabitPulseSchema>;
export type FounderAlertTypeCount = z.infer<typeof founderAlertTypeCountSchema>;
export type FounderIntercomTripwireProof = z.infer<typeof founderIntercomTripwireProofSchema>;
export type FounderOptedInTraveler = z.infer<typeof founderOptedInTravelerSchema>;
export type FounderDpdpTravelerPool = z.infer<typeof founderDpdpTravelerPoolSchema>;
export type FounderDashboardPayload = z.infer<typeof founderDashboardPayloadSchema>;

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
export type KycIdType = z.infer<typeof kycIdTypeSchema>;
export type GuestRegisterOptional = z.infer<typeof guestRegisterOptionalSchema>;
export type PendingSelfCheckinSummary = z.infer<typeof pendingSelfCheckinSummarySchema>;
export type PendingSelfCheckinDetail = z.infer<typeof pendingSelfCheckinDetailSchema>;
export type OwnerCheckinRecord = z.infer<typeof ownerCheckinRecordSchema>;
export type OwnerCheckinRecordsResponse = z.infer<typeof ownerCheckinRecordsResponseSchema>;
export type GuestOrderNudgeResponse = z.infer<typeof guestOrderNudgeResponseSchema>;

export * from "./v2";
