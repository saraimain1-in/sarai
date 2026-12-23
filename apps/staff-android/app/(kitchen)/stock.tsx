import { useCallback, useEffect, useMemo, useRef, useState, type ComponentRef } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { ChevronLeft, ChevronRight } from "lucide-react-native";
import {
  SARAI_COLORS,
  SARAI_RADIUS,
  kitchenHomePayloadSchema,
} from "@sarai/shared";
import { DietaryBadge } from "../../components/DietaryBadge";
import { useAppContext } from "../../lib/app-context";
import { useI18n } from "../../lib/i18n";
import { supabase } from "../../lib/supabase";

interface KitchenStockRow {
  id: string;
  name: string;
  category: string;
  dietary: "veg" | "non_veg" | "egg";
  is_available: boolean;
}

export default function KitchenStockScreen() {
  const { activeStaff } = useAppContext();
  const { t } = useI18n();
  const hotelId = activeStaff?.hotel_id ?? null;

  const [items, setItems] = useState<KitchenStockRow[]>([]);
  const [selectedCat, setSelectedCat] = useState("ALL");
  const [msg, setMsg] = useState<string | null>(null);
  const scrollRef = useRef<ComponentRef<typeof ScrollView>>(null);
  const scrollXRef = useRef(0);

  const loadStock = useCallback(async () => {
    if (!hotelId) return;
    const { data } = await supabase.rpc("get_role_home_payload", {
      p_hotel_id: hotelId,
      p_requested_role: "kitchen",
    });
    if (!data) return;
    const parsed = kitchenHomePayloadSchema.parse(data);
    setItems(parsed.menu_stock);
  }, [hotelId]);

  useEffect(() => {
    void loadStock();
  }, [loadStock]);

  const categories = useMemo(() => {
    const uniq = Array.from(new Set(items.map((i) => i.category)));
    return ["ALL", ...uniq];
  }, [items]);

  const visibleItems = useMemo(() => {
    if (selectedCat === "ALL") return items;
    return items.filter((i) => i.category === selectedCat);
  }, [items, selectedCat]);

  const outCount = items.filter((i) => !i.is_available).length;

  const handleToggle = async (item: KitchenStockRow) => {
    if (!hotelId) return;
    await supabase.rpc("update_menu_item_price_or_stock", {
      p_hotel_id: hotelId,
      p_menu_item_id: item.id,
      p_is_available: !item.is_available,
    });
    await loadStock();
  };

  const handleTurnAllOn = async () => {
    if (!hotelId) return;
    await supabase.rpc("update_menu_item_price_or_stock", {
      p_hotel_id: hotelId,
      p_turn_all_on: true,
    });
    setMsg("All kitchen items marked IN STOCK.");
    await loadStock();
  };

  const slideBy = (delta: number) => {
    const nextX = Math.max(0, scrollXRef.current + delta);
    scrollXRef.current = nextX;
    scrollRef.current?.scrollTo({ x: nextX, animated: true });
  };

  return (
    <SafeAreaView style={styles.safeArea} edges={["top", "left", "right"]}>
      <View style={styles.darkStage}>
        <Text style={styles.eyebrow}>{t("kitchen.stockEyebrow")}</Text>
        <Text style={styles.title}>{t("kitchen.stockTitle")}</Text>
        <Pressable onPress={() => void handleTurnAllOn()} style={styles.turnOnBtn}>
          <Text style={styles.turnOnText}>
            {outCount > 0
              ? t("kitchen.stockOutTurnOn", { count: outCount })
              : t("kitchen.stockAllInOn")}
          </Text>
        </Pressable>
      </View>

      <View style={styles.lightSheet}>
        {msg ? <Text style={styles.msg}>{msg}</Text> : null}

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
                <Text
                  style={[
                    styles.catPillText,
                    selectedCat === cat && styles.catPillTextActive,
                  ]}
                >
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
          {visibleItems.map((item) => (
            <View key={item.id} style={styles.row}>
              <View style={{ flex: 1 }}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                  <DietaryBadge dietary={item.dietary} />
                  <Text
                    style={[
                      styles.name,
                      !item.is_available && { color: "#A1A1AA" },
                    ]}
                    numberOfLines={1}
                  >
                    {item.name}
                  </Text>
                </View>
                <Text style={styles.meta}>{item.category.toUpperCase()}</Text>
              </View>
              <Pressable
                onPress={() => void handleToggle(item)}
                style={[
                  styles.toggle,
                  item.is_available ? styles.inStock : styles.outStock,
                ]}
              >
                <Text
                  style={[
                    styles.toggleText,
                    item.is_available ? styles.inStockText : styles.outStockText,
                  ]}
                >
                  {item.is_available ? t("menu.inStock") : t("kitchen.stockOutShort")}
                </Text>
              </Pressable>
            </View>
          ))}
        </ScrollView>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: SARAI_COLORS.canvasDark },
  darkStage: { paddingHorizontal: 16, paddingTop: 14, paddingBottom: 14 },
  eyebrow: {
    fontFamily: "JetBrainsMono_600SemiBold",
    fontSize: 10,
    letterSpacing: 1.4,
    color: SARAI_COLORS.inkMutedOnDark,
    marginBottom: 2,
  },
  title: {
    fontFamily: "PlusJakartaSans_800ExtraBold",
    fontSize: 24,
    letterSpacing: -0.6,
    color: "#FFFFFF",
    marginBottom: 10,
  },
  turnOnBtn: {
    borderWidth: 1,
    borderColor: "#FFFFFF",
    paddingVertical: 10,
    alignItems: "center",
    borderRadius: SARAI_RADIUS.none,
  },
  turnOnText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 10,
    letterSpacing: 0.8,
    color: "#FFFFFF",
  },
  lightSheet: { flex: 1, backgroundColor: "#FFFFFF", paddingTop: 12 },
  msg: {
    marginHorizontal: 16,
    marginBottom: 8,
    padding: 8,
    backgroundColor: "#DCFCE7",
    borderWidth: 1,
    borderColor: "#86EFAC",
    fontFamily: "PlusJakartaSans_600SemiBold",
    fontSize: 12,
    color: "#166534",
  },
  catRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 12,
    gap: 6,
    marginBottom: 8,
  },
  navBtn: {
    width: 30,
    height: 32,
    borderWidth: 1,
    borderColor: SARAI_COLORS.dividerLight,
    alignItems: "center",
    justifyContent: "center",
  },
  catPill: {
    borderWidth: 1,
    borderColor: SARAI_COLORS.dividerLight,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  catPillActive: {
    backgroundColor: SARAI_COLORS.canvasDark,
    borderColor: SARAI_COLORS.canvasDark,
  },
  catPillText: {
    fontFamily: "JetBrainsMono_600SemiBold",
    fontSize: 10,
    color: SARAI_COLORS.inkPrimary,
  },
  catPillTextActive: { color: "#FFFFFF" },
  row: {
    flexDirection: "row",
    alignItems: "center",
    borderBottomWidth: 1,
    borderBottomColor: SARAI_COLORS.dividerLight,
    paddingVertical: 11,
  },
  name: {
    flex: 1,
    fontFamily: "PlusJakartaSans_600SemiBold",
    fontSize: 13,
    color: SARAI_COLORS.inkPrimary,
  },
  meta: {
    fontFamily: "JetBrainsMono_500Medium",
    fontSize: 9,
    color: SARAI_COLORS.inkSecondary,
    marginLeft: 20,
    marginTop: 2,
  },
  toggle: { paddingHorizontal: 10, paddingVertical: 7, borderWidth: 1 },
  inStock: { borderColor: "#16A34A", backgroundColor: "#DCFCE7" },
  outStock: { borderColor: "#DC2626", backgroundColor: "#FEF2F2" },
  toggleText: { fontFamily: "JetBrainsMono_700Bold", fontSize: 9 },
  inStockText: { color: "#166534" },
  outStockText: { color: "#991B1B" },
});
