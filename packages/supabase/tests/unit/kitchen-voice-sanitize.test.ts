import { describe, expect, it } from "vitest";
import { kitchenVoiceParseResponseSchema } from "@sarai/shared";
import { sanitizeVoiceActions } from "../../supabase/functions/kitchen-voice-parse/sanitize";

describe("kitchen-voice-parse sanitizeVoiceActions", () => {
  const catBreakfast = "11111111-1111-4111-8111-111111111111";
  const itemChai = "22222222-2222-4222-8222-222222222222";
  const itemDal = "33333333-3333-4333-8333-333333333333";
  const unknownItem = "99999999-9999-4999-8999-999999999999";

  const validCats = new Set([catBreakfast]);
  const validItems = new Set([itemChai, itemDal]);

  it("strips extra/null flat-schema fields so output passes strict kitchenVoiceParseResponseSchema", () => {
    const rawFromGemini = [
      {
        kind: "category_override",
        category_id: catBreakfast,
        label: "Breakfast OFF today",
        override_status: "closed_today",
        menu_item_id: null,
        ingredient_tag: null,
        is_available: null,
        off_duration: null,
        stock_remaining: null,
        duration_minutes: null,
        effective_at_iso: "2026-12-26T14:30:00.000Z",
        reason: "Dinner time",
      },
      {
        kind: "item_availability",
        menu_item_id: itemChai,
        label: "Chai ON at 8:30",
        is_available: true,
        off_duration: null,
        off_until_iso: "",
        effective_at_iso: "2026-12-26T15:00:00.000Z",
        category_id: null,
        extra_hallucinated_key: "drop-me",
      },
      {
        kind: "item_stock",
        menu_item_id: itemDal,
        label: "Dal Makhani: 2 left",
        stock_remaining: 2,
        off_duration: null,
      },
      {
        kind: "item_availability",
        menu_item_id: unknownItem,
        label: "Should be filtered out",
        is_available: false,
      },
      {
        kind: "kitchen_delay",
        label: "Busy Delay +30 min",
        delay_minutes: 30,
        duration_minutes: null,
      },
      {
        kind: "ingredient_toggle",
        ingredient_tag: "  Mutton ",
        label: "All Mutton OFF",
        is_available: false,
        off_duration: "today",
        menu_item_id: null,
      },
      {
        kind: "announcement",
        label: "Dinner in Dining Hall",
        message: "Hot dinner is ready in the dining hall.",
        duration_minutes: 120,
      },
    ];

    const sanitized = sanitizeVoiceActions(rawFromGemini, validCats, validItems);
    expect(sanitized).toHaveLength(6);

    const parsed = kitchenVoiceParseResponseSchema.parse({
      transcript: "test",
      summary: "6 updates ready",
      actions: sanitized,
      source: "gemini",
    });
    expect(parsed.actions).toHaveLength(6);
    expect(parsed.actions[4]).toMatchObject({
      kind: "ingredient_toggle",
      ingredient_tag: "mutton",
      off_duration: "today",
    });
  });

  it("drops malformed or invalid enum actions cleanly", () => {
    const raw = [
      { kind: "board_mode", label: "Bad", kitchen_board_mode: "invalid" },
      { kind: "item_stock", label: "Missing stock", menu_item_id: itemDal },
      { kind: "category_override", label: "Bad status", category_id: catBreakfast, override_status: "nope" },
      { kind: "announcement", label: "Empty msg", message: "   " },
      null,
    ];
    expect(sanitizeVoiceActions(raw, validCats, validItems)).toEqual([]);
  });

  it("supports clearing stock limits and clearing active announcements", () => {
    const raw = [
      {
        kind: "item_stock",
        menu_item_id: itemDal,
        label: "Dal Makhani → Unlimited",
        stock_remaining: null,
        clear_stock_limit: true,
      },
      {
        kind: "announcement",
        label: "Clear guest banner",
        clear: true,
        message: null,
      },
    ];
    const sanitized = sanitizeVoiceActions(raw, validCats, validItems);
    const parsed = kitchenVoiceParseResponseSchema.parse({
      transcript: "limit aur banner hatao",
      summary: "2 updates ready",
      actions: sanitized,
      conversation_state: "confirm",
      reply_text: "Dal Makhani unlimited aur banner hata doon?",
    });
    expect(parsed.actions).toEqual([
      {
        kind: "item_stock",
        menu_item_id: itemDal,
        label: "Dal Makhani → Unlimited",
        stock_remaining: null,
      },
      {
        kind: "announcement",
        label: "Clear guest banner",
        clear: true,
      },
    ]);
  });
});
