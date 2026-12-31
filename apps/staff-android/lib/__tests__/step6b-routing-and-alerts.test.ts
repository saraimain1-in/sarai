import { describe, expect, it } from "vitest";
import { buildOwnerActionQueue } from "../action-queue";
import {
  shouldRingOwnerLiveOrder,
  shouldRingOwnerTripwire,
  shouldRingStaffLiveOrder,
} from "../alert-gating";
import { resolvePostAuthRoute } from "../routing";

describe("Step 6B unified hub routing, skipped email card & alert gating", () => {
  it("routes all authenticated users to /portfolio-hub unless an explicit membership is selected", () => {
    expect(
      resolvePostAuthRoute({
        hasSession: true,
        recoverySetupCompleted: true,
        ownerMemberships: [],
        staffMemberships: [],
        activeHotelId: null,
      }),
    ).toBe("/portfolio-hub");

    expect(
      resolvePostAuthRoute({
        hasSession: true,
        recoverySetupCompleted: true,
        ownerMemberships: [
          {
            membership_id: "m1",
            hotel_id: "h1",
            hotel_name: "Hotel Midway",
            city: "Dhanaulti",
            active_season: "off_season",
            occupied_rooms: 1,
            total_rooms: 10,
            open_alerts_count: 0,
          },
        ],
        staffMemberships: [
          {
            membership_id: "m2",
            hotel_id: "h2",
            hotel_name: "Pine View",
            role: "kitchen",
          },
        ],
        activeHotelId: null,
        activeSelection: null,
      }),
    ).toBe("/portfolio-hub");

    expect(
      resolvePostAuthRoute({
        hasSession: true,
        recoverySetupCompleted: true,
        ownerMemberships: [],
        staffMemberships: [
          {
            membership_id: "m2",
            hotel_id: "h2",
            hotel_name: "Pine View",
            role: "kitchen",
          },
        ],
        activeHotelId: null,
        activeSelection: { membership_id: "m2", hotel_id: "h2", role: "kitchen" },
      }),
    ).toBe("/(kitchen)/kds");
  });

  it("evaluates owner/staff mute and alert_scope gating cleanly", () => {
    // v2 rule: Tier 3 owner audit flags never hijack phone with a full-screen siren
    expect(shouldRingOwnerTripwire({ muted: false, crimsonAlarm: true })).toBe(false);
    expect(shouldRingOwnerTripwire({ muted: true, crimsonAlarm: true })).toBe(false);

    expect(
      shouldRingOwnerLiveOrder({
        muted: false,
        alertScope: "owner_only",
        acceptingLiveOrders: true,
      }),
    ).toBe(false);
    expect(
      shouldRingOwnerLiveOrder({
        muted: false,
        alertScope: "all_alerts",
        acceptingLiveOrders: true,
      }),
    ).toBe(true);
    expect(
      shouldRingOwnerLiveOrder({
        muted: true,
        alertScope: "all_alerts",
        acceptingLiveOrders: true,
      }),
    ).toBe(false);

    expect(shouldRingStaffLiveOrder({ muted: false, acceptingLiveOrders: true })).toBe(true);
    expect(shouldRingStaffLiveOrder({ muted: true, acceptingLiveOrders: true })).toBe(false);
  });

  it("places Add Your Email ID reminder at the very end when recovery email is skipped", () => {
    const basePayload = {
      role: "owner" as const,
      hotel_id: "11111111-1111-4111-8111-111111111111",
      checkin_short_code: null,
      reception_phone: null,
      accepting_live_orders: true,
      active_season: "off_season" as const,
      snapshot: {
        logged_revenue_today: 0,
        occupied_rooms: 0,
        total_rooms: 10,
        active_kitchen_orders: 0,
        active_room_service_orders: 0,
      },
      setup_counts: {
        menu_items_count: 10,
        non_owner_staff_count: 1,
      },
      alerts: [],
      base_prep_minutes: 20,
      kitchen_delay_minutes: 0,
      kitchen_delay_expires_at: null,
      upcoming_bookings: [],
      rooms: [],
      pending_checkins: [],
      sponsor_card: null,
    };

    const withReminder = buildOwnerActionQueue(basePayload, {
      missingRecoveryEmail: true,
    });
    expect(withReminder[withReminder.length - 1]?.id).toBe("reminder-recovery-email");
    expect(withReminder[withReminder.length - 1]?.ctaRoute).toBe("/(auth)/recovery-setup");

    const withoutReminder = buildOwnerActionQueue(basePayload, {
      missingRecoveryEmail: false,
    });
    expect(withoutReminder.some((c) => c.id === "reminder-recovery-email")).toBe(false);
  });
});
