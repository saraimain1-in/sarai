import { normalizeIndianPhoneE164 } from "@sarai/shared";

/**
 * Pure, client-safe helpers for the Local Founder Admin control plane.
 * Never import server env vars or Supabase clients here.
 */

export type HotelHealthStatus = "AT_RISK_3D" | "NEW_NO_CHECKIN" | "HEALTHY";

export function buildVendorWhatsAppUrl(
  phoneInput: string,
  message: string,
): string {
  const e164 = normalizeIndianPhoneE164(phoneInput);
  const digits = e164.replace(/^\+/, "");
  const trimmedMsg = message.trim();
  if (!trimmedMsg) {
    return `https://wa.me/${digits}`;
  }
  return `https://wa.me/${digits}?text=${encodeURIComponent(trimmedMsg)}`;
}

export function formatCtr(impressions: number, clicks: number): string {
  if (!Number.isFinite(impressions) || impressions <= 0 || !Number.isFinite(clicks) || clicks <= 0) {
    return "0.0%";
  }
  const pct = (clicks * 100) / impressions;
  return `${pct.toFixed(1)}%`;
}

export function classifyHotelHealth(hotel: {
  is_at_risk_3d: boolean;
  never_checked_in: boolean;
}): HotelHealthStatus {
  if (hotel.is_at_risk_3d) return "AT_RISK_3D";
  if (hotel.never_checked_in) return "NEW_NO_CHECKIN";
  return "HEALTHY";
}

export function formatIstTimestamp(iso: string | null): string {
  if (!iso) return "Never";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "Invalid";
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  }).format(date);
}

const ALLOWED_LOOPBACK_HOSTS = new Set([
  "127.0.0.1",
  "127.0.0.1:3001",
  "localhost",
  "localhost:3001",
  "[::1]",
  "[::1]:3001",
]);

export function isAllowedLocalHost(hostHeader: string | null): boolean {
  if (!hostHeader) return false;
  return ALLOWED_LOOPBACK_HOSTS.has(hostHeader.trim().toLowerCase());
}

export function formatAlertTypeLabel(alertType: string): string {
  return alertType.replace(/_/g, " ").toUpperCase();
}

export function formatPlacementLabel(placement: string): string {
  switch (placement) {
    case "below_rooms":
      return "OWNER · BELOW ROOMS";
    case "below_queue":
      return "OWNER · BELOW QUEUE";
    case "guest_post_order":
      return "GUEST · POST ORDER";
    case "disabled":
      return "DISABLED (0px)";
    default:
      return placement.toUpperCase();
  }
}

export function assertNoUnconsentedPhonesInPayload(
  serializedJson: string,
  unconsentedPhones: string[],
): void {
  for (const phone of unconsentedPhones) {
    const digits10 = phone.replace(/\D/g, "").slice(-10);
    if (serializedJson.includes(phone) || (digits10.length === 10 && serializedJson.includes(digits10))) {
      throw new Error(`DPDP PRIVACY VIOLATION: un-consented phone leaked into payload (${digits10.slice(-4)})`);
    }
  }
}

export function buildGoogleMapsPinUrl(lat: number, lng: number): string {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${lat},${lng}`)}`;
}

export function escapeCsvCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return "";
  let str = String(value);
  // Neutralize CSV formula injection prefixes (=, +, -, @, tab, CR)
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replaceAll('"', '""')}"`;
  }
  return str;
}

export interface OptedInTravelerCsvRow {
  guest_name: string | null;
  raw_phone_e164: string;
  corridor_stay_count: number;
  opt_in_hotel_name: string | null;
  opt_in_recorded_at: string | null;
  last_seen_at: string;
}

export function buildOptedInTravelersCsv(rows: OptedInTravelerCsvRow[]): string {
  const header = [
    "Traveler Name",
    "WhatsApp E164",
    "Corridor Stays",
    "Opt-In Property",
    "Opt-In Recorded (ISO)",
    "Last Seen (ISO)",
  ].join(",");

  const body = rows.map((row) =>
    [
      escapeCsvCell(row.guest_name ?? "Guest"),
      escapeCsvCell(row.raw_phone_e164),
      escapeCsvCell(row.corridor_stay_count),
      escapeCsvCell(row.opt_in_hotel_name ?? "Corridor Property"),
      escapeCsvCell(row.opt_in_recorded_at ?? ""),
      escapeCsvCell(row.last_seen_at),
    ].join(","),
  );

  return [header, ...body].join("\n");
}
