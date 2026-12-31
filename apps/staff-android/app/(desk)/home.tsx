import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  AppState,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useFocusEffect, useIsFocused, usePathname, useRouter } from "expo-router";
import { Bell, QrCode, WifiOff } from "lucide-react-native";
import {
  frontDeskHomePayloadSchema,
  memberAlertPreferencesSchema,
  SARAI_V2_COLORS,
  SARAI_V2_RADIUS,
  type FrontDeskHomePayload,
} from "@sarai/shared";
import { AlertQuickSettingsModal } from "../../components/AlertQuickSettingsModal";
import { ConfirmModal } from "../../components/ConfirmModal";
import { HotelCheckinQrModal } from "../../components/HotelCheckinQrModal";
import { LanguageToggle } from "../../components/LanguageToggle";
import { classifyRoomCard, RoomCardGrid } from "../../components/RoomCardGrid";
import { RoomOperationalDrawer } from "../../components/RoomOperationalDrawer";
import { AlertBanner, Pill, ScreenShell } from "../../components/ui";
import { shouldRingStaffLiveOrder } from "../../lib/alert-gating";
import { useAppContext } from "../../lib/app-context";
import { useSelfCheckinAlarm } from "../../lib/checkin-ring-listener";
import { formatElapsedLabel } from "../../lib/desk-helpers";
import { useI18n } from "../../lib/i18n";
import { useOfflineSync } from "../../lib/offline-queue/useOfflineSync";
import { useIncomingOrderAlarm } from "../../lib/order-ring-listener";
import { createUniqueRealtimeChannelName } from "../../lib/realtime";
import { supabase } from "../../lib/supabase";

/**
 * Front Desk Home — Partner + Guard daylight style.
 * STRICT ROLE ISOLATION: Never displays revenue totals, Balance Due snapshot, or Owner audit alerts.
 */
export default function FrontDeskHomeScreen() {
  const router = useRouter();
  const isFocused = useIsFocused();
  const pathname = usePathname();
  const { activeStaff } = useAppContext();
  const { fonts, lang } = useI18n();
  const hotelId = activeStaff?.hotel_id ?? null;

  const [payload, setPayload] = useState<FrontDeskHomePayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedRoomId, setSelectedRoomId] = useState<string | null>(null);
  const [syncToast, setSyncToast] = useState<string | null>(null);
  const [nightConfirmOpen, setNightConfirmOpen] = useState(false);
  const [alertsMuted, setAlertsMuted] = useState(false);
  const [alertQuickOpen, setAlertQuickOpen] = useState(false);
  const [checkinQrOpen, setCheckinQrOpen] = useState(false);
  const [acceptingBusy, setAcceptingBusy] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const loadDesk = useCallback(async () => {
    if (!hotelId) {
      setLoading(false);
      return;
    }
    try {
      const { data, error: rpcErr } = await supabase.rpc("get_role_home_payload", {
        p_hotel_id: hotelId,
        p_requested_role: "front_desk",
      });
      if (rpcErr || !data) throw new Error(rpcErr?.message ?? "Failed to load Front Desk");
      setPayload(frontDeskHomePayloadSchema.parse(data));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Offline mode active");
    } finally {
      setLoading(false);
    }
  }, [hotelId]);

  const loadDeskRef = useRef(loadDesk);
  useEffect(() => {
    loadDeskRef.current = loadDesk;
  }, [loadDesk]);

  const offline = useOfflineSync(hotelId, (res) => {
    const parts: string[] = [];
    if (res.applied > 0) parts.push(`${res.applied} synced`);
    if (res.replayed > 0) parts.push(`${res.replayed} deduplicated`);
    if (res.rejected > 0) parts.push(`${res.rejected} rejected`);
    if (parts.length > 0) setSyncToast(`Synced: ${parts.join(" · ")}`);
    void loadDeskRef.current();
  });

  useEffect(() => {
    void loadDesk();
  }, [loadDesk]);

  useEffect(() => {
    if (!hotelId) return;
    let active = true;
    void supabase
      .rpc("get_member_alert_preferences", {
        p_hotel_id: hotelId,
        p_role: "front_desk",
      })
      .then(({ data }) => {
        if (!active || !data) return;
        const parsed = memberAlertPreferencesSchema.safeParse(data);
        if (parsed.success) setAlertsMuted(parsed.data.muted);
      });
    return () => {
      active = false;
    };
  }, [hotelId]);

  const roomLabelsById = useMemo(() => {
    const map: Record<string, string> = {};
    for (const r of payload?.rooms ?? []) map[r.id] = r.label;
    return map;
  }, [payload?.rooms]);

  useIncomingOrderAlarm({
    hotelId,
    role: "front_desk",
    acceptingLiveOrders: shouldRingStaffLiveOrder({
      muted: alertsMuted,
      acceptingLiveOrders: payload?.accepting_live_orders ?? true,
    }),
    isForegroundOrdersView: isFocused || pathname.endsWith("/orders"),
    roomLabelsById,
    ordersSnapshot: payload?.orders ?? null,
    onReconnect: () => void loadDeskRef.current(),
  });

  useSelfCheckinAlarm({
    hotelId,
    enabled: !alertsMuted,
    roomLabelsById,
    pendingSnapshot: payload?.pending_checkins ?? null,
    onReconnect: () => void loadDeskRef.current(),
  });

  useEffect(() => {
    if (!hotelId) return;
    let disposed = false;
    const onChange = () => {
      if (!disposed) void loadDeskRef.current();
    };
    const channel = supabase
      .channel(createUniqueRealtimeChannelName("desk-home", hotelId))
      .on("postgres_changes", { event: "*", schema: "public", table: "hotels", filter: `id=eq.${hotelId}` }, onChange)
      .on("postgres_changes", { event: "*", schema: "public", table: "rooms", filter: `hotel_id=eq.${hotelId}` }, onChange)
      .on("postgres_changes", { event: "*", schema: "public", table: "stays", filter: `hotel_id=eq.${hotelId}` }, onChange)
      .on("postgres_changes", { event: "*", schema: "public", table: "orders", filter: `hotel_id=eq.${hotelId}` }, onChange)
      .on("postgres_changes", { event: "*", schema: "public", table: "bookings", filter: `hotel_id=eq.${hotelId}` }, onChange)
      .on("postgres_changes", { event: "*", schema: "public", table: "self_checkin_requests", filter: `hotel_id=eq.${hotelId}` }, onChange)
      .on("postgres_changes", { event: "*", schema: "public", table: "desk_nudges", filter: `hotel_id=eq.${hotelId}` }, onChange)
      .subscribe((status) => {
        if (!disposed && status === "SUBSCRIBED") void loadDeskRef.current();
      });
    return () => {
      disposed = true;
      void supabase.removeChannel(channel);
    };
  }, [hotelId]);

  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 30_000);
    return () => clearInterval(id);
  }, []);

  useFocusEffect(
    useCallback(() => {
      void loadDeskRef.current();
      const poll = setInterval(() => void loadDeskRef.current(), 15_000);
      return () => clearInterval(poll);
    }, []),
  );

  useEffect(() => {
    const sub = AppState.addEventListener("change", (s) => {
      if (s === "active") void loadDeskRef.current();
    });
    let onVis: (() => void) | null = null;
    if (Platform.OS === "web" && typeof document !== "undefined") {
      onVis = () => {
        if (document.visibilityState === "visible") void loadDeskRef.current();
      };
      document.addEventListener("visibilitychange", onVis);
    }
    return () => {
      sub.remove();
      if (Platform.OS === "web" && onVis && typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", onVis);
      }
    };
  }, []);

  const handleToggleNightLock = async () => {
    if (!hotelId || !payload) return;
    setNightConfirmOpen(false);
    await supabase.rpc("toggle_night_lock", {
      p_hotel_id: hotelId,
      p_accepting_live_orders: !payload.accepting_live_orders,
    });
    await loadDesk();
  };

  const handleAcceptOrder = async (orderId: string) => {
    if (!hotelId) return;
    setAcceptingBusy(true);
    try {
      await supabase.rpc("update_order_status", {
        p_hotel_id: hotelId,
        p_order_id: orderId,
        p_new_status: "preparing",
      });
      await loadDesk();
    } finally {
      setAcceptingBusy(false);
    }
  };

  const counts = useMemo(() => {
    const c = { vacant: 0, occupied: 0, booked: 0, order: 0 };
    for (const r of payload?.rooms ?? []) {
      c[classifyRoomCard(r, nowMs, lang).category]++;
    }
    return c;
  }, [payload?.rooms, nowMs, lang]);

  const firstPendingCheckin = payload?.pending_checkins?.[0] ?? null;
  const firstNewOrder = (payload?.orders ?? []).find((o) => o.status === "new") ?? null;

  return (
    <ScreenShell
      header={
        <View style={styles.header}>
          <Pressable onPress={() => router.push("/portfolio-hub")} style={styles.hotelTitleWrap}>
            <Text style={[styles.hotelTitle, { fontFamily: fonts.extrabold }]} numberOfLines={1}>
              {activeStaff?.hotel_name ?? "Front Desk"}
            </Text>
            <Text style={[styles.hotelSub, { fontFamily: fonts.medium }]} numberOfLines={1}>
              {lang === "hi" ? "फ्रंट डेस्क" : "Front Desk"} · {payload?.snapshot.total_rooms ?? 0} {lang === "hi" ? "कमरे" : "Rooms"}
            </Text>
          </Pressable>
          <View style={styles.headerRight}>
            <Pill
              label={
                (payload?.accepting_live_orders ?? true)
                  ? (lang === "hi" ? "किचन ON" : "Kitchen ON")
                  : (lang === "hi" ? "किचन OFF" : "Kitchen OFF")
              }
              tone={(payload?.accepting_live_orders ?? true) ? "green" : "red"}
              onPress={() => setNightConfirmOpen(true)}
            />
            <Pressable onPress={() => setAlertQuickOpen(true)} style={styles.iconBtn}>
              <Bell size={17} color={SARAI_V2_COLORS.inkPrimary} strokeWidth={2.2} />
            </Pressable>
            <LanguageToggle variant="light" />
          </View>
        </View>
      }
    >
      {!offline.isOnline ? (
        <AlertBanner
          tone="amber"
          leftIcon={<WifiOff size={16} color={SARAI_V2_COLORS.amber} />}
          title={lang === "hi" ? "ऑफ़लाइन मोड चालू है" : "Offline Mode Active"}
          subtitle={lang === "hi" ? "बदलाव सेव हो रहे हैं — नेटवर्क आते ही सिंक होंगे" : "Changes saved locally and will sync when back online"}
        />
      ) : null}

      {syncToast ? (
        <Text style={[styles.toastText, { fontFamily: fonts.semibold }]}>{syncToast}</Text>
      ) : null}

      {error ? (
        <Text style={[styles.errorText, { fontFamily: fonts.semibold }]}>{error}</Text>
      ) : null}

      {/* Prominent Guest Self Check-In QR Banner */}
      {payload?.checkin_short_code ? (
        <AlertBanner
          tone="brand"
          leftIcon={<QrCode size={18} color={SARAI_V2_COLORS.brandPrimary} strokeWidth={2.2} />}
          title={lang === "hi" ? "गेस्ट सेल्फ चेक-इन QR" : "Guest Self Check-In QR"}
          subtitle={
            lang === "hi"
              ? "डेस्क पर दिखाएं → गेस्ट भरे → आप कमरा चुनें"
              : "Show at desk → guest fills → you assign room"
          }
          actionLabel={lang === "hi" ? "QR दिखाएं" : "Show QR"}
          onAction={() => setCheckinQrOpen(true)}
          onPress={() => setCheckinQrOpen(true)}
        />
      ) : null}

      {/* 4 Compact Status KPI Tiles (NO revenue / NO Balance Due for Front Desk!) */}
      <View style={styles.kpiRow}>
        {[
          { val: counts.vacant, label: lang === "hi" ? "खाली" : "Vacant", color: SARAI_V2_COLORS.green },
          { val: counts.occupied, label: lang === "hi" ? "भरे" : "Occupied", color: SARAI_V2_COLORS.blue },
          { val: counts.booked, label: lang === "hi" ? "बुक" : "Booked", color: SARAI_V2_COLORS.purple },
          {
            val: counts.order,
            label: lang === "hi" ? "ऑर्डर" : "Orders",
            color: SARAI_V2_COLORS.amber,
            onPress: () => router.push("/(desk)/orders"),
          },
        ].map((k) =>
          k.onPress ? (
            <Pressable key={k.label} onPress={k.onPress} style={styles.kpiBox}>
              <Text style={[styles.kpiVal, { fontFamily: fonts.extrabold, color: k.color }]}>
                {k.val}
              </Text>
              <Text style={[styles.kpiLbl, { fontFamily: fonts.bold }]}>{k.label}</Text>
            </Pressable>
          ) : (
            <View key={k.label} style={styles.kpiBox}>
              <Text style={[styles.kpiVal, { fontFamily: fonts.extrabold, color: k.color }]}>
                {k.val}
              </Text>
              <Text style={[styles.kpiLbl, { fontFamily: fonts.bold }]}>{k.label}</Text>
            </View>
          ),
        )}
      </View>

      {firstPendingCheckin ? (
        <AlertBanner
          tone="blue"
          title={
            lang === "hi"
              ? `${payload!.pending_checkins.length} सेल्फ चेक-इन मंज़ूरी बाकी`
              : `${payload!.pending_checkins.length} Self Check-In Waiting Approval`
          }
          subtitle={`${firstPendingCheckin.guest_name} · ${formatElapsedLabel(firstPendingCheckin.created_at, nowMs)}`}
          actionLabel={lang === "hi" ? "कमरा दें" : "Assign"}
          onAction={() => setSelectedRoomId(firstPendingCheckin.room_id)}
          onPress={() => setSelectedRoomId(firstPendingCheckin.room_id)}
        />
      ) : null}

      {firstNewOrder ? (
        <AlertBanner
          tone="amber"
          eyebrow={`NEW ORDER · ROOM ${firstNewOrder.room_label}`}
          title={
            firstNewOrder.items.length > 0
              ? `${firstNewOrder.items[0]!.quantity} ${firstNewOrder.items[0]!.name} · ${formatElapsedLabel(firstNewOrder.created_at, nowMs)}`
              : `Service request · ${formatElapsedLabel(firstNewOrder.created_at, nowMs)}`
          }
          actionLabel={acceptingBusy ? "..." : (lang === "hi" ? "स्वीकारें" : "Accept")}
          onAction={() => void handleAcceptOrder(firstNewOrder.id)}
          onPress={() => router.push("/(desk)/orders")}
        />
      ) : null}

      {(payload?.desk_nudges ?? []).map((nudge) => (
        <AlertBanner
          key={nudge.id}
          tone="blue"
          title={nudge.message}
          onPress={() => setSelectedRoomId(nudge.room_id)}
        />
      ))}

      {loading && !payload ? (
        <View style={styles.loader}>
          <ActivityIndicator color={SARAI_V2_COLORS.brandPrimary} />
        </View>
      ) : (
        <RoomCardGrid
          rooms={payload?.rooms ?? []}
          nowMs={nowMs}
          onPressRoom={(id) => setSelectedRoomId(id)}
        />
      )}

      <RoomOperationalDrawer
        visible={selectedRoomId !== null}
        hotelId={hotelId}
        roomId={selectedRoomId}
        roomFallbackLabel={selectedRoomId ? roomLabelsById[selectedRoomId] : undefined}
        allRooms={(payload?.rooms ?? []).map((r) => ({
          id: r.id,
          label: r.label,
          status: r.status,
        }))}
        onClose={() => setSelectedRoomId(null)}
        onMutated={loadDesk}
        onOpenSelfCheckinQr={
          payload?.checkin_short_code
            ? () => {
                setSelectedRoomId(null);
                setCheckinQrOpen(true);
              }
            : undefined
        }
        executeOrQueue={offline.executeOrQueue}
      />

      <HotelCheckinQrModal
        visible={checkinQrOpen}
        hotelName={activeStaff?.hotel_name ?? "Sarai Hotel"}
        checkinShortCode={payload?.checkin_short_code ?? null}
        onClose={() => setCheckinQrOpen(false)}
      />

      <AlertQuickSettingsModal
        visible={alertQuickOpen}
        hotelId={hotelId}
        role="front_desk"
        muted={alertsMuted}
        onClose={() => setAlertQuickOpen(false)}
        onUpdated={(next) => setAlertsMuted(next.muted)}
      />

      <ConfirmModal
        visible={nightConfirmOpen}
        eyebrow="KITCHEN STATUS"
        title={
          (payload?.accepting_live_orders ?? true)
            ? "Pause Live Guest Orders?"
            : "Reopen Live Guest Orders?"
        }
        body={
          (payload?.accepting_live_orders ?? true)
            ? "When OFF, guests can still pre-order breakfast for 7:30–9:30 AM."
            : "Guests will be able to place live orders immediately."
        }
        confirmLabel={(payload?.accepting_live_orders ?? true) ? "Pause Orders" : "Reopen Kitchen"}
        declineLabel="Cancel"
        onConfirm={() => void handleToggleNightLock()}
        onDecline={() => setNightConfirmOpen(false)}
      />
    </ScreenShell>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingTop: 8,
    paddingBottom: 10,
    gap: 8,
  },
  hotelTitleWrap: { flex: 1, minWidth: 0 },
  hotelTitle: { fontSize: 19, color: SARAI_V2_COLORS.inkPrimary, letterSpacing: -0.3 },
  hotelSub: { fontSize: 11, color: SARAI_V2_COLORS.inkSecondary, marginTop: 1 },
  headerRight: { flexDirection: "row", alignItems: "center", gap: 6 },
  iconBtn: {
    width: 34,
    height: 34,
    borderRadius: SARAI_V2_RADIUS.md,
    backgroundColor: SARAI_V2_COLORS.surface,
    borderWidth: 1,
    borderColor: SARAI_V2_COLORS.borderSubtle,
    alignItems: "center",
    justifyContent: "center",
  },
  toastText: {
    backgroundColor: SARAI_V2_COLORS.greenSoft,
    color: SARAI_V2_COLORS.green,
    borderRadius: SARAI_V2_RADIUS.md,
    padding: 9,
    fontSize: 12,
  },
  errorText: {
    backgroundColor: SARAI_V2_COLORS.redSoft,
    color: SARAI_V2_COLORS.red,
    borderRadius: SARAI_V2_RADIUS.md,
    padding: 10,
    fontSize: 12,
  },
  kpiRow: { flexDirection: "row", gap: 8 },
  kpiBox: {
    flex: 1,
    backgroundColor: SARAI_V2_COLORS.surface,
    borderWidth: 1,
    borderColor: SARAI_V2_COLORS.borderSubtle,
    borderRadius: SARAI_V2_RADIUS.lg,
    paddingVertical: 10,
    alignItems: "center",
    gap: 1,
  },
  kpiVal: { fontSize: 19, fontVariant: ["tabular-nums"] },
  kpiLbl: { fontSize: 10, color: SARAI_V2_COLORS.inkSecondary },
  loader: { paddingVertical: 40, alignItems: "center" },
});
