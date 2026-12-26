"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  WAITER_QUICK_NOTES,
  clearCachedGuestSession,
  formatApproxEtaRange,
  playGuestAlertChime,
  readCachedGuestSession,
  safeUuid,
  splitCartByDepartment,
  writeCachedGuestSession,
  type CachedGuestSession,
  type GuestAlertItemDto,
  type GuestDiningMode,
  type GuestMenuItemDto,
  type GuestOrderStatusItemDto,
  type GuestOrderStatusResponseDto,
  type GuestPostOrderSponsorDto,
  type GuestQrReadonlyDto,
} from "@/lib/guest-session";
import {
  readGuestLang,
  tGuest,
  writeGuestLang,
  type GuestLang,
} from "@/lib/guest-i18n";
import { GuestCartDrawer } from "./GuestCartDrawer";
import {
  GuestIdentityGateModal,
  type IdentitySubmitValue,
} from "./GuestIdentityGateModal";
import { GuestMenuSection } from "./GuestMenuSection";
import { GuestOrderTracker } from "./GuestOrderTracker";

type PendingAction =
  | { kind: "wifi_unlock" }
  | { kind: "waiter_call"; note?: string }
  | {
      kind: "submit_order";
      note?: string;
      scheduledSlot?: string;
      diningMode?: GuestDiningMode;
      dineInArrivalMinutes?: number | null;
    };

interface ApiErrorPayload {
  error?: { code?: string; message?: string };
}

export function GuestRoomShell({ initialData }: { initialData: GuestQrReadonlyDto }) {
  const [lang, setLang] = useState<GuestLang>("en");
  const [activeTab, setActiveTab] = useState<"menu" | "orders">("menu");
  const [session, setSession] = useState<CachedGuestSession | null>(null);
  const [sessionHydrated, setSessionHydrated] = useState(false);
  const [staleSession, setStaleSession] = useState(false);
  const [acceptingLiveOrders, setAcceptingLiveOrders] = useState(
    initialData.accepting_live_orders,
  );
  const [basePrepMinutes, setBasePrepMinutes] = useState(
    initialData.base_prep_minutes ?? 20,
  );
  const [kitchenDelayMinutes, setKitchenDelayMinutes] = useState(
    initialData.kitchen_delay_minutes ?? 0,
  );
  const [sponsor, setSponsor] = useState<GuestPostOrderSponsorDto | null>(
    initialData.post_order_sponsor,
  );

  // Wi-Fi card state
  const [wifiBusy, setWifiBusy] = useState(false);
  const [wifiCopied, setWifiCopied] = useState(false);
  const [wifiError, setWifiError] = useState<string | null>(null);

  // Waiter call sheet
  const [waiterSheetOpen, setWaiterSheetOpen] = useState(false);
  const [waiterNote, setWaiterNote] = useState("");
  const [waiterBusy, setWaiterBusy] = useState(false);
  const [waiterMessage, setWaiterMessage] = useState<string | null>(null);

  // Cart & order submission
  const [vegOnly, setVegOnly] = useState(false);
  const [cart, setCart] = useState<Record<string, number>>({});
  const [orderBusy, setOrderBusy] = useState(false);
  const [orderError, setOrderError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  // Guest Alerts (Option 1 live in-page chime + banner)
  const [guestAlerts, setGuestAlerts] = useState<GuestAlertItemDto[]>([]);
  const [respondingAlertId, setRespondingAlertId] = useState<string | null>(null);
  const seenAlertIdsRef = useRef<Set<string>>(new Set());
  const initialAlertsLoadedRef = useRef(false);

  // Idempotency keys persisted across retries / double-taps until bucket succeeds
  const inFlightKeysRef = useRef<{
    kitchen?: string;
    roomService?: string;
    waiterCall?: string;
  }>({});

  // Identity gate modal
  const [pendingAction, setPendingAction] = useState<PendingAction | null>(null);
  const [gateBusy, setGateBusy] = useState(false);
  const [gateError, setGateError] = useState<string | null>(null);

  // Order tracker
  const [trackedOrders, setTrackedOrders] = useState<GuestOrderStatusItemDto[]>([]);
  const [refreshingOrders, setRefreshingOrders] = useState(false);
  const [nudgingOrderId, setNudgingOrderId] = useState<string | null>(null);
  const [nudgeFeedback, setNudgeFeedback] = useState<Record<string, string>>({});
  const [contestingOrderId, setContestingOrderId] = useState<string | null>(null);
  const [contestFeedback, setContestFeedback] = useState<Record<string, string>>({});
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  const itemsById = useMemo(() => {
    const map: Record<string, GuestMenuItemDto> = {};
    for (const item of initialData.items) {
      map[item.id] = item;
    }
    return map;
  }, [initialData.items]);

  const cartBuckets = useMemo(
    () => splitCartByDepartment(cart, itemsById),
    [cart, itemsById],
  );

  // Hydrate cached session scoped to current qr_session_version
  useEffect(() => {
    setLang(readGuestLang());
    const cached = readCachedGuestSession(
      initialData.short_code,
      initialData.qr_session_version,
    );
    if (cached) {
      setSession(cached);
    }
    setSessionHydrated(true);
  }, [initialData.short_code, initialData.qr_session_version]);

  // Tick elapsed minutes every 30s
  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, []);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((curr) => (curr === msg ? null : curr));
    }, 4000);
  }, []);

  const triggerStaleStayEnd = useCallback(() => {
    clearCachedGuestSession(initialData.short_code);
    setSession(null);
    setCart({});
    setTrackedOrders([]);
    setPendingAction(null);
    setWaiterSheetOpen(false);
    setStaleSession(true);
  }, [initialData.short_code]);

  const persistSession = useCallback(
    (next: CachedGuestSession) => {
      setSession(next);
      writeCachedGuestSession(initialData.short_code, next);
    },
    [initialData.short_code],
  );

  const pollOrderStatuses = useCallback(
    async (orderIds: string[]) => {
      if (staleSession) return;
      setRefreshingOrders(true);
      try {
        const res = await fetch("/api/qr/orders", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            qr_token: initialData.qr_token,
            qr_session_version: initialData.qr_session_version,
            order_ids: orderIds,
          }),
        });
        if (!res.ok) {
          const payload = (await res.json().catch(() => ({}))) as ApiErrorPayload;
          if (payload.error?.code === "STALE_QR_SESSION") {
            triggerStaleStayEnd();
          }
          return;
        }
        const data = (await res.json()) as GuestOrderStatusResponseDto;
        setTrackedOrders(data.orders);
        if (Array.isArray(data.guest_alerts)) {
          const incoming = data.guest_alerts;
          let hasNewUnresponded = false;
          for (const ga of incoming) {
            if (!seenAlertIdsRef.current.has(ga.id)) {
              seenAlertIdsRef.current.add(ga.id);
              if (initialAlertsLoadedRef.current && !ga.guest_response) {
                hasNewUnresponded = true;
              }
            }
          }
          initialAlertsLoadedRef.current = true;
          if (hasNewUnresponded) {
            playGuestAlertChime();
          }
          setGuestAlerts(incoming);
        }
        setAcceptingLiveOrders(data.accepting_live_orders);
        if (typeof data.base_prep_minutes === "number") {
          setBasePrepMinutes(data.base_prep_minutes);
        }
        if (typeof data.kitchen_delay_minutes === "number") {
          setKitchenDelayMinutes(data.kitchen_delay_minutes);
        }
        setSponsor(data.post_order_sponsor);
        setNowMs(Date.now());
      } catch {
        // Silent retry on next poll interval.
      } finally {
        setRefreshingOrders(false);
      }
    },
    [
      initialData.qr_token,
      initialData.qr_session_version,
      staleSession,
      triggerStaleStayEnd,
    ],
  );

  // Stay-linked initial fetch + 15s polling (also picks up Desk manual orders & Desk alerts!)
  const trackedIdsKey = session?.trackedOrderIds.join(",") ?? "";
  useEffect(() => {
    if (!sessionHydrated || staleSession) return;
    const ids = trackedIdsKey ? trackedIdsKey.split(",").filter(Boolean) : [];
    void pollOrderStatuses(ids);

    const intervalId = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        void pollOrderStatuses(ids);
      }
    }, 15_000);
    return () => window.clearInterval(intervalId);
  }, [sessionHydrated, trackedIdsKey, staleSession, pollOrderStatuses]);

  const executeWifiUnlock = useCallback(
    async (identity: IdentitySubmitValue, existing: CachedGuestSession | null) => {
      setWifiBusy(true);
      setWifiError(null);
      try {
        const res = await fetch("/api/qr/action", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            qr_token: initialData.qr_token,
            qr_session_version: initialData.qr_session_version,
            action_type: "wifi_unlock",
            guest_name: identity.guestName,
            guest_phone_e164: identity.guestPhoneE164,
            sarai_marketing_opt_in: identity.marketingOptIn,
          }),
        });
        const data = (await res.json().catch(() => ({}))) as ApiErrorPayload & {
          wifi_ssid?: string | null;
          wifi_password?: string | null;
        };
        if (!res.ok) {
          if (data.error?.code === "STALE_QR_SESSION") {
            triggerStaleStayEnd();
            return;
          }
          const msg = data.error?.message ?? "Could not unlock Wi-Fi right now.";
          setWifiError(msg);
          setGateError(msg);
          return;
        }

        const nextSession: CachedGuestSession = {
          qrSessionVersion: initialData.qr_session_version,
          guestName: identity.guestName,
          guestPhoneE164: identity.guestPhoneE164,
          marketingOptIn: identity.marketingOptIn || Boolean(existing?.marketingOptIn),
          wifiSsid: data.wifi_ssid ?? initialData.wifi_ssid,
          wifiPassword: data.wifi_password ?? null,
          trackedOrderIds: existing?.trackedOrderIds ?? [],
        };
        persistSession(nextSession);
        setPendingAction(null);
        setGateError(null);
        showToast("Wi-Fi unlocked.");
      } catch {
        const msg = "Network error while unlocking Wi-Fi. Please retry.";
        setWifiError(msg);
        setGateError(msg);
      } finally {
        setWifiBusy(false);
      }
    },
    [
      initialData.qr_token,
      initialData.qr_session_version,
      initialData.wifi_ssid,
      persistSession,
      showToast,
      triggerStaleStayEnd,
    ],
  );

  const executeWaiterCall = useCallback(
    async (
      identity: IdentitySubmitValue,
      existing: CachedGuestSession | null,
      note?: string,
    ) => {
      setWaiterBusy(true);
      setWaiterMessage(null);
      if (!inFlightKeysRef.current.waiterCall) {
        inFlightKeysRef.current.waiterCall = safeUuid();
      }
      try {
        const res = await fetch("/api/qr/action", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            qr_token: initialData.qr_token,
            qr_session_version: initialData.qr_session_version,
            action_type: "waiter_call",
            department: "room_service",
            delivery_mode: "live",
            guest_name: identity.guestName,
            guest_phone_e164: identity.guestPhoneE164,
            sarai_marketing_opt_in: identity.marketingOptIn,
            note: note?.trim() || undefined,
            idempotency_key: inFlightKeysRef.current.waiterCall,
          }),
        });
        const data = (await res.json().catch(() => ({}))) as ApiErrorPayload & {
          order_id?: string;
        };
        if (!res.ok) {
          if (data.error?.code === "STALE_QR_SESSION") {
            triggerStaleStayEnd();
            return;
          }
          const msg = data.error?.message ?? "Could not call waiter right now.";
          setWaiterMessage(msg);
          setGateError(msg);
          return;
        }

        inFlightKeysRef.current.waiterCall = undefined;
        const nextIds = data.order_id
          ? Array.from(new Set([data.order_id, ...(existing?.trackedOrderIds ?? [])]))
          : (existing?.trackedOrderIds ?? []);

        persistSession({
          qrSessionVersion: initialData.qr_session_version,
          guestName: identity.guestName,
          guestPhoneE164: identity.guestPhoneE164,
          marketingOptIn: identity.marketingOptIn || Boolean(existing?.marketingOptIn),
          wifiSsid: existing?.wifiSsid,
          wifiPassword: existing?.wifiPassword,
          trackedOrderIds: nextIds,
        });
        setWaiterSheetOpen(false);
        setWaiterNote("");
        setPendingAction(null);
        setGateError(null);
        setActiveTab("orders");
        showToast("Waiter alerted — Front Desk notified.");
        void pollOrderStatuses(nextIds);
      } catch {
        const msg = "Network error while notifying Front Desk.";
        setWaiterMessage(msg);
        setGateError(msg);
      } finally {
        setWaiterBusy(false);
      }
    },
    [
      initialData.qr_token,
      initialData.qr_session_version,
      persistSession,
      pollOrderStatuses,
      showToast,
      triggerStaleStayEnd,
    ],
  );

  const executeOrderSubmit = useCallback(
    async (
      identity: IdentitySubmitValue,
      existing: CachedGuestSession | null,
      options: {
        note?: string;
        scheduledSlot?: string;
        diningMode?: GuestDiningMode;
        dineInArrivalMinutes?: number | null;
      },
    ) => {
      setOrderBusy(true);
      setOrderError(null);
      const newOrderIds: string[] = [];
      let shouldClearCart = false;

      try {
        if (cartBuckets.kitchen.length > 0) {
          if (!inFlightKeysRef.current.kitchen) {
            inFlightKeysRef.current.kitchen = safeUuid();
          }
          const res = await fetch("/api/qr/action", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              qr_token: initialData.qr_token,
              qr_session_version: initialData.qr_session_version,
              action_type: "food_order",
              department: "kitchen",
              delivery_mode: acceptingLiveOrders ? "live" : "morning_scheduled",
              scheduled_slot: acceptingLiveOrders ? undefined : options.scheduledSlot,
              dining_mode: options.diningMode ?? "room_delivery",
              dine_in_arrival_minutes:
                options.diningMode === "dine_in"
                  ? (options.dineInArrivalMinutes ?? null)
                  : null,
              guest_name: identity.guestName,
              guest_phone_e164: identity.guestPhoneE164,
              sarai_marketing_opt_in: identity.marketingOptIn,
              note: options.note,
              idempotency_key: inFlightKeysRef.current.kitchen,
              items: cartBuckets.kitchen.map((line) => ({
                menu_item_id: line.item.id,
                name: line.item.name,
                quantity: line.quantity,
                unit_price: line.item.price,
              })),
            }),
          });
          const data = (await res.json().catch(() => ({}))) as ApiErrorPayload & {
            order_id?: string;
          };
          if (!res.ok) {
            if (data.error?.code === "STALE_QR_SESSION") {
              triggerStaleStayEnd();
              return;
            }
            if (data.error?.code === "NIGHT_LOCK_ACTIVE") {
              setAcceptingLiveOrders(false);
            }
            const msg = data.error?.message ?? "Could not place kitchen order.";
            setOrderError(msg);
            setGateError(msg);
            return;
          }
          if (data.order_id) newOrderIds.push(data.order_id);
          inFlightKeysRef.current.kitchen = undefined;
        }

        if (cartBuckets.roomService.length > 0 && acceptingLiveOrders) {
          if (!inFlightKeysRef.current.roomService) {
            inFlightKeysRef.current.roomService = safeUuid();
          }
          const res = await fetch("/api/qr/action", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              qr_token: initialData.qr_token,
              qr_session_version: initialData.qr_session_version,
              action_type: "room_service_request",
              department: "room_service",
              delivery_mode: "live",
              guest_name: identity.guestName,
              guest_phone_e164: identity.guestPhoneE164,
              sarai_marketing_opt_in: identity.marketingOptIn,
              note: options.note,
              idempotency_key: inFlightKeysRef.current.roomService,
              items: cartBuckets.roomService.map((line) => ({
                menu_item_id: line.item.id,
                name: line.item.name,
                quantity: line.quantity,
                unit_price: line.item.price,
              })),
            }),
          });
          const data = (await res.json().catch(() => ({}))) as ApiErrorPayload & {
            order_id?: string;
          };
          if (!res.ok) {
            if (data.error?.code === "STALE_QR_SESSION") {
              triggerStaleStayEnd();
              return;
            }
            const msg = data.error?.message ?? "Could not send room service request.";
            setOrderError(msg);
            setGateError(msg);
            return;
          }
          if (data.order_id) newOrderIds.push(data.order_id);
          inFlightKeysRef.current.roomService = undefined;
        }

        shouldClearCart = true;
        const nextIds = Array.from(
          new Set([...newOrderIds, ...(existing?.trackedOrderIds ?? [])]),
        );
        persistSession({
          qrSessionVersion: initialData.qr_session_version,
          guestName: identity.guestName,
          guestPhoneE164: identity.guestPhoneE164,
          marketingOptIn: identity.marketingOptIn || Boolean(existing?.marketingOptIn),
          wifiSsid: existing?.wifiSsid,
          wifiPassword: existing?.wifiPassword,
          trackedOrderIds: nextIds,
        });
        setPendingAction(null);
        setGateError(null);
        setActiveTab("orders");
        showToast(
          acceptingLiveOrders
            ? "Order sent — tracking live below."
            : "Morning pre-order scheduled.",
        );
        void pollOrderStatuses(nextIds);
      } catch {
        const msg = "Network error while sending order. Please retry safely.";
        setOrderError(msg);
        setGateError(msg);
      } finally {
        if (shouldClearCart) {
          setCart({});
        }
        setOrderBusy(false);
      }
    },
    [
      acceptingLiveOrders,
      cartBuckets.kitchen,
      cartBuckets.roomService,
      initialData.qr_token,
      initialData.qr_session_version,
      persistSession,
      pollOrderStatuses,
      showToast,
      triggerStaleStayEnd,
    ],
  );

  function triggerWithIdentityGate(action: PendingAction) {
    if (session) {
      const identity: IdentitySubmitValue = {
        guestName: session.guestName,
        guestPhoneE164: session.guestPhoneE164,
        marketingOptIn: session.marketingOptIn,
      };
      if (action.kind === "wifi_unlock") {
        void executeWifiUnlock(identity, session);
      } else if (action.kind === "waiter_call") {
        void executeWaiterCall(identity, session, action.note);
      } else {
        void executeOrderSubmit(identity, session, {
          note: action.note,
          scheduledSlot: action.scheduledSlot,
          diningMode: action.diningMode,
          dineInArrivalMinutes: action.dineInArrivalMinutes,
        });
      }
      return;
    }

    setGateError(null);
    setPendingAction(action);
  }

  async function handleGateSubmit(identity: IdentitySubmitValue) {
    if (!pendingAction) return;
    setGateBusy(true);
    try {
      if (pendingAction.kind === "wifi_unlock") {
        await executeWifiUnlock(identity, session);
      } else if (pendingAction.kind === "waiter_call") {
        await executeWaiterCall(identity, session, pendingAction.note);
      } else {
        await executeOrderSubmit(identity, session, {
          note: pendingAction.note,
          scheduledSlot: pendingAction.scheduledSlot,
          diningMode: pendingAction.diningMode,
          dineInArrivalMinutes: pendingAction.dineInArrivalMinutes,
        });
      }
    } finally {
      setGateBusy(false);
    }
  }

  async function handleCopyWifi() {
    if (!session?.wifiPassword) return;
    try {
      await navigator.clipboard.writeText(session.wifiPassword);
      setWifiCopied(true);
      window.setTimeout(() => setWifiCopied(false), 2000);
    } catch {
      showToast("Copy unavailable — read password above.");
    }
  }

  async function handleNudgeOrder(orderId: string) {
    setNudgingOrderId(orderId);
    try {
      const res = await fetch("/api/qr/nudge", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          qr_token: initialData.qr_token,
          qr_session_version: initialData.qr_session_version,
          order_id: orderId,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as ApiErrorPayload;
      if (!res.ok) {
        if (data.error?.code === "STALE_QR_SESSION") {
          triggerStaleStayEnd();
          return;
        }
        setNudgeFeedback((prev) => ({
          ...prev,
          [orderId]: data.error?.message ?? "Unable to nudge right now.",
        }));
        return;
      }
      setNudgeFeedback((prev) => ({
        ...prev,
        [orderId]: "Front Desk nudged — help is on the way.",
      }));
      void pollOrderStatuses(session?.trackedOrderIds ?? []);
    } catch {
      setNudgeFeedback((prev) => ({
        ...prev,
        [orderId]: "Network error — please try again.",
      }));
    } finally {
      setNudgingOrderId(null);
    }
  }

  async function handleContestOrder(orderId: string, reason: string) {
    setContestingOrderId(orderId);
    try {
      const res = await fetch("/api/qr/contest", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          qr_token: initialData.qr_token,
          qr_session_version: initialData.qr_session_version,
          order_id: orderId,
          reason,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as ApiErrorPayload;
      if (!res.ok) {
        if (data.error?.code === "STALE_QR_SESSION") {
          triggerStaleStayEnd();
          return;
        }
        setContestFeedback((prev) => ({
          ...prev,
          [orderId]: data.error?.message ?? "Could not send dispute right now.",
        }));
        return;
      }
      setContestFeedback((prev) => ({
        ...prev,
        [orderId]: "Sent to Reception for review.",
      }));
      void pollOrderStatuses(session?.trackedOrderIds ?? []);
    } catch {
      setContestFeedback((prev) => ({
        ...prev,
        [orderId]: "Network error — please try again.",
      }));
    } finally {
      setContestingOrderId(null);
    }
  }

  async function handleRespondGuestAlert(
    alertId: string,
    response: "accepted_swap" | "declined_swap" | "acknowledged",
  ) {
    setRespondingAlertId(alertId);
    try {
      const res = await fetch("/api/qr/alert-respond", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          qr_token: initialData.qr_token,
          qr_session_version: initialData.qr_session_version,
          alert_id: alertId,
          response,
        }),
      });
      if (res.ok) {
        setGuestAlerts((prev) =>
          prev.map((a) =>
            a.id === alertId
              ? { ...a, guest_response: response, guest_responded_at: new Date().toISOString() }
              : a,
          ),
        );
        showToast(tGuest(lang, "tracker.alertResponded"));
      }
    } catch {
      // Allow retry on next tap
    } finally {
      setRespondingAlertId(null);
    }
  }

  function handleAddCartItem(itemId: string) {
    setOrderError(null);
    const item = itemsById[itemId];
    const cap =
      item && typeof item.stock_remaining === "number" && item.stock_remaining >= 0
        ? Math.min(20, item.stock_remaining)
        : 20;
    setCart((prev) => {
      const curr = prev[itemId] ?? 0;
      if (curr >= cap) return prev;
      return { ...prev, [itemId]: curr + 1 };
    });
  }

  function handleRemoveCartItem(itemId: string) {
    setOrderError(null);
    setCart((prev) => {
      const nextQty = (prev[itemId] ?? 0) - 1;
      if (nextQty <= 0) {
        const copy = { ...prev };
        delete copy[itemId];
        return copy;
      }
      return { ...prev, [itemId]: nextQty };
    });
  }

  const toggleGuestLang = () => {
    setLang((prev) => {
      const next: GuestLang = prev === "en" ? "hi" : "en";
      writeGuestLang(next);
      return next;
    });
  };

  if (staleSession) {
    return (
      <main className="min-h-screen bg-[#0A0A0A] text-white flex items-center justify-center p-6">
        <section
          data-testid="stale-session-view"
          className="w-full max-w-[400px] bg-[#121214] border border-[#222226] p-7"
        >
          <p className="font-mono-tabular text-[10px] font-bold uppercase tracking-[0.16em] text-[#D97706] mb-3">
            {initialData.hotel_name.toUpperCase()} · {tGuest(lang, "room.sessionEnded")}
          </p>
          <h1 className="text-[24px] font-extrabold tracking-[-0.025em] leading-[1.15] mb-3">
            {tGuest(lang, "room.staleTitleRoom", { room: initialData.room_label })}
          </h1>
          <p className="text-[14px] leading-[1.55] text-[#A1A1AA] mb-5">
            {tGuest(lang, "room.staleBody")}
          </p>
          <div className="border border-[#222226] bg-[#0A0A0A] p-3.5 mb-5">
            <p className="text-[12px] leading-[1.45] text-[#D4D4D8]">
              {tGuest(lang, "room.staleScanAgainHint")}
            </p>
          </div>
          {initialData.reception_phone ? (
            <a
              href={`tel:${initialData.reception_phone}`}
              className="inline-flex items-center justify-center w-full h-12 bg-white text-[#0A0A0A] font-mono-tabular text-[12px] font-bold uppercase tracking-[0.12em]"
            >
              {tGuest(lang, "room.callReception")} →
            </a>
          ) : null}
        </section>
      </main>
    );
  }

  const gateActionTitle =
    pendingAction?.kind === "wifi_unlock"
      ? tGuest(lang, "room.gateWifi", { room: initialData.room_label })
      : pendingAction?.kind === "waiter_call"
        ? tGuest(lang, "room.gateWaiter", { room: initialData.room_label })
        : tGuest(lang, "room.gateOrder", { room: initialData.room_label });

  return (
    <div className="min-h-screen bg-[#0A0A0A]">
      <div className="w-full max-w-[440px] min-h-screen mx-auto bg-white shadow-[0_0_0_1px_#222226]">
        {/* Pitch-Black Top Stage */}
        <header className="bg-[#0A0A0A] text-white px-4 pt-5 pb-4">
          <div className="flex items-start justify-between gap-2 mb-4">
            <div className="min-w-0 flex items-center gap-2.5">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="/sarai-logo.png"
                alt="Sarai Desk"
                className="w-7 h-7 shrink-0"
              />
              <div className="min-w-0">
                <p className="font-mono-tabular text-[10px] font-bold uppercase tracking-[0.16em] text-[#A1A1AA] mb-1">
                  {tGuest(lang, "room.headerEyebrow", { room: initialData.room_label })}
                </p>
                <h1 className="text-[24px] font-extrabold tracking-[-0.025em] leading-[1.1] truncate">
                  {initialData.hotel_name}
                </h1>
              </div>
            </div>
            <div className="shrink-0 flex items-center gap-1.5">
              <button
                type="button"
                onClick={toggleGuestLang}
                aria-label={tGuest(lang, "lang.a11y")}
                className="px-2 py-1 border border-[#3F3F46] bg-[#18181B] text-white font-mono-tabular text-[10px] font-bold"
              >
                {tGuest(lang, "lang.toggle")}
              </button>
              <span
                className={`px-2 py-1 border font-mono-tabular text-[9px] font-bold uppercase tracking-[0.12em] ${
                  acceptingLiveOrders
                    ? "border-[#16A34A] text-[#4ADE80] bg-[#052E16]"
                    : "border-[#D97706] text-[#FCD34D] bg-[#451A03]"
                }`}
              >
                {acceptingLiveOrders ? tGuest(lang, "room.liveOpen") : tGuest(lang, "room.nightLock")}
              </span>
            </div>
          </div>

          {/* 2-Column Utility Strip: Wi-Fi + Call Waiter */}
          <div className="grid grid-cols-2 gap-2.5">
            <div className="bg-[#121214] border border-[#222226] p-3 flex flex-col justify-between min-h-[104px]">
              <div>
                <p className="font-mono-tabular text-[10px] font-bold uppercase tracking-[0.14em] text-[#A1A1AA] mb-1">
                  {tGuest(lang, "room.wifiLabel")}
                </p>
                <p className="text-[12px] font-bold text-white truncate">
                  {initialData.wifi_ssid || tGuest(lang, "room.wifiAskReception")}
                </p>
              </div>

              {session?.wifiPassword ? (
                <div className="mt-2">
                  <p
                    data-testid="wifi-password-revealed"
                    className="font-mono-tabular text-[12px] font-bold text-[#4ADE80] break-all mb-1.5"
                  >
                    {session.wifiPassword}
                  </p>
                  <button
                    type="button"
                    onClick={handleCopyWifi}
                    className="w-full h-8 bg-white text-[#0A0A0A] font-mono-tabular text-[10px] font-bold uppercase tracking-[0.12em]"
                  >
                    {wifiCopied ? tGuest(lang, "room.wifiCopied") : tGuest(lang, "room.wifiCopy")}
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  data-testid="unlock-wifi-btn"
                  disabled={wifiBusy}
                  onClick={() => triggerWithIdentityGate({ kind: "wifi_unlock" })}
                  className="mt-2.5 w-full h-9 bg-white text-[#0A0A0A] font-mono-tabular text-[10px] font-bold uppercase tracking-[0.1em] disabled:opacity-60"
                >
                  {wifiBusy ? "..." : tGuest(lang, "room.wifiBtn")}
                </button>
              )}
              {wifiError ? (
                <p className="mt-1.5 text-[10px] text-[#FCA5A5]">{wifiError}</p>
              ) : null}
            </div>

            <div className="bg-[#121214] border border-[#222226] p-3 flex flex-col justify-between min-h-[104px]">
              <div>
                <p className="font-mono-tabular text-[10px] font-bold uppercase tracking-[0.14em] text-[#A1A1AA] mb-1">
                  {tGuest(lang, "room.frontDeskLabel")}
                </p>
                <p className="text-[12px] font-bold text-white">
                  {tGuest(lang, "room.needHelp")}
                </p>
              </div>
              <button
                type="button"
                data-testid="call-waiter-btn"
                onClick={() => {
                  setWaiterMessage(null);
                  setWaiterSheetOpen(true);
                }}
                className="mt-2.5 w-full h-9 bg-[#18181B] text-white border border-white font-mono-tabular text-[10px] font-bold uppercase tracking-[0.1em] hover:bg-white hover:text-[#0A0A0A] transition-colors"
              >
                {tGuest(lang, "room.callWaiter")} →
              </button>
            </div>
          </div>

          {/* Kitchen Busy Delay Banner (Blinkit/Swiggy style) */}
          {acceptingLiveOrders && kitchenDelayMinutes > 0 ? (
            <div
              data-testid="kitchen-busy-banner"
              className="mt-3 border border-[#D97706] bg-[#451A03] px-3.5 py-2.5"
            >
              <p className="font-mono-tabular text-[10px] font-bold uppercase tracking-[0.14em] text-[#FCD34D]">
                {tGuest(lang, "room.kitchenBusyHeading", { mins: kitchenDelayMinutes })}
              </p>
              <p className="text-[11px] text-[#FEF3C7] leading-[1.4] mt-0.5">
                {tGuest(lang, "room.kitchenBusySub", {
                  range: formatApproxEtaRange(basePrepMinutes + kitchenDelayMinutes),
                })}
              </p>
            </div>
          ) : null}

          {/* Night Lock Banner + Empty Morning Slot Fallback */}
          {!acceptingLiveOrders ? (
            <div
              data-testid="night-lock-banner"
              className="mt-3 border border-[#D97706] bg-[#451A03] p-3.5"
            >
              <p className="font-mono-tabular text-[10px] font-bold uppercase tracking-[0.14em] text-[#FCD34D] mb-1">
                {tGuest(lang, "room.nightClosedHeading")}
              </p>
              {initialData.morning_slots.length > 0 ? (
                <p className="text-[12px] text-[#FEF3C7] leading-[1.45] mb-2.5">
                  {tGuest(lang, "room.nightSlotSub", { cutoff: initialData.checkout_cutoff_time })}
                </p>
              ) : (
                <p
                  data-testid="empty-morning-slots-fallback"
                  className="text-[12px] text-[#FEF3C7] leading-[1.45] mb-2.5"
                >
                  {tGuest(lang, "room.nightEmptySlots", { cutoff: initialData.checkout_cutoff_time })}
                </p>
              )}
              {initialData.reception_phone ? (
                <a
                  href={`tel:${initialData.reception_phone}`}
                  data-testid="reception-call-link"
                  className="inline-flex items-center justify-center w-full h-10 bg-[#FCD34D] text-[#0A0A0A] font-mono-tabular text-[11px] font-bold uppercase tracking-[0.12em]"
                >
                  {tGuest(lang, "room.callReceptionPhone", { phone: initialData.reception_phone })}
                </a>
              ) : null}
            </div>
          ) : null}
        </header>

        {toast ? (
          <div className="bg-[#15803D] text-white px-4 py-2 font-mono-tabular text-[11px] font-bold uppercase tracking-[0.1em]">
            {toast}
          </div>
        ) : null}

        {/* Option 1: Live Front Desk Guest Alerts (Swap / Ready / Announcement) */}
        {guestAlerts.filter((a) => !a.guest_response).length > 0 ? (
          <div
            data-testid="guest-desk-alert-banner"
            className="bg-[#FFFBEB] border-b-2 border-[#D97706] px-4 py-3 space-y-2.5"
          >
            {guestAlerts
              .filter((a) => !a.guest_response)
              .slice(0, 2)
              .map((alert) => {
                const isSwap = alert.alert_kind === "item_swap_suggestion";
                const busy = respondingAlertId === alert.id;
                return (
                  <div key={alert.id} data-testid={`guest-alert-${alert.id}`}>
                    <p className="font-mono-tabular text-[9px] font-bold uppercase tracking-[0.14em] text-[#92400E] mb-0.5">
                      {tGuest(lang, "tracker.deskUpdateEyebrow")}
                    </p>
                    <p className="text-[13px] font-extrabold text-[#0D0D0D] leading-[1.25]">
                      {alert.title}
                    </p>
                    <p className="text-[12px] text-[#78350F] mt-0.5 leading-[1.35]">
                      {alert.message}
                    </p>
                    <div className="mt-2 flex gap-2">
                      {isSwap ? (
                        <>
                          <button
                            type="button"
                            disabled={busy}
                            data-testid={`alert-accept-${alert.id}`}
                            onClick={() =>
                              void handleRespondGuestAlert(alert.id, "accepted_swap")
                            }
                            className="h-8 px-3 bg-[#0A0A0A] text-white font-mono-tabular text-[10px] font-bold uppercase tracking-[0.1em] disabled:opacity-50"
                          >
                            {tGuest(lang, "tracker.alertAcceptSwap")}
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            data-testid={`alert-decline-${alert.id}`}
                            onClick={() =>
                              void handleRespondGuestAlert(alert.id, "declined_swap")
                            }
                            className="h-8 px-3 border border-[#0A0A0A] bg-white text-[#0A0A0A] font-mono-tabular text-[10px] font-bold uppercase tracking-[0.1em] disabled:opacity-50"
                          >
                            {tGuest(lang, "tracker.alertDeclineSwap")}
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          disabled={busy}
                          data-testid={`alert-ack-${alert.id}`}
                          onClick={() =>
                            void handleRespondGuestAlert(alert.id, "acknowledged")
                          }
                          className="h-8 px-3 bg-[#0A0A0A] text-white font-mono-tabular text-[10px] font-bold uppercase tracking-[0.1em] disabled:opacity-50"
                        >
                          {tGuest(lang, "tracker.alertGotIt")}
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
          </div>
        ) : null}

        {/* Sharp 0px Guest Navigation Tabs: MENU / ORDERS */}
        <nav
          aria-label="Guest desk sections"
          className="grid grid-cols-2 border-b border-[#0A0A0A] bg-white"
        >
          <button
            type="button"
            data-testid="guest-tab-menu"
            onClick={() => setActiveTab("menu")}
            className={`h-11 font-mono-tabular text-[11px] font-bold uppercase tracking-[0.14em] border-b-2 transition-colors ${
              activeTab === "menu"
                ? "bg-[#0A0A0A] text-white border-[#0A0A0A]"
                : "bg-white text-[#52525B] border-transparent"
            }`}
          >
            {tGuest(lang, "tab.menu")}
          </button>
          <button
            type="button"
            data-testid="guest-tab-orders"
            onClick={() => {
              setActiveTab("orders");
              void pollOrderStatuses(session?.trackedOrderIds ?? []);
            }}
            className={`h-11 font-mono-tabular text-[11px] font-bold uppercase tracking-[0.14em] border-b-2 flex items-center justify-center gap-1.5 transition-colors ${
              activeTab === "orders"
                ? "bg-[#0A0A0A] text-white border-[#0A0A0A]"
                : "bg-white text-[#52525B] border-transparent"
            }`}
          >
            <span>{tGuest(lang, "tab.orders")}</span>
            {trackedOrders.length > 0 ? (
              <span
                className={`px-1.5 py-0.5 text-[9px] font-bold ${
                  activeTab === "orders"
                    ? "bg-white text-[#0A0A0A]"
                    : "bg-[#0A0A0A] text-white"
                }`}
              >
                {trackedOrders.length}
              </span>
            ) : null}
          </button>
        </nav>

        {activeTab === "orders" ? (
          <GuestOrderTracker
            lang={lang}
            orders={trackedOrders}
            sponsor={sponsor}
            qrToken={initialData.qr_token}
            qrSessionVersion={initialData.qr_session_version}
            guestPhoneE164={session?.guestPhoneE164 ?? null}
            refreshing={refreshingOrders}
            nudgingOrderId={nudgingOrderId}
            nudgeFeedback={nudgeFeedback}
            contestingOrderId={contestingOrderId}
            contestFeedback={contestFeedback}
            nowMs={nowMs}
            onRefresh={() => {
              void pollOrderStatuses(session?.trackedOrderIds ?? []);
            }}
            onNudge={(orderId) => void handleNudgeOrder(orderId)}
            onContest={(orderId, reason) => void handleContestOrder(orderId, reason)}
            onBrowseMenu={() => setActiveTab("menu")}
          />
        ) : (
          <GuestMenuSection
            lang={lang}
            categories={initialData.categories}
            items={initialData.items}
            cart={cart}
            acceptingLiveOrders={acceptingLiveOrders}
            morningSlotsAvailable={initialData.morning_slots.length > 0}
            kitchenBoardMode={initialData.kitchen_board_mode ?? "full_menu"}
            kitchenAnnouncement={initialData.kitchen_announcement ?? null}
            vegOnly={vegOnly}
            onVegOnlyChange={setVegOnly}
            onAdd={handleAddCartItem}
            onRemove={handleRemoveCartItem}
          />
        )}

        <GuestCartDrawer
          lang={lang}
          categories={initialData.categories}
          allItems={initialData.items}
          kitchenLines={cartBuckets.kitchen}
          roomServiceLines={cartBuckets.roomService}
          totalCount={cartBuckets.totalCount}
          totalAmount={cartBuckets.totalAmount}
          acceptingLiveOrders={acceptingLiveOrders}
          morningSlots={initialData.morning_slots}
          receptionPhone={initialData.reception_phone}
          diningHallPolicy={initialData.dining_hall_policy ?? "none"}
          roomServiceTrayFee={initialData.room_service_tray_fee ?? 0}
          vegOnly={vegOnly}
          submitting={orderBusy}
          error={orderError}
          onAdd={handleAddCartItem}
          onRemove={handleRemoveCartItem}
          onSubmitOrder={(opts) =>
            triggerWithIdentityGate({
              kind: "submit_order",
              note: opts.note,
              scheduledSlot: opts.scheduledSlot,
              diningMode: opts.diningMode,
              dineInArrivalMinutes: opts.dineInArrivalMinutes,
            })
          }
        />

        {/* Quick Call Waiter Sheet */}
        {waiterSheetOpen ? (
          <div
            className="fixed inset-0 z-50 bg-black/75 flex items-end justify-center"
            role="dialog"
            aria-modal="true"
            aria-label="Call Waiter"
            onClick={() => !waiterBusy && setWaiterSheetOpen(false)}
          >
            <div
              className="w-full max-w-[440px] bg-white text-[#0D0D0D] border-t-2 border-[#0A0A0A] p-5"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-start justify-between gap-2 mb-3">
                <div>
                  <p className="font-mono-tabular text-[10px] font-bold uppercase tracking-[0.16em] text-[#52525B]">
                    {tGuest(lang, "room.waiterEyebrow", { room: initialData.room_label })}
                  </p>
                  <h2 className="text-[20px] font-extrabold tracking-[-0.025em]">
                    {tGuest(lang, "room.waiterTitle")}
                  </h2>
                </div>
                <button
                  type="button"
                  disabled={waiterBusy}
                  onClick={() => setWaiterSheetOpen(false)}
                  className="h-9 px-3 border border-[#EBEBEB] font-mono-tabular text-[11px] font-bold uppercase text-[#52525B]"
                >
                  {tGuest(lang, "room.close")}
                </button>
              </div>

              <div className="grid grid-cols-2 gap-2 mb-3">
                {WAITER_QUICK_NOTES.map((quick) => (
                  <button
                    key={quick}
                    type="button"
                    disabled={waiterBusy}
                    onClick={() => setWaiterNote(quick)}
                    className={`h-10 px-2 border text-[12px] font-semibold ${
                      waiterNote === quick
                        ? "bg-[#0A0A0A] text-white border-[#0A0A0A]"
                        : "bg-white text-[#0D0D0D] border-[#D4D4D8]"
                    }`}
                  >
                    {quick}
                  </button>
                ))}
              </div>

              <input
                type="text"
                maxLength={140}
                value={waiterNote}
                onChange={(e) => setWaiterNote(e.target.value)}
                placeholder={tGuest(lang, "room.waiterPlaceholder")}
                className="w-full h-11 px-3 border border-[#0D0D0D] bg-white text-[#0D0D0D] text-[13px] mb-3 focus:outline-none"
              />

              {waiterMessage ? (
                <p className="mb-3 border border-[#B91C1C] bg-[#FEF2F2] text-[#991B1B] px-3 py-2 text-[12px]">
                  {waiterMessage}
                </p>
              ) : null}

              <button
                type="button"
                data-testid="confirm-waiter-call-btn"
                disabled={waiterBusy}
                onClick={() => {
                  setWaiterSheetOpen(false);
                  triggerWithIdentityGate({
                    kind: "waiter_call",
                    note: waiterNote,
                  });
                }}
                className="w-full h-12 bg-[#0A0A0A] text-white font-mono-tabular text-[12px] font-bold uppercase tracking-[0.14em] disabled:opacity-60"
              >
                {waiterBusy ? tGuest(lang, "room.waiterSending") : tGuest(lang, "room.waiterSend")}
              </button>
            </div>
          </div>
        ) : null}

        <GuestIdentityGateModal
          lang={lang}
          open={pendingAction !== null}
          actionTitle={gateActionTitle}
          roomLabel={initialData.room_label}
          hotelName={initialData.hotel_name}
          submitting={gateBusy}
          error={gateError}
          onCancel={() => {
            if (!gateBusy) {
              setPendingAction(null);
              setGateError(null);
            }
          }}
          onSubmit={(val) => void handleGateSubmit(val)}
        />
      </div>
    </div>
  );
}
