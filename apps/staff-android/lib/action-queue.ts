import type { OwnerHomePayload } from "@sarai/shared";
import { translateStaffKey, type StaffI18nKey } from "./i18n-dict";

export type ActionQueueTranslate = (
  key: StaffI18nKey,
  vars?: Record<string, string | number>,
) => string;

const defaultT: ActionQueueTranslate = (key, vars) =>
  translateStaffKey("en", key, vars);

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
  opts?: { missingRecoveryEmail?: boolean; t?: ActionQueueTranslate },
): ActionQueueCard[] {
  const t = opts?.t ?? defaultT;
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
          ? `${t("queue.alertEyebrow")} · ${alert.alert_type.replaceAll("_", " ").toUpperCase()}`
          : `${t("queue.noticeEyebrow")} · ${alert.alert_type.replaceAll("_", " ").toUpperCase()}`,
      title:
        alert.alert_type === "unregistered_qr_activity"
          ? alert.room_label
            ? t("queue.unregisteredQrRoom", { room: alert.room_label })
            : t("queue.unregisteredQr")
          : alert.alert_type === "below_floor_tariff"
            ? t("queue.belowFloor")
            : alert.alert_type === "short_stay_under_8h"
              ? t("queue.shortStay")
              : alert.alert_type === "unresolved_overstay"
                ? t("queue.overstay")
                : alert.alert_type.replaceAll("_", " "),
      body:
        alert.action_count > 1
          ? `${alert.summary} (${alert.action_count}×)`
          : alert.summary,
      ctaLabel: t("queue.reviewResolve"),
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
      eyebrow: t("queue.setupMenuEyebrow"),
      title: t("queue.setupMenuTitle"),
      body: t("queue.setupMenuBody"),
      ctaLabel: t("queue.setupMenuCta"),
      ctaRoute: "/(owner)/menu",
    });
  }

  if (payload.setup_counts.non_owner_staff_count === 0) {
    cards.push({
      id: "setup-staff",
      kind: "setup",
      eyebrow: t("queue.setupStaffEyebrow"),
      title: t("queue.setupStaffTitle"),
      body: t("queue.setupStaffBody"),
      ctaLabel: t("queue.setupStaffCta"),
      ctaRoute: "/(owner)/settings/staff",
    });
  }

  // 3. Upcoming Bookings
  for (const booking of payload.upcoming_bookings) {
    cards.push({
      id: `upcoming-${booking.id}`,
      kind: "upcoming",
      eyebrow: t("queue.upcomingEyebrow"),
      title: booking.guest_name,
      body: t("queue.upcomingBody", {
        date: booking.check_in_date,
        time: booking.expected_arrival_time ? ` · ${booking.expected_arrival_time}` : "",
        adv: booking.advance_paid,
      }),
      ctaLabel: t("queue.openRecordsCta"),
      ctaRoute: "/(owner)/log",
    });
  }

  // 4. Calm All Clear fallback
  if (cards.length === 0) {
    cards.push({
      id: "all-clear",
      kind: "all_clear",
      eyebrow: t("queue.allClearEyebrow"),
      title: t("queue.allClearTitle"),
      body: t("queue.allClearBody", {
        occ: payload.snapshot.occupied_rooms,
        total: payload.snapshot.total_rooms,
      }),
      ctaLabel: t("queue.viewMenuCta"),
      ctaRoute: "/(owner)/menu",
    });
  }

  // 5. Skipped recovery email reminder ALWAYS placed at the very end of all cards
  if (opts?.missingRecoveryEmail) {
    cards.push({
      id: "reminder-recovery-email",
      kind: "setup",
      eyebrow: t("queue.emailEyebrow"),
      title: t("queue.emailTitle"),
      body: t("queue.emailBody"),
      ctaLabel: t("queue.emailCta"),
      ctaRoute: "/(auth)/recovery-setup",
    });
  }

  return cards;
}
