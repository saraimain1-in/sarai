import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { FolderPlus, Pencil, Plus, Trash2, X } from "lucide-react-native";
import {
  inferMenuItemMetadata,
  kitchenMenuBoardPayloadSchema,
  SARAI_V2_COLORS,
  SARAI_V2_RADIUS,
  type KitchenMenuBoardPayload,
} from "@sarai/shared";
import { DietaryBadge } from "./DietaryBadge";
import {
  AlertBanner,
  BottomSheet,
  Button,
  Card,
  Input,
  Pill,
  SegmentedControl,
  ToggleSwitch,
} from "./ui";
import { useI18n } from "../lib/i18n";
import { supabase } from "../lib/supabase";

type CategoryRow = KitchenMenuBoardPayload["categories"][number];
type MenuItemRow = KitchenMenuBoardPayload["items"][number];

export interface EditMenuModalProps {
  visible: boolean;
  hotelId: string;
  role: "owner" | "front_desk";
  initialDepartment?: "kitchen" | "room_service";
  onChanged: () => void;
  onClose: () => void;
}

const MEAL_PRESETS = [
  { id: "all_day", label: "All Day", from: "", to: "" },
  { id: "breakfast", label: "Breakfast", from: "07:00", to: "11:00" },
  { id: "lunch_dinner", label: "Lunch & Dinner", from: "12:00", to: "23:00" },
] as const;

export function EditMenuModal({
  visible,
  hotelId,
  role,
  initialDepartment = "kitchen",
  onChanged,
  onClose,
}: EditMenuModalProps) {
  const { fonts, lang } = useI18n();
  const [board, setBoard] = useState<KitchenMenuBoardPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [dept, setDept] = useState<"kitchen" | "room_service">(initialDepartment);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Add Dish sheet
  const [addDishOpen, setAddDishOpen] = useState(false);
  const [dishName, setDishName] = useState("");
  const [dishPrice, setDishPrice] = useState("");
  const [dishCategory, setDishCategory] = useState("");
  const [dishCustomCategory, setDishCustomCategory] = useState("");
  const [dishUseCustomCat, setDishUseCustomCat] = useState(false);
  const [dishDiet, setDishDiet] = useState<"veg" | "non_veg" | "egg">("veg");
  const [dishMorning, setDishMorning] = useState(false);

  // Add Category sheet
  const [addCatOpen, setAddCatOpen] = useState(false);
  const [newCatName, setNewCatName] = useState("");
  const [newCatPreset, setNewCatPreset] = useState<(typeof MEAL_PRESETS)[number]["id"]>("all_day");
  const [firstDishName, setFirstDishName] = useState("");
  const [firstDishPrice, setFirstDishPrice] = useState("");

  // Edit Category sheet
  const [editCat, setEditCat] = useState<CategoryRow | null>(null);
  const [editCatName, setEditCatName] = useState("");
  const [editCatFrom, setEditCatFrom] = useState("");
  const [editCatTo, setEditCatTo] = useState("");

  // Edit Dish sheet
  const [editDish, setEditDish] = useState<MenuItemRow | null>(null);
  const [editDishPrice, setEditDishPrice] = useState("");
  const [editDishCore, setEditDishCore] = useState(false);
  const [editDishServicePref, setEditDishServicePref] = useState<"room_ok" | "dining_preferred">("room_ok");

  // Delete confirmations
  const [deleteCatTarget, setDeleteCatTarget] = useState<{ cat: CategoryRow; count: number } | null>(null);
  const [deleteDishTarget, setDeleteDishTarget] = useState<MenuItemRow | null>(null);

  const loadBoard = useCallback(async () => {
    if (!hotelId) return;
    try {
      const { data, error } = await supabase.rpc("get_kitchen_menu_board", {
        p_hotel_id: hotelId,
      });
      if (error || !data) throw new Error(error?.message ?? "Failed to load menu");
      setBoard(kitchenMenuBoardPayloadSchema.parse(data));
      setErrorMsg(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not load menu");
    } finally {
      setLoading(false);
    }
  }, [hotelId]);

  useEffect(() => {
    if (!visible) return;
    setDept(initialDepartment);
    setStatusMsg(null);
    setErrorMsg(null);
    setLoading(true);
    void loadBoard();
  }, [visible, initialDepartment, loadBoard]);

  const deptItems = useMemo(
    () => (board?.items ?? []).filter((i) => i.department === dept),
    [board, dept],
  );

  const sections = useMemo(() => {
    if (!board) return [];
    const byCat = new Map<string, MenuItemRow[]>();
    for (const item of deptItems) {
      const key = item.category_id ?? "other";
      const arr = byCat.get(key) ?? [];
      arr.push(item);
      byCat.set(key, arr);
    }
    const list: Array<{ category: CategoryRow | null; items: MenuItemRow[] }> = [];
    for (const cat of board.categories) {
      const items = byCat.get(cat.id) ?? [];
      if (items.length > 0) list.push({ category: cat, items });
    }
    const uncat = byCat.get("other");
    if (uncat && uncat.length > 0) list.push({ category: null, items: uncat });
    return list;
  }, [board, deptItems]);

  const existingCategoryNames = useMemo(
    () => sections.map((s) => s.category?.name).filter((n): n is string => Boolean(n)),
    [sections],
  );

  const openAddDish = (prefillCategory?: string) => {
    const defaultCat =
      prefillCategory ??
      existingCategoryNames[0] ??
      (dept === "room_service" ? "Room Amenities" : "Specials");
    setDishName("");
    setDishPrice("");
    setDishCategory(defaultCat);
    setDishCustomCategory("");
    setDishUseCustomCat(existingCategoryNames.length === 0);
    setDishDiet("veg");
    setDishMorning(false);
    setErrorMsg(null);
    setAddDishOpen(true);
  };

  const openAddCategory = () => {
    setNewCatName("");
    setNewCatPreset("all_day");
    setFirstDishName("");
    setFirstDishPrice("");
    setErrorMsg(null);
    setAddCatOpen(true);
  };

  const handleSaveNewDish = async () => {
    const name = dishName.trim();
    const category = (dishUseCustomCat ? dishCustomCategory : dishCategory).trim() ||
      (dept === "room_service" ? "Room Amenities" : "Specials");
    const price = Number.parseFloat(dishPrice.trim() || "0");
    if (!name) {
      setErrorMsg(lang === "hi" ? "आइटम का नाम लिखें।" : "Enter a dish or item name.");
      return;
    }
    if (!Number.isFinite(price) || price < 0) {
      setErrorMsg(lang === "hi" ? "सही कीमत लिखें।" : "Enter a valid price (0 for free).");
      return;
    }

    setSaving(true);
    setErrorMsg(null);
    try {
      const meta = inferMenuItemMetadata(name, category, dept);
      const { error } = await supabase.rpc("bulk_upsert_menu_items", {
        p_hotel_id: hotelId,
        p_items: [
          {
            category,
            department: dept,
            name,
            price,
            dietary: dept === "room_service" ? "veg" : dishDiet,
            is_morning_preorder_eligible: dept === "room_service" ? false : dishMorning,
            sort_order: deptItems.length + 1,
            is_available: true,
            service_preference: meta.service_preference,
            pairing_role: meta.pairing_role,
            ingredient_tags: meta.ingredient_tags,
            is_core_always_on: meta.is_core_always_on,
          },
        ],
      });
      if (error) throw new Error(error.message);
      setAddDishOpen(false);
      setStatusMsg(`Added ${name} (${price > 0 ? `₹${price}` : "Free"}).`);
      onChanged();
      await loadBoard();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not add item.");
    } finally {
      setSaving(false);
    }
  };

  const handleSaveNewCategory = async () => {
    const catName = newCatName.trim();
    const dName = firstDishName.trim();
    const dPrice = Number.parseFloat(firstDishPrice.trim() || "0");
    if (catName.length < 2) {
      setErrorMsg(lang === "hi" ? "कैटेगरी का नाम लिखें।" : "Enter a category name.");
      return;
    }
    if (!dName) {
      setErrorMsg(
        lang === "hi"
          ? "इस कैटेगरी के लिए पहला आइटम जोड़ें।"
          : "Add the first item for this category so it shows up on the menu.",
      );
      return;
    }
    if (!Number.isFinite(dPrice) || dPrice < 0) {
      setErrorMsg(lang === "hi" ? "सही कीमत लिखें।" : "Enter a valid price.");
      return;
    }

    setSaving(true);
    setErrorMsg(null);
    try {
      const meta = inferMenuItemMetadata(dName, catName, dept);
      const { error: upsertErr } = await supabase.rpc("bulk_upsert_menu_items", {
        p_hotel_id: hotelId,
        p_items: [
          {
            category: catName,
            department: dept,
            name: dName,
            price: dPrice,
            dietary: "veg",
            is_morning_preorder_eligible: newCatPreset === "breakfast",
            sort_order: (board?.categories.length ?? 0) + 1,
            is_available: true,
            service_preference: meta.service_preference,
            pairing_role: meta.pairing_role,
            ingredient_tags: meta.ingredient_tags,
            is_core_always_on: meta.is_core_always_on,
          },
        ],
      });
      if (upsertErr) throw new Error(upsertErr.message);

      const preset = MEAL_PRESETS.find((p) => p.id === newCatPreset);
      if (preset && preset.from && preset.to) {
        const { data: catRow } = await supabase
          .from("menu_categories")
          .select("id")
          .eq("hotel_id", hotelId)
          .eq("name", catName)
          .maybeSingle();
        if (catRow?.id) {
          await supabase.rpc("update_menu_category", {
            p_hotel_id: hotelId,
            p_category_id: catRow.id,
            p_name: catName,
            p_available_from_time: preset.from,
            p_available_to_time: preset.to,
          });
        }
      }

      setAddCatOpen(false);
      setStatusMsg(`Added "${catName}" with ${dName}.`);
      onChanged();
      await loadBoard();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not add category.");
    } finally {
      setSaving(false);
    }
  };

  const handleSaveEditCategory = async () => {
    if (!editCat) return;
    const name = editCatName.trim();
    if (name.length < 2) {
      setErrorMsg("Enter a category name (2+ characters).");
      return;
    }
    const fromVal = editCatFrom.trim();
    const toVal = editCatTo.trim();
    if (Boolean(fromVal) !== Boolean(toVal)) {
      setErrorMsg("Set both start and end time (HH:MM), or leave both blank for All Day.");
      return;
    }
    setSaving(true);
    setErrorMsg(null);
    try {
      const { error } = await supabase.rpc("update_menu_category", {
        p_hotel_id: hotelId,
        p_category_id: editCat.id,
        p_name: name,
        p_available_from_time: fromVal || undefined,
        p_available_to_time: toVal || undefined,
      });
      if (error) throw new Error(error.message);
      setEditCat(null);
      setStatusMsg(`Updated category "${name}".`);
      onChanged();
      await loadBoard();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not update category.");
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmDeleteCategory = async () => {
    if (!deleteCatTarget) return;
    setSaving(true);
    setErrorMsg(null);
    try {
      const { error } = await supabase.rpc("delete_menu_category", {
        p_hotel_id: hotelId,
        p_category_id: deleteCatTarget.cat.id,
        p_delete_items: deleteCatTarget.count > 0,
      });
      if (error) throw new Error(error.message);
      setStatusMsg(`Deleted "${deleteCatTarget.cat.name}".`);
      setDeleteCatTarget(null);
      onChanged();
      await loadBoard();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not delete category.");
    } finally {
      setSaving(false);
    }
  };

  const handleSaveEditDish = async () => {
    if (!editDish) return;
    const priceNum = Number.parseFloat(editDishPrice.trim() || "0");
    if (!Number.isFinite(priceNum) || priceNum < 0) {
      setErrorMsg("Enter a valid non-negative price.");
      return;
    }
    setSaving(true);
    setErrorMsg(null);
    try {
      if (priceNum !== editDish.price) {
        const pErr = await supabase.rpc("update_menu_item_price_or_stock", {
          p_hotel_id: hotelId,
          p_menu_item_id: editDish.id,
          p_new_price: priceNum,
        });
        if (pErr.error) throw new Error(pErr.error.message);
      }
      const mErr = await supabase.rpc("update_floating_menu_item", {
        p_hotel_id: hotelId,
        p_menu_item_id: editDish.id,
        p_is_core_always_on: editDishCore,
        p_service_preference: editDishServicePref,
      });
      if (mErr.error) throw new Error(mErr.error.message);
      setStatusMsg(`Updated ${editDish.name}.`);
      setEditDish(null);
      onChanged();
      await loadBoard();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not save item.");
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmDeleteDish = async () => {
    if (!deleteDishTarget) return;
    setSaving(true);
    setErrorMsg(null);
    try {
      const { error } = await supabase.rpc("delete_menu_item", {
        p_hotel_id: hotelId,
        p_item_id: deleteDishTarget.id,
      });
      if (error) throw new Error(error.message);
      setStatusMsg(`Removed ${deleteDishTarget.name}.`);
      setDeleteDishTarget(null);
      onChanged();
      await loadBoard();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not delete item.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <SafeAreaView style={styles.safeArea} edges={["top", "left", "right", "bottom"]}>
        <View style={styles.header}>
          <Pressable
            onPress={onClose}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel="Close Edit Menu"
            style={styles.closeBtn}
          >
            <X size={20} color={SARAI_V2_COLORS.inkPrimary} />
          </Pressable>
          <View style={{ flex: 1 }}>
            <Text style={[styles.title, { fontFamily: fonts.extrabold }]}>
              {lang === "hi" ? "मेन्यू बदलें" : "Edit Menu"}
            </Text>
            <Text style={[styles.subtitle, { fontFamily: fonts.medium }]}>
              {lang === "hi"
                ? "कीमत बदलें, नाम ठीक करें या आइटम हटाएँ"
                : "Add, rename, change price, or remove items"}
            </Text>
          </View>
        </View>

        <View style={styles.toolbar}>
          <SegmentedControl
            options={[
              { value: "kitchen", label: lang === "hi" ? "किचन" : "Kitchen" },
              { value: "room_service", label: lang === "hi" ? "रूम आइटम" : "Room Items" },
            ]}
            value={dept}
            onChange={setDept}
          />

          {role === "owner" ? (
            <View style={styles.addRow}>
              <Button
                label={lang === "hi" ? "+ कैटेगरी" : "+ Category"}
                variant="outline"
                size="sm"
                fullWidth={false}
                style={{ flex: 1 }}
                leftIcon={<FolderPlus size={15} color={SARAI_V2_COLORS.inkPrimary} />}
                onPress={openAddCategory}
              />
              <Button
                label={lang === "hi" ? "+ डिश / आइटम" : "+ Dish"}
                variant="primary"
                size="sm"
                fullWidth={false}
                style={{ flex: 1 }}
                leftIcon={<Plus size={15} color={SARAI_V2_COLORS.white} />}
                onPress={() => openAddDish()}
              />
            </View>
          ) : (
            <AlertBanner
              tone="blue"
              title={lang === "hi" ? "नए आइटम मालिक जोड़ेंगे" : "New items are added by the Owner"}
              subtitle={
                lang === "hi"
                  ? "आप यहाँ कीमत बदल सकते हैं और नाम या आइटम अपडेट/हटा सकते हैं।"
                  : "You can edit prices, rename categories, or remove items here."
              }
            />
          )}
        </View>

        <ScrollView contentContainerStyle={styles.content}>
          {statusMsg ? (
            <AlertBanner tone="green" title={statusMsg} onPress={() => setStatusMsg(null)} />
          ) : null}
          {errorMsg ? (
            <AlertBanner tone="red" title={errorMsg} onPress={() => setErrorMsg(null)} />
          ) : null}

          {loading ? (
            <View style={styles.center}>
              <ActivityIndicator color={SARAI_V2_COLORS.brandPrimary} />
            </View>
          ) : sections.length === 0 ? (
            <Card>
              <Text style={[styles.emptyText, { fontFamily: fonts.medium }]}>
                {lang === "hi"
                  ? "अभी कोई आइटम नहीं है। ऊपर से नया आइटम जोड़ें।"
                  : "No items in this section yet. Tap + Dish to add your first item."}
              </Text>
            </Card>
          ) : (
            sections.map((sec) => {
              const cat = sec.category;
              const hoursLabel =
                cat?.available_from_time && cat?.available_to_time
                  ? `${cat.available_from_time}–${cat.available_to_time}`
                  : lang === "hi"
                    ? "पूरे दिन"
                    : "All Day";
              return (
                <Card key={cat?.id ?? "other"} padding={0} style={{ overflow: "hidden" }}>
                  <View style={styles.catHead}>
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text style={[styles.catTitle, { fontFamily: fonts.extrabold }]} numberOfLines={1}>
                        {cat?.name ?? "General"}
                      </Text>
                      <Text style={[styles.catSub, { fontFamily: fonts.medium }]}>
                        {sec.items.length} {sec.items.length === 1 ? "item" : "items"} · {hoursLabel}
                      </Text>
                    </View>
                    {cat ? (
                      <View style={styles.catActions}>
                        {role === "owner" ? (
                          <Pressable
                            onPress={() => openAddDish(cat.name)}
                            style={styles.iconBtn}
                            accessibilityLabel={`Add dish to ${cat.name}`}
                          >
                            <Plus size={15} color={SARAI_V2_COLORS.brandPrimary} />
                          </Pressable>
                        ) : null}
                        <Pressable
                          onPress={() => {
                            setEditCat(cat);
                            setEditCatName(cat.name);
                            setEditCatFrom(cat.available_from_time ?? "");
                            setEditCatTo(cat.available_to_time ?? "");
                            setErrorMsg(null);
                          }}
                          style={styles.iconBtn}
                          accessibilityLabel={`Edit ${cat.name}`}
                        >
                          <Pencil size={14} color={SARAI_V2_COLORS.inkPrimary} />
                        </Pressable>
                        <Pressable
                          onPress={() => {
                            setDeleteCatTarget({ cat, count: sec.items.length });
                            setErrorMsg(null);
                          }}
                          style={[styles.iconBtn, { backgroundColor: SARAI_V2_COLORS.redSoft }]}
                          accessibilityLabel={`Delete ${cat.name}`}
                        >
                          <Trash2 size={14} color={SARAI_V2_COLORS.red} />
                        </Pressable>
                      </View>
                    ) : null}
                  </View>

                  {sec.items.map((item, idx) => (
                    <View
                      key={item.id}
                      style={[
                        styles.itemRow,
                        idx > 0 && { borderTopWidth: 1, borderTopColor: SARAI_V2_COLORS.borderSubtle },
                      ]}
                    >
                      <DietaryBadge dietary={item.dietary} />
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <Text style={[styles.itemName, { fontFamily: fonts.bold }]} numberOfLines={1}>
                          {item.name}
                        </Text>
                        <Text style={[styles.itemMeta, { fontFamily: fonts.semibold }]}>
                          {item.price > 0 ? `₹${item.price}` : "Free"}
                          {item.service_preference === "dining_preferred" ? " · Dining Hall" : ""}
                          {item.is_core_always_on ? " · Core" : ""}
                        </Text>
                      </View>
                      <View style={styles.catActions}>
                        <Pressable
                          onPress={() => {
                            setEditDish(item);
                            setEditDishPrice(String(item.price));
                            setEditDishCore(item.is_core_always_on);
                            setEditDishServicePref(item.service_preference);
                            setErrorMsg(null);
                          }}
                          style={styles.iconBtn}
                          accessibilityLabel={`Edit ${item.name}`}
                        >
                          <Pencil size={14} color={SARAI_V2_COLORS.inkPrimary} />
                        </Pressable>
                        <Pressable
                          onPress={() => {
                            setDeleteDishTarget(item);
                            setErrorMsg(null);
                          }}
                          style={[styles.iconBtn, { backgroundColor: SARAI_V2_COLORS.redSoft }]}
                          accessibilityLabel={`Delete ${item.name}`}
                        >
                          <Trash2 size={14} color={SARAI_V2_COLORS.red} />
                        </Pressable>
                      </View>
                    </View>
                  ))}
                </Card>
              );
            })
          )}
        </ScrollView>

        {/* + Add Dish Sheet */}
        <BottomSheet
          visible={addDishOpen}
          onClose={() => setAddDishOpen(false)}
          title={dept === "room_service" ? "Add Room Item" : "Add Dish"}
          subtitle={dept === "room_service" ? "Blanket, heater, towel, water..." : "Adds immediately to live menu"}
          footer={
            <Button
              label={saving ? "Saving..." : "Save Item"}
              loading={saving}
              onPress={() => void handleSaveNewDish()}
            />
          }
        >
          <Input
            label="Item Name"
            value={dishName}
            onChangeText={setDishName}
            placeholder={dept === "room_service" ? "e.g. Extra Blanket" : "e.g. Masala Dosa"}
          />
          <Input
            label="Price (₹)"
            prefix="₹"
            hint="Enter 0 for free"
            value={dishPrice}
            onChangeText={(v) => setDishPrice(v.replace(/[^0-9.]/g, ""))}
            keyboardType="decimal-pad"
            placeholder="0"
          />

          <Text style={[styles.fieldLabel, { fontFamily: fonts.semibold }]}>Category</Text>
          <View style={styles.chipWrap}>
            {existingCategoryNames.map((name) => (
              <Pill
                key={name}
                label={name}
                size="md"
                tone={!dishUseCustomCat && dishCategory === name ? "brand" : "neutral"}
                solid={!dishUseCustomCat && dishCategory === name}
                onPress={() => {
                  setDishUseCustomCat(false);
                  setDishCategory(name);
                }}
              />
            ))}
            <Pill
              label="+ New Category"
              size="md"
              tone={dishUseCustomCat ? "brand" : "neutral"}
              solid={dishUseCustomCat}
              onPress={() => setDishUseCustomCat(true)}
            />
          </View>
          {dishUseCustomCat ? (
            <Input
              label="New Category Name"
              value={dishCustomCategory}
              onChangeText={setDishCustomCategory}
              placeholder="e.g. South Indian, Tandoor, Beverages"
            />
          ) : null}

          {dept === "kitchen" ? (
            <>
              <Text style={[styles.fieldLabel, { fontFamily: fonts.semibold }]}>Food Type</Text>
              <View style={styles.chipWrap}>
                {(["veg", "non_veg", "egg"] as const).map((d) => (
                  <Pill
                    key={d}
                    label={d === "veg" ? "Veg" : d === "non_veg" ? "Non-Veg" : "Egg"}
                    size="md"
                    tone={
                      dishDiet === d
                        ? d === "veg"
                          ? "green"
                          : d === "non_veg"
                            ? "red"
                            : "amber"
                        : "neutral"
                    }
                    solid={dishDiet === d}
                    onPress={() => setDishDiet(d)}
                  />
                ))}
              </View>
              <View style={styles.switchRow}>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.switchTitle, { fontFamily: fonts.bold }]}>
                    Morning Pre-Order
                  </Text>
                  <Text style={[styles.switchSub, { fontFamily: fonts.medium }]}>
                    Guests can order this at night for breakfast
                  </Text>
                </View>
                <ToggleSwitch value={dishMorning} onValueChange={setDishMorning} />
              </View>
            </>
          ) : null}
        </BottomSheet>

        {/* + Add Category Sheet */}
        <BottomSheet
          visible={addCatOpen}
          onClose={() => setAddCatOpen(false)}
          title="Add Category"
          subtitle="Works for any cuisine (South Indian, Chinese, etc.)"
          footer={
            <Button
              label={saving ? "Creating..." : "Create Category"}
              loading={saving}
              onPress={() => void handleSaveNewCategory()}
            />
          }
        >
          <Input
            label="Category Name"
            value={newCatName}
            onChangeText={setNewCatName}
            placeholder="e.g. South Indian Tiffin"
          />
          <Text style={[styles.fieldLabel, { fontFamily: fonts.semibold }]}>Serving Hours</Text>
          <View style={styles.chipWrap}>
            {MEAL_PRESETS.map((p) => (
              <Pill
                key={p.id}
                label={p.label}
                size="md"
                tone={newCatPreset === p.id ? "brand" : "neutral"}
                solid={newCatPreset === p.id}
                onPress={() => setNewCatPreset(p.id)}
              />
            ))}
          </View>
          <Input
            label="First Item in This Category"
            value={firstDishName}
            onChangeText={setFirstDishName}
            placeholder="e.g. Plain Idli"
          />
          <Input
            label="Price (₹)"
            prefix="₹"
            value={firstDishPrice}
            onChangeText={(v) => setFirstDishPrice(v.replace(/[^0-9.]/g, ""))}
            keyboardType="decimal-pad"
            placeholder="120"
          />
        </BottomSheet>

        {/* Edit Category Sheet */}
        <BottomSheet
          visible={Boolean(editCat)}
          onClose={() => setEditCat(null)}
          title="Edit Category"
          subtitle={editCat?.name}
          footer={
            <Button
              label={saving ? "Saving..." : "Save Category"}
              loading={saving}
              onPress={() => void handleSaveEditCategory()}
            />
          }
        >
          <Input
            label="Category Name"
            value={editCatName}
            onChangeText={setEditCatName}
          />
          <Text style={[styles.fieldLabel, { fontFamily: fonts.semibold }]}>
            Daily Serving Hours (24H HH:MM, optional)
          </Text>
          <View style={styles.chipWrap}>
            {MEAL_PRESETS.map((p) => (
              <Pill
                key={p.id}
                label={p.label}
                size="sm"
                tone={editCatFrom === p.from && editCatTo === p.to ? "brand" : "neutral"}
                solid={editCatFrom === p.from && editCatTo === p.to}
                onPress={() => {
                  setEditCatFrom(p.from);
                  setEditCatTo(p.to);
                }}
              />
            ))}
          </View>
          <View style={styles.twoCol}>
            <View style={{ flex: 1 }}>
              <Input
                label="From"
                value={editCatFrom}
                onChangeText={setEditCatFrom}
                placeholder="07:00"
              />
            </View>
            <View style={{ flex: 1 }}>
              <Input
                label="To"
                value={editCatTo}
                onChangeText={setEditCatTo}
                placeholder="11:00"
              />
            </View>
          </View>
        </BottomSheet>

        {/* Edit Dish Sheet */}
        <BottomSheet
          visible={Boolean(editDish)}
          onClose={() => setEditDish(null)}
          title="Edit Item"
          subtitle={editDish?.name}
          footer={
            <Button
              label={saving ? "Saving..." : "Save Changes"}
              loading={saving}
              onPress={() => void handleSaveEditDish()}
            />
          }
        >
          <Input
            label="Price (₹)"
            prefix="₹"
            hint="Logged for owner"
            value={editDishPrice}
            onChangeText={(v) => setEditDishPrice(v.replace(/[^0-9.]/g, ""))}
            keyboardType="decimal-pad"
          />
          <Text style={[styles.fieldLabel, { fontFamily: fonts.semibold }]}>Serving Preference</Text>
          <View style={styles.chipWrap}>
            <Pill
              label="Room Delivery OK"
              size="md"
              tone={editDishServicePref === "room_ok" ? "brand" : "neutral"}
              solid={editDishServicePref === "room_ok"}
              onPress={() => setEditDishServicePref("room_ok")}
            />
            <Pill
              label="Dining Hall Preferred"
              size="md"
              tone={editDishServicePref === "dining_preferred" ? "amber" : "neutral"}
              solid={editDishServicePref === "dining_preferred"}
              onPress={() => setEditDishServicePref("dining_preferred")}
            />
          </View>
          <View style={styles.switchRow}>
            <View style={{ flex: 1 }}>
              <Text style={[styles.switchTitle, { fontFamily: fonts.bold }]}>
                Always on Today&apos;s Board
              </Text>
              <Text style={[styles.switchSub, { fontFamily: fonts.medium }]}>
                Keep this item visible even in simplified menu mode
              </Text>
            </View>
            <ToggleSwitch value={editDishCore} onValueChange={setEditDishCore} />
          </View>
        </BottomSheet>

        {/* Delete Category Confirmation */}
        <BottomSheet
          visible={Boolean(deleteCatTarget)}
          onClose={() => setDeleteCatTarget(null)}
          title="Delete Category?"
          subtitle={deleteCatTarget?.cat.name}
          footer={
            <View style={styles.twoCol}>
              <Button
                label="Cancel"
                variant="outline"
                style={{ flex: 1 }}
                onPress={() => setDeleteCatTarget(null)}
              />
              <Button
                label={saving ? "Deleting..." : "Delete"}
                variant="danger"
                style={{ flex: 1 }}
                loading={saving}
                onPress={() => void handleConfirmDeleteCategory()}
              />
            </View>
          }
        >
          <Text style={[styles.confirmCopy, { fontFamily: fonts.medium }]}>
            {deleteCatTarget && deleteCatTarget.count > 0
              ? `This will also remove ${deleteCatTarget.count} item${deleteCatTarget.count === 1 ? "" : "s"} inside "${deleteCatTarget.cat.name}". This action is logged for the owner.`
              : `Remove empty category "${deleteCatTarget?.cat.name}"? This action is logged for the owner.`}
          </Text>
        </BottomSheet>

        {/* Delete Dish Confirmation */}
        <BottomSheet
          visible={Boolean(deleteDishTarget)}
          onClose={() => setDeleteDishTarget(null)}
          title="Remove Item?"
          subtitle={deleteDishTarget?.name}
          footer={
            <View style={styles.twoCol}>
              <Button
                label="Cancel"
                variant="outline"
                style={{ flex: 1 }}
                onPress={() => setDeleteDishTarget(null)}
              />
              <Button
                label={saving ? "Removing..." : "Remove"}
                variant="danger"
                style={{ flex: 1 }}
                loading={saving}
                onPress={() => void handleConfirmDeleteDish()}
              />
            </View>
          }
        >
          <Text style={[styles.confirmCopy, { fontFamily: fonts.medium }]}>
            Remove &quot;{deleteDishTarget?.name}&quot; from your live menu? This change is logged for the owner.
          </Text>
        </BottomSheet>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: SARAI_V2_COLORS.canvas },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: SARAI_V2_COLORS.surface,
    borderBottomWidth: 1,
    borderBottomColor: SARAI_V2_COLORS.borderSubtle,
  },
  closeBtn: {
    width: 36,
    height: 36,
    borderRadius: SARAI_V2_RADIUS.md,
    backgroundColor: SARAI_V2_COLORS.subtle,
    alignItems: "center",
    justifyContent: "center",
  },
  title: { fontSize: 18, color: SARAI_V2_COLORS.inkPrimary },
  subtitle: { fontSize: 12, color: SARAI_V2_COLORS.inkSecondary, marginTop: 1 },
  toolbar: { paddingHorizontal: 16, paddingTop: 12, paddingBottom: 8, gap: 10 },
  addRow: { flexDirection: "row", gap: 8 },
  content: { padding: 16, gap: 12, paddingBottom: 40 },
  center: { paddingVertical: 40, alignItems: "center" },
  emptyText: {
    fontSize: 13,
    color: SARAI_V2_COLORS.inkSecondary,
    textAlign: "center",
    paddingVertical: 12,
  },
  catHead: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 14,
    paddingVertical: 12,
    backgroundColor: SARAI_V2_COLORS.subtle,
    borderTopLeftRadius: SARAI_V2_RADIUS.lg,
    borderTopRightRadius: SARAI_V2_RADIUS.lg,
    borderBottomWidth: 1,
    borderBottomColor: SARAI_V2_COLORS.borderSubtle,
    gap: 8,
  },
  catTitle: { fontSize: 14, color: SARAI_V2_COLORS.inkPrimary },
  catSub: { fontSize: 11, color: SARAI_V2_COLORS.inkSecondary, marginTop: 1 },
  catActions: { flexDirection: "row", alignItems: "center", gap: 6 },
  iconBtn: {
    width: 32,
    height: 32,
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
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 11,
    backgroundColor: SARAI_V2_COLORS.surface,
  },
  itemName: { fontSize: 13.5, color: SARAI_V2_COLORS.inkPrimary },
  itemMeta: { fontSize: 11.5, color: SARAI_V2_COLORS.inkSecondary, marginTop: 1 },
  fieldLabel: { fontSize: 12, color: SARAI_V2_COLORS.inkSecondary, marginTop: 4 },
  chipWrap: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  switchRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    padding: 12,
    backgroundColor: SARAI_V2_COLORS.subtle,
    borderRadius: SARAI_V2_RADIUS.md,
    marginTop: 4,
  },
  switchTitle: { fontSize: 13, color: SARAI_V2_COLORS.inkPrimary },
  switchSub: { fontSize: 11, color: SARAI_V2_COLORS.inkSecondary, marginTop: 2 },
  twoCol: { flexDirection: "row", gap: 10 },
  confirmCopy: { fontSize: 14, color: SARAI_V2_COLORS.inkPrimary, lineHeight: 20 },
});
