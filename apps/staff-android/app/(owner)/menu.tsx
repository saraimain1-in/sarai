import { useCallback, useEffect, useMemo, useRef, useState, type ComponentRef } from "react";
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
import {
  Camera,
  Check,
  ChevronLeft,
  ChevronRight,
  Plus,
  RefreshCw,
  X,
} from "lucide-react-native";
import {
  HILL_STATION_STARTER_CATALOG,
  SARAI_COLORS,
  SARAI_RADIUS,
  STARTER_MENU_CATEGORIES,
} from "@sarai/shared";
import { DietaryBadge } from "../../components/DietaryBadge";
import { useAppContext } from "../../lib/app-context";
import { useI18n } from "../../lib/i18n";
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
  category: string;
  price: number;
  dietary: "veg" | "non_veg" | "egg";
  department: "kitchen" | "room_service";
  is_available: boolean;
  is_morning_preorder_eligible: boolean;
}

interface CategoryStripProps {
  categories: string[];
  selected: string;
  totalCount: number;
  onSelect: (category: string) => void;
}

function CategoryStrip({
  categories,
  selected,
  totalCount,
  onSelect,
}: CategoryStripProps) {
  const scrollRef = useRef<ComponentRef<typeof ScrollView>>(null);
  const scrollXRef = useRef(0);

  const slideBy = (delta: number) => {
    const nextX = Math.max(0, scrollXRef.current + delta);
    scrollXRef.current = nextX;
    scrollRef.current?.scrollTo({ x: nextX, animated: true });
  };

  return (
    <View style={styles.catStripRow}>
      <Pressable
        accessibilityLabel="Scroll categories left"
        onPress={() => slideBy(-180)}
        style={styles.catNavBtn}
      >
        <ChevronLeft size={14} color={SARAI_COLORS.inkPrimary} />
      </Pressable>

      <ScrollView
        ref={scrollRef}
        horizontal
        showsHorizontalScrollIndicator={false}
        scrollEventThrottle={16}
        onScroll={(e) => {
          scrollXRef.current = e.nativeEvent.contentOffset.x;
        }}
        style={styles.catScroll}
        contentContainerStyle={styles.catScrollContent}
      >
        {categories.map((cat) => (
          <Pressable
            key={cat}
            onPress={() => onSelect(cat)}
            style={[
              styles.catPill,
              selected === cat && styles.catPillActive,
            ]}
          >
            <Text
              style={[
                styles.catPillText,
                selected === cat && styles.catPillTextActive,
              ]}
            >
              {cat === "ALL" ? `ALL (${totalCount})` : cat}
            </Text>
          </Pressable>
        ))}
      </ScrollView>

      <Pressable
        accessibilityLabel="Scroll categories right"
        onPress={() => slideBy(180)}
        style={styles.catNavBtn}
      >
        <ChevronRight size={14} color={SARAI_COLORS.inkPrimary} />
      </Pressable>
    </View>
  );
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
  const { t } = useI18n();

  const [tab, setTab] = useState<"builder" | "live">("builder");
  const [drafts, setDrafts] = useState<DraftMenuItem[]>(buildStarterDrafts);
  const [draftSource, setDraftSource] = useState<"starter" | "ocr">("starter");
  const [selectedCategory, setSelectedCategory] = useState<string>("ALL");
  const [liveCategory, setLiveCategory] = useState<string>("ALL");
  const [published, setPublished] = useState<PublishedMenuItem[]>([]);
  const [livePriceDrafts, setLivePriceDrafts] = useState<Record<string, string>>({});
  const [savingPriceId, setSavingPriceId] = useState<string | null>(null);
  const [ocrLoading, setOcrLoading] = useState(false);
  const [ocrProgress, setOcrProgress] = useState<string | null>(null);
  const [publishing, setPublishing] = useState(false);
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

  const loadPublished = useCallback(async () => {
    if (!activeHotelId) return;
    const { data } = await supabase
      .from("menu_items")
      .select(
        "id, name, price, dietary, department, is_available, is_morning_preorder_eligible, menu_categories(name)",
      )
      .eq("hotel_id", activeHotelId)
      .order("sort_order", { ascending: true });

    const rows = (data ?? []).map((row) => {
      const catRel = row.menu_categories as
        | { name?: string | null }
        | { name?: string | null }[]
        | null;
      const categoryName = Array.isArray(catRel)
        ? catRel[0]?.name ?? "General"
        : catRel?.name ?? "General";
      return {
        id: row.id,
        name: row.name,
        category: categoryName,
        price: Number(row.price),
        dietary: row.dietary,
        department: row.department,
        is_available: row.is_available,
        is_morning_preorder_eligible: row.is_morning_preorder_eligible,
      } satisfies PublishedMenuItem;
    });

    setPublished(rows);
    const nextPriceDrafts: Record<string, string> = {};
    for (const item of rows) {
      nextPriceDrafts[item.id] = String(item.price);
    }
    setLivePriceDrafts(nextPriceDrafts);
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

  const liveCategories = useMemo(() => {
    const dynamic = Array.from(new Set(published.map((d) => d.category)));
    const ordered = STARTER_MENU_CATEGORIES.filter((c) => dynamic.includes(c));
    const extras = dynamic.filter(
      (c) => !(STARTER_MENU_CATEGORIES as readonly string[]).includes(c),
    );
    return ["ALL", ...ordered, ...extras];
  }, [published]);

  const visibleDrafts = useMemo(() => {
    if (selectedCategory === "ALL") return drafts;
    return drafts.filter((d) => d.category === selectedCategory);
  }, [drafts, selectedCategory]);

  const visiblePublished = useMemo(() => {
    if (liveCategory === "ALL") return published;
    return published.filter((d) => d.category === liveCategory);
  }, [published, liveCategory]);

  const activeTabCategories = useMemo(
    () => (tab === "builder" ? categories : liveCategories).filter((c) => c !== "ALL"),
    [categories, liveCategories, tab],
  );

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

  const handleSaveLivePrice = async (item: PublishedMenuItem) => {
    if (!activeHotelId) return;
    setErrorMessage(null);
    setStatusMessage(null);

    const raw = (livePriceDrafts[item.id] ?? "").trim();
    const parsedPrice = Number.parseFloat(raw);
    if (!Number.isFinite(parsedPrice) || parsedPrice < 0) {
      setErrorMessage(`Enter a valid price for ${item.name}.`);
      return;
    }

    setSavingPriceId(item.id);
    try {
      const { error } = await supabase.rpc("update_menu_item_price_or_stock", {
        p_hotel_id: activeHotelId,
        p_menu_item_id: item.id,
        p_new_price: parsedPrice,
      });
      if (error) {
        throw new Error(error.message);
      }
      setStatusMessage(`Updated ${item.name} to ₹${parsedPrice}.`);
      await loadPublished();
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Could not update item price.",
      );
    } finally {
      setSavingPriceId(null);
    }
  };

  const openAddItemForm = () => {
    setErrorMessage(null);
    setStatusMessage(null);
    const activeCat = tab === "builder" ? selectedCategory : liveCategory;
    setNewCategory(activeCat !== "ALL" ? activeCat : "Specials");
    setNewName("");
    setNewPrice("");
    setNewDepartment("kitchen");
    setNewDietary("veg");
    setNewMorning(false);
    setShowAddForm(true);
  };

  const handleSubmitNewItem = async () => {
    if (!activeHotelId) return;
    setErrorMessage(null);
    setStatusMessage(null);

    const trimmedName = newName.trim();
    const trimmedCategory = newCategory.trim() || "Specials";
    const parsedPrice = Number.parseFloat(newPrice.trim());

    if (trimmedName.length < 1) {
      setErrorMessage("Enter an item name.");
      return;
    }
    if (!Number.isFinite(parsedPrice) || parsedPrice < 0) {
      setErrorMessage("Enter a valid non-negative price (0 for complimentary).");
      return;
    }

    if (tab === "builder") {
      const newDraft: DraftMenuItem = {
        key: `manual-${Date.now()}`,
        selected: true,
        category: trimmedCategory,
        department: newDepartment,
        name: trimmedName,
        price: String(parsedPrice),
        dietary: newDietary,
        isMorningPreorderEligible: newMorning,
        sortOrder: 0,
      };
      setDrafts((prev) => [newDraft, ...prev]);
      if (selectedCategory !== "ALL" && selectedCategory !== trimmedCategory) {
        setSelectedCategory("ALL");
      }
      setShowAddForm(false);
      setStatusMessage(
        `Added ${trimmedName} (₹${parsedPrice}) to BUILD list. Publish to make it live.`,
      );
      return;
    }

    setAddingItem(true);
    try {
      const { error } = await supabase.rpc("bulk_upsert_menu_items", {
        p_hotel_id: activeHotelId,
        p_items: [
          {
            category: trimmedCategory,
            department: newDepartment,
            name: trimmedName,
            price: parsedPrice,
            dietary: newDietary,
            is_morning_preorder_eligible: newMorning,
            sort_order: 0,
            is_available: true,
          },
        ],
      });
      if (error) {
        throw new Error(error.message);
      }
      setShowAddForm(false);
      if (liveCategory !== "ALL" && liveCategory !== trimmedCategory) {
        setLiveCategory(trimmedCategory);
      }
      setStatusMessage(`Added ${trimmedName} (₹${parsedPrice}) to live menu.`);
      await loadPublished();
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Could not add menu item.",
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
              {t("menu.buildTab", { count: drafts.length })}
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
              {t("menu.liveTab", { count: published.length })}
            </Text>
          </Pressable>
        </View>

        {tab === "builder" ? (
          <View style={styles.controlsStack}>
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
                    ? ocrProgress ?? t("common.loading")
                    : draftSource === "ocr"
                      ? t("menu.ocrAddMore")
                      : t("menu.ocrSnap")}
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
                <Text style={styles.resetBtnText}>{t("menu.catalogBtn")}</Text>
              </Pressable>
            </View>
            <Pressable
              onPress={() => (showAddForm ? setShowAddForm(false) : openAddItemForm())}
              style={styles.darkOutlineBtn}
            >
              {showAddForm ? (
                <X size={13} color="#FFFFFF" />
              ) : (
                <Plus size={13} color="#FFFFFF" />
              )}
              <Text style={styles.darkOutlineBtnText}>
                {showAddForm ? t("menu.cancelNewItem") : t("menu.addManual")}
              </Text>
            </Pressable>
          </View>
        ) : (
          <View style={styles.ocrRow}>
            <Pressable onPress={() => void handleTurnAllOn()} style={[styles.darkOutlineBtn, { flex: 1 }]}>
              <Text style={styles.darkOutlineBtnText}>{t("menu.turnAllOn")}</Text>
            </Pressable>
            <Pressable
              onPress={() => (showAddForm ? setShowAddForm(false) : openAddItemForm())}
              style={styles.liveAddBtn}
            >
              {showAddForm ? (
                <X size={13} color="#0D0D0D" />
              ) : (
                <Plus size={13} color="#0D0D0D" />
              )}
              <Text style={styles.liveAddBtnText}>
                {showAddForm ? t("common.cancel") : t("menu.addItem")}
              </Text>
            </Pressable>
          </View>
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

        {showAddForm ? (
          <View style={styles.addCard}>
            <Text style={styles.addCardTitle}>
              {tab === "builder" ? "ADD ITEM TO BUILD LIST" : "ADD ITEM TO LIVE MENU"}
            </Text>

            <View style={styles.addRow}>
              <TextInput
                style={[styles.addInput, { flex: 1 }]}
                value={newName}
                onChangeText={setNewName}
                placeholder="Item name (e.g. Aloo Paratha)"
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
              placeholder="Category (e.g. Breakfast, Specials)"
              placeholderTextColor="#A1A1AA"
            />

            {activeTabCategories.length > 0 ? (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                style={{ marginTop: 6, maxHeight: 30 }}
                contentContainerStyle={{ gap: 6 }}
              >
                {activeTabCategories.map((cat) => (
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

            <View style={styles.addOptionsRow}>
              <View style={styles.toggleGroup}>
                {(["kitchen", "room_service"] as const).map((dept) => (
                  <Pressable
                    key={dept}
                    onPress={() => setNewDepartment(dept)}
                    style={[
                      styles.miniToggle,
                      newDepartment === dept && styles.miniToggleActive,
                    ]}
                  >
                    <Text
                      style={[
                        styles.miniToggleText,
                        newDepartment === dept && styles.miniToggleTextActive,
                      ]}
                    >
                      {dept === "kitchen" ? "KITCHEN" : "RM SVC"}
                    </Text>
                  </Pressable>
                ))}
              </View>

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
            </View>

            <View style={styles.addFooterRow}>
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
                  {newMorning ? "✓ MORNING PRE-ORDER" : "MORNING PRE-ORDER"}
                </Text>
              </Pressable>

              <Pressable
                disabled={addingItem}
                onPress={() => void handleSubmitNewItem()}
                style={[styles.addSubmitBtn, addingItem && { opacity: 0.6 }]}
              >
                {addingItem ? (
                  <ActivityIndicator color="#FFFFFF" size="small" />
                ) : (
                  <Text style={styles.addSubmitBtnText}>
                    {tab === "builder" ? "ADD TO BUILD →" : "SAVE LIVE ITEM →"}
                  </Text>
                )}
              </Pressable>
            </View>
          </View>
        ) : null}

        {tab === "builder" ? (
          <>
            <CategoryStrip
              categories={categories}
              selected={selectedCategory}
              totalCount={drafts.length}
              onSelect={setSelectedCategory}
            />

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
          <>
            {published.length > 0 ? (
              <CategoryStrip
                categories={liveCategories}
                selected={liveCategory}
                totalCount={published.length}
                onSelect={setLiveCategory}
              />
            ) : null}

            <ScrollView
              style={{ flex: 1 }}
              contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 28 }}
            >
              {published.length === 0 ? (
                <Text style={styles.emptyText}>
                  No published menu items yet. Switch to BUILD to publish the
                  72-item Starter Catalog, or tap ADD ITEM above.
                </Text>
              ) : (
                visiblePublished.map((item) => {
                  const draftPriceStr = livePriceDrafts[item.id] ?? String(item.price);
                  const draftParsed = Number.parseFloat(draftPriceStr);
                  const isPriceDirty =
                    Number.isFinite(draftParsed) && draftParsed !== Number(item.price);

                  return (
                    <View key={item.id} style={styles.itemRow}>
                      <View style={{ flex: 1, marginRight: 8 }}>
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
                          {item.department === "room_service" ? "RM SVC" : "KITCHEN"}
                          {item.is_morning_preorder_eligible ? " · MORNING" : ""}
                        </Text>
                      </View>

                      <View style={styles.liveControlsRow}>
                        <View style={styles.livePriceBox}>
                          <Text style={styles.rsPrefix}>₹</Text>
                          <TextInput
                            style={styles.priceInput}
                            value={draftPriceStr}
                            keyboardType="number-pad"
                            returnKeyType="done"
                            onSubmitEditing={() => void handleSaveLivePrice(item)}
                            onChangeText={(val) =>
                              setLivePriceDrafts((prev) => ({
                                ...prev,
                                [item.id]: val.replace(/[^0-9.]/g, ""),
                              }))
                            }
                          />
                        </View>

                        {isPriceDirty ? (
                          <Pressable
                            disabled={savingPriceId === item.id}
                            onPress={() => void handleSaveLivePrice(item)}
                            style={[
                              styles.savePriceBtn,
                              savingPriceId === item.id && { opacity: 0.6 },
                            ]}
                          >
                            <Text style={styles.savePriceBtnText}>
                              {savingPriceId === item.id ? "..." : "SAVE"}
                            </Text>
                          </Pressable>
                        ) : null}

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
                            {item.is_available ? "IN" : "OUT"}
                          </Text>
                        </Pressable>
                      </View>
                    </View>
                  );
                })
              )}
            </ScrollView>
          </>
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
  controlsStack: { gap: 8 },
  ocrRow: { flexDirection: "row", gap: 8 },
  darkOutlineBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 5,
    borderWidth: 1,
    borderColor: SARAI_COLORS.hairlineDark,
    paddingVertical: 9,
    paddingHorizontal: 10,
    borderRadius: SARAI_RADIUS.none,
  },
  darkOutlineBtnText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 10,
    letterSpacing: 0.8,
    color: "#FFFFFF",
  },
  liveAddBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 5,
    backgroundColor: "#FFFFFF",
    paddingVertical: 9,
    paddingHorizontal: 12,
    borderRadius: SARAI_RADIUS.none,
  },
  liveAddBtnText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 10,
    letterSpacing: 0.8,
    color: SARAI_COLORS.inkPrimary,
  },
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
  catStripRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 12,
    gap: 6,
    marginBottom: 8,
  },
  catNavBtn: {
    width: 30,
    height: 32,
    borderWidth: 1,
    borderColor: SARAI_COLORS.dividerLight,
    backgroundColor: "#FFFFFF",
    alignItems: "center",
    justifyContent: "center",
    borderRadius: SARAI_RADIUS.none,
  },
  catScroll: { flex: 1, maxHeight: 34 },
  catScrollContent: { gap: 6, alignItems: "center" },
  addCard: {
    marginHorizontal: 16,
    marginBottom: 10,
    padding: 12,
    borderWidth: 1,
    borderColor: SARAI_COLORS.inkPrimary,
    backgroundColor: "#FAFAFA",
    borderRadius: SARAI_RADIUS.none,
  },
  addCardTitle: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 10,
    letterSpacing: 1,
    color: SARAI_COLORS.inkPrimary,
    marginBottom: 8,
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
  addFooterRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    marginTop: 10,
  },
  addSubmitBtn: {
    backgroundColor: SARAI_COLORS.canvasDark,
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: SARAI_RADIUS.none,
  },
  addSubmitBtnText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 10,
    color: "#FFFFFF",
    letterSpacing: 0.6,
  },
  liveControlsRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  livePriceBox: {
    flexDirection: "row",
    alignItems: "center",
    borderWidth: 1,
    borderColor: SARAI_COLORS.dividerLight,
    paddingHorizontal: 6,
    width: 72,
    overflow: "hidden",
    borderRadius: SARAI_RADIUS.none,
  },
  savePriceBtn: {
    backgroundColor: SARAI_COLORS.canvasDark,
    paddingHorizontal: 8,
    paddingVertical: 7,
    borderRadius: SARAI_RADIUS.none,
  },
  savePriceBtnText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 9,
    color: "#FFFFFF",
    letterSpacing: 0.5,
  },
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
