export type OwnerAlertScope = "owner_only" | "all_alerts";

export type AlertDeliveryTier =
  | "tier1_action"
  | "tier2_gentle_push"
  | "tier3_owner_audit";

export type AlertDeliveryDecision =
  | "fullscreen_ring"
  | "foreground_chime"
  | "push_only"
  | "silent_log";

const TIER1_EVENTS = new Set([
  "new_order",
  "self_checkin_submitted",
  "call_waiter",
  "order_nudge",
]);

const TIER2_EVENTS = new Set([
  "checkout_overdue",
  "vacant_grace_nudge",
  "booking_arriving",
  "order_ready",
]);

const TIER3_OWNER_AUDIT_EVENTS = new Set([
  "unregistered_qr_activity",
  "overstay_or_resold_room",
  "unresolved_overstay",
  "below_floor_tariff",
  "short_collected_bill",
  "short_stay_under_8h",
  "zero_scan_room_streak",
  "zero_scan_staff_ratio",
  "tariff_or_advance_reduced",
]);

export function classifyAlertTier(eventType: string): AlertDeliveryTier {
  if (TIER1_EVENTS.has(eventType)) return "tier1_action";
  if (TIER2_EVENTS.has(eventType)) return "tier2_gentle_push";
  return "tier3_owner_audit";
}

/**
 * Locked v2 3-Tier Alert & Notification Rules:
 * - Tier 1 (Live action needed NOW: new order, self check-in, call waiter, 20m nudge):
 *   - Default fullscreenRingEnabled = true for ALL roles (including Owner), toggleable in Settings.
 *   - Full-screen ring ONLY when away from Home / Live Orders.
 *   - Suppressed to a 1s chime + banner when already viewing Home / Live Orders.
 * - Tier 2 (Checkout overdue, vacant grace nudge, booking arriving, order ready):
 *   - ALWAYS 1 gentle push notification — NEVER full-screen siren.
 * - Tier 3 (Owner audit / anti-pilferage / short-collected bill):
 *   - Owner gets quiet push + Activity Log — NEVER full-screen siren.
 *   - Non-owners get silent_log only (strict role isolation).
 */
export function evaluateAlertDelivery(input: {
  eventType: string;
  role: "owner" | "front_desk" | "kitchen";
  muted: boolean;
  fullscreenRingEnabled: boolean;
  isOnHomeOrOrders: boolean;
  acceptingLiveOrders?: boolean;
}): AlertDeliveryDecision {
  const tier = classifyAlertTier(input.eventType);

  if (tier === "tier1_action") {
    if (
      input.muted ||
      !input.fullscreenRingEnabled ||
      (input.eventType === "new_order" && input.acceptingLiveOrders === false)
    ) {
      return "push_only";
    }
    return input.isOnHomeOrOrders ? "foreground_chime" : "fullscreen_ring";
  }

  if (tier === "tier2_gentle_push") {
    return "push_only";
  }

  // Tier 3 owner audit flags never hijack any device with a siren.
  if (TIER3_OWNER_AUDIT_EVENTS.has(input.eventType) || tier === "tier3_owner_audit") {
    return input.role === "owner" ? "push_only" : "silent_log";
  }

  return "silent_log";
}

/**
 * v2 Rule: Tier 3 Owner audit / tripwire flags NEVER trigger a loud full-screen siren.
 * Visual badges on Home, Notifications & Calendar Log always remain visible.
 */
export function shouldRingOwnerTripwire(_input: {
  muted: boolean;
  crimsonAlarm: boolean;
}): boolean {
  return false;
}

/**
 * Determines whether an Owner's device should ring for Tier 1 live orders / self check-ins.
 * Default ON in v2 (can be toggled off in Settings -> Sound & Battery).
 */
export function shouldRingOwnerLiveOrder(input: {
  muted: boolean;
  alertScope: OwnerAlertScope;
  acceptingLiveOrders: boolean;
}): boolean {
  return !input.muted && input.alertScope === "all_alerts" && input.acceptingLiveOrders;
}

/**
 * Determines whether a Front Desk or Kitchen device should ring for live orders.
 */
export function shouldRingStaffLiveOrder(input: {
  muted: boolean;
  acceptingLiveOrders: boolean;
}): boolean {
  return !input.muted && input.acceptingLiveOrders;
}
