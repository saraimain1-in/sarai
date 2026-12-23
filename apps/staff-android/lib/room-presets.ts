import type { RoomSetupItem } from "@sarai/shared";

export type RoomPresetId = "numeric_101" | "ground_g1" | "custom";
export type RoomFilterPill =
  | "all"
  | "flagged"
  | "occupied"
  | "vacant"
  | "maintenance";

export function buildRoomsFromPreset(
  preset: RoomPresetId,
  count: number,
  floorOffSeason = 1500,
  floorPeakSeason = 3000,
): RoomSetupItem[] {
  const safeCount = Math.max(1, Math.min(50, Math.round(count)));

  return Array.from({ length: safeCount }, (_, idx) => {
    let label = String(101 + idx);
    if (preset === "ground_g1") {
      label = `G${idx + 1}`;
    } else if (preset === "custom") {
      label = `R${idx + 1}`;
    }

    return {
      label,
      tier: idx >= Math.max(1, safeCount - 2) && safeCount >= 6 ? "suite" : "deluxe",
      grid_order: idx,
      floor_rate_off_season: floorOffSeason,
      floor_rate_peak_season: floorPeakSeason,
    };
  });
}

export function validateUniqueRoomLabels(rooms: Pick<RoomSetupItem, "label">[]): string | null {
  if (rooms.length === 0) {
    return "Add at least 1 room.";
  }
  const seen = new Set<string>();
  for (const room of rooms) {
    const clean = room.label.trim();
    if (!clean) {
      return "Room labels cannot be empty.";
    }
    const key = clean.toLowerCase();
    if (seen.has(key)) {
      return `Duplicate room label: ${clean}`;
    }
    seen.add(key);
  }
  return null;
}

export interface MatrixRoomItem {
  id: string;
  label: string;
  tier: string;
  status: "vacant" | "occupied" | "cleaning" | "maintenance";
  grid_order: number;
  active_stay_id: string | null;
  active_guest_name: string | null;
  has_open_alert: boolean;
  pending_orders_count?: number;
  oldest_pending_order_at?: string | null;
  pending_checkin_count?: number;
}

export function filterMatrixRooms(
  rooms: MatrixRoomItem[],
  filter: RoomFilterPill,
): MatrixRoomItem[] {
  switch (filter) {
    case "flagged":
      return rooms.filter((r) => r.has_open_alert);
    case "occupied":
      return rooms.filter((r) => r.status === "occupied");
    case "vacant":
      return rooms.filter((r) => r.status === "vacant" || r.status === "cleaning");
    case "maintenance":
      return rooms.filter((r) => r.status === "maintenance");
    default:
      return rooms;
  }
}

export interface ResponsiveRoomGridLayout {
  columns: number;
  gap: number;
  tileWidth: number;
}

/**
 * Computes responsive Flexbox room tile dimensions from available container width
 * so tiles wrap smoothly on 360px phones, tablets, and desktop Chrome without fixed 5-col cramping.
 */
export function computeResponsiveRoomGrid(
  containerWidth: number,
  gap = 8,
): ResponsiveRoomGridLayout {
  const safeWidth = Math.max(240, Math.floor(containerWidth));
  let columns = 3;
  if (safeWidth >= 1000) {
    columns = 6;
  } else if (safeWidth >= 720) {
    columns = 5;
  } else if (safeWidth >= 480) {
    columns = 4;
  } else {
    columns = 3;
  }
  const totalGap = gap * (columns - 1);
  const tileWidth = Math.max(76, Math.floor((safeWidth - totalGap) / columns));
  return { columns, gap, tileWidth };
}

/**
 * Formats the live pending order badge displayed on room tiles until delivered.
 * Example: "1 order (3m ago)", "2 orders (just now)", "1 order (1h 12m ago)".
 */
export function formatRoomPendingOrderBadge(
  count: number,
  oldestIso: string | null | undefined,
  nowMs: number = Date.now(),
): string | null {
  if (!Number.isFinite(count) || count <= 0) {
    return null;
  }
  const noun = count === 1 ? "order" : "orders";
  if (!oldestIso) {
    return `${count} ${noun}`;
  }
  const createdMs = new Date(oldestIso).getTime();
  if (Number.isNaN(createdMs)) {
    return `${count} ${noun}`;
  }
  const diffMin = Math.max(0, Math.floor((nowMs - createdMs) / 60_000));
  let elapsed = "just now";
  if (diffMin >= 60) {
    const hrs = Math.floor(diffMin / 60);
    const mins = diffMin % 60;
    elapsed = mins > 0 ? `${hrs}h ${mins}m ago` : `${hrs}h ago`;
  } else if (diffMin >= 1) {
    elapsed = `${diffMin}m ago`;
  }
  return `${count} ${noun} (${elapsed})`;
}

export function formatRoomStatusDisplay(
  status: "vacant" | "occupied" | "cleaning" | "maintenance",
): string {
  switch (status) {
    case "maintenance":
      return "DO NOT BOOK";
    case "cleaning":
      return "CLEANING";
    case "occupied":
      return "OCCUPIED";
    default:
      return "VACANT";
  }
}
