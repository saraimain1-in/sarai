/**
 * Client-safe pure helpers and lightweight DTO types for Guest Wall QR Webapp.
 * IMPORTANT: Do NOT import @sarai/shared (Zod) or @supabase/* here so browser
 * bundles stay ultra-light (< 80 KB target on flaky hill-station 4G).
 */

export type GuestDepartment = "kitchen" | "room_service";
export type GuestDeliveryMode = "live" | "morning_scheduled";
export type GuestDietaryType = "veg" | "non_veg" | "egg";
export type GuestOrderStatus = "new" | "preparing" | "ready" | "delivered" | "cancelled";
export type GuestOrderSource = "guest_qr" | "staff_manual";
export type GuestOrderContestStatus =
  | "none"
  | "contested"
  | "resolved_cancelled"
  | "resolved_kept";
export type GuestRequestKind = "food_order" | "room_service_request" | "waiter_call";
export type GuestDiningHallPolicy = "none" | "soft_nudge" | "tray_charge" | "dining_only";
export type GuestDiningMode = "room_delivery" | "dine_in";
export type GuestKitchenBoardMode = "full_menu" | "todays_board";
export type GuestCategoryEffectiveStatus =
  | "open"
  | "closed_manual"
  | "closed_long_term"
  | "closed_schedule"
  | "closed_season";
export type GuestPairingRole =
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
export type GuestServicePreference = "room_ok" | "dining_preferred";
export type GuestAlertKind =
  | "food_ready_dining"
  | "order_on_the_way"
  | "item_swap_suggestion"
  | "dining_announcement"
  | "custom";

export interface GuestAlertItemDto {
  id: string;
  order_id: string | null;
  alert_kind: GuestAlertKind;
  title: string;
  message: string;
  swap_payload?: Record<string, unknown> | null;
  guest_response?: "accepted_swap" | "declined_swap" | "acknowledged" | null;
  guest_responded_at?: string | null;
  created_at: string;
}

export interface GuestPostOrderSponsorDto {
  campaign_id: string;
  headline: string;
  body: string;
  cta_label: string;
  cta_url: string;
}

export interface GuestMenuCategoryDto {
  id: string;
  name: string;
  sort_order: number;
  available_from_time?: string | null;
  available_to_time?: string | null;
  effective_status?: GuestCategoryEffectiveStatus;
}

export interface GuestMenuItemDto {
  id: string;
  category_id: string | null;
  name: string;
  description: string | null;
  price: number;
  dietary: GuestDietaryType;
  department: GuestDepartment;
  is_available: boolean;
  is_morning_preorder_eligible: boolean;
  stock_remaining?: number | null;
  is_featured_fresh?: boolean;
  is_core_always_on?: boolean;
  is_force_on_exception?: boolean;
  hidden_reason?: string | null;
  service_preference?: GuestServicePreference;
  pairing_role?: GuestPairingRole;
  ingredient_tags?: string[];
  custom_pairing_item_ids?: string[];
}

export interface RemovedOrderItemDto {
  menu_item_id?: string | null;
  name: string;
  quantity: number;
  unit_price?: number;
  reason: string;
  removed_at?: string;
}

export interface GuestQrReadonlyDto {
  short_code: string;
  hotel_name: string;
  room_label: string;
  qr_token: string;
  qr_session_version: number;
  accepting_live_orders: boolean;
  base_prep_minutes?: number;
  kitchen_delay_minutes?: number;
  kitchen_delay_expires_at?: string | null;
  dining_hall_policy?: GuestDiningHallPolicy;
  room_service_tray_fee?: number;
  kitchen_board_mode?: GuestKitchenBoardMode;
  kitchen_announcement?: string | null;
  kitchen_announcement_expires_at?: string | null;
  reception_phone: string | null;
  wifi_ssid: string | null;
  checkout_cutoff_time: string;
  morning_slots: string[];
  categories: GuestMenuCategoryDto[];
  items: GuestMenuItemDto[];
  post_order_sponsor: GuestPostOrderSponsorDto | null;
}

export interface GuestOrderStatusItemDto {
  id: string;
  department: GuestDepartment;
  delivery_mode: GuestDeliveryMode;
  request_kind: GuestRequestKind;
  status: GuestOrderStatus;
  source?: GuestOrderSource;
  contest_status?: GuestOrderContestStatus;
  contest_reason?: string | null;
  contest_resolution_note?: string | null;
  scheduled_slot: string | null;
  total_amount: number;
  dining_mode?: GuestDiningMode;
  dine_in_arrival_minutes?: number | null;
  tray_fee_amount?: number;
  eta_minutes?: number | null;
  estimated_ready_at?: string | null;
  is_held?: boolean;
  removed_items?: RemovedOrderItemDto[];
  items: Array<{
    menu_item_id?: string;
    name: string;
    quantity: number;
    unit_price?: number;
    notes?: string | null;
  }>;
  note: string | null;
  nudge_count: number;
  last_nudged_at: string | null;
  created_at: string;
  can_nudge: boolean;
}

export interface GuestOrderStatusResponseDto {
  room_label: string;
  qr_session_version: number;
  accepting_live_orders: boolean;
  base_prep_minutes?: number;
  kitchen_delay_minutes?: number;
  kitchen_delay_expires_at?: string | null;
  orders: GuestOrderStatusItemDto[];
  guest_alerts?: GuestAlertItemDto[];
  post_order_sponsor: GuestPostOrderSponsorDto | null;
}

export interface CachedGuestSession {
  qrSessionVersion: number;
  guestName: string;
  guestPhoneE164: string;
  marketingOptIn: boolean;
  wifiPassword?: string | null;
  wifiSsid?: string | null;
  trackedOrderIds: string[];
}

export interface CartLine {
  item: GuestMenuItemDto;
  quantity: number;
}

export const GUEST_CUSTOMIZATION_CHIPS = [
  "Less spicy",
  "No onion/garlic",
  "Extra hot",
  "Sugar separate",
] as const;

export const WAITER_QUICK_NOTES = [
  "Water Bottle",
  "Room Cleaning",
  "Towel / Toiletries",
  "Extra Pillow / Quilt",
] as const;

const SESSION_PREFIX = "sarai:qr:v1:";

export function getGuestSessionStorageKey(shortCode: string): string {
  return `${SESSION_PREFIX}${shortCode}`;
}

export function normalizeGuestPhoneClient(raw: string): string | null {
  const cleaned = raw.replace(/[\s\-()]/g, "");
  let digits = cleaned;

  if (cleaned.startsWith("+91")) {
    digits = cleaned.slice(3);
  } else if (cleaned.startsWith("91") && cleaned.length === 12) {
    digits = cleaned.slice(2);
  } else if (cleaned.startsWith("0") && cleaned.length === 11) {
    digits = cleaned.slice(1);
  }

  if (!/^[6-9]\d{9}$/.test(digits)) {
    return null;
  }

  return `+91${digits}`;
}

function getStorage(storage?: Pick<Storage, "getItem" | "setItem" | "removeItem">): Pick<Storage, "getItem" | "setItem" | "removeItem"> | null {
  if (storage) return storage;
  if (typeof window !== "undefined" && window.localStorage) {
    return window.localStorage;
  }
  return null;
}

export function readCachedGuestSession(
  shortCode: string,
  expectedVersion: number,
  storage?: Pick<Storage, "getItem" | "setItem" | "removeItem">,
): CachedGuestSession | null {
  const store = getStorage(storage);
  if (!store) return null;

  try {
    const raw = store.getItem(getGuestSessionStorageKey(shortCode));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CachedGuestSession>;
    if (
      parsed.qrSessionVersion !== expectedVersion ||
      typeof parsed.guestName !== "string" ||
      typeof parsed.guestPhoneE164 !== "string"
    ) {
      store.removeItem(getGuestSessionStorageKey(shortCode));
      return null;
    }

    return {
      qrSessionVersion: parsed.qrSessionVersion,
      guestName: parsed.guestName,
      guestPhoneE164: parsed.guestPhoneE164,
      marketingOptIn: Boolean(parsed.marketingOptIn),
      wifiPassword: parsed.wifiPassword ?? null,
      wifiSsid: parsed.wifiSsid ?? null,
      trackedOrderIds: Array.isArray(parsed.trackedOrderIds)
        ? parsed.trackedOrderIds.filter((id): id is string => typeof id === "string")
        : [],
    };
  } catch {
    return null;
  }
}

export function writeCachedGuestSession(
  shortCode: string,
  session: CachedGuestSession,
  storage?: Pick<Storage, "getItem" | "setItem" | "removeItem">,
): void {
  const store = getStorage(storage);
  if (!store) return;

  try {
    store.setItem(getGuestSessionStorageKey(shortCode), JSON.stringify(session));
  } catch {
    // Ignore storage quota / private mode failures.
  }
}

export function clearCachedGuestSession(
  shortCode: string,
  storage?: Pick<Storage, "getItem" | "setItem" | "removeItem">,
): void {
  const store = getStorage(storage);
  if (!store) return;

  try {
    store.removeItem(getGuestSessionStorageKey(shortCode));
  } catch {
    // Ignore.
  }
}

export function splitCartByDepartment(
  cart: Record<string, number>,
  itemsById: Record<string, GuestMenuItemDto>,
): { kitchen: CartLine[]; roomService: CartLine[]; totalCount: number; totalAmount: number } {
  const kitchen: CartLine[] = [];
  const roomService: CartLine[] = [];
  let totalCount = 0;
  let totalAmount = 0;

  for (const [itemId, qty] of Object.entries(cart)) {
    if (!qty || qty <= 0) continue;
    const item = itemsById[itemId];
    if (!item || !item.is_available) continue;
    const line: CartLine = { item, quantity: qty };
    if (item.department === "kitchen") {
      kitchen.push(line);
    } else {
      roomService.push(line);
    }
    totalCount += qty;
    totalAmount += item.price * qty;
  }

  return { kitchen, roomService, totalCount, totalAmount };
}

export function formatOrderNote(chips: readonly string[], freeText: string): string | undefined {
  const parts: string[] = [];
  const seen = new Set<string>();

  for (const chip of chips) {
    const clean = chip.trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      parts.push(clean);
    }
  }

  const trimmed = freeText.trim();
  if (trimmed) {
    parts.push(trimmed);
  }

  if (parts.length === 0) return undefined;
  return parts.join(" · ").slice(0, 200);
}

function formatTime24To12(hhmm: string): string {
  const [hStr, mStr] = hhmm.split(":");
  const h = Number.parseInt(hStr ?? "0", 10);
  const m = Number.parseInt(mStr ?? "0", 10);
  if (Number.isNaN(h) || Number.isNaN(m)) return hhmm;
  const suffix = h >= 12 ? "PM" : "AM";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, "0")} ${suffix}`;
}

export function formatMorningSlotLabel(slot: string): string {
  const [start, end] = slot.split("-");
  if (!start || !end) return slot;
  return `${formatTime24To12(start)} – ${formatTime24To12(end)}`;
}

export function formatApproxEtaRange(etaMinutes: number): string {
  const safe = Math.max(5, Math.min(240, Math.round(etaMinutes)));
  const upper = safe + (safe >= 35 ? 10 : 5);
  return `${safe}–${upper}`;
}

export function computeNudgeCountdown(
  createdAtIso: string,
  lastNudgedAtIso: string | null,
  nowMs: number,
  etaMinutes?: number | null,
): {
  elapsedMinutes: number;
  eligible: boolean;
  minutesUntilEligible: number;
  inCooldown: boolean;
  minutesUntilNextNudge: number;
} {
  const thresholdMinutes = Math.max(20, Math.round(etaMinutes ?? 20));
  const createdMs = Date.parse(createdAtIso);
  const elapsedMs = Number.isNaN(createdMs) ? 0 : Math.max(0, nowMs - createdMs);
  const elapsedMinutes = Math.floor(elapsedMs / 60_000);
  const waitForInitialMs = Math.max(0, thresholdMinutes * 60_000 - elapsedMs);

  let waitForCooldownMs = 0;
  if (lastNudgedAtIso) {
    const lastMs = Date.parse(lastNudgedAtIso);
    if (!Number.isNaN(lastMs)) {
      waitForCooldownMs = Math.max(0, 10 * 60_000 - Math.max(0, nowMs - lastMs));
    }
  }

  return {
    elapsedMinutes,
    eligible: waitForInitialMs === 0 && waitForCooldownMs === 0,
    minutesUntilEligible: Math.ceil(waitForInitialMs / 60_000),
    inCooldown: waitForInitialMs === 0 && waitForCooldownMs > 0,
    minutesUntilNextNudge: Math.ceil(waitForCooldownMs / 60_000),
  };
}

const inrFormatter = new Intl.NumberFormat("en-IN", {
  maximumFractionDigits: 0,
});

export function formatInr(amount: number): string {
  return `₹${inrFormatter.format(amount)}`;
}

export function safeUuid(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export function playGuestAlertChime(): void {
  if (typeof window === "undefined") return;
  try {
    navigator.vibrate?.([120, 60, 120]);
  } catch {
    // Ignore vibration denial
  }
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const playTone = (freq: number, start: number, dur: number) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.08, ctx.currentTime + start);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + start + dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(ctx.currentTime + start);
      osc.stop(ctx.currentTime + start + dur);
    };
    playTone(660, 0, 0.16);
    playTone(880, 0.18, 0.22);
    window.setTimeout(() => {
      void ctx.close().catch(() => {});
    }, 600);
  } catch {
    // Ignore autoplay restrictions or headless environments
  }
}

export function formatTime24To12Short(hhmm: string): string {
  return formatTime24To12(hhmm);
}
