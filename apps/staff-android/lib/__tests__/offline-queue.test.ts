import { describe, expect, it } from "vitest";
import {
  drainOfflineMutations,
  enqueueOfflineMutation,
  getLatestPendingNightLock,
} from "../offline-queue/engine";
import type { OfflineMutationStore, QueuedMutation } from "../offline-queue/types";

function createInMemoryStore(): OfflineMutationStore {
  let rows: QueuedMutation[] = [];
  let seq = 0;
  return {
    async enqueue(input) {
      const existing = rows.find((r) => r.mutation_uuid === input.mutation_uuid);
      if (existing) return existing;
      seq += 1;
      const row: QueuedMutation = {
        id: seq,
        ...input,
        status: "pending",
        error_message: null,
        created_at: new Date().toISOString(),
      };
      rows.push(row);
      return row;
    },
    async list(hotelId) {
      return rows.filter((r) => r.hotel_id === hotelId).sort((a, b) => a.id - b.id);
    },
    async listPending(hotelId) {
      return rows
        .filter((r) => r.hotel_id === hotelId && r.status === "pending")
        .sort((a, b) => a.id - b.id);
    },
    async removeByUuid(uuid) {
      rows = rows.filter((r) => r.mutation_uuid !== uuid);
    },
    async markRejected(uuid, errorMessage) {
      rows = rows.map((r) =>
        r.mutation_uuid === uuid
          ? { ...r, status: "rejected", error_message: errorMessage }
          : r,
      );
    },
    async resetRejectedToPending(hotelId) {
      rows = rows.map((r) =>
        r.hotel_id === hotelId && r.status === "rejected"
          ? { ...r, status: "pending", error_message: null }
          : r,
      );
    },
  };
}

describe("Offline FIFO mutation queue engine", () => {
  const hotelId = "11111111-1111-4111-8111-111111111111";

  it("enqueues idempotently by mutation_uuid and preserves FIFO order", async () => {
    const store = createInMemoryStore();
    await enqueueOfflineMutation(store, {
      hotelId,
      mutationUuid: "u-1",
      type: "create_checkin",
      payload: { room_id: "r1" },
      clientRecordedAt: "2026-12-22T06:00:00.000Z",
    });
    await enqueueOfflineMutation(store, {
      hotelId,
      mutationUuid: "u-1",
      type: "create_checkin",
      payload: { room_id: "r1" },
    });
    await enqueueOfflineMutation(store, {
      hotelId,
      mutationUuid: "u-2",
      type: "toggle_night_lock",
      payload: { accepting_live_orders: false },
    });

    const list = await store.listPending(hotelId);
    expect(list.map((m) => m.mutation_uuid)).toEqual(["u-1", "u-2"]);
    expect(getLatestPendingNightLock(list)).toBe(false);
  });

  it("isolates rejected mutations without removing them while clearing applied and replayed items", async () => {
    const store = createInMemoryStore();
    await enqueueOfflineMutation(store, {
      hotelId,
      mutationUuid: "u-1",
      type: "create_checkin",
      payload: {},
    });
    await enqueueOfflineMutation(store, {
      hotelId,
      mutationUuid: "u-2",
      type: "shift_room",
      payload: {},
    });
    await enqueueOfflineMutation(store, {
      hotelId,
      mutationUuid: "u-3",
      type: "toggle_night_lock",
      payload: { accepting_live_orders: true },
    });

    const summary = await drainOfflineMutations(store, hotelId, async (batch) => {
      expect(batch.map((b) => b.mutation_uuid)).toEqual(["u-1", "u-2", "u-3"]);
      return [
        { mutation_uuid: "u-1", type: "create_checkin", status: "applied" },
        {
          mutation_uuid: "u-2",
          type: "shift_room",
          status: "rejected",
          error: "TARGET_ROOM_OCCUPIED",
        },
        { mutation_uuid: "u-3", type: "toggle_night_lock", status: "replayed" },
      ];
    });

    expect(summary.applied).toBe(1);
    expect(summary.rejected).toBe(1);
    expect(summary.replayed).toBe(1);

    const remaining = await store.list(hotelId);
    expect(remaining).toHaveLength(1);
    expect(remaining[0]!.mutation_uuid).toBe("u-2");
    expect(remaining[0]!.status).toBe("rejected");
    expect(remaining[0]!.error_message).toBe("TARGET_ROOM_OCCUPIED");
    expect(getLatestPendingNightLock(remaining)).toBeNull();
  });
});
