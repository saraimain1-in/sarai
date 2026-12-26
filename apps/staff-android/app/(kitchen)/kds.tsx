import { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";
import { ChevronDown, ChevronUp, Clock, Lock, LogOut, Volume2, VolumeX } from "lucide-react-native";
import {
  SARAI_COLORS,
  SARAI_RADIUS,
  kitchenHomePayloadSchema,
  memberAlertPreferencesSchema,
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
  KITCHEN_SPEECH_LOCALES,
  speakKitchenOrder,
  type KitchenSpeechLocaleOption,
} from "../../lib/kitchen-speech";
import { shouldRingStaffLiveOrder } from "../../lib/alert-gating";
import { useAppContext } from "../../lib/app-context";
import { useI18n } from "../../lib/i18n";
import { formatElapsedLabel, isOrderLateOver20m } from "../../lib/desk-helpers";
import { clearRingCoordinator } from "../../lib/order-ring-coordinator";
import { useIncomingOrderAlarm } from "../../lib/order-ring-listener";
import { stopAlarm } from "../../modules/sarai-alarm";
import { createUniqueRealtimeChannelName } from "../../lib/realtime";
import { supabase } from "../../lib/supabase";

export default function KitchenKdsScreen() {
  const router = useRouter();
  const { activeStaff, pairedDevice, lockPin, signOut } = useAppContext();
  const { t } = useI18n();
  const hotelId = activeStaff?.hotel_id ?? null;

  const [payload, setPayload] = useState<KitchenHomePayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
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
      const { data, error: rpcErr } = await supabase.rpc(
        "get_role_home_payload",
        {
          p_hotel_id: hotelId,
          p_requested_role: "kitchen",
        },
      );
      if (rpcErr || !data) {
        throw new Error(rpcErr?.message ?? "Failed to load Kitchen KDS");
      }
      const parsed = kitchenHomePayloadSchema.parse(data);
      // Offline Voice-OUT: announce newly arrived live orders (never replay historical orders on first load)
      const incoming = parsed.live_orders.filter((o) => o.status === "new");
      if (initialOrdersLoadedRef.current && speechEnabled && !alertsMuted) {
        const brandNew = incoming.filter((o) => !seenOrderIdsRef.current.has(o.id));
        if (brandNew[0]) {
          speakKitchenOrder(brandNew[0], activeSpeechLocale.code);
        }
      }
      for (const o of parsed.live_orders) {
        seenOrderIdsRef.current.add(o.id);
      }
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

  // Tick elapsed timers every 15s locally without polling Postgres
  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 15_000);
    return () => clearInterval(timer);
  }, []);

  // Kitchen Realtime: STRICTLY PII-free public.orders filtered to department='kitchen' (Refinement 3)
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
        if (parsed.success) {
          setAlertsMuted(parsed.data.muted);
        }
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
    onForegroundChime: (count) => {
      setIncomingBannerCount(count);
    },
    onReconnect: () => {
      void loadKdsRef.current();
    },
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

  const lateCount =
    payload?.live_orders.filter(
      (o) => (o.status === "new" || o.status === "preparing") && isOrderLateOver20m(o.created_at, nowMs),
    ).length ?? payload?.snapshot.late_orders_over_20m ?? 0;

  return (
    <SafeAreaView style={styles.safeArea} edges={["top", "left", "right"]}>
      <View style={styles.darkStage}>
        <View style={styles.topRow}>
          <Pressable
            onPress={() => router.push("/portfolio-hub")}
            style={{ flex: 1, minWidth: 0 }}
          >
            <Text style={styles.eyebrow} numberOfLines={1}>
              {t("kitchen.eyebrow")} · {(activeStaff?.hotel_name ?? "HOTEL").toUpperCase()}
            </Text>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <Text style={styles.title} numberOfLines={1}>
                {t("kitchen.title")}
              </Text>
              <ChevronDown size={16} color="#FFFFFF" />
            </View>
          </Pressable>
          <View style={styles.headerActions}>
            {pairedDevice ? (
              <Pressable
                onPress={() => {
                  lockPin();
                  router.replace("/(auth)/staff-pin");
                }}
                style={styles.iconBtn}
              >
                <Lock size={14} color="#FFFFFF" />
              </Pressable>
            ) : null}
            <Pressable onPress={() => void handleSignOut()} style={styles.iconBtn}>
              <LogOut size={14} color="#FFFFFF" />
            </Pressable>
          </View>
        </View>

        <View style={styles.headerToolbar}>
          <Pressable
            onPress={() => setDelayModalOpen(true)}
            style={[
              styles.delayPill,
              (payload?.kitchen_delay_minutes ?? 0) > 0 && styles.delayPillBusy,
            ]}
          >
            <Clock
              size={11}
              color={(payload?.kitchen_delay_minutes ?? 0) > 0 ? "#FCD34D" : "#FFFFFF"}
            />
            <Text
              style={[
                styles.delayPillText,
                (payload?.kitchen_delay_minutes ?? 0) > 0 && { color: "#FCD34D" },
              ]}
            >
              {(payload?.kitchen_delay_minutes ?? 0) > 0
                ? t("delay.pillBusy", { mins: payload?.kitchen_delay_minutes ?? 0 })
                : t("delay.pillIdle")}
            </Text>
          </Pressable>
          <Pressable
            onPress={() => setAlertQuickOpen(true)}
            style={[
              styles.iconBtn,
              alertsMuted && { borderColor: "#D97706", backgroundColor: "#451A03" },
            ]}
          >
            {alertsMuted ? (
              <VolumeX size={15} color="#FCD34D" />
            ) : (
              <Volume2 size={15} color="#FFFFFF" />
            )}
          </Pressable>
          <Pressable
            onPress={() => setSpeechEnabled((v) => !v)}
            style={[
              styles.delayPill,
              speechEnabled && { borderColor: "#4ADE80", backgroundColor: "#052E16" },
            ]}
          >
            <Text style={[styles.delayPillText, speechEnabled && { color: "#4ADE80" }]}>
              {speechEnabled ? "TTS ON" : "TTS OFF"}
            </Text>
          </Pressable>
          <Pressable
            onPress={() =>
              setSpeechLocaleIdx((prev) => (prev + 1) % KITCHEN_SPEECH_LOCALES.length)
            }
            style={styles.delayPill}
          >
            <Text style={styles.delayPillText}>{activeSpeechLocale.shortLabel}</Text>
          </Pressable>
          <View style={{ marginLeft: "auto" }}>
            <LanguageToggle variant="dark" />
          </View>
        </View>

        <View style={styles.snapRow}>
          <View style={[styles.snapCard, lateCount > 0 && styles.snapCardLate]}>
            <Text style={styles.snapLabel}>{t("kitchen.newOrders")}</Text>
            <Text style={styles.snapValue}>{payload?.snapshot.new_orders ?? 0}</Text>
            <Text style={[styles.snapSub, lateCount > 0 && { color: "#FCA5A5" }]}>
              {lateCount > 0 ? t("kitchen.lateCount", { count: lateCount }) : t("kitchen.onTime")}
            </Text>
          </View>
          <View style={styles.snapCard}>
            <Text style={styles.snapLabel}>{t("kitchen.preparing")}</Text>
            <Text style={styles.snapValue}>
              {payload?.snapshot.preparing_orders ?? 0}
            </Text>
            <Text style={styles.snapSub}>{t("kitchen.activeStove")}</Text>
          </View>
          <View style={styles.snapCard}>
            <Text style={styles.snapLabel}>{t("kitchen.doneToday")}</Text>
            <Text style={styles.snapValue}>{payload?.snapshot.done_today ?? 0}</Text>
            <Text style={styles.snapSub}>
              {t("kitchen.oosCount", { count: payload?.snapshot.out_of_stock_count ?? 0 })}
            </Text>
          </View>
        </View>
      </View>

      <ScrollView style={styles.lightSheet} contentContainerStyle={{ padding: 16, paddingBottom: 32 }}>
        {incomingBannerCount > 0 ? (
          <View style={styles.incomingBanner}>
            <Text style={styles.incomingBannerText}>
              {incomingBannerCount === 1
                ? "1 NEW ORDER JUST ARRIVED"
                : `${incomingBannerCount} NEW ORDERS JUST ARRIVED`}
            </Text>
            <Pressable
              onPress={() => {
                stopAlarm();
                clearRingCoordinator();
                setIncomingBannerCount(0);
              }}
              style={styles.incomingBannerBtn}
            >
              <Text style={styles.incomingBannerBtnText}>OK</Text>
            </Pressable>
          </View>
        ) : null}
        {loading ? <ActivityIndicator color={SARAI_COLORS.inkPrimary} /> : null}
        {error ? <Text style={styles.error}>{error}</Text> : null}

        {(payload?.live_orders ?? []).length === 0 && !loading ? (
          <View style={styles.emptyCard}>
            <Text style={styles.emptyTitle}>{t("kitchen.noOrders")}</Text>
            <Text style={styles.emptySub}>
              New room-service food orders will ring and appear here automatically.
            </Text>
          </View>
        ) : (
          (payload?.live_orders ?? []).map((ord) => {
            const late =
              (ord.status === "new" || ord.status === "preparing") &&
              isOrderLateOver20m(ord.created_at, nowMs);
            const nextAction =
              ord.status === "new"
                ? { label: t("kitchen.accept"), status: "preparing" as const }
                : ord.status === "preparing"
                  ? { label: t("kitchen.markReady"), status: "ready" as const }
                  : { label: t("kitchen.markDelivered"), status: "delivered" as const };

            return (
              <View
                key={ord.id}
                style={[styles.orderCard, late && styles.orderCardLate]}
              >
                <View style={styles.orderHeader}>
                  <View style={styles.roomBadge}>
                    <Text style={styles.roomBadgeText}>RM {ord.room_label}</Text>
                  </View>
                  <View style={{ alignItems: "flex-end" }}>
                    <Text style={[styles.elapsed, late && { color: SARAI_COLORS.crimsonBg }]}>
                      {formatElapsedLabel(ord.created_at, nowMs)}
                      {late ? " · LATE" : ""}
                    </Text>
                    <Text style={styles.statusTag}>
                      {ord.status.toUpperCase()}
                      {ord.eta_minutes != null
                        ? ` · ${t("kds.etaTag", { mins: ord.eta_minutes })}`
                        : ""}
                    </Text>
                  </View>
                </View>

                {ord.dining_mode === "dine_in" ? (
                  <View style={{ backgroundColor: "#DCFCE7", borderWidth: 1, borderColor: "#16A34A", paddingHorizontal: 8, paddingVertical: 4, marginBottom: 8, alignSelf: "flex-start" }}>
                    <Text style={{ fontFamily: "JetBrainsMono_700Bold", fontSize: 10, color: "#166534" }}>
                      {typeof ord.dine_in_arrival_minutes === "number"
                        ? `DINE IN · ${ord.dine_in_arrival_minutes} MIN`
                        : "DINING HALL"}
                    </Text>
                  </View>
                ) : null}

                {ord.is_held ? (
                  <View style={styles.heldBadge}>
                    <Text style={styles.heldText}>{t("kds.heldBadge")}</Text>
                  </View>
                ) : null}

                {ord.moved_from_room_label ? (
                  <View style={styles.movedBadge}>
                    <Text style={styles.movedText}>
                      MOVED: {ord.moved_from_room_label} → {ord.room_label}
                    </Text>
                  </View>
                ) : null}

                <View style={styles.itemsList}>
                  {ord.items.map((item, idx) => (
                    <View key={idx} style={styles.itemLine}>
                      <Text style={styles.itemQty}>{item.quantity}×</Text>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.itemName}>{item.name}</Text>
                        {item.notes ? (
                          <Text style={styles.itemNoteTag}>{item.notes}</Text>
                        ) : null}
                      </View>
                    </View>
                  ))}
                </View>

                {(ord.removed_items ?? []).length > 0 ? (
                  <View style={styles.removedBox}>
                    {ord.removed_items.map((rm, rIdx) => (
                      <Text key={rIdx} style={styles.removedText}>
                        {t("kds.removedPrefix")} {rm.quantity}× {rm.name} ({rm.reason})
                      </Text>
                    ))}
                  </View>
                ) : null}

                {ord.note ? (
                  <Text style={styles.orderNote}>Note: {ord.note}</Text>
                ) : null}

                <View style={styles.secondaryActionsRow}>
                  <Pressable
                    disabled={updatingId === ord.id}
                    onPress={() => void handleAdvanceStatus(ord.id, nextAction.status)}
                    style={[
                      styles.actionBtn,
                      { flex: 1 },
                      ord.status === "new" && styles.actionBtnNew,
                      updatingId === ord.id && { opacity: 0.6 },
                    ]}
                  >
                    <Text style={styles.actionBtnText}>{nextAction.label}</Text>
                  </Pressable>
                  <Pressable
                    onPress={() => speakKitchenOrder(ord, activeSpeechLocale.code)}
                    style={[styles.secondaryBtn, { flex: 0, paddingHorizontal: 10 }]}
                  >
                    <Volume2 size={14} color="#0D0D0D" />
                  </Pressable>
                  <Pressable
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
                    style={[styles.secondaryBtn, { flex: 0, paddingHorizontal: 14 }]}
                  >
                    <Text style={styles.secondaryBtnText}>{t("common.more")}</Text>
                  </Pressable>
                </View>
              </View>
            );
          })
        )}

        {/* COLLAPSIBLE MORNING PRE-ORDERS */}
        {(payload?.morning_preorders ?? []).length > 0 ? (
          <View style={styles.morningBox}>
            <Pressable
              onPress={() => setShowMorning((prev) => !prev)}
              style={styles.morningHeader}
            >
              <Text style={styles.morningTitle}>
                SCHEDULED FOR TOMORROW MORNING ({payload!.morning_preorders.length})
              </Text>
              {showMorning ? (
                <ChevronUp size={16} color={SARAI_COLORS.inkPrimary} />
              ) : (
                <ChevronDown size={16} color={SARAI_COLORS.inkPrimary} />
              )}
            </Pressable>
            {showMorning ? (
              <View style={{ gap: 8, marginTop: 10 }}>
                {payload!.morning_preorders.map((ord) => (
                  <View key={ord.id} style={styles.morningCard}>
                    <View style={styles.orderHeader}>
                      <Text style={styles.morningRoom}>RM {ord.room_label}</Text>
                      <Text style={styles.morningSlot}>
                        {ord.scheduled_slot ?? "MORNING"}
                      </Text>
                    </View>
                    {ord.items.map((item, idx) => (
                      <Text key={idx} style={styles.morningItem}>
                        {item.quantity}× {item.name}
                        {item.notes ? ` (${item.notes})` : ""}
                      </Text>
                    ))}
                  </View>
                ))}
              </View>
            ) : null}
          </View>
        ) : null}
      </ScrollView>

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
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: SARAI_COLORS.canvasDark },
  darkStage: {
    backgroundColor: SARAI_COLORS.canvasDark,
    paddingHorizontal: 16,
    paddingTop: 14,
    paddingBottom: 16,
  },
  topRow: { flexDirection: "row", alignItems: "center", gap: 10 },
  headerToolbar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginTop: 10,
    marginBottom: 14,
  },
  eyebrow: {
    fontFamily: "JetBrainsMono_600SemiBold",
    fontSize: 10,
    letterSpacing: 1.4,
    color: SARAI_COLORS.inkMutedOnDark,
    marginBottom: 2,
  },
  title: {
    fontFamily: "PlusJakartaSans_800ExtraBold",
    fontSize: 24,
    letterSpacing: -0.6,
    color: "#FFFFFF",
  },
  headerActions: { flexDirection: "row", alignItems: "center", gap: 6 },
  delayPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 7,
    height: 34,
    borderWidth: 1,
    borderColor: SARAI_COLORS.hairlineDark,
    backgroundColor: SARAI_COLORS.surfaceDark,
  },
  delayPillBusy: {
    borderColor: "#D97706",
    backgroundColor: "#451A03",
  },
  delayPillText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 9,
    color: "#FFFFFF",
    fontVariant: ["tabular-nums"],
  },
  iconBtn: {
    width: 34,
    height: 34,
    borderWidth: 1,
    borderColor: SARAI_COLORS.hairlineDark,
    alignItems: "center",
    justifyContent: "center",
  },
  snapRow: { flexDirection: "row", gap: 8 },
  snapCard: {
    flex: 1,
    backgroundColor: SARAI_COLORS.surfaceDark,
    borderWidth: 1,
    borderColor: SARAI_COLORS.hairlineDark,
    padding: 10,
    borderRadius: SARAI_RADIUS.none,
  },
  snapCardLate: { borderColor: SARAI_COLORS.crimsonBg },
  snapLabel: {
    fontFamily: "JetBrainsMono_600SemiBold",
    fontSize: 9,
    letterSpacing: 1,
    color: SARAI_COLORS.inkMutedOnDark,
  },
  snapValue: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 24,
    color: "#FFFFFF",
    marginVertical: 2,
    fontVariant: ["tabular-nums"],
  },
  snapSub: {
    fontFamily: "JetBrainsMono_500Medium",
    fontSize: 9,
    color: SARAI_COLORS.inkMutedOnDark,
  },
  lightSheet: { flex: 1, backgroundColor: "#FFFFFF" },
  incomingBanner: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    backgroundColor: SARAI_COLORS.amberAccent,
    borderWidth: 1.5,
    borderColor: "#92400E",
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginBottom: 12,
  },
  incomingBannerText: {
    flex: 1,
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 11,
    letterSpacing: 0.6,
    color: "#0A0A0A",
  },
  incomingBannerBtn: {
    backgroundColor: SARAI_COLORS.canvasDark,
    paddingHorizontal: 12,
    paddingVertical: 6,
    marginLeft: 8,
  },
  incomingBannerBtnText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 10,
    color: "#FFFFFF",
  },
  error: {
    fontFamily: "PlusJakartaSans_600SemiBold",
    fontSize: 12,
    color: SARAI_COLORS.crimsonBg,
    backgroundColor: "#FEF2F2",
    borderWidth: 1,
    borderColor: "#FCA5A5",
    padding: 10,
    marginBottom: 10,
  },
  emptyCard: {
    borderWidth: 1,
    borderColor: SARAI_COLORS.dividerLight,
    padding: 24,
    alignItems: "center",
  },
  emptyTitle: {
    fontFamily: "PlusJakartaSans_700Bold",
    fontSize: 15,
    color: SARAI_COLORS.inkPrimary,
    marginBottom: 4,
  },
  emptySub: {
    fontFamily: "PlusJakartaSans_400Regular",
    fontSize: 12,
    color: SARAI_COLORS.inkSecondary,
    textAlign: "center",
  },
  orderCard: {
    borderWidth: 1.5,
    borderColor: SARAI_COLORS.inkPrimary,
    padding: 14,
    marginBottom: 12,
    backgroundColor: "#FFFFFF",
    borderRadius: SARAI_RADIUS.none,
  },
  orderCardLate: { borderColor: SARAI_COLORS.crimsonBg },
  orderHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 10,
  },
  roomBadge: {
    backgroundColor: SARAI_COLORS.canvasDark,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  roomBadgeText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 18,
    color: "#FFFFFF",
    fontVariant: ["tabular-nums"],
  },
  elapsed: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 12,
    color: SARAI_COLORS.inkPrimary,
    fontVariant: ["tabular-nums"],
  },
  statusTag: {
    fontFamily: "JetBrainsMono_600SemiBold",
    fontSize: 9,
    letterSpacing: 1,
    color: SARAI_COLORS.inkSecondary,
  },
  movedBadge: {
    backgroundColor: "#FEF3C7",
    borderWidth: 1,
    borderColor: "#F59E0B",
    alignSelf: "flex-start",
    paddingHorizontal: 6,
    paddingVertical: 3,
    marginBottom: 8,
  },
  movedText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 9,
    color: "#92400E",
  },
  heldBadge: {
    backgroundColor: "#FEF3C7",
    borderWidth: 1,
    borderColor: "#D97706",
    alignSelf: "flex-start",
    paddingHorizontal: 6,
    paddingVertical: 3,
    marginBottom: 8,
  },
  heldText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 9,
    letterSpacing: 0.6,
    color: "#92400E",
  },
  removedBox: {
    backgroundColor: "#FEF2F2",
    borderWidth: 1,
    borderColor: "#FECACA",
    paddingHorizontal: 8,
    paddingVertical: 6,
    marginBottom: 8,
    gap: 2,
  },
  removedText: {
    fontFamily: "JetBrainsMono_600SemiBold",
    fontSize: 10,
    color: "#991B1B",
    textDecorationLine: "line-through",
  },
  secondaryActionsRow: {
    flexDirection: "row",
    gap: 8,
    marginBottom: 8,
  },
  secondaryBtn: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 5,
    borderWidth: 1,
    borderColor: SARAI_COLORS.inkPrimary,
    paddingVertical: 9,
    backgroundColor: "#FFFFFF",
  },
  secondaryBtnActive: {
    backgroundColor: "#FEF3C7",
    borderColor: "#D97706",
  },
  secondaryBtnText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 10,
    letterSpacing: 0.6,
    color: SARAI_COLORS.inkPrimary,
  },
  itemsList: { gap: 6, marginBottom: 10 },
  itemLine: { flexDirection: "row", gap: 8, alignItems: "flex-start" },
  itemQty: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 15,
    color: SARAI_COLORS.inkPrimary,
    minWidth: 26,
    fontVariant: ["tabular-nums"],
  },
  itemName: {
    fontFamily: "PlusJakartaSans_700Bold",
    fontSize: 15,
    color: SARAI_COLORS.inkPrimary,
  },
  itemNoteTag: {
    fontFamily: "JetBrainsMono_600SemiBold",
    fontSize: 10,
    color: "#92400E",
    backgroundColor: "#FEF3C7",
    alignSelf: "flex-start",
    paddingHorizontal: 6,
    paddingVertical: 2,
    marginTop: 2,
  },
  orderNote: {
    fontFamily: "PlusJakartaSans_500Medium",
    fontSize: 12,
    color: SARAI_COLORS.inkSecondary,
    borderTopWidth: 1,
    borderTopColor: SARAI_COLORS.dividerLight,
    paddingTop: 8,
    marginBottom: 10,
  },
  actionBtn: {
    backgroundColor: SARAI_COLORS.canvasDark,
    paddingVertical: 12,
    alignItems: "center",
    borderRadius: SARAI_RADIUS.none,
  },
  actionBtnNew: { backgroundColor: "#166534" },
  actionBtnText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 12,
    letterSpacing: 1,
    color: "#FFFFFF",
  },
  morningBox: {
    borderWidth: 1,
    borderColor: SARAI_COLORS.dividerLight,
    padding: 12,
    marginTop: 6,
    backgroundColor: "#FAFAFA",
  },
  morningHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  morningTitle: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 10,
    letterSpacing: 0.8,
    color: SARAI_COLORS.inkPrimary,
  },
  morningCard: {
    borderWidth: 1,
    borderColor: SARAI_COLORS.dividerLight,
    backgroundColor: "#FFFFFF",
    padding: 10,
  },
  morningRoom: { fontFamily: "JetBrainsMono_700Bold", fontSize: 13, color: SARAI_COLORS.inkPrimary },
  morningSlot: { fontFamily: "JetBrainsMono_600SemiBold", fontSize: 10, color: "#92400E" },
  morningItem: { fontFamily: "PlusJakartaSans_500Medium", fontSize: 12, color: SARAI_COLORS.inkPrimary },
});
