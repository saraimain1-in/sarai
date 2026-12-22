import { useEffect, useRef } from "react";
import { useRouter } from "expo-router";
import { startAlarm } from "../modules/sarai-alarm";
import { buildIncomingRingHref } from "./alarm-payload";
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
 * and triggers the Milestone 0A owner_tripwire_v1 siren + /incoming-ring screen.
 * Strictly deduplicates per alert.id.
 */
export function useOwnerTripwireAlarm(input: {
  hotelId: string | null;
  enabled: boolean;
  roomLabelsById?: Record<string, string>;
}) {
  const router = useRouter();
  const seenIdsRef = useRef<Set<string>>(new Set());
  const enabledRef = useRef(input.enabled);
  const labelsRef = useRef(input.roomLabelsById ?? {});

  useEffect(() => {
    enabledRef.current = input.enabled;
  }, [input.enabled]);

  useEffect(() => {
    labelsRef.current = input.roomLabelsById ?? {};
  }, [input.roomLabelsById]);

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
      .subscribe();

    return () => {
      disposed = true;
      void supabase.removeChannel(channel);
    };
  }, [input.hotelId, router]);
}
