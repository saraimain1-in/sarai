"use client";

import { useMemo, useRef, useState } from "react";
import {
  getInlinePairingsForItem,
  type PairableMenuItem,
} from "@sarai/shared/pairing";
import { tGuest, type GuestLang } from "@/lib/guest-i18n";
import {
  formatInr,
  formatTime24To12Short,
  type GuestKitchenBoardMode,
  type GuestMenuCategoryDto,
  type GuestMenuItemDto,
} from "@/lib/guest-session";
import { DietaryIcon } from "./DietaryIcon";

export type GuestIntentFilter = "all" | "quick" | "meals" | "room";

interface GuestMenuSectionProps {
  lang?: GuestLang;
  categories: GuestMenuCategoryDto[];
  items: GuestMenuItemDto[];
  cart: Record<string, number>;
  acceptingLiveOrders: boolean;
  morningSlotsAvailable: boolean;
  kitchenBoardMode?: GuestKitchenBoardMode;
  kitchenAnnouncement?: string | null;
  vegOnly?: boolean;
  onVegOnlyChange?: (next: boolean) => void;
  onAdd: (itemId: string) => void;
  onRemove: (itemId: string) => void;
}

const HARD_CLOSED_STATUSES = new Set([
  "closed_manual",
  "closed_long_term",
  "closed_season",
]);

function matchesIntent(item: GuestMenuItemDto, intent: GuestIntentFilter): boolean {
  if (intent === "all") return true;
  if (intent === "room") return item.department === "room_service";
  if (intent === "meals") {
    return item.department === "kitchen" && item.service_preference === "dining_preferred";
  }
  return item.department === "kitchen" && (item.service_preference ?? "room_ok") === "room_ok";
}

function getItemCap(item: GuestMenuItemDto): number {
  if (typeof item.stock_remaining === "number" && item.stock_remaining >= 0) {
    return Math.min(20, item.stock_remaining);
  }
  return 20;
}

export function GuestMenuSection({
  lang = "en",
  categories,
  items,
  cart,
  acceptingLiveOrders,
  morningSlotsAvailable,
  kitchenBoardMode = "full_menu",
  kitchenAnnouncement = null,
  vegOnly: controlledVegOnly,
  onVegOnlyChange,
  onAdd,
  onRemove,
}: GuestMenuSectionProps) {
  const [internalVegOnly, setInternalVegOnly] = useState(false);
  const vegOnly = controlledVegOnly ?? internalVegOnly;
  const setVegOnly = (next: boolean) => {
    if (onVegOnlyChange) {
      onVegOnlyChange(next);
    } else {
      setInternalVegOnly(next);
    }
  };

  const [searchQuery, setSearchQuery] = useState("");
  const [activeCatId, setActiveCatId] = useState<string>("all");
  const [intentFilter, setIntentFilter] = useState<GuestIntentFilter>("all");
  const [jumpOpen, setJumpOpen] = useState(false);
  const [lastAddedItemId, setLastAddedItemId] = useState<string | null>(null);
  const [scheduledOpen, setScheduledOpen] = useState(false);
  const pillScrollRef = useRef<HTMLDivElement | null>(null);

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const catMap = useMemo(() => {
    const map = new Map<string, GuestMenuCategoryDto>();
    for (const c of categories) map.set(c.id, c);
    return map;
  }, [categories]);

  const pairableItems = useMemo<PairableMenuItem[]>(
    () =>
      items
        .filter((it) => it.hidden_reason !== "todays_board_mode")
        .map((it) => ({
          id: it.id,
          name: it.name,
          category_id: it.category_id,
          category_name: it.category_id ? (catMap.get(it.category_id)?.name ?? null) : null,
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
        })),
    [catMap, items],
  );

  // Determine which items are actually visible under category overrides & board mode
  const activePool = useMemo(() => {
    return items.filter((it) => {
      if (it.hidden_reason === "todays_board_mode") return false;
      const cat = it.category_id ? catMap.get(it.category_id) : undefined;
      const catStatus = cat?.effective_status ?? "open";
      const isForceException = Boolean(it.is_force_on_exception && it.is_available);

      if (HARD_CLOSED_STATUSES.has(catStatus)) {
        return isForceException;
      }
      if (catStatus === "closed_schedule" && acceptingLiveOrders) {
        return isForceException;
      }
      // During Night Lock, morning-eligible scheduled breakfast items remain orderable
      if (catStatus === "closed_schedule" && !acceptingLiveOrders) {
        return Boolean(it.is_morning_preorder_eligible && it.is_available) || isForceException;
      }
      return true;
    });
  }, [acceptingLiveOrders, catMap, items]);

  const availableIntentTabs = useMemo(() => {
    const tabs: Array<{ key: GuestIntentFilter; label: string }> = [
      { key: "all", label: tGuest(lang, "menu.intentAll") },
    ];
    if (activePool.some((it) => it.is_available && matchesIntent(it, "quick"))) {
      tabs.push({ key: "quick", label: tGuest(lang, "menu.intentQuick") });
    }
    if (activePool.some((it) => it.is_available && matchesIntent(it, "meals"))) {
      tabs.push({ key: "meals", label: tGuest(lang, "menu.intentMeals") });
    }
    if (activePool.some((it) => it.is_available && matchesIntent(it, "room"))) {
      tabs.push({ key: "room", label: tGuest(lang, "menu.intentRoom") });
    }
    return tabs;
  }, [activePool, lang]);

  const freshHeroItems = useMemo(() => {
    return activePool
      .filter((it) => {
        if (!it.is_available || it.department !== "kitchen") return false;
        const isLimited =
          typeof it.stock_remaining === "number" &&
          it.stock_remaining > 0 &&
          it.stock_remaining <= 3;
        if (!it.is_featured_fresh && !isLimited) return false;
        if (vegOnly && it.dietary !== "veg") return false;
        if (!matchesIntent(it, intentFilter)) return false;
        if (normalizedQuery) {
          const catName = it.category_id ? (catMap.get(it.category_id)?.name ?? "") : "";
          const haystack = `${it.name} ${it.description ?? ""} ${catName}`.toLowerCase();
          if (!haystack.includes(normalizedQuery)) return false;
        }
        return true;
      })
      .sort((a, b) => {
        const aFresh = a.is_featured_fresh ? 1 : 0;
        const bFresh = b.is_featured_fresh ? 1 : 0;
        if (aFresh !== bFresh) return bFresh - aFresh;
        return (a.stock_remaining ?? 99) - (b.stock_remaining ?? 99);
      });
  }, [activePool, catMap, intentFilter, normalizedQuery, vegOnly]);

  const grouped = useMemo(() => {
    const filtered = activePool.filter((it) => {
      if (vegOnly && it.dietary !== "veg") return false;
      if (!matchesIntent(it, intentFilter)) return false;
      if (normalizedQuery) {
        const catName = it.category_id ? (catMap.get(it.category_id)?.name ?? "") : "";
        const haystack = `${it.name} ${it.description ?? ""} ${catName}`.toLowerCase();
        if (!haystack.includes(normalizedQuery)) return false;
      }
      return true;
    });

    const groups: Array<{ id: string; name: string; items: GuestMenuItemDto[] }> = [];
    const byCat = new Map<string, GuestMenuItemDto[]>();

    for (const item of filtered) {
      const key = item.category_id && catMap.has(item.category_id) ? item.category_id : "other";
      const list = byCat.get(key) ?? [];
      list.push(item);
      byCat.set(key, list);
    }

    const sortAvailFirst = (arr: GuestMenuItemDto[]) =>
      [...arr].sort((a, b) => {
        if (a.is_available !== b.is_available) return a.is_available ? -1 : 1;
        const aFresh = a.is_featured_fresh ? 1 : 0;
        const bFresh = b.is_featured_fresh ? 1 : 0;
        if (aFresh !== bFresh) return bFresh - aFresh;
        return 0;
      });

    for (const cat of categories) {
      const catItems = byCat.get(cat.id);
      if (catItems && catItems.length > 0) {
        groups.push({ id: cat.id, name: cat.name, items: sortAvailFirst(catItems) });
      }
    }

    const otherItems = byCat.get("other");
    if (otherItems && otherItems.length > 0) {
      groups.push({
        id: "other",
        name: tGuest(lang, "menu.moreItems"),
        items: sortAvailFirst(otherItems),
      });
    }

    return groups;
  }, [activePool, catMap, categories, intentFilter, lang, normalizedQuery, vegOnly]);

  // Scheduled-closed categories collapsed neatly at the bottom (view-only)
  const scheduledClosedGroups = useMemo(() => {
    if (!acceptingLiveOrders || intentFilter === "room") return [];
    const out: Array<{
      id: string;
      name: string;
      windowLabel: string;
      items: GuestMenuItemDto[];
    }> = [];
    for (const cat of categories) {
      if (cat.effective_status !== "closed_schedule") continue;
      const catItems = items.filter((it) => {
        if (it.category_id !== cat.id) return false;
        if (it.is_force_on_exception && it.is_available) return false; // already shown active above
        if (vegOnly && it.dietary !== "veg") return false;
        return true;
      });
      if (catItems.length === 0) continue;
      const windowLabel =
        cat.available_from_time && cat.available_to_time
          ? tGuest(lang, "menu.servedWindow", {
              from: formatTime24To12Short(cat.available_from_time),
              to: formatTime24To12Short(cat.available_to_time),
            })
          : tGuest(lang, "menu.closedForNow");
      out.push({ id: cat.id, name: cat.name, windowLabel, items: catItems });
    }
    return out;
  }, [acceptingLiveOrders, categories, intentFilter, items, lang, vegOnly]);

  const totalCartItems = useMemo(
    () => Object.values(cart).reduce((sum, n) => sum + (n > 0 ? n : 0), 0),
    [cart],
  );

  const inlinePairing = useMemo(() => {
    if (!lastAddedItemId || (cart[lastAddedItemId] ?? 0) <= 0) return null;
    const anchor = pairableItems.find((p) => p.id === lastAddedItemId);
    if (!anchor) return null;
    const res = getInlinePairingsForItem(anchor, pairableItems, cart, {
      vegOnly,
      limit: 4,
    });
    if (res.items.length === 0) return null;
    return { anchorName: anchor.name, items: res.items };
  }, [cart, lastAddedItemId, pairableItems, vegOnly]);

  function handleAddWithPairing(itemId: string) {
    const prevQty = cart[itemId] ?? 0;
    onAdd(itemId);
    if (prevQty === 0) {
      setLastAddedItemId(itemId);
    }
  }

  function scrollPills(direction: -1 | 1) {
    pillScrollRef.current?.scrollBy({ left: direction * 180, behavior: "smooth" });
  }

  function jumpToCategory(catId: string) {
    setActiveCatId(catId);
    setJumpOpen(false);
    if (catId === "all") {
      window.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }
    const el = document.getElementById(`menu-cat-${catId}`);
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }

  return (
    <section className="bg-white text-[#0D0D0D] pb-28">
      {/* Live Kitchen Announcement Banner */}
      {kitchenAnnouncement ? (
        <div
          data-testid="kitchen-announcement-banner"
          className="bg-[#FFFBEB] border-b border-[#D97706] px-4 py-2.5"
        >
          <p className="font-mono-tabular text-[9px] font-bold uppercase tracking-[0.14em] text-[#92400E] mb-0.5">
            {tGuest(lang, "menu.kitchenUpdate")}
          </p>
          <p className="text-[12px] font-semibold text-[#78350F] leading-[1.35]">
            {kitchenAnnouncement}
          </p>
        </div>
      ) : null}

      {/* Today's Kitchen Board Mode Eyebrow */}
      {kitchenBoardMode === "todays_board" ? (
        <div
          data-testid="todays-board-banner"
          className="bg-[#F4F4F5] border-b border-[#D4D4D8] px-4 py-1.5"
        >
          <p className="font-mono-tabular text-[10px] font-bold uppercase tracking-[0.14em] text-[#0D0D0D]">
            {tGuest(lang, "menu.todaysBoardBadge")}
          </p>
        </div>
      ) : null}

      {/* Sticky Search + Intent + Category Bar */}
      <div className="sticky top-0 z-20 bg-white border-b border-[#EBEBEB] px-3 py-2.5">
        <div className="relative mb-2">
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            data-testid="guest-menu-search-input"
            placeholder={tGuest(lang, "menu.searchPlaceholder")}
            aria-label={tGuest(lang, "menu.searchPlaceholder")}
            className="w-full h-9 pl-3 pr-9 border border-[#0D0D0D] bg-white text-[13px] text-[#0D0D0D] placeholder:text-[#71717A] focus:outline-none"
          />
          {searchQuery ? (
            <button
              type="button"
              aria-label={tGuest(lang, "menu.clearSearch")}
              onClick={() => setSearchQuery("")}
              className="absolute right-0 top-0 h-9 w-9 flex items-center justify-center font-mono-tabular text-[14px] font-bold text-[#0D0D0D]"
            >
              ×
            </button>
          ) : null}
        </div>

        {/* Quick Intent Tabs (shown when >1 intent exists) */}
        {availableIntentTabs.length > 2 ? (
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar mb-2">
            {availableIntentTabs.map((tab) => {
              const active = intentFilter === tab.key;
              return (
                <button
                  key={tab.key}
                  type="button"
                  data-testid={`intent-tab-${tab.key}`}
                  onClick={() => {
                    setIntentFilter(tab.key);
                    setActiveCatId("all");
                  }}
                  className={`shrink-0 h-7 px-2.5 border font-mono-tabular text-[10px] font-bold uppercase tracking-[0.1em] ${
                    active
                      ? "bg-[#0A0A0A] text-white border-[#0A0A0A]"
                      : "bg-[#F4F4F5] text-[#0D0D0D] border-[#D4D4D8]"
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
        ) : null}

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            aria-label="Scroll categories left"
            onClick={() => scrollPills(-1)}
            className="h-8 w-7 shrink-0 border border-[#EBEBEB] bg-white text-[#0D0D0D] font-mono-tabular text-[14px] flex items-center justify-center"
          >
            ‹
          </button>

          <div
            ref={pillScrollRef}
            className="flex-1 flex items-center gap-1.5 overflow-x-auto no-scrollbar"
          >
            <button
              type="button"
              onClick={() => jumpToCategory("all")}
              className={`shrink-0 h-8 px-2.5 border font-mono-tabular text-[10px] font-bold uppercase tracking-[0.12em] ${
                activeCatId === "all"
                  ? "bg-[#0A0A0A] text-white border-[#0A0A0A]"
                  : "bg-white text-[#0D0D0D] border-[#EBEBEB]"
              }`}
            >
              {tGuest(lang, "menu.all")}
            </button>
            {grouped.map((group) => (
              <button
                key={group.id}
                type="button"
                onClick={() => jumpToCategory(group.id)}
                className={`shrink-0 h-8 px-2.5 border font-mono-tabular text-[10px] font-bold uppercase tracking-[0.1em] ${
                  activeCatId === group.id
                    ? "bg-[#0A0A0A] text-white border-[#0A0A0A]"
                    : "bg-white text-[#0D0D0D] border-[#EBEBEB]"
                }`}
              >
                {group.name}
              </button>
            ))}
          </div>

          <button
            type="button"
            aria-label="Scroll categories right"
            onClick={() => scrollPills(1)}
            className="h-8 w-7 shrink-0 border border-[#EBEBEB] bg-white text-[#0D0D0D] font-mono-tabular text-[14px] flex items-center justify-center"
          >
            ›
          </button>
        </div>

        <div className="mt-2 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setVegOnly(!vegOnly)}
            className={`h-7 px-2.5 border font-mono-tabular text-[10px] font-bold uppercase tracking-[0.12em] flex items-center gap-1.5 ${
              vegOnly
                ? "bg-[#15803D] text-white border-[#15803D]"
                : "bg-white text-[#15803D] border-[#15803D]"
            }`}
          >
            <span
              className={`inline-block w-2 h-2 ${
                vegOnly ? "bg-white" : "bg-[#15803D]"
              }`}
            />
            {tGuest(lang, "menu.vegOnly")}
          </button>

          <span className="font-mono-tabular text-[10px] uppercase tracking-[0.12em] text-[#52525B]">
            {acceptingLiveOrders
              ? tGuest(lang, "menu.hintLive")
              : morningSlotsAvailable
                ? tGuest(lang, "menu.hintMorning")
                : tGuest(lang, "menu.hintViewOnly")}
          </span>
        </div>
      </div>

      {/* Silent Push #1: Fresh Right Now / Limited Portions Hero Strip */}
      {freshHeroItems.length > 0 ? (
        <div
          data-testid="fresh-hero-section"
          className="bg-[#0A0A0A] text-white px-4 py-3.5 border-b-8 border-[#F4F4F5]"
        >
          <div className="mb-2.5">
            <p className="font-mono-tabular text-[10px] font-bold uppercase tracking-[0.16em] text-[#FCD34D]">
              {tGuest(lang, "menu.freshTitle")}
            </p>
            <p className="text-[11px] text-[#A1A1AA]">
              {tGuest(lang, "menu.freshSub")}
            </p>
          </div>

          <div className="flex gap-2.5 overflow-x-auto no-scrollbar pb-0.5">
            {freshHeroItems.map((item) => {
              const qty = cart[item.id] ?? 0;
              const cap = getItemCap(item);
              const showLimited =
                typeof item.stock_remaining === "number" &&
                item.stock_remaining > 0 &&
                item.stock_remaining <= 5;
              const disabled =
                !acceptingLiveOrders && !morningSlotsAvailable;
              return (
                <div
                  key={`hero-${item.id}`}
                  data-testid={`fresh-hero-item-${item.id}`}
                  className="shrink-0 w-[196px] bg-[#121214] border border-[#222226] p-3 flex flex-col justify-between gap-2"
                >
                  <div>
                    <div className="flex items-center gap-1.5 flex-wrap mb-1.5">
                      <DietaryIcon type={item.dietary} />
                      {item.is_featured_fresh ? (
                        <span className="font-mono-tabular text-[8px] font-bold uppercase tracking-[0.08em] px-1.5 py-0.5 bg-[#FCD34D] text-[#0A0A0A]">
                          {tGuest(lang, "menu.freshBadge")}
                        </span>
                      ) : null}
                      {showLimited ? (
                        <span className="font-mono-tabular text-[8px] font-bold uppercase tracking-[0.08em] px-1.5 py-0.5 bg-[#7F1D1D] text-[#FECACA]">
                          {tGuest(lang, "menu.onlyLeft", { count: item.stock_remaining! })}
                        </span>
                      ) : null}
                    </div>
                    <p className="text-[13px] font-bold text-white leading-[1.25] line-clamp-2">
                      {item.name}
                    </p>
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono-tabular text-[12px] font-bold text-white">
                      {item.price > 0 ? formatInr(item.price) : tGuest(lang, "menu.free")}
                    </span>
                    {qty > 0 ? (
                      <div className="flex items-center border border-white bg-white text-[#0A0A0A] h-7">
                        <button
                          type="button"
                          onClick={() => onRemove(item.id)}
                          className="w-6 h-full font-mono-tabular text-[13px] font-bold flex items-center justify-center"
                        >
                          −
                        </button>
                        <span className="w-5 text-center font-mono-tabular text-[11px] font-bold">
                          {qty}
                        </span>
                        <button
                          type="button"
                          onClick={() => handleAddWithPairing(item.id)}
                          disabled={qty >= cap}
                          className="w-6 h-full font-mono-tabular text-[13px] font-bold flex items-center justify-center disabled:opacity-40"
                        >
                          +
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        disabled={disabled}
                        onClick={() => handleAddWithPairing(item.id)}
                        className="h-7 px-2.5 bg-white text-[#0A0A0A] font-mono-tabular text-[10px] font-bold uppercase tracking-[0.08em] disabled:opacity-40"
                      >
                        {tGuest(lang, "menu.add")}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ) : null}

      {/* Typographic Item Rows (zero heavy food photos) */}
      {grouped.length === 0 ? (
        <div className="px-4 py-12 text-center">
          <p className="font-mono-tabular text-[11px] font-bold uppercase tracking-[0.14em] text-[#52525B] mb-1">
            {tGuest(lang, "menu.emptyTitle")}
          </p>
          <p className="text-[13px] text-[#71717A]">
            {normalizedQuery
              ? tGuest(lang, "menu.emptySearch", { query: searchQuery.trim() })
              : vegOnly
                ? tGuest(lang, "menu.emptyVeg")
                : tGuest(lang, "menu.emptyNone")}
          </p>
          {normalizedQuery ? (
            <button
              type="button"
              onClick={() => setSearchQuery("")}
              className="mt-3 h-9 px-3.5 border border-[#0A0A0A] bg-white text-[#0A0A0A] font-mono-tabular text-[10px] font-bold uppercase tracking-[0.12em]"
            >
              {tGuest(lang, "menu.clearSearch")}
            </button>
          ) : null}
        </div>
      ) : (
        grouped.map((group) => (
          <div
            key={group.id}
            id={`menu-cat-${group.id}`}
            className="scroll-mt-[156px] border-b-8 border-[#F4F4F5]"
          >
            <div className="px-4 pt-4 pb-2 flex items-center justify-between border-b border-[#EBEBEB]">
              <h2 className="text-[15px] font-extrabold tracking-[-0.02em] text-[#0D0D0D]">
                {group.name}
              </h2>
              <span className="font-mono-tabular text-[10px] font-bold text-[#71717A]">
                {group.items.length}
              </span>
            </div>

            <div className="divide-y divide-[#EBEBEB]">
              {group.items.map((item) => {
                const qty = cart[item.id] ?? 0;
                const cap = getItemCap(item);
                const showLimited =
                  item.is_available &&
                  typeof item.stock_remaining === "number" &&
                  item.stock_remaining > 0 &&
                  item.stock_remaining <= 5;
                const nightLockedRoomService =
                  !acceptingLiveOrders && item.department === "room_service";
                const nightLockedNoSlots =
                  !acceptingLiveOrders &&
                  item.department === "kitchen" &&
                  !morningSlotsAvailable;
                const disabled =
                  !item.is_available || nightLockedRoomService || nightLockedNoSlots;
                const showInlinePairings =
                  inlinePairing !== null && lastAddedItemId === item.id;

                return (
                  <div key={item.id}>
                    <div
                      data-testid={`menu-item-${item.id}`}
                      className={`px-4 py-3.5 flex items-start justify-between gap-3 ${
                        !item.is_available ? "opacity-55" : ""
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 flex-wrap mb-1">
                          <DietaryIcon type={item.dietary} />
                          {item.department === "room_service" ? (
                            <span className="font-mono-tabular text-[9px] font-bold uppercase tracking-[0.1em] px-1.5 py-0.5 bg-[#F4F4F5] text-[#0D0D0D] border border-[#D4D4D8]">
                              {tGuest(lang, "menu.rmSvc")}
                            </span>
                          ) : null}
                          {item.is_featured_fresh && item.is_available ? (
                            <span className="font-mono-tabular text-[9px] font-bold uppercase tracking-[0.08em] px-1.5 py-0.5 bg-[#0A0A0A] text-[#FCD34D]">
                              {tGuest(lang, "menu.freshBadge")}
                            </span>
                          ) : null}
                          {showLimited ? (
                            <span className="font-mono-tabular text-[9px] font-bold uppercase tracking-[0.08em] px-1.5 py-0.5 bg-[#FEF2F2] text-[#991B1B] border border-[#FECACA]">
                              {tGuest(lang, "menu.onlyLeft", { count: item.stock_remaining! })}
                            </span>
                          ) : null}
                          {item.is_morning_preorder_eligible ? (
                            <span className="font-mono-tabular text-[9px] font-bold uppercase tracking-[0.1em] px-1.5 py-0.5 bg-[#FEF3C7] text-[#92400E] border border-[#F59E0B]">
                              {tGuest(lang, "menu.morning")}
                            </span>
                          ) : null}
                        </div>

                        <h3 className="text-[14px] font-bold tracking-[-0.01em] text-[#0D0D0D] leading-[1.3]">
                          {item.name}
                        </h3>

                        {item.description ? (
                          <p className="text-[12px] text-[#52525B] mt-0.5 leading-[1.35]">
                            {item.description}
                          </p>
                        ) : null}

                        <p className="font-mono-tabular text-[13px] font-bold text-[#0D0D0D] mt-1.5">
                          {item.price > 0 ? formatInr(item.price) : tGuest(lang, "menu.free")}
                        </p>
                      </div>

                      <div className="shrink-0 pt-1">
                        {!item.is_available ? (
                          <span className="inline-flex items-center justify-center h-9 px-2.5 border border-[#D4D4D8] bg-[#F4F4F5] text-[#71717A] font-mono-tabular text-[10px] font-bold uppercase tracking-[0.08em]">
                            {tGuest(lang, "menu.outOfStock")}
                          </span>
                        ) : nightLockedRoomService ? (
                          <span className="inline-flex items-center justify-center h-9 px-2.5 border border-[#D97706] bg-[#FFFBEB] text-[#92400E] font-mono-tabular text-[9px] font-bold uppercase tracking-[0.08em]">
                            {tGuest(lang, "menu.callDesk")}
                          </span>
                        ) : nightLockedNoSlots ? (
                          <span className="inline-flex items-center justify-center h-9 px-2.5 border border-[#D4D4D8] bg-[#F4F4F5] text-[#71717A] font-mono-tabular text-[9px] font-bold uppercase tracking-[0.08em]">
                            {tGuest(lang, "menu.closed")}
                          </span>
                        ) : qty > 0 ? (
                          <div className="flex items-center border border-[#0A0A0A] bg-[#0A0A0A] text-white h-9">
                            <button
                              type="button"
                              aria-label={`Remove one ${item.name}`}
                              onClick={() => onRemove(item.id)}
                              className="w-8 h-full font-mono-tabular text-[15px] font-bold flex items-center justify-center"
                            >
                              −
                            </button>
                            <span className="w-7 text-center font-mono-tabular text-[12px] font-bold">
                              {qty}
                            </span>
                            <button
                              type="button"
                              aria-label={`Add one more ${item.name}`}
                              onClick={() => handleAddWithPairing(item.id)}
                              disabled={qty >= cap}
                              className="w-8 h-full font-mono-tabular text-[15px] font-bold flex items-center justify-center disabled:opacity-40"
                            >
                              +
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            disabled={disabled}
                            onClick={() => handleAddWithPairing(item.id)}
                            className="h-9 px-3.5 border border-[#0A0A0A] bg-white text-[#0A0A0A] font-mono-tabular text-[11px] font-bold uppercase tracking-[0.12em] hover:bg-[#0A0A0A] hover:text-white transition-colors"
                          >
                            {acceptingLiveOrders
                              ? tGuest(lang, "menu.add")
                              : tGuest(lang, "menu.addMorning")}
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Silent Push #2: Inline "Pair With" Micro-Strip */}
                    {showInlinePairings && inlinePairing ? (
                      <div
                        data-testid="inline-pairing-strip"
                        className="bg-[#FAFAFA] border-t border-[#EBEBEB] px-4 py-2.5"
                      >
                        <div className="flex items-center justify-between gap-2 mb-1.5">
                          <span className="font-mono-tabular text-[9px] font-bold uppercase tracking-[0.12em] text-[#52525B] truncate">
                            {tGuest(lang, "menu.pairWith", {
                              name: inlinePairing.anchorName.toUpperCase(),
                            })}
                          </span>
                          <button
                            type="button"
                            aria-label="Close suggestions"
                            onClick={() => setLastAddedItemId(null)}
                            className="font-mono-tabular text-[13px] font-bold text-[#71717A] px-1"
                          >
                            ×
                          </button>
                        </div>
                        <div className="flex gap-1.5 overflow-x-auto no-scrollbar">
                          {inlinePairing.items.map((sug) => (
                            <button
                              key={`pair-${sug.id}`}
                              type="button"
                              data-testid={`inline-pair-add-${sug.id}`}
                              onClick={() => onAdd(sug.id)}
                              className="shrink-0 h-8 px-2.5 border border-[#0A0A0A] bg-white text-[#0D0D0D] flex items-center gap-1.5 text-[11px] font-bold"
                            >
                              <span className="truncate max-w-[125px]">{sug.name}</span>
                              <span className="font-mono-tabular text-[10px] text-[#52525B]">
                                {sug.price > 0 ? formatInr(sug.price) : tGuest(lang, "menu.free")}
                              </span>
                              <span className="font-mono-tabular text-[12px] font-bold text-[#0A0A0A]">
                                +
                              </span>
                            </button>
                          ))}
                        </div>
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </div>
        ))
      )}

      {/* Collapsed Outside-Hours Scheduled Categories (View-Only) */}
      {scheduledClosedGroups.length > 0 ? (
        <div
          data-testid="scheduled-closed-categories"
          className="border-b-8 border-[#F4F4F5] px-4 py-3"
        >
          <button
            type="button"
            onClick={() => setScheduledOpen((v) => !v)}
            className="w-full flex items-center justify-between text-left py-1"
          >
            <div>
              <p className="font-mono-tabular text-[10px] font-bold uppercase tracking-[0.12em] text-[#71717A]">
                {tGuest(lang, "menu.closedForNow")}
              </p>
              <p className="text-[13px] font-bold text-[#52525B]">
                {scheduledClosedGroups.map((g) => `${g.name} · ${g.windowLabel}`).join(" / ")}
              </p>
            </div>
            <span className="font-mono-tabular text-[12px] font-bold text-[#71717A] pl-2">
              {scheduledOpen ? "−" : "+"}
            </span>
          </button>

          {scheduledOpen ? (
            <div className="mt-2 space-y-3 opacity-60">
              {scheduledClosedGroups.map((group) => (
                <div key={`sched-${group.id}`} className="border-t border-[#EBEBEB] pt-2">
                  <div className="flex items-center justify-between mb-1.5">
                    <span className="text-[13px] font-bold text-[#52525B]">{group.name}</span>
                    <span className="font-mono-tabular text-[9px] font-bold uppercase text-[#71717A]">
                      {group.windowLabel}
                    </span>
                  </div>
                  <div className="space-y-1">
                    {group.items.map((item) => (
                      <div
                        key={`sched-item-${item.id}`}
                        className="flex items-center justify-between text-[12px] text-[#52525B]"
                      >
                        <span className="flex items-center gap-1.5">
                          <DietaryIcon type={item.dietary} />
                          {item.name}
                        </span>
                        <span className="font-mono-tabular font-bold">
                          {item.price > 0 ? formatInr(item.price) : tGuest(lang, "menu.free")}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Floating MENU Jump Button */}
      <div
        className={`fixed left-1/2 -translate-x-1/2 w-full max-w-[440px] pointer-events-none z-30 flex justify-end px-4 ${
          totalCartItems > 0 ? "bottom-[76px]" : "bottom-4"
        }`}
      >
        <button
          type="button"
          data-testid="floating-menu-jump-btn"
          onClick={() => setJumpOpen(true)}
          className="pointer-events-auto h-11 px-4 bg-[#0A0A0A] text-white border border-[#222226] font-mono-tabular text-[11px] font-bold uppercase tracking-[0.16em] shadow-[0_6px_18px_rgba(0,0,0,0.35)]"
        >
          {tGuest(lang, "menu.floatingBtn")}
        </button>
      </div>

      {/* Category Jump Overlay */}
      {jumpOpen ? (
        <div
          className="fixed inset-0 z-50 bg-black/70 flex items-end justify-center"
          role="dialog"
          aria-modal="true"
          aria-label="Menu Categories"
          onClick={() => setJumpOpen(false)}
        >
          <div
            className="w-full max-w-[440px] max-h-[70vh] overflow-y-auto bg-[#0A0A0A] text-white border-t border-[#222226] p-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between pb-3 mb-2 border-b border-[#222226]">
              <span className="font-mono-tabular text-[10px] font-bold uppercase tracking-[0.16em] text-[#A1A1AA]">
                {tGuest(lang, "menu.jumpTitle")}
              </span>
              <button
                type="button"
                onClick={() => setJumpOpen(false)}
                className="font-mono-tabular text-[11px] font-bold uppercase text-white px-2 py-1 border border-[#222226]"
              >
                {tGuest(lang, "room.close")}
              </button>
            </div>
            <div className="divide-y divide-[#222226]">
              {grouped.map((group) => (
                <button
                  key={group.id}
                  type="button"
                  onClick={() => jumpToCategory(group.id)}
                  className="w-full py-3 flex items-center justify-between text-left hover:bg-[#121214]"
                >
                  <span className="text-[14px] font-bold text-white">{group.name}</span>
                  <span className="font-mono-tabular text-[12px] text-[#A1A1AA]">
                    {group.items.length}
                  </span>
                </button>
              ))}
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
}
