import { expect, test } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { gzipSync } from "node:zlib";

const SUPABASE_URL = process.env.SUPABASE_URL ?? "http://127.0.0.1:54321";
const SERVICE_KEY =
  process.env.SUPABASE_SERVICE_ROLE_KEY ??
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImV4cCI6MTk4MzgxMjk5Nn0.EGIM96RAZx35lJzdJsyH-qQwv8Hdp7fsn3W0YpN81IU";

const WIFI_SECRET = "MidwayPeak#2026!";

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

interface SeedFixture {
  hotelId: string;
  roomId: string;
  roomLabel: string;
  shortCode: string;
  qrToken: string;
  corridorZone: string;
  catHotId: string;
  catSvcId: string;
  chaiId: string;
  maggiId: string;
  oosId: string;
  quiltId: string;
  guestPhone: string;
}

let fx: SeedFixture;

test.describe.serial("Step 3 Guest Wall QR Webapp E2E (390x844 mobile)", () => {
  test.beforeAll(async () => {
    const suffix = randomUUID().slice(0, 6).toUpperCase();
    const corridorZone = `e2e-zone-${suffix.toLowerCase()}`;
    const shortCode = `E2E${suffix}`;
    const roomLabel = "104";
    const guestPhone = `+919877${String(Math.floor(100000 + Math.random() * 899999))}`;

    const [hotel] = await rest<Array<{ id: string }>>("hotels", {
      method: "POST",
      prefer: "return=representation",
      body: {
        name: `Hotel Midway ${suffix}`,
        corridor_zone: corridorZone,
        reception_phone: "+919800000099",
        wifi_ssid: "Midway-Guest-5G",
        wifi_password: WIFI_SECRET,
        accepting_live_orders: true,
        checkout_cutoff_time: "11:00:00",
        grace_window_minutes: 10,
      },
    });

    const [room] = await rest<Array<{ id: string }>>("rooms", {
      method: "POST",
      prefer: "return=representation",
      body: {
        hotel_id: hotel!.id,
        label: roomLabel,
        tier: "deluxe",
        grid_order: 0,
        status: "vacant",
        floor_rate_off_season: 1500,
        floor_rate_peak_season: 3000,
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

    const [catHot] = await rest<Array<{ id: string }>>("menu_categories", {
      method: "POST",
      prefer: "return=representation",
      body: { hotel_id: hotel!.id, name: "Hot Drinks", sort_order: 0, is_active: true },
    });
    const [catSvc] = await rest<Array<{ id: string }>>("menu_categories", {
      method: "POST",
      prefer: "return=representation",
      body: { hotel_id: hotel!.id, name: "Room Comfort", sort_order: 1, is_active: true },
    });

    const [chai] = await rest<Array<{ id: string }>>("menu_items", {
      method: "POST",
      prefer: "return=representation",
      body: {
        hotel_id: hotel!.id,
        category_id: catHot!.id,
        name: "Masala Chai",
        description: "Ginger cardamom tea",
        price: 40,
        dietary: "veg",
        department: "kitchen",
        is_available: true,
        is_morning_preorder_eligible: true,
        sort_order: 0,
      },
    });
    const [maggi] = await rest<Array<{ id: string }>>("menu_items", {
      method: "POST",
      prefer: "return=representation",
      body: {
        hotel_id: hotel!.id,
        category_id: catHot!.id,
        name: "Pahadi Maggi",
        description: "Hot mountain noodles",
        price: 80,
        dietary: "veg",
        department: "kitchen",
        is_available: true,
        is_morning_preorder_eligible: false,
        sort_order: 1,
      },
    });
    const [oos] = await rest<Array<{ id: string }>>("menu_items", {
      method: "POST",
      prefer: "return=representation",
      body: {
        hotel_id: hotel!.id,
        category_id: catHot!.id,
        name: "Sold Out Kulhad Milk",
        price: 60,
        dietary: "veg",
        department: "kitchen",
        is_available: false,
        sort_order: 2,
      },
    });
    const [quilt] = await rest<Array<{ id: string }>>("menu_items", {
      method: "POST",
      prefer: "return=representation",
      body: {
        hotel_id: hotel!.id,
        category_id: catSvc!.id,
        name: "Extra Quilt",
        price: 0,
        dietary: "veg",
        department: "room_service",
        is_available: true,
        sort_order: 0,
      },
    });

    fx = {
      hotelId: hotel!.id,
      roomId: room!.id,
      roomLabel,
      shortCode,
      qrToken: shortlink!.qr_token,
      corridorZone,
      catHotId: catHot!.id,
      catSvcId: catSvc!.id,
      chaiId: chai!.id,
      maggiId: maggi!.id,
      oosId: oos!.id,
      quiltId: quilt!.id,
      guestPhone,
    };
  });

  test.afterAll(async () => {
    if (!fx) return;
    await rest(`sponsor_campaigns?corridor_zone=eq.${encodeURIComponent(fx.corridorZone)}`, {
      method: "DELETE",
    });
    await rest(`platform_guests?guest_name=eq.${encodeURIComponent("E2E Guest")}`, {
      method: "DELETE",
    });
    // hotel_activity_logs is strictly append-only (trg_hotel_activity_logs_immutable),
    // so PostgREST DELETE on a hotel that generated forensic audit rows returns 42501.
    try {
      await rest(`hotels?id=eq.${fx.hotelId}`, { method: "DELETE" });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "";
      if (!msg.includes("hotel_activity_logs is append-only")) {
        throw err;
      }
    }
  });

  test("E2E-01: read-only scan leaks zero wifi_password in DOM/RSC, fires 0 alerts/nudges, zero @supabase/zod in client JS, and app assets < 80 KB gzipped", async ({
    page,
    request,
  }) => {
    const jsResponses: Array<{ url: string; body: string; gzipBytes: number }> = [];
    const cssResponses: Array<{ url: string; gzipBytes: number }> = [];

    page.on("response", async (res) => {
      const url = res.url();
      const ct = res.headers()["content-type"] ?? "";
      if (url.includes("/_next/static/") && ct.includes("javascript")) {
        const buf = await res.body().catch(() => Buffer.alloc(0));
        jsResponses.push({
          url,
          body: buf.toString("utf8"),
          gzipBytes: gzipSync(buf).byteLength,
        });
      } else if (url.includes("/_next/static/") && ct.includes("text/css")) {
        const buf = await res.body().catch(() => Buffer.alloc(0));
        cssResponses.push({
          url,
          gzipBytes: gzipSync(buf).byteLength,
        });
      }
    });

    // Verify /c/<short_code> redirects (307/302) to ephemeral /s/vc_<token> with no-store
    const redirectRes = await request.get(`/c/${fx.shortCode}`, { maxRedirects: 0 });
    expect([302, 307]).toContain(redirectRes.status());
    const location = redirectRes.headers()["location"] ?? "";
    expect(location).toMatch(/\/s\/vc_[0-9a-f-]{36}/i);
    const cacheCtrl = redirectRes.headers()["cache-control"] ?? "";
    expect(cacheCtrl.toLowerCase()).toContain("no-store");

    // Inspect raw SSR HTML + embedded Next.js RSC payload directly on the resolved /s/ URL
    const htmlRes = await request.get(location);
    expect(htmlRes.status()).toBe(200);
    const rawHtml = await htmlRes.text();
    expect(rawHtml).not.toContain(WIFI_SECRET);
    const htmlGzipBytes = gzipSync(Buffer.from(rawHtml, "utf8")).byteLength;

    await page.goto(`/c/${fx.shortCode}`, { waitUntil: "networkidle" });
    expect(page.url()).toMatch(/\/s\/vc_[0-9a-f-]{36}/i);
    await expect(page.getByText(`ROOM ${fx.roomLabel}`)).toBeVisible();
    await expect(page.getByText("Masala Chai")).toBeVisible();
    await expect(page.getByText("OUT OF STOCK")).toBeVisible();
    expect(await page.content()).not.toContain(WIFI_SECRET);

    // Zero serif font assertion
    const computedFont = await page.evaluate(() =>
      window.getComputedStyle(document.body).fontFamily.toLowerCase(),
    );
    expect(computedFont).not.toContain("georgia");
    expect(computedFont).not.toContain("times");
    expect(computedFont).not.toContain("playfair");

    // Zero @supabase or zod runtime in loaded client JS chunks
    for (const chunk of jsResponses) {
      expect(chunk.body).not.toContain("@supabase/supabase-js");
      expect(chunk.body).not.toContain("handleQrActionInputSchema");
      expect(chunk.body).not.toContain("supabase-demo");
    }

    // Budget assertion: app-owned CSS + app chunks + SSR HTML gzipped < 80 KB
    // Identify framework chunks (React/Next runtime) vs app chunks by content fingerprint.
    const appJsGzip = jsResponses
      .filter((c) => c.body.includes("sarai:qr:v1:") || c.body.includes("UNLOCK WI-FI"))
      .reduce((sum, c) => sum + c.gzipBytes, 0);
    const cssGzip = cssResponses.reduce((sum, c) => sum + c.gzipBytes, 0);
    const appTotalGzip = appJsGzip + cssGzip + htmlGzipBytes;
    const totalAllJsGzip = jsResponses.reduce((sum, c) => sum + c.gzipBytes, 0);
    console.log(
      `[BUDGET] appJsGzip=${appJsGzip}B cssGzip=${cssGzip}B htmlGzip=${htmlGzipBytes}B appTotalGzip=${appTotalGzip}B (allJsInclNextReact=${totalAllJsGzip}B)`,
    );
    expect(appTotalGzip).toBeLessThan(80 * 1024);

    // Zero alerts & zero desk nudges in Postgres after passive scan
    const alerts = await rest<Array<{ id: string }>>(
      `alerts?hotel_id=eq.${fx.hotelId}&select=id`,
    );
    const nudges = await rest<Array<{ id: string }>>(
      `desk_nudges?hotel_id=eq.${fx.hotelId}&select=id`,
    );
    expect(alerts.length).toBe(0);
    expect(nudges.length).toBe(0);
  });

  test("E2E-02: invalid short code renders 0px fallback and invalid API POSTs leak zero stack traces or DB internals", async ({
    page,
    request,
  }) => {
    await page.goto("/c/INVALID999");
    await expect(page.getByText("QR Sticker Not Recognized")).toBeVisible();

    for (const [route, payload] of [
      ["/api/qr/action", { action_type: "invalid" }],
      ["/api/qr/orders", { qr_token: "bad" }],
      ["/api/qr/nudge", { order_id: "bad" }],
    ] as const) {
      const res = await request.post(route, { data: payload });
      expect(res.status()).toBe(400);
      const bodyText = await res.text();
      expect(bodyText).not.toMatch(/postgres|syntax error|stack|pg_proc|node_modules/i);
      const parsed = JSON.parse(bodyText) as { error?: { code?: string; message?: string } };
      expect(parsed.error?.code).toBe("INVALID_REQUEST");
      expect(typeof parsed.error?.message).toBe("string");
    }
  });

  test("E2E-03: first-action gate (DPDP unchecked by default) unlocks Wi-Fi with 0 orders and creates pending_grace alert", async ({
    page,
  }) => {
    await page.goto(`/c/${fx.shortCode}`);
    await page.getByTestId("unlock-wifi-btn").click();

    const optInCheckbox = page.locator("#guest-dpdp-optin");
    await expect(optInCheckbox).toBeVisible();
    await expect(optInCheckbox).not.toBeChecked();

    await page.locator("#guest-name-input").fill("E2E Guest");
    await page.locator("#guest-phone-input").fill(fx.guestPhone.slice(3));
    await page.getByRole("button", { name: "CONTINUE →" }).click();

    await expect(page.getByTestId("wifi-password-revealed")).toHaveText(WIFI_SECRET);

    const orders = await rest<Array<{ id: string }>>(
      `orders?hotel_id=eq.${fx.hotelId}&select=id`,
    );
    expect(orders.length).toBe(0);

    const sessions = await rest<Array<{ wifi_unlock_count: number }>>(
      `qr_sessions?room_id=eq.${fx.roomId}&select=wifi_unlock_count`,
    );
    expect(sessions[0]?.wifi_unlock_count).toBe(1);

    const alerts = await rest<Array<{ status: string; alert_type: string }>>(
      `alerts?room_id=eq.${fx.roomId}&select=status,alert_type`,
    );
    expect(alerts.length).toBe(1);
    expect(alerts[0]?.status).toBe("pending_grace");

    const pgGuest = await rest<
      Array<{ sarai_marketing_opt_in: boolean; raw_phone_e164: string | null }>
    >(`platform_guests?guest_name=eq.${encodeURIComponent("E2E Guest")}&select=sarai_marketing_opt_in,raw_phone_e164`);
    expect(pgGuest[0]?.sarai_marketing_opt_in).toBe(false);
    expect(pgGuest[0]?.raw_phone_e164).toBeNull();
  });

  test("E2E-04: Call Waiter without re-prompt, floating MENU jump, cart customization, idempotent retry, live status & post-order ad slot collapse", async ({
    page,
    request,
  }) => {
    await page.addInitScript(
      ({ key, value }) => {
        window.localStorage.setItem(key, JSON.stringify(value));
      },
      {
        key: `sarai:qr:v1:${fx.shortCode}`,
        value: {
          qrSessionVersion: 1,
          guestName: "E2E Guest",
          guestPhoneE164: fx.guestPhone,
          marketingOptIn: false,
          wifiPassword: WIFI_SECRET,
          wifiSsid: "Midway-Guest-5G",
          trackedOrderIds: [],
        },
      },
    );
    await page.goto(`/c/${fx.shortCode}`);
    // Wait for Wi-Fi session hydration so no re-prompt happens
    await expect(page.getByTestId("wifi-password-revealed")).toHaveText(WIFI_SECRET);

    // Call Waiter (no identity gate re-prompt!) — auto-switches to Orders tab
    await page.getByTestId("call-waiter-btn").click();
    await page.getByRole("button", { name: "Water Bottle" }).click();
    await page.getByTestId("confirm-waiter-call-btn").click();
    await expect(page.getByTestId("guest-order-tracker")).toBeVisible();
    await expect(page.getByText("WAITER CALL")).toBeVisible();

    // Switch back to Menu tab and test searchable menu filtering
    await page.getByTestId("guest-tab-menu").click();
    const searchInput = page.getByTestId("guest-menu-search-input");
    await searchInput.fill("Chai");
    await expect(page.getByTestId(`menu-item-${fx.chaiId}`)).toBeVisible();
    await expect(page.getByTestId(`menu-item-${fx.maggiId}`)).toHaveCount(0);
    await searchInput.fill("");

    // Floating MENU jump button
    await page.getByTestId("floating-menu-jump-btn").click();
    await expect(page.getByText("JUMP TO CATEGORY")).toBeVisible();
    await page
      .getByRole("dialog", { name: "Menu Categories" })
      .getByRole("button", { name: /Hot Drinks/i })
      .click();

    // Add Masala Chai & customize
    await page.getByTestId(`menu-item-${fx.chaiId}`).getByRole("button", { name: "+ ADD" }).click();
    await page.getByTestId("sticky-cart-bar").click();
    await page.getByRole("button", { name: "Less spicy" }).click();
    await page.getByRole("button", { name: "Extra hot" }).click();
    await page.getByTestId("submit-order-btn").click();

    await expect(page.getByText("KITCHEN ORDER")).toBeVisible();
    await expect(page.getByText("Less spicy · Extra hot")).toBeVisible();

    // Post-order ad slot collapses to 0px (not rendered in DOM) when inactive
    await expect(page.getByTestId("post-order-ad-slot")).toHaveCount(0);

    // Verify idempotent retry via API returns same order_id with 0 duplicate rows
    const retryKey = randomUUID();
    const body = {
      qr_token: fx.qrToken,
      qr_session_version: 1,
      action_type: "food_order",
      department: "kitchen",
      delivery_mode: "live",
      guest_name: "E2E Guest",
      guest_phone_e164: fx.guestPhone,
      items: [
        { menu_item_id: fx.maggiId, name: "Pahadi Maggi", quantity: 1, unit_price: 80 },
      ],
      idempotency_key: retryKey,
    };
    const [r1, r2] = await Promise.all([
      request.post("/api/qr/action", { data: body }),
      request.post("/api/qr/action", { data: body }),
    ]);
    expect(r1.status()).toBe(200);
    expect(r2.status()).toBe(200);
    const j1 = (await r1.json()) as { order_id: string };
    const j2 = (await r2.json()) as { order_id: string };
    expect(j1.order_id).toBe(j2.order_id);

    const kitchenOrders = await rest<Array<{ id: string }>>(
      `orders?room_id=eq.${fx.roomId}&department=eq.kitchen&select=id`,
    );
    expect(kitchenOrders.length).toBe(2); // 1 Chai + 1 deduplicated Maggi

    // Advance Chai order new -> preparing -> delivered and verify UI tracker updates
    const chaiOrders = await rest<Array<{ id: string }>>(
      `orders?room_id=eq.${fx.roomId}&department=eq.kitchen&note=ilike.*Less spicy*&select=id`,
    );
    const chaiOrderId = chaiOrders[0]!.id;
    await rest(`orders?id=eq.${chaiOrderId}`, {
      method: "PATCH",
      body: { status: "preparing" },
    });
    await page.getByRole("button", { name: "REFRESH" }).click();
    await expect(page.getByTestId(`tracked-order-${chaiOrderId}`)).toBeVisible();

    // Activate post-order sponsor campaign -> refresh -> ad slot renders!
    await rest("sponsor_campaigns", {
      method: "POST",
      body: {
        corridor_zone: fx.corridorZone,
        placement: "guest_post_order",
        headline: "Dhanaulti Adventure Zipline",
        body: "10% off for Hotel Midway guests.",
        cta_label: "Book Slot",
        cta_url: "https://example.com/zipline",
        is_active: true,
      },
    });
    await page.getByRole("button", { name: "REFRESH" }).click();
    await expect(page.getByTestId("post-order-ad-slot")).toBeVisible();
    await expect(page.getByText("Dhanaulti Adventure Zipline")).toBeVisible();

    await rest(`orders?id=eq.${chaiOrderId}`, {
      method: "PATCH",
      body: { status: "delivered" },
    });
    await page.getByRole("button", { name: "REFRESH" }).click();
    await expect(
      page.getByTestId(`tracked-order-${chaiOrderId}`).getByText("DELIVERED"),
    ).toBeVisible();
  });

  test("E2E-05: 20-min late nudge increments nudge_count and checkout version bump triggers stale session end view with 0 new alerts", async ({
    page,
  }) => {
    // Get waiter call order (still status 'new') and backdate by 25 minutes
    const waiterOrders = await rest<Array<{ id: string }>>(
      `orders?room_id=eq.${fx.roomId}&request_kind=eq.waiter_call&select=id`,
    );
    const waiterOrderId = waiterOrders[0]!.id;
    const pastIso = new Date(Date.now() - 25 * 60_000).toISOString();
    await rest(`orders?id=eq.${waiterOrderId}`, {
      method: "PATCH",
      body: { created_at: pastIso },
    });

    await page.addInitScript(
      ({ key, value }) => {
        window.localStorage.setItem(key, JSON.stringify(value));
      },
      {
        key: `sarai:qr:v1:${fx.shortCode}`,
        value: {
          qrSessionVersion: 1,
          guestName: "E2E Guest",
          guestPhoneE164: fx.guestPhone,
          marketingOptIn: false,
          wifiPassword: WIFI_SECRET,
          wifiSsid: "Midway-Guest-5G",
          trackedOrderIds: [waiterOrderId],
        },
      },
    );
    await page.goto(`/c/${fx.shortCode}`);
    await page.getByTestId("guest-tab-orders").click();
    const nudgeBtn = page.getByTestId(`nudge-btn-${waiterOrderId}`);
    await expect(nudgeBtn).toBeVisible();
    await nudgeBtn.click();
    await expect(page.getByText("Front Desk nudged — help is on the way.")).toBeVisible();

    const updatedOrder = await rest<Array<{ nudge_count: number }>>(
      `orders?id=eq.${waiterOrderId}&select=nudge_count`,
    );
    expect(updatedOrder[0]?.nudge_count).toBe(1);

    // Count alerts before checkout/session bump
    const alertsBefore = await rest<Array<{ id: string }>>(
      `alerts?room_id=eq.${fx.roomId}&select=id`,
    );

    // Simulate checkout incrementing qr_session_version from 1 -> 2
    await rest(`rooms?id=eq.${fx.roomId}`, {
      method: "PATCH",
      body: { qr_session_version: 2 },
    });

    // Existing open tab triggers REFRESH -> receives STALE_QR_SESSION -> calm ended screen
    await page.getByRole("button", { name: "REFRESH" }).click();
    await expect(page.getByTestId("stale-session-view")).toBeVisible();
    await expect(
      page.getByText(`Your stay in Room ${fx.roomLabel} has ended`),
    ).toBeVisible();

    const alertsAfter = await rest<Array<{ id: string }>>(
      `alerts?room_id=eq.${fx.roomId}&select=id`,
    );
    expect(alertsAfter.length).toBe(alertsBefore.length);
  });

  test("E2E-06: Night Lock shows reception tel: link, checkout-capped morning pre-order (0 live outbox rows), and empty morning slot fallback", async ({
    page,
  }) => {
    await rest(`hotels?id=eq.${fx.hotelId}`, {
      method: "PATCH",
      body: { accepting_live_orders: false, checkout_cutoff_time: "08:30:00" },
    });

    await page.goto(`/c/${fx.shortCode}`);
    await expect(page.getByTestId("night-lock-banner")).toBeVisible();
    await expect(page.getByTestId("reception-call-link")).toHaveAttribute(
      "href",
      "tel:+919800000099",
    );

    // Add Chai as morning pre-order -> only 07:30-08:00 and 08:00-08:30 slots visible
    await page
      .getByTestId(`menu-item-${fx.chaiId}`)
      .getByRole("button", { name: "+ MORNING" })
      .click();
    await page.getByTestId("sticky-cart-bar").click();
    await expect(page.getByRole("button", { name: "7:30 AM – 8:00 AM" })).toBeVisible();
    await expect(page.getByRole("button", { name: "8:00 AM – 8:30 AM" })).toBeVisible();
    await expect(page.getByRole("button", { name: "9:00 AM – 9:30 AM" })).toHaveCount(0);

    await page.getByRole("button", { name: "8:00 AM – 8:30 AM" }).click();
    await page.getByTestId("submit-order-btn").click();

    // Version 2 was fresh so identity gate opens once
    await page.locator("#guest-name-input").fill("E2E Guest");
    await page.locator("#guest-phone-input").fill(fx.guestPhone.slice(3));
    await page.getByRole("button", { name: "CONTINUE →" }).click();

    await expect(
      page.getByTestId("guest-order-tracker").getByText("MORNING PRE-ORDER", { exact: true }),
    ).toBeVisible();

    const morningOrders = await rest<
      Array<{ id: string; delivery_mode: string; scheduled_slot: string }>
    >(`orders?room_id=eq.${fx.roomId}&delivery_mode=eq.morning_scheduled&select=id,delivery_mode,scheduled_slot`);
    expect(morningOrders.length).toBe(1);
    expect(morningOrders[0]?.scheduled_slot).toBe("08:00-08:30");

    // Verify 0 live notification_outbox rows generated for morning pre-order
    const outbox = await rest<Array<{ id: string }>>(
      `notification_outbox?order_id=eq.${morningOrders[0]!.id}&select=id`,
    );
    expect(outbox.length).toBe(0);

    // Refinement 2: Empty morning slot fallback when checkout_cutoff_time < 08:00
    await rest(`hotels?id=eq.${fx.hotelId}`, {
      method: "PATCH",
      body: { checkout_cutoff_time: "07:00:00" },
    });
    await page.goto(`/c/${fx.shortCode}`);
    await expect(page.getByTestId("empty-morning-slots-fallback")).toBeVisible();
    await expect(page.getByTestId("reception-call-link")).toHaveAttribute(
      "href",
      "tel:+919800000099",
    );
  });

  test("E2E-07: active stay /c -> /s/st_ link expires after checkout and repeated reloads fire 0 alerts/nudges", async ({
    page,
  }) => {
    const stayQrToken = randomUUID();
    const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);

    // Ensure we have a real public.users id for stays.checked_in_by (NOT NULL)
    let staffUsers = await rest<Array<{ id: string }>>("users?select=id&limit=1");
    let checkedInById = staffUsers[0]?.id;
    if (!checkedInById) {
      const authRes = await fetch(`${SUPABASE_URL}/auth/v1/admin/users`, {
        method: "POST",
        headers: {
          apikey: SERVICE_KEY,
          Authorization: `Bearer ${SERVICE_KEY}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          email: `e2e-staff-${randomUUID().slice(0, 8)}@sarai.test`,
          password: `SaraiE2e!${randomUUID().slice(0, 8)}`,
          email_confirm: true,
        }),
      });
      const created = (await authRes.json()) as { id: string };
      checkedInById = created.id;
      await rest("users", {
        method: "POST",
        body: { id: checkedInById, full_name: "E2E Staff" },
      });
    }

    const [stay] = await rest<Array<{ id: string }>>("stays", {
      method: "POST",
      prefer: "return=representation",
      body: {
        hotel_id: fx.hotelId,
        room_id: fx.roomId,
        guest_name: "Checkout Session Guest",
        guest_phone_e164: "+919877112233",
        guest_count: 2,
        source: "walk_in",
        nightly_tariff: 1800,
        advance_paid: 0,
        advance_payment_mode: "unpaid",
        status: "active",
        planned_checkout_date: tomorrow,
        checked_in_by: checkedInById,
        stay_qr_token: stayQrToken,
      },
    });
    await rest(`rooms?id=eq.${fx.roomId}`, {
      method: "PATCH",
      body: { status: "occupied" },
    });

    await page.goto(`/c/${fx.shortCode}`, { waitUntil: "networkidle" });
    const sessionUrl = page.url();
    expect(sessionUrl).toContain(`/s/st_${stayQrToken}`);
    await expect(page.getByText(`ROOM ${fx.roomLabel}`)).toBeVisible();

    const alertsBefore = await rest<Array<{ id: string }>>(
      `alerts?room_id=eq.${fx.roomId}&select=id`,
    );
    const nudgesBefore = await rest<Array<{ id: string }>>(
      `desk_nudges?room_id=eq.${fx.roomId}&select=id`,
    );

    // Check out the stay
    await rest(`stays?id=eq.${stay!.id}`, {
      method: "PATCH",
      body: { status: "checked_out", checked_out_at: new Date().toISOString() },
    });
    await rest(`rooms?id=eq.${fx.roomId}`, {
      method: "PATCH",
      body: { status: "cleaning" },
    });

    // Reload the exact /s/st_... link twice — must show calm ended screen & 0 new alerts/nudges
    await page.goto(sessionUrl, { waitUntil: "networkidle" });
    await expect(page.getByTestId("stale-session-view")).toBeVisible();
    await expect(
      page.getByText(`Your stay in Room ${fx.roomLabel} has ended`),
    ).toBeVisible();

    await page.reload({ waitUntil: "networkidle" });
    await expect(page.getByTestId("stale-session-view")).toBeVisible();

    const alertsAfter = await rest<Array<{ id: string }>>(
      `alerts?room_id=eq.${fx.roomId}&select=id`,
    );
    const nudgesAfter = await rest<Array<{ id: string }>>(
      `desk_nudges?room_id=eq.${fx.roomId}&select=id`,
    );
    expect(alertsAfter.length).toBe(alertsBefore.length);
    expect(nudgesAfter.length).toBe(nudgesBefore.length);
  });
});
