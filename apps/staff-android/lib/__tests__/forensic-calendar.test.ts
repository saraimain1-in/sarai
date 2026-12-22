import { describe, expect, it } from "vitest";
import type { ForensicCalendarDay } from "@sarai/shared";
import {
  buildMonthCalendarGrid,
  formatFinancialDiffChips,
  formatGapLabel,
  formatMonthTitle,
  getAlertTypeMeta,
  getNextAlertDate,
  shiftMonthIso,
} from "../forensic-calendar";

describe("Forensic Calendar helpers", () => {
  it("builds Monday-first month grid with status dots and cycles alert days", () => {
    const daysByDate: Record<string, ForensicCalendarDay> = {
      "2026-12-03": {
        date: "2026-12-03",
        critical_count: 1,
        override_count: 0,
        clean_activity_count: 2,
        occupied_stays_count: 2,
        orders_count: 3,
        day_status: "critical",
      },
      "2026-12-10": {
        date: "2026-12-10",
        critical_count: 0,
        override_count: 1,
        clean_activity_count: 1,
        occupied_stays_count: 1,
        orders_count: 0,
        day_status: "override",
      },
    };

    const grid = buildMonthCalendarGrid("2026-12-01", daysByDate);
    expect(grid.length % 7).toBe(0);
    // Dec 1, 2026 is a Tuesday -> 1 leading blank (Monday)
    expect(grid[0]?.date).toBeNull();
    expect(grid[1]?.date).toBe("2026-12-01");
    expect(grid.find((c) => c.date === "2026-12-03")?.status).toBe("critical");
    expect(grid.find((c) => c.date === "2026-12-10")?.status).toBe("override");

    expect(shiftMonthIso("2026-12-01", 1)).toBe("2027-01-01");
    expect(shiftMonthIso("2026-01-01", -1)).toBe("2025-12-01");
    expect(formatMonthTitle("2026-12-01").toLowerCase()).toContain("december");

    const dates = ["2026-12-10", "2026-12-03"];
    expect(getNextAlertDate(dates, "")).toBe("2026-12-10");
    expect(getNextAlertDate(dates, "2026-12-10")).toBe("2026-12-03");
    expect(getNextAlertDate(dates, "2026-12-03")).toBe("2026-12-10");
    expect(getNextAlertDate([], "2026-12-03")).toBeNull();
  });

  it("formats backfill gap badges, financial diffs, and alert type metadata", () => {
    expect(formatGapLabel(false, 2)).toBeNull();
    expect(formatGapLabel(true, 18.4)).toBe("BACKFILLED (+18M GAP)");

    const chips = formatFinancialDiffChips({
      old_tariff: 2500,
      new_tariff: 2000,
      old_advance: 1000,
      new_advance: 500,
      floor_rate: 2200,
      reason: "Discount approved",
    });
    expect(chips).toEqual([
      "Tariff: ₹2,500 → ₹2,000",
      "Advance: ₹1,000 → ₹500",
      "Floor: ₹2,200",
      "Reason: Discount approved",
    ]);

    expect(getAlertTypeMeta("short_stay_under_8h").title).toBe("Short Stay Checkout (<8h)");
    expect(getAlertTypeMeta("zero_scan_room_streak").title).toBe("Zero-Scan Room Streak");
  });
});
