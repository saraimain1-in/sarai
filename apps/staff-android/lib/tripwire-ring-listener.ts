import { useEffect, useRef } from "react";
import { reconcileNewAlertIds } from "./alert-reconcile";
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
 * Subscribes to Owner Tier 3 audit / anti-pilferage alert updates via Supabase Realtime.
 *
 * v2 Rule (locked after Ankit pilot feedback):
 * Tier 3 Owner audit & unresolved_overstay flags NEVER hijack the phone with a loud
 * full-screen siren — they refresh Home badges, Notification feed, and Calendar Log only.
 */
export function useOwnerTripwireAlarm(input: {
  hotelId: string | null;
  enabled: boolean;
  roomLabelsById?: Record<string, string>;
  alertsSnapshot?: ReadonlyArray<Omit<RealtimeAlertRow, "hotel_id">> | null;
  onReconnect?: () => void;
  onAlertReceived?: (alertId: string) => void;
}) {
  const seenIdsRef = useRef<Set<string>>(new Set());
  const hydratedRef = useRef(false);
  const enabledRef = useRef(input.enabled);
  const onReconnectRef = useRef(input.onReconnect);
  const onAlertReceivedRef = useRef(input.onAlertReceived);

  useEffect(() => {
    enabledRef.current = input.enabled;
  }, [input.enabled]);

  useEffect(() => {
    onReconnectRef.current = input.onReconnect;
  }, [input.onReconnect]);

  useEffect(() => {
    onAlertReceivedRef.current = input.onAlertReceived;
  }, [input.onAlertReceived]);

  // Reset dedupe set cleanly when switching hotels
  useEffect(() => {
    seenIdsRef.current = new Set();
    hydratedRef.current = false;
  }, [input.hotelId]);

  // Snapshot reconciliation: tracks new alerts silently without launching full-screen siren
  useEffect(() => {
    if (!input.hotelId || !input.alertsSnapshot) return;
    const openAlerts = input.alertsSnapshot.filter((a) => a.status === "open");
    const freshIds = reconcileNewAlertIds(
      openAlerts.map((a) => a.id),
      seenIdsRef.current,
      hydratedRef.current,
    );
    hydratedRef.current = true;
    if (!enabledRef.current || freshIds.length === 0) return;

    const firstId = freshIds[0];
    if (firstId) {
      onAlertReceivedRef.current?.(firstId);
    }
  }, [input.alertsSnapshot, input.hotelId]);

  useEffect(() => {
    if (!input.hotelId) return;
    let disposed = false;

    const handleAlertRow = (row: RealtimeAlertRow | undefined) => {
      if (disposed || !enabledRef.current) return;
      if (!row?.id || row.status !== "open") return;
      if (seenIdsRef.current.has(row.id)) return;
      seenIdsRef.current.add(row.id);

      onAlertReceivedRef.current?.(row.id);
      onReconnectRef.current?.();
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
  }, [input.hotelId]);
}
