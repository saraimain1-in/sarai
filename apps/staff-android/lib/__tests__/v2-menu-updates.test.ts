import { describe, expect, it } from "vitest";
import type { KitchenMenuBoardPayload } from "@sarai/shared";
import {
  computeOrderHistoryRange,
  extractActiveMenuUpdates,
  formatIstDateHeading,
  formatIstShortDateTime,
  formatIstTimeOnly,
  groupOrdersByIstDate,
  shiftIstDate,
} from "../menu-active-updates";

function makeBoard(overrides?: Partial<KitchenMenuBoardPayload>): KitchenMenuBoardPayload {
  return {
    hotel_kitchen_state: {
      hotel_id: "00000000-0000-0000-0000-000000000001",
      active_season: "off_season",
      accepting_live_orders: true,
      base_prep_minutes: 20,
      kitchen_delay_minutes: 0,
      kitchen_delay_expires_at: null,
      kitchen_board_mode: "full_menu",
      dining_hall_policy: "soft_nudge",
      room_service_tray_fee: 0,
      kitchen_announcement: null,
      kitchen_announcement_expires_at: null,
    },
    categories: [
      {
        id: "cat-tandoor",
        name: "Tandoor",
        sort_order: 1,
        available_from_time: null,
        available_to_time: null,
        override_status: "closed_indefinite",
        override_until: null,
        override_reason: "Off-season",
        override_updated_by_role: "owner",
        override_updated_at: null,
        peak_season_only: false,
        effective_status: "closed_long_term",
      },
      {
        id: "cat-mains",
        name: "Mains",
        sort_order: 2,
        available_from_time: null,
        available_to_time: null,
        override_status: "normal",
        override_until: null,
        override_reason: null,
        override_updated_by_role: null,
        override_updated_at: null,
        peak_season_only: false,
        effective_status: "open",
      },
      {
        id: "cat-room",
        name: "Room Amenities",
        sort_order: 3,
        available_from_time: null,
        available_to_time: null,
        override_status: "closed_today",
        override_until: null,
        override_reason: null,
        override_updated_by_role: "front_desk",
        override_updated_at: null,
        peak_season_only: false,
        effective_status: "closed_manual",
      },
    ],
    items: [
      {
        id: "item-1",
        category_id: "cat-mains",
        category_name: "Mains",
        description: null,
        department: "kitchen",
        name: "Paneer Tikka",
        price: 280,
        dietary: "veg",
        is_available: true,
        is_effectively_available: true,
        stock_remaining: null,
        is_featured_fresh: true,
        off_until: null,
        force_available_until: null,
        is_force_on_exception: false,
        hidden_reason: null,
        is_core_always_on: false,
        service_preference: "room_ok",
        pairing_role: "snack_starter",
        ingredient_tags: ["paneer"],
        is_morning_preorder_eligible: false,
      },
      {
        id: "item-2",
        category_id: "cat-mains",
        category_name: "Mains",
        description: null,
        department: "kitchen",
        name: "Tandoori Chicken",
        price: 420,
        dietary: "non_veg",
        is_available: true,
        is_effectively_available: true,
        stock_remaining: 2,
        is_featured_fresh: false,
        off_until: null,
        force_available_until: null,
        is_force_on_exception: false,
        hidden_reason: null,
        is_core_always_on: false,
        service_preference: "room_ok",
        pairing_role: "snack_starter",
        ingredient_tags: ["chicken"],
        is_morning_preorder_eligible: false,
      },
      {
        id: "item-3",
        category_id: "cat-tandoor",
        category_name: "Tandoor",
        description: null,
        department: "kitchen",
        name: "Mushroom Tikka",
        price: 260,
        dietary: "veg",
        is_available: false,
        is_effectively_available: false,
        stock_remaining: null,
        is_featured_fresh: false,
        off_until: "2027-01-01T22:30:00.000Z",
        force_available_until: null,
        is_force_on_exception: false,
        hidden_reason: "manual",
        is_core_always_on: false,
        service_preference: "room_ok",
        pairing_role: "snack_starter",
        ingredient_tags: ["mushroom"],
        is_morning_preorder_eligible: false,
      },
      {
        id: "item-4",
        category_id: "cat-room",
        category_name: "Room Amenities",
        description: null,
        department: "room_service",
        name: "Room Heater",
        price: 300,
        dietary: "veg",
        is_available: false,
        is_effectively_available: false,
        stock_remaining: null,
        is_featured_fresh: false,
        off_until: null,
        force_available_until: null,
        is_force_on_exception: false,
        hidden_reason: "manual",
        is_core_always_on: false,
        service_preference: "room_ok",
        pairing_role: "other",
        ingredient_tags: [],
        is_morning_preorder_eligible: false,
      },
    ],
    dynamic_ingredient_chips: [],
    scheduled_actions: [],
    ...overrides,
  };
}

describe("extractActiveMenuUpdates", () => {
  it("extracts category closures, item offs, limited stock, and fresh chips for kitchen", () => {
    const chips = extractActiveMenuUpdates(makeBoard(), "kitchen");
    expect(chips).toHaveLength(4);
    expect(chips.map((c) => [c.kind, c.label, c.detail, c.tone])).toEqual([
      ["category_off", "Tandoor", "Closed (season)", "red"],
      ["fresh", "Paneer Tikka", "Fresh", "green"],
      ["limited", "Tandoori Chicken", "2 left", "amber"],
      ["item_off", "Mushroom Tikka", "Off today", "red"],
    ]);
  });

  it("filters strictly by room_service department", () => {
    const chips = extractActiveMenuUpdates(makeBoard(), "room_service");
    expect(chips.map((c) => [c.kind, c.label, c.detail])).toEqual([
      ["category_off", "Room Amenities", "Closed today"],
      ["item_off", "Room Heater", "Off (manual)"],
    ]);
  });

  it("returns empty array when board is null", () => {
    expect(extractActiveMenuUpdates(null, "all")).toEqual([]);
  });
});

describe("computeOrderHistoryRange", () => {
  // 2026-12-31T20:00:00Z = 2027-01-01 01:30 IST
  const now = new Date("2026-12-31T20:00:00.000Z");

  it("computes today in IST even when UTC date is previous day", () => {
    expect(computeOrderHistoryRange("today", undefined, now)).toEqual({
      fromDate: "2027-01-01",
      toDate: "2027-01-01",
    });
  });

  it("computes yesterday and 7d ranges in IST", () => {
    expect(computeOrderHistoryRange("yesterday", undefined, now)).toEqual({
      fromDate: "2026-12-31",
      toDate: "2026-12-31",
    });
    expect(computeOrderHistoryRange("7d", undefined, now)).toEqual({
      fromDate: "2026-12-26",
      toDate: "2027-01-01",
    });
  });

  it("validates custom date and falls back to today", () => {
    expect(computeOrderHistoryRange("custom", "2026-12-25", now)).toEqual({
      fromDate: "2026-12-25",
      toDate: "2026-12-25",
    });
    expect(computeOrderHistoryRange("custom", "bad-date", now)).toEqual({
      fromDate: "2027-01-01",
      toDate: "2027-01-01",
    });
  });

  it("formats IST short datetime", () => {
    expect(formatIstShortDateTime("2026-12-31T08:30:00.000Z")).toBe("31 Dec, 2:00 PM");
  });

  it("shifts IST date strings across month and year boundaries", () => {
    expect(shiftIstDate("2027-01-01", -1)).toBe("2026-12-31");
    expect(shiftIstDate("2026-12-25", 7)).toBe("2027-01-01");
  });

  it("formats date headings with Today / Yesterday in English and Hindi", () => {
    expect(formatIstDateHeading("2027-01-01", "en", now)).toBe("Today · 1 Jan");
    expect(formatIstDateHeading("2026-12-31", "en", now)).toBe("Yesterday · 31 Dec");
    expect(formatIstDateHeading("2026-12-28", "en", now)).toBe("28 Dec 2026");
    expect(formatIstDateHeading("2027-01-01", "hi", now)).toBe("आज · 1 Jan");
    expect(formatIstDateHeading("2026-12-31", "hi", now)).toBe("कल · 31 Dec");
  });

  it("formats IST time only and groups orders newest-first by IST date", () => {
    expect(formatIstTimeOnly("2026-12-31T12:45:00.000Z")).toBe("6:15 PM");
    const grouped = groupOrdersByIstDate([
      { id: "a", created_at: "2026-12-30T10:00:00.000Z" },
      { id: "b", created_at: "2026-12-31T19:00:00.000Z" }, // 2027-01-01 00:30 IST
      { id: "c", created_at: "2026-12-31T10:00:00.000Z" }, // 2026-12-31 15:30 IST
      { id: "d", created_at: "2026-12-31T21:00:00.000Z" }, // 2027-01-01 02:30 IST
    ]);
    expect(grouped.map((g) => [g.date, g.orders.map((o) => o.id)])).toEqual([
      ["2027-01-01", ["d", "b"]],
      ["2026-12-31", ["c"]],
      ["2026-12-30", ["a"]],
    ]);
  });
});
