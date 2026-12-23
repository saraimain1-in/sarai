import { useCallback, useEffect, useMemo, useRef, useState, type ComponentRef } from "react";
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { useRouter } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";
import { BellRing, ChevronLeft, ChevronRight } from "lucide-react-native";
import { SARAI_COLORS, SARAI_RADIUS } from "@sarai/shared";
import { DietaryBadge } from "../../components/DietaryBadge";
import { useAppContext } from "../../lib/app-context";
import { useI18n } from "../../lib/i18n";
import { supabase } from "../../lib/supabase";

interface DeskMenuRow {
  id: string;
  name: string;
  category: string;
  price: number;
  dietary: "veg" | "non_veg" | "egg";
  department: "kitchen" | "room_service";
  is_available: boolean;
}

interface DeskRoomRow {
  id: string;
  label: string;
  originalLabel: string;
}

export default function FrontDeskStockScreen() {
  const router = useRouter();
  const { activeStaff } = useAppContext();
  const { t } = useI18n();
  const hotelId = activeStaff?.hotel_id ?? null;

  const [tab, setTab] = useState<"menu" | "rooms">("menu");
  const [items, setItems] = useState<DeskMenuRow[]>([]);
  const [priceDrafts, setPriceDrafts] = useState<Record<string, string>>({});
  const [selectedCat, setSelectedCat] = useState("ALL");
  const [rooms, setRooms] = useState<DeskRoomRow[]>([]);
  const [msg, setMsg] = useState<string | null>(null);
  const scrollRef = useRef<ComponentRef<typeof ScrollView>>(null);
  const scrollXRef = useRef(0);

  const loadData = useCallback(async () => {
    if (!hotelId) return;
    const [menuRes, roomRes] = await Promise.all([
      supabase
        .from("menu_items")
        .select("id, name, price, dietary, department, is_available, menu_categories(name)")
        .eq("hotel_id", hotelId)
        .order("sort_order", { ascending: true }),
      supabase
        .from("rooms")
        .select("id, label")
        .eq("hotel_id", hotelId)
        .order("grid_order", { ascending: true }),
    ]);

    const mappedMenu: DeskMenuRow[] = (menuRes.data ?? []).map((row) => {
      const catRel = row.menu_categories as
        | { name?: string | null }
        | { name?: string | null }[]
        | null;
      const category = Array.isArray(catRel)
        ? catRel[0]?.name ?? "General"
        : catRel?.name ?? "General";
      return {
        id: row.id,
        name: row.name,
        category,
        price: Number(row.price),
        dietary: row.dietary,
        department: row.department,
        is_available: row.is_available,
      };
    });
    setItems(mappedMenu);
    const nextDrafts: Record<string, string> = {};
    for (const m of mappedMenu) nextDrafts[m.id] = String(m.price);
    setPriceDrafts(nextDrafts);

    setRooms(
      (roomRes.data ?? []).map((r) => ({
        id: r.id,
        label: r.label,
        originalLabel: r.label,
      })),
    );
  }, [hotelId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const categories = useMemo(
    () => ["ALL", ...Array.from(new Set(items.map((i) => i.category)))],
    [items],
  );
  const visibleItems = useMemo(
    () => (selectedCat === "ALL" ? items : items.filter((i) => i.category === selectedCat)),
    [items, selectedCat],
  );
  const outCount = items.filter((i) => !i.is_available).length;

  const handleToggleStock = async (item: DeskMenuRow) => {
    if (!hotelId) return;
    await supabase.rpc("update_menu_item_price_or_stock", {
      p_hotel_id: hotelId,
      p_menu_item_id: item.id,
      p_is_available: !item.is_available,
    });
    await loadData();
  };

  const handleTurnAllOn = async () => {
    if (!hotelId) return;
    await supabase.rpc("update_menu_item_price_or_stock", {
      p_hotel_id: hotelId,
      p_turn_all_on: true,
    });
    setMsg("All menu items turned back on.");
    await loadData();
  };

  const handleSavePrice = async (item: DeskMenuRow) => {
    if (!hotelId) return;
    const price = Number.parseFloat(priceDrafts[item.id] ?? "");
    if (!Number.isFinite(price) || price < 0) return;
    const { error } = await supabase.rpc("update_menu_item_price_or_stock", {
      p_hotel_id: hotelId,
      p_menu_item_id: item.id,
      p_new_price: price,
    });
    setMsg(error ? error.message : `Updated ${item.name} to ₹${price} (logged).`);
    await loadData();
  };

  const handleRenameRoom = async (r: DeskRoomRow) => {
    if (!hotelId || !r.label.trim() || r.label.trim() === r.originalLabel) return;
    const { error } = await supabase.rpc("rename_room_label", {
      p_hotel_id: hotelId,
      p_room_id: r.id,
      p_new_label: r.label.trim(),
    });
    setMsg(error ? error.message : `Renamed ${r.originalLabel} → ${r.label.trim()} (logged).`);
    await loadData();
  };

  const slideBy = (delta: number) => {
    const nextX = Math.max(0, scrollXRef.current + delta);
    scrollXRef.current = nextX;
    scrollRef.current?.scrollTo({ x: nextX, animated: true });
  };

  return (
    <SafeAreaView style={styles.safeArea} edges={["top", "left", "right"]}>
      <View style={styles.darkStage}>
        <Text style={styles.eyebrow}>{t("desk.stockEyebrow")}</Text>
        <Text style={styles.title}>{t("desk.stockTitle")}</Text>
        <View style={styles.tabRow}>
          <Pressable onPress={() => setTab("menu")} style={[styles.modeTab, tab === "menu" && styles.modeTabActive]}>
            <Text style={[styles.modeTabText, tab === "menu" && styles.modeTabTextActive]}>
              {t("desk.stockTabMenu", { count: items.length })}
            </Text>
          </Pressable>
          <Pressable onPress={() => setTab("rooms")} style={[styles.modeTab, tab === "rooms" && styles.modeTabActive]}>
            <Text style={[styles.modeTabText, tab === "rooms" && styles.modeTabTextActive]}>
              {t("desk.stockTabRooms", { count: rooms.length })}
            </Text>
          </Pressable>
        </View>
        {tab === "menu" ? (
          <Pressable onPress={() => void handleTurnAllOn()} style={styles.turnOnBtn}>
            <Text style={styles.turnOnText}>
              {outCount > 0 ? t("desk.stockTurnOnOut", { count: outCount }) : t("menu.turnAllOn")}
            </Text>
          </Pressable>
        ) : null}
      </View>

      <View style={styles.lightSheet}>
        {msg ? <Text style={styles.msg}>{msg}</Text> : null}

        {tab === "menu" ? (
          <>
            <View style={styles.catRow}>
              <Pressable onPress={() => slideBy(-160)} style={styles.navBtn}>
                <ChevronLeft size={14} color={SARAI_COLORS.inkPrimary} />
              </Pressable>
              <ScrollView
                ref={scrollRef}
                horizontal
                showsHorizontalScrollIndicator={false}
                onScroll={(e) => {
                  scrollXRef.current = e.nativeEvent.contentOffset.x;
                }}
                style={{ flex: 1 }}
                contentContainerStyle={{ gap: 6, alignItems: "center" }}
              >
                {categories.map((cat) => (
                  <Pressable
                    key={cat}
                    onPress={() => setSelectedCat(cat)}
                    style={[styles.catPill, selectedCat === cat && styles.catPillActive]}
                  >
                    <Text style={[styles.catPillText, selectedCat === cat && styles.catPillTextActive]}>
                      {cat === "ALL" ? `ALL (${items.length})` : cat}
                    </Text>
                  </Pressable>
                ))}
              </ScrollView>
              <Pressable onPress={() => slideBy(160)} style={styles.navBtn}>
                <ChevronRight size={14} color={SARAI_COLORS.inkPrimary} />
              </Pressable>
            </View>

            <ScrollView contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 28 }}>
              {visibleItems.map((item) => {
                const draft = priceDrafts[item.id] ?? String(item.price);
                const dirty = Number.parseFloat(draft) !== item.price && Number.isFinite(Number.parseFloat(draft));
                return (
                  <View key={item.id} style={styles.row}>
                    <View style={{ flex: 1, marginRight: 6 }}>
                      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                        <DietaryBadge dietary={item.dietary} />
                        <Text style={[styles.name, !item.is_available && { color: "#A1A1AA" }]} numberOfLines={1}>
                          {item.name}
                        </Text>
                      </View>
                      <Text style={styles.meta}>
                        {item.department === "room_service" ? "RM SVC" : "KITCHEN"}
                      </Text>
                    </View>
                    <View style={styles.priceBox}>
                      <Text style={styles.rs}>₹</Text>
                      <TextInput
                        style={styles.priceInput}
                        value={draft}
                        keyboardType="number-pad"
                        onChangeText={(v) => setPriceDrafts((p) => ({ ...p, [item.id]: v.replace(/[^0-9.]/g, "") }))}
                      />
                    </View>
                    {dirty ? (
                      <Pressable onPress={() => void handleSavePrice(item)} style={styles.saveBtn}>
                        <Text style={styles.saveBtnText}>SAVE</Text>
                      </Pressable>
                    ) : null}
                    <Pressable
                      onPress={() => void handleToggleStock(item)}
                      style={[styles.toggle, item.is_available ? styles.inStock : styles.outStock]}
                    >
                      <Text style={[styles.toggleText, item.is_available ? styles.inStockText : styles.outStockText]}>
                        {item.is_available ? "IN" : "OUT"}
                      </Text>
                    </Pressable>
                  </View>
                );
              })}
            </ScrollView>
          </>
        ) : (
          <ScrollView contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 28 }}>
            <Text style={styles.note}>
              Renaming a room label never breaks its printed wall QR sticker and is logged to the Owner.
            </Text>
            {rooms.map((r) => (
              <View key={r.id} style={styles.row}>
                <TextInput
                  style={[styles.input, { flex: 1, marginRight: 8 }]}
                  value={r.label}
                  onChangeText={(v) =>
                    setRooms((prev) => prev.map((x) => (x.id === r.id ? { ...x, label: v } : x)))
                  }
                />
                <Pressable
                  disabled={r.label.trim() === r.originalLabel}
                  onPress={() => void handleRenameRoom(r)}
                  style={[styles.saveBtn, r.label.trim() === r.originalLabel && { opacity: 0.4 }]}
                >
                  <Text style={styles.saveBtnText}>RENAME</Text>
                </Pressable>
              </View>
            ))}

            <Pressable onPress={() => router.push("/hardware-spike")} style={styles.ringLink}>
              <BellRing size={15} color={SARAI_COLORS.inkPrimary} />
              <Text style={styles.ringLinkText}>Hardware Ring Readiness (0A) →</Text>
            </Pressable>
          </ScrollView>
        )}
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: SARAI_COLORS.canvasDark },
  darkStage: { paddingHorizontal: 16, paddingTop: 14, paddingBottom: 14 },
  eyebrow: { fontFamily: "JetBrainsMono_600SemiBold", fontSize: 10, letterSpacing: 1.4, color: SARAI_COLORS.inkMutedOnDark },
  title: { fontFamily: "PlusJakartaSans_800ExtraBold", fontSize: 24, letterSpacing: -0.6, color: "#FFFFFF", marginBottom: 10 },
  tabRow: { flexDirection: "row", gap: 6, marginBottom: 10 },
  modeTab: { flex: 1, borderWidth: 1, borderColor: SARAI_COLORS.hairlineDark, paddingVertical: 8, alignItems: "center" },
  modeTabActive: { backgroundColor: "#FFFFFF", borderColor: "#FFFFFF" },
  modeTabText: { fontFamily: "JetBrainsMono_700Bold", fontSize: 10, color: SARAI_COLORS.inkMutedOnDark },
  modeTabTextActive: { color: SARAI_COLORS.inkPrimary },
  turnOnBtn: { borderWidth: 1, borderColor: "#FFFFFF", paddingVertical: 9, alignItems: "center" },
  turnOnText: { fontFamily: "JetBrainsMono_700Bold", fontSize: 10, color: "#FFFFFF" },
  lightSheet: { flex: 1, backgroundColor: "#FFFFFF", paddingTop: 12 },
  msg: { marginHorizontal: 16, marginBottom: 8, padding: 8, backgroundColor: "#DCFCE7", borderWidth: 1, borderColor: "#86EFAC", fontFamily: "PlusJakartaSans_600SemiBold", fontSize: 12, color: "#166534" },
  catRow: { flexDirection: "row", alignItems: "center", paddingHorizontal: 12, gap: 6, marginBottom: 8 },
  navBtn: { width: 30, height: 32, borderWidth: 1, borderColor: SARAI_COLORS.dividerLight, alignItems: "center", justifyContent: "center" },
  catPill: { borderWidth: 1, borderColor: SARAI_COLORS.dividerLight, paddingHorizontal: 10, paddingVertical: 6 },
  catPillActive: { backgroundColor: SARAI_COLORS.canvasDark, borderColor: SARAI_COLORS.canvasDark },
  catPillText: { fontFamily: "JetBrainsMono_600SemiBold", fontSize: 10, color: SARAI_COLORS.inkPrimary },
  catPillTextActive: { color: "#FFFFFF" },
  row: { flexDirection: "row", alignItems: "center", gap: 6, borderBottomWidth: 1, borderBottomColor: SARAI_COLORS.dividerLight, paddingVertical: 10 },
  name: { flex: 1, fontFamily: "PlusJakartaSans_600SemiBold", fontSize: 13, color: SARAI_COLORS.inkPrimary },
  meta: { fontFamily: "JetBrainsMono_500Medium", fontSize: 9, color: SARAI_COLORS.inkSecondary, marginLeft: 20 },
  priceBox: { flexDirection: "row", alignItems: "center", borderWidth: 1, borderColor: SARAI_COLORS.dividerLight, width: 68, paddingHorizontal: 5, overflow: "hidden" },
  rs: { fontFamily: "JetBrainsMono_600SemiBold", fontSize: 11, color: SARAI_COLORS.inkSecondary },
  priceInput: { flex: 1, minWidth: 0, width: "100%", paddingVertical: 5, fontFamily: "JetBrainsMono_700Bold", fontSize: 12, textAlign: "right", fontVariant: ["tabular-nums"] },
  saveBtn: { backgroundColor: SARAI_COLORS.canvasDark, paddingHorizontal: 8, paddingVertical: 7 },
  saveBtnText: { fontFamily: "JetBrainsMono_700Bold", fontSize: 9, color: "#FFFFFF" },
  toggle: { paddingHorizontal: 9, paddingVertical: 7, borderWidth: 1 },
  inStock: { borderColor: "#16A34A", backgroundColor: "#DCFCE7" },
  outStock: { borderColor: "#DC2626", backgroundColor: "#FEF2F2" },
  toggleText: { fontFamily: "JetBrainsMono_700Bold", fontSize: 9 },
  inStockText: { color: "#166534" },
  outStockText: { color: "#991B1B" },
  note: { fontFamily: "PlusJakartaSans_400Regular", fontSize: 12, color: SARAI_COLORS.inkSecondary, marginBottom: 10 },
  input: { borderWidth: 1, borderColor: SARAI_COLORS.dividerLight, paddingHorizontal: 10, paddingVertical: 8, fontFamily: "JetBrainsMono_700Bold", fontSize: 13, borderRadius: SARAI_RADIUS.none },
  ringLink: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, borderWidth: 1, borderColor: SARAI_COLORS.inkPrimary, paddingVertical: 12, marginTop: 18 },
  ringLinkText: { fontFamily: "JetBrainsMono_700Bold", fontSize: 10, color: SARAI_COLORS.inkPrimary },
});
