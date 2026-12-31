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
      {/* Sticky Daylight Blue Cart Bar */}
      <div className="fixed bottom-0 left-1/2 -translate-x-1/2 w-full max-w-[440px] z-40 px-3 pb-3">
        <button
          type="button"
          data-testid="sticky-cart-bar"
          onClick={() => setDrawerOpen(true)}
          className="w-full h-14 rounded-2xl bg-[#007BFF] text-white px-4 flex items-center justify-between shadow-lg"
        >
          <div className="text-left">
            <p className="font-mono-tabular text-[13px] font-bold">
              {totalCount}{" "}
              {totalCount === 1 ? tGuest(lang, "cart.item") : tGuest(lang, "cart.items")} ·{" "}
              {formatInr(finalTotal)}
            </p>
            <p className="text-[10px] font-semibold text-white/85">
              {acceptingLiveOrders
                ? tGuest(lang, "cart.liveOrder")
                : tGuest(lang, "cart.morningOrder")}
            </p>
          </div>
          <span className="text-[13px] font-bold">
            {tGuest(lang, "cart.viewCart")}
          </span>
        </button>
      </div>

      {/* Cart Drawer Sheet */}
      {drawerOpen ? (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[2px] flex items-end justify-center"
          role="dialog"
          aria-modal="true"
          aria-label="Your Cart"
          onClick={() => !submitting && setDrawerOpen(false)}
        >
          <div
            className="w-full max-w-[440px] max-h-[85vh] overflow-y-auto bg-white text-[#0F172A] border-t border-[#E2E8F0] rounded-t-2xl p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-2 pb-3 border-b border-[#E2E8F0]">
              <div>
                <p className="text-[11px] font-bold text-[#007BFF]">
                  {acceptingLiveOrders
                    ? tGuest(lang, "cart.reviewOrder")
                    : tGuest(lang, "cart.morningCart")}
                </p>
                <h2 className="text-[20px] font-extrabold tracking-[-0.02em]">
                  {tGuest(lang, "cart.yourCart", { count: totalCount })}
                </h2>
              </div>
              <button
                type="button"
                disabled={submitting}
                onClick={() => setDrawerOpen(false)}
                className="h-9 px-3 rounded-lg bg-[#F1F5F9] text-[12px] font-bold text-[#334155]"
              >
                {tGuest(lang, "room.close")}
              </button>
            </div>

            {kitchenLines.length > 0 ? (
              <div className="mt-4">
                <p className="text-[11px] font-bold uppercase tracking-[0.06em] text-[#64748B] mb-2">
                  {tGuest(lang, "cart.kitchen", { count: kitchenLines.length })}
                  {!acceptingLiveOrders ? tGuest(lang, "cart.scheduledMorning") : ""}
                </p>
                <div className="divide-y divide-[#F1F5F9] border-y border-[#E2E8F0]">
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
                <p className="text-[11px] font-bold uppercase tracking-[0.06em] text-[#64748B] mb-2">
                  {tGuest(lang, "cart.roomService", { count: roomServiceLines.length })}
                </p>
                <div className="divide-y divide-[#F1F5F9] border-y border-[#E2E8F0]">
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
                className="mt-4 bg-[#F8FAFC] border border-[#E2E8F0] rounded-xl p-3"
              >
                <p className="text-[11px] font-bold text-[#64748B] mb-2">
                  {tGuest(lang, "menu.completeMeal")}
                </p>
                <div className="flex gap-1.5 overflow-x-auto no-scrollbar">
                  {cartCompletion.items.map((sug) => (
                    <button
                      key={`cart-sug-${sug.id}`}
                      type="button"
                      data-testid={`cart-pair-add-${sug.id}`}
                      onClick={() => onAdd(sug.id)}
                      className="shrink-0 h-8 px-3 rounded-full border border-[#BAE6FD] bg-white text-[#0F172A] flex items-center gap-1.5 text-[11px] font-bold"
                    >
                      <span className="truncate max-w-[120px]">{sug.name}</span>
                      <span className="font-mono-tabular text-[10px] text-[#64748B]">
                        {sug.price > 0 ? formatInr(sug.price) : tGuest(lang, "menu.free")}
                      </span>
                      <span className="font-mono-tabular text-[12px] font-bold text-[#007BFF]">+</span>
                    </button>
                  ))}
                </div>
              </div>
            ) : null}

            {/* Hotel-Configured Dining Hall Steering (hidden when policy='none' or snacks-only) */}
            {showSteering ? (
              <div
                data-testid="dining-steering-box"
                className="mt-4 border border-[#E2E8F0] rounded-2xl bg-[#F8FAFC] p-3.5"
              >
                <p className="text-[11px] font-bold uppercase tracking-[0.06em] text-[#64748B] mb-2.5">
                  {tGuest(lang, "cart.diningTitle")}
                </p>

                <button
                  type="button"
                  data-testid="dining-mode-dine-in"
                  onClick={() => setDiningMode("dine_in")}
                  className={`w-full text-left p-3 rounded-xl border mb-2 transition-colors ${
                    effectiveDiningMode === "dine_in"
                      ? "bg-[#E0F2FE] text-[#0F172A] border-[#007BFF]"
                      : "bg-white text-[#0F172A] border-[#E2E8F0]"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 mb-0.5">
                    <span className="text-[13px] font-bold">
                      {tGuest(lang, "cart.dineInLabel")}
                    </span>
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-[#DCFCE7] text-[#15803D]">
                      {tGuest(lang, "cart.dineInRecommended")}
                    </span>
                  </div>
                  <p className="text-[11px] leading-[1.35] text-[#475569]">
                    {tGuest(lang, "cart.dineInHint")}
                  </p>
                </button>

                {effectiveDiningMode === "dine_in" ? (
                  <div className="mb-2.5 pl-1">
                    <p className="text-[10px] font-bold text-[#64748B] mb-1.5">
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
                            className={`h-8 rounded-lg border font-mono-tabular text-[11px] font-bold ${
                              active
                                ? "bg-[#007BFF] text-white border-[#007BFF]"
                                : "bg-white text-[#0F172A] border-[#E2E8F0]"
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
                  className={`w-full text-left p-3 rounded-xl border transition-colors ${
                    diningHallPolicy === "dining_only"
                      ? "bg-[#F1F5F9] text-[#94A3B8] border-[#E2E8F0] cursor-not-allowed"
                      : effectiveDiningMode === "room_delivery"
                        ? "bg-[#E0F2FE] text-[#0F172A] border-[#007BFF]"
                        : "bg-white text-[#0F172A] border-[#E2E8F0]"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 mb-0.5">
                    <span className="text-[13px] font-bold">
                      {tGuest(lang, "cart.roomDeliveryLabel")}
                    </span>
                    {diningHallPolicy === "tray_charge" && roomServiceTrayFee > 0 ? (
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-[#FEF3C7] text-[#92400E]">
                        {tGuest(lang, "cart.roomDeliveryTrayBadge", {
                          fee: roomServiceTrayFee,
                        })}
                      </span>
                    ) : null}
                  </div>
                  <p className="text-[11px] leading-[1.35] text-[#64748B]">
                    {diningHallPolicy === "dining_only"
                      ? tGuest(lang, "cart.roomDeliveryBlocked")
                      : tGuest(lang, "cart.roomDeliverySoftNote")}
                  </p>
                </button>
              </div>
            ) : null}

            {/* Morning Pre-Order Slot Picker (Night Lock) */}
            {needsSlot ? (
              <div className="mt-4 border border-[#FDE68A] bg-[#FFFBEB] rounded-2xl p-3.5">
                <p className="text-[11px] font-bold text-[#92400E] mb-2">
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
                        className="inline-flex items-center justify-center w-full h-10 rounded-xl bg-[#D97706] text-white text-[12px] font-bold"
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
                          className={`h-10 px-2 rounded-xl border font-mono-tabular text-[11px] font-bold ${
                            active
                              ? "bg-[#007BFF] text-white border-[#007BFF]"
                              : "bg-white text-[#0F172A] border-[#FDE68A]"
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
              <p className="text-[11px] font-bold uppercase tracking-[0.06em] text-[#64748B] mb-2">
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
                      className={`h-8 px-3 rounded-full border text-[11px] font-semibold ${
                        active
                          ? "bg-[#007BFF] text-white border-[#007BFF]"
                          : "bg-[#F1F5F9] text-[#334155] border-[#E2E8F0]"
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
                className="w-full h-10 px-3 rounded-xl border border-[#E2E8F0] bg-[#F1F5F9] text-[#0F172A] text-[13px] focus:outline-none focus:bg-white focus:border-[#93C5FD] focus:ring-2 focus:ring-[#93C5FD]/25"
              />
            </div>

            {error ? (
              <p className="mt-3 border border-[#FCA5A5] bg-[#FEF2F2] rounded-xl text-[#991B1B] px-3 py-2 text-[12px] font-medium">
                {error}
              </p>
            ) : null}

            <div className="mt-4 pt-3 border-t border-[#E2E8F0] space-y-1.5 mb-3">
              {appliedTrayFee > 0 ? (
                <div className="flex items-center justify-between text-[12px]">
                  <span className="font-bold text-[#92400E]">
                    {tGuest(lang, "cart.trayFeeLine")}
                  </span>
                  <span className="font-mono-tabular font-bold text-[#92400E]">
                    +{formatInr(appliedTrayFee)}
                  </span>
                </div>
              ) : null}
              <div className="flex items-center justify-between">
                <span className="text-[12px] font-bold text-[#64748B]">
                  {tGuest(lang, "cart.total")}
                </span>
                <span
                  data-testid="cart-total-amount"
                  className="font-mono-tabular text-[19px] font-extrabold text-[#0F172A]"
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
              className="w-full h-12 rounded-xl bg-[#007BFF] text-white text-[14px] font-bold disabled:opacity-50"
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
        <p className="text-[13px] font-bold text-[#0F172A] truncate">{line.item.name}</p>
        <p className="font-mono-tabular text-[11px] text-[#64748B]">
          {line.item.price > 0 ? formatInr(line.item.price * line.quantity) : "FREE"}
        </p>
      </div>
      <div className="flex items-center rounded-lg bg-[#007BFF] text-white h-8 shrink-0 overflow-hidden">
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
