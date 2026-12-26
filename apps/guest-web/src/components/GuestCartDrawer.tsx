"use client";

import { useMemo, useState } from "react";
import {
  getCartCompletionSuggestions,
  type PairableMenuItem,
} from "@sarai/shared/pairing";
import { tGuest, type GuestLang } from "@/lib/guest-i18n";
import {
  GUEST_CUSTOMIZATION_CHIPS,
  formatInr,
  formatMorningSlotLabel,
  formatOrderNote,
  type CartLine,
  type GuestDiningHallPolicy,
  type GuestDiningMode,
  type GuestMenuCategoryDto,
  type GuestMenuItemDto,
} from "@/lib/guest-session";

interface GuestCartDrawerProps {
  lang?: GuestLang;
  categories?: GuestMenuCategoryDto[];
  allItems: GuestMenuItemDto[];
  kitchenLines: CartLine[];
  roomServiceLines: CartLine[];
  totalCount: number;
  totalAmount: number;
  acceptingLiveOrders: boolean;
  morningSlots: string[];
  receptionPhone: string | null;
  diningHallPolicy?: GuestDiningHallPolicy;
  roomServiceTrayFee?: number;
  vegOnly?: boolean;
  submitting: boolean;
  error: string | null;
  onAdd: (itemId: string) => void;
  onRemove: (itemId: string) => void;
  onSubmitOrder: (payload: {
    note?: string;
    scheduledSlot?: string;
    diningMode: GuestDiningMode;
    dineInArrivalMinutes?: number | null;
  }) => void;
}

const ARRIVAL_OPTIONS = [0, 15, 30, 45] as const;

export function GuestCartDrawer({
  lang = "en",
  categories = [],
  allItems,
  kitchenLines,
  roomServiceLines,
  totalCount,
  totalAmount,
  acceptingLiveOrders,
  morningSlots,
  receptionPhone,
  diningHallPolicy = "none",
  roomServiceTrayFee = 0,
  vegOnly = false,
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
  const [diningMode, setDiningMode] = useState<GuestDiningMode>("dine_in");
  const [arrivalMinutes, setArrivalMinutes] = useState<number>(15);

  const hasDiningPreferred = useMemo(
    () => kitchenLines.some((l) => l.item.service_preference === "dining_preferred"),
    [kitchenLines],
  );

  const showSteering = diningHallPolicy !== "none" && hasDiningPreferred;
  const effectiveDiningMode: GuestDiningMode = showSteering
    ? diningHallPolicy === "dining_only"
      ? "dine_in"
      : diningMode
    : "room_delivery";

  const appliedTrayFee =
    showSteering &&
    diningHallPolicy === "tray_charge" &&
    effectiveDiningMode === "room_delivery" &&
    roomServiceTrayFee > 0
      ? roomServiceTrayFee
      : 0;

  const finalTotal = totalAmount + appliedTrayFee;

  const cartCompletion = useMemo(() => {
    if (kitchenLines.length === 0) return { reason: "", items: [] };
    const catNameById = new Map(categories.map((c) => [c.id, c.name]));
    const cartMap: Record<string, number> = {};
    for (const line of kitchenLines) cartMap[line.item.id] = line.quantity;
    for (const line of roomServiceLines) cartMap[line.item.id] = line.quantity;

    const pairables: PairableMenuItem[] = allItems
      .filter((it) => it.hidden_reason !== "todays_board_mode")
      .map((it) => ({
        id: it.id,
        name: it.name,
        category_id: it.category_id,
        category_name: it.category_id ? (catNameById.get(it.category_id) ?? null) : null,
        price: it.price,
        dietary: it.dietary,
        department: it.department,
        is_available: it.is_available,
        stock_remaining: it.stock_remaining ?? null,
        is_featured_fresh: Boolean(it.is_featured_fresh),
        is_core_always_on: Boolean(it.is_core_always_on),
        pairing_role: it.pairing_role ?? null,
        service_preference: it.service_preference ?? null,
        ingredient_tags: it.ingredient_tags ?? null,
        custom_pairing_item_ids: it.custom_pairing_item_ids ?? null,
      }));

    return getCartCompletionSuggestions(cartMap, pairables, {
      vegOnly,
      limit: 4,
    });
  }, [allItems, categories, kitchenLines, roomServiceLines, vegOnly]);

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
      diningMode: effectiveDiningMode,
      dineInArrivalMinutes: effectiveDiningMode === "dine_in" ? arrivalMinutes : null,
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
              {totalCount}{" "}
              {totalCount === 1 ? tGuest(lang, "cart.item") : tGuest(lang, "cart.items")} ·{" "}
              {formatInr(finalTotal)}
            </p>
            <p className="font-mono-tabular text-[9px] uppercase tracking-[0.12em] text-[#A1A1AA]">
              {acceptingLiveOrders
                ? tGuest(lang, "cart.liveOrder")
                : tGuest(lang, "cart.morningOrder")}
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
                  {acceptingLiveOrders
                    ? tGuest(lang, "cart.reviewOrder")
                    : tGuest(lang, "cart.morningCart")}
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

            {/* Silent Push #3: Complete Your Meal Rail */}
            {cartCompletion.items.length > 0 ? (
              <div
                data-testid="cart-pairing-rail"
                className="mt-4 bg-[#FAFAFA] border border-[#EBEBEB] p-3"
              >
                <p className="font-mono-tabular text-[9px] font-bold uppercase tracking-[0.12em] text-[#52525B] mb-2">
                  {tGuest(lang, "menu.completeMeal")}
                </p>
                <div className="flex gap-1.5 overflow-x-auto no-scrollbar">
                  {cartCompletion.items.map((sug) => (
                    <button
                      key={`cart-sug-${sug.id}`}
                      type="button"
                      data-testid={`cart-pair-add-${sug.id}`}
                      onClick={() => onAdd(sug.id)}
                      className="shrink-0 h-8 px-2.5 border border-[#0A0A0A] bg-white text-[#0D0D0D] flex items-center gap-1.5 text-[11px] font-bold"
                    >
                      <span className="truncate max-w-[120px]">{sug.name}</span>
                      <span className="font-mono-tabular text-[10px] text-[#52525B]">
                        {sug.price > 0 ? formatInr(sug.price) : tGuest(lang, "menu.free")}
                      </span>
                      <span className="font-mono-tabular text-[12px] font-bold">+</span>
                    </button>
                  ))}
                </div>
              </div>
            ) : null}

            {/* Hotel-Configured Dining Hall Steering (hidden when policy='none' or snacks-only) */}
            {showSteering ? (
              <div
                data-testid="dining-steering-box"
                className="mt-4 border border-[#0A0A0A] bg-white p-3.5"
              >
                <p className="font-mono-tabular text-[10px] font-bold uppercase tracking-[0.14em] text-[#52525B] mb-2.5">
                  {tGuest(lang, "cart.diningTitle")}
                </p>

                <button
                  type="button"
                  data-testid="dining-mode-dine-in"
                  onClick={() => setDiningMode("dine_in")}
                  className={`w-full text-left p-3 border mb-2 ${
                    effectiveDiningMode === "dine_in"
                      ? "bg-[#0A0A0A] text-white border-[#0A0A0A]"
                      : "bg-white text-[#0D0D0D] border-[#D4D4D8]"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 mb-0.5">
                    <span className="text-[13px] font-bold">
                      {tGuest(lang, "cart.dineInLabel")}
                    </span>
                    <span
                      className={`font-mono-tabular text-[8px] font-bold uppercase tracking-[0.1em] px-1.5 py-0.5 ${
                        effectiveDiningMode === "dine_in"
                          ? "bg-[#FCD34D] text-[#0A0A0A]"
                          : "bg-[#DCFCE7] text-[#166534]"
                      }`}
                    >
                      {tGuest(lang, "cart.dineInRecommended")}
                    </span>
                  </div>
                  <p
                    className={`text-[11px] leading-[1.35] ${
                      effectiveDiningMode === "dine_in" ? "text-[#D4D4D8]" : "text-[#52525B]"
                    }`}
                  >
                    {tGuest(lang, "cart.dineInHint")}
                  </p>
                </button>

                {effectiveDiningMode === "dine_in" ? (
                  <div className="mb-2.5 pl-1">
                    <p className="font-mono-tabular text-[9px] font-bold uppercase tracking-[0.12em] text-[#52525B] mb-1.5">
                      {tGuest(lang, "cart.comingIn")}
                    </p>
                    <div className="grid grid-cols-4 gap-1.5">
                      {ARRIVAL_OPTIONS.map((mins) => {
                        const active = arrivalMinutes === mins;
                        return (
                          <button
                            key={mins}
                            type="button"
                            data-testid={`arrival-mins-${mins}`}
                            onClick={() => setArrivalMinutes(mins)}
                            className={`h-8 border font-mono-tabular text-[10px] font-bold uppercase ${
                              active
                                ? "bg-[#0A0A0A] text-white border-[#0A0A0A]"
                                : "bg-white text-[#0D0D0D] border-[#D4D4D8]"
                            }`}
                          >
                            {mins === 0
                              ? tGuest(lang, "cart.arrivalNow")
                              : tGuest(lang, "cart.arrivalMin", { mins })}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ) : null}

                <button
                  type="button"
                  data-testid="dining-mode-room-delivery"
                  disabled={diningHallPolicy === "dining_only"}
                  onClick={() => setDiningMode("room_delivery")}
                  className={`w-full text-left p-3 border ${
                    diningHallPolicy === "dining_only"
                      ? "bg-[#F4F4F5] text-[#71717A] border-[#D4D4D8] cursor-not-allowed"
                      : effectiveDiningMode === "room_delivery"
                        ? "bg-[#0A0A0A] text-white border-[#0A0A0A]"
                        : "bg-white text-[#0D0D0D] border-[#D4D4D8]"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 mb-0.5">
                    <span className="text-[13px] font-bold">
                      {tGuest(lang, "cart.roomDeliveryLabel")}
                    </span>
                    {diningHallPolicy === "tray_charge" && roomServiceTrayFee > 0 ? (
                      <span
                        className={`font-mono-tabular text-[9px] font-bold uppercase px-1.5 py-0.5 ${
                          effectiveDiningMode === "room_delivery"
                            ? "bg-[#FCD34D] text-[#0A0A0A]"
                            : "bg-[#FEF3C7] text-[#92400E]"
                        }`}
                      >
                        {tGuest(lang, "cart.roomDeliveryTrayBadge", {
                          fee: roomServiceTrayFee,
                        })}
                      </span>
                    ) : null}
                  </div>
                  <p
                    className={`text-[11px] leading-[1.35] ${
                      effectiveDiningMode === "room_delivery" &&
                      diningHallPolicy !== "dining_only"
                        ? "text-[#D4D4D8]"
                        : "text-[#71717A]"
                    }`}
                  >
                    {diningHallPolicy === "dining_only"
                      ? tGuest(lang, "cart.roomDeliveryBlocked")
                      : tGuest(lang, "cart.roomDeliverySoftNote")}
                  </p>
                </button>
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

            <div className="mt-4 pt-3 border-t border-[#EBEBEB] space-y-1.5 mb-3">
              {appliedTrayFee > 0 ? (
                <div className="flex items-center justify-between text-[11px]">
                  <span className="font-mono-tabular font-bold uppercase tracking-[0.1em] text-[#92400E]">
                    {tGuest(lang, "cart.trayFeeLine")}
                  </span>
                  <span className="font-mono-tabular font-bold text-[#92400E]">
                    +{formatInr(appliedTrayFee)}
                  </span>
                </div>
              ) : null}
              <div className="flex items-center justify-between">
                <span className="font-mono-tabular text-[11px] font-bold uppercase tracking-[0.12em] text-[#52525B]">
                  {tGuest(lang, "cart.total")}
                </span>
                <span
                  data-testid="cart-total-amount"
                  className="font-mono-tabular text-[18px] font-bold text-[#0D0D0D]"
                >
                  {finalTotal > 0 ? formatInr(finalTotal) : tGuest(lang, "menu.free")}
                </span>
              </div>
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
  const cap =
    typeof line.item.stock_remaining === "number" && line.item.stock_remaining >= 0
      ? Math.min(20, line.item.stock_remaining)
      : 20;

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
          disabled={line.quantity >= cap}
          className="w-7 h-full font-mono-tabular text-[14px] font-bold disabled:opacity-40"
        >
          +
        </button>
      </div>
    </div>
  );
}
