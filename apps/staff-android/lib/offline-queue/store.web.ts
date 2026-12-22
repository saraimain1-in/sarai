import type { OfflineMutationStore, QueuedMutation } from "./types";

const STORAGE_KEY = "sarai_offline_mutations_v1";

function readAll(): QueuedMutation[] {
  try {
    if (typeof window === "undefined") return [];
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as QueuedMutation[]) : [];
  } catch {
    return [];
  }
}

function writeAll(items: QueuedMutation[]): void {
  try {
    if (typeof window !== "undefined") {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
    }
  } catch {
    // Ignore storage quota errors
  }
}

export const offlineMutationStore: OfflineMutationStore = {
  async enqueue(input) {
    const all = readAll();
    const existing = all.find((m) => m.mutation_uuid === input.mutation_uuid);
    if (existing) return existing;

    const nextId = all.reduce((max, item) => Math.max(max, item.id), 0) + 1;
    const row: QueuedMutation = {
      id: nextId,
      hotel_id: input.hotel_id,
      mutation_uuid: input.mutation_uuid,
      type: input.type,
      payload: input.payload,
      client_recorded_at: input.client_recorded_at,
      status: "pending",
      error_message: null,
      created_at: new Date().toISOString(),
    };
    all.push(row);
    writeAll(all);
    return row;
  },

  async list(hotelId) {
    return readAll()
      .filter((m) => m.hotel_id === hotelId)
      .sort((a, b) => a.id - b.id);
  },

  async listPending(hotelId) {
    return readAll()
      .filter((m) => m.hotel_id === hotelId && m.status === "pending")
      .sort((a, b) => a.id - b.id);
  },

  async removeByUuid(mutationUuid) {
    writeAll(readAll().filter((m) => m.mutation_uuid !== mutationUuid));
  },

  async markRejected(mutationUuid, errorMessage) {
    writeAll(
      readAll().map((m) =>
        m.mutation_uuid === mutationUuid
          ? { ...m, status: "rejected", error_message: errorMessage }
          : m,
      ),
    );
  },

  async resetRejectedToPending(hotelId) {
    writeAll(
      readAll().map((m) =>
        m.hotel_id === hotelId && m.status === "rejected"
          ? { ...m, status: "pending", error_message: null }
          : m,
      ),
    );
  },
};
