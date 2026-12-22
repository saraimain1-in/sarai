import { useCallback, useEffect, useRef, useState } from "react";
import { AppState, Platform } from "react-native";
import * as Crypto from "expo-crypto";
import * as Network from "expo-network";
import { supabase } from "../supabase";
import {
  drainOfflineMutations,
  enqueueOfflineMutation,
  getLatestPendingNightLock,
  isNetworkError,
  type DrainResult,
} from "./engine";
import { offlineMutationStore } from "./store";
import type { OfflineMutationType, QueuedMutation, SyncRpcResultItem } from "./types";

export interface OfflineExecuteResult<T = Record<string, unknown>> {
  mode: "synced" | "queued";
  data?: T;
  mutationUuid: string;
}

export function useOfflineSync(
  hotelId: string | null,
  onSynced?: (result: DrainResult) => void,
) {
  const [isOnline, setIsOnline] = useState(true);
  const [isSyncing, setIsSyncing] = useState(false);
  const [items, setItems] = useState<QueuedMutation[]>([]);
  const syncingRef = useRef(false);
  const onSyncedRef = useRef(onSynced);

  useEffect(() => {
    onSyncedRef.current = onSynced;
  }, [onSynced]);

  const refreshQueue = useCallback(async () => {
    if (!hotelId) {
      setItems([]);
      return;
    }
    const list = await offlineMutationStore.list(hotelId);
    setItems(list);
  }, [hotelId]);

  const syncNow = useCallback(
    async (retryRejected = false): Promise<DrainResult | null> => {
      if (!hotelId || syncingRef.current) return null;
      syncingRef.current = true;
      setIsSyncing(true);
      try {
        if (retryRejected) {
          await offlineMutationStore.resetRejectedToPending(hotelId);
        }
        const res = await drainOfflineMutations(
          offlineMutationStore,
          hotelId,
          async (batch) => {
            const { data, error } = await supabase.rpc("sync_offline_mutations", {
              p_hotel_id: hotelId,
              p_mutations: batch as unknown as never,
            });
            if (error) {
              throw new Error(error.message);
            }
            const parsed = data as unknown as { results?: SyncRpcResultItem[] } | null;
            return parsed?.results ?? [];
          },
        );
        await refreshQueue();
        if (res.applied > 0 || res.replayed > 0 || res.rejected > 0) {
          onSyncedRef.current?.(res);
        }
        return res;
      } catch (err) {
        if (isNetworkError(err)) {
          setIsOnline(false);
        }
        return null;
      } finally {
        syncingRef.current = false;
        setIsSyncing(false);
      }
    },
    [hotelId, refreshQueue],
  );

  useEffect(() => {
    void refreshQueue();
  }, [refreshQueue]);

  useEffect(() => {
    if (!hotelId) return;
    let mounted = true;

    const checkConnectivity = async () => {
      try {
        const state = await Network.getNetworkStateAsync();
        const online = Boolean(
          state.isConnected && state.isInternetReachable !== false,
        );
        if (mounted) {
          setIsOnline(online);
          if (online) {
            void syncNow(false);
          }
        }
      } catch {
        // Leave current connectivity guess unchanged
      }
    };

    void checkConnectivity();

    const netSub = Network.addNetworkStateListener((state) => {
      const online = Boolean(
        state.isConnected && state.isInternetReachable !== false,
      );
      if (mounted) {
        setIsOnline(online);
        if (online) {
          void syncNow(false);
        }
      }
    });

    const appSub = AppState.addEventListener("change", (next) => {
      if (next === "active") {
        void checkConnectivity();
      }
    });

    const handleWebOnline = () => {
      if (mounted) {
        setIsOnline(true);
        void syncNow(false);
      }
    };
    const handleWebOffline = () => {
      if (mounted) {
        setIsOnline(false);
      }
    };

    if (Platform.OS === "web" && typeof window !== "undefined") {
      setIsOnline(window.navigator.onLine);
      window.addEventListener("online", handleWebOnline);
      window.addEventListener("offline", handleWebOffline);
    }

    return () => {
      mounted = false;
      netSub.remove();
      appSub.remove();
      if (Platform.OS === "web" && typeof window !== "undefined") {
        window.removeEventListener("online", handleWebOnline);
        window.removeEventListener("offline", handleWebOffline);
      }
    };
  }, [hotelId, syncNow]);

  const executeOrQueue = useCallback(
    async <T = Record<string, unknown>>(input: {
      type: OfflineMutationType;
      payload: Record<string, unknown>;
      onlineRun: (mutationUuid: string, clientRecordedAt: string) => Promise<T>;
    }): Promise<OfflineExecuteResult<T>> => {
      if (!hotelId) {
        throw new Error("No active hotel selected.");
      }
      const mutationUuid = Crypto.randomUUID();
      const clientRecordedAt = new Date().toISOString();

      if (!isOnline) {
        await enqueueOfflineMutation(offlineMutationStore, {
          hotelId,
          mutationUuid,
          type: input.type,
          payload: input.payload,
          clientRecordedAt,
        });
        await refreshQueue();
        return { mode: "queued", mutationUuid };
      }

      try {
        const data = await input.onlineRun(mutationUuid, clientRecordedAt);
        return { mode: "synced", data, mutationUuid };
      } catch (err) {
        if (isNetworkError(err)) {
          setIsOnline(false);
          await enqueueOfflineMutation(offlineMutationStore, {
            hotelId,
            mutationUuid,
            type: input.type,
            payload: input.payload,
            clientRecordedAt,
          });
          await refreshQueue();
          return { mode: "queued", mutationUuid };
        }
        throw err;
      }
    },
    [hotelId, isOnline, refreshQueue],
  );

  const dismissRejected = useCallback(
    async (mutationUuid: string) => {
      await offlineMutationStore.removeByUuid(mutationUuid);
      await refreshQueue();
    },
    [refreshQueue],
  );

  const pendingCount = items.filter((m) => m.status === "pending").length;
  const rejectedCount = items.filter((m) => m.status === "rejected").length;
  const pendingNightLockValue = getLatestPendingNightLock(items);

  return {
    isOnline,
    isSyncing,
    items,
    pendingCount,
    rejectedCount,
    pendingNightLockValue,
    executeOrQueue,
    syncNow,
    refreshQueue,
    dismissRejected,
  };
}
