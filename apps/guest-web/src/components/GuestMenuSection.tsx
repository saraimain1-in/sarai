"use client";

import { useMemo, useRef, useState } from "react";
import { tGuest, type GuestLang } from "@/lib/guest-i18n";
import {
  formatInr,
  type GuestMenuCategoryDto,
  type GuestMenuItemDto,
} from "@/lib/guest-session";
import { DietaryIcon } from "./DietaryIcon";

interface GuestMenuSectionProps {
  lang?: GuestLang;
  categories: GuestMenuCategoryDto[];
  items: GuestMenuItemDto[];
  cart: Record<string, number>;
  acceptingLiveOrders: boolean;
  morningSlotsAvailable: boolean;
  onAdd: (itemId: string) => void;
  onRemove: (itemId: string) => void;
}

export function GuestMenuSection({
  lang = "en",
  categories,
  items,
  cart,
  acceptingLiveOrders,
  morningSlotsAvailable,
  onAdd,
  onRemove,
}: GuestMenuSectionProps) {
  const [vegOnly, setVegOnly] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [activeCatId, setActiveCatId] = useState<string>("all");
  const [jumpOpen, setJumpOpen] = useState(false);
  const pillScrollRef = useRef<HTMLDivElement | null>(null);

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const grouped = useMemo(() => {
    const catMap = new Map<string, GuestMenuCategoryDto>();
    for (const c of categories) catMap.set(c.id, c);

    const filtered = items.filter((it) => {
      if (vegOnly && it.dietary !== "veg") return false;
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

    for (const cat of categories) {
      const catItems = byCat.get(cat.id);
      if (catItems && catItems.length > 0) {
        groups.push({ id: cat.id, name: cat.name, items: catItems });
      }
    }

    const otherItems = byCat.get("other");
    if (otherItems && otherItems.length > 0) {
      groups.push({ id: "other", name: tGuest(lang, "menu.moreItems"), items: otherItems });
    }

    return groups;
  }, [categories, items, lang, normalizedQuery, vegOnly]);

  const totalCartItems = useMemo(
    () => Object.values(cart).reduce((sum, n) => sum + (n > 0 ? n : 0), 0),
    [cart],
  );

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
      {/* Sticky Search + Category Bar */}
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
            onClick={() => setVegOnly((v) => !v)}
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
            className="scroll-mt-[126px] border-b-8 border-[#F4F4F5]"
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
                const nightLockedRoomService =
                  !acceptingLiveOrders && item.department === "room_service";
                const nightLockedNoSlots =
                  !acceptingLiveOrders &&
                  item.department === "kitchen" &&
                  !morningSlotsAvailable;
                const disabled =
                  !item.is_available || nightLockedRoomService || nightLockedNoSlots;

                return (
                  <div
                    key={item.id}
                    data-testid={`menu-item-${item.id}`}
                    className={`px-4 py-3.5 flex items-start justify-between gap-3 ${
                      !item.is_available ? "opacity-55" : ""
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 mb-1">
                        <DietaryIcon type={item.dietary} />
                        {item.department === "room_service" ? (
                          <span className="font-mono-tabular text-[9px] font-bold uppercase tracking-[0.1em] px-1.5 py-0.5 bg-[#F4F4F5] text-[#0D0D0D] border border-[#D4D4D8]">
                            {tGuest(lang, "menu.rmSvc")}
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
                            onClick={() => onAdd(item.id)}
                            disabled={qty >= 20}
                            className="w-8 h-full font-mono-tabular text-[15px] font-bold flex items-center justify-center disabled:opacity-40"
                          >
                            +
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          disabled={disabled}
                          onClick={() => onAdd(item.id)}
                          className="h-9 px-3.5 border border-[#0A0A0A] bg-white text-[#0A0A0A] font-mono-tabular text-[11px] font-bold uppercase tracking-[0.12em] hover:bg-[#0A0A0A] hover:text-white transition-colors"
                        >
                          {acceptingLiveOrders ? tGuest(lang, "menu.add") : tGuest(lang, "menu.addMorning")}
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ))
      )}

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
