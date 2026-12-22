import type {
  OfflineMutationStore,
  OfflineMutationType,
  QueuedMutation,
  SyncRpcResultItem,
} from "./types";

export function isNetworkError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? "");
  return /network request failed|failed to fetch|fetch failed|timeout|offline|err_internet_disconnected|networkerror/i.test(
    msg,
  );
}

export function getLatestPendingNightLock(
  items: QueuedMutation[],
): boolean | null {
  const nightLocks = items.filter(
    (m) => m.status === "pending" && m.type === "toggle_night_lock",
  );
  if (nightLocks.length === 0) return null;
  const last = nightLocks[nightLocks.length - 1]!;
  return typeof last.payload.accepting_live_orders === "boolean"
    ? last.payload.accepting_live_orders
    : null;
}

export async function enqueueOfflineMutation(
  store: OfflineMutationStore,
  input: {
    hotelId: string;
    mutationUuid: string;
    type: OfflineMutationType;
    payload: Record<string, unknown>;
    clientRecordedAt?: string;
  },
): Promise<QueuedMutation> {
  return store.enqueue({
    hotel_id: input.hotelId,
    mutation_uuid: input.mutationUuid,
    type: input.type,
    payload: input.payload,
    client_recorded_at: input.clientRecordedAt ?? new Date().toISOString(),
  });
}

export interface DrainResult {
  applied: number;
  replayed: number;
  rejected: number;
  results: SyncRpcResultItem[];
}

/**
 * Replays pending mutations strictly in FIFO order via `sync_offline_mutations`.
 * Applied and replayed entries are removed; rejected entries are isolated and
 * flagged without blocking subsequent queued mutations (Refinement 2).
 */
export async function drainOfflineMutations(
  store: OfflineMutationStore,
  hotelId: string,
  invokeSyncRpc: (
    batch: Array<{
      type: OfflineMutationType;
      mutation_uuid: string;
      client_recorded_at: string;
      payload: Record<string, unknown>;
    }>,
  ) => Promise<SyncRpcResultItem[]>,
): Promise<DrainResult> {
  const pending = await store.listPending(hotelId);
  if (pending.length === 0) {
    return { applied: 0, replayed: 0, rejected: 0, results: [] };
  }

  const batch = pending.map((item) => ({
    type: item.type,
    mutation_uuid: item.mutation_uuid,
    client_recorded_at: item.client_recorded_at,
    payload: item.payload,
  }));

  const results = await invokeSyncRpc(batch);
  let applied = 0;
  let replayed = 0;
  let rejected = 0;

  for (const res of results) {
    if (res.status === "applied") {
      await store.removeByUuid(res.mutation_uuid);
      applied += 1;
    } else if (res.status === "replayed") {
      await store.removeByUuid(res.mutation_uuid);
      replayed += 1;
    } else {
      await store.markRejected(
        res.mutation_uuid,
        res.error ?? "Rejected by server validation",
      );
      rejected += 1;
    }
  }

  return { applied, replayed, rejected, results };
}
