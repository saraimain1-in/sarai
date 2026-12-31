"use client";

import { useEffect, useState } from "react";
import { tGuest, type GuestLang } from "@/lib/guest-i18n";
import {
  computeNudgeCountdown,
  formatApproxEtaRange,
  formatInr,
  formatMorningSlotLabel,
  type GuestOrderStatusItemDto,
  type GuestPostOrderSponsorDto,
} from "@/lib/guest-session";
import { PostOrderAdSlot } from "./PostOrderAdSlot";

interface GuestOrderTrackerProps {
  lang?: GuestLang;
  orders: GuestOrderStatusItemDto[];
  sponsor: GuestPostOrderSponsorDto | null;
  qrToken?: string;
  qrSessionVersion?: number;
  guestPhoneE164?: string | null;
  refreshing: boolean;
  nudgingOrderId: string | null;
  nudgeFeedback: Record<string, string>;
  nowMs: number;
  onRefresh: () => void;
  onNudge: (orderId: string) => void;
  onBrowseMenu?: () => void;
}

function urlBase64ToUint8Array(base64String: string): ArrayBuffer {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const rawData = window.atob(base64);
  const bytes = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; i += 1) {
    bytes[i] = rawData.charCodeAt(i);
  }
  return bytes.buffer;
}

function encodeBufferBase64(buf: ArrayBuffer | null): string {
  if (!buf) return "";
  const bytes = new Uint8Array(buf);
  let binary = "";
  for (let i = 0; i < bytes.byteLength; i += 1) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return window.btoa(binary);
}

const STEPS = [
  { key: "sent", labelKey: "tracker.sent" },
  { key: "preparing", labelKey: "tracker.preparing" },
  { key: "delivered", labelKey: "tracker.delivered" },
] as const;

function getStepIndex(status: GuestOrderStatusItemDto["status"]): number {
  if (status === "delivered") return 2;
  if (status === "preparing" || status === "ready") return 1;
  return 0;
}

function formatKindLabel(lang: GuestLang, order: GuestOrderStatusItemDto): string {
  if (order.request_kind === "waiter_call") return tGuest(lang, "tracker.waiterCall");
  if (order.department === "room_service") return tGuest(lang, "tracker.roomService");
  if (order.delivery_mode === "morning_scheduled") return tGuest(lang, "tracker.morningPreorder");
  return tGuest(lang, "tracker.kitchenOrder");
}

export function GuestOrderTracker({
  lang = "en",
  orders,
  sponsor,
  qrToken,
  qrSessionVersion,
  guestPhoneE164 = null,
  refreshing,
  nudgingOrderId,
  nudgeFeedback,
  nowMs,
  onRefresh,
  onNudge,
  onBrowseMenu,
}: GuestOrderTrackerProps) {
  const [pushState, setPushState] = useState<
    "unsupported" | "prompt" | "enabling" | "enabled" | "denied"
  >("unsupported");

  // Lazy client-only capability check (zero SSR mismatch, zero initial bundle cost)
  useEffect(() => {
    if (
      typeof window === "undefined" ||
      !("Notification" in window) ||
      !("serviceWorker" in navigator) ||
      !("PushManager" in window)
    ) {
      setPushState("unsupported");
      return;
    }
    if (Notification.permission === "granted") {
      setPushState("enabled");
    } else if (Notification.permission === "denied") {
      setPushState("denied");
    } else {
      setPushState("prompt");
    }
  }, []);

  async function handleEnablePush() {
    if (!qrToken || !qrSessionVersion || pushState !== "prompt") return;
    setPushState("enabling");
    try {
      const perm = await Notification.requestPermission();
      if (perm !== "granted") {
        setPushState("denied");
        return;
      }
      const reg = await navigator.serviceWorker.register("/sarai-guest-sw.js");
      await navigator.serviceWorker.ready;
      const vapidKey = process.env.NEXT_PUBLIC_WEB_PUSH_VAPID_PUBLIC_KEY?.trim();
      if (vapidKey) {
        let sub = await reg.pushManager.getSubscription();
        if (!sub) {
          sub = await reg.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: urlBase64ToUint8Array(vapidKey),
          });
        }
        const p256dh = encodeBufferBase64(sub.getKey("p256dh"));
        const authSecret = encodeBufferBase64(sub.getKey("auth"));
        if (sub.endpoint && p256dh && authSecret) {
          await fetch("/api/qr/push-subscribe", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              qr_token: qrToken,
              qr_session_version: qrSessionVersion,
              endpoint: sub.endpoint,
              p256dh,
              auth_secret: authSecret,
              guest_phone_e164: guestPhoneE164 ?? undefined,
              user_agent: navigator.userAgent.slice(0, 280),
            }),
          });
        }
      }
      setPushState("enabled");
    } catch {
      setPushState("prompt");
    }
  }
  if (orders.length === 0) {
    return (
      <section
        data-testid="guest-order-tracker-empty"
        className="bg-[#F4F6F9] px-4 py-8 pb-28"
      >
        <div className="bg-white border border-[#E2E8F0] rounded-2xl p-8 text-center shadow-sm">
          <p className="text-[14px] font-bold text-[#0F172A] mb-1.5">
            {tGuest(lang, "tracker.emptyTitle")}
          </p>
          <p className="text-[13px] text-[#64748B] leading-[1.45] max-w-[290px] mx-auto mb-5">
            {tGuest(lang, "tracker.emptySub")}
          </p>
          {onBrowseMenu ? (
            <button
              type="button"
              onClick={onBrowseMenu}
              className="h-10 px-5 rounded-xl bg-[#007BFF] text-white text-[13px] font-bold"
            >
              {tGuest(lang, "tracker.browseMenu")}
            </button>
          ) : null}
        </div>
        <PostOrderAdSlot sponsor={sponsor} qrToken={qrToken} />
      </section>
    );
  }

  return (
    <section
      data-testid="guest-order-tracker"
      className="bg-[#F4F6F9] px-4 py-4 pb-24"
    >
      <div className="flex items-center justify-between mb-3">
        <div>
          <p className="text-[11px] font-bold text-[#007BFF]">
            {tGuest(lang, "tracker.eyebrow")}
          </p>
          <h2 className="text-[17px] font-extrabold tracking-[-0.02em] text-[#0F172A]">
            {tGuest(lang, "tracker.title", { count: orders.length })}
          </h2>
        </div>
        <button
          type="button"
          onClick={onRefresh}
          disabled={refreshing}
          className="h-9 px-3.5 rounded-xl border border-[#E2E8F0] bg-white text-[#0F172A] text-[12px] font-bold disabled:opacity-50 shadow-sm"
        >
          {refreshing ? tGuest(lang, "tracker.syncing") : tGuest(lang, "tracker.refresh")}
        </button>
      </div>

      <div className="space-y-3">
        {/* Option 2: Lazy Post-Order Android Web Push Opt-In */}
        {pushState === "prompt" && qrToken && qrSessionVersion ? (
          <button
            type="button"
            data-testid="enable-push-alerts-btn"
            onClick={() => void handleEnablePush()}
            className="w-full h-10 rounded-xl bg-[#E0F2FE] text-[#007BFF] border border-[#BAE6FD] text-[12px] font-bold"
          >
            {tGuest(lang, "tracker.pushEnableBtn")}
          </button>
        ) : pushState === "enabling" ? (
          <div className="w-full h-10 rounded-xl bg-[#F1F5F9] text-[#64748B] border border-[#E2E8F0] flex items-center justify-center text-[12px] font-bold">
            {tGuest(lang, "tracker.pushEnabling")}
          </div>
        ) : pushState === "enabled" ? (
          <div className="w-full h-9 rounded-xl bg-[#DCFCE7] text-[#15803D] border border-[#86EFAC] flex items-center justify-center text-[11px] font-bold">
            {tGuest(lang, "tracker.pushEnabled")}
          </div>
        ) : null}

        {orders.map((order) => {
          const stepIdx = getStepIndex(order.status);
          const etaMins = order.eta_minutes ?? null;
          const countdown = computeNudgeCountdown(
            order.created_at,
            order.last_nudged_at,
            nowMs,
            etaMins,
          );
          const showLiveActive =
            order.delivery_mode === "live" &&
            (order.status === "new" || order.status === "preparing");
          const showEta = showLiveActive && etaMins != null;
          const showNudgeSection = showLiveActive;
          const removedItems = order.removed_items ?? [];
          const canTriggerNudge = order.can_nudge && nudgingOrderId !== order.id;

          return (
            <article
              key={order.id}
              data-testid={`tracked-order-${order.id}`}
              className="border border-[#E2E8F0] rounded-2xl bg-white p-4 shadow-sm"
            >
              <div className="flex items-start justify-between gap-2 mb-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="inline-block text-[10px] font-bold px-2.5 py-0.5 rounded-full bg-[#E0F2FE] text-[#007BFF]">
                    {formatKindLabel(lang, order)}
                  </span>
                  {order.source === "staff_manual" ? (
                    <span className="inline-block text-[10px] font-bold px-2 py-0.5 rounded-full bg-[#F1F5F9] text-[#334155]">
                      {tGuest(lang, "tracker.addedByDesk")}
                    </span>
                  ) : null}
                  {order.delivery_mode === "morning_scheduled" && order.scheduled_slot ? (
                    <span className="inline-block text-[10px] font-bold px-2 py-0.5 rounded-full bg-[#FEF3C7] text-[#92400E]">
                      {formatMorningSlotLabel(order.scheduled_slot)}
                    </span>
                  ) : null}
                  {order.is_held && showLiveActive ? (
                    <span className="inline-block text-[10px] font-bold px-2 py-0.5 rounded-full bg-[#FEF3C7] text-[#92400E]">
                      {tGuest(lang, "tracker.queuedBusy")}
                    </span>
                  ) : null}
                  {order.dining_mode === "dine_in" ? (
                    <span
                      data-testid={`order-dine-in-badge-${order.id}`}
                      className="inline-block text-[10px] font-bold px-2 py-0.5 rounded-full bg-[#DCFCE7] text-[#15803D]"
                    >
                      {typeof order.dine_in_arrival_minutes === "number"
                        ? tGuest(lang, "tracker.dineInBadge", {
                            mins: order.dine_in_arrival_minutes,
                          })
                        : tGuest(lang, "tracker.dineInNoMin")}
                    </span>
                  ) : null}
                </div>
                <span className="font-mono-tabular text-[13px] font-bold text-[#0F172A] shrink-0">
                  {order.total_amount > 0 ? formatInr(order.total_amount) : "FREE"}
                </span>
              </div>

              {(order.tray_fee_amount ?? 0) > 0 ? (
                <p className="text-[11px] font-semibold text-[#92400E] mb-1.5">
                  {tGuest(lang, "tracker.trayFeeNote", { fee: order.tray_fee_amount! })}
                </p>
              ) : null}

              {showEta && etaMins != null ? (
                <div className="mb-2.5 border border-[#FDE68A] bg-[#FFFBEB] rounded-xl px-3 py-2">
                  <p className="text-[11px] font-bold text-[#92400E]">
                    {tGuest(lang, "tracker.approxEta", {
                      range: formatApproxEtaRange(etaMins),
                    })}
                  </p>
                  <p className="text-[10px] text-[#78350F] mt-0.5">
                    {tGuest(lang, "tracker.etaDisclaimer")}
                  </p>
                </div>
              ) : null}

              {order.items.length > 0 ? (
                <ul className="text-[13px] text-[#0F172A] space-y-0.5 mb-2">
                  {order.items.map((item, idx) => (
                    <li key={`${order.id}-item-${idx}`} className="flex justify-between gap-2">
                      <span>
                        <span className="font-mono-tabular font-bold text-[#007BFF]">{item.quantity}x</span>{" "}
                        {item.name}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : null}

              {removedItems.length > 0 ? (
                <div className="mb-2 border border-[#FECACA] bg-[#FEF2F2] rounded-xl px-3 py-2">
                  {removedItems.map((rm, rIdx) => (
                    <p
                      key={`${order.id}-rm-${rIdx}`}
                      className="text-[11px] text-[#991B1B] line-through"
                    >
                      {tGuest(lang, "tracker.removedPrefix")}
                      {rm.quantity}x {rm.name}
                    </p>
                  ))}
                  <p className="text-[10px] font-semibold text-[#92400E] mt-0.5">
                    {tGuest(lang, "tracker.removedNote", {
                      reason: removedItems[0]?.reason ?? "Out of stock",
                    })}
                  </p>
                </div>
              ) : null}

              {order.note ? (
                <p className="text-[11px] text-[#64748B] mb-2">
                  {tGuest(lang, "tracker.notePrefix")}{order.note}
                </p>
              ) : null}

              {order.status === "cancelled" ? (
                <p className="text-[12px] font-bold text-[#DC2626] border-t border-[#E2E8F0] pt-2">
                  {tGuest(lang, "tracker.cancelled")}
                </p>
              ) : (
                <div className="border-t border-[#E2E8F0] pt-2.5">
                  <div className="grid grid-cols-3 gap-1.5">
                    {STEPS.map((step, idx) => {
                      const active = idx <= stepIdx;
                      return (
                        <div key={step.key}>
                          <div
                            className={`h-1.5 rounded-full mb-1 ${
                              active ? "bg-[#007BFF]" : "bg-[#E2E8F0]"
                            }`}
                          />
                          <p
                            className={`text-[10px] font-bold ${
                              active ? "text-[#0F172A]" : "text-[#94A3B8]"
                            }`}
                          >
                            {tGuest(lang, step.labelKey)}
                          </p>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="mt-2.5 flex items-center justify-between gap-2 text-[11px] text-[#64748B]">
                <span>
                  {countdown.elapsedMinutes === 0
                    ? tGuest(lang, "tracker.justNow")
                    : tGuest(lang, "tracker.minsAgo", { count: countdown.elapsedMinutes })}
                  {order.nudge_count > 0
                    ? tGuest(lang, "tracker.nudged", { count: order.nudge_count })
                    : ""}
                </span>

                {order.status === "ready" ? (
                  <span className="font-bold text-[#15803D]">
                    {tGuest(lang, "tracker.onTheWay")}
                  </span>
                ) : null}
              </div>

              {showNudgeSection ? (
                <div className="mt-2.5">
                  {order.can_nudge ? (
                    <button
                      type="button"
                      data-testid={`nudge-btn-${order.id}`}
                      onClick={() => onNudge(order.id)}
                      disabled={!canTriggerNudge}
                      className="w-full h-10 rounded-xl bg-[#D97706] text-white text-[12px] font-bold disabled:opacity-60"
                    >
                      {nudgingOrderId === order.id
                        ? tGuest(lang, "tracker.nudging")
                        : tGuest(lang, "tracker.nudgeBtn")}
                    </button>
                  ) : (
                    <p className="text-[11px] text-[#64748B]">
                      {countdown.inCooldown
                        ? tGuest(lang, "tracker.nudgeRetry", { count: countdown.minutesUntilNextNudge })
                        : tGuest(lang, "tracker.nudgeUnlocks", { count: Math.max(1, countdown.minutesUntilEligible) })}
                    </p>
                  )}
                  {nudgeFeedback[order.id] ? (
                    <p className="mt-1.5 text-[11px] font-semibold text-[#15803D]">
                      {nudgeFeedback[order.id]}
                    </p>
                  ) : null}
                </div>
              ) : null}
            </article>
          );
        })}
      </div>

      <PostOrderAdSlot sponsor={sponsor} qrToken={qrToken} />
    </section>
  );
}
