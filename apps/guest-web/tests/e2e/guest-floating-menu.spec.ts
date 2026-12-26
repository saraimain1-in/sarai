import { expect, test } from "@playwright/test";
import { randomUUID } from "node:crypto";

const SUPABASE_URL = process.env.SUPABASE_URL ?? "http://127.0.0.1:54321";
const SERVICE_KEY =
  process.env.SUPABASE_SERVICE_ROLE_KEY ??
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImV4cCI6MTk4MzgxMjk5Nn0.EGIM96RAZx35lJzdJsyH-qQwv8Hdp7fsn3W0YpN81IU";

async function rest<T>(
  path: string,
  options: { method?: string; body?: unknown; prefer?: string } = {},
): Promise<T> {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    method: options.method ?? "GET",
    headers: {
      apikey: SERVICE_KEY,
      Authorization: `Bearer ${SERVICE_KEY}`,
      "Content-Type": "application/json",
      ...(options.prefer ? { Prefer: options.prefer } : {}),
    },
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`PostgREST ${options.method ?? "GET"} ${path} failed (${res.status}): ${text}`);
  }
  return (text ? JSON.parse(text) : undefined) as T;
}

interface FloatingFixture {
  hotelId: string;
  roomId: string;
  shortCode: string;
  qrToken: string;
  ownerUserId: string;
  dalId: string;
  chickenId: string;
  rotiId: string;
  riceId: string;
  saladId: string;
  chaiId: string;
  parathaId: string;
  naanId: string;
  guestPhone: string;
}

let fx: FloatingFixture;

test.describe.serial("Step 7B Guest Floating Menu, Silent Pairings, Dining Steering & Alerts (390x844)", () => {
  test.beforeAll(async () => {
    const suffix = randomUUID().slice(0, 6).toUpperCase();
    const shortCode = `FLT${suffix}`;
    const guestPhone = `+919866${String(Math.floor(100000 + Math.random() * 899999))}`;

    // Create a real auth user + users row to satisfy guest_alerts.sent_by FK
    const authRes = await fetch(`${SUPABASE_URL}/auth/v1/admin/users`, {
      method: "POST",
      headers: {
        apikey: SERVICE_KEY,
        Authorization: `Bearer ${SERVICE_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        email: `desk-e2e-${suffix.toLowerCase()}@sarai.test`,
        password: "TestPassword#123",
        email_confirm: true,
      }),
    });
    const authUser = (await authRes.json()) as { id: string };
    await rest("users", {
      method: "POST",
      body: { id: authUser.id, full_name: "E2E Desk User" },
    });

    const [hotel] = await rest<Array<{ id: string }>>("hotels", {
      method: "POST",
      prefer: "return=representation",
      body: {
        name: `Midway Float ${suffix}`,
        corridor_zone: `flt-zone-${suffix.toLowerCase()}`,
        reception_phone: "+919800000088",
        wifi_ssid: "Midway-Float",
        wifi_password: "FloatWifi#2026",
        accepting_live_orders: true,
        dining_hall_policy: "none",
        room_service_tray_fee: 50,
        kitchen_board_mode: "full_menu",
        kitchen_announcement: "Hot dinner served in the Dining Hall from 8:00 PM tonight!",
        kitchen_announcement_expires_at: new Date(Date.now() + 3 * 3600_000).toISOString(),
      },
    });

    const [room] = await rest<Array<{ id: string }>>("rooms", {
      method: "POST",
      prefer: "return=representation",
      body: {
        hotel_id: hotel!.id,
        label: "201",
        tier: "deluxe",
        grid_order: 0,
        status: "vacant",
        floor_rate_off_season: 1500,
        floor_rate_peak_season: 2800,
      },
    });

    const [shortlink] = await rest<Array<{ qr_token: string }>>("qr_shortlinks", {
      method: "POST",
      prefer: "return=representation",
      body: {
        short_code: shortCode,
        hotel_id: hotel!.id,
        room_id: room!.id,
      },
    });

    // Active stay so vacant alerts aren't triggered during ordering
    await rest("stays", {
      method: "POST",
      body: {
        hotel_id: hotel!.id,
        room_id: room!.id,
        guest_name: "Aarav Float Guest",
        guest_phone_e164: guestPhone,
        nightly_tariff: 1800,
        planned_checkout_date: new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10),
        source: "walk_in",
        guest_count: 2,
        status: "active",
        checked_in_by: authUser.id,
      },
    });

    // Categories: Mains (open), Breads & Rice (open), Tandoori (closed_indefinite), Breakfast (closed_schedule)
    const nowUtc = new Date();
    const istMin = (nowUtc.getUTCHours() * 60 + nowUtc.getUTCMinutes() + 330) % 1440;
    const startH = String(Math.floor(((istMin + 180) % 1440) / 60)).padStart(2, "0");
    const endH = String(Math.floor(((istMin + 240) % 1440) / 60)).padStart(2, "0");
    const tMinus2m = new Date(Date.now() - 120_000).toISOString();
    const tMinus1m = new Date(Date.now() - 60_000).toISOString();
    const tPlus4h = new Date(Date.now() + 4 * 3600_000).toISOString();

    const [catMains] = await rest<Array<{ id: string }>>("menu_categories", {
      method: "POST",
      prefer: "return=representation",
      body: { hotel_id: hotel!.id, name: "Mains", sort_order: 0, is_active: true },
    });
    const [catBreads] = await rest<Array<{ id: string }>>("menu_categories", {
      method: "POST",
      prefer: "return=representation",
      body: { hotel_id: hotel!.id, name: "Breads & Rice", sort_order: 1, is_active: true },
    });
    const [catTandoori] = await rest<Array<{ id: string }>>("menu_categories", {
      method: "POST",
      prefer: "return=representation",
      body: {
        hotel_id: hotel!.id,
        name: "Tandoori Specials",
        sort_order: 2,
        is_active: true,
        override_status: "closed_indefinite",
        override_updated_at: tMinus2m,
      },
    });
    const [catBreakfast] = await rest<Array<{ id: string }>>("menu_categories", {
      method: "POST",
      prefer: "return=representation",
      body: {
        hotel_id: hotel!.id,
        name: "Breakfast",
        sort_order: 3,
        is_active: true,
        available_from_time: `${startH}:00:00`,
        available_to_time: `${endH}:00:00`,
        override_status: "normal",
        override_updated_at: tMinus2m,
      },
    });

    const insertItem = async (body: Record<string, unknown>) => {
      const [row] = await rest<Array<{ id: string }>>("menu_items", {
        method: "POST",
        prefer: "return=representation",
        body: { hotel_id: hotel!.id, is_available: true, department: "kitchen", ...body },
      });
      return row!.id;
    };

    const dalId = await insertItem({
      category_id: catMains!.id,
      name: "Dal Makhani",
      price: 240,
      dietary: "veg",
      is_featured_fresh: true,
      featured_fresh_until: tPlus4h,
      service_preference: "dining_preferred",
      pairing_role: "curry_gravy",
      sort_order: 1,
    });
    const chickenId = await insertItem({
      category_id: catMains!.id,
      name: "Chicken Curry",
      price: 320,
      dietary: "non_veg",
      stock_remaining: 2,
      stock_reset_at: tPlus4h,
      service_preference: "dining_preferred",
      pairing_role: "curry_gravy",
      sort_order: 2,
    });
    const rotiId = await insertItem({
      category_id: catBreads!.id,
      name: "Tawa Roti",
      price: 20,
      dietary: "veg",
      service_preference: "dining_preferred",
      pairing_role: "bread_staple",
      sort_order: 3,
    });
    const riceId = await insertItem({
      category_id: catBreads!.id,
      name: "Jeera Rice",
      price: 150,
      dietary: "veg",
      service_preference: "dining_preferred",
      pairing_role: "rice_staple",
      sort_order: 4,
    });
    const saladId = await insertItem({
      category_id: catBreads!.id,
      name: "Green Salad",
      price: 70,
      dietary: "veg",
      service_preference: "room_ok",
      pairing_role: "accompaniment",
      sort_order: 5,
    });
    // Masala Chai Force ON inside scheduled-closed Breakfast!
    const chaiId = await insertItem({
      category_id: catBreakfast!.id,
      name: "Masala Chai",
      price: 40,
      dietary: "veg",
      service_preference: "room_ok",
      pairing_role: "hot_drink",
      is_core_always_on: true,
      force_available_at: tMinus1m,
      force_available_until: tPlus4h,
      sort_order: 6,
    });
    const parathaId = await insertItem({
      category_id: catBreakfast!.id,
      name: "Aloo Paratha",
      price: 110,
      dietary: "veg",
      service_preference: "dining_preferred",
      pairing_role: "breakfast_tiffin",
      sort_order: 7,
    });
    const naanId = await insertItem({
      category_id: catTandoori!.id,
      name: "Butter Naan",
      price: 60,
      dietary: "veg",
      service_preference: "dining_preferred",
      pairing_role: "bread_staple",
      sort_order: 8,
    });

    fx = {
      hotelId: hotel!.id,
      roomId: room!.id,
      shortCode,
      qrToken: shortlink!.qr_token,
      ownerUserId: authUser.id,
      dalId,
      chickenId,
      rotiId,
      riceId,
      saladId,
      chaiId,
      parathaId,
      naanId,
      guestPhone,
    };
  });

  test.afterAll(async () => {
    if (!fx) return;
    await rest(`hotels?id=eq.${fx.hotelId}`, { method: "DELETE" }).catch(() => {});
    await fetch(`${SUPABASE_URL}/auth/v1/admin/users/${fx.ownerUserId}`, {
      method: "DELETE",
      headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` },
    }).catch(() => {});
  });

  test("FLT-01: announcement, Fresh Now hero, ONLY 2 LEFT cap, closed/scheduled/exception categories, and silent inline + cart pairings", async ({
    page,
  }) => {
    await page.goto(`/c/${fx.shortCode}`, { waitUntil: "networkidle" });

    // Live announcement banner
    await expect(page.getByTestId("kitchen-announcement-banner")).toContainText("8:00 PM");

    // Fresh Right Now hero strip shows Dal Makhani (Fresh) & Chicken Curry (Only 2 left)
    const hero = page.getByTestId("fresh-hero-section");
    await expect(hero).toBeVisible();
    await expect(hero.getByTestId(`fresh-hero-item-${fx.dalId}`)).toBeVisible();
    await expect(hero.getByTestId(`fresh-hero-item-${fx.chickenId}`)).toContainText("ONLY 2 LEFT");

    // Long-term closed Tandoori category is completely hidden
    await expect(page.getByText("Tandoori Specials")).toHaveCount(0);
    await expect(page.getByText("Butter Naan")).toHaveCount(0);

    // Scheduled-closed Breakfast is collapsed at bottom, while Force-ON Masala Chai is active!
    await expect(page.getByTestId("scheduled-closed-categories")).toContainText("Breakfast");
    await expect(page.getByTestId(`menu-item-${fx.chaiId}`)).toBeVisible();
    await expect(page.getByTestId(`menu-item-${fx.parathaId}`)).toHaveCount(0);

    // Stock cap: add Chicken Curry twice -> + button disables at 2
    const chickenRow = page.getByTestId(`menu-item-${fx.chickenId}`);
    await chickenRow.getByRole("button", { name: "+ ADD" }).click();
    await chickenRow.getByRole("button", { name: /Add one more Chicken Curry/i }).click();
    await expect(
      chickenRow.getByRole("button", { name: /Add one more Chicken Curry/i }),
    ).toBeDisabled();

    // Add Dal Makhani -> silent inline PAIR WITH strip appears with Roti, Rice & Salad
    const dalRow = page.getByTestId(`menu-item-${fx.dalId}`);
    await dalRow.getByRole("button", { name: "+ ADD" }).click();
    const pairStrip = page.getByTestId("inline-pairing-strip");
    await expect(pairStrip).toBeVisible();
    await expect(pairStrip.getByTestId(`inline-pair-add-${fx.rotiId}`)).toBeVisible();
    await expect(pairStrip.getByTestId(`inline-pair-add-${fx.riceId}`)).toBeVisible();
    await expect(pairStrip.getByTestId(`inline-pair-add-${fx.saladId}`)).toBeVisible();

    // 1-tap add Tawa Roti from inline strip
    await pairStrip.getByTestId(`inline-pair-add-${fx.rotiId}`).click();

    // Open cart drawer -> Complete Your Meal rail suggests Rice / Salad (NOT Roti already in cart)
    await page.getByTestId("sticky-cart-bar").click();
    const cartRail = page.getByTestId("cart-pairing-rail");
    await expect(cartRail).toBeVisible();
    await expect(cartRail.getByTestId(`cart-pair-add-${fx.riceId}`)).toBeVisible();

    // policy='none' -> dining steering box MUST NOT appear
    await expect(page.getByTestId("dining-steering-box")).toHaveCount(0);
  });

  test("FLT-02: hotel-configured tray_charge and dining_only steering + Dine In badge on Order Tracker", async ({
    page,
  }) => {
    await rest(`hotels?id=eq.${fx.hotelId}`, {
      method: "PATCH",
      body: { dining_hall_policy: "tray_charge", room_service_tray_fee: 50 },
    });

    await page.goto(`/c/${fx.shortCode}`, { waitUntil: "networkidle" });

    // Add Dal Makhani (₹240, dining_preferred)
    await page.getByTestId(`menu-item-${fx.dalId}`).getByRole("button", { name: "+ ADD" }).click();
    await page.getByTestId("sticky-cart-bar").click();

    const steering = page.getByTestId("dining-steering-box");
    await expect(steering).toBeVisible();

    // Default is Dine in Restaurant (₹240, no tray fee)
    await expect(page.getByTestId("cart-total-amount")).toContainText("240");

    // Switching to Serve in Room adds ₹50 tray fee -> ₹290
    await page.getByTestId("dining-mode-room-delivery").click();
    await expect(page.getByTestId("cart-total-amount")).toContainText("290");

    // Switch back to Dine in Restaurant, pick 15 min & submit order
    await page.getByTestId("dining-mode-dine-in").click();
    await page.getByTestId("arrival-mins-15").click();
    await expect(page.getByTestId("cart-total-amount")).toContainText("240");
    await page.getByTestId("submit-order-btn").click();

    // Identity gate
    await page.getByPlaceholder("e.g. Aarav Sharma").fill("Aarav Float");
    await page.locator("#guest-phone-input").fill(fx.guestPhone.slice(3));
    await page.getByRole("button", { name: /CONTINUE/i }).click();

    await expect(page.getByTestId("guest-order-tracker")).toBeVisible();
    await expect(page.getByTestId("guest-order-tracker")).toContainText("DINE IN · 15 MIN");

    // Switch hotel to dining_only -> Serve in Room button is disabled for Dal Makhani
    await rest(`hotels?id=eq.${fx.hotelId}`, {
      method: "PATCH",
      body: { dining_hall_policy: "dining_only" },
    });
    await page.goto(`/c/${fx.shortCode}`, { waitUntil: "networkidle" });
    await page.getByTestId(`menu-item-${fx.dalId}`).getByRole("button", { name: "+ ADD" }).click();
    await page.getByTestId("sticky-cart-bar").click();
    await expect(page.getByTestId("dining-mode-room-delivery")).toBeDisabled();
  });

  test("FLT-03: live Front Desk guest alert appears on Guest Webapp and guest accepts swap", async ({
    page,
  }) => {
    const [alert] = await rest<Array<{ id: string }>>("guest_alerts", {
      method: "POST",
      prefer: "return=representation",
      body: {
        hotel_id: fx.hotelId,
        room_id: fx.roomId,
        qr_session_version: 1,
        alert_kind: "item_swap_suggestion",
        title: "Chef Swap Suggestion",
        message: "Mutton finished — swap with fresh Dal Makhani?",
        swap_payload: { suggested_item: "Dal Makhani" },
        sent_by: fx.ownerUserId,
        sent_by_role: "front_desk",
      },
    });

    await page.goto(`/c/${fx.shortCode}`, { waitUntil: "networkidle" });
    const banner = page.getByTestId("guest-desk-alert-banner");
    await expect(banner).toBeVisible();
    await expect(banner).toContainText("Dal Makhani");

    await page.getByTestId(`alert-accept-${alert!.id}`).click();
    await expect(page.getByTestId("guest-desk-alert-banner")).toHaveCount(0);

    const [updated] = await rest<Array<{ guest_response: string | null }>>(
      `guest_alerts?id=eq.${alert!.id}&select=guest_response`,
    );
    expect(updated?.guest_response).toBe("accepted_swap");
  });
});
