import { describe, expect, it } from "vitest";
import {
  HILL_STATION_STARTER_CATALOG,
  STARTER_MENU_CATEGORIES,
  hotelWizardInputSchema,
  ocrMenuResponseSchema,
  ownerRecoverySetupSchema,
} from "../index";

describe("Hill-Station Starter Catalog", () => {
  it("contains at least 70 unique items across kitchen and room_service departments", () => {
    expect(HILL_STATION_STARTER_CATALOG.length).toBeGreaterThanOrEqual(70);

    const seen = new Set<string>();
    for (const item of HILL_STATION_STARTER_CATALOG) {
      expect(STARTER_MENU_CATEGORIES).toContain(item.category);
      expect(item.defaultPrice).toBeGreaterThanOrEqual(0);
      expect(["kitchen", "room_service"]).toContain(item.department);
      expect(["veg", "non_veg", "egg"]).toContain(item.dietary);
      const key = `${item.category.toLowerCase()}::${item.name.toLowerCase()}`;
      expect(seen.has(key), `Duplicate item ${key}`).toBe(false);
      seen.add(key);
    }

    const kitchenCount = HILL_STATION_STARTER_CATALOG.filter(
      (i) => i.department === "kitchen",
    ).length;
    const roomServiceCount = HILL_STATION_STARTER_CATALOG.filter(
      (i) => i.department === "room_service",
    ).length;
    const morningCount = HILL_STATION_STARTER_CATALOG.filter(
      (i) => i.isMorningPreorderEligible,
    ).length;

    expect(kitchenCount).toBeGreaterThanOrEqual(60);
    expect(roomServiceCount).toBeGreaterThanOrEqual(6);
    expect(morningCount).toBeGreaterThanOrEqual(8);
  });
});

describe("Step 1 Zod schemas (OCR, Recovery, Hotel Wizard)", () => {
  it("validates Gemini OCR menu output and rejects malformed entries", () => {
    const valid = ocrMenuResponseSchema.safeParse({
      items: [
        {
          category: "Snacks",
          department: "kitchen",
          name: "Cheese Maggi",
          price: 120,
          dietary: "veg",
        },
        {
          category: "Amenities",
          department: "room_service",
          name: "Room Heater",
          price: 300,
          dietary: "veg",
        },
      ],
    });
    expect(valid.success).toBe(true);

    const validWithModel = ocrMenuResponseSchema.safeParse({
      items: [
        {
          category: "Snacks",
          department: "kitchen",
          name: "Cheese Maggi",
          price: 120,
          dietary: "veg",
        },
      ],
      model: "gemini-3.5-flash-lite",
    });
    expect(validWithModel.success).toBe(true);

    const unknownExtraKey = ocrMenuResponseSchema.safeParse({
      items: [
        {
          category: "Snacks",
          department: "kitchen",
          name: "Cheese Maggi",
          price: 120,
          dietary: "veg",
        },
      ],
      model: "gemini-3.5-flash-lite",
      unexpected: true,
    });
    expect(unknownExtraKey.success).toBe(false);

    const negPrice = ocrMenuResponseSchema.safeParse({
      items: [
        {
          category: "Snacks",
          department: "kitchen",
          name: "Bad Item",
          price: -10,
          dietary: "veg",
        },
      ],
    });
    expect(negPrice.success).toBe(false);

    const badDept = ocrMenuResponseSchema.safeParse({
      items: [
        {
          category: "Snacks",
          department: "bar",
          name: "Tea",
          price: 40,
          dietary: "veg",
        },
      ],
    });
    expect(badDept.success).toBe(false);
  });

  it("validates Owner recovery setup and rejects invalid emails", () => {
    expect(
      ownerRecoverySetupSchema.safeParse({
        full_name: "Ashish Belwal",
        recovery_email: "owner@hotelmidway.in",
      }).success,
    ).toBe(true);

    expect(
      ownerRecoverySetupSchema.safeParse({
        full_name: "A",
        recovery_email: "not-an-email",
      }).success,
    ).toBe(false);
  });

  it("rejects duplicate room labels and invalid UPI VPAs in hotel wizard", () => {
    const dup = hotelWizardInputSchema.safeParse({
      name: "Hotel Midway",
      city: "Dhanaulti",
      rooms: [
        {
          label: "101",
          tier: "standard",
          grid_order: 0,
          floor_rate_off_season: 1500,
          floor_rate_peak_season: 3000,
        },
        {
          label: "101",
          tier: "deluxe",
          grid_order: 1,
          floor_rate_off_season: 2000,
          floor_rate_peak_season: 3500,
        },
      ],
    });
    expect(dup.success).toBe(false);

    const badUpi = hotelWizardInputSchema.safeParse({
      name: "Hotel Midway",
      city: "Dhanaulti",
      upi_vpa: "not-a-upi-id",
      rooms: [
        {
          label: "101",
          tier: "standard",
          grid_order: 0,
          floor_rate_off_season: 1500,
          floor_rate_peak_season: 3000,
        },
      ],
    });
    expect(badUpi.success).toBe(false);
  });
});
