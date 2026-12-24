import { useEffect, useRef } from "react";
import { useRouter } from "expo-router";
import { startAlarm, stopAlarm } from "../modules/sarai-alarm";
import { buildIncomingRingHref } from "./alarm-payload";
import {
  handleIncomingOrderEvent,
  type BatchedRingOrder,
} from "./order-ring-coordinator";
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

const FOREGROUND_CHIME_MS = 2_500;

/**
 * Listens for live incoming order INSERTs via BOTH Supabase Realtime
 * AND snapshot reconciliation on focus / reconnect / poll.
 * Uses the anti-storm order-ring-coordinator to batch simultaneous orders
 * into a single takeover screen, or play a short 2.5s chime with 12s cooldown
 * when staff are already actively looking at the KDS / Desk orders screen.
 */
export function useIncomingOrderAlarm(input: {
  hotelId: string | null;
  role: "front_desk" | "kitchen";
  acceptingLiveOrders: boolean;
  isForegroundOrdersView?: boolean;
  roomLabelsById?: Record<string, string>;
  ordersSnapshot?: ReadonlyArray<SnapshotOrderItem> | null;
  onReconnect?: () => void;
  onForegroundChime?: (count: number) => void;
}) {
  const router = useRouter();
  const seenSnapshotRef = useRef<Set<string>>(new Set());
  const hydratedRef = useRef(false);
  const acceptingRef = useRef(input.acceptingLiveOrders);
  const foregroundRef = useRef(Boolean(input.isForegroundOrdersView));
  const labelsRef = useRef(input.roomLabelsById ?? {});
  const onReconnectRef = useRef(input.onReconnect);
  const onForegroundChimeRef = useRef(input.onForegroundChime);
  const chimeStopTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    acceptingRef.current = input.acceptingLiveOrders;
  }, [input.acceptingLiveOrders]);

  useEffect(() => {
    foregroundRef.current = Boolean(input.isForegroundOrdersView);
  }, [input.isForegroundOrdersView]);

  useEffect(() => {
    labelsRef.current = input.roomLabelsById ?? {};
  }, [input.roomLabelsById]);

  useEffect(() => {
    onReconnectRef.current = input.onReconnect;
  }, [input.onReconnect]);

  useEffect(() => {
    onForegroundChimeRef.current = input.onForegroundChime;
  }, [input.onForegroundChime]);

  useEffect(() => {
    seenSnapshotRef.current = new Set();
    hydratedRef.current = false;
  }, [input.hotelId, input.role]);

  useEffect(() => {
    return () => {
      if (chimeStopTimerRef.current !== null) {
        clearTimeout(chimeStopTimerRef.current);
        chimeStopTimerRef.current = null;
      }
    };
  }, []);

  const dispatchOrder = (order: BatchedRingOrder) => {
    const decision = handleIncomingOrderEvent(order, {
      isForegroundOrdersView: foregroundRef.current,
    });

    if (decision.action === "duplicate" || decision.action === "batched") {
      return;
    }

    if (decision.action === "silent_queue") {
      onForegroundChimeRef.current?.(decision.totalCount);
      return;
    }

    const alarmPayload = {
      channel: "orders_urgent" as const,
      title: order.title,
      subtitle: order.subtitle,
      roomLabel: order.roomLabel,
      orderId: order.orderId,
      hotelId: order.hotelId,
    };

    if (decision.action === "foreground_chime") {
      onForegroundChimeRef.current?.(decision.totalCount);
      void startAlarm(alarmPayload);
      if (chimeStopTimerRef.current !== null) {
        clearTimeout(chimeStopTimerRef.current);
      }
      chimeStopTimerRef.current = setTimeout(() => {
        stopAlarm();
        chimeStopTimerRef.current = null;
      }, FOREGROUND_CHIME_MS);
      return;
    }

    // open_ring_screen
    void startAlarm(alarmPayload);
    router.push(buildIncomingRingHref(alarmPayload));
  };

  const dispatchOrderRef = useRef(dispatchOrder);
  dispatchOrderRef.current = dispatchOrder;

  // Snapshot reconciliation: catches orders missed during WebSocket drops
  useEffect(() => {
    if (!input.hotelId || !input.ordersSnapshot) return;
    const liveNew = input.ordersSnapshot.filter(
      (o) =>
        o.delivery_mode === "live" &&
        o.status === "new" &&
        (input.role !== "kitchen" || o.department === "kitchen"),
    );

    if (!hydratedRef.current) {
      for (const o of liveNew) {
        seenSnapshotRef.current.add(o.id);
      }
      hydratedRef.current = true;
      return;
    }

    const freshOrders = liveNew.filter((o) => !seenSnapshotRef.current.has(o.id));
    for (const o of liveNew) {
      seenSnapshotRef.current.add(o.id);
    }

    if (!acceptingRef.current || freshOrders.length === 0) return;

    for (const latest of freshOrders) {
      dispatchOrderRef.current({
        orderId: latest.id,
        hotelId: input.hotelId,
        roomLabel: latest.room_label,
        department: latest.department,
        title:
          latest.department === "room_service"
            ? latest.request_kind === "waiter_call"
              ? "Waiter Call"
              : "Room Service Request"
            : "New Live Food Order",
        subtitle: latest.note || (latest.request_kind ?? "food_order").replace(/_/g, " "),
        receivedAtMs: Date.now(),
      });
    }
  }, [input.hotelId, input.ordersSnapshot, input.role]);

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
          seenSnapshotRef.current.add(row.id);

          const roomLabel = labelsRef.current[row.room_id] ?? "ROOM";
          const itemsSummary =
            Array.isArray(row.items) && row.items.length > 0
              ? row.items
                  .slice(0, 3)
                  .map((it) => `${it.quantity ?? 1}x ${it.name ?? "Item"}`)
                  .join(" · ")
              : row.note || row.request_kind.replace(/_/g, " ");

          dispatchOrderRef.current({
            orderId: row.id,
            hotelId: row.hotel_id,
            roomLabel,
            department: row.department,
            title:
              row.department === "room_service"
                ? row.request_kind === "waiter_call"
                  ? "Waiter Call"
                  : "Room Service Request"
                : "New Live Food Order",
            subtitle: itemsSummary,
            receivedAtMs: Date.now(),
          });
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
  }, [input.hotelId, input.role]);
}
