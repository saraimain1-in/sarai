import { useCallback, useEffect, useMemo, useRef, useState } from "react";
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
import { useFocusEffect, useRouter } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";
import {
  Check,
  ChevronDown,
  Clock,
  Lock,
  LogOut,
  Moon,
  Plus,
  QrCode,
  RefreshCw,
  Sun,
  Volume2,
  VolumeX,
  WifiOff,
} from "lucide-react-native";
import {
  SARAI_COLORS,
  SARAI_RADIUS,
  frontDeskHomePayloadSchema,
  memberAlertPreferencesSchema,
  type FrontDeskHomePayload,
} from "@sarai/shared";
import { AlertQuickSettingsModal } from "../../components/AlertQuickSettingsModal";
import { ConfirmModal } from "../../components/ConfirmModal";
import { DeskGuestAlertModal } from "../../components/DeskGuestAlertModal";
import { HotelCheckinQrModal } from "../../components/HotelCheckinQrModal";
import { KitchenDelayModal } from "../../components/KitchenDelayModal";
import { LanguageToggle } from "../../components/LanguageToggle";
import {
  OrderActionsModal,
  type OrderActionsTarget,
} from "../../components/OrderActionsModal";
import {
  RoomOperationalDrawer,
  type PrefillBookingInput,
} from "../../components/RoomOperationalDrawer";
import { shouldRingStaffLiveOrder } from "../../lib/alert-gating";
import { useAppContext } from "../../lib/app-context";
import { useSelfCheckinAlarm } from "../../lib/checkin-ring-listener";
import { useI18n } from "../../lib/i18n";
import {
  formatBookingsSnapshotCard,
  formatElapsedLabel,
} from "../../lib/desk-helpers";
import { useOfflineSync } from "../../lib/offline-queue/useOfflineSync";
import { useIncomingOrderAlarm } from "../../lib/order-ring-listener";
import { createUniqueRealtimeChannelName } from "../../lib/realtime";
import {
  computeResponsiveRoomGrid,
  formatRoomPendingOrderBadge,
} from "../../lib/room-presets";
import { supabase } from "../../lib/supabase";

type DeskRoomFilter = "all" | "occupied" | "vacant" | "cleaning" | "maintenance";

export default function FrontDeskHomeScreen() {
  const router = useRouter();
  const { width } = useWindowDimensions();
  const { activeStaff, pairedDevice, lockPin, signOut } = useAppContext();
  const { t } = useI18n();
  const hotelId = activeStaff?.hotel_id ?? null;

  const [payload, setPayload] = useState<FrontDeskHomePayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<DeskRoomFilter>("all");
  const [selectedRoomId, setSelectedRoomId] = useState<string | null>(null);
  const [prefillBooking, setPrefillBooking] = useState<PrefillBookingInput | null>(null);
  const [syncToast, setSyncToast] = useState<string | null>(null);
  const [nightConfirmOpen, setNightConfirmOpen] = useState(false);
  const [alertsMuted, setAlertsMuted] = useState(false);
  const [alertQuickOpen, setAlertQuickOpen] = useState(false);
  const [checkinQrOpen, setCheckinQrOpen] = useState(false);
  const [delayModalOpen, setDelayModalOpen] = useState(false);
  const [moreOrderTarget, setMoreOrderTarget] = useState<OrderActionsTarget | null>(null);
  const [guestAlertTarget, setGuestAlertTarget] = useState<{
    roomId: string;
    roomLabel: string;
    orderId: string;
  } | null>(null);
  const [gridContainerWidth, setGridContainerWidth] = useState(0);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const loadDesk = useCallback(async () => {
    if (!hotelId) {
      setLoading(false);
      return;
    }
    try {
      const { data, error: rpcErr } = await supabase.rpc(
        "get_role_home_payload",
        {
          p_hotel_id: hotelId,
          p_requested_role: "front_desk",
        },
      );
      if (rpcErr || !data) {
        throw new Error(rpcErr?.message ?? "Failed to load Front Desk");
      }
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
    if (parts.length > 0) {
      setSyncToast(`Queue update: ${parts.join(" · ")}`);
    }
    void loadDeskRef.current();
  });

  useEffect(() => {
    void loadDesk();
  }, [loadDesk]);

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
        if (!disposed && status === "SUBSCRIBED") {
          void loadDeskRef.current();
        }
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
      const pollId = setInterval(() => {
        void loadDeskRef.current();
      }, 15_000);
      return () => {
        clearInterval(pollId);
      };
    }, []),
  );

  useEffect(() => {
    const appSub = AppState.addEventListener("change", (state) => {
      if (state === "active") {
        void loadDeskRef.current();
      }
    });
    let onVis: (() => void) | null = null;
    if (Platform.OS === "web" && typeof document !== "undefined") {
      onVis = () => {
        if (document.visibilityState === "visible") {
          void loadDeskRef.current();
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

  const roomLabelsById = useMemo(() => {
    const map: Record<string, string> = {};
    for (const r of payload?.rooms ?? []) {
      map[r.id] = r.label;
    }
    return map;
  }, [payload?.rooms]);

  const effectiveAcceptingOrders =
    offline.pendingNightLockValue !== null
      ? offline.pendingNightLockValue
      : (payload?.accepting_live_orders ?? true);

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
    role: "front_desk",
    acceptingLiveOrders: shouldRingStaffLiveOrder({
      muted: alertsMuted,
      acceptingLiveOrders: effectiveAcceptingOrders,
    }),
    roomLabelsById,
    ordersSnapshot: payload?.orders ?? null,
    onReconnect: () => {
      void loadDeskRef.current();
    },
  });

  useSelfCheckinAlarm({
    hotelId,
    enabled: !alertsMuted,
    roomLabelsById,
    pendingSnapshot: payload?.pending_checkins ?? null,
    onReconnect: () => {
      void loadDeskRef.current();
    },
  });

  const handleToggleNightLock = async () => {
    if (!hotelId) return;
    const nextVal = !effectiveAcceptingOrders;
    const res = await offline.executeOrQueue({
      type: "toggle_night_lock",
      payload: {
        hotel_id: hotelId,
        accepting_live_orders: nextVal,
      },
      onlineRun: async (mutationUuid, clientRecordedAt) => {
        const { data, error: rpcErr } = await supabase.rpc("toggle_night_lock", {
          p_hotel_id: hotelId,
          p_accepting_live_orders: nextVal,
          p_client_recorded_at: clientRecordedAt,
          p_mutation_uuid: mutationUuid,
        });
        if (rpcErr) throw new Error(rpcErr.message);
        return data;
      },
    });
    if (res.mode === "queued") {
      setSyncToast(`Night Lock (${nextVal ? "ON" : "OFF"}) queued offline.`);
    } else {
      await loadDesk();
    }
  };

  const handleDismissNudge = async (nudgeId: string) => {
    if (!hotelId) return;
    await supabase.rpc("acknowledge_desk_nudge", {
      p_hotel_id: hotelId,
      p_nudge_id: nudgeId,
    });
    await loadDesk();
  };

  const handleMarkOrderDelivered = async (orderId: string) => {
    if (!hotelId) return;
    await supabase.rpc("update_order_status", {
      p_hotel_id: hotelId,
      p_order_id: orderId,
      p_new_status: "delivered",
    });
    await loadDesk();
  };

  const handleConvertBooking = (b: FrontDeskHomePayload["bookings"][number]) => {
    const vacant = payload?.rooms.find((r) => r.status === "vacant" || r.status === "cleaning");
    const targetRoomId = b.room_id ?? vacant?.id ?? null;
    if (!targetRoomId) {
      setError("No vacant room available to check in this booking.");
      return;
    }
    setPrefillBooking({
      id: b.id,
      guest_name: b.guest_name,
      guest_phone_e164: b.guest_phone_e164,
      quoted_tariff: b.quoted_tariff,
      advance_paid: b.advance_paid,
      planned_checkout_date: b.planned_checkout_date,
      room_id: b.room_id,
    });
    setSelectedRoomId(targetRoomId);
  };

  const handleSignOut = async () => {
    await signOut();
    if (router.canDismiss()) router.dismissAll();
    router.replace("/(auth)/welcome");
  };

  const bookingsCard = formatBookingsSnapshotCard(
    payload?.snapshot.upcoming_bookings_today ?? 0,
    payload?.snapshot.next_arrival_time ?? null,
    payload?.snapshot.upcoming_bookings_tomorrow ?? 0,
  );

  const rooms = payload?.rooms ?? [];
  const filteredRooms = useMemo(() => {
    if (filter === "all") return rooms;
    return rooms.filter((r) => r.status === filter);
  }, [filter, rooms]);

  const occCount = rooms.filter((r) => r.status === "occupied").length;
  const vacantCount = rooms.filter((r) => r.status === "vacant").length;
  const cleaningCount = rooms.filter((r) => r.status === "cleaning").length;
  const blockedCount = rooms.filter((r) => r.status === "maintenance").length;
  const gridLayout = computeResponsiveRoomGrid(
    gridContainerWidth > 0 ? gridContainerWidth : width - 32,
    8,
  );

  const selectedRoomObj = rooms.find((r) => r.id === selectedRoomId) ?? null;

  return (
    <SafeAreaView style={styles.safeArea} edges={["top", "left", "right"]}>
      <ScrollView style={styles.scroll} contentContainerStyle={{ paddingBottom: 32 }}>
        <View style={styles.darkStage}>
          <View style={styles.topRow}>
            <Pressable
              onPress={() => router.push("/portfolio-hub")}
              style={{ flex: 1, minWidth: 0 }}
            >
              <Text style={styles.eyebrow} numberOfLines={1}>
                {t("desk.eyebrow")} · {(activeStaff?.display_name ?? "RECEPTION").toUpperCase()}
              </Text>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                <Text style={styles.title} numberOfLines={1}>
                  {activeStaff?.hotel_name ?? "Sarai Property"}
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
                  ? `+${payload?.kitchen_delay_minutes ?? 0}M`
                  : t("delay.pillIdle")}
              </Text>
            </Pressable>
            <Pressable
              onPress={() => setNightConfirmOpen(true)}
              style={[
                styles.nightPill,
                effectiveAcceptingOrders ? styles.nightOn : styles.nightOff,
              ]}
            >
              {effectiveAcceptingOrders ? (
                <Sun size={11} color="#0A0A0A" />
              ) : (
                <Moon size={11} color="#FFFFFF" />
              )}
              <Text
                style={[
                  styles.nightText,
                  effectiveAcceptingOrders ? { color: "#0A0A0A" } : { color: "#FFFFFF" },
                ]}
              >
                {effectiveAcceptingOrders ? t("common.online") : t("common.night")}
                {offline.pendingNightLockValue !== null ? " · Q" : ""}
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

            <View style={{ marginLeft: "auto" }}>
              <LanguageToggle variant="dark" />
            </View>
          </View>

          {/* OFFLINE / SYNC STATUS PILL (Refinement 2) */}
          {!offline.isOnline || offline.pendingCount > 0 || offline.rejectedCount > 0 || offline.isSyncing ? (
            <Pressable
              onPress={() => void offline.syncNow(offline.rejectedCount > 0)}
              style={[
                styles.syncPill,
                offline.rejectedCount > 0 && styles.syncPillError,
              ]}
            >
              {offline.isSyncing ? (
                <RefreshCw size={11} color="#0A0A0A" />
              ) : (
                <WifiOff size={11} color={offline.rejectedCount > 0 ? "#FFFFFF" : "#0A0A0A"} />
              )}
              <Text
                style={[
                  styles.syncPillText,
                  offline.rejectedCount > 0 && { color: "#FFFFFF" },
                ]}
              >
                {offline.isSyncing
                  ? `SYNCING ${offline.pendingCount} PENDING...`
                  : offline.rejectedCount > 0
                    ? `${offline.rejectedCount} SYNC REJECTED · TAP TO RETRY`
                    : !offline.isOnline
                      ? `OFFLINE · ${offline.pendingCount} PENDING`
                      : `${offline.pendingCount} PENDING · TAP TO SYNC`}
              </Text>
            </Pressable>
          ) : null}

          {offline.pendingNightLockValue !== null ? (
            <Text style={styles.queuedNote}>
              QUEUED NIGHT LOCK CHANGE: Orders will switch{" "}
              {offline.pendingNightLockValue ? "ON" : "OFF"} once online.
            </Text>
          ) : null}

          {/* 3-CARD SNAPSHOT (ZERO REVENUE / ZERO ALERTS) */}
          <View style={styles.snapRow}>
            <View style={styles.snapCard}>
              <Text style={styles.snapLabel}>{t("desk.rooms")}</Text>
              <Text style={styles.snapValue}>
                {payload?.snapshot.occupied_rooms ?? 0}/{payload?.snapshot.total_rooms ?? 0}
              </Text>
              <Text style={styles.snapSub}>{t("desk.vacantNow", { count: vacantCount })}</Text>
            </View>

            <Pressable
              onPress={() => router.push("/(desk)/bookings")}
              style={styles.snapCard}
            >
              <Text style={styles.snapLabel}>{t("desk.bookings")}</Text>
              <Text style={styles.snapValue}>{bookingsCard.value}</Text>
              <Text
                style={[
                  styles.snapSub,
                  bookingsCard.isActionableEmpty && { color: SARAI_COLORS.amberAccent },
                ]}
              >
                {bookingsCard.sub}
              </Text>
            </Pressable>

            <View style={styles.snapCard}>
              <Text style={styles.snapLabel}>{t("desk.orders")}</Text>
              <Text style={styles.snapValue}>
                {(payload?.snapshot.active_kitchen_orders ?? 0) +
                  (payload?.snapshot.active_room_service_orders ?? 0)}
              </Text>
              <Text style={styles.snapSub}>
                {t("owner.ordersSplit", {
                  kit: payload?.snapshot.active_kitchen_orders ?? 0,
                  rm: payload?.snapshot.active_room_service_orders ?? 0,
                })}
              </Text>
            </View>
          </View>
        </View>

        <View style={styles.lightSheet}>
          {loading ? <ActivityIndicator color={SARAI_COLORS.inkPrimary} /> : null}
          {syncToast ? <Text style={styles.toast}>{syncToast}</Text> : null}
          {error ? <Text style={styles.error}>{error}</Text> : null}

          {/* PENDING SELF CHECK-IN APPROVALS (Always visible even when muted) */}
          {(payload?.pending_checkins ?? []).map((req) => (
            <View key={req.id} style={styles.approvalCard}>
              <View style={{ flex: 1 }}>
                <Text style={styles.approvalEyebrow}>
                  {t("desk.pendingSelfCheckin")} · {req.checkin_mode === "booking" ? t("drawer.viaBooking") : t("drawer.walkIn")}
                </Text>
                <Text style={styles.approvalTitle}>
                  Room {req.room_label} · {req.guest_name}
                </Text>
              </View>
              <Pressable
                onPress={() => {
                  setPrefillBooking(null);
                  setSelectedRoomId(req.room_id);
                }}
                style={styles.approvalCta}
              >
                <Text style={styles.approvalCtaText}>{t("desk.review")}</Text>
              </Pressable>
            </View>
          ))}

          {/* ACTIVE DESK NUDGES (soft check-in reminders, never owner tripwires) */}
          {(payload?.desk_nudges ?? []).map((nudge) => (
            <View key={nudge.id} style={styles.nudgeCard}>
              <View style={{ flex: 1 }}>
                <Text style={styles.nudgeEyebrow}>{t("desk.actionReminder")}</Text>
                <Text style={styles.nudgeMsg}>{nudge.message}</Text>
              </View>
              <View style={styles.nudgeBtns}>
                <Pressable
                  onPress={() => {
                    setPrefillBooking(null);
                    setSelectedRoomId(nudge.room_id);
                  }}
                  style={styles.nudgeCta}
                >
                  <Text style={styles.nudgeCtaText}>{t("desk.checkIn")}</Text>
                </Pressable>
                <Pressable
                  onPress={() => void handleDismissNudge(nudge.id)}
                  style={styles.nudgeDismiss}
                >
                  <Text style={styles.nudgeDismissText}>{t("desk.ok")}</Text>
                </Pressable>
              </View>
            </View>
          ))}

          {/* UPCOMING BOOKINGS QUICK CONVERT */}
          {(payload?.bookings ?? []).slice(0, 2).map((b) => (
            <View key={b.id} style={styles.bookingCard}>
              <View style={{ flex: 1 }}>
                <Text style={styles.bookingEyebrow}>
                  {t("desk.upcoming")} · {b.check_in_date}
                  {b.expected_arrival_time ? ` · ${b.expected_arrival_time}` : ""}
                </Text>
                <Text style={styles.bookingName}>{b.guest_name}</Text>
                <Text style={styles.bookingMeta}>
                  {t("desk.balanceDue", {
                    balance: Math.max(0, b.quoted_tariff - b.advance_paid),
                    adv: b.advance_paid,
                  })}
                </Text>
              </View>
              <Pressable
                onPress={() => handleConvertBooking(b)}
                style={styles.convertBtn}
              >
                <Text style={styles.convertBtnText}>{t("desk.checkInArrow")}</Text>
              </Pressable>
            </View>
          ))}

          {/* LIVE ROOM MATRIX */}
          <View style={styles.matrixHeader}>
            <Text style={styles.matrixEyebrow}>{t("desk.liveRooms")}</Text>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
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
                onPress={() => router.push("/(desk)/bookings")}
                style={styles.addBookingLink}
              >
                <Plus size={12} color={SARAI_COLORS.inkPrimary} />
                <Text style={styles.addBookingLinkText}>{t("desk.addBooking")}</Text>
              </Pressable>
            </View>
          </View>

          <View style={styles.filterRow}>
            {(
              [
                { id: "all", label: t("desk.filterAll", { count: rooms.length }) },
                { id: "occupied", label: t("desk.filterOcc", { count: occCount }) },
                { id: "vacant", label: t("desk.filterVac", { count: vacantCount }) },
                { id: "cleaning", label: t("desk.filterClean", { count: cleaningCount }) },
                ...(blockedCount > 0
                  ? ([{ id: "maintenance", label: t("desk.filterBlocked", { count: blockedCount }) }] as const)
                  : []),
              ] as const
            ).map((pill) => (
              <Pressable
                key={pill.id}
                onPress={() => setFilter(pill.id)}
                style={[styles.filterPill, filter === pill.id && styles.filterPillActive]}
              >
                <Text
                  style={[
                    styles.filterText,
                    filter === pill.id && styles.filterTextActive,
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
              const isDoNotBook = room.status === "maintenance";
              const orderBadge = formatRoomPendingOrderBadge(
                room.pending_orders_count ?? 0,
                room.oldest_pending_order_at,
                nowMs,
              );
              return (
                <Pressable
                  key={room.id}
                  onPress={() => {
                    setPrefillBooking(null);
                    setSelectedRoomId(room.id);
                  }}
                  style={[
                    styles.roomTile,
                    { width: gridLayout.tileWidth },
                    occupied && styles.roomOccupied,
                    isDoNotBook && styles.roomBlocked,
                  ]}
                >
                  <Text
                    style={[
                      styles.roomLabel,
                      occupied && styles.onDark,
                      isDoNotBook && styles.roomLabelBlocked,
                    ]}
                    numberOfLines={1}
                  >
                    {room.label}
                  </Text>
                  <Text
                    style={[
                      styles.roomStatus,
                      occupied && styles.onDarkMuted,
                      isDoNotBook && styles.roomStatusBlocked,
                    ]}
                    numberOfLines={1}
                  >
                    {isDoNotBook
                      ? t("owner.statusDoNotBook")
                      : occupied
                        ? (room.active_guest_name ?? t("desk.statusOccupied")).split(" ")[0]?.toLowerCase()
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

          {/* ACTIVE ORDERS (ROOM SERVICE + KITCHEN) */}
          <Text style={[styles.matrixEyebrow, { marginTop: 18, marginBottom: 8 }]}>
            {t("desk.activeOrders", { count: payload?.orders.length ?? 0 })}
          </Text>
          {(payload?.orders ?? []).length === 0 ? (
            <Text style={styles.muted}>{t("desk.noActiveOrders")}</Text>
          ) : (
            (payload?.orders ?? []).map((ord) => (
              <View key={ord.id} style={styles.orderRow}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.orderTitle}>
                    RM {ord.room_label} ·{" "}
                    {ord.department === "room_service"
                      ? ord.request_kind === "waiter_call"
                        ? t("desk.waiterCall")
                        : t("desk.rmSvc")
                      : t("desk.kitchen")}
                  </Text>
                  <Text style={styles.orderSub}>
                    {ord.status.toUpperCase()} · {formatElapsedLabel(ord.created_at)}
                    {ord.total_amount > 0 ? ` · ₹${ord.total_amount}` : ""}
                    {ord.delivery_mode === "live" && ord.eta_minutes != null
                      ? ` · ${t("kds.etaTag", { mins: ord.eta_minutes })}`
                      : ""}
                  </Text>
                  {ord.dining_mode === "dine_in" ? (
                    <Text style={[styles.heldTag, { backgroundColor: "#DCFCE7", color: "#166534" }]}>
                      {typeof ord.dine_in_arrival_minutes === "number"
                        ? `DINE IN · ${ord.dine_in_arrival_minutes} MIN`
                        : "DINING HALL"}
                    </Text>
                  ) : null}
                  {ord.source === "staff_manual" ? (
                    <Text style={[styles.heldTag, { backgroundColor: "#F4F4F5", color: SARAI_COLORS.inkPrimary }]}>
                      {t("manual.badge")}
                    </Text>
                  ) : null}
                  {ord.contest_status === "contested" ? (
                    <Text style={[styles.heldTag, { backgroundColor: "#FEF2F2", color: SARAI_COLORS.crimsonBg }]}>
                      {t("contest.badge")}: {ord.contest_reason ?? ""}
                    </Text>
                  ) : null}
                  {ord.is_held ? (
                    <Text style={styles.heldTag}>{t("kds.heldBadge")}</Text>
                  ) : null}
                  {ord.moved_from_room_label ? (
                    <Text style={styles.movedTag}>
                      MOVED: {ord.moved_from_room_label} → {ord.room_label}
                    </Text>
                  ) : null}
                  {(ord.removed_items ?? []).length > 0 ? (
                    <Text style={styles.removedTag}>
                      {ord.removed_items
                        .map((rm) => `${t("kds.removedPrefix")} ${rm.quantity}× ${rm.name}`)
                        .join(" · ")}
                    </Text>
                  ) : null}
                  {ord.note ? <Text style={styles.orderNote}>{ord.note}</Text> : null}
                </View>
                <View style={{ gap: 6 }}>
                  <Pressable
                    onPress={() => void handleMarkOrderDelivered(ord.id)}
                    style={styles.doneBtn}
                  >
                    <Check size={13} color="#FFFFFF" />
                    <Text style={styles.doneBtnText}>{t("desk.done")}</Text>
                  </Pressable>
                  {ord.room_id ? (
                    <Pressable
                      onPress={() =>
                        setGuestAlertTarget({
                          roomId: ord.room_id!,
                          roomLabel: ord.room_label,
                          orderId: ord.id,
                        })
                      }
                      style={[styles.oosMiniBtn, { borderColor: "#0A0A0A", backgroundColor: "#FEF3C7" }]}
                    >
                      <Text style={[styles.oosMiniBtnText, { color: "#92400E" }]}>ALERT</Text>
                    </Pressable>
                  ) : null}
                  <Pressable
                    onPress={() =>
                      setMoreOrderTarget({
                        orderId: ord.id,
                        roomLabel: ord.room_label,
                        status: ord.status,
                        deliveryMode: ord.delivery_mode,
                        etaMinutes: ord.eta_minutes ?? null,
                        isHeld: Boolean(ord.is_held),
                        source: ord.source,
                        contestStatus: ord.contest_status,
                        contestReason: ord.contest_reason,
                        items: ord.items,
                      })
                    }
                    style={styles.oosMiniBtn}
                  >
                    <Text style={styles.oosMiniBtnText}>{t("common.more")}</Text>
                  </Pressable>
                </View>
              </View>
            ))
          )}
        </View>
      </ScrollView>

      <RoomOperationalDrawer
        visible={Boolean(selectedRoomId)}
        hotelId={hotelId}
        roomId={selectedRoomId}
        roomFallbackLabel={selectedRoomObj?.label}
        allRooms={rooms.map((r) => ({ id: r.id, label: r.label, status: r.status }))}
        initialBooking={prefillBooking}
        onClose={() => {
          setSelectedRoomId(null);
          setPrefillBooking(null);
        }}
        onMutated={loadDesk}
        executeOrQueue={offline.executeOrQueue}
      />
      <AlertQuickSettingsModal
        visible={alertQuickOpen}
        hotelId={hotelId}
        role="front_desk"
        muted={alertsMuted}
        onUpdated={(next) => setAlertsMuted(next.muted)}
        onClose={() => setAlertQuickOpen(false)}
      />

      <HotelCheckinQrModal
        visible={checkinQrOpen}
        hotelName={activeStaff?.hotel_name ?? "Sarai Hotel"}
        checkinShortCode={payload?.checkin_short_code ?? null}
        onClose={() => setCheckinQrOpen(false)}
      />

      <ConfirmModal
        visible={nightConfirmOpen}
        eyebrow={t("owner.nightLockEyebrow")}
        title={
          effectiveAcceptingOrders
            ? t("owner.nightLockTitlePause")
            : t("owner.nightLockTitleResume")
        }
        body={
          effectiveAcceptingOrders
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
        hotelId={hotelId}
        currentDelayMinutes={payload?.kitchen_delay_minutes ?? 0}
        basePrepMinutes={payload?.base_prep_minutes ?? 20}
        onUpdated={loadDesk}
        onClose={() => setDelayModalOpen(false)}
      />

      <OrderActionsModal
        visible={Boolean(moreOrderTarget)}
        hotelId={hotelId}
        order={moreOrderTarget}
        onUpdated={loadDesk}
        onClose={() => setMoreOrderTarget(null)}
      />

      <DeskGuestAlertModal
        visible={Boolean(guestAlertTarget)}
        hotelId={hotelId}
        roomId={guestAlertTarget?.roomId ?? null}
        roomLabel={guestAlertTarget?.roomLabel ?? ""}
        orderId={guestAlertTarget?.orderId ?? null}
        onClose={() => setGuestAlertTarget(null)}
        onSent={(summary) => setSyncToast(summary)}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: SARAI_COLORS.canvasDark },
  scroll: { flex: 1, backgroundColor: "#FFFFFF" },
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
    marginBottom: 12,
  },
  eyebrow: {
    fontFamily: "JetBrainsMono_600SemiBold",
    fontSize: 9,
    letterSpacing: 1.4,
    color: SARAI_COLORS.inkMutedOnDark,
  },
  title: {
    fontFamily: "PlusJakartaSans_800ExtraBold",
    fontSize: 21,
    letterSpacing: -0.5,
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
  nightPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 6,
    borderRadius: SARAI_RADIUS.none,
  },
  nightOn: { backgroundColor: "#FFFFFF" },
  nightOff: { borderWidth: 1, borderColor: SARAI_COLORS.hairlineDark },
  nightText: { fontFamily: "JetBrainsMono_700Bold", fontSize: 9, letterSpacing: 0.8 },
  iconBtn: {
    width: 32,
    height: 32,
    borderWidth: 1,
    borderColor: SARAI_COLORS.hairlineDark,
    alignItems: "center",
    justifyContent: "center",
  },
  syncPill: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    backgroundColor: SARAI_COLORS.amberAccent,
    paddingVertical: 6,
    paddingHorizontal: 10,
    marginBottom: 10,
  },
  syncPillError: { backgroundColor: SARAI_COLORS.crimsonBg },
  syncPillText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 9,
    letterSpacing: 0.8,
    color: "#0A0A0A",
  },
  queuedNote: {
    fontFamily: "JetBrainsMono_500Medium",
    fontSize: 9,
    color: SARAI_COLORS.amberAccent,
    marginBottom: 8,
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
  snapLabel: {
    fontFamily: "JetBrainsMono_600SemiBold",
    fontSize: 9,
    letterSpacing: 1,
    color: SARAI_COLORS.inkMutedOnDark,
  },
  snapValue: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 19,
    color: "#FFFFFF",
    marginVertical: 3,
    fontVariant: ["tabular-nums"],
  },
  snapSub: { fontFamily: "JetBrainsMono_500Medium", fontSize: 9, color: SARAI_COLORS.inkMutedOnDark },
  lightSheet: { flex: 1, backgroundColor: "#FFFFFF", padding: 16 },
  toast: {
    backgroundColor: "#DCFCE7",
    borderWidth: 1,
    borderColor: "#86EFAC",
    padding: 8,
    marginBottom: 10,
    fontFamily: "PlusJakartaSans_600SemiBold",
    fontSize: 12,
    color: "#166534",
  },
  error: {
    backgroundColor: "#FEF2F2",
    borderWidth: 1,
    borderColor: "#FCA5A5",
    padding: 8,
    marginBottom: 10,
    fontFamily: "PlusJakartaSans_600SemiBold",
    fontSize: 12,
    color: SARAI_COLORS.crimsonBg,
  },
  nudgeCard: {
    borderWidth: 1,
    borderColor: SARAI_COLORS.amberAccent,
    backgroundColor: "#FFFBEB",
    padding: 10,
    marginBottom: 10,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  nudgeEyebrow: { fontFamily: "JetBrainsMono_700Bold", fontSize: 9, color: "#92400E" },
  nudgeMsg: { fontFamily: "PlusJakartaSans_600SemiBold", fontSize: 12, color: SARAI_COLORS.inkPrimary },
  nudgeBtns: { gap: 4 },
  nudgeCta: { backgroundColor: SARAI_COLORS.canvasDark, paddingHorizontal: 8, paddingVertical: 5 },
  nudgeCtaText: { fontFamily: "JetBrainsMono_700Bold", fontSize: 9, color: "#FFFFFF" },
  nudgeDismiss: { borderWidth: 1, borderColor: "#92400E", paddingHorizontal: 8, paddingVertical: 4, alignItems: "center" },
  nudgeDismissText: { fontFamily: "JetBrainsMono_700Bold", fontSize: 9, color: "#92400E" },
  bookingCard: {
    borderWidth: 1,
    borderColor: SARAI_COLORS.inkPrimary,
    padding: 10,
    marginBottom: 10,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  bookingEyebrow: { fontFamily: "JetBrainsMono_700Bold", fontSize: 9, color: SARAI_COLORS.inkSecondary },
  bookingName: { fontFamily: "PlusJakartaSans_700Bold", fontSize: 14, color: SARAI_COLORS.inkPrimary },
  bookingMeta: { fontFamily: "JetBrainsMono_500Medium", fontSize: 10, color: SARAI_COLORS.inkSecondary },
  convertBtn: { backgroundColor: SARAI_COLORS.canvasDark, paddingHorizontal: 10, paddingVertical: 9 },
  convertBtnText: { fontFamily: "JetBrainsMono_700Bold", fontSize: 10, color: "#FFFFFF" },
  matrixHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginTop: 6,
    marginBottom: 8,
  },
  matrixEyebrow: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 10,
    letterSpacing: 1.4,
    color: SARAI_COLORS.inkSecondary,
  },
  addBookingLink: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    borderWidth: 1,
    borderColor: SARAI_COLORS.inkPrimary,
    paddingHorizontal: 8,
    paddingVertical: 5,
  },
  addBookingLinkText: { fontFamily: "JetBrainsMono_700Bold", fontSize: 9, color: SARAI_COLORS.inkPrimary },
  filterRow: { flexDirection: "row", gap: 6, marginBottom: 10, flexWrap: "wrap" },
  filterPill: {
    borderWidth: 1,
    borderColor: SARAI_COLORS.dividerLight,
    paddingHorizontal: 8,
    paddingVertical: 5,
  },
  filterPillActive: {
    backgroundColor: SARAI_COLORS.canvasDark,
    borderColor: SARAI_COLORS.canvasDark,
  },
  filterText: { fontFamily: "JetBrainsMono_600SemiBold", fontSize: 10, color: SARAI_COLORS.inkPrimary },
  filterTextActive: { color: "#FFFFFF" },
  roomGrid: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  roomTile: {
    minHeight: 74,
    borderWidth: 1,
    borderColor: SARAI_COLORS.dividerLight,
    backgroundColor: "#FFFFFF",
    padding: 8,
    justifyContent: "space-between",
    borderRadius: SARAI_RADIUS.none,
  },
  roomOccupied: {
    backgroundColor: SARAI_COLORS.canvasDark,
    borderColor: SARAI_COLORS.canvasDark,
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
  approvalCard: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    borderWidth: 2,
    borderColor: SARAI_COLORS.amberAccent,
    backgroundColor: "#FFFBEB",
    padding: 12,
    marginBottom: 10,
  },
  approvalEyebrow: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 9,
    letterSpacing: 1.2,
    color: "#92400E",
    marginBottom: 2,
  },
  approvalTitle: {
    fontFamily: "PlusJakartaSans_700Bold",
    fontSize: 13,
    color: SARAI_COLORS.inkPrimary,
  },
  approvalCta: {
    backgroundColor: SARAI_COLORS.canvasDark,
    paddingHorizontal: 11,
    paddingVertical: 9,
  },
  approvalCtaText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 10,
    color: "#FFFFFF",
  },
  checkinQrBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: SARAI_COLORS.canvasDark,
    paddingHorizontal: 8,
    paddingVertical: 6,
  },
  checkinQrBtnText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 9,
    letterSpacing: 0.6,
    color: "#FFFFFF",
  },
  roomLabel: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 13,
    color: SARAI_COLORS.inkPrimary,
    fontVariant: ["tabular-nums"],
  },
  roomStatus: {
    fontFamily: "JetBrainsMono_500Medium",
    fontSize: 8.5,
    color: SARAI_COLORS.inkSecondary,
  },
  onDark: { color: "#FFFFFF" },
  onDarkMuted: { color: SARAI_COLORS.inkMutedOnDark },
  orderRow: {
    borderWidth: 1,
    borderColor: SARAI_COLORS.dividerLight,
    padding: 10,
    marginBottom: 8,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  orderTitle: { fontFamily: "JetBrainsMono_700Bold", fontSize: 12, color: SARAI_COLORS.inkPrimary },
  orderSub: { fontFamily: "JetBrainsMono_500Medium", fontSize: 10, color: SARAI_COLORS.inkSecondary },
  movedTag: { fontFamily: "JetBrainsMono_700Bold", fontSize: 9, color: "#92400E", marginTop: 2 },
  heldTag: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 9,
    color: "#92400E",
    backgroundColor: "#FEF3C7",
    alignSelf: "flex-start",
    paddingHorizontal: 5,
    paddingVertical: 2,
    marginTop: 3,
  },
  removedTag: {
    fontFamily: "JetBrainsMono_600SemiBold",
    fontSize: 9,
    color: "#991B1B",
    textDecorationLine: "line-through",
    marginTop: 2,
  },
  oosMiniBtn: {
    borderWidth: 1,
    borderColor: SARAI_COLORS.inkPrimary,
    paddingHorizontal: 8,
    paddingVertical: 5,
    alignItems: "center",
    backgroundColor: "#FFFFFF",
  },
  oosMiniBtnText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 9,
    color: SARAI_COLORS.inkPrimary,
  },
  orderNote: { fontFamily: "PlusJakartaSans_400Regular", fontSize: 11, color: SARAI_COLORS.inkSecondary },
  doneBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: SARAI_COLORS.canvasDark,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  doneBtnText: { fontFamily: "JetBrainsMono_700Bold", fontSize: 9, color: "#FFFFFF" },
  muted: { fontFamily: "PlusJakartaSans_400Regular", fontSize: 12, color: SARAI_COLORS.inkSecondary },
});
