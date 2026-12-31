import type { ForensicCalendarDay } from "@sarai/shared";

export interface CalendarCell {
  date: string | null;
  dayNum: number | null;
  status: "critical" | "override" | "clean" | "empty";
  criticalCount: number;
  overrideCount: number;
  ordersCount: number;
  occupiedStaysCount: number;
}

const inrFmt = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 });

export function formatInrShort(value: number): string {
  return `₹${inrFmt.format(value)}`;
}

/**
 * Builds a Monday-first calendar grid for the month starting at `monthStartIso` (YYYY-MM-01).
 * Pads leading and trailing empty cells to complete full 7-column weeks.
 */
export function buildMonthCalendarGrid(
  monthStartIso: string,
  daysByDate: Record<string, ForensicCalendarDay>,
): CalendarCell[] {
  const [yStr, mStr] = monthStartIso.split("-");
  const year = Number.parseInt(yStr ?? "2026", 10);
  const monthIdx = Number.parseInt(mStr ?? "1", 10) - 1;
  const firstDayUtc = new Date(Date.UTC(year, monthIdx, 1));
  const daysInMonth = new Date(Date.UTC(year, monthIdx + 1, 0)).getUTCDate();

  // Convert JS Sun=0..Sat=6 to Mon=0..Sun=6
  const leadingBlanks = (firstDayUtc.getUTCDay() + 6) % 7;
  const cells: CalendarCell[] = [];

  for (let i = 0; i < leadingBlanks; i += 1) {
    cells.push({
      date: null,
      dayNum: null,
      status: "empty",
      criticalCount: 0,
      overrideCount: 0,
      ordersCount: 0,
      occupiedStaysCount: 0,
    });
  }

  for (let d = 1; d <= daysInMonth; d += 1) {
    const iso = `${year}-${String(monthIdx + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    const info = daysByDate[iso];
    cells.push({
      date: iso,
      dayNum: d,
      status: info?.day_status ?? "empty",
      criticalCount: info?.critical_count ?? 0,
      overrideCount: info?.override_count ?? 0,
      ordersCount: info?.orders_count ?? 0,
      occupiedStaysCount: info?.occupied_stays_count ?? 0,
    });
  }

  const trailingBlanks = (7 - (cells.length % 7)) % 7;
  for (let i = 0; i < trailingBlanks; i += 1) {
    cells.push({
      date: null,
      dayNum: null,
      status: "empty",
      criticalCount: 0,
      overrideCount: 0,
      ordersCount: 0,
      occupiedStaysCount: 0,
    });
  }

  return cells;
}

export function shiftMonthIso(monthStartIso: string, deltaMonths: number): string {
  const [yStr, mStr] = monthStartIso.split("-");
  const year = Number.parseInt(yStr ?? "2026", 10);
  const monthIdx = Number.parseInt(mStr ?? "1", 10) - 1;
  const dt = new Date(Date.UTC(year, monthIdx + deltaMonths, 1));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}-01`;
}

export function formatMonthTitle(monthStartIso: string): string {
  const [yStr, mStr] = monthStartIso.split("-");
  const year = Number.parseInt(yStr ?? "2026", 10);
  const monthIdx = Number.parseInt(mStr ?? "1", 10) - 1;
  const dt = new Date(Date.UTC(year, monthIdx, 1));
  return dt.toLocaleDateString("en-IN", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

/**
 * Cycles through sorted alertDates (descending) for the "Jump to Alert Days" pill.
 */
export function getNextAlertDate(
  alertDates: string[],
  currentDate: string,
): string | null {
  if (alertDates.length === 0) return null;
  const idx = alertDates.indexOf(currentDate);
  if (idx === -1) return alertDates[0] ?? null;
  return alertDates[(idx + 1) % alertDates.length] ?? null;
}

export function formatGapLabel(isBackfilled: boolean, gapMinutes: number): string | null {
  if (!isBackfilled && gapMinutes < 5) return null;
  const rounded = Math.max(1, Math.round(gapMinutes));
  return isBackfilled ? `BACKFILLED (+${rounded}M GAP)` : `SYNC DELAY (+${rounded}M)`;
}

export function formatFinancialDiffChips(payload: Record<string, unknown>): string[] {
  const chips: string[] = [];
  const oldTariff = typeof payload.old_tariff === "number" ? payload.old_tariff : null;
  const newTariff = typeof payload.new_tariff === "number" ? payload.new_tariff : null;
  if (oldTariff !== null && newTariff !== null && oldTariff !== newTariff) {
    chips.push(`Tariff: ${formatInrShort(oldTariff)} → ${formatInrShort(newTariff)}`);
  } else if (typeof payload.nightly_tariff === "number") {
    chips.push(`Tariff: ${formatInrShort(payload.nightly_tariff)}`);
  } else if (typeof payload.tariff === "number") {
    chips.push(`Tariff: ${formatInrShort(payload.tariff)}`);
  }

  const oldAdv = typeof payload.old_advance === "number" ? payload.old_advance : null;
  const newAdv = typeof payload.new_advance === "number" ? payload.new_advance : null;
  if (oldAdv !== null && newAdv !== null && oldAdv !== newAdv) {
    chips.push(`Advance: ${formatInrShort(oldAdv)} → ${formatInrShort(newAdv)}`);
  } else if (typeof payload.advance_paid === "number" && payload.advance_paid > 0) {
    chips.push(`Advance: ${formatInrShort(payload.advance_paid)}`);
  }

  if (typeof payload.floor_rate === "number") {
    chips.push(`Floor: ${formatInrShort(payload.floor_rate)}`);
  }
  if (typeof payload.total_amount === "number" && payload.total_amount > 0) {
    chips.push(`Order: ${formatInrShort(payload.total_amount)}`);
  }
  if (typeof payload.old_label === "string" && typeof payload.new_label === "string") {
    chips.push(`Room: ${payload.old_label} → ${payload.new_label}`);
  }
  if (typeof payload.old_price === "number" && typeof payload.new_price === "number") {
    chips.push(`Price: ${formatInrShort(payload.old_price)} → ${formatInrShort(payload.new_price)}`);
  }
  if (typeof payload.code === "string") {
    chips.push(`Code: ${payload.code}`);
  }
  if (typeof payload.discount_pct === "number") {
    chips.push(`Discount: ${payload.discount_pct}%`);
  }
  if (
    typeof payload.old_planned_checkout_date === "string" &&
    typeof payload.new_planned_checkout_date === "string" &&
    payload.old_planned_checkout_date !== payload.new_planned_checkout_date
  ) {
    chips.push(
      `Checkout: ${payload.old_planned_checkout_date} → ${payload.new_planned_checkout_date}`,
    );
  }
  if (typeof payload.short_collected_amount === "number" && payload.short_collected_amount > 0) {
    chips.push(`Short-Collected: ${formatInrShort(payload.short_collected_amount)}`);
  }
  if (typeof payload.bill_number === "string" && payload.bill_number.trim()) {
    chips.push(`Bill: ${payload.bill_number.trim()}`);
  }
  if (typeof payload.reason === "string" && payload.reason.trim()) {
    chips.push(`Reason: ${payload.reason.trim()}`);
  }
  return chips;
}

export function getAlertTypeMeta(alertType: string): {
  title: string;
  explanation: string;
} {
  switch (alertType) {
    case "unregistered_qr_activity":
      return {
        title: "Unregistered QR Activity",
        explanation: "A vacant room was used on the Wall QR without an active check-in.",
      };
    case "below_floor_tariff":
      return {
        title: "Below Seasonal Floor Tariff",
        explanation: "Check-in tariff is below the configured floor rate for this season.",
      };
    case "short_stay_under_8h":
      return {
        title: "Short Stay Checkout (<8h)",
        explanation: "Room was checked out within 8 hours of check-in — verify off-register turnover.",
      };
    case "tariff_or_advance_reduced":
      return {
        title: "Tariff or Advance Reduced",
        explanation: "Logged stay financials were lowered after initial check-in.",
      };
    case "short_collected_bill":
      return {
        title: "Short-Collected Bill",
        explanation: "Paid amount recorded at checkout was lower than the bill balance due.",
      };
    case "return_code_redeemed":
      return {
        title: "Return Code Redeemed",
        explanation: "A repeat-guest discount code was applied during check-in.",
      };
    case "phone_mismatch_occupied":
      return {
        title: "Occupied Room Phone Mismatch",
        explanation: "QR was used from a different phone number during an active stay.",
      };
    case "overstay_or_resold_room":
      return {
        title: "Overstay / Possible Resold Room",
        explanation: "QR phone mismatch occurred past the planned checkout cutoff.",
      };
    case "unresolved_overstay":
      return {
        title: "Unresolved Overstay",
        explanation: "Room remained occupied past checkout escalation time with no check-out.",
      };
    case "zero_scan_room_streak":
      return {
        title: "Zero-Scan Room Streak",
        explanation: "3+ consecutive stays had zero QR activity — inspect the physical wall sticker.",
      };
    case "zero_scan_staff_ratio":
      return {
        title: "High Zero-Scan Staff Shift",
        explanation: "Staff shift exceeded the 70% zero-scan stay threshold.",
      };
    case "offline_backfill_detected":
      return {
        title: "Offline Backfill Detected",
        explanation: "Check-in arrived more than 5 minutes after the device-recorded timestamp.",
      };
    case "room_renamed":
      return {
        title: "Room Label Renamed",
        explanation: "A room label was changed (physical QR shortlink remains unchanged).",
      };
    case "menu_price_changed":
      return {
        title: "Menu Price Changed",
        explanation: "A live menu item price was modified.",
      };
    default:
      return {
        title: alertType.replaceAll("_", " "),
        explanation: "Review the recorded event details and record an Owner resolution note.",
      };
  }
}
