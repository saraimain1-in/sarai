import { describe, expect, it, vi } from "vitest";
import type { KitchenMenuBoardPayload } from "@sarai/shared";

vi.mock("../supabase", () => ({ supabase: {} }));

import {
  normalizeRecordedMimeType,
  parseLocalKitchenVoiceText,
} from "../kitchen-voice";
import { formatOrderSpeechText } from "../kitchen-speech";

const SAMPLE_BOARD: Pick<
  KitchenMenuBoardPayload,
  "categories" | "items" | "dynamic_ingredient_chips"
> = {
  categories: [
    {
      id: "11111111-1111-4111-8111-111111111101",
      name: "Breakfast",
      sort_order: 1,
      available_from_time: "07:00",
      available_to_time: "11:00",
      peak_season_only: false,
      override_status: "normal",
      override_until: null,
      override_reason: null,
      override_updated_by_role: null,
      override_updated_at: null,
      effective_status: "open",
    },
    {
      id: "11111111-1111-4111-8111-111111111102",
      name: "Tandoori",
      sort_order: 2,
      available_from_time: null,
      available_to_time: null,
      peak_season_only: false,
      override_status: "normal",
      override_until: null,
      override_reason: null,
      override_updated_by_role: null,
      override_updated_at: null,
      effective_status: "open",
    },
  ],
  items: [
    {
      id: "22222222-2222-4222-8222-222222222201",
      category_id: "11111111-1111-4111-8111-111111111101",
      category_name: "Breakfast",
      name: "Masala Chai",
      description: null,
      price: 40,
      dietary: "veg",
      department: "kitchen",
      is_available: true,
      off_until: null,
      stock_remaining: null,
      is_featured_fresh: false,
      is_core_always_on: true,
      is_morning_preorder_eligible: true,
      force_available_until: null,
      is_force_on_exception: false,
      is_effectively_available: true,
      hidden_reason: null,
      service_preference: "room_ok",
      pairing_role: "hot_drink",
      ingredient_tags: [],
    },
    {
      id: "22222222-2222-4222-8222-222222222202",
      category_id: null,
      category_name: "Mains",
      name: "Dal Makhani",
      description: null,
      price: 240,
      dietary: "veg",
      department: "kitchen",
      is_available: true,
      off_until: null,
      stock_remaining: null,
      is_featured_fresh: false,
      is_core_always_on: false,
      is_morning_preorder_eligible: false,
      force_available_until: null,
      is_force_on_exception: false,
      is_effectively_available: true,
      hidden_reason: null,
      service_preference: "dining_preferred",
      pairing_role: "curry_gravy",
      ingredient_tags: ["dal"],
    },
    {
      id: "22222222-2222-4222-8222-222222222203",
      category_id: null,
      category_name: "Mains",
      name: "Chicken Curry",
      description: null,
      price: 320,
      dietary: "non_veg",
      department: "kitchen",
      is_available: true,
      off_until: null,
      stock_remaining: null,
      is_featured_fresh: false,
      is_core_always_on: false,
      is_morning_preorder_eligible: false,
      force_available_until: null,
      is_force_on_exception: false,
      is_effectively_available: true,
      hidden_reason: null,
      service_preference: "dining_preferred",
      pairing_role: "curry_gravy",
      ingredient_tags: ["chicken"],
    },
  ],
  dynamic_ingredient_chips: [
    { tag: "mutton", count: 3, all_off: false },
    { tag: "chicken", count: 4, all_off: false },
  ],
};

describe("Kitchen Voice-IN fallback parser & Voice-OUT formatter", () => {
  const fixedNow = new Date("2026-12-26T12:00:00.000Z"); // 17:30 IST

  it("parses compound Hinglish daily brief (ingredient OFF + plate count + fresh push)", () => {
    const res = parseLocalKitchenVoiceText(
      "Aaj mutton nahi hai, chicken 2 plate bacha, dal makhni fresh bana hai",
      SAMPLE_BOARD,
      fixedNow,
    );
    expect(res.actions.length).toBe(3);
    expect(res.actions[0]).toMatchObject({
      kind: "ingredient_toggle",
      ingredient_tag: "mutton",
      is_available: false,
      off_duration: "today",
    });
    expect(res.actions[1]).toMatchObject({
      kind: "item_stock",
      menu_item_id: "22222222-2222-4222-8222-222222222203",
      stock_remaining: 2,
    });
    expect(res.actions[2]).toMatchObject({
      kind: "item_fresh",
      menu_item_id: "22222222-2222-4222-8222-222222222202",
      is_featured_fresh: true,
    });
  });

  it("parses long-term off-season category closure", () => {
    const res = parseLocalKitchenVoiceText(
      "Tandoori off-season ke liye band kar do",
      SAMPLE_BOARD,
      fixedNow,
    );
    expect(res.actions.length).toBe(1);
    expect(res.actions[0]).toMatchObject({
      kind: "category_override",
      category_id: "11111111-1111-4111-8111-111111111102",
      override_status: "closed_indefinite",
    });
  });

  it("parses timed sequential commands (8 baje breakfast band, 8:30 chai chalu)", () => {
    const res = parseLocalKitchenVoiceText(
      "8 baje breakfast band kar do, 8:30 pm chai chalu kar do",
      SAMPLE_BOARD,
      fixedNow,
    );
    expect(res.actions.length).toBe(2);
    expect(res.actions[0]).toMatchObject({
      kind: "category_override",
      category_id: "11111111-1111-4111-8111-111111111101",
      override_status: "closed_today",
    });
    expect(res.actions[1]).toMatchObject({
      kind: "item_availability",
      menu_item_id: "22222222-2222-4222-8222-222222222201",
      is_available: true,
    });
    const a0 = res.actions[0]!;
    const a1 = res.actions[1]!;
    const t0 = "effective_at_iso" in a0 ? a0.effective_at_iso : null;
    const t1 = "effective_at_iso" in a1 ? a1.effective_at_iso : null;
    expect(t0).toBeTruthy();
    expect(t1).toBeTruthy();
    expect(new Date(t1!).getTime()).toBeGreaterThan(new Date(t0!).getTime());
  });

  it("parses busy delay commands", () => {
    const res = parseLocalKitchenVoiceText("30 minute delay lagao", SAMPLE_BOARD, fixedNow);
    expect(res.actions[0]).toMatchObject({
      kind: "kitchen_delay",
      delay_minutes: 30,
    });
  });

  it("formats Hindi and English Voice-OUT KDS readouts with Dine-In arrival", () => {
    const order = {
      room_label: "102",
      dining_mode: "dine_in" as const,
      dine_in_arrival_minutes: 15,
      items: [
        { quantity: 2, name: "Masala Chai" },
        { quantity: 1, name: "Dal Makhani" },
      ],
    };
    expect(formatOrderSpeechText(order, "hi-IN")).toBe(
      "Kamra 102 — 2 Masala Chai, 1 Dal Makhani — Dining Hall mein 15 minute mein",
    );
    expect(formatOrderSpeechText(order, "en-IN")).toBe(
      "Room 102 — 2 Masala Chai, 1 Dal Makhani — Dine in, 15 minutes",
    );
  });

  it("normalizes browser and native recorded MIME types for kitchen-voice-parse", () => {
    expect(normalizeRecordedMimeType("audio/webm;codecs=opus", "web")).toBe("audio/webm");
    expect(normalizeRecordedMimeType("video/webm", "web")).toBe("audio/webm");
    expect(normalizeRecordedMimeType("audio/mp4; codecs=mp4a.40.2", "web")).toBe("audio/mp4");
    expect(normalizeRecordedMimeType("audio/x-m4a", "android")).toBe("audio/m4a");
    expect(normalizeRecordedMimeType("", "web")).toBe("audio/webm");
    expect(normalizeRecordedMimeType(null, "android")).toBe("audio/m4a");
    expect(normalizeRecordedMimeType("application/octet-stream", "web")).toBe("audio/webm");
  });
});
