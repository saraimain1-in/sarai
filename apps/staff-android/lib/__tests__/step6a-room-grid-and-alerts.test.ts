import { describe, expect, it } from "vitest";
import { reconcileNewAlertIds } from "../alert-reconcile";
import {
  computeResponsiveRoomGrid,
  formatRoomPendingOrderBadge,
  formatRoomStatusDisplay,
} from "../room-presets";

describe("Step 6A responsive Flexbox room grid, pending order badges & alert reconciliation", () => {
  it("computes responsive column counts smoothly across phone, tablet & desktop widths", () => {
    expect(computeResponsiveRoomGrid(340).columns).toBe(3);
    expect(computeResponsiveRoomGrid(390).columns).toBe(3);
    expect(computeResponsiveRoomGrid(560).columns).toBe(4);
    expect(computeResponsiveRoomGrid(820).columns).toBe(5);
    expect(computeResponsiveRoomGrid(1200).columns).toBe(6);

    const g390 = computeResponsiveRoomGrid(390, 8);
    expect(g390.tileWidth * g390.columns + (g390.columns - 1) * 8).toBeLessThanOrEqual(390);
  });

  it("formats live pending order badges accurately until delivered", () => {
    const now = Date.parse("2026-12-23T10:00:00.000Z");
    expect(formatRoomPendingOrderBadge(0, null, now)).toBeNull();
    expect(
      formatRoomPendingOrderBadge(1, "2026-12-23T09:59:45.000Z", now),
    ).toBe("1 order (just now)");
    expect(
      formatRoomPendingOrderBadge(1, "2026-12-23T09:57:00.000Z", now),
    ).toBe("1 order (3m ago)");
    expect(
      formatRoomPendingOrderBadge(2, "2026-12-23T08:45:00.000Z", now),
    ).toBe("2 orders (1h 15m ago)");
    expect(formatRoomStatusDisplay("maintenance")).toBe("DO NOT BOOK");
  });

  it("reconciles missed alert/order IDs without ringing on initial launch", () => {
    const seen = new Set<string>();
    // Initial hydrate seeds seen without ringing
    expect(reconcileNewAlertIds(["a1", "a2"], seen, false)).toEqual([]);
    // Re-seeing existing IDs does not ring
    expect(reconcileNewAlertIds(["a1", "a2"], seen, true)).toEqual([]);
    // New ID discovered after hydrate fires exactly once
    expect(reconcileNewAlertIds(["a1", "a2", "a3"], seen, true)).toEqual(["a3"]);
    expect(reconcileNewAlertIds(["a1", "a2", "a3"], seen, true)).toEqual([]);
  });
});
