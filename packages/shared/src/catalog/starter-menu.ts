import {
  inferMenuItemMetadata,
  type PairingRole,
  type ServicePreference,
} from "./pairing-engine";

export interface StarterMenuItem {
  category: string;
  department: "kitchen" | "room_service";
  name: string;
  defaultPrice: number;
  dietary: "veg" | "non_veg" | "egg";
  isMorningPreorderEligible: boolean;
  sortOrder: number;
  servicePreference: ServicePreference;
  pairingRole: PairingRole;
  ingredientTags: string[];
  isCoreAlwaysOn: boolean;
}

type RawStarterMenuItem = Omit<
  StarterMenuItem,
  "servicePreference" | "pairingRole" | "ingredientTags" | "isCoreAlwaysOn"
>;

export const STARTER_MENU_CATEGORIES = [
  "Tea, Coffee & Hot Drinks",
  "Hill-Station Maggi & Snacks",
  "Breakfast & Parathas",
  "North Indian Mains — Veg",
  "North Indian Mains — Non-Veg & Egg",
  "Breads & Rice",
  "Indo-Chinese",
  "Room Service & Amenities",
] as const;

const RAW_HILL_STATION_STARTER_CATALOG: RawStarterMenuItem[] = [
  // Tea, Coffee & Hot Drinks (8 kitchen)
  { category: "Tea, Coffee & Hot Drinks", department: "kitchen", name: "Masala Chai", defaultPrice: 40, dietary: "veg", isMorningPreorderEligible: true, sortOrder: 1 },
  { category: "Tea, Coffee & Hot Drinks", department: "kitchen", name: "Adrak Kulhad Chai", defaultPrice: 50, dietary: "veg", isMorningPreorderEligible: true, sortOrder: 2 },
  { category: "Tea, Coffee & Hot Drinks", department: "kitchen", name: "Tulsi Ginger Lemon Tea", defaultPrice: 45, dietary: "veg", isMorningPreorderEligible: true, sortOrder: 3 },
  { category: "Tea, Coffee & Hot Drinks", department: "kitchen", name: "Hot Coffee (Milk)", defaultPrice: 70, dietary: "veg", isMorningPreorderEligible: true, sortOrder: 4 },
  { category: "Tea, Coffee & Hot Drinks", department: "kitchen", name: "Black Coffee", defaultPrice: 50, dietary: "veg", isMorningPreorderEligible: true, sortOrder: 5 },
  { category: "Tea, Coffee & Hot Drinks", department: "kitchen", name: "Hot Chocolate", defaultPrice: 110, dietary: "veg", isMorningPreorderEligible: false, sortOrder: 6 },
  { category: "Tea, Coffee & Hot Drinks", department: "kitchen", name: "Haldi Doodh (Turmeric Milk)", defaultPrice: 80, dietary: "veg", isMorningPreorderEligible: false, sortOrder: 7 },
  { category: "Tea, Coffee & Hot Drinks", department: "kitchen", name: "Hot Tomato Soup", defaultPrice: 90, dietary: "veg", isMorningPreorderEligible: false, sortOrder: 8 },

  // Hill-Station Maggi & Snacks (10 kitchen)
  { category: "Hill-Station Maggi & Snacks", department: "kitchen", name: "Plain Pahadi Maggi", defaultPrice: 70, dietary: "veg", isMorningPreorderEligible: false, sortOrder: 11 },
  { category: "Hill-Station Maggi & Snacks", department: "kitchen", name: "Masala Vegetable Maggi", defaultPrice: 90, dietary: "veg", isMorningPreorderEligible: false, sortOrder: 12 },
  { category: "Hill-Station Maggi & Snacks", department: "kitchen", name: "Cheese Butter Maggi", defaultPrice: 120, dietary: "veg", isMorningPreorderEligible: false, sortOrder: 13 },
  { category: "Hill-Station Maggi & Snacks", department: "kitchen", name: "Egg Maggi", defaultPrice: 110, dietary: "egg", isMorningPreorderEligible: false, sortOrder: 14 },
  { category: "Hill-Station Maggi & Snacks", department: "kitchen", name: "Paneer Pakora (8 pcs)", defaultPrice: 160, dietary: "veg", isMorningPreorderEligible: false, sortOrder: 15 },
  { category: "Hill-Station Maggi & Snacks", department: "kitchen", name: "Mix Veg Pakora", defaultPrice: 120, dietary: "veg", isMorningPreorderEligible: false, sortOrder: 16 },
  { category: "Hill-Station Maggi & Snacks", department: "kitchen", name: "Onion Pakora", defaultPrice: 110, dietary: "veg", isMorningPreorderEligible: false, sortOrder: 17 },
  { category: "Hill-Station Maggi & Snacks", department: "kitchen", name: "French Fries", defaultPrice: 110, dietary: "veg", isMorningPreorderEligible: false, sortOrder: 18 },
  { category: "Hill-Station Maggi & Snacks", department: "kitchen", name: "Veg Grilled Sandwich", defaultPrice: 130, dietary: "veg", isMorningPreorderEligible: false, sortOrder: 19 },
  { category: "Hill-Station Maggi & Snacks", department: "kitchen", name: "Cheese Corn Sandwich", defaultPrice: 150, dietary: "veg", isMorningPreorderEligible: false, sortOrder: 20 },

  // Breakfast & Parathas (9 kitchen, morning pre-order eligible)
  { category: "Breakfast & Parathas", department: "kitchen", name: "Aloo Paratha (Curd & Pickle)", defaultPrice: 110, dietary: "veg", isMorningPreorderEligible: true, sortOrder: 21 },
  { category: "Breakfast & Parathas", department: "kitchen", name: "Aloo Pyaz Paratha", defaultPrice: 120, dietary: "veg", isMorningPreorderEligible: true, sortOrder: 22 },
  { category: "Breakfast & Parathas", department: "kitchen", name: "Paneer Paratha", defaultPrice: 150, dietary: "veg", isMorningPreorderEligible: true, sortOrder: 23 },
  { category: "Breakfast & Parathas", department: "kitchen", name: "Gobi Paratha", defaultPrice: 130, dietary: "veg", isMorningPreorderEligible: true, sortOrder: 24 },
  { category: "Breakfast & Parathas", department: "kitchen", name: "Plain Paratha with Butter", defaultPrice: 70, dietary: "veg", isMorningPreorderEligible: true, sortOrder: 25 },
  { category: "Breakfast & Parathas", department: "kitchen", name: "Puri Bhaji (4 pcs)", defaultPrice: 140, dietary: "veg", isMorningPreorderEligible: true, sortOrder: 26 },
  { category: "Breakfast & Parathas", department: "kitchen", name: "Kanda Poha", defaultPrice: 110, dietary: "veg", isMorningPreorderEligible: true, sortOrder: 27 },
  { category: "Breakfast & Parathas", department: "kitchen", name: "Bread Butter Toast (4 pcs)", defaultPrice: 80, dietary: "veg", isMorningPreorderEligible: true, sortOrder: 28 },
  { category: "Breakfast & Parathas", department: "kitchen", name: "Masala Omelette with Toast", defaultPrice: 120, dietary: "egg", isMorningPreorderEligible: true, sortOrder: 29 },

  // North Indian Mains — Veg (14 kitchen)
  { category: "North Indian Mains — Veg", department: "kitchen", name: "Dal Tadka", defaultPrice: 190, dietary: "veg", isMorningPreorderEligible: false, sortOrder: 31 },
  { category: "North Indian Mains — Veg", department: "kitchen", name: "Dal Makhani", defaultPrice: 240, dietary: "veg", isMorningPreorderEligible: false, sortOrder: 32 },
  { category: "North Indian Mains — Veg", department: "kitchen", name: "Shahi Paneer", defaultPrice: 270, dietary: "veg", isMorningPreorderEligible: false, sortOrder: 33 },
  { category: "North Indian Mains — Veg", department: "kitchen", name: "Kadhai Paneer", defaultPrice: 280, dietary: "veg", isMorningPreorderEligible: false, sortOrder: 34 },
  { category: "North Indian Mains — Veg", department: "kitchen", name: "Matar Paneer", defaultPrice: 250, dietary: "veg", isMorningPreorderEligible: false, sortOrder: 35 },
  { category: "North Indian Mains — Veg", department: "kitchen", name: "Paneer Butter Masala", defaultPrice: 280, dietary: "veg", isMorningPreorderEligible: false, sortOrder: 36 },
  { category: "North Indian Mains — Veg", department: "kitchen", name: "Paneer Bhurji", defaultPrice: 260, dietary: "veg", isMorningPreorderEligible: false, sortOrder: 37 },
  { category: "North Indian Mains — Veg", department: "kitchen", name: "Mix Veg Curry", defaultPrice: 210, dietary: "veg", isMorningPreorderEligible: false, sortOrder: 38 },
  { category: "North Indian Mains — Veg", department: "kitchen", name: "Jeera Aloo", defaultPrice: 160, dietary: "veg", isMorningPreorderEligible: false, sortOrder: 39 },
  { category: "North Indian Mains — Veg", department: "kitchen", name: "Aloo Gobi", defaultPrice: 190, dietary: "veg", isMorningPreorderEligible: false, sortOrder: 40 },
  { category: "North Indian Mains — Veg", department: "kitchen", name: "Chana Masala", defaultPrice: 200, dietary: "veg", isMorningPreorderEligible: false, sortOrder: 41 },
  { category: "North Indian Mains — Veg", department: "kitchen", name: "Pahadi Rajma Masala", defaultPrice: 210, dietary: "veg", isMorningPreorderEligible: false, sortOrder: 42 },
  { category: "North Indian Mains — Veg", department: "kitchen", name: "Malai Kofta", defaultPrice: 280, dietary: "veg", isMorningPreorderEligible: false, sortOrder: 43 },
  { category: "North Indian Mains — Veg", department: "kitchen", name: "Veg Thali (Complete Meal)", defaultPrice: 260, dietary: "veg", isMorningPreorderEligible: false, sortOrder: 44 },

  // North Indian Mains — Non-Veg & Egg (7 kitchen)
  { category: "North Indian Mains — Non-Veg & Egg", department: "kitchen", name: "Home-Style Chicken Curry", defaultPrice: 320, dietary: "non_veg", isMorningPreorderEligible: false, sortOrder: 51 },
  { category: "North Indian Mains — Non-Veg & Egg", department: "kitchen", name: "Butter Chicken", defaultPrice: 360, dietary: "non_veg", isMorningPreorderEligible: false, sortOrder: 52 },
  { category: "North Indian Mains — Non-Veg & Egg", department: "kitchen", name: "Kadhai Chicken", defaultPrice: 350, dietary: "non_veg", isMorningPreorderEligible: false, sortOrder: 53 },
  { category: "North Indian Mains — Non-Veg & Egg", department: "kitchen", name: "Chicken Rara", defaultPrice: 380, dietary: "non_veg", isMorningPreorderEligible: false, sortOrder: 54 },
  { category: "North Indian Mains — Non-Veg & Egg", department: "kitchen", name: "Egg Curry (2 eggs)", defaultPrice: 210, dietary: "egg", isMorningPreorderEligible: false, sortOrder: 55 },
  { category: "North Indian Mains — Non-Veg & Egg", department: "kitchen", name: "Egg Bhurji (3 eggs)", defaultPrice: 170, dietary: "egg", isMorningPreorderEligible: false, sortOrder: 56 },
  { category: "North Indian Mains — Non-Veg & Egg", department: "kitchen", name: "Chicken Thali", defaultPrice: 340, dietary: "non_veg", isMorningPreorderEligible: false, sortOrder: 57 },

  // Breads & Rice (10 kitchen)
  { category: "Breads & Rice", department: "kitchen", name: "Tawa Roti (Plain)", defaultPrice: 20, dietary: "veg", isMorningPreorderEligible: false, sortOrder: 61 },
  { category: "Breads & Rice", department: "kitchen", name: "Butter Tawa Roti", defaultPrice: 25, dietary: "veg", isMorningPreorderEligible: false, sortOrder: 62 },
  { category: "Breads & Rice", department: "kitchen", name: "Plain Tandoori Roti", defaultPrice: 25, dietary: "veg", isMorningPreorderEligible: false, sortOrder: 63 },
  { category: "Breads & Rice", department: "kitchen", name: "Butter Naan", defaultPrice: 55, dietary: "veg", isMorningPreorderEligible: false, sortOrder: 64 },
  { category: "Breads & Rice", department: "kitchen", name: "Garlic Naan", defaultPrice: 70, dietary: "veg", isMorningPreorderEligible: false, sortOrder: 65 },
  { category: "Breads & Rice", department: "kitchen", name: "Steamed Basmati Rice", defaultPrice: 130, dietary: "veg", isMorningPreorderEligible: false, sortOrder: 66 },
  { category: "Breads & Rice", department: "kitchen", name: "Jeera Rice", defaultPrice: 150, dietary: "veg", isMorningPreorderEligible: false, sortOrder: 67 },
  { category: "Breads & Rice", department: "kitchen", name: "Veg Pulao", defaultPrice: 180, dietary: "veg", isMorningPreorderEligible: false, sortOrder: 68 },
  { category: "Breads & Rice", department: "kitchen", name: "Dal Khichdi (Desi Ghee)", defaultPrice: 190, dietary: "veg", isMorningPreorderEligible: false, sortOrder: 69 },
  { category: "Breads & Rice", department: "kitchen", name: "Boondi Raita", defaultPrice: 90, dietary: "veg", isMorningPreorderEligible: false, sortOrder: 70 },
  { category: "Breads & Rice", department: "kitchen", name: "Green Salad", defaultPrice: 70, dietary: "veg", isMorningPreorderEligible: false, sortOrder: 71 },

  // Indo-Chinese (6 kitchen)
  { category: "Indo-Chinese", department: "kitchen", name: "Veg Hakka Noodles", defaultPrice: 160, dietary: "veg", isMorningPreorderEligible: false, sortOrder: 72 },
  { category: "Indo-Chinese", department: "kitchen", name: "Veg Fried Rice", defaultPrice: 160, dietary: "veg", isMorningPreorderEligible: false, sortOrder: 73 },
  { category: "Indo-Chinese", department: "kitchen", name: "Chilli Paneer (Dry/Gravy)", defaultPrice: 250, dietary: "veg", isMorningPreorderEligible: false, sortOrder: 74 },
  { category: "Indo-Chinese", department: "kitchen", name: "Honey Chilli Potato", defaultPrice: 180, dietary: "veg", isMorningPreorderEligible: false, sortOrder: 75 },
  { category: "Indo-Chinese", department: "kitchen", name: "Veg Manchurian", defaultPrice: 210, dietary: "veg", isMorningPreorderEligible: false, sortOrder: 76 },
  { category: "Indo-Chinese", department: "kitchen", name: "Steamed Veg Momos (8 pcs)", defaultPrice: 130, dietary: "veg", isMorningPreorderEligible: false, sortOrder: 77 },

  // Room Service & Hill-Station Amenities (8 room_service — routed to Front Desk ONLY)
  { category: "Room Service & Amenities", department: "room_service", name: "Room Heater (Per Night)", defaultPrice: 300, dietary: "veg", isMorningPreorderEligible: false, sortOrder: 81 },
  { category: "Room Service & Amenities", department: "room_service", name: "Extra Quilt / Razai", defaultPrice: 0, dietary: "veg", isMorningPreorderEligible: false, sortOrder: 82 },
  { category: "Room Service & Amenities", department: "room_service", name: "Extra Blanket", defaultPrice: 0, dietary: "veg", isMorningPreorderEligible: false, sortOrder: 83 },
  { category: "Room Service & Amenities", department: "room_service", name: "Extra Pillow", defaultPrice: 0, dietary: "veg", isMorningPreorderEligible: false, sortOrder: 84 },
  { category: "Room Service & Amenities", department: "room_service", name: "Hot Water Kettle / Flask", defaultPrice: 0, dietary: "veg", isMorningPreorderEligible: false, sortOrder: 85 },
  { category: "Room Service & Amenities", department: "room_service", name: "Packaged Water (1L Bottle)", defaultPrice: 25, dietary: "veg", isMorningPreorderEligible: false, sortOrder: 86 },
  { category: "Room Service & Amenities", department: "room_service", name: "Extra Bath Towel", defaultPrice: 0, dietary: "veg", isMorningPreorderEligible: false, sortOrder: 87 },
  { category: "Room Service & Amenities", department: "room_service", name: "Housekeeping / Room Clean", defaultPrice: 0, dietary: "veg", isMorningPreorderEligible: false, sortOrder: 88 },
];

export const HILL_STATION_STARTER_CATALOG: StarterMenuItem[] = RAW_HILL_STATION_STARTER_CATALOG.map(
  (item) => {
    const inferred = inferMenuItemMetadata(item.name, item.category, item.department);
    return {
      ...item,
      servicePreference: inferred.service_preference,
      pairingRole: inferred.pairing_role,
      ingredientTags: inferred.ingredient_tags,
      isCoreAlwaysOn: inferred.is_core_always_on,
    };
  },
);
