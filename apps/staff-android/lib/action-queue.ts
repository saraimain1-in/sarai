import type { OwnerHomePayload } from "@sarai/shared";

export type ActionQueueCardKind = "alert" | "setup" | "upcoming" | "all_clear";

export interface ActionQueueCard {
  id: string;
  kind: ActionQueueCardKind;
  eyebrow: string;
  title: string;
  body: string;
  ctaLabel: string;
  ctaRoute?:
    | "/(owner)/menu"
    | "/(owner)/settings/staff"
    | "/(owner)/log"
    | "/(auth)/recovery-setup";
  timestamp?: string;
  alertId?: string;
  roomLabel?: string | null;
  actionCount?: number;
}

/**
 * Deterministic Priority Action Queue ordering for Owner Home:
 * 1. ALERT (Crimson tripwires — never dismissible with ×)
 * 2. SETUP (auto-disappears once menu_items_count > 0 & non_owner_staff_count > 0)
 * 3. UPCOMING (confirmed booking arrivals)
 * 4. ALL CLEAR (calm confirmation when queue is empty)
 */
export function buildOwnerActionQueue(
  payload: OwnerHomePayload,
  opts?: { missingRecoveryEmail?: boolean },
): ActionQueueCard[] {
  const cards: ActionQueueCard[] = [];

  // 1. Open Alerts (highest priority)
  for (const alert of payload.alerts) {
    const timeLabel = new Date(alert.created_at).toLocaleTimeString("en-IN", {
      hour: "numeric",
      minute: "2-digit",
    });
    cards.push({
      id: `alert-${alert.id}`,
      kind: "alert",
      eyebrow:
        alert.severity === "crimson"
          ? `ALERT · ${alert.alert_type.replaceAll("_", " ").toUpperCase()}`
          : `NOTICE · ${alert.alert_type.replaceAll("_", " ").toUpperCase()}`,
      title:
        alert.alert_type === "unregistered_qr_activity"
          ? alert.room_label
            ? `Unregistered QR · RM ${alert.room_label}`
            : "Unregistered QR activity"
          : alert.alert_type === "below_floor_tariff"
            ? "Below floor tariff"
            : alert.alert_type === "short_stay_under_8h"
              ? "Short stay (<8h) checkout"
              : alert.alert_type === "unresolved_overstay"
                ? "Unresolved overstay"
                : alert.alert_type.replaceAll("_", " "),
      body:
        alert.action_count > 1
          ? `${alert.summary} (${alert.action_count}× events)`
          : alert.summary,
      ctaLabel: "REVIEW & RESOLVE →",
      alertId: alert.id,
      roomLabel: alert.room_label,
      actionCount: alert.action_count,
      timestamp: timeLabel,
    });
  }

  // 2. Onboarding Setup Nudges (auto-disappear once completed)
  if (payload.setup_counts.menu_items_count === 0) {
    cards.push({
      id: "setup-menu",
      kind: "setup",
      eyebrow: "SETUP · 60 SECONDS",
      title: "Add Kitchen Menu",
      body: "Publish the 72-item hill-station starter catalog or snap your paper menu photo.",
      ctaLabel: "Build Menu →",
      ctaRoute: "/(owner)/menu",
    });
  }

  if (payload.setup_counts.non_owner_staff_count === 0) {
    cards.push({
      id: "setup-staff",
      kind: "setup",
      eyebrow: "SETUP · TEAM ACCESS",
      title: "Add Your Staff",
      body: "Invite Front Desk or Kitchen staff and issue a 6-digit pairing code + 4-digit PIN.",
      ctaLabel: "Add Staff →",
      ctaRoute: "/(owner)/settings/staff",
    });
  }

  // 3. Upcoming Bookings
  for (const booking of payload.upcoming_bookings) {
    cards.push({
      id: `upcoming-${booking.id}`,
      kind: "upcoming",
      eyebrow: "UPCOMING ARRIVAL",
      title: booking.guest_name,
      body: `Check-in ${booking.check_in_date}${booking.expected_arrival_time ? ` at ${booking.expected_arrival_time}` : ""} · Advance ₹${booking.advance_paid}`,
      ctaLabel: "Open Log →",
      ctaRoute: "/(owner)/log",
    });
  }

  // 4. Calm All Clear fallback
  if (cards.length === 0) {
    cards.push({
      id: "all-clear",
      kind: "all_clear",
      eyebrow: "LIVE MONITOR · OK",
      title: "All clear right now",
      body: `${payload.snapshot.occupied_rooms}/${payload.snapshot.total_rooms} rooms occupied · No open alerts or pending setup actions.`,
      ctaLabel: "View Menu →",
      ctaRoute: "/(owner)/menu",
    });
  }

  // 5. Skipped recovery email reminder ALWAYS placed at the very end of all cards
  if (opts?.missingRecoveryEmail) {
    cards.push({
      id: "reminder-recovery-email",
      kind: "setup",
      eyebrow: "ACCOUNT RECOVERY · RECOMMENDED",
      title: "Add Your Email ID",
      body: "Protect your hotel access in case you lose your SIM card. Takes 15 seconds.",
      ctaLabel: "Add Email ID →",
      ctaRoute: "/(auth)/recovery-setup",
    });
  }

  return cards;
}
