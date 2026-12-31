import { describe, expect, it } from "vitest";
import {
  evaluateShortCollectionRule,
  getSaraiV2Fonts,
  resolveAlertDotTransition,
} from "@sarai/shared";
import { evaluateAlertDelivery, shouldRingOwnerTripwire } from "../alert-gating";

describe("v2 foundations: short-collection hybrid rule", () => {
  it("returns none when paid amount covers or exceeds balance due", () => {
    expect(evaluateShortCollectionRule(1860, 1860)).toEqual({
      gap: 0,
      pct: 0,
      tier: "none",
      severity: null,
      notifyOwner: false,
    });
    expect(evaluateShortCollectionRule(1860, 2000).tier).toBe("none");
  });

  it("silently logs tiny round-offs (<5% AND <₹200)", () => {
    const r = evaluateShortCollectionRule(3260, 3250);
    expect(r.gap).toBe(10);
    expect(r.tier).toBe("silent_log");
    expect(r.severity).toBe("info");
    expect(r.notifyOwner).toBe(false);
  });

  it("flags ₹90 missing on ₹300 bill (30%) as red_flag", () => {
    const r = evaluateShortCollectionRule(300, 210);
    expect(r.gap).toBe(90);
    expect(r.pct).toBe(30);
    expect(r.tier).toBe("red_flag");
    expect(r.severity).toBe("crimson");
    expect(r.notifyOwner).toBe(true);
  });

  it("flags 5% gap (₹50 on ₹1,000) as yellow_flag", () => {
    const r = evaluateShortCollectionRule(1000, 950);
    expect(r.gap).toBe(50);
    expect(r.pct).toBe(5);
    expect(r.tier).toBe("yellow_flag");
    expect(r.severity).toBe("amber");
    expect(r.notifyOwner).toBe(true);
  });

  it("flags ₹200 gap on ₹10,000 (2%) as yellow_flag via rupee cap", () => {
    const r = evaluateShortCollectionRule(10000, 9800);
    expect(r.gap).toBe(200);
    expect(r.pct).toBe(2);
    expect(r.tier).toBe("yellow_flag");
    expect(r.notifyOwner).toBe(true);
  });

  it("flags ₹500 gap on ₹10,000 (5%) as red_flag via rupee cap", () => {
    const r = evaluateShortCollectionRule(10000, 9500);
    expect(r.gap).toBe(500);
    expect(r.pct).toBe(5);
    expect(r.tier).toBe("red_flag");
    expect(r.severity).toBe("crimson");
    expect(r.notifyOwner).toBe(true);
  });
});

describe("v2 foundations: 3-tier alert delivery rules", () => {
  it("rings full-screen for Tier 1 live actions when away from Home/Orders (default ON for owner)", () => {
    expect(
      evaluateAlertDelivery({
        eventType: "new_order",
        role: "owner",
        muted: false,
        fullscreenRingEnabled: true,
        isOnHomeOrOrders: false,
        acceptingLiveOrders: true,
      }),
    ).toBe("fullscreen_ring");

    expect(
      evaluateAlertDelivery({
        eventType: "self_checkin_submitted",
        role: "front_desk",
        muted: false,
        fullscreenRingEnabled: true,
        isOnHomeOrOrders: false,
      }),
    ).toBe("fullscreen_ring");
  });

  it("suppresses Tier 1 to foreground chime when already on Home or Orders", () => {
    expect(
      evaluateAlertDelivery({
        eventType: "new_order",
        role: "front_desk",
        muted: false,
        fullscreenRingEnabled: true,
        isOnHomeOrOrders: true,
        acceptingLiveOrders: true,
      }),
    ).toBe("foreground_chime");

    expect(
      evaluateAlertDelivery({
        eventType: "call_waiter",
        role: "owner",
        muted: false,
        fullscreenRingEnabled: true,
        isOnHomeOrOrders: true,
      }),
    ).toBe("foreground_chime");
  });

  it("downgrades Tier 1 to push_only when user disables Full-Screen Ring or mutes", () => {
    expect(
      evaluateAlertDelivery({
        eventType: "new_order",
        role: "owner",
        muted: false,
        fullscreenRingEnabled: false,
        isOnHomeOrOrders: false,
        acceptingLiveOrders: true,
      }),
    ).toBe("push_only");

    expect(
      evaluateAlertDelivery({
        eventType: "self_checkin_submitted",
        role: "owner",
        muted: true,
        fullscreenRingEnabled: true,
        isOnHomeOrOrders: false,
      }),
    ).toBe("push_only");
  });

  it("NEVER rings full-screen for Tier 2 checkout overdue or Tier 3 Owner audit flags", () => {
    for (const eventType of [
      "checkout_overdue",
      "vacant_grace_nudge",
      "booking_arriving",
      "order_ready",
    ]) {
      expect(
        evaluateAlertDelivery({
          eventType,
          role: "front_desk",
          muted: false,
          fullscreenRingEnabled: true,
          isOnHomeOrOrders: false,
        }),
      ).toBe("push_only");
    }

    for (const eventType of [
      "unregistered_qr_activity",
      "overstay_or_resold_room",
      "unresolved_overstay",
      "below_floor_tariff",
      "short_collected_bill",
    ]) {
      expect(
        evaluateAlertDelivery({
          eventType,
          role: "owner",
          muted: false,
          fullscreenRingEnabled: true,
          isOnHomeOrOrders: false,
        }),
      ).toBe("push_only");
      expect(
        evaluateAlertDelivery({
          eventType,
          role: "front_desk",
          muted: false,
          fullscreenRingEnabled: true,
          isOnHomeOrOrders: false,
        }),
      ).toBe("silent_log");
    }

    expect(shouldRingOwnerTripwire({ muted: false, crimsonAlarm: true })).toBe(false);
  });
});

describe("v2 foundations: 3-dot alert resolution progression", () => {
  it("renders 🔴 Open, 🔴 → 🟡 Review Later, and 🔴 → 🟢 Resolved", () => {
    expect(resolveAlertDotTransition("open", "crimson")).toEqual({
      state: "open",
      currentDot: "red",
      fromDot: null,
      label: "Open",
      showTransition: false,
    });

    expect(resolveAlertDotTransition("review_later", "crimson")).toEqual({
      state: "review_later",
      currentDot: "yellow",
      fromDot: "red",
      label: "Review Later",
      showTransition: true,
    });

    expect(resolveAlertDotTransition("acknowledged", "crimson")).toEqual({
      state: "resolved",
      currentDot: "green",
      fromDot: "red",
      label: "Resolved",
      showTransition: true,
    });

    expect(resolveAlertDotTransition("false_alarm_whitelisted", "amber")).toEqual({
      state: "resolved",
      currentDot: "green",
      fromDot: "yellow",
      label: "Whitelisted",
      showTransition: true,
    });
  });
});

describe("v2 foundations: English & Hindi font weights", () => {
  it("returns distinct Noto Sans Devanagari weight names for Hindi and Plus Jakarta Sans for English", () => {
    const en = getSaraiV2Fonts("en");
    const hi = getSaraiV2Fonts("hi");

    expect(en.regular).toBe("PlusJakartaSans_400Regular");
    expect(en.bold).toBe("PlusJakartaSans_700Bold");
    expect(en.extrabold).toBe("PlusJakartaSans_800ExtraBold");

    const hiValues = Object.values(hi);
    expect(hiValues).toHaveLength(5);
    expect(new Set(hiValues).size).toBe(5);
    for (const v of hiValues) {
      expect(v.startsWith("NotoSansDevanagari_")).toBe(true);
    }
    expect(hi.regular).not.toBe(hi.bold);
  });
});
