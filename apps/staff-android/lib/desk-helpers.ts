export interface BookingsSnapshotDisplay {
  value: string;
  sub: string;
  isActionableEmpty: boolean;
}

export function formatTime12Hour(hhmm: string | null | undefined): string {
  if (!hhmm) return "";
  const match = hhmm.trim().match(/^(\d{1,2}):(\d{2})/);
  if (!match) return hhmm;
  const hour24 = Number.parseInt(match[1]!, 10);
  const mins = match[2]!;
  if (!Number.isFinite(hour24)) return hhmm;
  const suffix = hour24 >= 12 ? "PM" : "AM";
  const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12;
  return `${hour12}:${mins} ${suffix}`;
}

/**
 * Exact 3-state Front Desk BOOKINGS snapshot formatter:
 * 1) Today > 0 -> "1 Today" / "at 2:00 PM"
 * 2) Tomorrow > 0 -> "2" / "tomorrow"
 * 3) Zero upcoming -> "0" / "+ add booking"
 */
export function formatBookingsSnapshotCard(
  todayCount: number,
  nextArrivalTime: string | null,
  tomorrowCount: number,
): BookingsSnapshotDisplay {
  if (todayCount > 0) {
    const formatted = formatTime12Hour(nextArrivalTime);
    return {
      value: `${todayCount} Today`,
      sub: formatted ? `at ${formatted}` : "arriving today",
      isActionableEmpty: false,
    };
  }
  if (tomorrowCount > 0) {
    return {
      value: String(tomorrowCount),
      sub: "tomorrow",
      isActionableEmpty: false,
    };
  }
  return {
    value: "0",
    sub: "+ add booking",
    isActionableEmpty: true,
  };
}

export function computeElapsedMinutes(createdAtIso: string, nowMs = Date.now()): number {
  const createdMs = Date.parse(createdAtIso);
  if (!Number.isFinite(createdMs)) return 0;
  return Math.max(0, Math.floor((nowMs - createdMs) / 60_000));
}

export function isOrderLateOver20m(createdAtIso: string, nowMs = Date.now()): boolean {
  return computeElapsedMinutes(createdAtIso, nowMs) >= 20;
}

export function formatElapsedLabel(createdAtIso: string, nowMs = Date.now()): string {
  const mins = computeElapsedMinutes(createdAtIso, nowMs);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m`;
  const hrs = Math.floor(mins / 60);
  const rem = mins % 60;
  return rem === 0 ? `${hrs}h` : `${hrs}h ${rem}m`;
}

export function computeStayNights(
  checkInIsoOrDate: string,
  plannedCheckoutDate: string,
): number {
  const inDate = checkInIsoOrDate.slice(0, 10);
  const outDate = plannedCheckoutDate.slice(0, 10);
  const inMs = Date.parse(`${inDate}T00:00:00Z`);
  const outMs = Date.parse(`${outDate}T00:00:00Z`);
  if (!Number.isFinite(inMs) || !Number.isFinite(outMs)) return 1;
  const days = Math.round((outMs - inMs) / 86_400_000);
  return Math.max(1, days);
}

export function addDaysToIstDate(days: number, baseDate = new Date()): string {
  const ist = new Date(baseDate.getTime() + 5.5 * 3_600_000);
  ist.setUTCDate(ist.getUTCDate() + days);
  return ist.toISOString().slice(0, 10);
}

function toWaDigits(phoneE164: string): string {
  return phoneE164.replace(/\D/g, "");
}

export function buildWelcomeWhatsAppUrl(input: {
  phoneE164: string;
  hotelName: string;
  roomLabel: string;
  guestName: string;
  wifiSsid?: string | null;
  roomUrl?: string | null;
  tariff: number;
  advancePaid: number;
}): string {
  const phone = toWaDigits(input.phoneE164);
  const lines = [
    `Welcome to ${input.hotelName}, ${input.guestName}!`,
    `Room: ${input.roomLabel}`,
    `Tariff: Rs.${input.tariff}/night · Advance logged: Rs.${input.advancePaid}`,
  ];
  if (input.wifiSsid) {
    lines.push(`Wi-Fi: ${input.wifiSsid}`);
  }
  if (input.roomUrl) {
    lines.push(`In-room Wi-Fi, Menu & Room Service link: ${input.roomUrl}`);
  } else if (input.wifiSsid) {
    lines.push(`(Scan wall QR in your room to connect & order)`);
  }
  lines.push("Have a comfortable stay!");
  return `https://wa.me/${phone}?text=${encodeURIComponent(lines.join("\n"))}`;
}

export function buildRoomLinkWhatsAppUrl(input: {
  phoneE164: string;
  hotelName: string;
  roomLabel: string;
  guestName: string;
  roomUrl: string;
  wifiSsid?: string | null;
}): string {
  const phone = toWaDigits(input.phoneE164);
  const lines = [
    `Hi ${input.guestName}, here is your direct room desk link for ${input.hotelName} (Room ${input.roomLabel}):`,
    input.roomUrl,
  ];
  if (input.wifiSsid) {
    lines.push(`Open the link to unlock Wi-Fi (${input.wifiSsid}), order food, or call reception.`);
  } else {
    lines.push("Open the link to order food, request room service, or call reception.");
  }
  return `https://wa.me/${phone}?text=${encodeURIComponent(lines.join("\n"))}`;
}

export function buildCheckoutReturnCodeWhatsAppUrl(input: {
  phoneE164: string;
  hotelName: string;
  roomLabel: string;
  guestName: string;
  returnCode: string;
  balanceDue: number;
}): string {
  const phone = toWaDigits(input.phoneE164);
  const lines = [
    `Thank you for staying at ${input.hotelName}, ${input.guestName}!`,
    `Room ${input.roomLabel} checkout complete.`,
  ];
  if (input.balanceDue > 0) {
    lines.push(`Stay balance summary: Rs.${input.balanceDue}`);
  }
  lines.push(
    `Direct repeat Return Code: ${input.returnCode} (valid for your next visit — share directly with us to skip OTA fees).`,
  );
  return `https://wa.me/${phone}?text=${encodeURIComponent(lines.join("\n"))}`;
}

export function formatLockoutRemaining(
  lockedUntilIso: string | null,
  nowMs = Date.now(),
): string {
  if (!lockedUntilIso) return "";
  const untilMs = Date.parse(lockedUntilIso);
  if (!Number.isFinite(untilMs) || untilMs <= nowMs) return "";
  const totalSec = Math.ceil((untilMs - nowMs) / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}
