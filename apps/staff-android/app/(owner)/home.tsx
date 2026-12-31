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
import { useFocusEffect, useIsFocused, useLocalSearchParams, usePathname, useRouter } from "expo-router";
import { Bell, QrCode } from "lucide-react-native";
import {
  memberAlertPreferencesSchema,
  ownerHomePayloadSchema,
  SARAI_V2_COLORS,
  SARAI_V2_RADIUS,
  type OwnerAlertScope,
  type OwnerHomePayload,
} from "@sarai/shared";
import { AdSlot } from "../../components/AdSlot";
import { AlertQuickSettingsModal } from "../../components/AlertQuickSettingsModal";
import { ConfirmModal } from "../../components/ConfirmModal";
import { HotelCheckinQrModal } from "../../components/HotelCheckinQrModal";
import { KitchenDelayModal } from "../../components/KitchenDelayModal";
import { LanguageToggle } from "../../components/LanguageToggle";
import { OwnerAlertResolutionModal } from "../../components/OwnerAlertResolutionModal";
import { classifyRoomCard, RoomCardGrid } from "../../components/RoomCardGrid";
import { RoomOperationalDrawer } from "../../components/RoomOperationalDrawer";
import { AlertBanner, Card, Pill, ScreenShell } from "../../components/ui";
import {
  shouldRingOwnerLiveOrder,
  shouldRingOwnerTripwire,
} from "../../lib/alert-gating";
import { useAppContext } from "../../lib/app-context";
import { useSelfCheckinAlarm } from "../../lib/checkin-ring-listener";
import { formatElapsedLabel } from "../../lib/desk-helpers";
import { useI18n } from "../../lib/i18n";
import { useOfflineSync } from "../../lib/offline-queue/useOfflineSync";
import { useIncomingOrderAlarm } from "../../lib/order-ring-listener";
import { createUniqueRealtimeChannelName } from "../../lib/realtime";
import { supabase } from "../../lib/supabase";
import { useOwnerTripwireAlarm } from "../../lib/tripwire-ring-listener";

function inr(n: number): string {
  return `₹${Math.round(n).toLocaleString("en-IN")}`;
}

export default function OwnerHomeScreen() {
  const router = useRouter();
  const isFocused = useIsFocused();
  const pathname = usePathname();
  const { openAlertId } = useLocalSearchParams<{ openAlertId?: string }>();
  const { activeHotelId, activeHotel } = useAppContext();
  const { fonts, lang } = useI18n();

  const [payload, setPayload] = useState<OwnerHomePayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedRoomId, setSelectedRoomId] = useState<string | null>(null);
  const [activeAlertId, setActiveAlertId] = useState<string | null>(null);
  const [crimsonAlarmEnabled, setCrimsonAlarmEnabled] = useState(true);
  const [alertsMuted, setAlertsMuted] = useState(false);
  const [alertScope, setAlertScope] = useState<OwnerAlertScope>("all_alerts");
  const [alertQuickOpen, setAlertQuickOpen] = useState(false);
  const [checkinQrOpen, setCheckinQrOpen] = useState(false);
  const [delayModalOpen, setDelayModalOpen] = useState(false);
  const [nightConfirmOpen, setNightConfirmOpen] = useState(false);
  const [acceptingBusy, setAcceptingBusy] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (openAlertId && typeof openAlertId === "string") setActiveAlertId(openAlertId);
  }, [openAlertId]);

  useEffect(() => {
    if (!activeHotelId) return;
    let active = true;
    void supabase
      .rpc("get_member_alert_preferences", {
        p_hotel_id: activeHotelId,
        p_role: "owner",
      })
      .then(({ data }) => {
        if (!active || !data) return;
        const parsed = memberAlertPreferencesSchema.safeParse(data);
        if (!parsed.success) return;
        setCrimsonAlarmEnabled(parsed.data.crimson_alarm);
        setAlertsMuted(parsed.data.muted);
        setAlertScope(parsed.data.alert_scope === "owner_only" ? "owner_only" : "all_alerts");
      });
    return () => {
      active = false;
    };
  }, [activeHotelId]);

  const roomLabelsById = useMemo(() => {
    const map: Record<string, string> = {};
    for (const r of payload?.rooms ?? []) map[r.id] = r.label;
    return map;
  }, [payload?.rooms]);

  const loadHome = useCallback(async () => {
    if (!activeHotelId) {
      setLoading(false);
      return;
    }
    try {
      const { data, error: rpcErr } = await supabase.rpc("get_role_home_payload", {
        p_hotel_id: activeHotelId,
        p_requested_role: "owner",
      });
      if (rpcErr || !data) throw new Error(rpcErr?.message ?? "Failed to load Owner Home");
      setPayload(ownerHomePayloadSchema.parse(data));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load hotel data");
    } finally {
      setLoading(false);
    }
  }, [activeHotelId]);

  const loadHomeRef = useRef(loadHome);
  useEffect(() => {
    loadHomeRef.current = loadHome;
  }, [loadHome]);

  useEffect(() => {
    void loadHome();
  }, [loadHome]);

  useOwnerTripwireAlarm({
    hotelId: activeHotelId,
    enabled: shouldRingOwnerTripwire({ muted: alertsMuted, crimsonAlarm: crimsonAlarmEnabled }),
    roomLabelsById,
    alertsSnapshot: payload?.alerts ?? null,
    onReconnect: () => void loadHomeRef.current(),
  });

  useIncomingOrderAlarm({
    hotelId: activeHotelId,
    role: "front_desk",
    acceptingLiveOrders: shouldRingOwnerLiveOrder({
      muted: alertsMuted,
      alertScope,
      acceptingLiveOrders: payload?.accepting_live_orders ?? true,
    }),
    isForegroundOrdersView: isFocused || pathname.endsWith("/orders"),
    roomLabelsById,
    onReconnect: () => void loadHomeRef.current(),
  });

  useSelfCheckinAlarm({
    hotelId: activeHotelId,
    enabled: shouldRingOwnerLiveOrder({
      muted: alertsMuted,
      alertScope,
      acceptingLiveOrders: true,
    }),
    roomLabelsById,
    pendingSnapshot: payload?.pending_checkins ?? null,
    onReconnect: () => void loadHomeRef.current(),
  });

  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 30_000);
    return () => clearInterval(id);
  }, []);

  useFocusEffect(
    useCallback(() => {
      void loadHomeRef.current();
      const poll = setInterval(() => void loadHomeRef.current(), 15_000);
      return () => clearInterval(poll);
    }, []),
  );

  useEffect(() => {
    const sub = AppState.addEventListener("change", (s) => {
      if (s === "active") void loadHomeRef.current();
    });
    let onVis: (() => void) | null = null;
    if (Platform.OS === "web" && typeof document !== "undefined") {
      onVis = () => {
        if (document.visibilityState === "visible") void loadHomeRef.current();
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

  useEffect(() => {
    if (!activeHotelId) return;
    let disposed = false;
    const onChange = () => {
      if (!disposed) void loadHomeRef.current();
    };
    const channel = supabase
      .channel(createUniqueRealtimeChannelName("owner-home", activeHotelId))
      .on("postgres_changes", { event: "*", schema: "public", table: "rooms", filter: `hotel_id=eq.${activeHotelId}` }, onChange)
      .on("postgres_changes", { event: "*", schema: "public", table: "stays", filter: `hotel_id=eq.${activeHotelId}` }, onChange)
      .on("postgres_changes", { event: "*", schema: "public", table: "orders", filter: `hotel_id=eq.${activeHotelId}` }, onChange)
      .on("postgres_changes", { event: "*", schema: "public", table: "bookings", filter: `hotel_id=eq.${activeHotelId}` }, onChange)
      .on("postgres_changes", { event: "*", schema: "public", table: "self_checkin_requests", filter: `hotel_id=eq.${activeHotelId}` }, onChange)
      .on("postgres_changes", { event: "*", schema: "public", table: "alerts", filter: `hotel_id=eq.${activeHotelId}` }, onChange)
      .subscribe((status) => {
        if (!disposed && status === "SUBSCRIBED") void loadHomeRef.current();
      });
    return () => {
      disposed = true;
      void supabase.removeChannel(channel);
    };
  }, [activeHotelId]);

  const offline = useOfflineSync(activeHotelId, () => {
    void loadHomeRef.current();
  });

  const handleToggleNightLock = async () => {
    if (!activeHotelId || !payload) return;
    setNightConfirmOpen(false);
    await supabase.rpc("toggle_night_lock", {
      p_hotel_id: activeHotelId,
      p_accepting_live_orders: !payload.accepting_live_orders,
    });
    await loadHome();
  };

  const handleAcceptNewestOrder = async (orderId: string) => {
    if (!activeHotelId) return;
    setAcceptingBusy(true);
    try {
      await supabase.rpc("update_order_status", {
        p_hotel_id: activeHotelId,
        p_order_id: orderId,
        p_new_status: "preparing",
      });
      await loadHome();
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

  const roomsToday = payload?.snapshot.logged_revenue_today ?? 0;
  const ordersToday = payload?.snapshot.logged_orders_today ?? 0;
  const totalToday = roomsToday + ordersToday;
  const dueRooms = payload?.snapshot.balance_due_rooms ?? 0;
  const dueOrders = payload?.snapshot.balance_due_orders ?? 0;
  const totalDue = dueRooms + dueOrders;

  const firstPendingCheckin = payload?.pending_checkins?.[0] ?? null;
  const firstNewOrder = (payload?.live_orders ?? []).find((o) => o.status === "new") ?? null;

  return (
    <ScreenShell
      header={
        <View style={styles.header}>
          <Pressable
            onPress={() => router.push("/portfolio-hub")}
            style={styles.hotelTitleWrap}
          >
            <Text style={[styles.hotelTitle, { fontFamily: fonts.extrabold }]} numberOfLines={1}>
              {activeHotel?.hotel_name ?? "Sarai Desk"}
            </Text>
            <Text style={[styles.hotelSub, { fontFamily: fonts.medium }]} numberOfLines={1}>
              {activeHotel?.city ? `${activeHotel.city} · ` : ""}
              {payload?.snapshot.total_rooms ?? 0} {lang === "hi" ? "कमरे" : "Rooms"}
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
            <Pressable
              onPress={() => setAlertQuickOpen(true)}
              style={styles.iconBtn}
              accessibilityLabel="Sound and alert settings"
            >
              <Bell size={17} color={SARAI_V2_COLORS.inkPrimary} strokeWidth={2.2} />
            </Pressable>
            <LanguageToggle variant="light" />
          </View>
        </View>
      }
    >
      {error ? (
        <Text style={[styles.errorText, { fontFamily: fonts.semibold }]}>{error}</Text>
      ) : null}

      {/* 2 Side-by-Side Owner Snapshot Cards (Today + Balance Due) */}
      <View style={styles.snapRow}>
        <Card style={styles.snapCard} onPress={() => router.push("/(owner)/log")}>
          <Text style={[styles.snapLabel, { fontFamily: fonts.bold }]}>
            {lang === "hi" ? "आज की कमाई" : "Today"}
          </Text>
          <Text style={[styles.snapVal, { fontFamily: fonts.extrabold, color: SARAI_V2_COLORS.green }]}>
            {inr(totalToday)}
          </Text>
          <Text style={[styles.snapMeta, { fontFamily: fonts.medium }]} numberOfLines={1}>
            {inr(roomsToday)} {lang === "hi" ? "कमरे" : "Rooms"} · {inr(ordersToday)} {lang === "hi" ? "ऑर्डर" : "Orders"}
          </Text>
        </Card>

        <Card style={styles.snapCard} onPress={() => router.push("/(owner)/log")}>
          <Text style={[styles.snapLabel, { fontFamily: fonts.bold }]}>
            {lang === "hi" ? "बाकी राशि" : "Balance Due"}
          </Text>
          <Text style={[styles.snapVal, { fontFamily: fonts.extrabold, color: SARAI_V2_COLORS.brandPrimary }]}>
            {inr(totalDue)}
          </Text>
          <Text style={[styles.snapMeta, { fontFamily: fonts.medium }]} numberOfLines={1}>
            {inr(dueRooms)} {lang === "hi" ? "कमरे" : "Rooms"} · {inr(dueOrders)} {lang === "hi" ? "ऑर्डर" : "Orders"}
          </Text>
        </Card>
      </View>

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

      {/* 4 Compact Status KPI Tiles */}
      <View style={styles.kpiRow}>
        {[
          { val: counts.vacant, label: lang === "hi" ? "खाली" : "Vacant", color: SARAI_V2_COLORS.green },
          { val: counts.occupied, label: lang === "hi" ? "भरे" : "Occupied", color: SARAI_V2_COLORS.blue },
          { val: counts.booked, label: lang === "hi" ? "बुक" : "Booked", color: SARAI_V2_COLORS.purple },
          { val: counts.order, label: lang === "hi" ? "ऑर्डर" : "Orders", color: SARAI_V2_COLORS.amber },
        ].map((k) => (
          <View key={k.label} style={styles.kpiBox}>
            <Text style={[styles.kpiVal, { fontFamily: fonts.extrabold, color: k.color }]}>
              {k.val}
            </Text>
            <Text style={[styles.kpiLbl, { fontFamily: fonts.bold }]}>{k.label}</Text>
          </View>
        ))}
      </View>

      {/* Pending Self Check-In Waiting Approval Banner */}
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

      {/* Live New Order Banner */}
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
          onAction={() => void handleAcceptNewestOrder(firstNewOrder.id)}
          onPress={() => router.push("/(owner)/orders")}
        />
      ) : null}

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

      {payload?.sponsor_card && activeHotelId ? (
        <AdSlot card={payload.sponsor_card} hotelId={activeHotelId} />
      ) : null}

      <RoomOperationalDrawer
        visible={selectedRoomId !== null}
        hotelId={activeHotelId}
        roomId={selectedRoomId}
        roomFallbackLabel={selectedRoomId ? roomLabelsById[selectedRoomId] : undefined}
        allRooms={(payload?.rooms ?? []).map((r) => ({
          id: r.id,
          label: r.label,
          status: r.status,
        }))}
        onClose={() => setSelectedRoomId(null)}
        onMutated={loadHome}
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
        hotelName={activeHotel?.hotel_name ?? "Sarai Hotel"}
        city={activeHotel?.city ?? null}
        checkinShortCode={payload?.checkin_short_code ?? null}
        receptionPhone={payload?.reception_phone ?? null}
        onClose={() => setCheckinQrOpen(false)}
      />

      <OwnerAlertResolutionModal
        visible={activeAlertId !== null}
        hotelId={activeHotelId}
        alertId={activeAlertId}
        onClose={() => setActiveAlertId(null)}
        onResolved={loadHome}
      />

      <AlertQuickSettingsModal
        visible={alertQuickOpen}
        hotelId={activeHotelId}
        role="owner"
        muted={alertsMuted}
        alertScope={alertScope}
        onClose={() => setAlertQuickOpen(false)}
        onUpdated={(next) => {
          setAlertsMuted(next.muted);
          if (next.alert_scope === "owner_only" || next.alert_scope === "all_alerts") {
            setAlertScope(next.alert_scope);
          }
          setCrimsonAlarmEnabled(next.crimson_alarm);
        }}
      />

      <KitchenDelayModal
        visible={delayModalOpen}
        hotelId={activeHotelId}
        basePrepMinutes={payload?.base_prep_minutes ?? 20}
        currentDelayMinutes={payload?.kitchen_delay_minutes ?? 0}
        onClose={() => setDelayModalOpen(false)}
        onUpdated={loadHome}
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
  errorText: {
    backgroundColor: SARAI_V2_COLORS.redSoft,
    color: SARAI_V2_COLORS.red,
    borderRadius: SARAI_V2_RADIUS.md,
    padding: 10,
    fontSize: 12,
  },
  snapRow: { flexDirection: "row", gap: 10 },
  snapCard: { flex: 1, gap: 4, padding: 12 },
  snapLabel: { fontSize: 12, color: SARAI_V2_COLORS.inkSecondary },
  snapVal: { fontSize: 22, fontVariant: ["tabular-nums"], letterSpacing: -0.4 },
  snapMeta: { fontSize: 10, color: SARAI_V2_COLORS.inkMuted },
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
