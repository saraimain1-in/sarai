import { useEffect, useRef } from "react";
import { useRouter } from "expo-router";
import { startAlarm } from "../modules/sarai-alarm";
import { buildIncomingRingHref } from "./alarm-payload";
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

/**
 * Listens for live incoming order INSERTs and triggers the Milestone 0A
 * persistent USAGE_ALARM chime + /incoming-ring takeover when Night Lock is ON.
 * Strictly deduplicates per order ID.
 */
export function useIncomingOrderAlarm(input: {
  hotelId: string | null;
  role: "front_desk" | "kitchen";
  acceptingLiveOrders: boolean;
  roomLabelsById?: Record<string, string>;
}) {
  const router = useRouter();
  const seenIdsRef = useRef<Set<string>>(new Set());
  const acceptingRef = useRef(input.acceptingLiveOrders);
  const labelsRef = useRef(input.roomLabelsById ?? {});

  useEffect(() => {
    acceptingRef.current = input.acceptingLiveOrders;
  }, [input.acceptingLiveOrders]);

  useEffect(() => {
    labelsRef.current = input.roomLabelsById ?? {};
  }, [input.roomLabelsById]);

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
          const itemsSummary = Array.isArray(row.items) && row.items.length > 0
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
      .subscribe();

    return () => {
      disposed = true;
      void supabase.removeChannel(channel);
    };
  }, [input.hotelId, input.role, router]);
}
