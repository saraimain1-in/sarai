import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import {
  ChevronDown,
  ChevronRight,
  Clock,
  Flame,
  Hash,
  Megaphone,
  Mic,
  Pencil,
  RotateCcw,
  Search,
  X,
} from "lucide-react-native";
import {
  SARAI_COLORS,
  SARAI_RADIUS,
  kitchenMenuBoardPayloadSchema,
  type KitchenMenuBoardPayload,
} from "@sarai/shared";
import { DietaryBadge } from "./DietaryBadge";
import { KitchenVoiceModal } from "./KitchenVoiceModal";
import { supabase } from "../lib/supabase";

type BoardRole = "owner" | "front_desk" | "kitchen";
type QuickFilter = "all" | "fresh" | "low" | "out";
type CategoryItem = KitchenMenuBoardPayload["categories"][number];
type MenuItemRow = KitchenMenuBoardPayload["items"][number];

interface KitchenMenuBoardProps {
  hotelId: string;
  role: BoardRole;
  departmentFilter?: "kitchen" | "room_service" | "all";
  compactHeader?: boolean;
  headerExtra?: React.ReactNode;
  footerExtra?: React.ReactNode;
  refreshSignal?: number;
}

export function KitchenMenuBoard({
  hotelId,
  role,
  departmentFilter = "all",
  compactHeader = false,
  headerExtra,
  footerExtra,
  refreshSignal = 0,
}: KitchenMenuBoardProps) {
  const [board, setBoard] = useState<KitchenMenuBoardPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<QuickFilter>("all");
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [toast, setToast] = useState<{ kind: "ok" | "err"; text: string } | null>(null);

  const [voiceOpen, setVoiceOpen] = useState(false);
  const [announceOpen, setAnnounceOpen] = useState(false);
  const [announceDraft, setAnnounceDraft] = useState("");

  // Category schedule / duration modal
  const [catTarget, setCatTarget] = useState<CategoryItem | null>(null);
  const [catFrom, setCatFrom] = useState("");
  const [catTo, setCatTo] = useState("");
  const [catPeakOnly, setCatPeakOnly] = useState(false);

  // Item quick stock picker modal
  const [stockTarget, setStockTarget] = useState<MenuItemRow | null>(null);

  // Item edit sheet (Desk / Owner only — never Kitchen!)
  const [editTarget, setEditTarget] = useState<MenuItemRow | null>(null);
  const [editPrice, setEditPrice] = useState("");
  const [editCore, setEditCore] = useState(false);
  const [editServicePref, setEditServicePref] = useState<"room_ok" | "dining_preferred">("room_ok");

  const showToast = useCallback((kind: "ok" | "err", text: string) => {
    setToast({ kind, text });
    setTimeout(() => {
      setToast((curr) => (curr?.text === text ? null : curr));
    }, 3500);
  }, []);

  const loadBoard = useCallback(async () => {
    try {
      const { data, error } = await supabase.rpc("get_kitchen_menu_board", {
        p_hotel_id: hotelId,
      });
      if (error || !data) {
        throw new Error(error?.message ?? "Failed to load kitchen board");
      }
      const parsed = kitchenMenuBoardPayloadSchema.parse(data);
      setBoard(parsed);
      setAnnounceDraft(parsed.hotel_kitchen_state.kitchen_announcement ?? "");
    } catch (err) {
      showToast("err", err instanceof Error ? err.message : "Could not load menu board");
    } finally {
      setLoading(false);
    }
  }, [hotelId, showToast]);

  useEffect(() => {
    void loadBoard();
  }, [loadBoard, refreshSignal]);

  const isRoomMode = departmentFilter === "room_service";

  const deptItems = useMemo(() => {
    const all = board?.items ?? [];
    if (departmentFilter === "all") return all;
    return all.filter((i) => i.department === departmentFilter);
  }, [board, departmentFilter]);

  const counts = useMemo(() => {
    return {
      all: deptItems.length,
      fresh: deptItems.filter((i) => i.is_featured_fresh).length,
      low: deptItems.filter((i) => typeof i.stock_remaining === "number" && i.stock_remaining > 0 && i.stock_remaining <= 5).length,
      out: deptItems.filter((i) => !i.is_available || !i.is_effectively_available).length,
      sched: board?.scheduled_actions.length ?? 0,
    };
  }, [board, deptItems]);

  const grouped = useMemo(() => {
    if (!board) return [];
    if (deptItems.length === 0) return [];
    const q = search.trim().toLowerCase();

    const filtered = deptItems.filter((it) => {
      if (!isRoomMode && filter === "fresh" && !it.is_featured_fresh) return false;
      if (!isRoomMode && filter === "low" && !(typeof it.stock_remaining === "number" && it.stock_remaining > 0 && it.stock_remaining <= 5)) return false;
      if (filter === "out" && it.is_available && it.is_effectively_available) return false;
      if (q) {
        const hay = `${it.name} ${it.category_name} ${it.ingredient_tags.join(" ")}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const deptCatIds = new Set(deptItems.map((i) => i.category_id).filter(Boolean));
    const byCat = new Map<string, MenuItemRow[]>();
    for (const it of filtered) {
      const key = it.category_id ?? "other";
      const arr = byCat.get(key) ?? [];
      arr.push(it);
      byCat.set(key, arr);
    }

    const sections: Array<{ category: CategoryItem | null; items: MenuItemRow[] }> = [];
    for (const cat of board.categories) {
      if (!deptCatIds.has(cat.id)) continue;
      const list = byCat.get(cat.id) ?? [];
      if (list.length > 0 || (!q && filter === "all")) {
        sections.push({ category: cat, items: list });
      }
    }
    const others = byCat.get("other");
    if (others && others.length > 0) {
      sections.push({ category: null, items: others });
    }
    return sections;
  }, [board, deptItems, filter, isRoomMode, search]);

  // Optimistic item ON/OFF
  const handleToggleItem = async (item: MenuItemRow) => {
    const nextAvail = !item.is_available;
    setBoard((prev) =>
      prev
        ? {
            ...prev,
            items: prev.items.map((i) =>
              i.id === item.id
                ? { ...i, is_available: nextAvail, is_effectively_available: nextAvail }
                : i,
            ),
          }
        : prev,
    );
    const { error } = await supabase.rpc("update_floating_menu_item", {
      p_hotel_id: hotelId,
      p_menu_item_id: item.id,
      p_is_available: nextAvail,
      p_off_duration: "today",
    });
    if (error) {
      showToast("err", error.message);
    }
    await loadBoard();
  };

  // Optimistic Fresh toggle
  const handleToggleFresh = async (item: MenuItemRow) => {
    const nextFresh = !item.is_featured_fresh;
    setBoard((prev) =>
      prev
        ? {
            ...prev,
            items: prev.items.map((i) =>
              i.id === item.id ? { ...i, is_featured_fresh: nextFresh } : i,
            ),
          }
        : prev,
    );
    const { error } = await supabase.rpc("update_floating_menu_item", {
      p_hotel_id: hotelId,
      p_menu_item_id: item.id,
      p_is_featured_fresh: nextFresh,
    });
    if (error) showToast("err", error.message);
    await loadBoard();
  };

  // Optimistic Ingredient chip toggle
  const handleIngredientChip = async (tag: string, allOff: boolean) => {
    const nextAvail = allOff;
    const { error } = await supabase.rpc("toggle_ingredient_group_availability", {
      p_hotel_id: hotelId,
      p_ingredient_tag: tag,
      p_is_available: nextAvail,
      p_off_duration: "today",
    });
    if (error) showToast("err", error.message);
    else showToast("ok", `${tag.toUpperCase()} turned ${nextAvail ? "ON" : "OFF (until 4 AM)"}.`);
    await loadBoard();
  };

  // Optimistic Category quick ON/OFF
  const handleQuickCategoryToggle = async (cat: CategoryItem) => {
    const isCurrentlyOpen = cat.effective_status === "open";
    const nextOverride = isCurrentlyOpen ? "closed_today" : "normal";
    const { error } = await supabase.rpc("set_category_availability_or_schedule", {
      p_hotel_id: hotelId,
      p_category_id: cat.id,
      p_override_status: nextOverride,
    });
    if (error) showToast("err", error.message);
    else showToast("ok", `${cat.name} → ${isCurrentlyOpen ? "OFF Today (4 AM)" : "ON"}`);
    await loadBoard();
  };

  const handleTurnAllOn = async () => {
    const { error } = await supabase.rpc("update_menu_item_price_or_stock", {
      p_hotel_id: hotelId,
      p_turn_all_on: true,
    });
    if (error) showToast("err", error.message);
    else showToast("ok", "All items & today's closures turned back ON.");
    await loadBoard();
  };

  const handleToggleBoardMode = async () => {
    if (!board) return;
    const nextMode =
      board.hotel_kitchen_state.kitchen_board_mode === "full_menu"
        ? "todays_board"
        : "full_menu";
    const { error } = await supabase.rpc("update_kitchen_board_and_dining_policy", {
      p_hotel_id: hotelId,
      p_kitchen_board_mode: nextMode,
    });
    if (error) showToast("err", error.message);
    else showToast("ok", nextMode === "todays_board" ? "Today's Kitchen Board ON." : "Full Menu restored.");
    await loadBoard();
  };

  const handleSaveAnnouncement = async (clear = false) => {
    const { error } = await supabase.rpc("update_kitchen_board_and_dining_policy", {
      p_hotel_id: hotelId,
      p_kitchen_announcement: clear ? undefined : announceDraft.trim(),
      p_clear_announcement: clear,
      p_announcement_duration_minutes: 180,
    });
    if (error) showToast("err", error.message);
    else showToast("ok", clear ? "Announcement cleared." : "Announcement live on guest QR menus.");
    setAnnounceOpen(false);
    await loadBoard();
  };

  const handleCancelScheduled = async (actionId: string) => {
    const { error } = await supabase.rpc("cancel_scheduled_menu_action", {
      p_hotel_id: hotelId,
      p_action_id: actionId,
    });
    if (error) showToast("err", error.message);
    else showToast("ok", "Scheduled switch cancelled.");
    await loadBoard();
  };

  const handleCategoryDuration = async (
    overrideStatus: "normal" | "closed_today" | "closed_until" | "closed_indefinite",
    days?: number,
  ) => {
    if (!catTarget) return;
    const until =
      overrideStatus === "closed_until" && days
        ? new Date(Date.now() + days * 86_400_000).toISOString()
        : undefined;
    const { error } = await supabase.rpc("set_category_availability_or_schedule", {
      p_hotel_id: hotelId,
      p_category_id: catTarget.id,
      p_override_status: overrideStatus,
      p_override_until: until,
      p_reason: overrideStatus === "closed_indefinite" ? "Closed for off-season" : undefined,
    });
    if (error) showToast("err", error.message);
    else showToast("ok", `${catTarget.name} updated.`);
    setCatTarget(null);
    await loadBoard();
  };

  const handleSaveCategorySchedule = async (clear = false) => {
    if (!catTarget) return;
    const { error } = await supabase.rpc("set_category_availability_or_schedule", {
      p_hotel_id: hotelId,
      p_category_id: catTarget.id,
      p_available_from_time: clear ? undefined : catFrom.trim() || undefined,
      p_available_to_time: clear ? undefined : catTo.trim() || undefined,
      p_clear_schedule: clear,
      p_peak_season_only: role === "owner" ? catPeakOnly : undefined,
    });
    if (error) showToast("err", error.message);
    else showToast("ok", clear ? "Daily hours cleared." : `${catTarget.name} schedule saved.`);
    setCatTarget(null);
    await loadBoard();
  };

  const handleSetStockCount = async (
    mode: { kind: "count"; count: number } | { kind: "unlimited" } | { kind: "indefinite_off" },
  ) => {
    if (!stockTarget) return;
    if (mode.kind === "count") {
      await supabase.rpc("update_floating_menu_item", {
        p_hotel_id: hotelId,
        p_menu_item_id: stockTarget.id,
        p_stock_remaining: mode.count,
      });
      showToast("ok", `${stockTarget.name}: ${mode.count} left.`);
    } else if (mode.kind === "unlimited") {
      await supabase.rpc("update_floating_menu_item", {
        p_hotel_id: hotelId,
        p_menu_item_id: stockTarget.id,
        p_is_available: true,
        p_clear_stock_limit: true,
      });
      showToast("ok", `${stockTarget.name}: Unlimited stock.`);
    } else {
      await supabase.rpc("update_floating_menu_item", {
        p_hotel_id: hotelId,
        p_menu_item_id: stockTarget.id,
        p_is_available: false,
        p_off_duration: "indefinite",
      });
      showToast("ok", `${stockTarget.name}: OFF until reopened.`);
    }
    setStockTarget(null);
    await loadBoard();
  };

  const handleSaveEditItem = async () => {
    if (!editTarget || role === "kitchen") return;
    const priceNum = Number.parseFloat(editPrice);
    if (Number.isFinite(priceNum) && priceNum >= 0 && priceNum !== editTarget.price) {
      const pErr = await supabase.rpc("update_menu_item_price_or_stock", {
        p_hotel_id: hotelId,
        p_menu_item_id: editTarget.id,
        p_new_price: priceNum,
      });
      if (pErr.error) {
        showToast("err", pErr.error.message);
        return;
      }
    }
    const mErr = await supabase.rpc("update_floating_menu_item", {
      p_hotel_id: hotelId,
      p_menu_item_id: editTarget.id,
      p_is_core_always_on: editCore,
      p_service_preference: editServicePref,
    });
    if (mErr.error) {
      showToast("err", mErr.error.message);
      return;
    }
    showToast("ok", `Saved ${editTarget.name}.`);
    setEditTarget(null);
    await loadBoard();
  };

  if (loading && !board) {
    return (
      <View style={styles.center}>
        <ActivityIndicator size="large" color="#0A0A0A" />
      </View>
    );
  }

  return (
    <View style={{ flex: 1 }}>
      {/* PITCH-BLACK COMMAND BAR */}
      <View style={[styles.darkBar, compactHeader && { paddingTop: 4 }]}>
        {isRoomMode ? (
          <View style={styles.roomFilterBar}>
            {(
              [
                { id: "all", label: `ALL (${counts.all})` },
                { id: "out", label: `OUT (${counts.out})` },
              ] as const
            ).map((p) => (
              <Pressable
                key={p.id}
                onPress={() => setFilter(p.id)}
                style={[styles.filterPill, filter === p.id && styles.filterPillActive]}
              >
                <Text style={[styles.filterText, filter === p.id && { color: "#0A0A0A" }]}>
                  {p.label}
                </Text>
              </Pressable>
            ))}
            {counts.out > 0 ? (
              <Pressable onPress={() => void handleTurnAllOn()} style={[styles.ctrlBtn, { flex: 0, paddingHorizontal: 10, marginLeft: "auto" }]}>
                <RotateCcw size={11} color="#FFFFFF" />
                <Text style={styles.ctrlBtnText}>ALL ON</Text>
              </Pressable>
            ) : null}
          </View>
        ) : (
          <>
            <Pressable onPress={() => setVoiceOpen(true)} style={styles.voiceCta}>
              <Mic size={18} color="#0A0A0A" />
              <Text style={styles.voiceCtaText}>SPEAK KITCHEN UPDATE</Text>
            </Pressable>

            {/* Quick controls row */}
            <View style={styles.quickCtrlRow}>
              <Pressable
                onPress={() => void handleToggleBoardMode()}
                style={[
                  styles.ctrlBtn,
                  board?.hotel_kitchen_state.kitchen_board_mode === "todays_board" && styles.ctrlBtnActive,
                ]}
              >
                <Text
                  style={[
                    styles.ctrlBtnText,
                    board?.hotel_kitchen_state.kitchen_board_mode === "todays_board" && { color: "#0A0A0A" },
                  ]}
                >
                  {board?.hotel_kitchen_state.kitchen_board_mode === "todays_board"
                    ? "TODAY'S BOARD ON"
                    : "FULL MENU"}
                </Text>
              </Pressable>

              <Pressable onPress={() => setAnnounceOpen(true)} style={styles.ctrlBtn}>
                <Megaphone size={11} color="#FFFFFF" />
                <Text style={styles.ctrlBtnText}>ANNOUNCE</Text>
              </Pressable>

              <Pressable onPress={() => void handleTurnAllOn()} style={styles.ctrlBtn}>
                <RotateCcw size={11} color="#FFFFFF" />
                <Text style={styles.ctrlBtnText}>ALL ON</Text>
              </Pressable>
            </View>

            {headerExtra ? <View style={{ marginTop: 8 }}>{headerExtra}</View> : null}

            {/* Status Filter Pills */}
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={{ gap: 6, paddingTop: 10 }}
            >
              {(
                [
                  { id: "all", label: `ALL (${counts.all})` },
                  { id: "fresh", label: `FRESH (${counts.fresh})` },
                  { id: "low", label: `LOW (${counts.low})` },
                  { id: "out", label: `OUT (${counts.out})` },
                ] as const
              ).map((p) => (
                <Pressable
                  key={p.id}
                  onPress={() => setFilter(p.id)}
                  style={[styles.filterPill, filter === p.id && styles.filterPillActive]}
                >
                  <Text style={[styles.filterText, filter === p.id && { color: "#0A0A0A" }]}>
                    {p.label}
                  </Text>
                </Pressable>
              ))}
            </ScrollView>

            {/* Dynamic Pan-India Ingredient Quick-Kill Chips */}
            {(board?.dynamic_ingredient_chips.length ?? 0) > 0 ? (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={{ gap: 6, paddingTop: 8 }}
              >
                {board!.dynamic_ingredient_chips.map((chip) => (
                  <Pressable
                    key={chip.tag}
                    onPress={() => void handleIngredientChip(chip.tag, chip.all_off)}
                    style={[styles.ingChip, chip.all_off && styles.ingChipOff]}
                  >
                    <Text style={[styles.ingChipText, chip.all_off && styles.ingChipTextOff]}>
                      {chip.tag.toUpperCase()} {chip.all_off ? "OFF" : `(${chip.count})`}
                    </Text>
                  </Pressable>
                ))}
              </ScrollView>
            ) : null}
          </>
        )}
      </View>

      {/* WHITE OPERATIONAL SHEET */}
      <View style={styles.lightSheet}>
        {toast ? (
          <View style={[styles.toast, toast.kind === "err" ? styles.toastErr : styles.toastOk]}>
            <Text style={toast.kind === "err" ? styles.toastErrText : styles.toastOkText}>
              {toast.text}
            </Text>
          </View>
        ) : null}

        {/* Upcoming Timed Switches */}
        {!isRoomMode && (board?.scheduled_actions.length ?? 0) > 0 ? (
          <View style={styles.schedStrip}>
            <Text style={styles.schedEyebrow}>UPCOMING TIMED SWITCHES ({board!.scheduled_actions.length})</Text>
            {board!.scheduled_actions.map((act) => {
              const dt = new Date(new Date(act.effective_at).getTime() + 5.5 * 3600_000);
              const hh = String(dt.getUTCHours()).padStart(2, "0");
              const mm = String(dt.getUTCMinutes()).padStart(2, "0");
              const targetLabel =
                act.category_id
                  ? board?.categories.find((c) => c.id === act.category_id)?.name ?? "Category"
                  : act.menu_item_id
                    ? board?.items.find((i) => i.id === act.menu_item_id)?.name ?? "Item"
                    : act.ingredient_tag ?? "Kitchen";
              return (
                <View key={act.id} style={styles.schedRow}>
                  <Clock size={12} color="#1D4ED8" />
                  <Text style={styles.schedText}>
                    {hh}:{mm} IST · {targetLabel} → {act.action_type.replace(/_/g, " ").toUpperCase()}
                  </Text>
                  <Pressable onPress={() => void handleCancelScheduled(act.id)}>
                    <X size={14} color="#52525B" />
                  </Pressable>
                </View>
              );
            })}
          </View>
        ) : null}

        {/* Instant Search */}
        <View style={styles.searchRow}>
          <Search size={14} color="#71717A" />
          <TextInput
            style={styles.searchInput}
            value={search}
            onChangeText={setSearch}
            placeholder="Search dish or category..."
            placeholderTextColor="#71717A"
          />
          {search ? (
            <Pressable onPress={() => setSearch("")}>
              <X size={15} color="#0A0A0A" />
            </Pressable>
          ) : null}
        </View>

        {/* Collapsible Category Accordion Cards */}
        <ScrollView contentContainerStyle={{ paddingHorizontal: 14, paddingBottom: 36 }}>
          {grouped.length === 0 ? (
            <Text style={styles.emptyText}>
              {search.trim() || filter !== "all"
                ? "No matching items found."
                : isRoomMode
                  ? "No room items yet. Tap + ADD ITEM above to add blankets, heater, water, or towels."
                  : "No kitchen items yet. Tap SCAN MENU or + ADD ITEM above to add your dishes."}
            </Text>
          ) : (
            grouped.map((sec) => {
              const cat = sec.category;
              const catKey = cat?.id ?? "other";
              const isCollapsed = Boolean(collapsed[catKey]) && !search.trim();
              const onCount = sec.items.filter((i) => i.is_available && i.is_effectively_available).length;
              const isClosed = cat && cat.effective_status !== "open";
              const staffLongTermClosed =
                role === "owner" &&
                cat &&
                (cat.override_status === "closed_indefinite" || cat.override_status === "closed_until") &&
                cat.override_updated_by_role &&
                cat.override_updated_by_role !== "owner";

              return (
                <View key={catKey} style={styles.catCard}>
                  <View style={[styles.catHeader, isClosed && styles.catHeaderClosed]}>
                    <Pressable
                      onPress={() => setCollapsed((p) => ({ ...p, [catKey]: !p[catKey] }))}
                      style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: 6 }}
                    >
                      {isCollapsed ? (
                        <ChevronRight size={15} color="#0D0D0D" />
                      ) : (
                        <ChevronDown size={15} color="#0D0D0D" />
                      )}
                      <View style={{ flex: 1 }}>
                        <Text style={styles.catName} numberOfLines={1}>
                          {cat?.name ?? "General"}
                        </Text>
                        <Text style={styles.catMeta}>
                          {onCount}/{sec.items.length} ON
                          {cat?.available_from_time && cat?.available_to_time
                            ? ` · ${cat.available_from_time}–${cat.available_to_time}`
                            : ""}
                          {cat?.peak_season_only ? " · PEAK ONLY" : ""}
                          {cat?.override_status === "closed_indefinite" ? " · OFF-SEASON" : ""}
                          {cat?.override_status === "closed_today" ? " · OFF TODAY" : ""}
                        </Text>
                        {staffLongTermClosed ? (
                          <Text style={styles.ownerWarn}>
                            CLOSED BY {cat!.override_updated_by_role!.replace("_", " ").toUpperCase()}
                          </Text>
                        ) : null}
                      </View>
                    </Pressable>

                    {cat ? (
                      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                        <Pressable
                          onPress={() => {
                            setCatTarget(cat);
                            setCatFrom(cat.available_from_time ?? "");
                            setCatTo(cat.available_to_time ?? "");
                            setCatPeakOnly(cat.peak_season_only);
                          }}
                          style={styles.catIconBtn}
                        >
                          <Clock size={13} color="#0D0D0D" />
                        </Pressable>
                        <Pressable
                          onPress={() => void handleQuickCategoryToggle(cat)}
                          style={[styles.catToggle, isClosed ? styles.toggleOff : styles.toggleOn]}
                        >
                          <Text style={[styles.toggleText, isClosed ? styles.toggleOffText : styles.toggleOnText]}>
                            {isClosed ? "OFF" : "ON"}
                          </Text>
                        </Pressable>
                      </View>
                    ) : null}
                  </View>

                  {!isCollapsed
                    ? sec.items.map((item) => (
                        <View key={item.id} style={styles.itemRow}>
                          <View style={{ flex: 1, minWidth: 0 }}>
                            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                              <DietaryBadge dietary={item.dietary} />
                              <Text
                                style={[
                                  styles.itemName,
                                  (!item.is_available || !item.is_effectively_available) && { color: "#A1A1AA" },
                                ]}
                                numberOfLines={1}
                              >
                                {item.name}
                              </Text>
                            </View>
                            <View style={styles.badgeRow}>
                              <Text style={styles.itemPrice}>
                                {item.price > 0 ? `₹${item.price}` : "FREE"}
                              </Text>
                              {item.is_featured_fresh ? (
                                <Text style={[styles.miniTag, styles.tagFresh]}>FRESH</Text>
                              ) : null}
                              {typeof item.stock_remaining === "number" ? (
                                <Text style={[styles.miniTag, styles.tagLow]}>{item.stock_remaining} LEFT</Text>
                              ) : null}
                              {item.is_force_on_exception ? (
                                <Text style={[styles.miniTag, styles.tagForce]}>PINNED ON</Text>
                              ) : null}
                              {item.is_core_always_on ? (
                                <Text style={styles.miniTag}>CORE</Text>
                              ) : null}
                              {item.service_preference === "dining_preferred" ? (
                                <Text style={styles.miniTag}>DINE</Text>
                              ) : null}
                            </View>
                          </View>

                          <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
                            {item.department === "kitchen" ? (
                              <>
                                <Pressable
                                  onPress={() => void handleToggleFresh(item)}
                                  style={[styles.miniBtn, item.is_featured_fresh && styles.miniBtnFresh]}
                                >
                                  <Flame
                                    size={13}
                                    color={item.is_featured_fresh ? "#92400E" : "#71717A"}
                                  />
                                </Pressable>
                                <Pressable
                                  onPress={() => setStockTarget(item)}
                                  style={[styles.miniBtn, item.stock_remaining != null && styles.miniBtnFresh]}
                                >
                                  <Hash
                                    size={13}
                                    color={item.stock_remaining != null ? "#92400E" : "#71717A"}
                                  />
                                </Pressable>
                              </>
                            ) : null}
                            {role !== "kitchen" ? (
                              <Pressable
                                onPress={() => {
                                  setEditTarget(item);
                                  setEditPrice(String(item.price));
                                  setEditCore(item.is_core_always_on);
                                  setEditServicePref(item.service_preference);
                                }}
                                style={styles.miniBtn}
                              >
                                <Pencil size={12} color="#52525B" />
                              </Pressable>
                            ) : null}
                            <Pressable
                              onPress={() => void handleToggleItem(item)}
                              style={[
                                styles.toggle,
                                item.is_available ? styles.toggleOn : styles.toggleOff,
                              ]}
                            >
                              <Text
                                style={[
                                  styles.toggleText,
                                  item.is_available ? styles.toggleOnText : styles.toggleOffText,
                                ]}
                              >
                                {item.is_available ? "ON" : "OFF"}
                              </Text>
                            </Pressable>
                          </View>
                        </View>
                      ))
                    : null}
                </View>
              );
            })
          )}
          {footerExtra ? footerExtra : null}
        </ScrollView>
      </View>

      {/* Voice Modal */}
      {board ? (
        <KitchenVoiceModal
          visible={voiceOpen}
          hotelId={hotelId}
          board={board}
          onClose={() => setVoiceOpen(false)}
          onApplied={(msg) => {
            showToast("ok", msg);
            void loadBoard();
          }}
        />
      ) : null}

      {/* Category Duration & Schedule Modal */}
      <Modal visible={Boolean(catTarget)} transparent animationType="fade" onRequestClose={() => setCatTarget(null)}>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalBox}>
            <Text style={styles.modalEyebrow}>CATEGORY CONTROL</Text>
            <Text style={styles.modalTitle}>{catTarget?.name}</Text>

            <View style={styles.modalBtnGrid}>
              <Pressable onPress={() => void handleCategoryDuration("normal")} style={styles.modalChip}>
                <Text style={styles.modalChipText}>OPEN NOW</Text>
              </Pressable>
              <Pressable onPress={() => void handleCategoryDuration("closed_today")} style={styles.modalChip}>
                <Text style={styles.modalChipText}>OFF TODAY (4 AM)</Text>
              </Pressable>
              <Pressable onPress={() => void handleCategoryDuration("closed_until", 7)} style={styles.modalChip}>
                <Text style={styles.modalChipText}>OFF 1 WEEK</Text>
              </Pressable>
              <Pressable onPress={() => void handleCategoryDuration("closed_until", 30)} style={styles.modalChip}>
                <Text style={styles.modalChipText}>OFF 1 MONTH</Text>
              </Pressable>
              <Pressable onPress={() => void handleCategoryDuration("closed_indefinite")} style={[styles.modalChip, { borderColor: "#991B1B" }]}>
                <Text style={[styles.modalChipText, { color: "#991B1B" }]}>OFF-SEASON (UNTIL REOPENED)</Text>
              </Pressable>
            </View>

            <Text style={[styles.modalEyebrow, { marginTop: 12 }]}>DAILY SERVING HOURS (24H HH:MM)</Text>
            <View style={{ flexDirection: "row", gap: 8, marginTop: 6 }}>
              <TextInput style={styles.modalInput} value={catFrom} onChangeText={setCatFrom} placeholder="07:00" placeholderTextColor="#71717A" />
              <TextInput style={styles.modalInput} value={catTo} onChangeText={setCatTo} placeholder="11:00" placeholderTextColor="#71717A" />
            </View>

            {role === "owner" ? (
              <Pressable
                onPress={() => setCatPeakOnly((v) => !v)}
                style={[styles.modalChip, { marginTop: 8 }, catPeakOnly && { backgroundColor: "#0A0A0A" }]}
              >
                <Text style={[styles.modalChipText, catPeakOnly && { color: "#FFFFFF" }]}>
                  {catPeakOnly ? "✓ PEAK SEASON ONLY" : "PEAK SEASON ONLY (OFF)"}
                </Text>
              </Pressable>
            ) : null}

            <View style={{ flexDirection: "row", gap: 8, marginTop: 14 }}>
              <Pressable onPress={() => void handleSaveCategorySchedule(false)} style={[styles.modalPrimary, { flex: 1 }]}>
                <Text style={styles.modalPrimaryText}>SAVE HOURS</Text>
              </Pressable>
              <Pressable onPress={() => void handleSaveCategorySchedule(true)} style={styles.modalSecondary}>
                <Text style={styles.modalSecondaryText}>CLEAR</Text>
              </Pressable>
              <Pressable onPress={() => setCatTarget(null)} style={styles.modalSecondary}>
                <Text style={styles.modalSecondaryText}>CLOSE</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>

      {/* Plate Count Quick Picker Modal */}
      <Modal visible={Boolean(stockTarget)} transparent animationType="fade" onRequestClose={() => setStockTarget(null)}>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalBox}>
            <Text style={styles.modalEyebrow}>PORTIONS LEFT TODAY</Text>
            <Text style={styles.modalTitle}>{stockTarget?.name}</Text>
            <View style={styles.modalBtnGrid}>
              {[1, 2, 3, 5, 8].map((n) => (
                <Pressable key={n} onPress={() => void handleSetStockCount({ kind: "count", count: n })} style={styles.modalChip}>
                  <Text style={styles.modalChipText}>{n} LEFT</Text>
                </Pressable>
              ))}
              <Pressable onPress={() => void handleSetStockCount({ kind: "unlimited" })} style={[styles.modalChip, { borderColor: "#15803D" }]}>
                <Text style={[styles.modalChipText, { color: "#15803D" }]}>∞ UNLIMITED</Text>
              </Pressable>
              <Pressable onPress={() => void handleSetStockCount({ kind: "indefinite_off" })} style={[styles.modalChip, { borderColor: "#991B1B" }]}>
                <Text style={[styles.modalChipText, { color: "#991B1B" }]}>OFF INDEFINITE</Text>
              </Pressable>
            </View>
            <Pressable onPress={() => setStockTarget(null)} style={[styles.modalSecondary, { marginTop: 12, alignItems: "center" }]}>
              <Text style={styles.modalSecondaryText}>CANCEL</Text>
            </Pressable>
          </View>
        </View>
      </Modal>

      {/* Announcement Modal */}
      <Modal visible={announceOpen} transparent animationType="fade" onRequestClose={() => setAnnounceOpen(false)}>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalBox}>
            <Text style={styles.modalEyebrow}>LIVE GUEST QR BANNER (3 HRS)</Text>
            <Text style={styles.modalTitle}>Kitchen Announcement</Text>
            <TextInput
              style={[styles.modalInput, { minHeight: 72, marginTop: 8 }]}
              value={announceDraft}
              onChangeText={setAnnounceDraft}
              placeholder="e.g. Hot dinner in Dining Hall 8:00–10:00 PM — Fresh Dal Makhani!"
              placeholderTextColor="#71717A"
              multiline
              maxLength={220}
            />
            <View style={{ flexDirection: "row", gap: 8, marginTop: 12 }}>
              <Pressable onPress={() => void handleSaveAnnouncement(false)} style={[styles.modalPrimary, { flex: 1 }]}>
                <Text style={styles.modalPrimaryText}>POST</Text>
              </Pressable>
              <Pressable onPress={() => void handleSaveAnnouncement(true)} style={styles.modalSecondary}>
                <Text style={styles.modalSecondaryText}>CLEAR</Text>
              </Pressable>
              <Pressable onPress={() => setAnnounceOpen(false)} style={styles.modalSecondary}>
                <Text style={styles.modalSecondaryText}>CLOSE</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>

      {/* Item Edit Sheet (Desk & Owner Only) */}
      <Modal visible={Boolean(editTarget)} transparent animationType="fade" onRequestClose={() => setEditTarget(null)}>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalBox}>
            <Text style={styles.modalEyebrow}>EDIT DISH (LOGGED)</Text>
            <Text style={styles.modalTitle}>{editTarget?.name}</Text>
            <Text style={[styles.modalEyebrow, { marginTop: 10 }]}>PRICE (₹)</Text>
            <TextInput
              style={[styles.modalInput, { marginTop: 4 }]}
              value={editPrice}
              onChangeText={(v) => setEditPrice(v.replace(/[^0-9.]/g, ""))}
              keyboardType="decimal-pad"
            />
            <View style={{ flexDirection: "row", gap: 6, marginTop: 10 }}>
              <Pressable
                onPress={() => setEditServicePref("room_ok")}
                style={[styles.modalChip, { flex: 1 }, editServicePref === "room_ok" && { backgroundColor: "#0A0A0A" }]}
              >
                <Text style={[styles.modalChipText, editServicePref === "room_ok" && { color: "#FFFFFF" }]}>ROOM OK</Text>
              </Pressable>
              <Pressable
                onPress={() => setEditServicePref("dining_preferred")}
                style={[styles.modalChip, { flex: 1 }, editServicePref === "dining_preferred" && { backgroundColor: "#0A0A0A" }]}
              >
                <Text style={[styles.modalChipText, editServicePref === "dining_preferred" && { color: "#FFFFFF" }]}>DINING PREFERRED</Text>
              </Pressable>
            </View>
            <Pressable
              onPress={() => setEditCore((v) => !v)}
              style={[styles.modalChip, { marginTop: 8 }, editCore && { backgroundColor: "#0A0A0A" }]}
            >
              <Text style={[styles.modalChipText, editCore && { color: "#FFFFFF" }]}>
                {editCore ? "✓ CORE ALWAYS-ON (TODAY'S BOARD)" : "CORE ALWAYS-ON (OFF)"}
              </Text>
            </Pressable>
            <View style={{ flexDirection: "row", gap: 8, marginTop: 14 }}>
              <Pressable onPress={() => void handleSaveEditItem()} style={[styles.modalPrimary, { flex: 1 }]}>
                <Text style={styles.modalPrimaryText}>SAVE</Text>
              </Pressable>
              <Pressable onPress={() => setEditTarget(null)} style={styles.modalSecondary}>
                <Text style={styles.modalSecondaryText}>CANCEL</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: "#FFFFFF" },
  darkBar: { backgroundColor: SARAI_COLORS.canvasDark, paddingHorizontal: 14, paddingBottom: 12 },
  roomFilterBar: { flexDirection: "row", alignItems: "center", gap: 6, paddingTop: 4 },
  voiceCta: {
    backgroundColor: "#FCD34D",
    paddingVertical: 13,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    borderRadius: SARAI_RADIUS.none,
  },
  voiceCtaText: { fontFamily: "JetBrainsMono_700Bold", fontSize: 12, letterSpacing: 1, color: "#0A0A0A" },
  quickCtrlRow: { flexDirection: "row", gap: 6, marginTop: 8 },
  ctrlBtn: {
    flex: 1,
    borderWidth: 1,
    borderColor: "#3F3F46",
    paddingVertical: 8,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
  },
  ctrlBtnActive: { backgroundColor: "#FCD34D", borderColor: "#FCD34D" },
  ctrlBtnText: { fontFamily: "JetBrainsMono_700Bold", fontSize: 9, letterSpacing: 0.6, color: "#FFFFFF" },
  filterPill: { borderWidth: 1, borderColor: "#3F3F46", paddingHorizontal: 10, paddingVertical: 5 },
  filterPillActive: { backgroundColor: "#FFFFFF", borderColor: "#FFFFFF" },
  filterText: { fontFamily: "JetBrainsMono_700Bold", fontSize: 9, color: "#D4D4D8" },
  ingChip: { borderWidth: 1, borderColor: "#52525B", backgroundColor: "#18181B", paddingHorizontal: 9, paddingVertical: 5 },
  ingChipOff: { backgroundColor: "#7F1D1D", borderColor: "#FCA5A5" },
  ingChipText: { fontFamily: "JetBrainsMono_600SemiBold", fontSize: 9, color: "#FFFFFF" },
  ingChipTextOff: { color: "#FECACA" },
  lightSheet: { flex: 1, backgroundColor: "#FFFFFF" },
  toast: { marginHorizontal: 14, marginTop: 10, padding: 8, borderWidth: 1 },
  toastOk: { backgroundColor: "#DCFCE7", borderColor: "#86EFAC" },
  toastErr: { backgroundColor: "#FEF2F2", borderColor: "#FCA5A5" },
  toastOkText: { fontFamily: "PlusJakartaSans_600SemiBold", fontSize: 12, color: "#166534" },
  toastErrText: { fontFamily: "PlusJakartaSans_600SemiBold", fontSize: 12, color: "#991B1B" },
  schedStrip: { marginHorizontal: 14, marginTop: 10, padding: 10, backgroundColor: "#EFF6FF", borderWidth: 1, borderColor: "#93C5FD", gap: 4 },
  schedEyebrow: { fontFamily: "JetBrainsMono_700Bold", fontSize: 9, color: "#1D4ED8", letterSpacing: 0.8 },
  schedRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  schedText: { flex: 1, fontFamily: "PlusJakartaSans_600SemiBold", fontSize: 11, color: "#1E3A8A" },
  searchRow: {
    margin: 14,
    borderWidth: 1,
    borderColor: "#0A0A0A",
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 10,
    gap: 8,
  },
  searchInput: { flex: 1, height: 40, fontFamily: "PlusJakartaSans_500Medium", fontSize: 13, color: "#0D0D0D" },
  emptyText: { textAlign: "center", marginTop: 24, fontFamily: "PlusJakartaSans_500Medium", fontSize: 13, color: "#71717A" },
  catCard: { borderWidth: 1, borderColor: "#E4E4E7", marginBottom: 10 },
  catHeader: { flexDirection: "row", alignItems: "center", backgroundColor: "#FAFAFA", paddingHorizontal: 10, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: "#E4E4E7" },
  catHeaderClosed: { backgroundColor: "#FEF2F2" },
  catName: { fontFamily: "PlusJakartaSans_800ExtraBold", fontSize: 14, color: "#0D0D0D" },
  catMeta: { fontFamily: "JetBrainsMono_600SemiBold", fontSize: 9, color: "#71717A", marginTop: 1 },
  ownerWarn: { fontFamily: "JetBrainsMono_700Bold", fontSize: 9, color: "#B45309", marginTop: 2 },
  catIconBtn: { width: 30, height: 30, borderWidth: 1, borderColor: "#D4D4D8", backgroundColor: "#FFFFFF", alignItems: "center", justifyContent: "center" },
  catToggle: { paddingHorizontal: 10, height: 30, justifyContent: "center", borderWidth: 1 },
  itemRow: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 10, paddingVertical: 10, borderTopWidth: 1, borderTopColor: "#F4F4F5" },
  itemName: { fontFamily: "PlusJakartaSans_700Bold", fontSize: 13, color: "#0D0D0D", flexShrink: 1 },
  badgeRow: { flexDirection: "row", alignItems: "center", gap: 5, flexWrap: "wrap", marginTop: 3 },
  itemPrice: { fontFamily: "JetBrainsMono_700Bold", fontSize: 11, color: "#52525B" },
  miniTag: { fontFamily: "JetBrainsMono_700Bold", fontSize: 8, color: "#52525B", backgroundColor: "#F4F4F5", paddingHorizontal: 4, paddingVertical: 1, borderWidth: 1, borderColor: "#E4E4E7" },
  tagFresh: { backgroundColor: "#FEF3C7", borderColor: "#F59E0B", color: "#92400E" },
  tagLow: { backgroundColor: "#FEF2F2", borderColor: "#FCA5A5", color: "#991B1B" },
  tagForce: { backgroundColor: "#DCFCE7", borderColor: "#86EFAC", color: "#166534" },
  miniBtn: { width: 28, height: 30, borderWidth: 1, borderColor: "#E4E4E7", alignItems: "center", justifyContent: "center", backgroundColor: "#FFFFFF" },
  miniBtnFresh: { backgroundColor: "#FEF3C7", borderColor: "#F59E0B" },
  toggle: { paddingHorizontal: 10, height: 30, justifyContent: "center", borderWidth: 1 },
  toggleOn: { backgroundColor: "#DCFCE7", borderColor: "#86EFAC" },
  toggleOff: { backgroundColor: "#FEF2F2", borderColor: "#FCA5A5" },
  toggleText: { fontFamily: "JetBrainsMono_700Bold", fontSize: 10 },
  toggleOnText: { color: "#166534" },
  toggleOffText: { color: "#991B1B" },
  modalBackdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.7)", justifyContent: "center", padding: 18 },
  modalBox: { backgroundColor: "#FFFFFF", borderWidth: 2, borderColor: "#0A0A0A", padding: 16 },
  modalEyebrow: { fontFamily: "JetBrainsMono_700Bold", fontSize: 9, letterSpacing: 1.2, color: "#71717A" },
  modalTitle: { fontFamily: "PlusJakartaSans_800ExtraBold", fontSize: 18, color: "#0D0D0D", marginTop: 2, marginBottom: 10 },
  modalBtnGrid: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  modalChip: { borderWidth: 1, borderColor: "#D4D4D8", paddingHorizontal: 10, paddingVertical: 8, alignItems: "center" },
  modalChipText: { fontFamily: "JetBrainsMono_700Bold", fontSize: 10, color: "#0D0D0D" },
  modalInput: { flex: 1, borderWidth: 1, borderColor: "#0A0A0A", paddingHorizontal: 10, paddingVertical: 8, fontFamily: "JetBrainsMono_600SemiBold", fontSize: 13, color: "#0D0D0D" },
  modalPrimary: { backgroundColor: "#0A0A0A", paddingVertical: 11, alignItems: "center" },
  modalPrimaryText: { fontFamily: "JetBrainsMono_700Bold", fontSize: 11, color: "#FFFFFF" },
  modalSecondary: { borderWidth: 1, borderColor: "#D4D4D8", paddingHorizontal: 12, paddingVertical: 11 },
  modalSecondaryText: { fontFamily: "JetBrainsMono_700Bold", fontSize: 11, color: "#52525B" },
});
