import { z } from "zod";

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

export type ShortCollectionTier = "none" | "silent_log" | "yellow_flag" | "red_flag";

export interface ShortCollectionEvaluation {
  gap: number;
  pct: number;
  tier: ShortCollectionTier;
  severity: "info" | "amber" | "crimson" | null;
  notifyOwner: boolean;
}

/**
 * Hybrid percentage + cap rule for short-collected bills (Paid < Balance Due):
 * - Every gap (> 0) is logged in Calendar Log & Earnings -> Short-Collected / Discounts.
 * - Silent log only (no push): gap < 5% AND gap < ₹200.
 * - Yellow flag + quiet push: gap >= 5% OR gap >= ₹200.
 * - Red flag + quiet push: gap >= 20% OR gap >= ₹500.
 */
export function evaluateShortCollectionRule(
  balanceDue: number,
  paidAmount: number,
): ShortCollectionEvaluation {
  const safeBalance = Number.isFinite(balanceDue) ? Math.max(0, round2(balanceDue)) : 0;
  const safePaid = Number.isFinite(paidAmount) ? Math.max(0, round2(paidAmount)) : 0;
  const gap = Math.max(0, round2(safeBalance - safePaid));

  if (gap <= 0) {
    return { gap: 0, pct: 0, tier: "none", severity: null, notifyOwner: false };
  }

  const pct = safeBalance > 0 ? round2((gap / safeBalance) * 100) : 100;

  if (pct >= 20 || gap >= 500) {
    return { gap, pct, tier: "red_flag", severity: "crimson", notifyOwner: true };
  }
  if (pct >= 5 || gap >= 200) {
    return { gap, pct, tier: "yellow_flag", severity: "amber", notifyOwner: true };
  }
  return { gap, pct, tier: "silent_log", severity: "info", notifyOwner: false };
}

export type AlertDotColor = "red" | "yellow" | "green";

export const alertDotStateSchema = z.enum(["open", "review_later", "resolved"]);
export type AlertDotState = z.infer<typeof alertDotStateSchema>;

export interface AlertDotTransition {
  state: AlertDotState;
  currentDot: AlertDotColor;
  fromDot: AlertDotColor | null;
  label: string;
  showTransition: boolean;
}

/**
 * Resolves the 3-dot Owner alert resolution display (🔴 Open → 🟡 Review Later → 🟢 Resolved).
 */
export function resolveAlertDotTransition(
  status: string,
  initialSeverity: "info" | "amber" | "crimson",
): AlertDotTransition {
  const originDot: AlertDotColor = initialSeverity === "crimson" ? "red" : "yellow";

  if (status === "review_later") {
    return {
      state: "review_later",
      currentDot: "yellow",
      fromDot: originDot,
      label: "Review Later",
      showTransition: true,
    };
  }

  if (
    status === "acknowledged" ||
    status === "resolved_auto" ||
    status === "false_alarm_whitelisted"
  ) {
    return {
      state: "resolved",
      currentDot: "green",
      fromDot: originDot,
      label: status === "false_alarm_whitelisted" ? "Whitelisted" : "Resolved",
      showTransition: true,
    };
  }

  return {
    state: "open",
    currentDot: originDot,
    fromDot: null,
    label: initialSeverity === "crimson" ? "Open" : "Notice",
    showTransition: false,
  };
}

export const stayBillPaymentStatusSchema = z.enum([
  "pending",
  "paid_upi",
  "paid_cash",
  "partial",
]);
export type StayBillPaymentStatus = z.infer<typeof stayBillPaymentStatusSchema>;

export const stayBillExtraChargeSchema = z.object({
  id: z.string().min(1).max(64).optional(),
  label: z.string().trim().min(1).max(80),
  amount: z.number().finite().min(0).max(100000),
});
export type StayBillExtraCharge = z.infer<typeof stayBillExtraChargeSchema>;

export const stayBillLineItemSchema = z.object({
  order_id: z.string().uuid().optional(),
  name: z.string(),
  quantity: z.number().int().min(1),
  unit_price: z.number().finite().min(0),
  line_total: z.number().finite().min(0),
});

export const stayBillSchema = z.object({
  bill_id: z.string().uuid().nullable(),
  stay_id: z.string().uuid(),
  hotel_id: z.string().uuid(),
  bill_number: z.string().nullable(),
  hotel_name: z.string(),
  hotel_city: z.string().nullable(),
  hotel_phone: z.string().nullable(),
  hotel_gstin: z.string().nullable(),
  bill_header_note: z.string().nullable(),
  room_label: z.string(),
  room_tier: z.string(),
  guest_name: z.string(),
  guest_phone_e164: z.string(),
  guest_count: z.number().int().min(1),
  nights: z.number().int().min(1),
  nightly_tariff: z.number().finite().min(0),
  checked_in_at: z.string(),
  planned_checkout_date: z.string(),
  room_subtotal: z.number().finite().min(0),
  food_items: z.array(stayBillLineItemSchema),
  food_subtotal: z.number().finite().min(0),
  extra_charges: z.array(stayBillExtraChargeSchema),
  extra_charges_total: z.number().finite().min(0),
  discount_amount: z.number().finite().min(0),
  discount_reason: z.string().nullable(),
  gst_enabled: z.boolean(),
  room_gst_pct: z.number().finite().min(0).max(28),
  food_gst_pct: z.number().finite().min(0).max(28),
  gst_amount: z.number().finite().min(0),
  grand_total: z.number().finite().min(0),
  advance_paid: z.number().finite().min(0),
  balance_due: z.number().finite().min(0),
  paid_amount: z.number().finite().min(0),
  short_collected_amount: z.number().finite().min(0),
  payment_status: stayBillPaymentStatusSchema,
  updated_at: z.string().nullable(),
});
export type StayBill = z.infer<typeof stayBillSchema>;

export const saveStayBillInputSchema = z.object({
  hotel_id: z.string().uuid(),
  stay_id: z.string().uuid(),
  gst_enabled: z.boolean().default(false),
  gstin: z.string().trim().max(20).nullable().optional(),
  extra_charges: z.array(stayBillExtraChargeSchema).max(30).default([]),
  discount_amount: z.number().finite().min(0).max(100000).default(0),
  discount_reason: z.string().trim().max(160).nullable().optional(),
  payment_status: stayBillPaymentStatusSchema.default("pending"),
  paid_amount: z.number().finite().min(0).max(1000000).default(0),
});
export type SaveStayBillInput = z.infer<typeof saveStayBillInputSchema>;

export const ownerEarningsDailyPointSchema = z.object({
  date: z.string(),
  logged_total: z.number().finite(),
  rooms_total: z.number().finite(),
  orders_total: z.number().finite(),
  short_collected: z.number().finite(),
});

export const ownerEarningsSummarySchema = z.object({
  period: z.enum(["today", "week", "month", "custom"]),
  from_date: z.string(),
  to_date: z.string(),
  today: z.object({
    logged_total: z.number().finite(),
    rooms_total: z.number().finite(),
    orders_total: z.number().finite(),
  }),
  balance_due_now: z.object({
    total: z.number().finite(),
    rooms_due: z.number().finite(),
    orders_due: z.number().finite(),
    open_rooms_count: z.number().int().min(0),
  }),
  total_logged: z.number().finite(),
  collected_cash: z.number().finite(),
  collected_upi: z.number().finite(),
  collected_ota: z.number().finite(),
  balance_due: z.number().finite(),
  short_collected: z.number().finite(),
  rooms_total: z.number().finite(),
  room_nights: z.number().int().min(0),
  orders_total: z.number().finite(),
  orders_count: z.number().int().min(0),
  daily_series: z.array(ownerEarningsDailyPointSchema),
});
export type OwnerEarningsSummary = z.infer<typeof ownerEarningsSummarySchema>;

export const orderHistoryItemSchema = z.object({
  id: z.string().uuid(),
  room_id: z.string().uuid(),
  room_label: z.string(),
  guest_name: z.string().nullable(),
  department: z.enum(["kitchen", "room_service"]),
  delivery_mode: z.enum(["live", "morning_scheduled"]),
  status: z.enum(["new", "preparing", "ready", "delivered", "cancelled"]),
  total_amount: z.number().finite().min(0),
  items: z.array(
    z.object({
      name: z.string(),
      quantity: z.number().int().min(1),
      unit_price: z.number().finite().min(0),
    }),
  ),
  note: z.string().nullable(),
  created_at: z.string(),
  updated_at: z.string(),
});
export type OrderHistoryItem = z.infer<typeof orderHistoryItemSchema>;

export const orderHistoryResponseSchema = z.object({
  orders_count: z.number().int().min(0),
  cancelled_count: z.number().int().min(0),
  food_total: z.number().finite().nullable(),
  orders: z.array(orderHistoryItemSchema),
});
export type OrderHistoryResponse = z.infer<typeof orderHistoryResponseSchema>;
