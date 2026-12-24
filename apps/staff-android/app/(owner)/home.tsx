import { useCallback, useEffect, useMemo, useRef, useState, type ComponentRef } from "react";
import {
  ActivityIndicator,
  AppState,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from "react-native";
import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";
import { ArrowLeft, ArrowRight, ChevronDown, Clock, Moon, QrCode, Sun, Volume2, VolumeX } from "lucide-react-native";
import {
  SARAI_COLORS,
  SARAI_RADIUS,
  memberAlertPreferencesSchema,
  ownerHomePayloadSchema,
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
import { RoomOperationalDrawer } from "../../components/RoomOperationalDrawer";
import { buildOwnerActionQueue } from "../../lib/action-queue";
import {
  shouldRingOwnerLiveOrder,
  shouldRingOwnerTripwire,
} from "../../lib/alert-gating";
import { useAppContext } from "../../lib/app-context";
import { useSelfCheckinAlarm } from "../../lib/checkin-ring-listener";
import { useI18n } from "../../lib/i18n";
import { useOfflineSync } from "../../lib/offline-queue/useOfflineSync";
import { useIncomingOrderAlarm } from "../../lib/order-ring-listener";
import { createUniqueRealtimeChannelName } from "../../lib/realtime";
import {
  computeResponsiveRoomGrid,
  filterMatrixRooms,
  formatRoomPendingOrderBadge,
  type RoomFilterPill,
} from "../../lib/room-presets";
import { supabase } from "../../lib/supabase";
import { useOwnerTripwireAlarm } from "../../lib/tripwire-ring-listener";

export default function OwnerHomeScreen() {
  const router = useRouter();
  const { openAlertId } = useLocalSearchParams<{ openAlertId?: string }>();
  const { width } = useWindowDimensions();
  const { activeHotelId, activeHotel, profile } = useAppContext();
  const { t } = useI18n();

  const [payload, setPayload] = useState<OwnerHomePayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<RoomFilterPill>("all");
  const [queueIdx, setQueueIdx] = useState(0);
  const [selectedRoomId, setSelectedRoomId] = useState<string | null>(null);
  const [activeAlertId, setActiveAlertId] = useState<string | null>(null);
  const [crimsonAlarmEnabled, setCrimsonAlarmEnabled] = useState(true);
  const [alertsMuted, setAlertsMuted] = useState(false);
  const [alertScope, setAlertScope] = useState<OwnerAlertScope>("owner_only");
  const [alertQuickOpen, setAlertQuickOpen] = useState(false);
  const [checkinQrOpen, setCheckinQrOpen] = useState(false);
  const [delayModalOpen, setDelayModalOpen] = useState(false);
  const [nightConfirmOpen, setNightConfirmOpen] = useState(false);
  const [gridContainerWidth, setGridContainerWidth] = useState(0);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const queueScrollRef = useRef<ComponentRef<typeof ScrollView>>(null);

  useEffect(() => {
    if (openAlertId && typeof openAlertId === "string") {
      setActiveAlertId(openAlertId);
    }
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
        setAlertScope(
          parsed.data.alert_scope === "all_alerts" ? "all_alerts" : "owner_only",
        );
      });
    return () => {
      active = false;
    };
  }, [activeHotelId]);

  const roomLabelsById = useMemo(() => {
    const map: Record<string, string> = {};
    for (const r of payload?.rooms ?? []) {
      map[r.id] = r.label;
    }
    return map;
  }, [payload?.rooms]);

  const loadHome = useCallback(async () => {
    if (!activeHotelId) {
      setLoading(false);
      return;
    }
    try {
      const { data, error: rpcErr } = await supabase.rpc(
        "get_role_home_payload",
        {
          p_hotel_id: activeHotelId,
          p_requested_role: "owner",
        },
      );
      if (rpcErr || !data) {
        throw new Error(rpcErr?.message ?? "Failed to load Owner dashboard");
      }
      const parsed = ownerHomePayloadSchema.parse(data);
      setPayload(parsed);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load hotel data");
    } finally {
      setLoading(false);
    }
  }, [activeHotelId]);

  useEffect(() => {
    void loadHome();
  }, [loadHome]);

  const loadHomeRef = useRef(loadHome);
  useEffect(() => {
    loadHomeRef.current = loadHome;
  }, [loadHome]);

  useOwnerTripwireAlarm({
    hotelId: activeHotelId,
    enabled: shouldRingOwnerTripwire({
      muted: alertsMuted,
      crimsonAlarm: crimsonAlarmEnabled,
    }),
    roomLabelsById,
    alertsSnapshot: payload?.alerts ?? null,
    onReconnect: () => {
      void loadHomeRef.current();
    },
  });

  // When Owner chooses "All Alerts", also ring for Front Desk live orders
  useIncomingOrderAlarm({
    hotelId: activeHotelId,
    role: "front_desk",
    acceptingLiveOrders: shouldRingOwnerLiveOrder({
      muted: alertsMuted,
      alertScope,
      acceptingLiveOrders: payload?.accepting_live_orders ?? true,
    }),
    roomLabelsById,
    onReconnect: () => {
      void loadHomeRef.current();
    },
  });

  // When Owner chooses "All Alerts", also ring for guest self-check-in approvals
  useSelfCheckinAlarm({
    hotelId: activeHotelId,
    enabled: shouldRingOwnerLiveOrder({
      muted: alertsMuted,
      alertScope,
      acceptingLiveOrders: true,
    }),
    roomLabelsById,
    pendingSnapshot: payload?.pending_checkins ?? null,
    onReconnect: () => {
      void loadHomeRef.current();
    },
  });

  // Live elapsed timer tick for "1 order (3m ago)" room badges
  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 30_000);
    return () => clearInterval(id);
  }, []);

  // Re-sync whenever tab regains focus, app returns to foreground, or 15s fallback tick
  useFocusEffect(
    useCallback(() => {
      void loadHomeRef.current();
      const pollId = setInterval(() => {
        void loadHomeRef.current();
      }, 15_000);
      return () => clearInterval(pollId);
    }, []),
  );

  useEffect(() => {
    const appSub = AppState.addEventListener("change", (state) => {
      if (state === "active") {
        void loadHomeRef.current();
      }
    });
    let onVis: (() => void) | null = null;
    if (Platform.OS === "web" && typeof document !== "undefined") {
      onVis = () => {
        if (document.visibilityState === "visible") {
          void loadHomeRef.current();
        }
      };
      document.addEventListener("visibilitychange", onVis);
    }
    return () => {
      appSub.remove();
      if (onVis && typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", onVis);
      }
    };
  }, []);

  const shellWidth = Math.min(width, 430);
  const cardWidth = Math.max(260, Math.round((shellWidth - 40) * 0.88));
  const gridLayout = computeResponsiveRoomGrid(
    gridContainerWidth > 0 ? gridContainerWidth : width - 40,
    8,
  );

  const offline = useOfflineSync(activeHotelId, () => {
    void loadHomeRef.current();
  });

  // Live Supabase Realtime updates (strictly safe operational tables — never order_contacts/platform_guests)
  useEffect(() => {
    if (!activeHotelId) return;
    let disposed = false;
    const handleChange = () => {
      if (!disposed) {
        void loadHomeRef.current();
      }
    };
    const channel = supabase
      .channel(createUniqueRealtimeChannelName("owner-home", activeHotelId))
      .on("postgres_changes", { event: "*", schema: "public", table: "hotels", filter: `id=eq.${activeHotelId}` }, handleChange)
      .on("postgres_changes", { event: "*", schema: "public", table: "rooms", filter: `hotel_id=eq.${activeHotelId}` }, handleChange)
      .on("postgres_changes", { event: "*", schema: "public", table: "stays", filter: `hotel_id=eq.${activeHotelId}` }, handleChange)
      .on("postgres_changes", { event: "*", schema: "public", table: "orders", filter: `hotel_id=eq.${activeHotelId}` }, handleChange)
      .on("postgres_changes", { event: "*", schema: "public", table: "alerts", filter: `hotel_id=eq.${activeHotelId}` }, handleChange)
      .on("postgres_changes", { event: "*", schema: "public", table: "bookings", filter: `hotel_id=eq.${activeHotelId}` }, handleChange)
      .on("postgres_changes", { event: "*", schema: "public", table: "self_checkin_requests", filter: `hotel_id=eq.${activeHotelId}` }, handleChange)
      .on("postgres_changes", { event: "*", schema: "public", table: "menu_items", filter: `hotel_id=eq.${activeHotelId}` }, handleChange)
      .subscribe((status) => {
        if (!disposed && status === "SUBSCRIBED") {
          void loadHomeRef.current();
        }
      });

    return () => {
      disposed = true;
      void supabase.removeChannel(channel);
    };
  }, [activeHotelId]);

  const queueCards = useMemo(
    () =>
      payload
        ? buildOwnerActionQueue(payload, {
            missingRecoveryEmail: !profile?.recovery_email,
            t,
          })
        : [],
    [payload, profile?.recovery_email, t],
  );

  const filteredRooms = useMemo(
    () => (payload ? filterMatrixRooms(payload.rooms, filter) : []),
    [filter, payload],
  );

  const flaggedCount = payload?.rooms.filter((r) => r.has_open_alert).length ?? 0;
  const occupiedCount = payload?.rooms.filter((r) => r.status === "occupied").length ?? 0;
  const vacantCount =
    payload?.rooms.filter((r) => r.status === "vacant" || r.status === "cleaning").length ?? 0;
  const blockedCount =
    payload?.rooms.filter((r) => r.status === "maintenance").length ?? 0;

  const handleTrackSponsorEvent = useCallback(
    (campaignId: string, clicked: boolean) => {
      if (!activeHotelId) return;
      void supabase
        .rpc("record_sponsor_event", {
          p_campaign_id: campaignId,
          p_hotel_id: activeHotelId,
          p_clicked: clicked,
        })
        .then(
          () => {},
          () => {},
        );
    },
    [activeHotelId],
  );

  const showSponsorAboveRooms =
    Boolean(payload?.sponsor_card) &&
    payload?.sponsor_card?.placement === "below_queue" &&
    (payload?.alerts.length ?? 0) === 0;

  const handleToggleNightLock = async () => {
    if (!activeHotelId || !payload) return;
    await supabase.rpc("toggle_night_lock", {
      p_hotel_id: activeHotelId,
      p_accepting_live_orders: !payload.accepting_live_orders,
    });
    await loadHome();
  };

  const scrollQueueTo = (nextIdx: number) => {
    const clamped = Math.max(0, Math.min(queueCards.length - 1, nextIdx));
    setQueueIdx(clamped);
    queueScrollRef.current?.scrollTo({
      x: clamped * (cardWidth + 10),
      animated: true,
    });
  };

  const initials = (profile?.full_name || "OW")
    .split(/\s+/)
    .map((p) => p[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();

  return (
    <SafeAreaView style={styles.safeArea} edges={["top", "left", "right"]}>
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={{ paddingBottom: 28 }}
      >
        {/* PITCH-BLACK TOP OPERATIONAL STAGE */}
        <View style={styles.darkStage}>
          <View style={styles.headerTopRow}>
            <Pressable
              onPress={() => router.push("/portfolio-hub")}
              style={{ flex: 1, minWidth: 0 }}
            >
              <Text style={styles.locationEyebrow} numberOfLines={1}>
                {(activeHotel?.city || "HOTEL").toUpperCase()} ·{" "}
                {payload?.snapshot.total_rooms ?? activeHotel?.total_rooms ?? 0}{" "}
                ROOMS ·{" "}
                {payload?.active_season === "peak_season" ? "PEAK" : "OFF"}
              </Text>
              <View style={styles.hotelSwitcher}>
                <Text style={styles.hotelName} numberOfLines={1}>
                  {activeHotel?.hotel_name ?? "Sarai Property"}
                </Text>
                <ChevronDown size={16} color="#FFFFFF" />
              </View>
            </Pressable>

            <Pressable
              onPress={() => router.push("/(owner)/settings")}
              style={styles.avatarBox}
            >
              <Text style={styles.avatarText}>{initials}</Text>
            </Pressable>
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
                  ? `+${payload?.kitchen_delay_minutes ?? 0}M`
                  : t("delay.pillIdle")}
              </Text>
            </Pressable>
            <Pressable
              onPress={() => setNightConfirmOpen(true)}
              style={[
                styles.nightPill,
                payload && !payload.accepting_live_orders
                  ? styles.nightPillOff
                  : styles.nightPillOn,
              ]}
            >
              {payload && !payload.accepting_live_orders ? (
                <Moon size={12} color="#FFFFFF" />
              ) : (
                <Sun size={12} color="#FFFFFF" />
              )}
              <Text style={styles.nightPillText}>
                {payload && !payload.accepting_live_orders
                  ? t("common.night")
                  : t("common.online")}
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
                <VolumeX size={16} color="#FCD34D" />
              ) : (
                <Volume2 size={16} color="#FFFFFF" />
              )}
              {(payload?.alerts.length ?? 0) > 0 ? (
                <View style={styles.alertDot} />
              ) : null}
            </Pressable>
            <View style={{ marginLeft: "auto" }}>
              <LanguageToggle variant="dark" />
            </View>
          </View>

          {/* 3-CARD SNAPSHOT (Explicitly LOGGED REV., never EARNING) */}
          <View style={styles.snapshotHeader}>
            <Text style={styles.sectionEyebrow}>{t("owner.snapshot")}</Text>
            <Text style={styles.liveTag}>{t("owner.liveTag")}</Text>
          </View>

          {loading ? (
            <ActivityIndicator color="#FFFFFF" style={{ marginVertical: 20 }} />
          ) : error ? (
            <Text style={styles.errorDark}>{error}</Text>
          ) : payload ? (
            <>
              <View style={styles.snapshotRow}>
                <View style={styles.snapCard}>
                  <Text style={styles.snapLabel}>{t("owner.loggedRev")}</Text>
                  <Text style={styles.snapValue}>
                    ₹{payload.snapshot.logged_revenue_today.toLocaleString("en-IN")}
                  </Text>
                  <Text style={styles.snapSub}>{t("owner.loggedRevSub")}</Text>
                </View>
                <View style={styles.snapCard}>
                  <Text style={styles.snapLabel}>{t("owner.rooms")}</Text>
                  <Text style={styles.snapValue}>
                    {payload.snapshot.occupied_rooms}/{payload.snapshot.total_rooms}
                  </Text>
                  <Text style={styles.snapSub}>{t("owner.filterOccupied", { count: payload.snapshot.occupied_rooms })}</Text>
                </View>
                <View style={styles.snapCard}>
                  <Text style={styles.snapLabel}>{t("owner.orders")}</Text>
                  <Text style={styles.snapValue}>
                    {payload.snapshot.active_kitchen_orders +
                      payload.snapshot.active_room_service_orders}
                  </Text>
                  <Text style={styles.snapSub}>
                    {t("owner.ordersSplit", {
                      kit: payload.snapshot.active_kitchen_orders,
                      rm: payload.snapshot.active_room_service_orders,
                    })}
                  </Text>
                </View>
              </View>

              {/* PRIORITY ACTION QUEUE (88% / 12% peek carousel) */}
              <View style={styles.queueHeader}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                  <Text style={styles.sectionEyebrow}>{t("owner.actionQueue")}</Text>
                  {payload.alerts.length > 0 ? (
                    <View style={styles.tripwireBadge}>
                      <Text style={styles.tripwireBadgeText}>
                        {t("owner.alertCountBadge", { count: payload.alerts.length })}
                      </Text>
                    </View>
                  ) : null}
                </View>

                <View style={styles.queueControls}>
                  <Text style={styles.queueCounter}>
                    0{queueIdx + 1} / 0{queueCards.length}
                  </Text>
                  <Pressable
                    onPress={() => scrollQueueTo(queueIdx - 1)}
                    style={styles.arrowBox}
                  >
                    <ArrowLeft size={12} color="#FFFFFF" />
                  </Pressable>
                  <Pressable
                    onPress={() => scrollQueueTo(queueIdx + 1)}
                    style={styles.arrowBox}
                  >
                    <ArrowRight size={12} color="#FFFFFF" />
                  </Pressable>
                </View>
              </View>

              <ScrollView
                ref={queueScrollRef}
                horizontal
                showsHorizontalScrollIndicator={false}
                snapToInterval={cardWidth + 10}
                decelerationRate="fast"
                contentContainerStyle={{ gap: 10 }}
                onMomentumScrollEnd={(e) => {
                  const idx = Math.round(
                    e.nativeEvent.contentOffset.x / (cardWidth + 10),
                  );
                  setQueueIdx(Math.max(0, Math.min(queueCards.length - 1, idx)));
                }}
              >
                {queueCards.map((card) => {
                  const isAlert = card.kind === "alert";
                  const isSetup = card.kind === "setup";
                  const isUpcoming = card.kind === "upcoming";
                  return (
                    <View
                      key={card.id}
                      style={[
                        styles.queueCard,
                        { width: cardWidth },
                        isAlert
                          ? styles.queueAlert
                          : isSetup
                            ? styles.queueSetup
                            : isUpcoming
                              ? styles.queueUpcoming
                              : styles.queueClear,
                      ]}
                    >
                      <View
                        style={[
                          styles.queueBand,
                          isAlert
                            ? styles.bandAlert
                            : isSetup
                              ? styles.bandSetup
                              : isUpcoming
                                ? styles.bandUpcoming
                                : styles.bandClear,
                        ]}
                      >
                        <Text style={styles.bandText} numberOfLines={1}>
                          {card.eyebrow}
                        </Text>
                        {card.timestamp ? (
                          <Text style={styles.bandTime}>{card.timestamp}</Text>
                        ) : null}
                      </View>
                      <View style={styles.queueBody}>
                        <Text style={styles.queueTitle}>{card.title}</Text>
                        <Text style={styles.queueDesc} numberOfLines={2}>
                          {card.body}
                        </Text>
                        {card.alertId ? (
                          <Pressable
                            onPress={() => setActiveAlertId(card.alertId ?? null)}
                            style={styles.queueCta}
                          >
                            <Text style={styles.queueCtaText}>
                              {card.ctaLabel}
                            </Text>
                          </Pressable>
                        ) : card.ctaRoute ? (
                          <Pressable
                            onPress={() => {
                              const route = card.ctaRoute!;
                              if (route.startsWith("/(owner)/settings/")) {
                                router.push({
                                  pathname: route,
                                  params: { from: "home" },
                                });
                              } else {
                                router.push(route);
                              }
                            }}
                            style={styles.queueCta}
                          >
                            <Text style={styles.queueCtaText}>
                              {card.ctaLabel}
                            </Text>
                          </Pressable>
                        ) : null}
                      </View>
                    </View>
                  );
                })}
              </ScrollView>
            </>
          ) : null}
        </View>

        {/* STARK WHITE LOWER STAGE: 2xN ROOM MATRIX + DYNAMIC AD SLOT */}
        <View style={styles.lightSheet}>
          {showSponsorAboveRooms ? (
            <AdSlot
              card={payload?.sponsor_card ?? null}
              hotelId={activeHotelId}
              onTrackEvent={handleTrackSponsorEvent}
            />
          ) : null}

          <View style={styles.matrixHeader}>
            <Text style={styles.matrixEyebrow}>{t("owner.liveRooms")}</Text>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
              {payload?.checkin_short_code ? (
                <Pressable
                  onPress={() => setCheckinQrOpen(true)}
                  style={styles.checkinQrBtn}
                >
                  <QrCode size={12} color="#FFFFFF" />
                  <Text style={styles.checkinQrBtnText}>{t("owner.checkinQr")}</Text>
                </Pressable>
              ) : null}
              <Pressable
                onPress={() =>
                  router.push({
                    pathname: "/(owner)/settings/rooms-rates",
                    params: { from: "home" },
                  })
                }
              >
                <Text style={styles.matrixLink}>{t("owner.editRooms")}</Text>
              </Pressable>
            </View>
          </View>

          <View style={styles.filterRow}>
            {(
              [
                { id: "all", label: t("owner.filterAll", { count: payload?.rooms.length ?? 0 }) },
                { id: "flagged", label: t("owner.filterFlagged", { count: flaggedCount }) },
                { id: "occupied", label: t("owner.filterOccupied", { count: occupiedCount }) },
                { id: "vacant", label: t("owner.filterVacant", { count: vacantCount }) },
                ...(blockedCount > 0
                  ? ([{ id: "maintenance", label: t("owner.filterBlocked", { count: blockedCount }) }] as const)
                  : []),
              ] as const
            ).map((pill) => (
              <Pressable
                key={pill.id}
                onPress={() => setFilter(pill.id)}
                style={[
                  styles.filterPill,
                  filter === pill.id && styles.filterPillActive,
                ]}
              >
                <Text
                  style={[
                    styles.filterPillText,
                    filter === pill.id && styles.filterPillTextActive,
                  ]}
                >
                  {pill.label}
                </Text>
              </Pressable>
            ))}
          </View>

          <View
            style={[styles.roomGrid, { gap: gridLayout.gap }]}
            onLayout={(e) => {
              const w = Math.floor(e.nativeEvent.layout.width);
              if (w > 0 && Math.abs(w - gridContainerWidth) > 2) {
                setGridContainerWidth(w);
              }
            }}
          >
            {filteredRooms.map((room) => {
              const occupied = room.status === "occupied";
              const flagged = room.has_open_alert;
              const isDoNotBook = room.status === "maintenance";
              const orderBadge = formatRoomPendingOrderBadge(
                room.pending_orders_count ?? 0,
                room.oldest_pending_order_at,
                nowMs,
              );
              return (
                <Pressable
                  key={room.id}
                  onPress={() => setSelectedRoomId(room.id)}
                  style={[
                    styles.roomTile,
                    { width: gridLayout.tileWidth },
                    occupied && !flagged && styles.roomOccupied,
                    flagged && styles.roomFlagged,
                    isDoNotBook && !flagged && styles.roomBlocked,
                  ]}
                >
                  <View style={styles.roomTop}>
                    <Text
                      style={[
                        styles.roomLabel,
                        occupied && !flagged && styles.roomLabelOnDark,
                        flagged && styles.roomLabelFlagged,
                        isDoNotBook && !flagged && styles.roomLabelBlocked,
                      ]}
                      numberOfLines={1}
                    >
                      {room.label}
                    </Text>
                    {flagged ? <View style={styles.flagSquare} /> : null}
                  </View>
                  <Text
                    style={[
                      styles.roomStatus,
                      occupied && !flagged && styles.roomStatusOnDark,
                      flagged && styles.roomStatusFlagged,
                      isDoNotBook && !flagged && styles.roomStatusBlocked,
                    ]}
                    numberOfLines={1}
                  >
                    {flagged
                      ? t("owner.statusFlagged")
                      : isDoNotBook
                        ? t("owner.statusDoNotBook")
                        : occupied
                          ? (room.active_guest_name ?? "occupied").split(" ")[0]?.toLowerCase()
                          : room.status === "cleaning"
                            ? t("owner.statusCleaning")
                            : t("owner.statusVacant")}
                  </Text>
                  {orderBadge ? (
                    <View style={styles.orderBadge}>
                      <Text style={styles.orderBadgeText} numberOfLines={1}>
                        {orderBadge}
                      </Text>
                    </View>
                  ) : null}
                  {(room.pending_checkin_count ?? 0) > 0 ? (
                    <View style={styles.approvalBadge}>
                      <Text style={styles.approvalBadgeText} numberOfLines={1}>
                        {t("owner.statusApproval")}
                      </Text>
                    </View>
                  ) : null}
                </Pressable>
              );
            })}
          </View>

          {/* Dynamic Owner-only native sponsor slot BELOW rooms (0px height if null) */}
          {!showSponsorAboveRooms ? (
            <AdSlot
              card={payload?.sponsor_card ?? null}
              hotelId={activeHotelId}
              onTrackEvent={handleTrackSponsorEvent}
            />
          ) : null}
        </View>
      </ScrollView>

      <RoomOperationalDrawer
        visible={Boolean(selectedRoomId)}
        hotelId={activeHotelId}
        roomId={selectedRoomId}
        roomFallbackLabel={
          payload?.rooms.find((r) => r.id === selectedRoomId)?.label
        }
        allRooms={(payload?.rooms ?? []).map((r) => ({
          id: r.id,
          label: r.label,
          status: r.status,
        }))}
        onClose={() => setSelectedRoomId(null)}
        onMutated={loadHome}
        executeOrQueue={offline.executeOrQueue}
      />

      <OwnerAlertResolutionModal
        visible={Boolean(activeAlertId)}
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
        onUpdated={(next) => {
          setAlertsMuted(next.muted);
          setCrimsonAlarmEnabled(next.crimson_alarm);
          setAlertScope(
            next.alert_scope === "all_alerts" ? "all_alerts" : "owner_only",
          );
        }}
        onOpenFullSettings={() => router.push("/(owner)/settings/alerts")}
        onClose={() => setAlertQuickOpen(false)}
      />

      <HotelCheckinQrModal
        visible={checkinQrOpen}
        hotelName={activeHotel?.hotel_name ?? "Sarai Hotel"}
        city={activeHotel?.city ?? null}
        checkinShortCode={payload?.checkin_short_code ?? null}
        receptionPhone={payload?.reception_phone ?? null}
        onClose={() => setCheckinQrOpen(false)}
      />

      <ConfirmModal
        visible={nightConfirmOpen}
        eyebrow={t("owner.nightLockEyebrow")}
        title={
          payload?.accepting_live_orders
            ? t("owner.nightLockTitlePause")
            : t("owner.nightLockTitleResume")
        }
        body={
          payload?.accepting_live_orders
            ? t("owner.nightLockBodyPause")
            : t("owner.nightLockBodyResume")
        }
        confirmLabel={t("common.confirm")}
        declineLabel={t("common.decline")}
        onConfirm={() => {
          setNightConfirmOpen(false);
          void handleToggleNightLock();
        }}
        onDecline={() => setNightConfirmOpen(false)}
      />

      <KitchenDelayModal
        visible={delayModalOpen}
        hotelId={activeHotelId}
        currentDelayMinutes={payload?.kitchen_delay_minutes ?? 0}
        basePrepMinutes={payload?.base_prep_minutes ?? 20}
        onUpdated={loadHome}
        onClose={() => setDelayModalOpen(false)}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: SARAI_COLORS.canvasDark },
  scroll: { flex: 1, backgroundColor: "#FFFFFF" },
  darkStage: {
    backgroundColor: SARAI_COLORS.canvasDark,
    paddingHorizontal: 20,
    paddingTop: 14,
    paddingBottom: 20,
  },
  headerTopRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
  },
  headerToolbar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginTop: 10,
    marginBottom: 16,
  },
  locationEyebrow: {
    fontFamily: "JetBrainsMono_600SemiBold",
    fontSize: 9,
    letterSpacing: 1.4,
    color: SARAI_COLORS.inkMutedOnDark,
    marginBottom: 3,
  },
  hotelSwitcher: { flexDirection: "row", alignItems: "center", gap: 6 },
  hotelName: {
    fontFamily: "PlusJakartaSans_800ExtraBold",
    fontSize: 18,
    letterSpacing: -0.4,
    color: "#FFFFFF",
    flexShrink: 1,
  },
  headerIcons: { flexDirection: "row", alignItems: "center", gap: 6 },
  nightPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 6,
    borderWidth: 1,
    borderRadius: SARAI_RADIUS.none,
  },
  nightPillOn: {
    borderColor: SARAI_COLORS.hairlineDark,
    backgroundColor: SARAI_COLORS.surfaceDark,
  },
  nightPillOff: {
    borderColor: SARAI_COLORS.amberAccent,
    backgroundColor: SARAI_COLORS.amberBg,
  },
  nightPillText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 9,
    color: "#FFFFFF",
  },
  iconBtn: {
    width: 32,
    height: 32,
    borderWidth: 1,
    borderColor: SARAI_COLORS.hairlineDark,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: SARAI_RADIUS.none,
  },
  alertDot: {
    position: "absolute",
    top: 5,
    right: 5,
    width: 6,
    height: 6,
    backgroundColor: SARAI_COLORS.crimsonAccent,
  },
  avatarBox: {
    width: 32,
    height: 32,
    borderWidth: 1,
    borderColor: SARAI_COLORS.hairlineDark,
    backgroundColor: SARAI_COLORS.surfaceDark,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: SARAI_RADIUS.none,
  },
  avatarText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 11,
    color: "#FFFFFF",
  },
  snapshotHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 8,
  },
  sectionEyebrow: {
    fontFamily: "JetBrainsMono_600SemiBold",
    fontSize: 10,
    letterSpacing: 1.5,
    color: SARAI_COLORS.inkMutedOnDark,
  },
  liveTag: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 9,
    color: SARAI_COLORS.emeraldAccent,
    letterSpacing: 1.2,
  },
  errorDark: {
    fontFamily: "PlusJakartaSans_500Medium",
    fontSize: 12,
    color: "#FCA5A5",
    paddingVertical: 14,
  },
  snapshotRow: {
    flexDirection: "row",
    borderWidth: 1,
    borderColor: SARAI_COLORS.hairlineDark,
    backgroundColor: SARAI_COLORS.surfaceDark,
    marginBottom: 18,
  },
  snapCard: {
    flex: 1,
    paddingHorizontal: 10,
    paddingVertical: 12,
    borderRightWidth: 1,
    borderRightColor: SARAI_COLORS.hairlineDark,
  },
  snapLabel: {
    fontFamily: "JetBrainsMono_600SemiBold",
    fontSize: 9,
    letterSpacing: 1.1,
    color: SARAI_COLORS.inkMutedOnDark,
    marginBottom: 6,
  },
  snapValue: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 17,
    color: "#FFFFFF",
    fontVariant: ["tabular-nums"],
    marginBottom: 3,
  },
  snapSub: {
    fontFamily: "JetBrainsMono_400Regular",
    fontSize: 9,
    color: "#A1A1AA",
    fontVariant: ["tabular-nums"],
  },
  queueHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 10,
  },
  tripwireBadge: {
    backgroundColor: SARAI_COLORS.crimsonBg,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  tripwireBadgeText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 9,
    color: "#FFFFFF",
  },
  queueControls: { flexDirection: "row", alignItems: "center", gap: 6 },
  queueCounter: {
    fontFamily: "JetBrainsMono_600SemiBold",
    fontSize: 10,
    color: SARAI_COLORS.inkMutedOnDark,
    fontVariant: ["tabular-nums"],
  },
  arrowBox: {
    width: 24,
    height: 24,
    borderWidth: 1,
    borderColor: SARAI_COLORS.hairlineDark,
    alignItems: "center",
    justifyContent: "center",
  },
  queueCard: {
    borderWidth: 1,
    borderRadius: SARAI_RADIUS.none,
    overflow: "hidden",
  },
  queueAlert: { backgroundColor: "#2B0B0E", borderColor: "#7F1D1D" },
  queueSetup: { backgroundColor: "#141418", borderColor: "#3F3F46" },
  queueUpcoming: { backgroundColor: "#062319", borderColor: "#14532D" },
  queueClear: { backgroundColor: "#121214", borderColor: "#222226" },
  queueBand: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  bandAlert: { backgroundColor: "#B91C1C" },
  bandSetup: { backgroundColor: "#D97706" },
  bandUpcoming: { backgroundColor: "#15803D" },
  bandClear: { backgroundColor: "#27272A" },
  bandText: {
    flex: 1,
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 9,
    letterSpacing: 1.2,
    color: "#FFFFFF",
  },
  bandTime: {
    fontFamily: "JetBrainsMono_600SemiBold",
    fontSize: 9,
    color: "#FFFFFF",
    fontVariant: ["tabular-nums"],
  },
  queueBody: { padding: 14 },
  queueTitle: {
    fontFamily: "PlusJakartaSans_800ExtraBold",
    fontSize: 18,
    letterSpacing: -0.4,
    color: "#FFFFFF",
    marginBottom: 4,
  },
  queueDesc: {
    fontFamily: "PlusJakartaSans_400Regular",
    fontSize: 12,
    lineHeight: 17,
    color: "#D4D4D8",
    marginBottom: 12,
  },
  queueCta: {
    alignSelf: "flex-start",
    backgroundColor: "#FFFFFF",
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: SARAI_RADIUS.none,
  },
  queueCtaText: {
    fontFamily: "PlusJakartaSans_700Bold",
    fontSize: 11,
    color: SARAI_COLORS.inkPrimary,
  },
  lightSheet: {
    backgroundColor: "#FFFFFF",
    paddingHorizontal: 20,
    paddingTop: 18,
    paddingBottom: 10,
  },
  matrixHeader: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "space-between",
    alignItems: "center",
    gap: 8,
    marginBottom: 12,
  },
  matrixEyebrow: {
    fontFamily: "JetBrainsMono_600SemiBold",
    fontSize: 10,
    letterSpacing: 1.3,
    color: SARAI_COLORS.inkSecondary,
    flexShrink: 1,
  },
  matrixLink: {
    fontFamily: "PlusJakartaSans_700Bold",
    fontSize: 11,
    color: SARAI_COLORS.inkPrimary,
    textDecorationLine: "underline",
  },
  filterRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
    marginBottom: 14,
  },
  filterPill: {
    borderWidth: 1,
    borderColor: SARAI_COLORS.dividerLight,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: SARAI_RADIUS.none,
  },
  filterPillActive: {
    backgroundColor: SARAI_COLORS.canvasDark,
    borderColor: SARAI_COLORS.canvasDark,
  },
  filterPillText: {
    fontFamily: "JetBrainsMono_600SemiBold",
    fontSize: 10,
    color: SARAI_COLORS.inkPrimary,
    fontVariant: ["tabular-nums"],
  },
  filterPillTextActive: { color: "#FFFFFF" },
  roomGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  roomTile: {
    minHeight: 74,
    borderWidth: 1,
    borderColor: SARAI_COLORS.dividerLight,
    backgroundColor: "#FFFFFF",
    padding: 8,
    justifyContent: "space-between",
    borderRadius: SARAI_RADIUS.none,
  },
  roomBlocked: {
    backgroundColor: "#FFFBEB",
    borderColor: "#D97706",
    borderStyle: "dashed",
  },
  roomLabelBlocked: { color: "#92400E" },
  roomStatusBlocked: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 8.5,
    color: "#92400E",
  },
  orderBadge: {
    marginTop: 4,
    backgroundColor: "#D97706",
    paddingHorizontal: 4,
    paddingVertical: 2,
  },
  orderBadgeText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 8,
    color: "#FFFFFF",
  },
  approvalBadge: {
    marginTop: 3,
    backgroundColor: SARAI_COLORS.amberAccent,
    paddingHorizontal: 4,
    paddingVertical: 2,
    alignSelf: "flex-start",
  },
  approvalBadgeText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 8,
    letterSpacing: 0.5,
    color: "#FFFFFF",
  },
  checkinQrBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: SARAI_COLORS.canvasDark,
    paddingHorizontal: 8,
    paddingVertical: 5,
  },
  checkinQrBtnText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 9,
    letterSpacing: 0.6,
    color: "#FFFFFF",
  },
  roomOccupied: {
    backgroundColor: SARAI_COLORS.canvasDark,
    borderColor: SARAI_COLORS.canvasDark,
  },
  roomFlagged: {
    borderColor: SARAI_COLORS.crimsonAccent,
    borderWidth: 1.5,
    backgroundColor: "#FEF2F2",
  },
  roomTop: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  roomLabel: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 12,
    color: SARAI_COLORS.inkPrimary,
    fontVariant: ["tabular-nums"],
  },
  roomLabelOnDark: { color: "#FFFFFF" },
  roomLabelFlagged: { color: SARAI_COLORS.crimsonBg },
  flagSquare: {
    width: 6,
    height: 6,
    backgroundColor: SARAI_COLORS.crimsonAccent,
  },
  roomStatus: {
    fontFamily: "PlusJakartaSans_500Medium",
    fontSize: 9,
    color: SARAI_COLORS.inkSecondary,
  },
  roomStatusOnDark: { color: "#D4D4D8" },
  roomStatusFlagged: {
    fontFamily: "JetBrainsMono_700Bold",
    color: SARAI_COLORS.crimsonBg,
  },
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
});
