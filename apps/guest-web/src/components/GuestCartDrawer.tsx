"use client";

import { useState } from "react";
import { tGuest, type GuestLang } from "@/lib/guest-i18n";
import {
  GUEST_CUSTOMIZATION_CHIPS,
  formatInr,
  formatMorningSlotLabel,
  formatOrderNote,
  type CartLine,
} from "@/lib/guest-session";

interface GuestCartDrawerProps {
  lang?: GuestLang;
  kitchenLines: CartLine[];
  roomServiceLines: CartLine[];
  totalCount: number;
  totalAmount: number;
  acceptingLiveOrders: boolean;
  morningSlots: string[];
  receptionPhone: string | null;
  submitting: boolean;
  error: string | null;
  onAdd: (itemId: string) => void;
  onRemove: (itemId: string) => void;
  onSubmitOrder: (payload: {
    note?: string;
    scheduledSlot?: string;
  }) => void;
}

export function GuestCartDrawer({
  lang = "en",
  kitchenLines,
  roomServiceLines,
  totalCount,
  totalAmount,
  acceptingLiveOrders,
  morningSlots,
  receptionPhone,
  submitting,
  error,
  onAdd,
  onRemove,
  onSubmitOrder,
}: GuestCartDrawerProps) {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [selectedChips, setSelectedChips] = useState<string[]>([]);
  const [freeNote, setFreeNote] = useState("");
  const [selectedSlot, setSelectedSlot] = useState<string>(morningSlots[0] ?? "");

  if (totalCount === 0) return null;

  const needsSlot = !acceptingLiveOrders && kitchenLines.length > 0;
  const noSlotsAvailable = needsSlot && morningSlots.length === 0;
  const activeSlot =
    selectedSlot && morningSlots.includes(selectedSlot)
      ? selectedSlot
      : (morningSlots[0] ?? "");

  function toggleChip(chip: string) {
    setSelectedChips((prev) =>
      prev.includes(chip) ? prev.filter((c) => c !== chip) : [...prev, chip],
    );
  }

  function handlePlaceOrder() {
    if (submitting || noSlotsAvailable) return;
    const note = formatOrderNote(selectedChips, freeNote);
    onSubmitOrder({
      note,
      scheduledSlot: needsSlot ? activeSlot : undefined,
    });
  }

  return (
    <>
      {/* Sticky Pitch-Black Cart Bar */}
      <div className="fixed bottom-0 left-1/2 -translate-x-1/2 w-full max-w-[440px] z-40 px-3 pb-3">
        <button
          type="button"
          data-testid="sticky-cart-bar"
          onClick={() => setDrawerOpen(true)}
          className="w-full h-13 bg-[#0A0A0A] text-white border border-[#222226] px-4 flex items-center justify-between shadow-[0_8px_24px_rgba(0,0,0,0.45)]"
        >
          <div className="text-left">
            <p className="font-mono-tabular text-[11px] font-bold uppercase tracking-[0.12em]">
              {totalCount} {totalCount === 1 ? tGuest(lang, "cart.item") : tGuest(lang, "cart.items")} · {formatInr(totalAmount)}
            </p>
            <p className="font-mono-tabular text-[9px] uppercase tracking-[0.12em] text-[#A1A1AA]">
              {acceptingLiveOrders ? tGuest(lang, "cart.liveOrder") : tGuest(lang, "cart.morningOrder")}
            </p>
          </div>
          <span className="font-mono-tabular text-[11px] font-bold uppercase tracking-[0.14em]">
            {tGuest(lang, "cart.viewCart")}
          </span>
        </button>
      </div>

      {/* Cart Drawer Sheet */}
      {drawerOpen ? (
        <div
          className="fixed inset-0 z-50 bg-black/75 flex items-end justify-center"
          role="dialog"
          aria-modal="true"
          aria-label="Your Cart"
          onClick={() => !submitting && setDrawerOpen(false)}
        >
          <div
            className="w-full max-w-[440px] max-h-[85vh] overflow-y-auto bg-white text-[#0D0D0D] border-t-2 border-[#0A0A0A] p-5"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-2 pb-3 border-b border-[#EBEBEB]">
              <div>
                <p className="font-mono-tabular text-[10px] font-bold uppercase tracking-[0.16em] text-[#52525B]">
                  {acceptingLiveOrders ? tGuest(lang, "cart.reviewOrder") : tGuest(lang, "cart.morningCart")}
                </p>
                <h2 className="text-[20px] font-extrabold tracking-[-0.025em]">
                  {tGuest(lang, "cart.yourCart", { count: totalCount })}
                </h2>
              </div>
              <button
                type="button"
                disabled={submitting}
                onClick={() => setDrawerOpen(false)}
                className="h-9 px-3 border border-[#EBEBEB] font-mono-tabular text-[11px] font-bold uppercase text-[#52525B]"
              >
                {tGuest(lang, "room.close")}
              </button>
            </div>

            {kitchenLines.length > 0 ? (
              <div className="mt-4">
                <p className="font-mono-tabular text-[10px] font-bold uppercase tracking-[0.14em] text-[#52525B] mb-2">
                  {tGuest(lang, "cart.kitchen", { count: kitchenLines.length })}
                  {!acceptingLiveOrders ? tGuest(lang, "cart.scheduledMorning") : ""}
                </p>
                <div className="divide-y divide-[#EBEBEB] border-y border-[#EBEBEB]">
                  {kitchenLines.map((line) => (
                    <CartLineRow
                      key={line.item.id}
                      line={line}
                      onAdd={onAdd}
                      onRemove={onRemove}
                    />
                  ))}
                </div>
              </div>
            ) : null}

            {roomServiceLines.length > 0 ? (
              <div className="mt-4">
                <p className="font-mono-tabular text-[10px] font-bold uppercase tracking-[0.14em] text-[#52525B] mb-2">
                  {tGuest(lang, "cart.roomService", { count: roomServiceLines.length })}
                </p>
                <div className="divide-y divide-[#EBEBEB] border-y border-[#EBEBEB]">
                  {roomServiceLines.map((line) => (
                    <CartLineRow
                      key={line.item.id}
                      line={line}
                      onAdd={onAdd}
                      onRemove={onRemove}
                    />
                  ))}
                </div>
              </div>
            ) : null}

            {/* Morning Pre-Order Slot Picker (Night Lock) */}
            {needsSlot ? (
              <div className="mt-4 border border-[#D97706] bg-[#FFFBEB] p-3.5">
                <p className="font-mono-tabular text-[10px] font-bold uppercase tracking-[0.14em] text-[#92400E] mb-2">
                  {tGuest(lang, "cart.selectSlot")}
                </p>
                {noSlotsAvailable ? (
                  <div>
                    <p className="text-[12px] text-[#92400E] leading-[1.45] mb-2.5">
                      {tGuest(lang, "cart.noSlots")}
                    </p>
                    {receptionPhone ? (
                      <a
                        href={`tel:${receptionPhone}`}
                        className="inline-flex items-center justify-center w-full h-10 bg-[#92400E] text-white font-mono-tabular text-[11px] font-bold uppercase tracking-[0.12em]"
                      >
                        {tGuest(lang, "room.callReceptionPhone", { phone: receptionPhone })}
                      </a>
                    ) : null}
                  </div>
                ) : (
                  <div className="grid grid-cols-2 gap-2">
                    {morningSlots.map((slot) => {
                      const active = activeSlot === slot;
                      return (
                        <button
                          key={slot}
                          type="button"
                          onClick={() => setSelectedSlot(slot)}
                          className={`h-10 px-2 border font-mono-tabular text-[10px] font-bold uppercase ${
                            active
                              ? "bg-[#0A0A0A] text-white border-[#0A0A0A]"
                              : "bg-white text-[#0D0D0D] border-[#D97706]"
                          }`}
                        >
                          {formatMorningSlotLabel(slot)}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            ) : null}

            {/* Quick Customization Chips + 1-line note */}
            <div className="mt-4">
              <p className="font-mono-tabular text-[10px] font-bold uppercase tracking-[0.14em] text-[#52525B] mb-2">
                {tGuest(lang, "cart.customize")}
              </p>
              <div className="flex flex-wrap gap-1.5 mb-2.5">
                {GUEST_CUSTOMIZATION_CHIPS.map((chip) => {
                  const active = selectedChips.includes(chip);
                  return (
                    <button
                      key={chip}
                      type="button"
                      onClick={() => toggleChip(chip)}
                      className={`h-8 px-2.5 border text-[11px] font-semibold ${
                        active
                          ? "bg-[#0A0A0A] text-white border-[#0A0A0A]"
                          : "bg-white text-[#0D0D0D] border-[#D4D4D8]"
                      }`}
                    >
                      {chip}
                    </button>
                  );
                })}
              </div>
              <input
                type="text"
                maxLength={140}
                value={freeNote}
                onChange={(e) => setFreeNote(e.target.value)}
                placeholder={tGuest(lang, "cart.notePlaceholder")}
                className="w-full h-10 px-3 border border-[#D4D4D8] bg-white text-[#0D0D0D] text-[13px] focus:outline-none focus:border-[#0A0A0A]"
              />
            </div>

            {error ? (
              <p className="mt-3 border border-[#B91C1C] bg-[#FEF2F2] text-[#991B1B] px-3 py-2 text-[12px] font-medium">
                {error}
              </p>
            ) : null}

            <div className="mt-4 pt-3 border-t border-[#EBEBEB] flex items-center justify-between mb-3">
              <span className="font-mono-tabular text-[11px] font-bold uppercase tracking-[0.12em] text-[#52525B]">
                {tGuest(lang, "cart.total")}
              </span>
              <span className="font-mono-tabular text-[18px] font-bold text-[#0D0D0D]">
                {totalAmount > 0 ? formatInr(totalAmount) : tGuest(lang, "menu.free")}
              </span>
            </div>

            <button
              type="button"
              data-testid="submit-order-btn"
              disabled={submitting || noSlotsAvailable}
              onClick={handlePlaceOrder}
              className="w-full h-12 bg-[#0A0A0A] text-white font-mono-tabular text-[12px] font-bold uppercase tracking-[0.14em] disabled:opacity-50"
            >
              {submitting
                ? tGuest(lang, "cart.sending")
                : acceptingLiveOrders
                  ? tGuest(lang, "cart.placeOrder")
                  : tGuest(lang, "cart.scheduleOrder")}
            </button>
          </div>
        </div>
      ) : null}
    </>
  );
}

function CartLineRow({
  line,
  onAdd,
  onRemove,
}: {
  line: CartLine;
  onAdd: (id: string) => void;
  onRemove: (id: string) => void;
}) {
  return (
    <div className="py-2.5 flex items-center justify-between gap-2">
      <div className="min-w-0">
        <p className="text-[13px] font-bold text-[#0D0D0D] truncate">{line.item.name}</p>
        <p className="font-mono-tabular text-[11px] text-[#52525B]">
          {line.item.price > 0 ? formatInr(line.item.price * line.quantity) : "FREE"}
        </p>
      </div>
      <div className="flex items-center border border-[#0A0A0A] h-8 shrink-0">
        <button
          type="button"
          onClick={() => onRemove(line.item.id)}
          className="w-7 h-full font-mono-tabular text-[14px] font-bold"
        >
          −
        </button>
        <span className="w-6 text-center font-mono-tabular text-[11px] font-bold">
          {line.quantity}
        </span>
        <button
          type="button"
          onClick={() => onAdd(line.item.id)}
          disabled={line.quantity >= 20}
          className="w-7 h-full font-mono-tabular text-[14px] font-bold disabled:opacity-40"
        >
          +
        </button>
      </div>
    </div>
  );
}
