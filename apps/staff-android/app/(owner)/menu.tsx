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
import * as ImagePicker from "expo-image-picker";
import { SafeAreaView } from "react-native-safe-area-context";
import { Camera, Check, RefreshCw } from "lucide-react-native";
import {
  HILL_STATION_STARTER_CATALOG,
  SARAI_COLORS,
  SARAI_RADIUS,
  STARTER_MENU_CATEGORIES,
} from "@sarai/shared";
import { DietaryBadge } from "../../components/DietaryBadge";
import { useAppContext } from "../../lib/app-context";
import { extractMenuFromPhotos, mergeOcrMenuItems } from "../../lib/menu-ocr";
import { supabase } from "../../lib/supabase";

interface DraftMenuItem {
  key: string;
  selected: boolean;
  category: string;
  department: "kitchen" | "room_service";
  name: string;
  price: string;
  dietary: "veg" | "non_veg" | "egg";
  isMorningPreorderEligible: boolean;
  sortOrder: number;
}

interface PublishedMenuItem {
  id: string;
  name: string;
  price: number;
  dietary: "veg" | "non_veg" | "egg";
  department: "kitchen" | "room_service";
  is_available: boolean;
}

function buildStarterDrafts(): DraftMenuItem[] {
  return HILL_STATION_STARTER_CATALOG.map((item, idx) => ({
    key: `starter-${idx}`,
    selected: true,
    category: item.category,
    department: item.department,
    name: item.name,
    price: String(item.defaultPrice),
    dietary: item.dietary,
    isMorningPreorderEligible: item.isMorningPreorderEligible,
    sortOrder: item.sortOrder,
  }));
}

export default function OwnerMenuScreen() {
  const { activeHotelId } = useAppContext();

  const [tab, setTab] = useState<"builder" | "live">("builder");
  const [drafts, setDrafts] = useState<DraftMenuItem[]>(buildStarterDrafts);
  const [draftSource, setDraftSource] = useState<"starter" | "ocr">("starter");
  const [selectedCategory, setSelectedCategory] = useState<string>("ALL");
  const [published, setPublished] = useState<PublishedMenuItem[]>([]);
  const [ocrLoading, setOcrLoading] = useState(false);
  const [ocrProgress, setOcrProgress] = useState<string | null>(null);
  const [publishing, setPublishing] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const loadPublished = useCallback(async () => {
    if (!activeHotelId) return;
    const { data } = await supabase
      .from("menu_items")
      .select("id, name, price, dietary, department, is_available")
      .eq("hotel_id", activeHotelId)
      .order("sort_order", { ascending: true });
    setPublished((data ?? []) as PublishedMenuItem[]);
  }, [activeHotelId]);

  useEffect(() => {
    void loadPublished();
  }, [loadPublished]);

  const categories = useMemo(() => {
    const dynamic = Array.from(new Set(drafts.map((d) => d.category)));
    const ordered = STARTER_MENU_CATEGORIES.filter((c) => dynamic.includes(c));
    const extras = dynamic.filter(
      (c) => !(STARTER_MENU_CATEGORIES as readonly string[]).includes(c),
    );
    return ["ALL", ...ordered, ...extras];
  }, [drafts]);

  const visibleDrafts = useMemo(() => {
    if (selectedCategory === "ALL") return drafts;
    return drafts.filter((d) => d.category === selectedCategory);
  }, [drafts, selectedCategory]);

  const selectedCount = drafts.filter((d) => d.selected).length;

  const handleSnapPaperMenu = async () => {
    if (!activeHotelId) return;
    setErrorMessage(null);
    setStatusMessage(null);

    const pickerRes = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ["images"],
      allowsMultipleSelection: true,
      selectionLimit: 8,
      base64: true,
      quality: 0.7, // Refinement 3: compressed payload for OCR Edge Function
    });

    if (pickerRes.canceled) {
      return;
    }

    const photos = (pickerRes.assets ?? [])
      .filter((asset) => Boolean(asset.base64))
      .slice(0, 8)
      .map((asset) => {
        const mimeRaw = asset.mimeType ?? "image/jpeg";
        const mimeType: "image/jpeg" | "image/png" | "image/webp" =
          mimeRaw === "image/png" || mimeRaw === "image/webp"
            ? mimeRaw
            : "image/jpeg";
        return {
          imageBase64: asset.base64!,
          mimeType,
          fileName: asset.fileName ?? undefined,
        };
      });

    if (photos.length === 0) {
      setErrorMessage("Selected image(s) could not be read. Try JPEG, PNG, or WebP.");
      return;
    }

    setOcrLoading(true);
    setOcrProgress(photos.length > 1 ? `SCANNING 1 / ${photos.length}...` : "SCANNING...");
    try {
      const outcome = await extractMenuFromPhotos({
        hotelId: activeHotelId,
        photos,
        onProgress: (current, total) => {
          setOcrProgress(
            total > 1 ? `SCANNING ${current} / ${total}...` : "SCANNING...",
          );
        },
      });

      if (!outcome.ok) {
        setErrorMessage(outcome.message);
        return;
      }

      const existingOcrItems =
        draftSource === "ocr"
          ? drafts.map((d) => ({
              category: d.category,
              department: d.department,
              name: d.name,
              price: Math.max(0, Number.parseFloat(d.price) || 0),
              dietary: d.dietary,
              is_morning_preorder_eligible: d.isMorningPreorderEligible,
            }))
          : [];

      const mergedItems = mergeOcrMenuItems(existingOcrItems, outcome.items);
      const stamp = Date.now();
      const ocrDrafts: DraftMenuItem[] = mergedItems.map((item, idx) => ({
        key: `ocr-${stamp}-${idx}`,
        selected: true,
        category: item.category,
        department: item.department,
        name: item.name,
        price: String(item.price),
        dietary: item.dietary,
        isMorningPreorderEligible: item.is_morning_preorder_eligible ?? false,
        sortOrder: idx + 1,
      }));

      setDrafts(ocrDrafts);
      setDraftSource("ocr");
      setSelectedCategory("ALL");
      setStatusMessage(
        `Scanned ${outcome.scannedPages} page${outcome.scannedPages === 1 ? "" : "s"} (${ocrDrafts.length} unique item${ocrDrafts.length === 1 ? "" : "s"} ready to review & publish).`,
      );
      if (outcome.failedPages > 0) {
        setErrorMessage(
          `${outcome.failedPages} page${outcome.failedPages === 1 ? "" : "s"} failed: ${outcome.warnings.join(" | ")}`,
        );
      }
    } finally {
      setOcrLoading(false);
      setOcrProgress(null);
    }
  };

  const handlePublishSelected = async () => {
    if (!activeHotelId) return;
    setErrorMessage(null);
    setStatusMessage(null);

    const items = drafts
      .filter((d) => d.selected && d.name.trim().length > 0)
      .map((d) => ({
        category: d.category,
        department: d.department,
        name: d.name.trim(),
        price: Math.max(0, Number.parseFloat(d.price) || 0),
        dietary: d.dietary,
        is_morning_preorder_eligible: d.isMorningPreorderEligible,
        sort_order: d.sortOrder,
        is_available: true,
      }));

    if (items.length === 0) {
      setErrorMessage("Tick at least 1 menu item to publish.");
      return;
    }

    setPublishing(true);
    try {
      const { data, error } = await supabase.rpc("bulk_upsert_menu_items", {
        p_hotel_id: activeHotelId,
        p_items: items,
      });
      if (error) throw new Error(error.message);
      const res = data as unknown as {
        upserted_count: number;
        menu_items_count: number;
      };
      setStatusMessage(
        `Published ${res.upserted_count} items (${res.menu_items_count} live total).`,
      );
      await loadPublished();
      setTab("live");
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Publish failed");
    } finally {
      setPublishing(false);
    }
  };

  const handleToggleStock = async (item: PublishedMenuItem) => {
    if (!activeHotelId) return;
    await supabase.rpc("update_menu_item_price_or_stock", {
      p_hotel_id: activeHotelId,
      p_menu_item_id: item.id,
      p_is_available: !item.is_available,
    });
    await loadPublished();
  };

  const handleTurnAllOn = async () => {
    if (!activeHotelId) return;
    await supabase.rpc("update_menu_item_price_or_stock", {
      p_hotel_id: activeHotelId,
      p_turn_all_on: true,
    });
    await loadPublished();
  };

  return (
    <SafeAreaView style={styles.safeArea} edges={["top", "left", "right"]}>
      <View style={styles.darkStage}>
        <Text style={styles.eyebrow}>DUAL 60-SECOND MENU BUILDER</Text>
        <Text style={styles.title}>Menu &amp; Stock</Text>

        <View style={styles.modeTabs}>
          <Pressable
            onPress={() => setTab("builder")}
            style={[styles.modeTab, tab === "builder" && styles.modeTabActive]}
          >
            <Text
              style={[
                styles.modeTabText,
                tab === "builder" && styles.modeTabTextActive,
              ]}
            >
              BUILD ({drafts.length})
            </Text>
          </Pressable>
          <Pressable
            onPress={() => setTab("live")}
            style={[styles.modeTab, tab === "live" && styles.modeTabActive]}
          >
            <Text
              style={[
                styles.modeTabText,
                tab === "live" && styles.modeTabTextActive,
              ]}
            >
              LIVE MENU ({published.length})
            </Text>
          </Pressable>
        </View>

        {tab === "builder" ? (
          <View style={styles.ocrRow}>
            <Pressable
              disabled={ocrLoading}
              onPress={() => void handleSnapPaperMenu()}
              style={styles.ocrBtn}
            >
              {ocrLoading ? (
                <ActivityIndicator color="#0D0D0D" size="small" />
              ) : (
                <Camera size={14} color="#0D0D0D" />
              )}
              <Text style={styles.ocrBtnText}>
                {ocrLoading
                  ? ocrProgress ?? "SCANNING..."
                  : draftSource === "ocr"
                    ? "+ ADD MENU PAGES (OCR)"
                    : "SNAP PAPER MENU (OCR)"}
              </Text>
            </Pressable>
            <Pressable
              onPress={() => {
                setDrafts(buildStarterDrafts());
                setDraftSource("starter");
                setSelectedCategory("ALL");
                setErrorMessage(null);
                setStatusMessage("Loaded 72-item Hill-Station Starter Catalog.");
              }}
              style={styles.resetBtn}
            >
              <RefreshCw size={13} color="#FFFFFF" />
              <Text style={styles.resetBtnText}>72-ITEM CATALOG</Text>
            </Pressable>
          </View>
        ) : (
          <Pressable onPress={() => void handleTurnAllOn()} style={styles.turnOnBtn}>
            <Text style={styles.turnOnBtnText}>TURN ALL BACK ON</Text>
          </Pressable>
        )}
      </View>

      <View style={styles.lightSheet}>
        {statusMessage ? (
          <View style={styles.statusBox}>
            <Text style={styles.statusText}>{statusMessage}</Text>
          </View>
        ) : null}
        {errorMessage ? (
          <View style={styles.errorBox}>
            <Text style={styles.errorText}>{errorMessage}</Text>
          </View>
        ) : null}

        {tab === "builder" ? (
          <>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              style={styles.catScroll}
              contentContainerStyle={{ gap: 6, paddingHorizontal: 16 }}
            >
              {categories.map((cat) => (
                <Pressable
                  key={cat}
                  onPress={() => setSelectedCategory(cat)}
                  style={[
                    styles.catPill,
                    selectedCategory === cat && styles.catPillActive,
                  ]}
                >
                  <Text
                    style={[
                      styles.catPillText,
                      selectedCategory === cat && styles.catPillTextActive,
                    ]}
                  >
                    {cat === "ALL" ? `ALL (${drafts.length})` : cat}
                  </Text>
                </Pressable>
              ))}
            </ScrollView>

            <ScrollView
              style={{ flex: 1 }}
              contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 88 }}
            >
              {visibleDrafts.map((item) => (
                <View key={item.key} style={styles.itemRow}>
                  <Pressable
                    onPress={() =>
                      setDrafts((prev) =>
                        prev.map((d) =>
                          d.key === item.key
                            ? { ...d, selected: !d.selected }
                            : d,
                        ),
                      )
                    }
                    style={[
                      styles.checkBox,
                      item.selected && styles.checkBoxActive,
                    ]}
                  >
                    {item.selected ? <Check size={12} color="#FFFFFF" /> : null}
                  </Pressable>

                  <View style={{ flex: 1, marginLeft: 10 }}>
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                      <DietaryBadge dietary={item.dietary} />
                      <Text style={styles.itemName} numberOfLines={1}>
                        {item.name}
                      </Text>
                    </View>
                    <Text style={styles.itemMeta}>
                      {item.department === "room_service" ? "RM SVC" : "KITCHEN"}
                      {item.isMorningPreorderEligible ? " · MORNING" : ""}
                    </Text>
                  </View>

                  <View style={styles.priceBox}>
                    <Text style={styles.rsPrefix}>₹</Text>
                    <TextInput
                      style={styles.priceInput}
                      value={item.price}
                      keyboardType="number-pad"
                      onChangeText={(val) =>
                        setDrafts((prev) =>
                          prev.map((d) =>
                            d.key === item.key
                              ? { ...d, price: val.replace(/[^0-9.]/g, "") }
                              : d,
                          ),
                        )
                      }
                    />
                  </View>
                </View>
              ))}
            </ScrollView>

            <View style={styles.stickyFooter}>
              <Pressable
                disabled={publishing}
                onPress={() => void handlePublishSelected()}
                style={[styles.publishBtn, publishing && { opacity: 0.6 }]}
              >
                {publishing ? (
                  <ActivityIndicator color="#FFFFFF" />
                ) : (
                  <Text style={styles.publishBtnText}>
                    PUBLISH {selectedCount} SELECTED ITEMS →
                  </Text>
                )}
              </Pressable>
            </View>
          </>
        ) : (
          <ScrollView
            style={{ flex: 1 }}
            contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 28 }}
          >
            {published.length === 0 ? (
              <Text style={styles.emptyText}>
                No published menu items yet. Switch to BUILD to publish the
                72-item Starter Catalog in 1 tap.
              </Text>
            ) : (
              published.map((item) => (
                <View key={item.id} style={styles.itemRow}>
                  <View style={{ flex: 1 }}>
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                      <DietaryBadge dietary={item.dietary} />
                      <Text
                        style={[
                          styles.itemName,
                          !item.is_available && { color: "#A1A1AA" },
                        ]}
                        numberOfLines={1}
                      >
                        {item.name}
                      </Text>
                    </View>
                    <Text style={styles.itemMeta}>
                      ₹{Number(item.price)} ·{" "}
                      {item.department === "room_service" ? "RM SVC" : "KITCHEN"}
                    </Text>
                  </View>

                  <Pressable
                    onPress={() => void handleToggleStock(item)}
                    style={[
                      styles.stockToggle,
                      item.is_available ? styles.stockIn : styles.stockOut,
                    ]}
                  >
                    <Text
                      style={[
                        styles.stockToggleText,
                        item.is_available
                          ? styles.stockInText
                          : styles.stockOutText,
                      ]}
                    >
                      {item.is_available ? "IN STOCK" : "OUT"}
                    </Text>
                  </Pressable>
                </View>
              ))
            )}
          </ScrollView>
        )}
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: SARAI_COLORS.canvasDark },
  darkStage: {
    backgroundColor: SARAI_COLORS.canvasDark,
    paddingHorizontal: 16,
    paddingTop: 16,
    paddingBottom: 14,
  },
  eyebrow: {
    fontFamily: "JetBrainsMono_600SemiBold",
    fontSize: 10,
    letterSpacing: 1.5,
    color: SARAI_COLORS.inkMutedOnDark,
    marginBottom: 4,
  },
  title: {
    fontFamily: "PlusJakartaSans_800ExtraBold",
    fontSize: 24,
    letterSpacing: -0.6,
    color: "#FFFFFF",
    marginBottom: 12,
  },
  modeTabs: { flexDirection: "row", gap: 6, marginBottom: 12 },
  modeTab: {
    flex: 1,
    paddingVertical: 9,
    borderWidth: 1,
    borderColor: SARAI_COLORS.hairlineDark,
    alignItems: "center",
    borderRadius: SARAI_RADIUS.none,
  },
  modeTabActive: {
    backgroundColor: "#FFFFFF",
    borderColor: "#FFFFFF",
  },
  modeTabText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 10,
    letterSpacing: 1,
    color: SARAI_COLORS.inkMutedOnDark,
  },
  modeTabTextActive: { color: SARAI_COLORS.inkPrimary },
  ocrRow: { flexDirection: "row", gap: 8 },
  ocrBtn: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    backgroundColor: "#FFFFFF",
    paddingVertical: 10,
    borderRadius: SARAI_RADIUS.none,
  },
  ocrBtnText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 10,
    color: SARAI_COLORS.inkPrimary,
  },
  resetBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    borderWidth: 1,
    borderColor: SARAI_COLORS.hairlineDark,
    paddingHorizontal: 10,
    paddingVertical: 10,
    borderRadius: SARAI_RADIUS.none,
  },
  resetBtnText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 9,
    color: "#FFFFFF",
  },
  turnOnBtn: {
    borderWidth: 1,
    borderColor: "#FFFFFF",
    paddingVertical: 9,
    alignItems: "center",
    borderRadius: SARAI_RADIUS.none,
  },
  turnOnBtnText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 10,
    color: "#FFFFFF",
    letterSpacing: 1,
  },
  lightSheet: { flex: 1, backgroundColor: "#FFFFFF", paddingTop: 12 },
  statusBox: {
    marginHorizontal: 16,
    marginBottom: 8,
    padding: 10,
    backgroundColor: "#DCFCE7",
    borderWidth: 1,
    borderColor: "#86EFAC",
  },
  statusText: {
    fontFamily: "PlusJakartaSans_600SemiBold",
    fontSize: 12,
    color: "#166534",
  },
  errorBox: {
    marginHorizontal: 16,
    marginBottom: 8,
    padding: 10,
    backgroundColor: "#FEF2F2",
    borderWidth: 1,
    borderColor: "#FCA5A5",
  },
  errorText: {
    fontFamily: "PlusJakartaSans_600SemiBold",
    fontSize: 12,
    color: SARAI_COLORS.crimsonBg,
  },
  catScroll: { maxHeight: 40, marginBottom: 8 },
  catPill: {
    borderWidth: 1,
    borderColor: SARAI_COLORS.dividerLight,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: SARAI_RADIUS.none,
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
  itemRow: {
    flexDirection: "row",
    alignItems: "center",
    borderBottomWidth: 1,
    borderBottomColor: SARAI_COLORS.dividerLight,
    paddingVertical: 11,
  },
  checkBox: {
    width: 20,
    height: 20,
    borderWidth: 1.5,
    borderColor: SARAI_COLORS.inkPrimary,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: SARAI_RADIUS.none,
  },
  checkBoxActive: { backgroundColor: SARAI_COLORS.canvasDark },
  itemName: {
    flex: 1,
    fontFamily: "PlusJakartaSans_600SemiBold",
    fontSize: 13,
    color: SARAI_COLORS.inkPrimary,
  },
  itemMeta: {
    fontFamily: "JetBrainsMono_500Medium",
    fontSize: 9,
    letterSpacing: 0.8,
    color: SARAI_COLORS.inkSecondary,
    marginTop: 2,
    marginLeft: 20,
    fontVariant: ["tabular-nums"],
  },
  priceBox: {
    flexDirection: "row",
    alignItems: "center",
    borderWidth: 1,
    borderColor: SARAI_COLORS.dividerLight,
    paddingHorizontal: 6,
    width: 82,
    overflow: "hidden",
    borderRadius: SARAI_RADIUS.none,
  },
  rsPrefix: {
    fontFamily: "JetBrainsMono_600SemiBold",
    fontSize: 12,
    color: SARAI_COLORS.inkSecondary,
  },
  priceInput: {
    flex: 1,
    minWidth: 0,
    width: "100%",
    paddingVertical: 6,
    paddingLeft: 2,
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 12,
    color: SARAI_COLORS.inkPrimary,
    textAlign: "right",
    fontVariant: ["tabular-nums"],
  },
  stickyFooter: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    padding: 12,
    backgroundColor: "#FFFFFF",
    borderTopWidth: 1,
    borderTopColor: SARAI_COLORS.dividerLight,
  },
  publishBtn: {
    backgroundColor: SARAI_COLORS.canvasDark,
    paddingVertical: 14,
    alignItems: "center",
    borderRadius: SARAI_RADIUS.none,
  },
  publishBtnText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 11,
    letterSpacing: 0.8,
    color: "#FFFFFF",
  },
  emptyText: {
    fontFamily: "PlusJakartaSans_500Medium",
    fontSize: 13,
    color: SARAI_COLORS.inkSecondary,
    paddingVertical: 28,
    textAlign: "center",
  },
  stockToggle: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderWidth: 1,
    borderRadius: SARAI_RADIUS.none,
  },
  stockIn: { borderColor: "#16A34A", backgroundColor: "#DCFCE7" },
  stockOut: { borderColor: "#DC2626", backgroundColor: "#FEF2F2" },
  stockToggleText: { fontFamily: "JetBrainsMono_700Bold", fontSize: 9 },
  stockInText: { color: "#166534" },
  stockOutText: { color: "#991B1B" },
});
