import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import {
  Bell,
  ChevronDown,
  ChevronUp,
  Clock,
  Lock,
  LogOut,
  Volume2,
  VolumeX,
} from "lucide-react-native";
import {
  kitchenHomePayloadSchema,
  memberAlertPreferencesSchema,
  SARAI_V2_COLORS,
  SARAI_V2_RADIUS,
  type KitchenHomePayload,
} from "@sarai/shared";
import { AlertQuickSettingsModal } from "../../components/AlertQuickSettingsModal";
import { KitchenDelayModal } from "../../components/KitchenDelayModal";
import { LanguageToggle } from "../../components/LanguageToggle";
import {
  OrderActionsModal,
  type OrderActionsTarget,
} from "../../components/OrderActionsModal";
import {
  AlertBanner,
  Button,
  Card,
  Pill,
  ScreenShell,
} from "../../components/ui";
import { shouldRingStaffLiveOrder } from "../../lib/alert-gating";
import { useAppContext } from "../../lib/app-context";
import { formatElapsedLabel, isOrderLateOver20m } from "../../lib/desk-helpers";
import { useI18n } from "../../lib/i18n";
import {
  KITCHEN_SPEECH_LOCALES,
  speakKitchenOrder,
  type KitchenSpeechLocaleOption,
} from "../../lib/kitchen-speech";
import { clearRingCoordinator } from "../../lib/order-ring-coordinator";
import { useIncomingOrderAlarm } from "../../lib/order-ring-listener";
import { createUniqueRealtimeChannelName } from "../../lib/realtime";
import { supabase } from "../../lib/supabase";
import { stopAlarm } from "../../modules/sarai-alarm";

type KdsFilter = "all" | "new" | "preparing" | "ready";

/**
 * Kitchen KDS — Daylight Blue Sarai UI.
 * STRICT ISOLATION: Zero ads, zero room matrix, zero guest phone numbers, zero tariffs/revenue.
 */
export default function KitchenKdsScreen() {
  const router = useRouter();
  const { activeStaff, pairedDevice, lockPin, signOut } = useAppContext();
  const { fonts, lang } = useI18n();
  const hotelId = activeStaff?.hotel_id ?? null;

  const [payload, setPayload] = useState<KitchenHomePayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<KdsFilter>("all");
  const [showMorning, setShowMorning] = useState(false);
  const [updatingId, setUpdatingId] = useState<string | null>(null);
  const [alertsMuted, setAlertsMuted] = useState(false);
  const [alertQuickOpen, setAlertQuickOpen] = useState(false);
  const [delayModalOpen, setDelayModalOpen] = useState(false);
  const [moreOrderTarget, setMoreOrderTarget] = useState<OrderActionsTarget | null>(null);
  const [incomingBannerCount, setIncomingBannerCount] = useState(0);
  const [isFocused, setIsFocused] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [speechEnabled, setSpeechEnabled] = useState(true);
  const [speechLocaleIdx, setSpeechLocaleIdx] = useState(0);
  const seenOrderIdsRef = useRef<Set<string>>(new Set());
  const initialOrdersLoadedRef = useRef(false);
  const activeSpeechLocale: KitchenSpeechLocaleOption =
    KITCHEN_SPEECH_LOCALES[speechLocaleIdx] ?? KITCHEN_SPEECH_LOCALES[0]!;

  useFocusEffect(
    useCallback(() => {
      setIsFocused(true);
      return () => setIsFocused(false);
    }, []),
  );

  const loadKds = useCallback(async () => {
    if (!hotelId) {
      setLoading(false);
      return;
    }
    try {
      const { data, error: rpcErr } = await supabase.rpc("get_role_home_payload", {
        p_hotel_id: hotelId,
        p_requested_role: "kitchen",
      });
      if (rpcErr || !data) throw new Error(rpcErr?.message ?? "Failed to load Kitchen Orders");
      const parsed = kitchenHomePayloadSchema.parse(data);
      const incoming = parsed.live_orders.filter((o) => o.status === "new");
      if (initialOrdersLoadedRef.current && speechEnabled && !alertsMuted) {
        const brandNew = incoming.filter((o) => !seenOrderIdsRef.current.has(o.id));
        if (brandNew[0]) speakKitchenOrder(brandNew[0], activeSpeechLocale.code);
      }
      for (const o of parsed.live_orders) seenOrderIdsRef.current.add(o.id);
      initialOrdersLoadedRef.current = true;
      setPayload(parsed);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load orders");
    } finally {
      setLoading(false);
    }
  }, [activeSpeechLocale.code, alertsMuted, hotelId, speechEnabled]);

  const loadKdsRef = useRef(loadKds);
  useEffect(() => {
    loadKdsRef.current = loadKds;
  }, [loadKds]);

  useEffect(() => {
    void loadKds();
  }, [loadKds]);

  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 15_000);
    return () => clearInterval(timer);
  }, []);

  // STRICTLY PII-free Realtime filtered to department === 'kitchen'
  useEffect(() => {
    if (!hotelId) return;
    let disposed = false;
    const channel = supabase
      .channel(createUniqueRealtimeChannelName("kitchen-kds", hotelId))
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "orders",
          filter: `hotel_id=eq.${hotelId}`,
        },
        (evt) => {
          if (disposed) return;
          const row = (evt.new ?? evt.old) as { department?: string } | undefined;
          if (row?.department && row.department !== "kitchen") return;
          void loadKdsRef.current();
        },
      )
      .subscribe();
    return () => {
      disposed = true;
      void supabase.removeChannel(channel);
    };
  }, [hotelId]);

  useEffect(() => {
    if (!hotelId) return;
    let active = true;
    void supabase
      .rpc("get_member_alert_preferences", {
        p_hotel_id: hotelId,
        p_role: "kitchen",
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

  useIncomingOrderAlarm({
    hotelId,
    role: "kitchen",
    acceptingLiveOrders: shouldRingStaffLiveOrder({
      muted: alertsMuted,
      acceptingLiveOrders: true,
    }),
    isForegroundOrdersView: isFocused,
    ordersSnapshot: payload?.live_orders ?? null,
    onForegroundChime: (count) => setIncomingBannerCount(count),
    onReconnect: () => void loadKdsRef.current(),
  });

  const handleAdvanceStatus = async (
    orderId: string,
    nextStatus: "preparing" | "ready" | "delivered",
  ) => {
    if (!hotelId) return;
    setUpdatingId(orderId);
    try {
      const { error: rpcErr } = await supabase.rpc("update_order_status", {
        p_hotel_id: hotelId,
        p_order_id: orderId,
        p_new_status: nextStatus,
      });
      if (rpcErr) {
        setError(rpcErr.message);
        return;
      }
      await loadKds();
    } finally {
      setUpdatingId(null);
    }
  };

  const handleSignOut = async () => {
    await signOut();
    if (router.canDismiss()) router.dismissAll();
    router.replace("/(auth)/welcome");
  };

  const allOrders = useMemo(() => {
    const priority: Record<string, number> = { new: 0, preparing: 1, ready: 2 };
    return [...(payload?.live_orders ?? [])].sort((a, b) => {
      const pa = priority[a.status] ?? 3;
      const pb = priority[b.status] ?? 3;
      if (pa !== pb) return pa - pb;
      return new Date(a.created_at).getTime() - new Date(b.created_at).getTime();
    });
  }, [payload?.live_orders]);
  const counts = useMemo(
    () => ({
      all: allOrders.length,
      new: allOrders.filter((o) => o.status === "new").length,
      preparing: allOrders.filter((o) => o.status === "preparing").length,
      ready: allOrders.filter((o) => o.status === "ready").length,
    }),
    [allOrders],
  );
  const visibleOrders = filter === "all" ? allOrders : allOrders.filter((o) => o.status === filter);
  const lateCount = allOrders.filter(
    (o) => (o.status === "new" || o.status === "preparing") && isOrderLateOver20m(o.created_at, nowMs),
  ).length;
  const delayMins = payload?.kitchen_delay_minutes ?? 0;

  return (
    <ScreenShell
      header={
        <View style={styles.header}>
          <Pressable
            onPress={() => router.push("/portfolio-hub")}
            style={styles.hotelBtn}
          >
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={[styles.title, { fontFamily: fonts.extrabold }]} numberOfLines={1}>
                {lang === "hi" ? "किचन ऑर्डर" : "Kitchen Orders"}
              </Text>
              <Text style={[styles.sub, { fontFamily: fonts.medium }]} numberOfLines={1}>
                {activeStaff?.hotel_name ?? "Hotel"}
              </Text>
            </View>
            <ChevronDown size={15} color={SARAI_V2_COLORS.inkSecondary} />
          </Pressable>
          <View style={styles.headerRight}>
            <Pressable
              onPress={() => setAlertQuickOpen(true)}
              style={[styles.iconBtn, alertsMuted && styles.iconBtnMuted]}
            >
              <Bell size={16} color={alertsMuted ? SARAI_V2_COLORS.amber : SARAI_V2_COLORS.inkPrimary} />
            </Pressable>
            <LanguageToggle variant="light" />
            {pairedDevice ? (
              <Pressable
                onPress={() => {
                  lockPin();
                  router.replace("/(auth)/staff-pin");
                }}
                style={styles.iconBtn}
              >
                <Lock size={15} color={SARAI_V2_COLORS.inkPrimary} />
              </Pressable>
            ) : null}
            <Pressable onPress={() => void handleSignOut()} style={styles.iconBtn}>
              <LogOut size={15} color={SARAI_V2_COLORS.inkPrimary} />
            </Pressable>
          </View>
        </View>
      }
    >
      {/* 3 Compact Snapshot Tiles */}
      <View style={styles.kpiRow}>
        <View style={[styles.kpiBox, lateCount > 0 && styles.kpiLate]}>
          <Text
            style={[
              styles.kpiVal,
              { fontFamily: fonts.extrabold, color: lateCount > 0 ? SARAI_V2_COLORS.red : SARAI_V2_COLORS.amber },
            ]}
          >
            {payload?.snapshot.new_orders ?? 0}
          </Text>
          <Text style={[styles.kpiLbl, { fontFamily: fonts.bold }]}>
            {lang === "hi" ? "नए ऑर्डर" : "New"}
          </Text>
        </View>
        <View style={styles.kpiBox}>
          <Text style={[styles.kpiVal, { fontFamily: fonts.extrabold, color: SARAI_V2_COLORS.blue }]}>
            {payload?.snapshot.preparing_orders ?? 0}
          </Text>
          <Text style={[styles.kpiLbl, { fontFamily: fonts.bold }]}>
            {lang === "hi" ? "बन रहे" : "Preparing"}
          </Text>
        </View>
        <View style={styles.kpiBox}>
          <Text style={[styles.kpiVal, { fontFamily: fonts.extrabold, color: SARAI_V2_COLORS.green }]}>
            {payload?.snapshot.done_today ?? 0}
          </Text>
          <Text style={[styles.kpiLbl, { fontFamily: fonts.bold }]}>
            {lang === "hi" ? "आज पूर्ण" : "Done Today"}
          </Text>
        </View>
      </View>

      {/* Kitchen Pace + Clear Read Aloud Toggle */}
      <View style={styles.toolbarRow}>
        <Pill
          label={delayMins > 0 ? `Pace: +${delayMins}m` : "Kitchen Pace"}
          tone={delayMins > 0 ? "amber" : "neutral"}
          solid={delayMins > 0}
          size="md"
          leftIcon={
            <Clock
              size={13}
              color={delayMins > 0 ? SARAI_V2_COLORS.white : SARAI_V2_COLORS.inkSecondary}
            />
          }
          onPress={() => setDelayModalOpen(true)}
        />
        <Pill
          label={
            speechEnabled
              ? `${lang === "hi" ? "बोलकर बताएं ON" : "Read Aloud ON"}`
              : `${lang === "hi" ? "बोलकर बताएं OFF" : "Read Aloud OFF"}`
          }
          tone={speechEnabled ? "green" : "neutral"}
          leftIcon={
            speechEnabled ? (
              <Volume2 size={13} color={SARAI_V2_COLORS.green} />
            ) : (
              <VolumeX size={13} color={SARAI_V2_COLORS.inkSecondary} />
            )
          }
          onPress={() => setSpeechEnabled((v) => !v)}
        />
        <Pill
          label={activeSpeechLocale.shortLabel}
          tone="neutral"
          onPress={() =>
            setSpeechLocaleIdx((prev) => (prev + 1) % KITCHEN_SPEECH_LOCALES.length)
          }
        />
      </View>

      {/* Status Filter Pills */}
      <View style={styles.filterRow}>
        <Pill
          label={`${lang === "hi" ? "सभी" : "All"} (${counts.all})`}
          tone={filter === "all" ? "dark" : "neutral"}
          size="md"
          onPress={() => setFilter("all")}
        />
        <Pill
          label={`${lang === "hi" ? "नए" : "New"} (${counts.new})`}
          tone={filter === "new" ? "red" : "neutral"}
          solid={filter === "new"}
          size="md"
          onPress={() => setFilter("new")}
        />
        <Pill
          label={`${lang === "hi" ? "बन रहे" : "Preparing"} (${counts.preparing})`}
          tone={filter === "preparing" ? "amber" : "neutral"}
          solid={filter === "preparing"}
          size="md"
          onPress={() => setFilter("preparing")}
        />
        <Pill
          label={`${lang === "hi" ? "तैयार" : "Ready"} (${counts.ready})`}
          tone={filter === "ready" ? "green" : "neutral"}
          solid={filter === "ready"}
          size="md"
          onPress={() => setFilter("ready")}
        />
      </View>

      {incomingBannerCount > 0 ? (
        <AlertBanner
          tone="amber"
          title={
            incomingBannerCount === 1
              ? "1 New Order Just Arrived"
              : `${incomingBannerCount} New Orders Just Arrived`
          }
          actionLabel="OK"
          onAction={() => {
            stopAlarm();
            clearRingCoordinator();
            setIncomingBannerCount(0);
          }}
        />
      ) : null}

      {error ? <AlertBanner tone="red" title={error} /> : null}

      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator color={SARAI_V2_COLORS.brandPrimary} />
        </View>
      ) : visibleOrders.length === 0 ? (
        <Card>
          <Text style={[styles.emptyTitle, { fontFamily: fonts.extrabold }]}>
            {lang === "hi" ? "अभी कोई ऑर्डर नहीं है" : "No Live Orders"}
          </Text>
          <Text style={[styles.emptySub, { fontFamily: fonts.medium }]}>
            {lang === "hi"
              ? "नए खाने के ऑर्डर अपने आप यहाँ बजेंगे और दिखेंगे।"
              : "New room-service food orders will ring and appear here automatically."}
          </Text>
        </Card>
      ) : (
        visibleOrders.map((ord) => {
          const late =
            (ord.status === "new" || ord.status === "preparing") &&
            isOrderLateOver20m(ord.created_at, nowMs);
          const nextAction =
            ord.status === "new"
              ? { label: lang === "hi" ? "स्वीकारें और शुरू करें" : "Accept & Start", status: "preparing" as const, variant: "green" as const }
              : ord.status === "preparing"
                ? { label: lang === "hi" ? "खाना तैयार है" : "Mark Food Ready", status: "ready" as const, variant: "primary" as const }
                : { label: lang === "hi" ? "भेज दिया गया" : "Mark Delivered", status: "delivered" as const, variant: "green" as const };

          return (
            <Card key={ord.id} tone={late ? "red" : ord.status === "new" ? "amber" : "default"}>
              <View style={styles.orderTop}>
                <View style={styles.roomRow}>
                  <View style={styles.roomBadge}>
                    <Text style={[styles.roomBadgeText, { fontFamily: fonts.extrabold }]}>
                      RM {ord.room_label}
                    </Text>
                  </View>
                  <Pill
                    label={
                      ord.dining_mode === "dine_in"
                        ? typeof ord.dine_in_arrival_minutes === "number"
                          ? `Dine-In · ${ord.dine_in_arrival_minutes}m`
                          : "Dining Hall"
                        : "Room Delivery"
                    }
                    tone={ord.dining_mode === "dine_in" ? "green" : "blue"}
                  />
                </View>
                <View style={{ alignItems: "flex-end" }}>
                  <Text
                    style={[
                      styles.elapsed,
                      { fontFamily: fonts.bold, color: late ? SARAI_V2_COLORS.red : SARAI_V2_COLORS.inkSecondary },
                    ]}
                  >
                    {formatElapsedLabel(ord.created_at, nowMs)}
                    {late ? " · Late" : ""}
                  </Text>
                  {ord.eta_minutes != null ? (
                    <Text style={[styles.etaText, { fontFamily: fonts.semibold }]}>
                      ETA {ord.eta_minutes}m
                    </Text>
                  ) : null}
                </View>
              </View>

              {ord.is_held ? <Pill label="On Hold" tone="amber" /> : null}
              {ord.moved_from_room_label ? (
                <Pill
                  label={`Moved: ${ord.moved_from_room_label} → ${ord.room_label}`}
                  tone="purple"
                />
              ) : null}

              <View style={styles.itemsBox}>
                {ord.items.map((item, idx) => (
                  <View key={idx} style={styles.itemLine}>
                    <Text style={[styles.itemQty, { fontFamily: fonts.extrabold }]}>
                      {item.quantity}×
                    </Text>
                    <View style={{ flex: 1 }}>
                      <Text style={[styles.itemName, { fontFamily: fonts.bold }]}>
                        {item.name}
                      </Text>
                      {item.notes ? (
                        <Text style={[styles.itemNote, { fontFamily: fonts.medium }]}>
                          {item.notes}
                        </Text>
                      ) : null}
                    </View>
                  </View>
                ))}
              </View>

              {(ord.removed_items ?? []).length > 0 ? (
                <View style={styles.removedBox}>
                  {ord.removed_items.map((rm, rIdx) => (
                    <Text key={rIdx} style={[styles.removedText, { fontFamily: fonts.semibold }]}>
                      Removed {rm.quantity}× {rm.name} ({rm.reason})
                    </Text>
                  ))}
                </View>
              ) : null}

              {ord.note ? (
                <Text style={[styles.orderNote, { fontFamily: fonts.medium }]}>
                  Note: {ord.note}
                </Text>
              ) : null}

              <View style={styles.actionRow}>
                <View style={{ flex: 1 }}>
                  <Button
                    label={nextAction.label}
                    variant={nextAction.variant}
                    size="md"
                    loading={updatingId === ord.id}
                    onPress={() => void handleAdvanceStatus(ord.id, nextAction.status)}
                  />
                </View>
                <Pressable
                  onPress={() => speakKitchenOrder(ord, activeSpeechLocale.code)}
                  style={styles.speakBtn}
                  accessibilityLabel="Read order aloud"
                >
                  <Volume2 size={17} color={SARAI_V2_COLORS.inkPrimary} />
                </Pressable>
                <Button
                  label="ETA / Out"
                  variant="outline"
                  size="md"
                  fullWidth={false}
                  disabled={updatingId === ord.id}
                  onPress={() =>
                    setMoreOrderTarget({
                      orderId: ord.id,
                      roomLabel: ord.room_label,
                      status: ord.status,
                      deliveryMode: ord.delivery_mode,
                      etaMinutes: ord.eta_minutes ?? null,
                      isHeld: Boolean(ord.is_held),
                      items: ord.items,
                    })
                  }
                />
              </View>
            </Card>
          );
        })
      )}

      {/* Collapsible Morning Pre-Orders */}
      {(payload?.morning_preorders ?? []).length > 0 ? (
        <Card tone="blue">
          <Pressable
            onPress={() => setShowMorning((prev) => !prev)}
            style={styles.morningHead}
          >
            <Text style={[styles.morningTitle, { fontFamily: fonts.extrabold }]}>
              {lang === "hi"
                ? `कल सुबह के प्री-ऑर्डर (${payload!.morning_preorders.length})`
                : `Morning Pre-Orders (${payload!.morning_preorders.length})`}
            </Text>
            {showMorning ? (
              <ChevronUp size={18} color={SARAI_V2_COLORS.blue} />
            ) : (
              <ChevronDown size={18} color={SARAI_V2_COLORS.blue} />
            )}
          </Pressable>
          {showMorning ? (
            <View style={{ gap: 8, marginTop: 4 }}>
              {payload!.morning_preorders.map((ord) => (
                <View key={ord.id} style={styles.morningCard}>
                  <View style={styles.orderTop}>
                    <Text style={[styles.morningRoom, { fontFamily: fonts.extrabold }]}>
                      RM {ord.room_label}
                    </Text>
                    <Pill label={ord.scheduled_slot ?? "Morning"} tone="blue" />
                  </View>
                  {ord.items.map((item, idx) => (
                    <Text key={idx} style={[styles.morningItem, { fontFamily: fonts.semibold }]}>
                      {item.quantity} × {item.name}
                      {item.notes ? ` (${item.notes})` : ""}
                    </Text>
                  ))}
                </View>
              ))}
            </View>
          ) : null}
        </Card>
      ) : null}

      <AlertQuickSettingsModal
        visible={alertQuickOpen}
        hotelId={hotelId}
        role="kitchen"
        muted={alertsMuted}
        onUpdated={(next) => setAlertsMuted(next.muted)}
        onClose={() => setAlertQuickOpen(false)}
      />

      <KitchenDelayModal
        visible={delayModalOpen}
        hotelId={hotelId}
        currentDelayMinutes={payload?.kitchen_delay_minutes ?? 0}
        basePrepMinutes={payload?.base_prep_minutes ?? 20}
        onUpdated={loadKds}
        onClose={() => setDelayModalOpen(false)}
      />

      <OrderActionsModal
        visible={Boolean(moreOrderTarget)}
        hotelId={hotelId}
        order={moreOrderTarget}
        onUpdated={loadKds}
        onClose={() => setMoreOrderTarget(null)}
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
    paddingTop: 10,
    paddingBottom: 10,
    gap: 8,
  },
  hotelBtn: { flex: 1, flexDirection: "row", alignItems: "center", gap: 6, minWidth: 0 },
  title: { fontSize: 19, color: SARAI_V2_COLORS.inkPrimary },
  sub: { fontSize: 11.5, color: SARAI_V2_COLORS.inkSecondary },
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
  iconBtnMuted: {
    backgroundColor: SARAI_V2_COLORS.amberSoft,
    borderColor: "#FDE68A",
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
    gap: 2,
  },
  kpiLate: {
    backgroundColor: SARAI_V2_COLORS.redSoft,
    borderColor: "#FECACA",
  },
  kpiVal: { fontSize: 20, fontVariant: ["tabular-nums"] },
  kpiLbl: { fontSize: 11, color: SARAI_V2_COLORS.inkSecondary },
  toolbarRow: { flexDirection: "row", flexWrap: "wrap", gap: 7 },
  filterRow: { flexDirection: "row", flexWrap: "wrap", gap: 7 },
  center: { paddingVertical: 40, alignItems: "center" },
  emptyTitle: { fontSize: 15, color: SARAI_V2_COLORS.inkPrimary, textAlign: "center" },
  emptySub: {
    fontSize: 12.5,
    color: SARAI_V2_COLORS.inkSecondary,
    textAlign: "center",
    marginTop: -4,
  },
  orderTop: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8 },
  roomRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  roomBadge: {
    backgroundColor: SARAI_V2_COLORS.inkPrimary,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: SARAI_V2_RADIUS.sm,
  },
  roomBadgeText: { fontSize: 13, color: SARAI_V2_COLORS.white },
  elapsed: { fontSize: 11.5 },
  etaText: { fontSize: 11, color: SARAI_V2_COLORS.brandPrimary },
  itemsBox: {
    backgroundColor: SARAI_V2_COLORS.subtle,
    borderRadius: SARAI_V2_RADIUS.md,
    padding: 10,
    gap: 6,
  },
  itemLine: { flexDirection: "row", alignItems: "flex-start", gap: 8 },
  itemQty: { fontSize: 14, color: SARAI_V2_COLORS.brandPrimary, minWidth: 24 },
  itemName: { fontSize: 14, color: SARAI_V2_COLORS.inkPrimary },
  itemNote: { fontSize: 11.5, color: SARAI_V2_COLORS.amber, marginTop: 1 },
  removedBox: {
    backgroundColor: SARAI_V2_COLORS.redSoft,
    borderRadius: SARAI_V2_RADIUS.sm,
    padding: 8,
    gap: 2,
  },
  removedText: { fontSize: 11.5, color: SARAI_V2_COLORS.red },
  orderNote: { fontSize: 12, color: SARAI_V2_COLORS.inkSecondary },
  actionRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  speakBtn: {
    width: 46,
    height: 46,
    borderRadius: SARAI_V2_RADIUS.md,
    backgroundColor: SARAI_V2_COLORS.subtle,
    borderWidth: 1,
    borderColor: SARAI_V2_COLORS.borderSubtle,
    alignItems: "center",
    justifyContent: "center",
  },
  morningHead: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  morningTitle: { fontSize: 14, color: SARAI_V2_COLORS.blue },
  morningCard: {
    backgroundColor: SARAI_V2_COLORS.surface,
    borderRadius: SARAI_V2_RADIUS.md,
    padding: 10,
    gap: 4,
  },
  morningRoom: { fontSize: 13.5, color: SARAI_V2_COLORS.inkPrimary },
  morningItem: { fontSize: 12.5, color: SARAI_V2_COLORS.inkPrimary },
});
