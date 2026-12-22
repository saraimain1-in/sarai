import type { RoomSetupItem } from "@sarai/shared";

export type RoomPresetId = "numeric_101" | "ground_g1" | "custom";
export type RoomFilterPill = "all" | "flagged" | "occupied" | "vacant";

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
    default:
      return rooms;
  }
}
