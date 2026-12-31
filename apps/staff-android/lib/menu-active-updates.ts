import type { KitchenMenuBoardPayload } from "@sarai/shared";

export interface ActiveMenuUpdateChip {
  id: string;
  kind: "fresh" | "limited" | "item_off" | "category_off";
  targetId: string;
  label: string;
  detail: string;
  tone: "green" | "amber" | "red";
}

export function extractActiveMenuUpdates(
  board: KitchenMenuBoardPayload | null,
  departmentFilter: "kitchen" | "room_service" | "all",
): ActiveMenuUpdateChip[] {
  if (!board) return [];

  const filteredItems =
    departmentFilter === "all"
      ? board.items
      : board.items.filter((i) => i.department === departmentFilter);

  const deptCatIds = new Set(
    filteredItems.map((i) => i.category_id).filter((id): id is string => Boolean(id)),
  );

  const chips: ActiveMenuUpdateChip[] = [];

  for (const cat of board.categories) {
    if (departmentFilter !== "all" && !deptCatIds.has(cat.id)) continue;
    if (cat.effective_status !== "open") {
      const detail =
        cat.override_status === "closed_indefinite"
          ? "Closed (season)"
          : cat.override_status === "closed_today"
            ? "Closed today"
            : cat.override_status === "closed_until"
              ? "Closed"
              : "Scheduled off";
      chips.push({
        id: `cat-off-${cat.id}`,
        kind: "category_off",
        targetId: cat.id,
        label: cat.name,
        detail,
        tone: "red",
      });
    }
  }

  for (const item of filteredItems) {
    if (!item.is_available) {
      chips.push({
        id: `item-off-${item.id}`,
        kind: "item_off",
        targetId: item.id,
        label: item.name,
        detail: item.off_until ? "Off today" : "Off (manual)",
        tone: "red",
      });
    }

    if (typeof item.stock_remaining === "number" && item.stock_remaining > 0) {
      chips.push({
        id: `item-lim-${item.id}`,
        kind: "limited",
        targetId: item.id,
        label: item.name,
        detail: `${item.stock_remaining} left`,
        tone: "amber",
      });
    }

    if (item.is_featured_fresh) {
      chips.push({
        id: `item-fresh-${item.id}`,
        kind: "fresh",
        targetId: item.id,
        label: item.name,
        detail: "Fresh",
        tone: "green",
      });
    }
  }

  return chips;
}

const IST_OFFSET_MS = 5.5 * 3600_000;
const SHORT_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function toIstDateString(date: Date): string {
  const ist = new Date(date.getTime() + IST_OFFSET_MS);
  const y = ist.getUTCFullYear();
  const m = String(ist.getUTCMonth() + 1).padStart(2, "0");
  const d = String(ist.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function shiftIstDate(isoDate: string, deltaDays: number): string {
  const base = new Date(`${isoDate}T00:00:00Z`);
  if (Number.isNaN(base.getTime())) return isoDate;
  base.setUTCDate(base.getUTCDate() + deltaDays);
  const y = base.getUTCFullYear();
  const m = String(base.getUTCMonth() + 1).padStart(2, "0");
  const d = String(base.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function formatIstDateHeading(
  isoDate: string,
  lang: "en" | "hi" = "en",
  now: Date = new Date(),
): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate.trim());
  if (!match) return isoDate;
  const year = match[1]!;
  const monthIdx = Math.max(0, Math.min(11, Number.parseInt(match[2]!, 10) - 1));
  const day = Number.parseInt(match[3]!, 10);
  const mon = SHORT_MONTHS[monthIdx] ?? "";
  const todayStr = toIstDateString(now);
  const yesterdayStr = shiftIstDate(todayStr, -1);

  if (isoDate === todayStr) {
    return `${lang === "hi" ? "आज" : "Today"} · ${day} ${mon}`;
  }
  if (isoDate === yesterdayStr) {
    return `${lang === "hi" ? "कल" : "Yesterday"} · ${day} ${mon}`;
  }
  return `${day} ${mon} ${year}`;
}

export function formatIstTimeOnly(iso: string): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  const ist = new Date(parsed.getTime() + IST_OFFSET_MS);
  let hours = ist.getUTCHours();
  const mins = String(ist.getUTCMinutes()).padStart(2, "0");
  const ampm = hours >= 12 ? "PM" : "AM";
  hours = hours % 12 || 12;
  return `${hours}:${mins} ${ampm}`;
}

export function groupOrdersByIstDate<T extends { created_at: string }>(
  orders: T[],
): Array<{ date: string; orders: T[] }> {
  const map = new Map<string, T[]>();
  for (const ord of orders) {
    const dt = new Date(ord.created_at);
    const key = Number.isNaN(dt.getTime()) ? "unknown" : toIstDateString(dt);
    const list = map.get(key) ?? [];
    list.push(ord);
    map.set(key, list);
  }
  return Array.from(map.entries())
    .sort(([a], [b]) => (a < b ? 1 : a > b ? -1 : 0))
    .map(([date, list]) => ({
      date,
      orders: [...list].sort(
        (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime(),
      ),
    }));
}

export function computeOrderHistoryRange(
  preset: "today" | "yesterday" | "7d" | "custom",
  customDate?: string,
  now: Date = new Date(),
): { fromDate: string; toDate: string } {
  const todayStr = toIstDateString(now);

  if (preset === "today") {
    return { fromDate: todayStr, toDate: todayStr };
  }

  if (preset === "yesterday") {
    const yStr = toIstDateString(new Date(now.getTime() - 86_400_000));
    return { fromDate: yStr, toDate: yStr };
  }

  if (preset === "7d") {
    const startStr = toIstDateString(new Date(now.getTime() - 6 * 86_400_000));
    return { fromDate: startStr, toDate: todayStr };
  }

  const trimmed = (customDate ?? "").trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return { fromDate: trimmed, toDate: trimmed };
  }
  return { fromDate: todayStr, toDate: todayStr };
}

export function formatIstShortDateTime(iso: string): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  const ist = new Date(parsed.getTime() + IST_OFFSET_MS);
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const day = ist.getUTCDate();
  const mon = months[ist.getUTCMonth()] ?? "";
  let hours = ist.getUTCHours();
  const mins = String(ist.getUTCMinutes()).padStart(2, "0");
  const ampm = hours >= 12 ? "PM" : "AM";
  hours = hours % 12 || 12;
  return `${day} ${mon}, ${hours}:${mins} ${ampm}`;
}
