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
  contestingOrderId?: string | null;
  contestFeedback?: Record<string, string>;
  nowMs: number;
  onRefresh: () => void;
  onNudge: (orderId: string) => void;
  onContest?: (orderId: string, reason: string) => void;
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
  contestingOrderId = null,
  contestFeedback = {},
  nowMs,
  onRefresh,
  onNudge,
  onContest,
  onBrowseMenu,
}: GuestOrderTrackerProps) {
  const [openContestId, setOpenContestId] = useState<string | null>(null);
  const [contestDraft, setContestDraft] = useState("");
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
        className="bg-white px-4 py-14 text-center pb-28"
      >
        <p className="font-mono-tabular text-[11px] font-bold uppercase tracking-[0.16em] text-[#52525B] mb-1.5">
          {tGuest(lang, "tracker.emptyTitle")}
        </p>
        <p className="text-[13px] text-[#71717A] leading-[1.45] max-w-[290px] mx-auto mb-5">
          {tGuest(lang, "tracker.emptySub")}
        </p>
        {onBrowseMenu ? (
          <button
            type="button"
            onClick={onBrowseMenu}
            className="h-10 px-5 bg-[#0A0A0A] text-white font-mono-tabular text-[11px] font-bold uppercase tracking-[0.12em]"
          >
            {tGuest(lang, "tracker.browseMenu")}
          </button>
        ) : null}
        <PostOrderAdSlot sponsor={sponsor} qrToken={qrToken} />
      </section>
    );
  }

  return (
    <section
      data-testid="guest-order-tracker"
      className="bg-white border-b-8 border-[#F4F4F5] px-4 py-4"
    >
      <div className="flex items-center justify-between mb-3">
        <div>
          <p className="font-mono-tabular text-[10px] font-bold uppercase tracking-[0.16em] text-[#52525B]">
            {tGuest(lang, "tracker.eyebrow")}
          </p>
          <h2 className="text-[17px] font-extrabold tracking-[-0.02em] text-[#0D0D0D]">
            {tGuest(lang, "tracker.title", { count: orders.length })}
          </h2>
        </div>
        <button
          type="button"
          onClick={onRefresh}
          disabled={refreshing}
          className="h-9 px-3 border border-[#0D0D0D] bg-white text-[#0D0D0D] font-mono-tabular text-[10px] font-bold uppercase tracking-[0.12em] disabled:opacity-50"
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
            className="w-full h-10 bg-[#0A0A0A] text-white border border-[#0A0A0A] font-mono-tabular text-[10px] font-bold uppercase tracking-[0.12em]"
          >
            {tGuest(lang, "tracker.pushEnableBtn")}
          </button>
        ) : pushState === "enabling" ? (
          <div className="w-full h-10 bg-[#F4F4F5] text-[#52525B] border border-[#D4D4D8] flex items-center justify-center font-mono-tabular text-[10px] font-bold uppercase tracking-[0.12em]">
            {tGuest(lang, "tracker.pushEnabling")}
          </div>
        ) : pushState === "enabled" ? (
          <div className="w-full h-8 bg-[#F0FDF4] text-[#15803D] border border-[#86EFAC] flex items-center justify-center font-mono-tabular text-[9px] font-bold uppercase tracking-[0.12em]">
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
              className="border border-[#0D0D0D] bg-white p-3.5"
            >
              <div className="flex items-start justify-between gap-2 mb-2">
                <div>
                  <span className="inline-block font-mono-tabular text-[10px] font-bold uppercase tracking-[0.12em] px-1.5 py-0.5 bg-[#0A0A0A] text-white">
                    {formatKindLabel(lang, order)}
                  </span>
                  {order.source === "staff_manual" ? (
                    <span className="ml-1.5 inline-block font-mono-tabular text-[9px] font-bold uppercase tracking-[0.08em] px-1.5 py-0.5 bg-[#F4F4F5] text-[#0D0D0D] border border-[#0D0D0D]">
                      {tGuest(lang, "tracker.addedByDesk")}
                    </span>
                  ) : null}
                  {order.delivery_mode === "morning_scheduled" && order.scheduled_slot ? (
                    <span className="ml-1.5 inline-block font-mono-tabular text-[10px] font-bold uppercase tracking-[0.08em] px-1.5 py-0.5 bg-[#FEF3C7] text-[#92400E] border border-[#D97706]">
                      {formatMorningSlotLabel(order.scheduled_slot)}
                    </span>
                  ) : null}
                  {order.is_held && showLiveActive ? (
                    <span className="ml-1.5 inline-block font-mono-tabular text-[9px] font-bold uppercase tracking-[0.08em] px-1.5 py-0.5 bg-[#FEF3C7] text-[#92400E] border border-[#D97706]">
                      {tGuest(lang, "tracker.queuedBusy")}
                    </span>
                  ) : null}
                  {order.dining_mode === "dine_in" ? (
                    <span
                      data-testid={`order-dine-in-badge-${order.id}`}
                      className="ml-1.5 inline-block font-mono-tabular text-[9px] font-bold uppercase tracking-[0.08em] px-1.5 py-0.5 bg-[#DCFCE7] text-[#166534] border border-[#16A34A]"
                    >
                      {typeof order.dine_in_arrival_minutes === "number"
                        ? tGuest(lang, "tracker.dineInBadge", {
                            mins: order.dine_in_arrival_minutes,
                          })
                        : tGuest(lang, "tracker.dineInNoMin")}
                    </span>
                  ) : null}
                </div>
                <span className="font-mono-tabular text-[11px] font-bold text-[#0D0D0D]">
                  {order.total_amount > 0 ? formatInr(order.total_amount) : "FREE"}
                </span>
              </div>

              {(order.tray_fee_amount ?? 0) > 0 ? (
                <p className="text-[10px] font-semibold text-[#92400E] mb-1.5">
                  {tGuest(lang, "tracker.trayFeeNote", { fee: order.tray_fee_amount! })}
                </p>
              ) : null}

              {showEta && etaMins != null ? (
                <div className="mb-2 border border-[#D97706] bg-[#FFFBEB] px-2.5 py-1.5">
                  <p className="font-mono-tabular text-[10px] font-bold uppercase tracking-[0.1em] text-[#92400E]">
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
                <ul className="text-[13px] text-[#0D0D0D] space-y-0.5 mb-2">
                  {order.items.map((item, idx) => (
                    <li key={`${order.id}-item-${idx}`} className="flex justify-between gap-2">
                      <span>
                        <span className="font-mono-tabular font-bold">{item.quantity}x</span>{" "}
                        {item.name}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : null}

              {removedItems.length > 0 ? (
                <div className="mb-2 border border-[#FECACA] bg-[#FEF2F2] px-2.5 py-1.5">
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
                <p className="text-[11px] text-[#52525B] mb-2">
                  {tGuest(lang, "tracker.notePrefix")}{order.note}
                </p>
              ) : null}

              {order.status === "cancelled" ? (
                <p className="font-mono-tabular text-[11px] font-bold uppercase text-[#991B1B] border-t border-[#EBEBEB] pt-2">
                  {tGuest(lang, "tracker.cancelled")}
                </p>
              ) : (
                <div className="border-t border-[#EBEBEB] pt-2.5">
                  <div className="grid grid-cols-3 gap-1">
                    {STEPS.map((step, idx) => {
                      const active = idx <= stepIdx;
                      return (
                        <div key={step.key}>
                          <div
                            className={`h-1.5 mb-1 ${
                              active ? "bg-[#0A0A0A]" : "bg-[#E4E4E7]"
                            }`}
                          />
                          <p
                            className={`font-mono-tabular text-[9px] font-bold uppercase tracking-[0.1em] ${
                              active ? "text-[#0D0D0D]" : "text-[#A1A1AA]"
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

              <div className="mt-2.5 flex items-center justify-between gap-2 text-[10px] font-mono-tabular text-[#52525B]">
                <span>
                  {countdown.elapsedMinutes === 0
                    ? tGuest(lang, "tracker.justNow")
                    : tGuest(lang, "tracker.minsAgo", { count: countdown.elapsedMinutes })}
                  {order.nudge_count > 0
                    ? tGuest(lang, "tracker.nudged", { count: order.nudge_count })
                    : ""}
                </span>

                {order.status === "ready" ? (
                  <span className="font-bold text-[#15803D] uppercase">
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
                      className="w-full h-10 bg-[#92400E] text-white font-mono-tabular text-[11px] font-bold uppercase tracking-[0.12em] disabled:opacity-60"
                    >
                      {nudgingOrderId === order.id
                        ? tGuest(lang, "tracker.nudging")
                        : tGuest(lang, "tracker.nudgeBtn")}
                    </button>
                  ) : (
                    <p className="font-mono-tabular text-[10px] text-[#71717A] uppercase tracking-[0.08em]">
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

              {/* Contest / Dispute state or expandable form */}
              {order.contest_status === "contested" ? (
                <div className="mt-2.5 border border-[#B91C1C] bg-[#FEF2F2] px-2.5 py-2">
                  <p className="font-mono-tabular text-[10px] font-bold uppercase text-[#991B1B]">
                    {tGuest(lang, "tracker.contestedBadge")}
                  </p>
                  {order.contest_reason ? (
                    <p className="text-[11px] text-[#7F1D1D] mt-0.5">
                      {order.contest_reason}
                    </p>
                  ) : null}
                </div>
              ) : order.contest_status === "resolved_cancelled" ? (
                <p className="mt-2.5 font-mono-tabular text-[10px] font-bold uppercase text-[#15803D] border border-[#15803D] bg-[#F0FDF4] px-2.5 py-1.5">
                  {tGuest(lang, "tracker.resolvedCancelled")}
                  {order.contest_resolution_note ? ` · ${order.contest_resolution_note}` : ""}
                </p>
              ) : order.contest_status === "resolved_kept" ? (
                <p className="mt-2.5 font-mono-tabular text-[10px] font-bold uppercase text-[#52525B] border border-[#D4D4D8] bg-[#F4F4F5] px-2.5 py-1.5">
                  {tGuest(lang, "tracker.resolvedKept")}
                  {order.contest_resolution_note ? ` · ${order.contest_resolution_note}` : ""}
                </p>
              ) : onContest && order.status !== "cancelled" && order.total_amount > 0 ? (
                <div className="mt-2.5 pt-2 border-t border-[#EBEBEB]">
                  {openContestId === order.id ? (
                    <div className="space-y-2">
                      <p className="font-mono-tabular text-[10px] font-bold uppercase tracking-[0.08em] text-[#0D0D0D]">
                        {tGuest(lang, "tracker.contestTitle")}
                      </p>
                      <div className="flex flex-wrap gap-1.5">
                        {(
                          [
                            tGuest(lang, "tracker.contestQuick1"),
                            tGuest(lang, "tracker.contestQuick2"),
                            tGuest(lang, "tracker.contestQuick3"),
                          ] as const
                        ).map((q) => (
                          <button
                            key={q}
                            type="button"
                            onClick={() => setContestDraft(q)}
                            className={`px-2 py-1 border text-[10px] font-semibold ${
                              contestDraft === q
                                ? "bg-[#0A0A0A] text-white border-[#0A0A0A]"
                                : "bg-white text-[#0D0D0D] border-[#D4D4D8]"
                            }`}
                          >
                            {q}
                          </button>
                        ))}
                      </div>
                      <input
                        type="text"
                        maxLength={240}
                        value={contestDraft}
                        onChange={(e) => setContestDraft(e.target.value)}
                        placeholder={tGuest(lang, "tracker.contestPlaceholder")}
                        className="w-full h-9 px-2.5 border border-[#0D0D0D] text-[12px] text-[#0D0D0D] focus:outline-none"
                      />
                      <div className="flex gap-2">
                        <button
                          type="button"
                          disabled={contestingOrderId === order.id || contestDraft.trim().length < 2}
                          onClick={() => {
                            onContest(order.id, contestDraft.trim());
                            setOpenContestId(null);
                            setContestDraft("");
                          }}
                          className="flex-1 h-9 bg-[#991B1B] text-white font-mono-tabular text-[10px] font-bold uppercase tracking-[0.08em] disabled:opacity-50"
                        >
                          {contestingOrderId === order.id
                            ? tGuest(lang, "tracker.contestSending")
                            : tGuest(lang, "tracker.contestSend")}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setOpenContestId(null);
                            setContestDraft("");
                          }}
                          className="h-9 px-3 border border-[#D4D4D8] text-[10px] font-mono-tabular font-bold uppercase text-[#52525B]"
                        >
                          {tGuest(lang, "room.cancel")}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button
                      type="button"
                      data-testid={`contest-btn-${order.id}`}
                      onClick={() => {
                        setOpenContestId(order.id);
                        setContestDraft("");
                      }}
                      className="font-mono-tabular text-[10px] font-bold uppercase tracking-[0.08em] text-[#991B1B] underline underline-offset-2"
                    >
                      {tGuest(lang, "tracker.contestBtn")}
                    </button>
                  )}
                  {contestFeedback[order.id] ? (
                    <p className="mt-1 text-[11px] font-semibold text-[#92400E]">
                      {contestFeedback[order.id]}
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
