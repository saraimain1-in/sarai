/**
 * Pan-India Cuisine-Agnostic Silent Pairing Engine & Metadata Inference.
 *
 * CRITICAL: ZERO external imports (no Zod, no React, no Node APIs) so
 * apps/guest-web can import `@sarai/shared/pairing` inside its < 80 KB budget.
 */

export type PairingRole =
  | "curry_gravy"
  | "bread_staple"
  | "rice_staple"
  | "accompaniment"
  | "breakfast_tiffin"
  | "hot_drink"
  | "cold_drink"
  | "snack_starter"
  | "complete_meal"
  | "dessert"
  | "amenity"
  | "other";

export type ServicePreference = "room_ok" | "dining_preferred";

export interface PairableMenuItem {
  id: string;
  name: string;
  category_id?: string | null;
  category_name?: string | null;
  price: number;
  dietary: "veg" | "non_veg" | "egg";
  department: "kitchen" | "room_service";
  is_available: boolean;
  stock_remaining?: number | null;
  is_featured_fresh?: boolean;
  is_core_always_on?: boolean;
  pairing_role?: PairingRole | null;
  service_preference?: ServicePreference | null;
  ingredient_tags?: string[] | null;
  custom_pairing_item_ids?: string[] | null;
}

export interface InferredMenuItemMetadata {
  pairing_role: PairingRole;
  service_preference: ServicePreference;
  ingredient_tags: string[];
  is_core_always_on: boolean;
}

export interface PairingSuggestionOptions {
  vegOnly?: boolean;
  limit?: number;
}

export interface PairingSuggestionResult {
  reason: string;
  items: PairableMenuItem[];
}

export interface DynamicIngredientChip {
  tag: string;
  label: string;
  count: number;
  all_off: boolean;
}

// Universal complementary role map (works identically for North Indian, South Indian, Coastal, Goan, Chinese)
const COMPLEMENTARY_ROLES: Record<PairingRole, PairingRole[]> = {
  curry_gravy: ["bread_staple", "rice_staple", "accompaniment", "cold_drink"],
  bread_staple: ["curry_gravy", "accompaniment", "hot_drink"],
  rice_staple: ["curry_gravy", "accompaniment", "cold_drink"],
  breakfast_tiffin: ["hot_drink", "accompaniment", "snack_starter", "cold_drink"],
  hot_drink: ["snack_starter", "breakfast_tiffin", "dessert"],
  cold_drink: ["snack_starter", "complete_meal", "curry_gravy"],
  snack_starter: ["hot_drink", "cold_drink", "accompaniment"],
  complete_meal: ["accompaniment", "cold_drink", "dessert", "hot_drink"],
  accompaniment: ["curry_gravy", "rice_staple", "bread_staple"],
  dessert: ["hot_drink", "cold_drink"],
  amenity: [],
  other: ["hot_drink", "snack_starter", "accompaniment"],
};

const INGREDIENT_PATTERNS: Array<{ tag: string; pattern: RegExp }> = [
  { tag: "mutton", pattern: /\b(mutton|lamb|gosht|rogan|keema|laal maas|nalli)\b/i },
  { tag: "chicken", pattern: /\b(chicken|murgh|murg|koli|kozhi)\b/i },
  { tag: "fish", pattern: /\b(fish|machli|meen|moilee|pomfret|kingfish|surmai|prawn|shrimp|crab|squid|seafood|calamari)\b/i },
  { tag: "pork", pattern: /\b(pork|pandi|bacon|ham)\b/i },
  { tag: "paneer", pattern: /\b(paneer|cottage cheese)\b/i },
  { tag: "egg", pattern: /\b(egg|anda|omelette|omlette|bhurji|muttai|motta)\b/i },
  { tag: "tandoor", pattern: /\b(tandoor|tandoori|naan|tikka|kulcha|seekh|kebab|kabab|angara)\b/i },
  { tag: "mushroom", pattern: /\b(mushroom|khumbi)\b/i },
  { tag: "dal", pattern: /\b(dal|daal|rajma|chana|chole|kadhi|sambar|rasam)\b/i },
  { tag: "rice", pattern: /\b(rice|chawal|pulao|pulav|biryani|khichdi|sadham|matta)\b/i },
  { tag: "dosa_tiffin", pattern: /\b(dosa|idli|uttapam|uthappam|pongal|vada|appam|idiyappam|puttu|upma|pesarattu)\b/i },
  { tag: "noodles", pattern: /\b(noodle|chowmein|hakka|maggi|momo|manchurian|fried rice)\b/i },
];

const INGREDIENT_LABELS: Record<string, string> = {
  mutton: "Mutton",
  chicken: "Chicken",
  fish: "Fish / Seafood",
  pork: "Pork",
  paneer: "Paneer",
  egg: "Egg",
  tandoor: "Tandoor",
  mushroom: "Mushroom",
  dal: "Dal / Sambar",
  rice: "Rice",
  dosa_tiffin: "Tiffin / Dosa",
  noodles: "Chinese / Maggi",
};

function hasAny(text: string, pattern: RegExp): boolean {
  return pattern.test(text);
}

/**
 * Infers universal Pan-India pairing role, dining preference, dynamic ingredient
 * tags, and always-on core status from item name, category, and department.
 */
export function inferMenuItemMetadata(
  name: string,
  category = "",
  department: "kitchen" | "room_service" = "kitchen",
): InferredMenuItemMetadata {
  const n = name.trim();
  const c = category.trim();
  const combined = `${n} ${c}`.toLowerCase();

  if (department === "room_service") {
    return {
      pairing_role: "amenity",
      service_preference: "room_ok",
      ingredient_tags: [],
      is_core_always_on: true,
    };
  }

  const ingredient_tags: string[] = [];
  for (const rule of INGREDIENT_PATTERNS) {
    if (rule.pattern.test(combined)) {
      ingredient_tags.push(rule.tag);
    }
  }

  // Hot drinks (North & South)
  if (
    hasAny(
      n,
      /\b(chai|tea|coffee|filter coffee|kaapi|sulaimani|kahwa|hot chocolate|haldi doodh|turmeric milk|milk|bournvita|horlicks|soup)\b/i,
    )
  ) {
    const isCore = hasAny(n, /\b(chai|tea|coffee|filter coffee|kaapi|sulaimani|milk|soup)\b/i);
    return {
      pairing_role: "hot_drink",
      service_preference: "room_ok",
      ingredient_tags,
      is_core_always_on: isCore,
    };
  }

  // Cold drinks
  if (
    hasAny(
      n,
      /\b(lassi|chaas|buttermilk|nimbu|lime|lemonade|shikanji|juice|shake|milkshake|soda|cola|coke|pepsi|sprite|mojito|cold coffee|iced tea|water|bisleri)\b/i,
    )
  ) {
    return {
      pairing_role: "cold_drink",
      service_preference: "room_ok",
      ingredient_tags,
      is_core_always_on: hasAny(n, /\b(water|nimbu|lime|buttermilk|chaas)\b/i),
    };
  }

  // Desserts
  if (
    hasAny(
      n,
      /\b(gulab jamun|kheer|payasam|halwa|brownie|ice cream|kulfi|jalebi|rasmalai|rasgulla|pudding|cake|dessert|mithai|ada pradhaman)\b/i,
    )
  ) {
    return {
      pairing_role: "dessert",
      service_preference: "room_ok",
      ingredient_tags,
      is_core_always_on: false,
    };
  }

  // Complete meals (Thali / Sadya / Biryani)
  if (hasAny(n, /\b(thali|sadya|meals|full meals|combo|biryani|biriyani)\b/i)) {
    return {
      pairing_role: "complete_meal",
      service_preference: "dining_preferred",
      ingredient_tags,
      is_core_always_on: false,
    };
  }

  // Accompaniments (Salad, Raita, Papad, Extra Sambar/Rasam/Chutney, Curd, Pickle)
  if (
    hasAny(
      n,
      /\b(salad|raita|papad|pappad|pappadam|curd|dahi|pickle|achaar|achar|chutney|extra sambar|rasam|kachumber)\b/i,
    )
  ) {
    return {
      pairing_role: "accompaniment",
      service_preference: "room_ok",
      ingredient_tags,
      is_core_always_on: false,
    };
  }

  // Bread staples (North & South: Roti, Naan, Kulcha, Parotta, Appam, Idiyappam, Puttu, Bhakri)
  if (
    hasAny(
      n,
      /\b(roti|chapati|chapathi|phulka|naan|kulcha|bhatura|parotta|porotta|barotta|appam|idiyappam|puttu|bhakri|rumali|lachha|missi)\b/i,
    ) && !hasAny(n, /\b(aloo|pyaz|onion|paneer|gobi|gobhi|mooli|methi|egg)\s+paratha\b/i)
  ) {
    return {
      pairing_role: "bread_staple",
      service_preference: "dining_preferred",
      ingredient_tags,
      is_core_always_on: hasAny(n, /\b(tawa roti|chapati|chapathi|phulka|parotta|appam)\b/i),
    };
  }

  // Rice staples (North & South: Jeera/Steamed/Matta/Curd/Lemon/Ghee Rice, Pulao, Khichdi)
  if (
    hasAny(n, /\b(rice|chawal|pulao|pulav|khichdi|matta rice|ghee rice|curd rice|lemon rice|coconut rice)\b/i) &&
    !hasAny(n, /\bfried rice\b/i)
  ) {
    return {
      pairing_role: "rice_staple",
      service_preference: "dining_preferred",
      ingredient_tags,
      is_core_always_on: hasAny(n, /\b(steamed|plain|jeera|matta|curd)\s+(basmati\s+)?rice\b/i),
    };
  }

  // Breakfast / Tiffin (North & South: Paratha, Poha, Upma, Puri Bhaji, Toast, Omelette, Dosa, Idli, Uttapam, Pongal)
  if (
    hasAny(
      n,
      /\b(paratha|parantha|poha|puri bhaji|poori|bread butter|toast|omelette|omlette|dosa|idli|idly|uttapam|uthappam|pongal|upma|pesarattu|sheera|pan cakes|pancake)\b/i,
    ) ||
    hasAny(c, /\b(breakfast|tiffin)\b/i)
  ) {
    const isRoomOk = hasAny(n, /\b(toast|bread butter|omelette|omlette|bun)\b/i);
    return {
      pairing_role: "breakfast_tiffin",
      service_preference: isRoomOk ? "room_ok" : "dining_preferred",
      ingredient_tags,
      is_core_always_on: hasAny(n, /\b(aloo paratha|omelette|idli|masala dosa|plain dosa|toast)\b/i),
    };
  }

  // Quick snacks & starters (Maggi, Pakora, Fries, Sandwich, Momos, Vada, Pazham Pori, Bhajiya, Noodles)
  if (
    hasAny(
      n,
      /\b(maggi|noodle|chowmein|hakka|pakora|pakoda|bhajiya|fries|sandwich|burger|momo|cutlet|vada|medu vada|pazham pori|bonda|bajji|samosa|roll|chilli potato|spring roll|crispy corn|tikka|dry|starter|fried rice)\b/i,
    )
  ) {
    return {
      pairing_role: "snack_starter",
      service_preference: "room_ok",
      ingredient_tags,
      is_core_always_on: hasAny(n, /\b(maggi|sandwich|fries|pakora)\b/i),
    };
  }

  // Curries / Gravies (North & South: Dal, Paneer, Curry, Masala, Kadhai, Moilee, Chettinad, Avial, Korma, Kurma, Stew, Pandi)
  if (
    hasAny(
      n,
      /\b(dal|daal|rajma|chana|chole|paneer|curry|masala|kadhai|kadai|korma|kurma|makhani|makhni|moilee|mappas|stew|chettinad|avial|sambar|kofta|rogan|rara|bharta|bhurji|do pyaza|lababdar|tikka masala|pandi|ghee roast|pepper fry|manchurian|chilli paneer|mix veg|jeera aloo|aloo gobi|butter chicken|mutton|chicken|fish)\b/i,
    ) ||
    hasAny(c, /\b(main|curries|curry|gravy|sabzi|veg|non-veg|specials|malabar|chettinad)\b/i)
  ) {
    return {
      pairing_role: "curry_gravy",
      service_preference: "dining_preferred",
      ingredient_tags,
      is_core_always_on: hasAny(n, /\b(dal tadka|dal fry|sambar)\b/i),
    };
  }

  return {
    pairing_role: "other",
    service_preference: "room_ok",
    ingredient_tags,
    is_core_always_on: false,
  };
}

function effectiveRole(item: PairableMenuItem): PairingRole {
  if (item.pairing_role && item.pairing_role !== "other") {
    return item.pairing_role;
  }
  return inferMenuItemMetadata(item.name, item.category_name ?? "", item.department).pairing_role;
}

function isOrderable(
  item: PairableMenuItem,
  cart: Record<string, number>,
  vegOnly: boolean,
  anchorDietary?: "veg" | "non_veg" | "egg",
): boolean {
  if (!item.is_available) return false;
  if (item.department !== "kitchen") return false;
  if (typeof item.stock_remaining === "number" && item.stock_remaining <= 0) return false;
  if ((cart[item.id] ?? 0) > 0) return false;
  if (vegOnly && item.dietary !== "veg") return false;
  if (anchorDietary === "veg" && item.dietary !== "veg") return false;
  return true;
}

function sortByFreshAndPrice(a: PairableMenuItem, b: PairableMenuItem): number {
  const aFresh = a.is_featured_fresh ? 1 : 0;
  const bFresh = b.is_featured_fresh ? 1 : 0;
  if (aFresh !== bFresh) return bFresh - aFresh;
  return a.price - b.price;
}

function pickDiverseByRoles(
  roles: PairingRole[],
  candidates: PairableMenuItem[],
  limit: number,
  pickedIds: Set<string>,
): PairableMenuItem[] {
  const out: PairableMenuItem[] = [];
  if (limit <= 0) return out;

  // First pass: one top pick per complementary role (ensures Roti + Rice + Salad rather than 3 Rotis)
  for (const role of roles) {
    if (out.length >= limit) break;
    const roleMatches = candidates
      .filter((it) => !pickedIds.has(it.id) && effectiveRole(it) === role)
      .sort(sortByFreshAndPrice);
    if (roleMatches[0]) {
      out.push(roleMatches[0]);
      pickedIds.add(roleMatches[0].id);
    }
  }

  // Second pass: fill remaining slots from complementary roles, boosting Fresh Today
  if (out.length < limit) {
    const roleSet = new Set(roles);
    const extras = candidates
      .filter((it) => !pickedIds.has(it.id) && roleSet.has(effectiveRole(it)))
      .sort(sortByFreshAndPrice);
    for (const item of extras) {
      if (out.length >= limit) break;
      out.push(item);
      pickedIds.add(item.id);
    }
  }

  return out;
}

function reasonForRole(role: PairingRole): string {
  switch (role) {
    case "curry_gravy":
      return "Pair with breads, rice & sides";
    case "bread_staple":
    case "rice_staple":
      return "Best with hot curries & dal";
    case "breakfast_tiffin":
      return "Complete your breakfast";
    case "hot_drink":
      return "Great with warm snacks";
    case "snack_starter":
      return "Add a hot chai or drink";
    case "complete_meal":
      return "Add sides or dessert";
    default:
      return "Pairs well with this";
  }
}

/**
 * Inline silent suggestion strip shown directly below an item just added to cart.
 */
export function getInlinePairingsForItem(
  anchorItem: PairableMenuItem,
  allItems: PairableMenuItem[],
  cart: Record<string, number>,
  options: PairingSuggestionOptions = {},
): PairingSuggestionResult {
  const limit = options.limit ?? 4;
  const vegOnly = options.vegOnly ?? false;
  const anchorRole = effectiveRole(anchorItem);

  if (anchorRole === "amenity" || anchorItem.department !== "kitchen") {
    return { reason: "", items: [] };
  }

  const eligible = allItems.filter(
    (it) => it.id !== anchorItem.id && isOrderable(it, cart, vegOnly, anchorItem.dietary),
  );

  const pickedIds = new Set<string>();
  const picked: PairableMenuItem[] = [];

  // 1. Honor explicit custom_pairing_item_ids first
  if (anchorItem.custom_pairing_item_ids && anchorItem.custom_pairing_item_ids.length > 0) {
    const byId = new Map(eligible.map((it) => [it.id, it]));
    for (const cid of anchorItem.custom_pairing_item_ids) {
      if (picked.length >= limit) break;
      const hit = byId.get(cid);
      if (hit && !pickedIds.has(hit.id)) {
        picked.push(hit);
        pickedIds.add(hit.id);
      }
    }
  }

  // 2. Fill using universal Pan-India complementary roles (boosting is_featured_fresh)
  if (picked.length < limit) {
    const complementary = COMPLEMENTARY_ROLES[anchorRole] ?? [];
    picked.push(...pickDiverseByRoles(complementary, eligible, limit - picked.length, pickedIds));
  }

  return {
    reason: picked.length > 0 ? reasonForRole(anchorRole) : "",
    items: picked,
  };
}

/**
 * Cart-drawer "Complete Your Meal" silent suggestion rail.
 * Inspects which universal roles are in the cart vs missing.
 */
export function getCartCompletionSuggestions(
  cart: Record<string, number>,
  allItems: PairableMenuItem[],
  options: PairingSuggestionOptions = {},
): PairingSuggestionResult {
  const limit = options.limit ?? 4;
  const vegOnly = options.vegOnly ?? false;

  const cartItems = allItems.filter(
    (it) => (cart[it.id] ?? 0) > 0 && it.department === "kitchen",
  );
  if (cartItems.length === 0) {
    return { reason: "", items: [] };
  }

  const presentRoles = new Set<PairingRole>(cartItems.map((it) => effectiveRole(it)));
  const allCartItemsVeg = cartItems.every((it) => it.dietary === "veg");
  const eligible = allItems.filter((it) =>
    isOrderable(it, cart, vegOnly, allCartItemsVeg ? "veg" : undefined),
  );

  const desiredRoles: PairingRole[] = [];
  let reason = "Complete your meal";

  if (presentRoles.has("curry_gravy")) {
    if (!presentRoles.has("bread_staple")) desiredRoles.push("bread_staple");
    if (!presentRoles.has("rice_staple")) desiredRoles.push("rice_staple");
    if (!presentRoles.has("accompaniment")) desiredRoles.push("accompaniment");
    if (!presentRoles.has("cold_drink")) desiredRoles.push("cold_drink");
    reason = "Complete your meal with breads, rice or sides";
  } else if (presentRoles.has("bread_staple") || presentRoles.has("rice_staple")) {
    if (!presentRoles.has("curry_gravy")) desiredRoles.push("curry_gravy");
    if (!presentRoles.has("accompaniment")) desiredRoles.push("accompaniment");
    reason = "Add a fresh curry or dal";
  } else if (presentRoles.has("breakfast_tiffin")) {
    if (!presentRoles.has("hot_drink")) desiredRoles.push("hot_drink");
    if (!presentRoles.has("accompaniment")) desiredRoles.push("accompaniment");
    if (!presentRoles.has("snack_starter")) desiredRoles.push("snack_starter");
    reason = "Add chai, coffee or sides";
  } else if (presentRoles.has("hot_drink")) {
    if (!presentRoles.has("snack_starter")) desiredRoles.push("snack_starter");
    if (!presentRoles.has("breakfast_tiffin")) desiredRoles.push("breakfast_tiffin");
    reason = "Pair with a quick bite";
  } else if (presentRoles.has("complete_meal")) {
    if (!presentRoles.has("accompaniment")) desiredRoles.push("accompaniment");
    if (!presentRoles.has("cold_drink")) desiredRoles.push("cold_drink");
    if (!presentRoles.has("dessert")) desiredRoles.push("dessert");
    reason = "Add a drink, side or dessert";
  } else if (presentRoles.has("snack_starter")) {
    if (!presentRoles.has("hot_drink")) desiredRoles.push("hot_drink");
    if (!presentRoles.has("cold_drink")) desiredRoles.push("cold_drink");
    reason = "Add a hot or cold drink";
  } else {
    desiredRoles.push("hot_drink", "snack_starter", "accompaniment");
  }

  const picked = pickDiverseByRoles(desiredRoles, eligible, limit, new Set<string>());
  return {
    reason: picked.length > 0 ? reason : "",
    items: picked,
  };
}

/**
 * Extracts dynamic ingredient quick-kill chips directly from a hotel's own menu.
 * Hotel Midway sees Mutton/Chicken/Paneer/Tandoor; a Kerala hotel sees Fish/Appam/Pork/Dosa.
 */
export function extractDynamicIngredientChips(
  items: PairableMenuItem[],
  limit = 8,
): DynamicIngredientChip[] {
  const counts = new Map<string, { count: number; availCount: number }>();

  for (const item of items) {
    if (item.department !== "kitchen") continue;
    const rawTags =
      item.ingredient_tags && item.ingredient_tags.length > 0
        ? item.ingredient_tags
        : inferMenuItemMetadata(item.name, item.category_name ?? "", item.department).ingredient_tags;

    const uniqueTags = new Set(rawTags.map((t) => t.trim().toLowerCase()).filter(Boolean));
    for (const tag of uniqueTags) {
      const prev = counts.get(tag) ?? { count: 0, availCount: 0 };
      prev.count += 1;
      if (item.is_available && (item.stock_remaining === null || item.stock_remaining === undefined || item.stock_remaining > 0)) {
        prev.availCount += 1;
      }
      counts.set(tag, prev);
    }
  }

  return Array.from(counts.entries())
    .sort((a, b) => {
      if (b[1].count !== a[1].count) return b[1].count - a[1].count;
      return a[0].localeCompare(b[0]);
    })
    .slice(0, limit)
    .map(([tag, stat]) => ({
      tag,
      label: INGREDIENT_LABELS[tag] ?? tag.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()),
      count: stat.count,
      all_off: stat.availCount === 0,
    }));
}
