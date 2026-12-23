import { useEffect, useRef } from "react";
import { useRouter } from "expo-router";
import { startAlarm } from "../modules/sarai-alarm";
import { buildIncomingRingHref } from "./alarm-payload";
import { reconcileNewAlertIds } from "./alert-reconcile";
import { createUniqueRealtimeChannelName } from "./realtime";
import { supabase } from "./supabase";

interface RealtimeOrderRow {
  id: string;
  hotel_id: string;
  room_id: string;
  department: "kitchen" | "room_service";
  delivery_mode: "live" | "morning_scheduled";
  request_kind: string;
  status: string;
  note: string | null;
  items: Array<{ name?: string; quantity?: number }> | null;
}

export interface SnapshotOrderItem {
  id: string;
  room_label: string;
  department: "kitchen" | "room_service";
  delivery_mode: "live" | "morning_scheduled";
  request_kind?: string;
  status: string;
  note: string | null;
}

/**
 * Listens for live incoming order INSERTs via BOTH Supabase Realtime
 * AND snapshot reconciliation on focus / reconnect / poll.
 * Triggers persistent USAGE_ALARM chime + /incoming-ring takeover when Night Lock is ON.
 * Strictly deduplicates per order ID.
 */
export function useIncomingOrderAlarm(input: {
  hotelId: string | null;
  role: "front_desk" | "kitchen";
  acceptingLiveOrders: boolean;
  roomLabelsById?: Record<string, string>;
  ordersSnapshot?: ReadonlyArray<SnapshotOrderItem> | null;
  onReconnect?: () => void;
}) {
  const router = useRouter();
  const seenIdsRef = useRef<Set<string>>(new Set());
  const hydratedRef = useRef(false);
  const acceptingRef = useRef(input.acceptingLiveOrders);
  const labelsRef = useRef(input.roomLabelsById ?? {});
  const onReconnectRef = useRef(input.onReconnect);

  useEffect(() => {
    acceptingRef.current = input.acceptingLiveOrders;
  }, [input.acceptingLiveOrders]);

  useEffect(() => {
    labelsRef.current = input.roomLabelsById ?? {};
  }, [input.roomLabelsById]);

  useEffect(() => {
    onReconnectRef.current = input.onReconnect;
  }, [input.onReconnect]);

  useEffect(() => {
    seenIdsRef.current = new Set();
    hydratedRef.current = false;
  }, [input.hotelId, input.role]);

  // Snapshot reconciliation: catches orders missed during WebSocket drops
  useEffect(() => {
    if (!input.hotelId || !input.ordersSnapshot) return;
    const liveNew = input.ordersSnapshot.filter(
      (o) =>
        o.delivery_mode === "live" &&
        o.status === "new" &&
        (input.role !== "kitchen" || o.department === "kitchen"),
    );
    const freshIds = reconcileNewAlertIds(
      liveNew.map((o) => o.id),
      seenIdsRef.current,
      hydratedRef.current,
    );
    hydratedRef.current = true;
    if (!acceptingRef.current || freshIds.length === 0) return;

    const latest = liveNew.find((o) => o.id === freshIds[0]);
    if (!latest) return;

    const alarmPayload = {
      channel: "orders_urgent" as const,
      title:
        latest.department === "room_service"
          ? latest.request_kind === "waiter_call"
            ? "Waiter Call"
            : "Room Service Request"
          : "New Live Food Order",
      subtitle: latest.note || (latest.request_kind ?? "food_order").replace(/_/g, " "),
      roomLabel: latest.room_label,
      orderId: latest.id,
      hotelId: input.hotelId,
    };
    void startAlarm(alarmPayload);
    router.push(buildIncomingRingHref(alarmPayload));
  }, [input.hotelId, input.ordersSnapshot, input.role, router]);

  useEffect(() => {
    if (!input.hotelId) return;
    let disposed = false;

    const channel = supabase
      .channel(createUniqueRealtimeChannelName(`order-ring-${input.role}`, input.hotelId))
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "orders",
          filter: `hotel_id=eq.${input.hotelId}`,
        },
        (payload) => {
          if (disposed || !acceptingRef.current) return;
          const row = payload.new as RealtimeOrderRow | undefined;
          if (!row?.id || row.delivery_mode !== "live" || row.status !== "new") {
            return;
          }
          if (input.role === "kitchen" && row.department !== "kitchen") {
            return;
          }
          if (seenIdsRef.current.has(row.id)) {
            return;
          }
          seenIdsRef.current.add(row.id);

          const roomLabel = labelsRef.current[row.room_id] ?? "ROOM";
          const itemsSummary =
            Array.isArray(row.items) && row.items.length > 0
              ? row.items
                  .slice(0, 3)
                  .map((it) => `${it.quantity ?? 1}x ${it.name ?? "Item"}`)
                  .join(" · ")
              : row.note || row.request_kind.replace(/_/g, " ");

          const alarmPayload = {
            channel: "orders_urgent" as const,
            title:
              row.department === "room_service"
                ? row.request_kind === "waiter_call"
                  ? "Waiter Call"
                  : "Room Service Request"
                : "New Live Food Order",
            subtitle: itemsSummary,
            roomLabel,
            orderId: row.id,
            hotelId: row.hotel_id,
          };

          void startAlarm(alarmPayload);
          router.push(buildIncomingRingHref(alarmPayload));
        },
      )
      .subscribe((status) => {
        if (!disposed && status === "SUBSCRIBED") {
          onReconnectRef.current?.();
        }
      });

    return () => {
      disposed = true;
      void supabase.removeChannel(channel);
    };
  }, [input.hotelId, input.role, router]);
}
