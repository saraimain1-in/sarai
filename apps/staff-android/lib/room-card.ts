import {
  SARAI_V2_COLORS,
  type TodayBookingSummary,
} from "@sarai/shared";

export type RoomCardCategory = "vacant" | "occupied" | "booked" | "order";
export type RoomCardFilter = "all" | RoomCardCategory;
export type RoomCardTone = "green" | "blue" | "purple" | "amber";

export interface RoomCardInput {
  id: string;
  label: string;
  status: string;
  active_floor_rate?: number;
  active_guest_name: string | null;
  active_guest_count?: number | null;
  active_planned_checkout_date?: string | null;
  today_booking?: TodayBookingSummary | null;
  pending_orders_count: number;
  oldest_pending_order_at: string | null;
  pending_order_preview?: string | null;
  has_open_alert?: boolean;
}

export interface ClassifiedRoomCard {
  category: RoomCardCategory;
  badge: string;
  tone: RoomCardTone;
  line1: string;
  line2: string;
  accentColor: string;
  borderColor: string;
  hasHighlightBorder: boolean;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function formatShortDate(isoDate: string | null | undefined): string {
  if (!isoDate) return "—";
  const parts = isoDate.slice(0, 10).split("-");
  const day = Number.parseInt(parts[2] ?? "", 10);
  const mon = Number.parseInt(parts[1] ?? "", 10);
  if (!Number.isFinite(day) || !Number.isFinite(mon) || mon < 1 || mon > 12) return isoDate;
  return `${day} ${MONTHS[mon - 1]}`;
}

function format12hTime(hhmm: string | null | undefined): string {
  if (!hhmm) return "Today";
  const [hStr, mStr] = hhmm.split(":");
  const h = Number.parseInt(hStr ?? "", 10);
  const m = Number.parseInt(mStr ?? "0", 10);
  if (!Number.isFinite(h)) return hhmm;
  const suffix = h >= 12 ? "PM" : "AM";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(Number.isFinite(m) ? m : 0).padStart(2, "0")} ${suffix}`;
}

function formatElapsedShort(iso: string | null | undefined, nowMs: number): string {
  if (!iso) return "";
  const diffMin = Math.max(0, Math.floor((nowMs - new Date(iso).getTime()) / 60_000));
  if (diffMin < 1) return "now";
  if (diffMin < 60) return `${diffMin}m`;
  const hrs = Math.floor(diffMin / 60);
  return `${hrs}h`;
}

function formatInr(n: number): string {
  return `₹${Math.round(n).toLocaleString("en-IN")}`;
}

/**
 * Priority: order > occupied > booked (today ONLY) > vacant.
 * Guarantees 100% consistent 4-category cards across Home (Owner + Front Desk).
 */
export function classifyRoomCard(
  room: RoomCardInput,
  nowMs: number,
  lang: "en" | "hi" = "en",
): ClassifiedRoomCard {
  if (room.pending_orders_count > 0) {
    const elapsed = formatElapsedShort(room.oldest_pending_order_at, nowMs);
    const preview = room.pending_order_preview?.trim() || (lang === "hi" ? "ऑर्डर पेंडिंग" : "Order pending");
    return {
      category: "order",
      badge: lang === "hi" ? "ऑर्डर" : "Order",
      tone: "amber",
      line1: room.active_guest_name || (lang === "hi" ? "गेस्ट" : "Guest"),
      line2: elapsed ? `${preview} · ${elapsed}` : preview,
      accentColor: SARAI_V2_COLORS.amber,
      borderColor: SARAI_V2_COLORS.amber,
      hasHighlightBorder: true,
    };
  }

  if (room.status === "occupied") {
    const gCnt = room.active_guest_count ?? 0;
    const outLabel = formatShortDate(room.active_planned_checkout_date);
    const gText = gCnt > 0
      ? (lang === "hi" ? `${gCnt} गेस्ट` : `${gCnt} ${gCnt === 1 ? "Guest" : "Guests"}`)
      : (lang === "hi" ? "रुके हुए" : "In-house");
    return {
      category: "occupied",
      badge: lang === "hi" ? "भरा" : "Occupied",
      tone: "blue",
      line1: room.active_guest_name || (lang === "hi" ? "गेस्ट" : "Guest"),
      line2: room.active_planned_checkout_date
        ? `${gText} · ${lang === "hi" ? "चेक-आउट" : "Out"} ${outLabel}`
        : gText,
      accentColor: SARAI_V2_COLORS.inkSecondary,
      borderColor: SARAI_V2_COLORS.borderSubtle,
      hasHighlightBorder: false,
    };
  }

  if (room.today_booking) {
    const timeStr = format12hTime(room.today_booking.expected_arrival_time);
    const advStr = room.today_booking.advance_paid > 0
      ? ` · ${lang === "hi" ? "एडवांस" : "Adv"} ${formatInr(room.today_booking.advance_paid)}`
      : "";
    return {
      category: "booked",
      badge: lang === "hi" ? "बुक" : "Booked",
      tone: "purple",
      line1: room.today_booking.guest_name,
      line2: `${timeStr}${advStr}`,
      accentColor: SARAI_V2_COLORS.purple,
      borderColor: SARAI_V2_COLORS.purple,
      hasHighlightBorder: true,
    };
  }

  const rate = room.active_floor_rate ?? 0;
  return {
    category: "vacant",
    badge: lang === "hi" ? "खाली" : "Vacant",
    tone: "green",
    line1: lang === "hi" ? "चेक-इन के लिए तैयार" : "Ready to check-in",
    line2: rate > 0 ? `${formatInr(rate)} / ${lang === "hi" ? "रात" : "night"}` : (lang === "hi" ? "टैप करके चेक-इन करें" : "Tap to check in"),
    accentColor: SARAI_V2_COLORS.green,
    borderColor: SARAI_V2_COLORS.borderSubtle,
    hasHighlightBorder: false,
  };
}
