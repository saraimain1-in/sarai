import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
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
  RotateCcw,
  Search,
  X,
} from "lucide-react-native";
import {
  kitchenMenuBoardPayloadSchema,
  SARAI_V2_COLORS,
  SARAI_V2_RADIUS,
  type KitchenMenuBoardPayload,
} from "@sarai/shared";
import { DietaryBadge } from "./DietaryBadge";
import { KitchenVoiceModal } from "./KitchenVoiceModal";
import {
  AlertBanner,
  BottomSheet,
  Button,
  Card,
  Input,
  Pill,
  ToggleSwitch,
} from "./ui";
import { useI18n } from "../lib/i18n";
import {
  extractActiveMenuUpdates,
  type ActiveMenuUpdateChip,
} from "../lib/menu-active-updates";
import { supabase } from "../lib/supabase";

type BoardRole = "owner" | "front_desk" | "kitchen";
type QuickFilter = "all" | "active" | "fresh" | "low" | "out";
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
  headerExtra,
  footerExtra,
  refreshSignal = 0,
}: KitchenMenuBoardProps) {
  const { fonts, lang } = useI18n();
  const [board, setBoard] = useState<KitchenMenuBoardPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<QuickFilter>("all");
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [toast, setToast] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const [clearingAll, setClearingAll] = useState(false);

  const [voiceOpen, setVoiceOpen] = useState(false);
  const [announceOpen, setAnnounceOpen] = useState(false);
  const [announceDraft, setAnnounceDraft] = useState("");

  // Category schedule / duration sheet
  const [catTarget, setCatTarget] = useState<CategoryItem | null>(null);
  const [catFrom, setCatFrom] = useState("");
  const [catTo, setCatTo] = useState("");
  const [catPeakOnly, setCatPeakOnly] = useState(false);

  // Item quick stock picker sheet
  const [stockTarget, setStockTarget] = useState<MenuItemRow | null>(null);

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

  const activeUpdates = useMemo(
    () => extractActiveMenuUpdates(board, departmentFilter),
    [board, departmentFilter],
  );

  const activeItemIds = useMemo(
    () =>
      new Set(
        activeUpdates
          .filter((c) => c.kind !== "category_off")
          .map((c) => c.targetId),
      ),
    [activeUpdates],
  );

  const activeCatIds = useMemo(
    () =>
      new Set(
        activeUpdates
          .filter((c) => c.kind === "category_off")
          .map((c) => c.targetId),
      ),
    [activeUpdates],
  );

  const counts = useMemo(() => {
    return {
      all: deptItems.length,
      active: activeUpdates.length,
      fresh: deptItems.filter((i) => i.is_featured_fresh).length,
      low: deptItems.filter(
        (i) => typeof i.stock_remaining === "number" && i.stock_remaining > 0 && i.stock_remaining <= 5,
      ).length,
      out: deptItems.filter((i) => !i.is_available || !i.is_effectively_available).length,
    };
  }, [activeUpdates.length, deptItems]);

  const grouped = useMemo(() => {
    if (!board || deptItems.length === 0) return [];
    const q = search.trim().toLowerCase();

    const filtered = deptItems.filter((it) => {
      if (filter === "active") {
        if (!activeItemIds.has(it.id) && !(it.category_id && activeCatIds.has(it.category_id))) {
          return false;
        }
      }
      if (!isRoomMode && filter === "fresh" && !it.is_featured_fresh) return false;
      if (
        !isRoomMode &&
        filter === "low" &&
        !(typeof it.stock_remaining === "number" && it.stock_remaining > 0 && it.stock_remaining <= 5)
      ) {
        return false;
      }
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
  }, [activeCatIds, activeItemIds, board, deptItems, filter, isRoomMode, search]);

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
    if (error) showToast("err", error.message);
    await loadBoard();
  };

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

  const handleRemoveActiveChip = async (chip: ActiveMenuUpdateChip) => {
    try {
      if (chip.kind === "fresh") {
        const { error } = await supabase.rpc("update_floating_menu_item", {
          p_hotel_id: hotelId,
          p_menu_item_id: chip.targetId,
          p_is_featured_fresh: false,
        });
        if (error) throw new Error(error.message);
      } else if (chip.kind === "limited") {
        const { error } = await supabase.rpc("update_floating_menu_item", {
          p_hotel_id: hotelId,
          p_menu_item_id: chip.targetId,
          p_is_available: true,
          p_clear_stock_limit: true,
        });
        if (error) throw new Error(error.message);
      } else if (chip.kind === "item_off") {
        const { error } = await supabase.rpc("update_floating_menu_item", {
          p_hotel_id: hotelId,
          p_menu_item_id: chip.targetId,
          p_is_available: true,
        });
        if (error) throw new Error(error.message);
      } else if (chip.kind === "category_off") {
        const { error } = await supabase.rpc("set_category_availability_or_schedule", {
          p_hotel_id: hotelId,
          p_category_id: chip.targetId,
          p_override_status: "normal",
        });
        if (error) throw new Error(error.message);
      }
      showToast("ok", `${chip.label} reset to normal.`);
    } catch (err) {
      showToast("err", err instanceof Error ? err.message : "Could not reset update");
    }
    await loadBoard();
  };

  const handleClearAllUpdates = async () => {
    setClearingAll(true);
    try {
      await supabase.rpc("update_menu_item_price_or_stock", {
        p_hotel_id: hotelId,
        p_turn_all_on: true,
      });

      const resetCalls: Promise<unknown>[] = [];
      for (const chip of activeUpdates) {
        if (chip.kind === "fresh") {
          resetCalls.push(
            supabase.rpc("update_floating_menu_item", {
              p_hotel_id: hotelId,
              p_menu_item_id: chip.targetId,
              p_is_featured_fresh: false,
            }) as unknown as Promise<unknown>,
          );
        } else if (chip.kind === "limited") {
          resetCalls.push(
            supabase.rpc("update_floating_menu_item", {
              p_hotel_id: hotelId,
              p_menu_item_id: chip.targetId,
              p_is_available: true,
              p_clear_stock_limit: true,
            }) as unknown as Promise<unknown>,
          );
        } else if (chip.kind === "category_off") {
          resetCalls.push(
            supabase.rpc("set_category_availability_or_schedule", {
              p_hotel_id: hotelId,
              p_category_id: chip.targetId,
              p_override_status: "normal",
            }) as unknown as Promise<unknown>,
          );
        } else if (chip.kind === "item_off") {
          resetCalls.push(
            supabase.rpc("update_floating_menu_item", {
              p_hotel_id: hotelId,
              p_menu_item_id: chip.targetId,
              p_is_available: true,
            }) as unknown as Promise<unknown>,
          );
        }
      }
      await Promise.all(resetCalls);
      if (filter === "active") setFilter("all");
      showToast("ok", "All items & categories reset to normal.");
      await loadBoard();
    } catch (err) {
      showToast("err", err instanceof Error ? err.message : "Could not reset all");
    } finally {
      setClearingAll(false);
    }
  };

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

  const handleQuickCategoryToggle = async (cat: CategoryItem) => {
    const isCurrentlyOpen = cat.effective_status === "open";
    const nextOverride = isCurrentlyOpen ? "closed_today" : "normal";
    const { error } = await supabase.rpc("set_category_availability_or_schedule", {
      p_hotel_id: hotelId,
      p_category_id: cat.id,
      p_override_status: nextOverride,
    });
    if (error) showToast("err", error.message);
    else showToast("ok", `${cat.name} → ${isCurrentlyOpen ? "OFF today (auto-opens 4 AM)" : "ON"}`);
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

  if (loading && !board) {
    return (
      <View style={styles.center}>
        <ActivityIndicator size="large" color={SARAI_V2_COLORS.brandPrimary} />
      </View>
    );
  }

  return (
    <View style={styles.root}>
      <ScrollView
        contentContainerStyle={[
          styles.scrollContent,
          !isRoomMode && styles.scrollContentWithMic,
        ]}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        {headerExtra}

        {toast ? (
          <AlertBanner
            tone={toast.kind === "err" ? "red" : "green"}
            title={toast.text}
            onPress={() => setToast(null)}
          />
        ) : null}

        {/* Instant Search */}
        <View style={styles.searchWrap}>
          <Search size={16} color={SARAI_V2_COLORS.inkMuted} />
          <TextInput
            style={[styles.searchInput, { fontFamily: fonts.medium }]}
            value={search}
            onChangeText={setSearch}
            placeholder={
              lang === "hi"
                ? "डिश या कैटेगरी खोजें..."
                : "Search dish or category..."
            }
            placeholderTextColor={SARAI_V2_COLORS.inkMuted}
          />
          {search ? (
            <Pressable onPress={() => setSearch("")} hitSlop={8}>
              <X size={16} color={SARAI_V2_COLORS.inkSecondary} />
            </Pressable>
          ) : null}
        </View>

        {/* Filter Pills */}
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.pillRow}
        >
          {isRoomMode ? (
            <>
              <Pill
                label={`${lang === "hi" ? "सभी" : "All"} (${counts.all})`}
                tone={filter === "all" ? "dark" : "neutral"}
                size="md"
                onPress={() => setFilter("all")}
              />
              <Pill
                label={`${lang === "hi" ? "बंद" : "Out"} (${counts.out})`}
                tone={filter === "out" ? "red" : "neutral"}
                solid={filter === "out"}
                size="md"
                onPress={() => setFilter("out")}
              />
            </>
          ) : (
            <>
              <Pill
                label={`${lang === "hi" ? "सभी" : "All"} (${counts.all})`}
                tone={filter === "all" ? "dark" : "neutral"}
                size="md"
                onPress={() => setFilter("all")}
              />
              <Pill
                label={`${lang === "hi" ? "आज के बदलाव" : "Active Updates"} (${counts.active})`}
                tone={filter === "active" ? "brand" : "neutral"}
                solid={filter === "active"}
                size="md"
                onPress={() => setFilter("active")}
              />
              <Pill
                label={`${lang === "hi" ? "ताज़ा" : "Fresh"} (${counts.fresh})`}
                tone={filter === "fresh" ? "green" : "neutral"}
                solid={filter === "fresh"}
                size="md"
                onPress={() => setFilter("fresh")}
              />
              <Pill
                label={`${lang === "hi" ? "कम स्टॉक" : "Low Stock"} (${counts.low})`}
                tone={filter === "low" ? "amber" : "neutral"}
                solid={filter === "low"}
                size="md"
                onPress={() => setFilter("low")}
              />
              <Pill
                label={`${lang === "hi" ? "बंद" : "Out"} (${counts.out})`}
                tone={filter === "out" ? "red" : "neutral"}
                solid={filter === "out"}
                size="md"
                onPress={() => setFilter("out")}
              />
            </>
          )}
        </ScrollView>

        {/* Active Updates Today Removable Chip Card */}
        {activeUpdates.length > 0 && (!isRoomMode || counts.out > 0) ? (
          <Card tone="amber">
            <View style={styles.activeHead}>
              <Text style={[styles.activeTitle, { fontFamily: fonts.extrabold }]}>
                {lang === "hi"
                  ? `आज के सक्रिय बदलाव (${activeUpdates.length})`
                  : `Active Updates Today (${activeUpdates.length})`}
              </Text>
              <Pressable
                onPress={() => void handleClearAllUpdates()}
                disabled={clearingAll}
                hitSlop={6}
              >
                <Text style={[styles.clearAllText, { fontFamily: fonts.bold }]}>
                  {clearingAll
                    ? "..."
                    : lang === "hi"
                      ? "सब हटाएँ"
                      : "Clear All"}
                </Text>
              </Pressable>
            </View>
            <View style={styles.chipWrap}>
              {activeUpdates.map((chip) => (
                <Pill
                  key={chip.id}
                  label={`${chip.label} · ${chip.detail}`}
                  tone={chip.tone}
                  size="sm"
                  onRemove={() => void handleRemoveActiveChip(chip)}
                />
              ))}
            </View>
            <Text style={[styles.activeHint, { fontFamily: fonts.medium }]}>
              {lang === "hi"
                ? "वापस सामान्य करने के लिए × दबाएँ, या नीचे बोलकर अपडेट करें।"
                : "Tap × to reset, or use Speak Update below."}
            </Text>
          </Card>
        ) : null}

        {/* Kitchen Quick Tools & Dynamic Ingredient Chips */}
        {!isRoomMode ? (
          <View style={styles.toolsBlock}>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.pillRow}
            >
              <Pill
                label={
                  board?.hotel_kitchen_state.kitchen_board_mode === "todays_board"
                    ? "Today's Board ON"
                    : "Full Menu Mode"
                }
                tone={
                  board?.hotel_kitchen_state.kitchen_board_mode === "todays_board"
                    ? "amber"
                    : "neutral"
                }
                solid={board?.hotel_kitchen_state.kitchen_board_mode === "todays_board"}
                onPress={() => void handleToggleBoardMode()}
              />
              <Pill
                label={lang === "hi" ? "घोषणा करें" : "Announce"}
                tone="blue"
                leftIcon={<Megaphone size={12} color={SARAI_V2_COLORS.blue} />}
                onPress={() => setAnnounceOpen(true)}
              />
              <Pill
                label={lang === "hi" ? "सब चालू करें" : "All ON"}
                tone="green"
                leftIcon={<RotateCcw size={12} color={SARAI_V2_COLORS.green} />}
                onPress={() => void handleTurnAllOn()}
              />
              {(board?.dynamic_ingredient_chips ?? []).map((chip) => (
                <Pill
                  key={chip.tag}
                  label={`${chip.tag} ${chip.all_off ? "OFF" : `(${chip.count})`}`}
                  tone={chip.all_off ? "red" : "neutral"}
                  solid={chip.all_off}
                  onPress={() => void handleIngredientChip(chip.tag, chip.all_off)}
                />
              ))}
            </ScrollView>
          </View>
        ) : null}

        {/* Upcoming Timed Switches */}
        {!isRoomMode && (board?.scheduled_actions.length ?? 0) > 0 ? (
          <Card tone="blue">
            <Text style={[styles.schedTitle, { fontFamily: fonts.extrabold }]}>
              {lang === "hi"
                ? `तय समय वाले बदलाव (${board!.scheduled_actions.length})`
                : `Upcoming Timed Switches (${board!.scheduled_actions.length})`}
            </Text>
            {board!.scheduled_actions.map((act) => {
              const dt = new Date(new Date(act.effective_at).getTime() + 5.5 * 3600_000);
              const hh = String(dt.getUTCHours()).padStart(2, "0");
              const mm = String(dt.getUTCMinutes()).padStart(2, "0");
              const targetLabel = act.category_id
                ? board?.categories.find((c) => c.id === act.category_id)?.name ?? "Category"
                : act.menu_item_id
                  ? board?.items.find((i) => i.id === act.menu_item_id)?.name ?? "Item"
                  : act.ingredient_tag ?? "Kitchen";
              return (
                <View key={act.id} style={styles.schedRow}>
                  <Clock size={13} color={SARAI_V2_COLORS.blue} />
                  <Text style={[styles.schedText, { fontFamily: fonts.semibold }]}>
                    {hh}:{mm} IST · {targetLabel} → {act.action_type.replace(/_/g, " ")}
                  </Text>
                  <Pressable onPress={() => void handleCancelScheduled(act.id)} hitSlop={8}>
                    <X size={15} color={SARAI_V2_COLORS.inkSecondary} />
                  </Pressable>
                </View>
              );
            })}
          </Card>
        ) : null}

        {/* Collapsible Category Accordion Cards */}
        {grouped.length === 0 ? (
          <Card>
            <Text style={[styles.emptyText, { fontFamily: fonts.medium }]}>
              {search.trim() || filter !== "all"
                ? lang === "hi"
                  ? "कोई मिलती हुई डिश नहीं मिली।"
                  : "No matching items found."
                : isRoomMode
                  ? lang === "hi"
                    ? "अभी कोई रूम आइटम नहीं है।"
                    : "No room items yet. Owner can add items from Edit Menu."
                  : lang === "hi"
                    ? "अभी कोई किचन आइटम नहीं है।"
                    : "No kitchen items yet. Owner can Scan Menu or add items from Edit Menu."}
            </Text>
          </Card>
        ) : (
          grouped.map((sec) => {
            const cat = sec.category;
            const catKey = cat?.id ?? "other";
            const isCollapsed = Boolean(collapsed[catKey]) && !search.trim();
            const onCount = sec.items.filter(
              (i) => i.is_available && i.is_effectively_available,
            ).length;
            const isClosed = Boolean(cat && cat.effective_status !== "open");
            const staffLongTermClosed =
              role === "owner" &&
              cat &&
              (cat.override_status === "closed_indefinite" ||
                cat.override_status === "closed_until") &&
              cat.override_updated_by_role &&
              cat.override_updated_by_role !== "owner";

            return (
              <Card key={catKey} padding={0} style={{ overflow: "hidden" }}>
                <View style={[styles.catHeader, isClosed && styles.catHeaderClosed]}>
                  <Pressable
                    onPress={() =>
                      setCollapsed((p) => ({ ...p, [catKey]: !p[catKey] }))
                    }
                    style={styles.catTitleTouch}
                  >
                    {isCollapsed ? (
                      <ChevronRight size={16} color={SARAI_V2_COLORS.inkPrimary} />
                    ) : (
                      <ChevronDown size={16} color={SARAI_V2_COLORS.inkPrimary} />
                    )}
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text
                        style={[styles.catName, { fontFamily: fonts.extrabold }]}
                        numberOfLines={1}
                      >
                        {cat?.name ?? "General"}
                      </Text>
                      <Text style={[styles.catMeta, { fontFamily: fonts.medium }]}>
                        {onCount}/{sec.items.length} ON
                        {cat?.available_from_time && cat?.available_to_time
                          ? ` · ${cat.available_from_time}–${cat.available_to_time}`
                          : ""}
                        {cat?.override_status === "closed_indefinite"
                          ? " · Closed (season)"
                          : cat?.override_status === "closed_today"
                            ? " · Off today"
                            : ""}
                      </Text>
                      {staffLongTermClosed ? (
                        <Text style={[styles.ownerWarn, { fontFamily: fonts.bold }]}>
                          Closed by {cat!.override_updated_by_role!.replace("_", " ")}
                        </Text>
                      ) : null}
                    </View>
                  </Pressable>

                  {cat ? (
                    <View style={styles.catControls}>
                      <Pressable
                        onPress={() => {
                          setCatTarget(cat);
                          setCatFrom(cat.available_from_time ?? "");
                          setCatTo(cat.available_to_time ?? "");
                          setCatPeakOnly(cat.peak_season_only);
                        }}
                        style={styles.iconBtn}
                        accessibilityLabel={`Schedule ${cat.name}`}
                      >
                        <Clock size={14} color={SARAI_V2_COLORS.inkSecondary} />
                      </Pressable>
                      <ToggleSwitch
                        value={!isClosed}
                        onValueChange={() => void handleQuickCategoryToggle(cat)}
                        accessibilityLabel={`Toggle ${cat.name}`}
                      />
                    </View>
                  ) : null}
                </View>

                {!isCollapsed
                  ? sec.items.map((item, idx) => {
                      const isOff = !item.is_available || !item.is_effectively_available;
                      return (
                        <View
                          key={item.id}
                          style={[
                            styles.itemRow,
                            idx > 0 && {
                              borderTopWidth: 1,
                              borderTopColor: SARAI_V2_COLORS.borderSubtle,
                            },
                          ]}
                        >
                          <View style={styles.itemLeft}>
                            <View style={styles.itemNameRow}>
                              <DietaryBadge dietary={item.dietary} />
                              <Text
                                style={[
                                  styles.itemName,
                                  { fontFamily: fonts.bold },
                                  isOff && { color: SARAI_V2_COLORS.inkMuted },
                                ]}
                                numberOfLines={1}
                              >
                                {item.name}
                              </Text>
                            </View>
                            <View style={styles.badgeRow}>
                              {role !== "kitchen" ? (
                                <Text style={[styles.itemPrice, { fontFamily: fonts.semibold }]}>
                                  {item.price > 0 ? `₹${item.price}` : "Free"}
                                </Text>
                              ) : null}
                              {item.is_featured_fresh ? (
                                <Pill label="Fresh" tone="green" size="sm" />
                              ) : null}
                              {typeof item.stock_remaining === "number" ? (
                                <Pill label={`${item.stock_remaining} left`} tone="amber" size="sm" />
                              ) : null}
                              {item.is_force_on_exception ? (
                                <Pill label="Pinned ON" tone="blue" size="sm" />
                              ) : null}
                              {item.service_preference === "dining_preferred" ? (
                                <Pill label="Dining Hall" tone="neutral" size="sm" />
                              ) : null}
                            </View>
                          </View>

                          <View style={styles.itemActions}>
                            {item.department === "kitchen" ? (
                              <>
                                <Pressable
                                  onPress={() => void handleToggleFresh(item)}
                                  style={[
                                    styles.actionChipBtn,
                                    item.is_featured_fresh && styles.actionChipFresh,
                                  ]}
                                  accessibilityLabel={`Mark ${item.name} fresh`}
                                >
                                  <Flame
                                    size={14}
                                    color={
                                      item.is_featured_fresh
                                        ? SARAI_V2_COLORS.green
                                        : SARAI_V2_COLORS.inkMuted
                                    }
                                  />
                                </Pressable>
                                <Pressable
                                  onPress={() => setStockTarget(item)}
                                  style={[
                                    styles.actionChipBtn,
                                    item.stock_remaining != null && styles.actionChipAmber,
                                  ]}
                                  accessibilityLabel={`Set stock left for ${item.name}`}
                                >
                                  <Hash
                                    size={14}
                                    color={
                                      item.stock_remaining != null
                                        ? SARAI_V2_COLORS.amber
                                        : SARAI_V2_COLORS.inkMuted
                                    }
                                  />
                                </Pressable>
                              </>
                            ) : null}
                            <ToggleSwitch
                              value={item.is_available}
                              onValueChange={() => void handleToggleItem(item)}
                              accessibilityLabel={`Toggle ${item.name}`}
                            />
                          </View>
                        </View>
                      );
                    })
                  : null}
              </Card>
            );
          })
        )}

        {footerExtra}
      </ScrollView>

      {/* Docked Primary Blue Speak Update Button */}
      {!isRoomMode ? (
        <View style={styles.micDock}>
          <Button
            label={
              lang === "hi"
                ? "बोलकर अपडेट करें (हिंदी / English)"
                : "Speak Update (Hindi / English)"
            }
            variant="primary"
            size="lg"
            leftIcon={<Mic size={18} color={SARAI_V2_COLORS.white} />}
            onPress={() => setVoiceOpen(true)}
          />
        </View>
      ) : null}

      {/* Voice Modal (keeps focused dark-slate + teal orb ChatGPT UX) */}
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

      {/* Category Duration & Schedule Sheet */}
      <BottomSheet
        visible={Boolean(catTarget)}
        onClose={() => setCatTarget(null)}
        title={catTarget?.name ?? "Category Control"}
        subtitle="Quick open/close or set daily serving hours"
        footer={
          <View style={styles.sheetFooterRow}>
            <Button
              label="Clear Hours"
              variant="outline"
              size="md"
              style={{ flex: 1 }}
              onPress={() => void handleSaveCategorySchedule(true)}
            />
            <Button
              label="Save Hours"
              variant="primary"
              size="md"
              style={{ flex: 1 }}
              onPress={() => void handleSaveCategorySchedule(false)}
            />
          </View>
        }
      >
        <Text style={[styles.sheetLabel, { fontFamily: fonts.bold }]}>Quick Switch</Text>
        <View style={styles.chipWrap}>
          <Pill label="Open Now" tone="green" size="md" onPress={() => void handleCategoryDuration("normal")} />
          <Pill label="Off Today (4 AM)" tone="amber" size="md" onPress={() => void handleCategoryDuration("closed_today")} />
          <Pill label="Off 1 Week" tone="amber" size="md" onPress={() => void handleCategoryDuration("closed_until", 7)} />
          <Pill label="Off 1 Month" tone="red" size="md" onPress={() => void handleCategoryDuration("closed_until", 30)} />
          <Pill
            label="Off Until Reopened"
            tone="red"
            size="md"
            onPress={() => void handleCategoryDuration("closed_indefinite")}
          />
        </View>

        <Text style={[styles.sheetLabel, { fontFamily: fonts.bold, marginTop: 8 }]}>
          Daily Serving Hours (24H HH:MM)
        </Text>
        <View style={styles.sheetFooterRow}>
          <View style={{ flex: 1 }}>
            <Input label="From" value={catFrom} onChangeText={setCatFrom} placeholder="07:00" />
          </View>
          <View style={{ flex: 1 }}>
            <Input label="To" value={catTo} onChangeText={setCatTo} placeholder="11:00" />
          </View>
        </View>

        {role === "owner" ? (
          <View style={styles.switchRow}>
            <Text style={[styles.switchLabel, { fontFamily: fonts.semibold }]}>
              Peak season only
            </Text>
            <ToggleSwitch value={catPeakOnly} onValueChange={setCatPeakOnly} />
          </View>
        ) : null}
      </BottomSheet>

      {/* Plate Count Quick Picker Sheet */}
      <BottomSheet
        visible={Boolean(stockTarget)}
        onClose={() => setStockTarget(null)}
        title={stockTarget?.name ?? "Stock Left"}
        subtitle="How many portions are left today?"
      >
        <View style={styles.chipWrap}>
          {[1, 2, 3, 5, 8, 10].map((n) => (
            <Pill
              key={n}
              label={`${n} left`}
              tone="amber"
              size="md"
              onPress={() => void handleSetStockCount({ kind: "count", count: n })}
            />
          ))}
          <Pill
            label="Unlimited"
            tone="green"
            size="md"
            onPress={() => void handleSetStockCount({ kind: "unlimited" })}
          />
          <Pill
            label="Off until reopened"
            tone="red"
            size="md"
            onPress={() => void handleSetStockCount({ kind: "indefinite_off" })}
          />
        </View>
      </BottomSheet>

      {/* Announcement Sheet */}
      <BottomSheet
        visible={announceOpen}
        onClose={() => setAnnounceOpen(false)}
        title="Kitchen Announcement"
        subtitle="Shows on guest QR menu for 3 hours"
        footer={
          <View style={styles.sheetFooterRow}>
            <Button
              label="Clear"
              variant="outline"
              size="md"
              style={{ flex: 1 }}
              onPress={() => void handleSaveAnnouncement(true)}
            />
            <Button
              label="Post Banner"
              variant="primary"
              size="md"
              style={{ flex: 1 }}
              onPress={() => void handleSaveAnnouncement(false)}
            />
          </View>
        }
      >
        <Input
          label="Message for Guests"
          value={announceDraft}
          onChangeText={setAnnounceDraft}
          placeholder="e.g. Hot dinner in Dining Hall 8–10 PM — Fresh Dal Makhani!"
          multiline
          maxLength={220}
        />
      </BottomSheet>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: SARAI_V2_COLORS.canvas },
  center: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: SARAI_V2_COLORS.canvas,
  },
  scrollContent: {
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 28,
    gap: 10,
  },
  scrollContentWithMic: {
    paddingBottom: 88,
  },
  searchWrap: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: SARAI_V2_COLORS.surface,
    borderWidth: 1,
    borderColor: SARAI_V2_COLORS.borderSubtle,
    borderRadius: SARAI_V2_RADIUS.lg,
    paddingHorizontal: 12,
    height: 44,
  },
  searchInput: {
    flex: 1,
    fontSize: 13.5,
    color: SARAI_V2_COLORS.inkPrimary,
    paddingVertical: 0,
  },
  pillRow: { gap: 7, paddingVertical: 2 },
  toolsBlock: { marginTop: -2 },
  activeHead: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  activeTitle: { fontSize: 13, color: SARAI_V2_COLORS.amber },
  clearAllText: { fontSize: 12, color: SARAI_V2_COLORS.red },
  chipWrap: { flexDirection: "row", flexWrap: "wrap", gap: 7 },
  activeHint: { fontSize: 11.5, color: SARAI_V2_COLORS.inkSecondary },
  schedTitle: { fontSize: 12.5, color: SARAI_V2_COLORS.blue },
  schedRow: { flexDirection: "row", alignItems: "center", gap: 7 },
  schedText: { flex: 1, fontSize: 12, color: SARAI_V2_COLORS.inkPrimary },
  emptyText: {
    textAlign: "center",
    paddingVertical: 14,
    fontSize: 13,
    color: SARAI_V2_COLORS.inkSecondary,
  },
  catHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 12,
    paddingVertical: 11,
    backgroundColor: SARAI_V2_COLORS.subtle,
    borderTopLeftRadius: SARAI_V2_RADIUS.lg,
    borderTopRightRadius: SARAI_V2_RADIUS.lg,
    borderBottomWidth: 1,
    borderBottomColor: SARAI_V2_COLORS.borderSubtle,
    gap: 8,
  },
  catHeaderClosed: { backgroundColor: SARAI_V2_COLORS.redSoft },
  catTitleTouch: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    minWidth: 0,
  },
  catName: { fontSize: 14, color: SARAI_V2_COLORS.inkPrimary },
  catMeta: { fontSize: 11, color: SARAI_V2_COLORS.inkSecondary, marginTop: 1 },
  ownerWarn: { fontSize: 10.5, color: SARAI_V2_COLORS.amber, marginTop: 2 },
  catControls: { flexDirection: "row", alignItems: "center", gap: 8 },
  iconBtn: {
    width: 30,
    height: 30,
    borderRadius: SARAI_V2_RADIUS.sm + 2,
    backgroundColor: SARAI_V2_COLORS.surface,
    borderWidth: 1,
    borderColor: SARAI_V2_COLORS.borderSubtle,
    alignItems: "center",
    justifyContent: "center",
  },
  itemRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 11,
    backgroundColor: SARAI_V2_COLORS.surface,
  },
  itemLeft: { flex: 1, minWidth: 0, gap: 4 },
  itemNameRow: { flexDirection: "row", alignItems: "center", gap: 7 },
  itemName: { fontSize: 13.5, color: SARAI_V2_COLORS.inkPrimary, flexShrink: 1 },
  badgeRow: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 5 },
  itemPrice: { fontSize: 12, color: SARAI_V2_COLORS.inkSecondary },
  itemActions: { flexDirection: "row", alignItems: "center", gap: 6 },
  actionChipBtn: {
    width: 30,
    height: 30,
    borderRadius: SARAI_V2_RADIUS.sm + 2,
    backgroundColor: SARAI_V2_COLORS.subtle,
    alignItems: "center",
    justifyContent: "center",
  },
  actionChipFresh: { backgroundColor: SARAI_V2_COLORS.greenSoft },
  actionChipAmber: { backgroundColor: SARAI_V2_COLORS.amberSoft },
  micDock: {
    position: "absolute",
    left: 16,
    right: 16,
    bottom: 12,
    shadowColor: SARAI_V2_COLORS.brandPrimary,
    shadowOpacity: 0.28,
    shadowOffset: { width: 0, height: 6 },
    shadowRadius: 12,
    elevation: 5,
  },
  sheetLabel: { fontSize: 12, color: SARAI_V2_COLORS.inkSecondary },
  sheetFooterRow: { flexDirection: "row", gap: 10 },
  switchRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    padding: 12,
    borderRadius: SARAI_V2_RADIUS.md,
    backgroundColor: SARAI_V2_COLORS.subtle,
  },
  switchLabel: { fontSize: 13, color: SARAI_V2_COLORS.inkPrimary },
});
