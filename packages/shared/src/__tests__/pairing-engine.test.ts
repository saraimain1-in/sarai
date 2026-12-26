import { describe, expect, it } from "vitest";
import {
  HILL_STATION_STARTER_CATALOG,
  extractDynamicIngredientChips,
  getCartCompletionSuggestions,
  getInlinePairingsForItem,
  inferMenuItemMetadata,
  type PairableMenuItem,
} from "../index";

describe("Pan-India Cuisine-Agnostic Pairing Engine", () => {
  const northMenu: PairableMenuItem[] = [
    { id: "dal-makhani", name: "Dal Makhani", category_name: "Mains", price: 240, dietary: "veg", department: "kitchen", is_available: true, is_featured_fresh: true },
    { id: "dal-tadka", name: "Dal Tadka", category_name: "Mains", price: 190, dietary: "veg", department: "kitchen", is_available: true },
    { id: "tawa-roti", name: "Tawa Roti (Plain)", category_name: "Breads", price: 20, dietary: "veg", department: "kitchen", is_available: true },
    { id: "jeera-rice", name: "Jeera Rice", category_name: "Rice", price: 150, dietary: "veg", department: "kitchen", is_available: true },
    { id: "green-salad", name: "Green Salad", category_name: "Sides", price: 70, dietary: "veg", department: "kitchen", is_available: true },
    { id: "boondi-raita", name: "Boondi Raita", category_name: "Sides", price: 90, dietary: "veg", department: "kitchen", is_available: true },
    { id: "chicken-curry", name: "Home-Style Chicken Curry", category_name: "Non-Veg", price: 320, dietary: "non_veg", department: "kitchen", is_available: true, stock_remaining: 2 },
    { id: "mutton-rogan", name: "Mutton Rogan Josh", category_name: "Non-Veg", price: 420, dietary: "non_veg", department: "kitchen", is_available: false },
    { id: "chai", name: "Masala Chai", category_name: "Drinks", price: 40, dietary: "veg", department: "kitchen", is_available: true },
    { id: "pakora", name: "Mix Veg Pakora", category_name: "Snacks", price: 120, dietary: "veg", department: "kitchen", is_available: true },
    { id: "heater", name: "Room Heater", category_name: "Amenities", price: 300, dietary: "veg", department: "room_service", is_available: true },
  ];

  const southMenu: PairableMenuItem[] = [
    { id: "fish-moilee", name: "Kerala Fish Moilee", category_name: "Malabar Specials", price: 380, dietary: "non_veg", department: "kitchen", is_available: true },
    { id: "appam", name: "Palappam (Appam)", category_name: "Breads", price: 40, dietary: "veg", department: "kitchen", is_available: true },
    { id: "parotta", name: "Malabar Parotta", category_name: "Breads", price: 45, dietary: "veg", department: "kitchen", is_available: true },
    { id: "matta-rice", name: "Steamed Matta Rice", category_name: "Rice", price: 110, dietary: "veg", department: "kitchen", is_available: true },
    { id: "papad", name: "Roasted Pappadam", category_name: "Sides", price: 30, dietary: "veg", department: "kitchen", is_available: true },
    { id: "masala-dosa", name: "Masala Dosa", category_name: "Tiffin", price: 140, dietary: "veg", department: "kitchen", is_available: true },
    { id: "filter-coffee", name: "Filter Coffee", category_name: "Beverages", price: 55, dietary: "veg", department: "kitchen", is_available: true },
    { id: "pazham-pori", name: "Pazham Pori", category_name: "Snacks", price: 90, dietary: "veg", department: "kitchen", is_available: true },
    { id: "pork-pandi", name: "Coorg Pandi Curry", category_name: "Specials", price: 390, dietary: "non_veg", department: "kitchen", is_available: true, is_featured_fresh: true },
  ];

  it("suggests Roti, Rice, and Salad/Raita when adding Dal Makhani", () => {
    const dal = northMenu[0]!;
    const res = getInlinePairingsForItem(dal, northMenu, { "dal-makhani": 1 }, { limit: 4 });
    const ids = res.items.map((i) => i.id);
    expect(ids).toContain("tawa-roti");
    expect(ids).toContain("jeera-rice");
    expect(ids).toContain("green-salad");
    expect(ids).not.toContain("dal-makhani");
    expect(ids).not.toContain("chicken-curry"); // veg anchor never pushes non-veg
    expect(ids).not.toContain("mutton-rogan"); // OOS excluded
    expect(ids).not.toContain("heater"); // room_service excluded
  });

  it("works seamlessly for South Indian menus without North-Indian hardcoding", () => {
    const moilee = southMenu[0]!;
    const res = getInlinePairingsForItem(moilee, southMenu, { "fish-moilee": 1 }, { limit: 4 });
    const ids = res.items.map((i) => i.id);
    expect(ids).toContain("appam");
    expect(ids).toContain("matta-rice");
    expect(ids).toContain("papad");

    const dosa = southMenu.find((i) => i.id === "masala-dosa")!;
    const dosaRes = getInlinePairingsForItem(dosa, southMenu, { "masala-dosa": 1 }, { limit: 3 });
    expect(dosaRes.items.map((i) => i.id)).toContain("filter-coffee");
  });

  it("boosts Kitchen Fresh Today curry when cart only has bread (respecting veg safety)", () => {
    const res = getCartCompletionSuggestions({ "tawa-roti": 2 }, northMenu, { limit: 3 });
    expect(res.items[0]?.id).toBe("dal-makhani");

    // Veg-only cart (appam) must NOT push non-veg pork-pandi
    const southVegRes = getCartCompletionSuggestions(
      { appam: 2 },
      southMenu,
      { vegOnly: false, limit: 3 },
    );
    expect(southVegRes.items.map((i) => i.id)).not.toContain("pork-pandi");

    // When a veg Fresh Today Kerala curry exists, it boosts to #1 for veg cart
    const southWithVegFresh: PairableMenuItem[] = [
      ...southMenu,
      { id: "avial", name: "Kerala Avial", category_name: "Specials", price: 240, dietary: "veg", department: "kitchen", is_available: true, is_featured_fresh: true },
    ];
    const southRes = getCartCompletionSuggestions(
      { appam: 2 },
      southWithVegFresh,
      { vegOnly: false, limit: 3 },
    );
    expect(southRes.items[0]?.id).toBe("avial");
  });

  it("respects custom_pairing_item_ids, vegOnly, zero-stock, and already-in-cart exclusions", () => {
    const customMenu: PairableMenuItem[] = [
      { ...northMenu[0]!, custom_pairing_item_ids: ["boondi-raita", "mutton-rogan", "chai"] },
      ...northMenu.slice(1),
      { id: "zero-stock-naan", name: "Butter Naan", price: 55, dietary: "veg", department: "kitchen", is_available: true, stock_remaining: 0 },
    ];
    const res = getInlinePairingsForItem(
      customMenu[0]!,
      customMenu,
      { "dal-makhani": 1, chai: 1 },
      { vegOnly: true, limit: 3 },
    );
    const ids = res.items.map((i) => i.id);
    expect(ids[0]).toBe("boondi-raita");
    expect(ids).not.toContain("mutton-rogan");
    expect(ids).not.toContain("chai");
    expect(ids).not.toContain("zero-stock-naan");
  });

  it("extracts distinct dynamic ingredient chips per cuisine", () => {
    const northChips = extractDynamicIngredientChips(northMenu).map((c) => c.tag);
    expect(northChips).toContain("mutton");
    expect(northChips).toContain("chicken");
    expect(northChips).not.toContain("fish");

    const southChips = extractDynamicIngredientChips(southMenu).map((c) => c.tag);
    expect(southChips).toContain("fish");
    expect(southChips).toContain("pork");
    expect(southChips).toContain("dosa_tiffin");
  });

  it("populates Pan-India metadata across the starter catalog and includes Green Salad", () => {
    expect(HILL_STATION_STARTER_CATALOG.some((i) => i.name === "Green Salad")).toBe(true);
    const dal = HILL_STATION_STARTER_CATALOG.find((i) => i.name === "Dal Makhani")!;
    expect(dal.pairingRole).toBe("curry_gravy");
    expect(dal.servicePreference).toBe("dining_preferred");

    const chai = HILL_STATION_STARTER_CATALOG.find((i) => i.name === "Masala Chai")!;
    expect(chai.pairingRole).toBe("hot_drink");
    expect(chai.servicePreference).toBe("room_ok");
    expect(chai.isCoreAlwaysOn).toBe(true);

    expect(inferMenuItemMetadata("Malabar Parotta", "Breads", "kitchen").pairing_role).toBe("bread_staple");
    expect(inferMenuItemMetadata("Extra Quilt", "Amenities", "room_service").pairing_role).toBe("amenity");
  });
});
