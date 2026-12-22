import { describe, expect, it } from "vitest";
import {
  clearCachedGuestSession,
  computeNudgeCountdown,
  formatInr,
  formatMorningSlotLabel,
  formatOrderNote,
  normalizeGuestPhoneClient,
  readCachedGuestSession,
  splitCartByDepartment,
  writeCachedGuestSession,
  type GuestMenuItemDto,
} from "../guest-session";

function createMemoryStorage() {
  const data = new Map<string, string>();
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => {
      data.set(key, value);
    },
    removeItem: (key: string) => {
      data.delete(key);
    },
  };
}

describe("guest-session pure helpers", () => {
  it("normalizes valid Indian mobile numbers and rejects invalid ones", () => {
    expect(normalizeGuestPhoneClient("9876543210")).toBe("+919876543210");
    expect(normalizeGuestPhoneClient("+91 98765-43210")).toBe("+919876543210");
    expect(normalizeGuestPhoneClient("09876543210")).toBe("+919876543210");
    expect(normalizeGuestPhoneClient("1234567890")).toBeNull();
    expect(normalizeGuestPhoneClient("98765")).toBeNull();
  });

  it("invalidates cached session automatically when qr_session_version mismatches", () => {
    const store = createMemoryStorage();
    writeCachedGuestSession(
      "MDW101",
      {
        qrSessionVersion: 1,
        guestName: "Aarav",
        guestPhoneE164: "+919876543210",
        marketingOptIn: false,
        wifiPassword: "secret",
        trackedOrderIds: ["ord-1"],
      },
      store,
    );

    expect(readCachedGuestSession("MDW101", 1, store)?.guestName).toBe("Aarav");
    expect(readCachedGuestSession("MDW101", 2, store)).toBeNull();
    // Stale entry removed
    expect(readCachedGuestSession("MDW101", 1, store)).toBeNull();

    writeCachedGuestSession(
      "MDW101",
      {
        qrSessionVersion: 2,
        guestName: "Riya",
        guestPhoneE164: "+919876543211",
        marketingOptIn: true,
        trackedOrderIds: [],
      },
      store,
    );
    clearCachedGuestSession("MDW101", store);
    expect(readCachedGuestSession("MDW101", 2, store)).toBeNull();
  });

  it("splits mixed carts into kitchen vs room_service and skips out-of-stock items", () => {
    const items: Record<string, GuestMenuItemDto> = {
      chai: {
        id: "chai",
        category_id: "cat1",
        name: "Masala Chai",
        description: null,
        price: 40,
        dietary: "veg",
        department: "kitchen",
        is_available: true,
        is_morning_preorder_eligible: true,
      },
      quilt: {
        id: "quilt",
        category_id: "cat2",
        name: "Extra Quilt",
        description: null,
        price: 0,
        dietary: "veg",
        department: "room_service",
        is_available: true,
        is_morning_preorder_eligible: false,
      },
      oos: {
        id: "oos",
        category_id: "cat1",
        name: "Sold Out",
        description: null,
        price: 200,
        dietary: "veg",
        department: "kitchen",
        is_available: false,
        is_morning_preorder_eligible: false,
      },
    };

    const result = splitCartByDepartment({ chai: 2, quilt: 1, oos: 3 }, items);
    expect(result.kitchen.length).toBe(1);
    expect(result.roomService.length).toBe(1);
    expect(result.totalCount).toBe(3);
    expect(result.totalAmount).toBe(80);
  });

  it("formats customization notes, morning slots, INR amounts, and 20-min nudge countdowns", () => {
    expect(formatOrderNote(["Less spicy", "Extra hot", "Less spicy"], " serve quickly ")).toBe(
      "Less spicy · Extra hot · serve quickly",
    );
    expect(formatOrderNote([], "   ")).toBeUndefined();
    expect(formatMorningSlotLabel("07:30-08:00")).toBe("7:30 AM – 8:00 AM");
    expect(formatMorningSlotLabel("09:00-09:30")).toBe("9:00 AM – 9:30 AM");
    expect(formatInr(1250)).toBe("₹1,250");

    const now = Date.parse("2026-12-22T12:00:00.000Z");
    const early = computeNudgeCountdown("2026-12-22T11:50:00.000Z", null, now);
    expect(early.eligible).toBe(false);
    expect(early.minutesUntilEligible).toBe(10);

    const eligible = computeNudgeCountdown("2026-12-22T11:35:00.000Z", null, now);
    expect(eligible.eligible).toBe(true);
    expect(eligible.elapsedMinutes).toBe(25);

    const cooldown = computeNudgeCountdown(
      "2026-12-22T11:30:00.000Z",
      "2026-12-22T11:56:00.000Z",
      now,
    );
    expect(cooldown.eligible).toBe(false);
    expect(cooldown.inCooldown).toBe(true);
    expect(cooldown.minutesUntilNextNudge).toBe(6);
  });
});
