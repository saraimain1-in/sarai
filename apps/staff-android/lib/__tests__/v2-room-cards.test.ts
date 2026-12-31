import { describe, expect, it } from "vitest";
import { classifyRoomCard } from "../room-card";

describe("v2 RoomCardGrid 4-status classification", () => {
  const nowMs = new Date("2026-12-31T10:00:00.000Z").getTime();

  it("classifies vacant rooms with active floor rate", () => {
    const c = classifyRoomCard(
      {
        id: "r1",
        label: "101",
        status: "vacant",
        active_floor_rate: 1400,
        active_guest_name: null,
        pending_orders_count: 0,
        oldest_pending_order_at: null,
      },
      nowMs,
      "en",
    );
    expect(c.category).toBe("vacant");
    expect(c.badge).toBe("Vacant");
    expect(c.line1).toBe("Ready to check-in");
    expect(c.line2).toBe("₹1,400 / night");
  });

  it("classifies occupied rooms with guest count and checkout date", () => {
    const c = classifyRoomCard(
      {
        id: "r2",
        label: "102",
        status: "occupied",
        active_guest_name: "Ananya Sharma",
        active_guest_count: 2,
        active_planned_checkout_date: "2026-12-27",
        pending_orders_count: 0,
        oldest_pending_order_at: null,
      },
      nowMs,
      "en",
    );
    expect(c.category).toBe("occupied");
    expect(c.line1).toBe("Ananya Sharma");
    expect(c.line2).toBe("2 Guests · Out 27 Dec");
  });

  it("classifies today-only booked rooms in purple with arrival time and advance", () => {
    const c = classifyRoomCard(
      {
        id: "r3",
        label: "103",
        status: "vacant",
        active_guest_name: null,
        today_booking: {
          id: "b1",
          guest_name: "Karan Verma",
          expected_arrival_time: "14:00",
          advance_paid: 500,
        },
        pending_orders_count: 0,
        oldest_pending_order_at: null,
      },
      nowMs,
      "en",
    );
    expect(c.category).toBe("booked");
    expect(c.tone).toBe("purple");
    expect(c.line1).toBe("Karan Verma");
    expect(c.line2).toBe("2:00 PM · Adv ₹500");
  });

  it("elevates occupied rooms with pending orders to amber Order status", () => {
    const c = classifyRoomCard(
      {
        id: "r4",
        label: "104",
        status: "occupied",
        active_guest_name: "Rohit Verma",
        active_guest_count: 2,
        pending_orders_count: 1,
        pending_order_preview: "2 Masala Chai",
        oldest_pending_order_at: new Date(nowMs - 3 * 60_000).toISOString(),
      },
      nowMs,
      "en",
    );
    expect(c.category).toBe("order");
    expect(c.tone).toBe("amber");
    expect(c.line1).toBe("Rohit Verma");
    expect(c.line2).toBe("2 Masala Chai · 3m");
  });
});
