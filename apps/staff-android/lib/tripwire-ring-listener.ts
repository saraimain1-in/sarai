import { useEffect, useRef } from "react";
import { useRouter } from "expo-router";
import { startAlarm } from "../modules/sarai-alarm";
import { buildIncomingRingHref } from "./alarm-payload";
import { reconcileNewAlertIds } from "./alert-reconcile";
import { getAlertTypeMeta } from "./forensic-calendar";
import { createUniqueRealtimeChannelName } from "./realtime";
import { supabase } from "./supabase";

interface RealtimeAlertRow {
  id: string;
  hotel_id: string;
  room_id: string | null;
  alert_type: string;
  severity: "info" | "amber" | "crimson";
  status: string;
  summary: string;
}

/**
 * Listens for open Crimson anti-pilferage alerts strictly on Owner sessions
 * via BOTH Supabase Realtime (INSERT + UPDATE with REPLICA IDENTITY FULL)
 * AND snapshot reconciliation on focus / reconnect / poll.
 * Strictly deduplicates per alert.id.
 */
export function useOwnerTripwireAlarm(input: {
  hotelId: string | null;
  enabled: boolean;
  roomLabelsById?: Record<string, string>;
  alertsSnapshot?: ReadonlyArray<Omit<RealtimeAlertRow, "hotel_id">> | null;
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

  // Reset dedupe set cleanly when switching hotels
  useEffect(() => {
    seenIdsRef.current = new Set();
    hydratedRef.current = false;
  }, [input.hotelId]);

  // Snapshot reconciliation: catches alerts missed during WebSocket drops
  useEffect(() => {
    if (!input.hotelId || !input.alertsSnapshot) return;
    const crimsonOpen = input.alertsSnapshot.filter(
      (a) => a.status === "open" && a.severity === "crimson",
    );
    const freshIds = reconcileNewAlertIds(
      crimsonOpen.map((a) => a.id),
      seenIdsRef.current,
      hydratedRef.current,
    );
    hydratedRef.current = true;
    if (!enabledRef.current || freshIds.length === 0) return;

    const latest = crimsonOpen.find((a) => a.id === freshIds[0]);
    if (!latest) return;

    const roomLabel = latest.room_id
      ? (labelsRef.current[latest.room_id] ?? "ROOM")
      : "HOTEL";
    const meta = getAlertTypeMeta(latest.alert_type);
    const alarmPayload = {
      channel: "owner_tripwire" as const,
      title: meta.title,
      subtitle: latest.summary || meta.explanation,
      roomLabel,
      orderId: latest.id,
      alertId: latest.id,
      hotelId: input.hotelId,
    };
    void startAlarm(alarmPayload);
    router.push(buildIncomingRingHref(alarmPayload));
  }, [input.alertsSnapshot, input.hotelId, router]);

  useEffect(() => {
    if (!input.hotelId) return;
    let disposed = false;

    const handleAlertRow = (row: RealtimeAlertRow | undefined) => {
      if (disposed || !enabledRef.current) return;
      if (!row?.id || row.status !== "open" || row.severity !== "crimson") {
        return;
      }
      if (seenIdsRef.current.has(row.id)) {
        return;
      }
      seenIdsRef.current.add(row.id);

      const roomLabel = row.room_id ? (labelsRef.current[row.room_id] ?? "ROOM") : "HOTEL";
      const meta = getAlertTypeMeta(row.alert_type);
      const alarmPayload = {
        channel: "owner_tripwire" as const,
        title: meta.title,
        subtitle: row.summary || meta.explanation,
        roomLabel,
        orderId: row.id,
        alertId: row.id,
        hotelId: row.hotel_id,
      };

      void startAlarm(alarmPayload);
      router.push(buildIncomingRingHref(alarmPayload));
    };

    const channel = supabase
      .channel(createUniqueRealtimeChannelName("owner-tripwire", input.hotelId))
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "alerts",
          filter: `hotel_id=eq.${input.hotelId}`,
        },
        (payload) => handleAlertRow(payload.new as RealtimeAlertRow | undefined),
      )
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "alerts",
          filter: `hotel_id=eq.${input.hotelId}`,
        },
        (payload) => handleAlertRow(payload.new as RealtimeAlertRow | undefined),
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
