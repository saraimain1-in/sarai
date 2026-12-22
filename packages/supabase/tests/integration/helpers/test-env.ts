import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { Client as PgClient } from "pg";
import { randomUUID } from "node:crypto";

// Standard deterministic local Supabase demo credentials (127.0.0.1:54321 / 54322).
export const SUPABASE_URL = process.env.SUPABASE_URL ?? "http://127.0.0.1:54321";
export const SUPABASE_ANON_KEY =
  process.env.SUPABASE_ANON_KEY ??
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0";
export const SUPABASE_SERVICE_ROLE_KEY =
  process.env.SUPABASE_SERVICE_ROLE_KEY ??
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImV4cCI6MTk4MzgxMjk5Nn0.EGIM96RAZx35lJzdJsyH-qQwv8Hdp7fsn3W0YpN81IU";
export const SUPABASE_DB_URL =
  process.env.SUPABASE_DB_URL ?? "postgresql://postgres:postgres@127.0.0.1:54322/postgres";

export interface RoleSession {
  userId: string;
  email: string;
  phone: string;
  client: SupabaseClient;
  membershipId: string;
}

export interface HotelFixture {
  hotelId: string;
  rooms: {
    r101: { id: string; shortCode: string; qrToken: string };
    r102: { id: string; shortCode: string; qrToken: string };
    r103: { id: string; shortCode: string; qrToken: string };
  };
  menu: {
    chaiId: string; // kitchen, live + morning eligible, ₹40
    parathaId: string; // kitchen, live + morning eligible, ₹120
    quiltId: string; // room_service, ₹0
  };
}

export interface TestEnv {
  service: SupabaseClient;
  anon: SupabaseClient;
  pg: PgClient;
  hotelA: HotelFixture;
  hotelB: HotelFixture;
  ownerA1: RoleSession;
  ownerA2: RoleSession;
  frontDeskA: RoleSession;
  kitchenA: RoleSession;
  ownerB: RoleSession;
  frontDeskB: RoleSession;
  campaignId: string;
  cleanup: () => Promise<void>;
}

function makeClient(key: string): SupabaseClient {
  return createClient(SUPABASE_URL, key, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
}

function randomPhone(seed: number): string {
  // Deterministic valid Indian mobile starting with 9, 8, or 7
  const suffix = String(Math.floor(10000000 + Math.random() * 89999999));
  return `+919${seed}${suffix}`;
}

async function createAuthUser(
  service: SupabaseClient,
  pg: PgClient,
  label: string,
  phone: string,
): Promise<{ userId: string; email: string; client: SupabaseClient }> {
  const email = `${label}-${randomUUID().slice(0, 8)}@sarai.test`;
  const password = `SaraiTest!${randomUUID().slice(0, 8)}`;

  const { data, error } = await service.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
  });
  if (error || !data.user) {
    throw new Error(`Failed to create auth user ${label}: ${error?.message}`);
  }

  await pg.query(
    `INSERT INTO public.users (id, phone_e164, full_name) VALUES ($1, $2, $3)`,
    [data.user.id, phone, label],
  );

  const client = makeClient(SUPABASE_ANON_KEY);
  const { error: signInErr } = await client.auth.signInWithPassword({ email, password });
  if (signInErr) {
    throw new Error(`Failed to sign in ${label}: ${signInErr.message}`);
  }

  return { userId: data.user.id, email, client };
}

async function seedHotel(pg: PgClient, name: string, corridorZone: string): Promise<HotelFixture> {
  const shortPrefix = randomUUID().slice(0, 6);
  const hotelRes = await pg.query<{ id: string }>(
    `INSERT INTO public.hotels (
       name, corridor_zone, reception_phone, wifi_ssid, wifi_password,
       active_season, grace_window_minutes, checkout_cutoff_time, overstay_escalation_time,
       accepting_live_orders, return_code_discount_pct
     ) VALUES ($1, $2, '+919800000001', 'Midway-WiFi', 'snowy-peaks-2026', 'off_season', 10, '11:00:00', '14:00:00', true, 10)
     RETURNING id`,
    [name, corridorZone],
  );
  const hotelId = hotelRes.rows[0]!.id;

  const makeRoom = async (label: string, gridOrder: number) => {
    const r = await pg.query<{ id: string }>(
      `INSERT INTO public.rooms (hotel_id, label, tier, grid_order, status, floor_rate_off_season, floor_rate_peak_season)
       VALUES ($1, $2, 'deluxe', $3, 'vacant', 1500, 3000)
       RETURNING id`,
      [hotelId, label, gridOrder],
    );
    const roomId = r.rows[0]!.id;
    const shortCode = `${shortPrefix}-${label}`;
    const q = await pg.query<{ qr_token: string }>(
      `INSERT INTO public.qr_shortlinks (short_code, hotel_id, room_id)
       VALUES ($1, $2, $3)
       RETURNING qr_token`,
      [shortCode, hotelId, roomId],
    );
    return { id: roomId, shortCode, qrToken: q.rows[0]!.qr_token };
  };

  const r101 = await makeRoom("101", 1);
  const r102 = await makeRoom("102", 2);
  const r103 = await makeRoom("103", 3);

  const catRes = await pg.query<{ id: string }>(
    `INSERT INTO public.menu_categories (hotel_id, name, sort_order) VALUES ($1, 'All Day', 1) RETURNING id`,
    [hotelId],
  );
  const catId = catRes.rows[0]!.id;

  const chai = await pg.query<{ id: string }>(
    `INSERT INTO public.menu_items (hotel_id, category_id, name, price, dietary, department, is_available, is_morning_preorder_eligible)
     VALUES ($1, $2, 'Masala Chai', 40, 'veg', 'kitchen', true, true) RETURNING id`,
    [hotelId, catId],
  );
  const paratha = await pg.query<{ id: string }>(
    `INSERT INTO public.menu_items (hotel_id, category_id, name, price, dietary, department, is_available, is_morning_preorder_eligible)
     VALUES ($1, $2, 'Aloo Paratha', 120, 'veg', 'kitchen', true, true) RETURNING id`,
    [hotelId, catId],
  );
  const quilt = await pg.query<{ id: string }>(
    `INSERT INTO public.menu_items (hotel_id, category_id, name, price, dietary, department, is_available, is_morning_preorder_eligible)
     VALUES ($1, $2, 'Extra Quilt', 0, 'veg', 'room_service', true, false) RETURNING id`,
    [hotelId, catId],
  );

  return {
    hotelId,
    rooms: { r101, r102, r103 },
    menu: {
      chaiId: chai.rows[0]!.id,
      parathaId: paratha.rows[0]!.id,
      quiltId: quilt.rows[0]!.id,
    },
  };
}

async function addMembership(
  pg: PgClient,
  hotelId: string,
  userId: string,
  role: "owner" | "front_desk" | "kitchen",
  phone: string,
  alertPrefs: Record<string, boolean> = { fcm: true, telegram: true, crimson_alarm: true },
): Promise<string> {
  const res = await pg.query<{ id: string }>(
    `INSERT INTO public.hotel_memberships (hotel_id, user_id, role, status, staff_phone_e164, display_name, alert_prefs)
     VALUES ($1, $2, $3, 'active', $4, $5, $6::jsonb)
     RETURNING id`,
    [hotelId, userId, role, phone, role, JSON.stringify(alertPrefs)],
  );
  return res.rows[0]!.id;
}

export async function createTestEnv(): Promise<TestEnv> {
  const service = makeClient(SUPABASE_SERVICE_ROLE_KEY);
  const anon = makeClient(SUPABASE_ANON_KEY);
  const pg = new PgClient(SUPABASE_DB_URL);
  await pg.connect();

  const hotelA = await seedHotel(pg, `Hotel Midway Test ${randomUUID().slice(0, 4)}`, "dhanaulti");
  const hotelB = await seedHotel(pg, `Hotel Kanatal Test ${randomUUID().slice(0, 4)}`, "kanatal");

  const campaignRes = await pg.query<{ id: string }>(
    `INSERT INTO public.sponsor_campaigns (corridor_zone, placement, headline, body, cta_label, cta_url, is_active)
     VALUES ('dhanaulti', 'below_rooms', 'Linen Supply Offer', 'Fresh hotel linen delivery in Dhanaulti.', 'View Deal', 'https://example.com/linen', true)
     RETURNING id`,
  );
  const campaignId = campaignRes.rows[0]!.id;

  const pA1 = randomPhone(1);
  const pA2 = randomPhone(2);
  const pFD = randomPhone(3);
  const pK = randomPhone(4);
  const pB1 = randomPhone(5);
  const pBFD = randomPhone(6);

  const uA1 = await createAuthUser(service, pg, "owner-a1", pA1);
  const uA2 = await createAuthUser(service, pg, "owner-a2", pA2);
  const uFD = await createAuthUser(service, pg, "desk-a", pFD);
  const uK = await createAuthUser(service, pg, "kitchen-a", pK);
  const uB1 = await createAuthUser(service, pg, "owner-b", pB1);
  const uBFD = await createAuthUser(service, pg, "desk-b", pBFD);

  const mA1 = await addMembership(pg, hotelA.hotelId, uA1.userId, "owner", pA1, {
    fcm: true,
    telegram: true,
    crimson_alarm: true,
  });
  const mA2 = await addMembership(pg, hotelA.hotelId, uA2.userId, "owner", pA2, {
    fcm: true,
    telegram: false, // Independent alert preference test!
    crimson_alarm: true,
  });
  const mFD = await addMembership(pg, hotelA.hotelId, uFD.userId, "front_desk", pFD);
  const mK = await addMembership(pg, hotelA.hotelId, uK.userId, "kitchen", pK);
  const mB1 = await addMembership(pg, hotelB.hotelId, uB1.userId, "owner", pB1);
  const mBFD = await addMembership(pg, hotelB.hotelId, uBFD.userId, "front_desk", pBFD);

  const cleanup = async () => {
    const userIds = [uA1.userId, uA2.userId, uFD.userId, uK.userId, uB1.userId, uBFD.userId];
    // Bypass append-only trigger strictly for test fixture cleanup? Actually hotel CASCADE won't delete
    // logs if trigger fires on DELETE. Temporarily disable trigger only in cleanup on our own hotel rows.
    await pg.query(`ALTER TABLE public.hotel_activity_logs DISABLE TRIGGER trg_hotel_activity_logs_immutable`);
    await pg.query(`DELETE FROM public.hotels WHERE id IN ($1, $2)`, [hotelA.hotelId, hotelB.hotelId]);
    await pg.query(`ALTER TABLE public.hotel_activity_logs ENABLE TRIGGER trg_hotel_activity_logs_immutable`);
    await pg.query(`DELETE FROM public.sponsor_campaigns WHERE id = $1`, [campaignId]);
    for (const id of userIds) {
      await service.auth.admin.deleteUser(id).catch(() => {});
    }
    await pg.end();
  };

  return {
    service,
    anon,
    pg,
    hotelA,
    hotelB,
    ownerA1: { ...uA1, phone: pA1, membershipId: mA1 },
    ownerA2: { ...uA2, phone: pA2, membershipId: mA2 },
    frontDeskA: { ...uFD, phone: pFD, membershipId: mFD },
    kitchenA: { ...uK, phone: pK, membershipId: mK },
    ownerB: { ...uB1, phone: pB1, membershipId: mB1 },
    frontDeskB: { ...uBFD, phone: pBFD, membershipId: mBFD },
    campaignId,
    cleanup,
  };
}

export function tomorrowIstDate(): string {
  const ist = new Date(Date.now() + 5.5 * 60 * 60 * 1000 + 24 * 60 * 60 * 1000);
  return ist.toISOString().slice(0, 10);
}

export function todayIstDate(): string {
  const ist = new Date(Date.now() + 5.5 * 60 * 60 * 1000);
  return ist.toISOString().slice(0, 10);
}
