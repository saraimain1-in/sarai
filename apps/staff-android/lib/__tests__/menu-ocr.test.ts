import { describe, expect, it, vi } from "vitest";
import { ocrMenuResponseSchema, type OcrMenuItem } from "@sarai/shared";

vi.mock("../supabase", () => ({ supabase: {} }));

import { mergeOcrMenuItems } from "../menu-ocr";

describe("menu-ocr helpers", () => {
  it("deduplicates items across multiple scanned pages and keeps the latest non-zero price", () => {
    const page1: OcrMenuItem[] = [
      {
        category: "Snacks",
        department: "kitchen",
        name: "Cheese Maggi",
        price: 120,
        dietary: "veg",
        is_morning_preorder_eligible: false,
      },
      {
        category: "Hot Beverages",
        department: "kitchen",
        name: "Masala Chai",
        price: 0,
        dietary: "veg",
        is_morning_preorder_eligible: true,
      },
    ];

    const page2: OcrMenuItem[] = [
      {
        category: "snacks",
        department: "kitchen",
        name: "  cheese maggi ",
        price: 140,
        dietary: "veg",
        is_morning_preorder_eligible: false,
      },
      {
        category: "Hot Beverages",
        department: "kitchen",
        name: "Masala Chai",
        price: 40,
        dietary: "veg",
        is_morning_preorder_eligible: false,
      },
      {
        category: "Amenities",
        department: "room_service",
        name: "Room Heater",
        price: 300,
        dietary: "veg",
        is_morning_preorder_eligible: false,
      },
    ];

    const merged = mergeOcrMenuItems(page1, page2);
    expect(merged).toHaveLength(3);
    expect(merged[0]).toMatchObject({
      category: "Snacks",
      name: "Cheese Maggi",
      price: 140,
    });
    expect(merged[1]).toMatchObject({
      category: "Hot Beverages",
      name: "Masala Chai",
      price: 40,
      is_morning_preorder_eligible: true,
    });
    expect(merged[2]).toMatchObject({
      category: "Amenities",
      name: "Room Heater",
      department: "room_service",
      price: 300,
    });
  });

  it("keeps an existing positive price when a duplicate scan returns price 0", () => {
    const existing: OcrMenuItem[] = [
      {
        category: "Breads",
        department: "kitchen",
        name: "Butter Naan",
        price: 60,
        dietary: "veg",
        is_morning_preorder_eligible: false,
      },
    ];
    const incoming: OcrMenuItem[] = [
      {
        category: "Breads",
        department: "kitchen",
        name: "Butter Naan",
        price: 0,
        dietary: "veg",
        is_morning_preorder_eligible: false,
      },
    ];

    const merged = mergeOcrMenuItems(existing, incoming);
    expect(merged).toHaveLength(1);
    expect(merged[0]?.price).toBe(60);
  });

  it("accepts the menu-ocr Edge Function response shape containing model metadata", () => {
    const parsed = ocrMenuResponseSchema.safeParse({
      items: [
        {
          category: "Snacks",
          department: "kitchen",
          name: "Pahadi Maggi",
          price: 90,
          dietary: "veg",
        },
      ],
      model: "gemini-3.5-flash-lite",
    });

    expect(parsed.success).toBe(true);
  });
});
