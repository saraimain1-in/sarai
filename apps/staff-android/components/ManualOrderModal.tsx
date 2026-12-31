import { useEffect, useMemo, useState } from "react";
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
import { Minus, Plus, Search, X } from "lucide-react-native";
import { SARAI_COLORS, SARAI_V2_COLORS, SARAI_V2_RADIUS, type Json } from "@sarai/shared";
import { useI18n } from "../lib/i18n";
import { supabase } from "../lib/supabase";

export interface ManualOrderMenuOption {
  id: string;
  name: string;
  price: number;
  department: "kitchen" | "room_service";
  is_available: boolean;
}

interface CustomLine {
  key: string;
  name: string;
  price: number;
  quantity: number;
  department: "kitchen" | "room_service";
}

export interface ManualOrderModalProps {
  visible: boolean;
  hotelId: string | null;
  roomId: string | null;
  roomLabel: string;
  menuItems: ManualOrderMenuOption[];
  onCreated: () => Promise<void> | void;
  onClose: () => void;
}

function makeUuid(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.floor(Math.random() * 1e9)}`;
}

export function ManualOrderModal({
  visible,
  hotelId,
  roomId,
  roomLabel,
  menuItems,
  onCreated,
  onClose,
}: ManualOrderModalProps) {
  const { t } = useI18n();
  const [search, setSearch] = useState("");
  const [cart, setCart] = useState<Record<string, number>>({});
  const [customLines, setCustomLines] = useState<CustomLine[]>([]);
  const [showCustomForm, setShowCustomForm] = useState(false);
  const [customName, setCustomName] = useState("");
  const [customPrice, setCustomPrice] = useState("");
  const [customQty, setCustomQty] = useState("1");
  const [customDept, setCustomDept] = useState<"kitchen" | "room_service">("kitchen");
  const [initialStatus, setInitialStatus] = useState<"new" | "delivered">("new");
  const [note, setNote] = useState("");
  const [idempotencyKey, setIdempotencyKey] = useState(() => makeUuid());
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!visible) return;
    setSearch("");
    setCart({});
    setCustomLines([]);
    setShowCustomForm(false);
    setCustomName("");
    setCustomPrice("");
    setCustomQty("1");
    setCustomDept("kitchen");
    setInitialStatus("new");
    setNote("");
    setIdempotencyKey(makeUuid());
    setError(null);
  }, [visible]);

  const filteredMenu = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return menuItems;
    return menuItems.filter((it) => it.name.toLowerCase().includes(q));
  }, [menuItems, search]);

  const menuById = useMemo(() => {
    const m: Record<string, ManualOrderMenuOption> = {};
    for (const it of menuItems) m[it.id] = it;
    return m;
  }, [menuItems]);

  const totalAmount = useMemo(() => {
    let sum = 0;
    for (const [id, qty] of Object.entries(cart)) {
      if (qty > 0 && menuById[id]) sum += menuById[id].price * qty;
    }
    for (const cl of customLines) {
      sum += cl.price * cl.quantity;
    }
    return sum;
  }, [cart, customLines, menuById]);

  const totalCount = useMemo(() => {
    let cnt = 0;
    for (const qty of Object.values(cart)) cnt += qty > 0 ? qty : 0;
    for (const cl of customLines) cnt += cl.quantity;
    return cnt;
  }, [cart, customLines]);

  const handleAdjustMenu = (id: string, delta: number) => {
    setCart((prev) => {
      const next = Math.max(0, Math.min(50, (prev[id] ?? 0) + delta));
      if (next === 0) {
        const copy = { ...prev };
        delete copy[id];
        return copy;
      }
      return { ...prev, [id]: next };
    });
    setError(null);
  };

  const handleAddCustom = () => {
    const cleanName = customName.trim();
    const parsedPrice = Number.parseFloat(customPrice);
    const parsedQty = Number.parseInt(customQty, 10);
    if (!cleanName) {
      setError(t("manual.errCustomName"));
      return;
    }
    if (Number.isNaN(parsedPrice) || parsedPrice < 0) {
      setError(t("manual.errCustomPrice"));
      return;
    }
    const safeQty = Number.isNaN(parsedQty) ? 1 : Math.max(1, Math.min(50, parsedQty));
    setCustomLines((prev) => [
      ...prev,
      {
        key: makeUuid(),
        name: cleanName,
        price: parsedPrice,
        quantity: safeQty,
        department: customDept,
      },
    ]);
    setCustomName("");
    setCustomPrice("");
    setCustomQty("1");
    setShowCustomForm(false);
    setError(null);
  };

  const handleSubmit = async () => {
    if (!hotelId || !roomId) return;
    if (totalCount === 0) {
      setError(t("manual.errEmpty"));
      return;
    }

    const itemsPayload: Array<Record<string, unknown>> = [];
    let resolvedDept: "kitchen" | "room_service" = customDept;
    let deptPicked = false;

    for (const [menuId, qty] of Object.entries(cart)) {
      if (qty <= 0) continue;
      const mi = menuById[menuId];
      if (!mi) continue;
      if (!deptPicked) {
        resolvedDept = mi.department;
        deptPicked = true;
      }
      itemsPayload.push({
        menu_item_id: mi.id,
        quantity: qty,
      });
    }
    for (const cl of customLines) {
      if (!deptPicked) {
        resolvedDept = cl.department;
        deptPicked = true;
      }
      itemsPayload.push({
        name: cl.name,
        quantity: cl.quantity,
        unit_price: cl.price,
      });
    }

    setSaving(true);
    setError(null);
    try {
      const { error: rpcErr } = await supabase.rpc("create_manual_order", {
        p_hotel_id: hotelId,
        p_room_id: roomId,
        p_items: itemsPayload as unknown as Json,
        p_department: resolvedDept,
        p_note: note.trim() || undefined,
        p_initial_status: initialStatus,
        p_idempotency_key: idempotencyKey,
      });
      if (rpcErr) throw new Error(rpcErr.message);
      await onCreated();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("manual.saveError"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View style={styles.sheet}>
          <View style={styles.header}>
            <View style={{ flex: 1 }}>
              <Text style={styles.eyebrow}>{t("manual.eyebrow", { room: roomLabel })}</Text>
              <Text style={styles.title}>{t("manual.title")}</Text>
            </View>
            <Pressable onPress={onClose} style={styles.closeBtn}>
              <X size={16} color={SARAI_V2_COLORS.inkPrimary} />
            </Pressable>
          </View>

          <ScrollView style={{ maxHeight: 460 }} contentContainerStyle={styles.body}>
            {/* Search bar */}
            <View style={styles.searchWrap}>
              <Search size={14} color={SARAI_COLORS.inkSecondary} />
              <TextInput
                value={search}
                onChangeText={setSearch}
                placeholder={t("manual.searchPlaceholder")}
                placeholderTextColor="#71717A"
                style={styles.searchInput}
              />
              {search ? (
                <Pressable onPress={() => setSearch("")} style={{ padding: 4 }}>
                  <X size={13} color={SARAI_COLORS.inkPrimary} />
                </Pressable>
              ) : null}
            </View>

            {/* Menu items list */}
            <View style={{ gap: 6, marginBottom: 12 }}>
              {filteredMenu.slice(0, 40).map((mi) => {
                const qty = cart[mi.id] ?? 0;
                return (
                  <View key={mi.id} style={styles.menuRow}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.menuName} numberOfLines={1}>
                        {mi.name}
                      </Text>
                      <Text style={styles.menuMeta}>
                        ₹{mi.price} · {mi.department === "room_service" ? "RM SVC" : "KITCHEN"}
                        {!mi.is_available ? " · OOS" : ""}
                      </Text>
                    </View>
                    {qty > 0 ? (
                      <View style={styles.stepper}>
                        <Pressable
                          onPress={() => handleAdjustMenu(mi.id, -1)}
                          style={styles.stepBtn}
                        >
                          <Minus size={12} color="#FFFFFF" />
                        </Pressable>
                        <Text style={styles.stepVal}>{qty}</Text>
                        <Pressable
                          onPress={() => handleAdjustMenu(mi.id, 1)}
                          style={styles.stepBtn}
                        >
                          <Plus size={12} color="#FFFFFF" />
                        </Pressable>
                      </View>
                    ) : (
                      <Pressable
                        onPress={() => handleAdjustMenu(mi.id, 1)}
                        style={styles.addBtn}
                      >
                        <Text style={styles.addBtnText}>+ ADD</Text>
                      </Pressable>
                    )}
                  </View>
                );
              })}
            </View>

            {/* Added custom lines */}
            {customLines.length > 0 ? (
              <View style={styles.customSummary}>
                <Text style={styles.label}>{t("manual.customAdded")}</Text>
                {customLines.map((cl) => (
                  <View key={cl.key} style={styles.customLineRow}>
                    <Text style={styles.customLineText}>
                      {cl.quantity}× {cl.name} (₹{cl.price * cl.quantity})
                    </Text>
                    <Pressable
                      onPress={() =>
                        setCustomLines((prev) => prev.filter((x) => x.key !== cl.key))
                      }
                    >
                      <Text style={styles.removeLink}>REMOVE</Text>
                    </Pressable>
                  </View>
                ))}
              </View>
            ) : null}

            {/* Custom item toggle + form */}
            <Pressable
              onPress={() => setShowCustomForm((prev) => !prev)}
              style={styles.customToggle}
            >
              <Plus size={12} color={SARAI_COLORS.inkPrimary} />
              <Text style={styles.customToggleText}>
                {showCustomForm ? t("manual.hideCustom") : t("manual.addCustom")}
              </Text>
            </Pressable>

            {showCustomForm ? (
              <View style={styles.customBox}>
                <TextInput
                  value={customName}
                  onChangeText={setCustomName}
                  placeholder={t("manual.customNamePlaceholder")}
                  placeholderTextColor="#71717A"
                  style={styles.input}
                />
                <View style={{ flexDirection: "row", gap: 8 }}>
                  <TextInput
                    value={customPrice}
                    onChangeText={(v) => setCustomPrice(v.replace(/[^0-9.]/g, ""))}
                    placeholder="₹ Price"
                    placeholderTextColor="#71717A"
                    keyboardType="numeric"
                    style={[styles.input, { flex: 1 }]}
                  />
                  <TextInput
                    value={customQty}
                    onChangeText={(v) => setCustomQty(v.replace(/[^0-9]/g, ""))}
                    placeholder="Qty"
                    placeholderTextColor="#71717A"
                    keyboardType="number-pad"
                    style={[styles.input, { width: 72 }]}
                  />
                </View>
                <View style={{ flexDirection: "row", gap: 6, marginBottom: 8 }}>
                  {(["kitchen", "room_service"] as const).map((d) => (
                    <Pressable
                      key={d}
                      onPress={() => setCustomDept(d)}
                      style={[
                        styles.deptChip,
                        customDept === d && styles.deptChipActive,
                      ]}
                    >
                      <Text
                        style={[
                          styles.deptChipText,
                          customDept === d && { color: "#FFFFFF" },
                        ]}
                      >
                        {d === "kitchen" ? "KITCHEN" : "RM SVC"}
                      </Text>
                    </Pressable>
                  ))}
                </View>
                <Pressable onPress={handleAddCustom} style={styles.saveCustomBtn}>
                  <Text style={styles.saveCustomBtnText}>{t("manual.saveCustom")}</Text>
                </Pressable>
              </View>
            ) : null}

            {/* Initial status toggle */}
            <Text style={[styles.label, { marginTop: 12 }]}>{t("manual.statusLabel")}</Text>
            <View style={{ flexDirection: "row", gap: 6, marginBottom: 10 }}>
              <Pressable
                onPress={() => setInitialStatus("new")}
                style={[
                  styles.statusChip,
                  initialStatus === "new" && styles.statusChipActive,
                ]}
              >
                <Text
                  style={[
                    styles.statusChipText,
                    initialStatus === "new" && { color: "#FFFFFF" },
                  ]}
                >
                  {t("manual.statusNew")}
                </Text>
              </Pressable>
              <Pressable
                onPress={() => setInitialStatus("delivered")}
                style={[
                  styles.statusChip,
                  initialStatus === "delivered" && styles.statusChipActive,
                ]}
              >
                <Text
                  style={[
                    styles.statusChipText,
                    initialStatus === "delivered" && { color: "#FFFFFF" },
                  ]}
                >
                  {t("manual.statusServed")}
                </Text>
              </Pressable>
            </View>

            <TextInput
              value={note}
              onChangeText={setNote}
              placeholder={t("manual.notePlaceholder")}
              placeholderTextColor="#71717A"
              style={styles.input}
            />

            {error ? <Text style={styles.errorText}>{error}</Text> : null}
          </ScrollView>

          <View style={styles.footer}>
            <View>
              <Text style={styles.footerLabel}>
                {totalCount} {totalCount === 1 ? "ITEM" : "ITEMS"}
              </Text>
              <Text style={styles.footerTotal}>₹{totalAmount}</Text>
            </View>
            <Pressable
              disabled={saving || totalCount === 0}
              onPress={() => void handleSubmit()}
              style={[
                styles.submitBtn,
                (saving || totalCount === 0) && { opacity: 0.55 },
              ]}
            >
              {saving ? (
                <ActivityIndicator color="#FFFFFF" size="small" />
              ) : (
                <Text style={styles.submitBtnText}>{t("manual.submitBtn")}</Text>
              )}
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: "rgba(15, 23, 42, 0.48)",
    justifyContent: "center",
    alignItems: "center",
    padding: 14,
  },
  sheet: {
    width: "100%",
    maxWidth: 440,
    backgroundColor: SARAI_V2_COLORS.surface,
    borderRadius: SARAI_V2_RADIUS.card,
    overflow: "hidden",
    borderWidth: 1,
    borderColor: SARAI_V2_COLORS.borderSubtle,
  },
  header: {
    backgroundColor: SARAI_V2_COLORS.surface,
    borderBottomWidth: 1,
    borderBottomColor: SARAI_V2_COLORS.borderSubtle,
    paddingHorizontal: 16,
    paddingVertical: 14,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  eyebrow: {
    fontFamily: "PlusJakartaSans_700Bold",
    fontSize: 10,
    color: SARAI_V2_COLORS.brandPrimary,
  },
  title: {
    fontFamily: "PlusJakartaSans_800ExtraBold",
    fontSize: 18,
    color: SARAI_V2_COLORS.inkPrimary,
    marginTop: 2,
  },
  closeBtn: {
    width: 34,
    height: 34,
    borderRadius: SARAI_V2_RADIUS.md,
    backgroundColor: SARAI_V2_COLORS.subtle,
    alignItems: "center",
    justifyContent: "center",
  },
  body: { padding: 14 },
  searchWrap: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    borderWidth: 1,
    borderColor: SARAI_V2_COLORS.borderSubtle,
    backgroundColor: SARAI_V2_COLORS.subtle,
    borderRadius: SARAI_V2_RADIUS.md,
    paddingHorizontal: 10,
    height: 40,
    marginBottom: 10,
  },
  searchInput: {
    flex: 1,
    fontFamily: "PlusJakartaSans_500Medium",
    fontSize: 13.5,
    color: SARAI_V2_COLORS.inkPrimary,
  },
  menuRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    borderWidth: 1,
    borderColor: SARAI_V2_COLORS.borderSubtle,
    borderRadius: SARAI_V2_RADIUS.md,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  menuName: {
    fontFamily: "PlusJakartaSans_700Bold",
    fontSize: 13.5,
    color: SARAI_V2_COLORS.inkPrimary,
  },
  menuMeta: {
    fontFamily: "PlusJakartaSans_500Medium",
    fontSize: 11,
    color: SARAI_V2_COLORS.inkSecondary,
    marginTop: 1,
    fontVariant: ["tabular-nums"],
  },
  addBtn: {
    borderWidth: 1,
    borderColor: SARAI_V2_COLORS.brandPrimary,
    backgroundColor: SARAI_V2_COLORS.brandPrimarySoft,
    borderRadius: SARAI_V2_RADIUS.pill,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  addBtnText: {
    fontFamily: "PlusJakartaSans_700Bold",
    fontSize: 11.5,
    color: SARAI_V2_COLORS.brandPrimary,
  },
  stepper: {
    flexDirection: "row",
    alignItems: "center",
    borderRadius: SARAI_V2_RADIUS.pill,
    overflow: "hidden",
    backgroundColor: SARAI_V2_COLORS.brandPrimary,
  },
  stepBtn: { width: 28, height: 28, alignItems: "center", justifyContent: "center" },
  stepVal: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 12,
    color: "#FFFFFF",
    minWidth: 20,
    textAlign: "center",
    fontVariant: ["tabular-nums"],
  },
  customSummary: {
    borderWidth: 1,
    borderColor: SARAI_COLORS.inkPrimary,
    backgroundColor: "#FAFAFA",
    padding: 8,
    marginBottom: 8,
    gap: 4,
  },
  customLineRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  customLineText: {
    fontFamily: "PlusJakartaSans_600SemiBold",
    fontSize: 12,
    color: SARAI_COLORS.inkPrimary,
  },
  removeLink: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 9,
    color: SARAI_COLORS.crimsonBg,
  },
  customToggle: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    borderWidth: 1,
    borderStyle: "dashed",
    borderColor: SARAI_COLORS.inkPrimary,
    paddingVertical: 9,
    marginBottom: 8,
  },
  customToggleText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 10,
    color: SARAI_COLORS.inkPrimary,
  },
  customBox: {
    borderWidth: 1,
    borderColor: SARAI_COLORS.inkPrimary,
    padding: 10,
    marginBottom: 10,
    backgroundColor: "#FAFAFA",
  },
  deptChip: {
    flex: 1,
    borderWidth: 1,
    borderColor: SARAI_COLORS.inkPrimary,
    paddingVertical: 7,
    alignItems: "center",
    backgroundColor: "#FFFFFF",
  },
  deptChipActive: { backgroundColor: SARAI_V2_COLORS.brandPrimary, borderColor: SARAI_V2_COLORS.brandPrimary },
  deptChipText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 10,
    color: SARAI_V2_COLORS.inkPrimary,
  },
  saveCustomBtn: {
    backgroundColor: SARAI_V2_COLORS.brandPrimary,
    borderRadius: SARAI_V2_RADIUS.md,
    paddingVertical: 9,
    alignItems: "center",
  },
  saveCustomBtnText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 10,
    color: "#FFFFFF",
  },
  label: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 9,
    letterSpacing: 1.2,
    color: SARAI_COLORS.inkSecondary,
    marginBottom: 6,
  },
  statusChip: {
    flex: 1,
    borderWidth: 1,
    borderColor: SARAI_COLORS.inkPrimary,
    paddingVertical: 9,
    alignItems: "center",
    backgroundColor: "#FFFFFF",
  },
  statusChipActive: { backgroundColor: SARAI_V2_COLORS.brandPrimary, borderColor: SARAI_V2_COLORS.brandPrimary },
  statusChipText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 9,
    letterSpacing: 0.4,
    color: SARAI_COLORS.inkPrimary,
  },
  input: {
    borderWidth: 1,
    borderColor: SARAI_COLORS.inkPrimary,
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontFamily: "PlusJakartaSans_500Medium",
    fontSize: 12,
    color: SARAI_COLORS.inkPrimary,
    backgroundColor: "#FFFFFF",
    marginBottom: 8,
  },
  errorText: {
    fontFamily: "PlusJakartaSans_600SemiBold",
    fontSize: 12,
    color: SARAI_COLORS.crimsonBg,
    backgroundColor: "#FEF2F2",
    borderWidth: 1,
    borderColor: "#FCA5A5",
    padding: 8,
  },
  footer: {
    borderTopWidth: 1,
    borderTopColor: SARAI_V2_COLORS.borderSubtle,
    backgroundColor: SARAI_V2_COLORS.surface,
    paddingHorizontal: 14,
    paddingVertical: 12,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  footerLabel: {
    fontFamily: "JetBrainsMono_600SemiBold",
    fontSize: 9,
    color: SARAI_V2_COLORS.inkSecondary,
  },
  footerTotal: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 18,
    color: SARAI_V2_COLORS.inkPrimary,
    fontVariant: ["tabular-nums"],
  },
  submitBtn: {
    backgroundColor: SARAI_V2_COLORS.brandPrimary,
    borderRadius: SARAI_V2_RADIUS.md,
    paddingHorizontal: 18,
    paddingVertical: 12,
  },
  submitBtnText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 11,
    letterSpacing: 0.6,
    color: "#FFFFFF",
  },
});
