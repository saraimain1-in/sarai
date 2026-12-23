import { useEffect, useRef } from "react";
import { useRouter } from "expo-router";
import type { PendingSelfCheckinSummary } from "@sarai/shared";
import { startAlarm } from "../modules/sarai-alarm";
import { buildIncomingRingHref } from "./alarm-payload";
import { reconcileNewAlertIds } from "./alert-reconcile";
import { createUniqueRealtimeChannelName } from "./realtime";
import { supabase } from "./supabase";

interface RealtimeSelfCheckinRow {
  id: string;
  hotel_id: string;
  room_id: string;
  guest_name: string;
  checkin_mode: "walk_in" | "booking";
  status: string;
}

/**
 * Listens for new Guest Self-Check-in requests (`self_checkin_requests` INSERT)
 * via BOTH Supabase Realtime AND snapshot reconciliation.
 * Rings Front Desk when !muted, and Owner ONLY when alertScope === 'all_alerts' && !muted.
 */
export function useSelfCheckinAlarm(input: {
  hotelId: string | null;
  enabled: boolean;
  roomLabelsById?: Record<string, string>;
  pendingSnapshot?: ReadonlyArray<PendingSelfCheckinSummary> | null;
  onReconnect?: () => void;
}) {
  const router = useRouter();
  const seenIdsRef = useRef<Set<string>>(new Set());
  const hydratedRef = useRef(false);
  const enabledRef = useRef(input.enabled);
  const labelsRef = useRef(input.roomLabelsById ?? {});
  const onReconnectRef = useRef(input.onReconnect);

  useEffect(() => {
    enabledRef.current = input.enabled;
  }, [input.enabled]);

  useEffect(() => {
    labelsRef.current = input.roomLabelsById ?? {};
  }, [input.roomLabelsById]);

  useEffect(() => {
    onReconnectRef.current = input.onReconnect;
  }, [input.onReconnect]);

  useEffect(() => {
    seenIdsRef.current = new Set();
    hydratedRef.current = false;
  }, [input.hotelId]);

  useEffect(() => {
    if (!input.hotelId || !input.pendingSnapshot) return;
    const freshIds = reconcileNewAlertIds(
      input.pendingSnapshot.map((p) => p.id),
      seenIdsRef.current,
      hydratedRef.current,
    );
    hydratedRef.current = true;
    if (!enabledRef.current || freshIds.length === 0) return;

    const latest = input.pendingSnapshot.find((p) => p.id === freshIds[0]);
    if (!latest) return;

    const alarmPayload = {
      channel: "orders_urgent" as const,
      title: "Self Check-in Approval",
      subtitle: `${latest.guest_name} (${latest.checkin_mode === "booking" ? "Via Booking" : "Walk-in"})`,
      roomLabel: latest.room_label,
      orderId: latest.id,
      hotelId: input.hotelId,
    };
    void startAlarm(alarmPayload);
    router.push(buildIncomingRingHref(alarmPayload));
  }, [input.hotelId, input.pendingSnapshot, router]);

  useEffect(() => {
    if (!input.hotelId) return;
    let disposed = false;

    const channel = supabase
      .channel(createUniqueRealtimeChannelName("self-checkin-ring", input.hotelId))
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "self_checkin_requests",
          filter: `hotel_id=eq.${input.hotelId}`,
        },
        (payload) => {
          if (disposed) return;
          const row = payload.new as RealtimeSelfCheckinRow | undefined;
          if (!row?.id || row.status !== "pending") return;
          if (seenIdsRef.current.has(row.id)) return;
          seenIdsRef.current.add(row.id);
          onReconnectRef.current?.();
          if (!enabledRef.current) return;

          const roomLabel = labelsRef.current[row.room_id] ?? "ROOM";
          const alarmPayload = {
            channel: "orders_urgent" as const,
            title: "Self Check-in Approval",
            subtitle: `${row.guest_name} (${row.checkin_mode === "booking" ? "Via Booking" : "Walk-in"})`,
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
  }, [input.hotelId, router]);
}
