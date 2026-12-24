"use client";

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
  refreshing: boolean;
  nudgingOrderId: string | null;
  nudgeFeedback: Record<string, string>;
  nowMs: number;
  onRefresh: () => void;
  onNudge: (orderId: string) => void;
  onBrowseMenu?: () => void;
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
  refreshing,
  nudgingOrderId,
  nudgeFeedback,
  nowMs,
  onRefresh,
  onNudge,
  onBrowseMenu,
}: GuestOrderTrackerProps) {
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
                </div>
                <span className="font-mono-tabular text-[11px] font-bold text-[#0D0D0D]">
                  {order.total_amount > 0 ? formatInr(order.total_amount) : "FREE"}
                </span>
              </div>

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
            </article>
          );
        })}
      </div>

      <PostOrderAdSlot sponsor={sponsor} qrToken={qrToken} />
    </section>
  );
}
