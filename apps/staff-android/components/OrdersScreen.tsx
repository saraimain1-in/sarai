import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import { useFocusEffect } from "expo-router";
import {
  CalendarDays,
  Check,
  Clock,
  MoreHorizontal,
  Plus,
  RotateCcw,
  X,
} from "lucide-react-native";
import {
  frontDeskHomePayloadSchema,
  kitchenMenuBoardPayloadSchema,
  orderHistoryResponseSchema,
  ownerHomePayloadSchema,
  SARAI_V2_COLORS,
  SARAI_V2_RADIUS,
  type FrontDeskHomePayload,
  type OrderHistoryItem,
} from "@sarai/shared";
import {
  KitchenDelayModal,
  type DiningPolicyMode,
} from "./KitchenDelayModal";
import {
  ManualOrderModal,
  type ManualOrderMenuOption,
} from "./ManualOrderModal";
import {
  OrderActionsModal,
  type OrderActionsTarget,
} from "./OrderActionsModal";
import { SaraiDateTimePickerModal } from "./SaraiDateTimePickerModal";
import {
  AlertBanner,
  BottomSheet,
  Button,
  Card,
  Pill,
  ScreenShell,
  SegmentedControl,
} from "./ui";
import { useAppContext } from "../lib/app-context";
import { formatElapsedLabel, isOrderLateOver20m } from "../lib/desk-helpers";
import { useI18n } from "../lib/i18n";
import {
  formatIstDateHeading,
  formatIstTimeOnly,
  groupOrdersByIstDate,
  shiftIstDate,
  toIstDateString,
} from "../lib/menu-active-updates";
import { createUniqueRealtimeChannelName } from "../lib/realtime";
import { supabase } from "../lib/supabase";

type MainTab = "live" | "history";

interface OrdersViewPayload {
  accepting_live_orders: boolean;
  live_orders: FrontDeskHomePayload["orders"];
  rooms: Array<{
    id: string;
    label: string;
    status: string;
    active_guest_name: string | null;
  }>;
}

export interface OrdersScreenProps {
  role: "owner" | "front_desk";
}

const STATUS_PRIORITY: Record<string, number> = {
  new: 0,
  ready: 1,
  preparing: 2,
};

const HISTORY_CHUNK_DAYS = 7;
const HISTORY_MAX_LOOKBACK_DAYS = 90;

function isPastOrder(item: OrderHistoryItem): boolean {
  return item.status === "delivered" || item.status === "cancelled";
}

function mergeOrdersDedup(
  existing: OrderHistoryItem[],
  incoming: OrderHistoryItem[],
): OrderHistoryItem[] {
  const byId = new Map<string, OrderHistoryItem>();
  for (const o of existing) byId.set(o.id, o);
  for (const o of incoming) byId.set(o.id, o);
  return Array.from(byId.values()).sort(
    (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime(),
  );
}

export function OrdersScreen({ role }: OrdersScreenProps) {
  const { activeHotelId, activeStaff } = useAppContext();
  const { fonts, lang } = useI18n();
  const hotelId =
    role === "front_desk" ? (activeStaff?.hotel_id ?? activeHotelId) : activeHotelId;

  const [payload, setPayload] = useState<OrdersViewPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<MainTab>("live");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const [controlsOpen, setControlsOpen] = useState(false);
  const [moreOrderTarget, setMoreOrderTarget] = useState<OrderActionsTarget | null>(null);
  const [boardMenuItems, setBoardMenuItems] = useState<ManualOrderMenuOption[]>([]);
  const [roomPickerOpen, setRoomPickerOpen] = useState(false);
  const [manualRoomTarget, setManualRoomTarget] = useState<{
    id: string;
    label: string;
  } | null>(null);
  const [inlineNotice, setInlineNotice] = useState<string | null>(null);
  const [undoBanner, setUndoBanner] = useState<{
    orderId: string;
    roomLabel: string;
    prevStatus: "new" | "preparing" | "ready";
  } | null>(null);

  // History tab state
  const [pickedDate, setPickedDate] = useState<string | null>(null);
  const [datePickerOpen, setDatePickerOpen] = useState(false);
  const [historyItems, setHistoryItems] = useState<OrderHistoryItem[]>([]);
  const [historyLoaded, setHistoryLoaded] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyLoadingMore, setHistoryLoadingMore] = useState(false);
  const [oldestLoadedDate, setOldestLoadedDate] = useState<string | null>(null);
  const [historyExhausted, setHistoryExhausted] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);

  const historyDirtyRef = useRef(false);
  const loadingMoreRef = useRef(false);
  const undoTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const noticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [delayMins, setDelayMins] = useState(0);
  const [basePrepMins, setBasePrepMins] = useState(20);
  const [diningPolicy, setDiningPolicy] = useState<DiningPolicyMode>("none");

  const todayIst = useMemo(() => toIstDateString(new Date(nowMs)), [nowMs]);

  useEffect(() => {
    return () => {
      if (undoTimerRef.current) clearTimeout(undoTimerRef.current);
      if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
    };
  }, []);

  const showNotice = useCallback((msg: string) => {
    setInlineNotice(msg);
    if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = setTimeout(() => {
      setInlineNotice((curr) => (curr === msg ? null : curr));
    }, 4000);
  }, []);

  const fetchHistoryRange = useCallback(
    async (fromDate: string, toDate: string): Promise<OrderHistoryItem[]> => {
      if (!hotelId) return [];
      const { data, error } = await supabase.rpc("get_order_history", {
        p_hotel_id: hotelId,
        p_from_date: fromDate,
        p_to_date: toDate,
      });
      if (error || !data) {
        throw new Error(error?.message ?? "Failed to load order history");
      }
      const parsed = orderHistoryResponseSchema.parse(data);
      return parsed.orders.filter(isPastOrder);
    },
    [hotelId],
  );

  const loadInitialHistory = useCallback(
    async (targetDate: string | null) => {
      if (!hotelId) return;
      setHistoryLoading(true);
      setHistoryError(null);
      try {
        const today = toIstDateString(new Date());
        if (targetDate) {
          const single = await fetchHistoryRange(targetDate, targetDate);
          setHistoryItems(single);
          setOldestLoadedDate(targetDate);
          setHistoryExhausted(true);
        } else {
          const minDate = shiftIstDate(today, -HISTORY_MAX_LOOKBACK_DAYS);
          let from = shiftIstDate(today, -(HISTORY_CHUNK_DAYS - 1));
          let items = await fetchHistoryRange(from, today);
          let exhausted = from <= minDate;

          // Auto-step back 1 extra chunk if the latest 7 days are empty
          if (items.length === 0 && !exhausted) {
            const nextTo = shiftIstDate(from, -1);
            const nextFrom = shiftIstDate(nextTo, -(HISTORY_CHUNK_DAYS - 1));
            const earlier = await fetchHistoryRange(nextFrom, nextTo);
            items = mergeOrdersDedup(items, earlier);
            from = nextFrom;
            exhausted = from <= minDate;
          }

          setHistoryItems(items);
          setOldestLoadedDate(from);
          setHistoryExhausted(exhausted);
        }
        setHistoryLoaded(true);
        historyDirtyRef.current = false;
      } catch (err) {
        setHistoryError(
          err instanceof Error ? err.message : "Could not load history",
        );
      } finally {
        setHistoryLoading(false);
      }
    },
    [hotelId, fetchHistoryRange],
  );

  const loadMoreHistory = useCallback(async () => {
    if (
      !hotelId ||
      pickedDate !== null ||
      historyExhausted ||
      historyLoading ||
      loadingMoreRef.current ||
      !oldestLoadedDate
    ) {
      return;
    }
    const today = toIstDateString(new Date());
    const minDate = shiftIstDate(today, -HISTORY_MAX_LOOKBACK_DAYS);
    const nextTo = shiftIstDate(oldestLoadedDate, -1);
    if (nextTo < minDate) {
      setHistoryExhausted(true);
      return;
    }
    const nextFrom = shiftIstDate(nextTo, -(HISTORY_CHUNK_DAYS - 1));
    loadingMoreRef.current = true;
    setHistoryLoadingMore(true);
    setHistoryError(null);
    try {
      const more = await fetchHistoryRange(nextFrom, nextTo);
      setHistoryItems((prev) => mergeOrdersDedup(prev, more));
      setOldestLoadedDate(nextFrom);
      if (nextFrom <= minDate) {
        setHistoryExhausted(true);
      }
    } catch (err) {
      setHistoryError(
        err instanceof Error ? err.message : "Could not load earlier orders",
      );
    } finally {
      loadingMoreRef.current = false;
      setHistoryLoadingMore(false);
    }
  }, [
    hotelId,
    fetchHistoryRange,
    historyExhausted,
    historyLoading,
    oldestLoadedDate,
    pickedDate,
  ]);

  const loadOrders = useCallback(async () => {
    if (!hotelId) return;
    try {
      const [homeRes, boardRes] = await Promise.all([
        supabase.rpc("get_role_home_payload", {
          p_hotel_id: hotelId,
          p_requested_role: role,
        }),
        supabase.rpc("get_kitchen_menu_board", {
          p_hotel_id: hotelId,
        }),
      ]);
      if (homeRes.data) {
        if (role === "owner") {
          const parsed = ownerHomePayloadSchema.parse(homeRes.data);
          setPayload({
            accepting_live_orders: parsed.accepting_live_orders,
            live_orders: parsed.live_orders ?? [],
            rooms: parsed.rooms,
          });
        } else {
          const parsed = frontDeskHomePayloadSchema.parse(homeRes.data);
          setPayload({
            accepting_live_orders: parsed.accepting_live_orders,
            live_orders: parsed.orders,
            rooms: parsed.rooms,
          });
        }
      }
      if (boardRes.data) {
        const parsed = kitchenMenuBoardPayloadSchema.safeParse(boardRes.data);
        if (parsed.success) {
          setDelayMins(parsed.data.hotel_kitchen_state.kitchen_delay_minutes);
          setBasePrepMins(parsed.data.hotel_kitchen_state.base_prep_minutes);
          setDiningPolicy(parsed.data.hotel_kitchen_state.dining_hall_policy);
          setBoardMenuItems(
            parsed.data.items.map((it) => ({
              id: it.id,
              name: it.name,
              price: it.price,
              department: it.department,
              is_available: it.is_available,
            })),
          );
        }
      }
    } finally {
      setLoading(false);
    }
  }, [hotelId, role]);

  const loadOrdersRef = useRef(loadOrders);
  useEffect(() => {
    loadOrdersRef.current = loadOrders;
  }, [loadOrders]);

  useEffect(() => {
    void loadOrders();
    const id = setInterval(() => setNowMs(Date.now()), 30_000);
    return () => clearInterval(id);
  }, [loadOrders]);

  // Reset history when hotel changes
  useEffect(() => {
    setHistoryItems([]);
    setHistoryLoaded(false);
    setOldestLoadedDate(null);
    setHistoryExhausted(false);
    setPickedDate(null);
    historyDirtyRef.current = false;
  }, [hotelId]);

  // Load history when opening the History tab or changing picked date
  useEffect(() => {
    if (activeTab !== "history") return;
    if (!historyLoaded || historyDirtyRef.current) {
      void loadInitialHistory(pickedDate);
    }
  }, [activeTab, historyLoaded, loadInitialHistory, pickedDate]);

  useEffect(() => {
    if (!hotelId) return;
    let disposed = false;
    const channel = supabase
      .channel(createUniqueRealtimeChannelName(`${role}-orders`, hotelId))
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "orders",
          filter: `hotel_id=eq.${hotelId}`,
        },
        () => {
          if (!disposed) {
            void loadOrdersRef.current();
            historyDirtyRef.current = true;
          }
        },
      )
      .subscribe();
    return () => {
      disposed = true;
      void supabase.removeChannel(channel);
    };
  }, [hotelId, role]);

  useFocusEffect(
    useCallback(() => {
      void loadOrdersRef.current();
      const poll = setInterval(() => void loadOrdersRef.current(), 15_000);
      return () => clearInterval(poll);
    }, []),
  );

  const sortedLiveOrders = useMemo(() => {
    const raw = payload?.live_orders ?? [];
    return [...raw].sort((a, b) => {
      const pa = STATUS_PRIORITY[a.status] ?? 3;
      const pb = STATUS_PRIORITY[b.status] ?? 3;
      if (pa !== pb) return pa - pb;
      return new Date(a.created_at).getTime() - new Date(b.created_at).getTime();
    });
  }, [payload?.live_orders]);

  const groupedHistory = useMemo(
    () => groupOrdersByIstDate(historyItems),
    [historyItems],
  );

  const occupiedRooms = useMemo(
    () => (payload?.rooms ?? []).filter((r) => r.status === "occupied"),
    [payload?.rooms],
  );

  const handleOpenNewOrder = () => {
    if (occupiedRooms.length === 0) {
      showNotice(
        lang === "hi"
          ? "ऑर्डर जोड़ने के लिए पहले किसी कमरे में चेक-इन करें।"
          : "Check in a room first to add an order.",
      );
      return;
    }
    if (occupiedRooms.length === 1) {
      const only = occupiedRooms[0]!;
      setManualRoomTarget({ id: only.id, label: only.label });
      return;
    }
    setRoomPickerOpen(true);
  };

  const advanceOrder = async (
    orderId: string,
    nextStatus: "new" | "preparing" | "ready" | "delivered",
    prevStatus?: "new" | "preparing" | "ready",
    roomLabel?: string,
  ) => {
    if (!hotelId) return;
    setBusyId(orderId);
    try {
      const { error } = await supabase.rpc("update_order_status", {
        p_hotel_id: hotelId,
        p_order_id: orderId,
        p_new_status: nextStatus,
      });
      if (error) {
        showNotice(error.message);
        return;
      }
      if (nextStatus === "delivered" && prevStatus && roomLabel) {
        historyDirtyRef.current = true;
        setUndoBanner({ orderId, roomLabel, prevStatus });
        if (undoTimerRef.current) clearTimeout(undoTimerRef.current);
        undoTimerRef.current = setTimeout(() => {
          setUndoBanner(null);
        }, 5000);
      } else if (prevStatus === undefined) {
        historyDirtyRef.current = true;
      }
      await loadOrders();
    } finally {
      setBusyId(null);
    }
  };

  const handleUndoDelivered = async () => {
    if (!undoBanner) return;
    const snap = undoBanner;
    if (undoTimerRef.current) clearTimeout(undoTimerRef.current);
    setUndoBanner(null);
    await advanceOrder(snap.orderId, snap.prevStatus);
  };

  const handlePickDate = (nextVal: string) => {
    const clean = nextVal.slice(0, 10);
    setPickedDate(clean);
    setDatePickerOpen(false);
    void loadInitialHistory(clean);
  };

  const handleClearDate = () => {
    setPickedDate(null);
    void loadInitialHistory(null);
  };

  const openMoreModal = (order: (typeof sortedLiveOrders)[number]) => {
    setMoreOrderTarget({
      orderId: order.id,
      roomLabel: order.room_label,
      status: order.status,
      deliveryMode: order.delivery_mode,
      etaMinutes: order.eta_minutes ?? null,
      isHeld: Boolean(order.is_held),
      items: order.items.map((it) => ({
        name: it.name,
        quantity: it.quantity,
      })),
    });
  };

  return (
    <ScreenShell
      onEndReached={
        activeTab === "history" && pickedDate === null
          ? () => void loadMoreHistory()
          : undefined
      }
      header={
        <View style={styles.headerBlock}>
          <View style={styles.header}>
            <Text style={[styles.title, { fontFamily: fonts.extrabold }]}>
              {lang === "hi" ? "ऑर्डर" : "Orders"}
            </Text>
            <View style={styles.headerRight}>
              <Pill
                label={lang === "hi" ? "ऑर्डर" : "Order"}
                tone="brand"
                solid
                size="md"
                leftIcon={<Plus size={13} color="#FFFFFF" strokeWidth={2.5} />}
                onPress={handleOpenNewOrder}
              />
              <Pill
                label={
                  (payload?.accepting_live_orders ?? true)
                    ? lang === "hi"
                      ? "किचन ON"
                      : "Kitchen ON"
                    : lang === "hi"
                      ? "किचन OFF"
                      : "Kitchen OFF"
                }
                tone={(payload?.accepting_live_orders ?? true) ? "green" : "red"}
                size="md"
                onPress={() => setControlsOpen(true)}
              />
            </View>
          </View>

          <SegmentedControl<MainTab>
            options={[
              {
                value: "live",
                label:
                  lang === "hi"
                    ? `लाइव ऑर्डर (${sortedLiveOrders.length})`
                    : `Live Orders (${sortedLiveOrders.length})`,
              },
              {
                value: "history",
                label: lang === "hi" ? "हिस्ट्री" : "History",
              },
            ]}
            value={activeTab}
            onChange={setActiveTab}
          />
        </View>
      }
    >
      {inlineNotice ? <AlertBanner tone="amber" title={inlineNotice} /> : null}

      {activeTab === "live" ? (
        <>
          {/* Kitchen Pace Strip */}
          <Pressable
            onPress={() => setControlsOpen(true)}
            style={[
              styles.paceBar,
              delayMins > 0 ? styles.paceBarBusy : styles.paceBarNormal,
            ]}
          >
            <Clock
              size={14}
              color={delayMins > 0 ? SARAI_V2_COLORS.amber : SARAI_V2_COLORS.inkSecondary}
            />
            <Text style={[styles.paceText, { fontFamily: fonts.bold }]}>
              {delayMins > 0
                ? `Kitchen Pace: +${delayMins} min delay`
                : `Kitchen Pace: Normal (${basePrepMins} min)`}
            </Text>
            <Text style={[styles.paceAction, { fontFamily: fonts.bold }]}>
              {lang === "hi" ? "बदलें" : "Adjust"}
            </Text>
          </Pressable>

          {undoBanner ? (
            <View style={styles.undoBar}>
              <Text style={[styles.undoText, { fontFamily: fonts.semibold }]}>
                {lang === "hi"
                  ? `Room ${undoBanner.roomLabel} डिलीवर मार्क हो गया`
                  : `Room ${undoBanner.roomLabel} marked delivered`}
              </Text>
              <Pressable
                onPress={() => void handleUndoDelivered()}
                style={styles.undoBtn}
              >
                <RotateCcw size={13} color={SARAI_V2_COLORS.white} />
                <Text style={[styles.undoBtnText, { fontFamily: fonts.bold }]}>
                  {lang === "hi" ? "वापस करें" : "Undo"}
                </Text>
              </Pressable>
            </View>
          ) : null}

          {loading ? (
            <View style={styles.center}>
              <ActivityIndicator color={SARAI_V2_COLORS.brandPrimary} />
            </View>
          ) : sortedLiveOrders.length === 0 ? (
            <Card>
              <View style={styles.emptyWrap}>
                <Text style={[styles.empty, { fontFamily: fonts.medium }]}>
                  {lang === "hi"
                    ? "अभी कोई लाइव ऑर्डर नहीं है।"
                    : "No live orders right now."}
                </Text>
                <Button
                  label={lang === "hi" ? "+ कमरे के लिए ऑर्डर जोड़ें" : "+ Add Order for a Room"}
                  variant="soft"
                  size="md"
                  fullWidth={false}
                  onPress={handleOpenNewOrder}
                />
              </View>
            </Card>
          ) : (
            sortedLiveOrders.map((order) => {
              const isServiceOnly =
                order.request_kind === "waiter_call" || order.department === "room_service";
              const late =
                (order.status === "new" || order.status === "preparing") &&
                isOrderLateOver20m(order.created_at, nowMs);
              const cardTone = late
                ? "red"
                : order.status === "new"
                  ? "amber"
                  : order.status === "ready"
                    ? "green"
                    : "default";
              const prevStatus: "new" | "preparing" | "ready" =
                order.status === "preparing" || order.status === "ready"
                  ? order.status
                  : "new";

              return (
                <Card key={order.id} tone={cardTone}>
                  <View style={styles.cardTop}>
                    <View style={styles.roomRow}>
                      <Text style={[styles.roomTitle, { fontFamily: fonts.extrabold }]}>
                        Room {order.room_label}
                      </Text>
                      {order.status === "new" ? (
                        <Pill
                          label={lang === "hi" ? "नया" : "New"}
                          tone="red"
                          solid
                          size="sm"
                        />
                      ) : order.status === "ready" ? (
                        <Pill
                          label={lang === "hi" ? "तैयार · पिक अप" : "Ready · Pick Up"}
                          tone="green"
                          solid
                          size="sm"
                        />
                      ) : (
                        <Pill
                          label={lang === "hi" ? "बन रहा है" : "Preparing"}
                          tone="amber"
                          size="sm"
                        />
                      )}
                      <Pill
                        label={
                          isServiceOnly
                            ? lang === "hi"
                              ? "सर्विस"
                              : "Room Service"
                            : order.dining_mode === "dine_in"
                              ? "Dine-In"
                              : "Room Delivery"
                        }
                        tone={
                          isServiceOnly
                            ? "purple"
                            : order.dining_mode === "dine_in"
                              ? "amber"
                              : "blue"
                        }
                        size="sm"
                      />
                    </View>
                    <Text
                      style={[
                        styles.elapsed,
                        {
                          fontFamily: fonts.bold,
                          color: late ? SARAI_V2_COLORS.red : SARAI_V2_COLORS.inkSecondary,
                        },
                      ]}
                    >
                      {formatElapsedLabel(order.created_at, nowMs)}
                      {late ? " · Late" : ""}
                    </Text>
                  </View>

                  <View style={styles.itemsBox}>
                    {order.items.length > 0 ? (
                      order.items.map((item, idx) => (
                        <Text key={idx} style={[styles.itemLine, { fontFamily: fonts.semibold }]}>
                          {item.quantity} × {item.name}
                        </Text>
                      ))
                    ) : (
                      <Text style={[styles.itemLine, { fontFamily: fonts.semibold }]}>
                        {order.request_kind === "waiter_call"
                          ? lang === "hi"
                            ? "वेटर बुलाया गया"
                            : "Call waiter"
                          : order.note || "Service request"}
                      </Text>
                    )}
                  </View>

                  {order.note && order.items.length > 0 ? (
                    <Text style={[styles.noteLine, { fontFamily: fonts.medium }]}>
                      Note: {order.note}
                    </Text>
                  ) : null}

                  {order.total_amount > 0 ? (
                    <Text style={[styles.meta, { fontFamily: fonts.semibold }]}>
                      ₹{Math.round(order.total_amount).toLocaleString("en-IN")}
                    </Text>
                  ) : null}

                  <View style={styles.actionRow}>
                    {isServiceOnly ? (
                      <View style={{ flex: 1 }}>
                        <Button
                          label={lang === "hi" ? "हो गया" : "Mark Done"}
                          variant="green"
                          size="md"
                          leftIcon={<Check size={16} color="#FFFFFF" strokeWidth={2.5} />}
                          loading={busyId === order.id}
                          onPress={() =>
                            void advanceOrder(order.id, "delivered", prevStatus, order.room_label)
                          }
                        />
                      </View>
                    ) : order.status === "new" ? (
                      <>
                        <View style={{ flex: 1 }}>
                          <Button
                            label={lang === "hi" ? "स्वीकार करें" : "Accept"}
                            variant="primary"
                            size="md"
                            loading={busyId === order.id}
                            onPress={() => void advanceOrder(order.id, "preparing")}
                          />
                        </View>
                        <Button
                          label={lang === "hi" ? "हो गया" : "Done"}
                          variant="outline"
                          size="md"
                          fullWidth={false}
                          leftIcon={
                            <Check size={15} color={SARAI_V2_COLORS.green} strokeWidth={2.5} />
                          }
                          disabled={busyId === order.id}
                          onPress={() =>
                            void advanceOrder(order.id, "delivered", "new", order.room_label)
                          }
                        />
                      </>
                    ) : (
                      <View style={{ flex: 1 }}>
                        <Button
                          label={lang === "hi" ? "डिलीवर हो गया" : "Mark Delivered"}
                          variant="green"
                          size="md"
                          leftIcon={<Check size={16} color="#FFFFFF" strokeWidth={2.5} />}
                          loading={busyId === order.id}
                          onPress={() =>
                            void advanceOrder(order.id, "delivered", prevStatus, order.room_label)
                          }
                        />
                      </View>
                    )}

                    <Pressable
                      onPress={() => openMoreModal(order)}
                      accessibilityRole="button"
                      accessibilityLabel="More order options"
                      style={styles.moreBtn}
                    >
                      <MoreHorizontal size={18} color={SARAI_V2_COLORS.inkPrimary} />
                    </Pressable>
                  </View>
                </Card>
              );
            })
          )}
        </>
      ) : (
        <>
          {/* Date Picker Bar */}
          <View style={styles.dateBarRow}>
            <Pressable
              onPress={() => setDatePickerOpen(true)}
              style={styles.datePickerBtn}
            >
              <CalendarDays size={16} color={SARAI_V2_COLORS.brandPrimary} />
              <Text
                style={[styles.datePickerText, { fontFamily: fonts.bold }]}
                numberOfLines={1}
              >
                {pickedDate
                  ? formatIstDateHeading(pickedDate, lang, new Date(nowMs))
                  : lang === "hi"
                    ? "तारीख चुनें · सभी हाल के"
                    : "Choose Date · All Recent"}
              </Text>
              <Text style={[styles.paceAction, { fontFamily: fonts.bold }]}>
                {lang === "hi" ? "बदलें" : "Pick"}
              </Text>
            </Pressable>

            {pickedDate ? (
              <Pressable
                onPress={handleClearDate}
                accessibilityRole="button"
                accessibilityLabel="Clear selected date"
                style={styles.clearDateBtn}
              >
                <X size={16} color={SARAI_V2_COLORS.inkPrimary} />
              </Pressable>
            ) : null}
          </View>

          {historyError ? <AlertBanner tone="red" title={historyError} /> : null}

          {historyLoading ? (
            <View style={styles.center}>
              <ActivityIndicator color={SARAI_V2_COLORS.brandPrimary} />
            </View>
          ) : groupedHistory.length === 0 ? (
            <Card>
              <View style={styles.emptyWrap}>
                <Text style={[styles.empty, { fontFamily: fonts.medium }]}>
                  {pickedDate
                    ? lang === "hi"
                      ? "इस तारीख को कोई डिलीवर या रद्द ऑर्डर नहीं मिला।"
                      : "No delivered or cancelled orders on this date."
                    : lang === "hi"
                      ? "पिछले दिनों में कोई डिलीवर या रद्द ऑर्डर नहीं मिला।"
                      : "No delivered or cancelled orders found yet."}
                </Text>
                {!pickedDate && !historyExhausted ? (
                  <Button
                    label={lang === "hi" ? "पुरानी तारीखें लोड करें" : "Load Earlier Dates"}
                    variant="soft"
                    size="md"
                    fullWidth={false}
                    loading={historyLoadingMore}
                    onPress={() => void loadMoreHistory()}
                  />
                ) : null}
              </View>
            </Card>
          ) : (
            <>
              {groupedHistory.map((group) => {
                const deliveredOrders = group.orders.filter(
                  (o) => o.status === "delivered",
                );
                const cancelledCount = group.orders.length - deliveredOrders.length;
                // Strictly hide daily hotel-wide revenue totals from Front Desk
                const dayTotal =
                  role === "owner"
                    ? deliveredOrders.reduce((sum, o) => sum + o.total_amount, 0)
                    : 0;
                return (
                  <View key={group.date} style={styles.dateGroup}>
                    <View style={styles.dateHeaderRow}>
                      <Text style={[styles.dateHeading, { fontFamily: fonts.extrabold }]}>
                        {formatIstDateHeading(group.date, lang, new Date(nowMs))}
                      </Text>
                      <Text style={[styles.dateSummary, { fontFamily: fonts.semibold }]}>
                        {deliveredOrders.length} {lang === "hi" ? "डिलीवर" : "delivered"}
                        {cancelledCount > 0
                          ? ` · ${cancelledCount} ${lang === "hi" ? "रद्द" : "cancelled"}`
                          : ""}
                        {role === "owner" && dayTotal > 0
                          ? ` · ₹${Math.round(dayTotal).toLocaleString("en-IN")}`
                          : ""}
                      </Text>
                    </View>

                    {group.orders.map((ord) => {
                      const isCancelled = ord.status === "cancelled";
                      return (
                        <Card key={ord.id} tone="default">
                          <View style={styles.cardTop}>
                            <View style={styles.roomRow}>
                              <Text style={[styles.roomTitle, { fontFamily: fonts.extrabold }]}>
                                Room {ord.room_label}
                              </Text>
                              <Pill
                                label={
                                  isCancelled
                                    ? lang === "hi"
                                      ? "रद्द"
                                      : "Cancelled"
                                    : lang === "hi"
                                      ? "डिलीवर"
                                      : "Delivered"
                                }
                                tone={isCancelled ? "red" : "green"}
                                size="sm"
                              />
                              {ord.guest_name ? (
                                <Text
                                  style={[styles.guestMeta, { fontFamily: fonts.medium }]}
                                  numberOfLines={1}
                                >
                                  {ord.guest_name}
                                </Text>
                              ) : null}
                            </View>
                            <Text style={[styles.elapsed, { fontFamily: fonts.semibold }]}>
                              {formatIstTimeOnly(ord.created_at)}
                            </Text>
                          </View>

                          <View style={styles.itemsBox}>
                            {ord.items.length > 0 ? (
                              ord.items.map((it, idx) => (
                                <Text
                                  key={idx}
                                  style={[
                                    styles.itemLine,
                                    { fontFamily: fonts.semibold },
                                    isCancelled && styles.cancelledText,
                                  ]}
                                >
                                  {it.quantity} × {it.name}
                                </Text>
                              ))
                            ) : (
                              <Text
                                style={[
                                  styles.itemLine,
                                  { fontFamily: fonts.semibold },
                                  isCancelled && styles.cancelledText,
                                ]}
                              >
                                {ord.note || (lang === "hi" ? "सर्विस अनुरोध" : "Service request")}
                              </Text>
                            )}
                          </View>

                          {ord.note && ord.items.length > 0 ? (
                            <Text style={[styles.noteLine, { fontFamily: fonts.medium }]}>
                              Note: {ord.note}
                            </Text>
                          ) : null}

                          {ord.total_amount > 0 ? (
                            <Text
                              style={[
                                styles.meta,
                                { fontFamily: fonts.semibold },
                                isCancelled && styles.cancelledText,
                              ]}
                            >
                              ₹{Math.round(ord.total_amount).toLocaleString("en-IN")}
                            </Text>
                          ) : null}
                        </Card>
                      );
                    })}
                  </View>
                );
              })}

              {!pickedDate ? (
                <View style={styles.loadMoreWrap}>
                  {historyExhausted ? (
                    <Text style={[styles.exhaustedText, { fontFamily: fonts.medium }]}>
                      {lang === "hi"
                        ? "पिछले 90 दिनों का रिकॉर्ड पूरा दिखाया जा चुका है।"
                        : "Showing all orders from the last 90 days."}
                    </Text>
                  ) : (
                    <Button
                      label={
                        lang === "hi" ? "पुरानी तारीखें लोड करें" : "Load Earlier Dates"
                      }
                      variant="outline"
                      size="md"
                      fullWidth={false}
                      loading={historyLoadingMore}
                      onPress={() => void loadMoreHistory()}
                    />
                  )}
                </View>
              ) : null}
            </>
          )}
        </>
      )}

      <SaraiDateTimePickerModal
        visible={datePickerOpen}
        mode="date"
        title={lang === "hi" ? "तारीख चुनें" : "Choose Date"}
        value={pickedDate ?? todayIst}
        maxDate={todayIst}
        onSelect={handlePickDate}
        onClose={() => setDatePickerOpen(false)}
      />

      <BottomSheet
        visible={roomPickerOpen}
        onClose={() => setRoomPickerOpen(false)}
        title={lang === "hi" ? "कमरा चुनें" : "Pick Room for New Order"}
        subtitle={
          lang === "hi"
            ? "किस कमरे के लिए ऑर्डर जोड़ना है?"
            : "Select an occupied room to add an order"
        }
      >
        <View style={styles.roomGrid}>
          {occupiedRooms.map((room) => (
            <Pressable
              key={room.id}
              onPress={() => {
                setRoomPickerOpen(false);
                setManualRoomTarget({ id: room.id, label: room.label });
              }}
              style={({ pressed }) => [
                styles.roomTile,
                pressed && { opacity: 0.8 },
              ]}
            >
              <Text style={[styles.roomTileNum, { fontFamily: fonts.extrabold }]}>
                Room {room.label}
              </Text>
              <Text
                style={[styles.roomTileGuest, { fontFamily: fonts.medium }]}
                numberOfLines={1}
              >
                {room.active_guest_name || "Guest"}
              </Text>
            </Pressable>
          ))}
        </View>
      </BottomSheet>

      <ManualOrderModal
        visible={Boolean(manualRoomTarget)}
        hotelId={hotelId}
        roomId={manualRoomTarget?.id ?? null}
        roomLabel={manualRoomTarget?.label ?? ""}
        menuItems={boardMenuItems}
        onCreated={async () => {
          historyDirtyRef.current = true;
          await loadOrders();
        }}
        onClose={() => setManualRoomTarget(null)}
      />

      <KitchenDelayModal
        visible={controlsOpen}
        hotelId={hotelId}
        currentDelayMinutes={delayMins}
        basePrepMinutes={basePrepMins}
        acceptingLiveOrders={payload?.accepting_live_orders ?? true}
        canToggleNightLock
        diningPolicyMode={diningPolicy}
        canEditDiningPolicy
        onUpdated={loadOrders}
        onClose={() => setControlsOpen(false)}
      />

      <OrderActionsModal
        visible={Boolean(moreOrderTarget)}
        hotelId={hotelId}
        order={moreOrderTarget}
        onUpdated={async () => {
          historyDirtyRef.current = true;
          await loadOrders();
        }}
        onClose={() => setMoreOrderTarget(null)}
      />
    </ScreenShell>
  );
}

const styles = StyleSheet.create({
  headerBlock: {
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 10,
    gap: 10,
    backgroundColor: SARAI_V2_COLORS.surface,
    borderBottomWidth: 1,
    borderBottomColor: SARAI_V2_COLORS.borderSubtle,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  headerRight: { flexDirection: "row", alignItems: "center", gap: 6 },
  title: { fontSize: 20, color: SARAI_V2_COLORS.inkPrimary },
  paceBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: SARAI_V2_RADIUS.lg,
    borderWidth: 1,
  },
  paceBarNormal: {
    backgroundColor: SARAI_V2_COLORS.surface,
    borderColor: SARAI_V2_COLORS.borderSubtle,
  },
  paceBarBusy: {
    backgroundColor: SARAI_V2_COLORS.amberSoft,
    borderColor: "#FDE68A",
  },
  paceText: { flex: 1, fontSize: 12.5, color: SARAI_V2_COLORS.inkPrimary },
  paceAction: { fontSize: 12, color: SARAI_V2_COLORS.brandPrimary },
  undoBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
    backgroundColor: SARAI_V2_COLORS.inkPrimary,
    borderRadius: SARAI_V2_RADIUS.lg,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  undoText: { flex: 1, fontSize: 12.5, color: "#FFFFFF" },
  undoBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    backgroundColor: SARAI_V2_COLORS.brandPrimary,
    borderRadius: SARAI_V2_RADIUS.md,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  undoBtnText: { fontSize: 12, color: "#FFFFFF" },
  center: { paddingVertical: 40, alignItems: "center" },
  emptyWrap: {
    alignItems: "center",
    gap: 12,
    paddingVertical: 16,
  },
  empty: {
    fontSize: 13.5,
    color: SARAI_V2_COLORS.inkSecondary,
    textAlign: "center",
  },
  cardTop: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start",
    gap: 8,
  },
  roomRow: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: 6,
  },
  roomTitle: { fontSize: 16, color: SARAI_V2_COLORS.inkPrimary },
  guestMeta: { fontSize: 12, color: SARAI_V2_COLORS.inkSecondary },
  elapsed: { fontSize: 11.5, color: SARAI_V2_COLORS.inkSecondary },
  itemsBox: {
    backgroundColor: SARAI_V2_COLORS.subtle,
    borderRadius: SARAI_V2_RADIUS.md,
    padding: 10,
    gap: 4,
  },
  itemLine: { fontSize: 13.5, color: SARAI_V2_COLORS.inkPrimary },
  cancelledText: {
    textDecorationLine: "line-through",
    color: SARAI_V2_COLORS.inkMuted,
  },
  noteLine: { fontSize: 12, color: SARAI_V2_COLORS.inkSecondary },
  meta: { fontSize: 12.5, color: SARAI_V2_COLORS.inkSecondary },
  actionRow: { flexDirection: "row", gap: 8, alignItems: "center" },
  moreBtn: {
    width: 46,
    height: 46,
    borderRadius: SARAI_V2_RADIUS.lg,
    borderWidth: 1,
    borderColor: SARAI_V2_COLORS.borderSubtle,
    backgroundColor: SARAI_V2_COLORS.surface,
    alignItems: "center",
    justifyContent: "center",
  },
  dateBarRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  datePickerBtn: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: SARAI_V2_COLORS.surface,
    borderWidth: 1,
    borderColor: SARAI_V2_COLORS.borderSubtle,
    borderRadius: SARAI_V2_RADIUS.lg,
    paddingHorizontal: 14,
    paddingVertical: 11,
  },
  datePickerText: {
    flex: 1,
    fontSize: 13,
    color: SARAI_V2_COLORS.inkPrimary,
  },
  clearDateBtn: {
    width: 44,
    height: 44,
    borderRadius: SARAI_V2_RADIUS.lg,
    borderWidth: 1,
    borderColor: SARAI_V2_COLORS.borderSubtle,
    backgroundColor: SARAI_V2_COLORS.surface,
    alignItems: "center",
    justifyContent: "center",
  },
  dateGroup: {
    gap: 10,
    marginTop: 2,
  },
  dateHeaderRow: {
    flexDirection: "row",
    alignItems: "baseline",
    justifyContent: "space-between",
    gap: 8,
    paddingHorizontal: 2,
    paddingTop: 4,
  },
  dateHeading: {
    fontSize: 14,
    color: SARAI_V2_COLORS.inkPrimary,
  },
  dateSummary: {
    fontSize: 11.5,
    color: SARAI_V2_COLORS.inkSecondary,
  },
  loadMoreWrap: {
    alignItems: "center",
    paddingVertical: 12,
  },
  exhaustedText: {
    fontSize: 12,
    color: SARAI_V2_COLORS.inkMuted,
    textAlign: "center",
  },
  roomGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 10,
  },
  roomTile: {
    width: "48%",
    flexGrow: 1,
    backgroundColor: SARAI_V2_COLORS.subtle,
    borderWidth: 1,
    borderColor: SARAI_V2_COLORS.borderSubtle,
    borderRadius: SARAI_V2_RADIUS.lg,
    padding: 14,
    gap: 3,
  },
  roomTileNum: {
    fontSize: 15,
    color: SARAI_V2_COLORS.inkPrimary,
  },
  roomTileGuest: {
    fontSize: 12,
    color: SARAI_V2_COLORS.inkSecondary,
  },
});
