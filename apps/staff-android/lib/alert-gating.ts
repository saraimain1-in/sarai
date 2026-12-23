export type OwnerAlertScope = "owner_only" | "all_alerts";

/**
 * Determines whether an Owner's device should ring for Crimson unauthorized alerts.
 * Visual badges on the Room Grid and Action Queue ALWAYS remain visible even when muted.
 */
export function shouldRingOwnerTripwire(input: {
  muted: boolean;
  crimsonAlarm: boolean;
}): boolean {
  return !input.muted && input.crimsonAlarm;
}

/**
 * Determines whether an Owner's device should ring for Front Desk live orders
 * (and 6C self-check-in approvals). Only rings when Owner explicitly selects `all_alerts`.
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
 * Visual badges on Room Grid & active orders remain visible even when muted.
 */
export function shouldRingStaffLiveOrder(input: {
  muted: boolean;
  acceptingLiveOrders: boolean;
}): boolean {
  return !input.muted && input.acceptingLiveOrders;
}
