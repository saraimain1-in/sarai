import { useCallback, useEffect, useState } from "react";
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
import { Camera, Check, Plus, X } from "lucide-react-native";
import {
  SARAI_COLORS,
  SARAI_RADIUS,
  inferMenuItemMetadata,
} from "@sarai/shared";
import { DietaryBadge } from "../../components/DietaryBadge";
import { KitchenMenuBoard } from "../../components/KitchenMenuBoard";
import { useAppContext } from "../../lib/app-context";
import { useI18n } from "../../lib/i18n";
import { extractMenuFromPhotos, mergeOcrMenuItems } from "../../lib/menu-ocr";
import { supabase } from "../../lib/supabase";

interface ScannedDraftItem {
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

export default function OwnerMenuScreen() {
  const { activeHotelId } = useAppContext();
  const { t } = useI18n();

  const [activeTab, setActiveTab] = useState<"kitchen" | "room_service">("kitchen");
  const [kitchenCount, setKitchenCount] = useState(0);
  const [roomCount, setRoomCount] = useState(0);
  const [kitchenCategories, setKitchenCategories] = useState<string[]>([]);
  const [roomCategories, setRoomCategories] = useState<string[]>([]);
  const [boardRefreshSignal, setBoardRefreshSignal] = useState(0);

  // Scanned paper menu review queue (shown ONLY after scanning a photo)
  const [scannedDrafts, setScannedDrafts] = useState<ScannedDraftItem[]>([]);
  const [ocrLoading, setOcrLoading] = useState(false);
  const [ocrProgress, setOcrProgress] = useState<string | null>(null);
  const [publishing, setPublishing] = useState(false);

  // Inline manual item form
  const [showAddForm, setShowAddForm] = useState(false);
  const [newName, setNewName] = useState("");
  const [newPrice, setNewPrice] = useState("");
  const [newCategory, setNewCategory] = useState("Specials");
  const [newDepartment, setNewDepartment] = useState<"kitchen" | "room_service">("kitchen");
  const [newDietary, setNewDietary] = useState<"veg" | "non_veg" | "egg">("veg");
  const [newMorning, setNewMorning] = useState(false);
  const [addingItem, setAddingItem] = useState(false);

  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const loadCounts = useCallback(async () => {
    if (!activeHotelId) return;
    const { data } = await supabase
      .from("menu_items")
      .select("department, menu_categories(name)")
      .eq("hotel_id", activeHotelId);

    let kCount = 0;
    let rCount = 0;
    const kCats = new Set<string>();
    const rCats = new Set<string>();

    for (const row of data ?? []) {
      const catRel = row.menu_categories as
        | { name?: string | null }
        | { name?: string | null }[]
        | null;
      const catName = Array.isArray(catRel)
        ? catRel[0]?.name ?? ""
        : catRel?.name ?? "";

      if (row.department === "room_service") {
        rCount += 1;
        if (catName) rCats.add(catName);
      } else {
        kCount += 1;
        if (catName) kCats.add(catName);
      }
    }

    setKitchenCount(kCount);
    setRoomCount(rCount);
    setKitchenCategories(Array.from(kCats));
    setRoomCategories(Array.from(rCats));
  }, [activeHotelId]);

  useEffect(() => {
    void loadCounts();
  }, [loadCounts, boardRefreshSignal]);

  const activeCategories =
    newDepartment === "room_service" ? roomCategories : kitchenCategories;

  const selectedScanCount = scannedDrafts.filter((d) => d.selected).length;

  const handleScanMenu = async () => {
    if (!activeHotelId) return;
    setErrorMessage(null);
    setStatusMessage(null);

    const pickerRes = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ["images"],
      allowsMultipleSelection: true,
      selectionLimit: 8,
      base64: true,
      quality: 0.7,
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

      const existingOcrItems = scannedDrafts.map((d) => ({
        category: d.category,
        department: d.department,
        name: d.name,
        price: Math.max(0, Number.parseFloat(d.price) || 0),
        dietary: d.dietary,
        is_morning_preorder_eligible: d.isMorningPreorderEligible,
      }));

      const mergedItems = mergeOcrMenuItems(existingOcrItems, outcome.items);
      const stamp = Date.now();
      const nextDrafts: ScannedDraftItem[] = mergedItems.map((item, idx) => ({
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

      setScannedDrafts(nextDrafts);
      setShowAddForm(false);
      setStatusMessage(
        `Scanned ${outcome.scannedPages} page${outcome.scannedPages === 1 ? "" : "s"} (${nextDrafts.length} item${nextDrafts.length === 1 ? "" : "s"} ready to save).`,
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

  const handleSaveScanned = async () => {
    if (!activeHotelId) return;
    setErrorMessage(null);
    setStatusMessage(null);

    const items = scannedDrafts
      .filter((d) => d.selected && d.name.trim().length > 0)
      .map((d) => {
        const meta = inferMenuItemMetadata(d.name.trim(), d.category, d.department);
        return {
          category: d.category,
          department: d.department,
          name: d.name.trim(),
          price: Math.max(0, Number.parseFloat(d.price) || 0),
          dietary: d.dietary,
          is_morning_preorder_eligible: d.isMorningPreorderEligible,
          sort_order: d.sortOrder,
          is_available: true,
          service_preference: meta.service_preference,
          pairing_role: meta.pairing_role,
          ingredient_tags: meta.ingredient_tags,
          is_core_always_on: meta.is_core_always_on,
        };
      });

    if (items.length === 0) {
      setErrorMessage("Tick at least 1 scanned item to save.");
      return;
    }

    setPublishing(true);
    try {
      const { data, error } = await supabase.rpc("bulk_upsert_menu_items", {
        p_hotel_id: activeHotelId,
        p_items: items,
      });
      if (error) throw new Error(error.message);
      const res = data as unknown as { upserted_count: number };
      setScannedDrafts([]);
      setStatusMessage(`Saved ${res.upserted_count} scanned items to live menu.`);
      setBoardRefreshSignal((n) => n + 1);
      await loadCounts();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Save failed");
    } finally {
      setPublishing(false);
    }
  };

  const openAddItemForm = () => {
    setErrorMessage(null);
    setStatusMessage(null);
    setNewDepartment(activeTab);
    setNewCategory(activeTab === "room_service" ? "Room Amenities" : "Specials");
    setNewName("");
    setNewPrice("");
    setNewDietary("veg");
    setNewMorning(false);
    setShowAddForm(true);
  };

  const handleSubmitNewItem = async () => {
    if (!activeHotelId) return;
    setErrorMessage(null);
    setStatusMessage(null);

    const trimmedName = newName.trim();
    const defaultCat = newDepartment === "room_service" ? "Room Amenities" : "Specials";
    const trimmedCategory = newCategory.trim() || defaultCat;
    const parsedPrice = Number.parseFloat(newPrice.trim());

    if (trimmedName.length < 1) {
      setErrorMessage("Enter an item name.");
      return;
    }
    if (!Number.isFinite(parsedPrice) || parsedPrice < 0) {
      setErrorMessage("Enter a valid non-negative price (0 for free).");
      return;
    }

    setAddingItem(true);
    try {
      const meta = inferMenuItemMetadata(trimmedName, trimmedCategory, newDepartment);
      const { error } = await supabase.rpc("bulk_upsert_menu_items", {
        p_hotel_id: activeHotelId,
        p_items: [
          {
            category: trimmedCategory,
            department: newDepartment,
            name: trimmedName,
            price: parsedPrice,
            dietary: newDepartment === "room_service" ? "veg" : newDietary,
            is_morning_preorder_eligible:
              newDepartment === "room_service" ? false : newMorning,
            sort_order: 0,
            is_available: true,
            service_preference: meta.service_preference,
            pairing_role: meta.pairing_role,
            ingredient_tags: meta.ingredient_tags,
            is_core_always_on: meta.is_core_always_on,
          },
        ],
      });
      if (error) throw new Error(error.message);
      setShowAddForm(false);
      setActiveTab(newDepartment);
      setStatusMessage(`Added ${trimmedName} (${parsedPrice > 0 ? `₹${parsedPrice}` : "FREE"}).`);
      setBoardRefreshSignal((n) => n + 1);
      await loadCounts();
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Could not add item.",
      );
    } finally {
      setAddingItem(false);
    }
  };

  return (
    <SafeAreaView style={styles.safeArea} edges={["top", "left", "right"]}>
      <View style={styles.darkStage}>
        <Text style={styles.eyebrow}>{t("menu.eyebrow")}</Text>
        <Text style={styles.title}>{t("menu.title")}</Text>

        {/* Clean 2-Button Top Tab */}
        <View style={styles.modeTabs}>
          <Pressable
            onPress={() => {
              setActiveTab("kitchen");
              setScannedDrafts([]);
              setErrorMessage(null);
            }}
            style={[styles.modeTab, activeTab === "kitchen" && styles.modeTabActive]}
          >
            <Text
              style={[
                styles.modeTabText,
                activeTab === "kitchen" && styles.modeTabTextActive,
              ]}
            >
              {`KITCHEN (${kitchenCount})`}
            </Text>
          </Pressable>
          <Pressable
            onPress={() => {
              setActiveTab("room_service");
              setScannedDrafts([]);
              setErrorMessage(null);
            }}
            style={[styles.modeTab, activeTab === "room_service" && styles.modeTabActive]}
          >
            <Text
              style={[
                styles.modeTabText,
                activeTab === "room_service" && styles.modeTabTextActive,
              ]}
            >
              {`ROOM (${roomCount})`}
            </Text>
          </Pressable>
        </View>

        {/* 2 Primary Actions: Scan Menu or Add Manually */}
        <View style={styles.actionRow}>
          <Pressable
            disabled={ocrLoading}
            onPress={() => void handleScanMenu()}
            style={styles.primaryActionBtn}
          >
            {ocrLoading ? (
              <ActivityIndicator color="#0D0D0D" size="small" />
            ) : (
              <Camera size={14} color="#0D0D0D" />
            )}
            <Text style={styles.primaryActionText}>
              {ocrLoading ? ocrProgress ?? "SCANNING..." : "SCAN MENU"}
            </Text>
          </Pressable>

          <Pressable
            onPress={() => (showAddForm ? setShowAddForm(false) : openAddItemForm())}
            style={styles.secondaryActionBtn}
          >
            {showAddForm ? (
              <X size={14} color="#FFFFFF" />
            ) : (
              <Plus size={14} color="#FFFFFF" />
            )}
            <Text style={styles.secondaryActionText}>
              {showAddForm ? "CANCEL" : "ADD ITEM"}
            </Text>
          </Pressable>
        </View>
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

        {showAddForm ? (
          <View style={styles.addCard}>
            <View style={styles.addHeaderRow}>
              <Text style={styles.addCardTitle}>
                {newDepartment === "room_service" ? "NEW ROOM ITEM" : "NEW KITCHEN ITEM"}
              </Text>
              <View style={styles.toggleGroup}>
                <Pressable
                  onPress={() => {
                    setNewDepartment("kitchen");
                    if (newCategory === "Room Amenities") setNewCategory("Specials");
                  }}
                  style={[
                    styles.miniToggle,
                    newDepartment === "kitchen" && styles.miniToggleActive,
                  ]}
                >
                  <Text
                    style={[
                      styles.miniToggleText,
                      newDepartment === "kitchen" && styles.miniToggleTextActive,
                    ]}
                  >
                    KITCHEN
                  </Text>
                </Pressable>
                <Pressable
                  onPress={() => {
                    setNewDepartment("room_service");
                    if (newCategory === "Specials") setNewCategory("Room Amenities");
                  }}
                  style={[
                    styles.miniToggle,
                    newDepartment === "room_service" && styles.miniToggleActive,
                  ]}
                >
                  <Text
                    style={[
                      styles.miniToggleText,
                      newDepartment === "room_service" && styles.miniToggleTextActive,
                    ]}
                  >
                    ROOM
                  </Text>
                </Pressable>
              </View>
            </View>

            <View style={styles.addRow}>
              <TextInput
                style={[styles.addInput, { flex: 1 }]}
                value={newName}
                onChangeText={setNewName}
                placeholder={
                  newDepartment === "room_service"
                    ? "e.g. Extra Blanket, Room Heater"
                    : "e.g. Aloo Paratha, Dal Makhani"
                }
                placeholderTextColor="#A1A1AA"
              />
              <View style={styles.addPriceBox}>
                <Text style={styles.rsPrefix}>₹</Text>
                <TextInput
                  style={styles.priceInput}
                  value={newPrice}
                  keyboardType="number-pad"
                  placeholder="0"
                  placeholderTextColor="#A1A1AA"
                  onChangeText={(val) => setNewPrice(val.replace(/[^0-9.]/g, ""))}
                />
              </View>
            </View>

            <TextInput
              style={[styles.addInput, { marginTop: 8 }]}
              value={newCategory}
              onChangeText={setNewCategory}
              placeholder={
                newDepartment === "room_service"
                  ? "Category (e.g. Room Amenities)"
                  : "Category (e.g. Breakfast, Mains)"
              }
              placeholderTextColor="#A1A1AA"
            />

            {activeCategories.length > 0 ? (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                style={{ marginTop: 6, maxHeight: 30 }}
                contentContainerStyle={{ gap: 6 }}
              >
                {activeCategories.map((cat) => (
                  <Pressable
                    key={cat}
                    onPress={() => setNewCategory(cat)}
                    style={[
                      styles.quickChip,
                      newCategory === cat && styles.quickChipActive,
                    ]}
                  >
                    <Text
                      style={[
                        styles.quickChipText,
                        newCategory === cat && styles.quickChipTextActive,
                      ]}
                    >
                      {cat}
                    </Text>
                  </Pressable>
                ))}
              </ScrollView>
            ) : null}

            {newDepartment === "kitchen" ? (
              <View style={styles.addOptionsRow}>
                <View style={styles.toggleGroup}>
                  {(["veg", "egg", "non_veg"] as const).map((diet) => (
                    <Pressable
                      key={diet}
                      onPress={() => setNewDietary(diet)}
                      style={[
                        styles.miniToggle,
                        newDietary === diet && styles.miniToggleActive,
                      ]}
                    >
                      <Text
                        style={[
                          styles.miniToggleText,
                          newDietary === diet && styles.miniToggleTextActive,
                        ]}
                      >
                        {diet === "non_veg" ? "NON-VEG" : diet.toUpperCase()}
                      </Text>
                    </Pressable>
                  ))}
                </View>

                <Pressable
                  onPress={() => setNewMorning((prev) => !prev)}
                  style={[
                    styles.miniToggle,
                    newMorning && styles.miniToggleActive,
                  ]}
                >
                  <Text
                    style={[
                      styles.miniToggleText,
                      newMorning && styles.miniToggleTextActive,
                    ]}
                  >
                    {newMorning ? "✓ MORNING" : "MORNING"}
                  </Text>
                </Pressable>
              </View>
            ) : null}

            <Pressable
              disabled={addingItem}
              onPress={() => void handleSubmitNewItem()}
              style={[styles.addSubmitBtn, addingItem && { opacity: 0.6 }]}
            >
              {addingItem ? (
                <ActivityIndicator color="#FFFFFF" size="small" />
              ) : (
                <Text style={styles.addSubmitBtnText}>SAVE ITEM →</Text>
              )}
            </Pressable>
          </View>
        ) : null}

        {scannedDrafts.length > 0 ? (
          <>
            <View style={styles.scanHeader}>
              <Text style={styles.scanHeaderTitle}>
                {`SCANNED (${selectedScanCount} SELECTED)`}
              </Text>
              <View style={{ flexDirection: "row", gap: 6 }}>
                <Pressable
                  disabled={ocrLoading}
                  onPress={() => void handleScanMenu()}
                  style={styles.scanHeaderBtn}
                >
                  <Text style={styles.scanHeaderBtnText}>+ MORE PAGES</Text>
                </Pressable>
                <Pressable
                  onPress={() => setScannedDrafts([])}
                  style={styles.scanHeaderBtn}
                >
                  <Text style={[styles.scanHeaderBtnText, { color: SARAI_COLORS.crimsonBg }]}>
                    DISCARD
                  </Text>
                </Pressable>
              </View>
            </View>

            <ScrollView
              style={{ flex: 1 }}
              contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 88 }}
            >
              {scannedDrafts.map((item) => (
                <View key={item.key} style={styles.itemRow}>
                  <Pressable
                    onPress={() =>
                      setScannedDrafts((prev) =>
                        prev.map((d) =>
                          d.key === item.key ? { ...d, selected: !d.selected } : d,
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
                      {`${item.category.toUpperCase()} · ${item.department === "room_service" ? "ROOM" : "KITCHEN"}`}
                    </Text>
                  </View>

                  <View style={styles.priceBox}>
                    <Text style={styles.rsPrefix}>₹</Text>
                    <TextInput
                      style={styles.priceInput}
                      value={item.price}
                      keyboardType="number-pad"
                      onChangeText={(val) =>
                        setScannedDrafts((prev) =>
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
                onPress={() => void handleSaveScanned()}
                style={[styles.publishBtn, publishing && { opacity: 0.6 }]}
              >
                {publishing ? (
                  <ActivityIndicator color="#FFFFFF" />
                ) : (
                  <Text style={styles.publishBtnText}>
                    {`SAVE ${selectedScanCount} ITEMS TO MENU →`}
                  </Text>
                )}
              </Pressable>
            </View>
          </>
        ) : activeHotelId ? (
          <KitchenMenuBoard
            hotelId={activeHotelId}
            role="owner"
            departmentFilter={activeTab}
            refreshSignal={boardRefreshSignal}
            compactHeader
          />
        ) : null}
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: SARAI_COLORS.canvasDark },
  darkStage: {
    backgroundColor: SARAI_COLORS.canvasDark,
    paddingHorizontal: 14,
    paddingTop: 14,
    paddingBottom: 10,
  },
  eyebrow: {
    fontFamily: "JetBrainsMono_600SemiBold",
    fontSize: 10,
    letterSpacing: 1.5,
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
  modeTabs: { flexDirection: "row", gap: 6, marginBottom: 8 },
  modeTab: {
    flex: 1,
    paddingVertical: 10,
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
    fontSize: 11,
    letterSpacing: 1,
    color: SARAI_COLORS.inkMutedOnDark,
  },
  modeTabTextActive: { color: SARAI_COLORS.inkPrimary },
  actionRow: { flexDirection: "row", gap: 8 },
  primaryActionBtn: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    backgroundColor: "#FFFFFF",
    paddingVertical: 10,
    borderRadius: SARAI_RADIUS.none,
  },
  primaryActionText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 10,
    letterSpacing: 0.8,
    color: SARAI_COLORS.inkPrimary,
  },
  secondaryActionBtn: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    borderWidth: 1,
    borderColor: SARAI_COLORS.hairlineDark,
    paddingVertical: 10,
    borderRadius: SARAI_RADIUS.none,
  },
  secondaryActionText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 10,
    letterSpacing: 0.8,
    color: "#FFFFFF",
  },
  lightSheet: { flex: 1, backgroundColor: "#FFFFFF" },
  statusBox: {
    marginHorizontal: 14,
    marginTop: 8,
    padding: 9,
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
    marginHorizontal: 14,
    marginTop: 8,
    padding: 9,
    backgroundColor: "#FEF2F2",
    borderWidth: 1,
    borderColor: "#FCA5A5",
  },
  errorText: {
    fontFamily: "PlusJakartaSans_600SemiBold",
    fontSize: 12,
    color: SARAI_COLORS.crimsonBg,
  },
  addCard: {
    margin: 14,
    padding: 12,
    borderWidth: 1.5,
    borderColor: SARAI_COLORS.inkPrimary,
    backgroundColor: "#FAFAFA",
    borderRadius: SARAI_RADIUS.none,
  },
  addHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 8,
  },
  addCardTitle: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 10,
    letterSpacing: 1,
    color: SARAI_COLORS.inkPrimary,
  },
  addRow: { flexDirection: "row", gap: 8, alignItems: "center" },
  addInput: {
    borderWidth: 1,
    borderColor: SARAI_COLORS.dividerLight,
    backgroundColor: "#FFFFFF",
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontFamily: "PlusJakartaSans_500Medium",
    fontSize: 12,
    color: SARAI_COLORS.inkPrimary,
    borderRadius: SARAI_RADIUS.none,
  },
  addPriceBox: {
    flexDirection: "row",
    alignItems: "center",
    borderWidth: 1,
    borderColor: SARAI_COLORS.dividerLight,
    backgroundColor: "#FFFFFF",
    paddingHorizontal: 6,
    width: 82,
    overflow: "hidden",
    borderRadius: SARAI_RADIUS.none,
  },
  quickChip: {
    borderWidth: 1,
    borderColor: SARAI_COLORS.dividerLight,
    backgroundColor: "#FFFFFF",
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: SARAI_RADIUS.none,
  },
  quickChipActive: {
    backgroundColor: SARAI_COLORS.canvasDark,
    borderColor: SARAI_COLORS.canvasDark,
  },
  quickChipText: {
    fontFamily: "JetBrainsMono_600SemiBold",
    fontSize: 9,
    color: SARAI_COLORS.inkPrimary,
  },
  quickChipTextActive: { color: "#FFFFFF" },
  addOptionsRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    flexWrap: "wrap",
    gap: 8,
    marginTop: 8,
  },
  toggleGroup: { flexDirection: "row", gap: 4 },
  miniToggle: {
    borderWidth: 1,
    borderColor: SARAI_COLORS.dividerLight,
    backgroundColor: "#FFFFFF",
    paddingHorizontal: 8,
    paddingVertical: 6,
    borderRadius: SARAI_RADIUS.none,
  },
  miniToggleActive: {
    backgroundColor: SARAI_COLORS.canvasDark,
    borderColor: SARAI_COLORS.canvasDark,
  },
  miniToggleText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 9,
    color: SARAI_COLORS.inkPrimary,
  },
  miniToggleTextActive: { color: "#FFFFFF" },
  addSubmitBtn: {
    marginTop: 10,
    backgroundColor: SARAI_COLORS.canvasDark,
    paddingVertical: 11,
    alignItems: "center",
    borderRadius: SARAI_RADIUS.none,
  },
  addSubmitBtnText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 10,
    color: "#FFFFFF",
    letterSpacing: 0.8,
  },
  scanHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: SARAI_COLORS.dividerLight,
    backgroundColor: "#FAFAFA",
  },
  scanHeaderTitle: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 10,
    letterSpacing: 1,
    color: SARAI_COLORS.inkPrimary,
  },
  scanHeaderBtn: {
    borderWidth: 1,
    borderColor: SARAI_COLORS.dividerLight,
    backgroundColor: "#FFFFFF",
    paddingHorizontal: 8,
    paddingVertical: 5,
  },
  scanHeaderBtnText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 9,
    color: SARAI_COLORS.inkPrimary,
  },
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
});
