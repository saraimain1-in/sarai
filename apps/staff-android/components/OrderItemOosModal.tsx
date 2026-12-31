import { useEffect, useState } from "react";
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
import { Check, Minus, Trash2, X } from "lucide-react-native";
import { SARAI_COLORS, SARAI_V2_COLORS, SARAI_V2_RADIUS } from "@sarai/shared";
import { useI18n } from "../lib/i18n";
import { supabase } from "../lib/supabase";

export interface AdjustableOrderItem {
  menu_item_id?: string | null;
  name: string;
  quantity: number;
  unit_price?: number;
  notes?: string | null;
}

export interface OrderItemOosModalProps {
  visible: boolean;
  hotelId: string | null;
  orderId: string | null;
  roomLabel: string;
  items: AdjustableOrderItem[];
  onAdjusted: () => Promise<void> | void;
  onClose: () => void;
}

export function OrderItemOosModal({
  visible,
  hotelId,
  orderId,
  roomLabel,
  items,
  onAdjusted,
  onClose,
}: OrderItemOosModalProps) {
  const { t } = useI18n();
  const [selectedRef, setSelectedRef] = useState<string>("");
  const [removeQty, setRemoveQty] = useState(1);
  const [markMenuOos, setMarkMenuOos] = useState(true);
  const [reason, setReason] = useState("Out of stock");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!visible) return;
    const first = items[0];
    setSelectedRef(first?.menu_item_id || first?.name || "");
    setRemoveQty(1);
    setMarkMenuOos(true);
    setReason("Out of stock");
    setError(null);
  }, [visible, items]);

  const activeItem =
    items.find((it) => (it.menu_item_id || it.name) === selectedRef) ?? items[0] ?? null;

  const handleSelectItem = (item: AdjustableOrderItem) => {
    setSelectedRef(item.menu_item_id || item.name);
    setRemoveQty(1);
    setError(null);
  };

  const handleSubmit = async (removeAllOfSelected: boolean) => {
    if (!hotelId || !orderId || !activeItem) return;
    const cleanReason = reason.trim();
    if (!cleanReason) {
      setError(t("oos.reasonRequired"));
      return;
    }
    const qtyToRemove = removeAllOfSelected
      ? activeItem.quantity
      : Math.max(1, Math.min(activeItem.quantity, removeQty));

    setSaving(true);
    setError(null);
    try {
      const { error: rpcErr } = await supabase.rpc("adjust_order_items", {
        p_hotel_id: hotelId,
        p_order_id: orderId,
        p_remove_item_ref: activeItem.menu_item_id || activeItem.name,
        p_remove_quantity: qtyToRemove,
        p_reason: cleanReason,
        p_mark_menu_item_oos: markMenuOos,
      });
      if (rpcErr) {
        throw new Error(rpcErr.message);
      }
      await onAdjusted();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("oos.saveError"));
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
              <Text style={styles.eyebrow}>
                {t("oos.eyebrow", { room: roomLabel })}
              </Text>
              <Text style={styles.title}>{t("oos.title")}</Text>
            </View>
            <Pressable onPress={onClose} style={styles.closeBtn}>
              <X size={16} color={SARAI_V2_COLORS.inkPrimary} />
            </Pressable>
          </View>

          <ScrollView style={{ maxHeight: 460 }} contentContainerStyle={styles.body}>
            <Text style={styles.sub}>{t("oos.sub")}</Text>

            {items.length === 0 ? (
              <Text style={styles.empty}>{t("oos.empty")}</Text>
            ) : (
              <View style={{ gap: 8, marginBottom: 14 }}>
                {items.map((item, idx) => {
                  const ref = item.menu_item_id || item.name;
                  const active = ref === (activeItem?.menu_item_id || activeItem?.name);
                  return (
                    <Pressable
                      key={`${ref}-${idx}`}
                      onPress={() => handleSelectItem(item)}
                      style={[styles.itemCard, active && styles.itemCardActive]}
                    >
                      <View style={{ flex: 1 }}>
                        <Text
                          style={[
                            styles.itemName,
                            active && { color: "#FFFFFF" },
                          ]}
                        >
                          {item.quantity}× {item.name}
                        </Text>
                        {item.unit_price ? (
                          <Text
                            style={[
                              styles.itemMeta,
                              active && { color: "#D4D4D8" },
                            ]}
                          >
                            ₹{item.unit_price} / unit
                          </Text>
                        ) : null}
                      </View>
                      {active ? <Check size={16} color={SARAI_COLORS.amberAccent} /> : null}
                    </Pressable>
                  );
                })}
              </View>
            )}

            {activeItem && activeItem.quantity > 1 ? (
              <View style={styles.qtyRow}>
                <Text style={styles.label}>{t("oos.qtyToRemove")}</Text>
                <View style={styles.qtyStepper}>
                  <Pressable
                    onPress={() => setRemoveQty((q) => Math.max(1, q - 1))}
                    style={styles.qtyBtn}
                  >
                    <Minus size={14} color={SARAI_COLORS.inkPrimary} />
                  </Pressable>
                  <Text style={styles.qtyVal}>
                    {removeQty} / {activeItem.quantity}
                  </Text>
                  <Pressable
                    onPress={() =>
                      setRemoveQty((q) => Math.min(activeItem.quantity, q + 1))
                    }
                    style={styles.qtyBtn}
                  >
                    <Text style={styles.qtyPlus}>+</Text>
                  </Pressable>
                </View>
              </View>
            ) : null}

            <Text style={styles.label}>{t("oos.reasonLabel")}</Text>
            <TextInput
              value={reason}
              onChangeText={(v) => {
                setReason(v);
                setError(null);
              }}
              placeholder="Out of stock"
              placeholderTextColor="#A1A1AA"
              style={styles.input}
            />

            <Pressable
              onPress={() => setMarkMenuOos((prev) => !prev)}
              style={styles.checkRow}
            >
              <View style={[styles.checkbox, markMenuOos && styles.checkboxChecked]}>
                {markMenuOos ? <Check size={12} color="#FFFFFF" /> : null}
              </View>
              <Text style={styles.checkText}>{t("oos.markMenuOos")}</Text>
            </Pressable>

            {error ? <Text style={styles.errorText}>{error}</Text> : null}

            <View style={{ gap: 8, marginTop: 6 }}>
              <Pressable
                disabled={saving || !activeItem}
                onPress={() => void handleSubmit(false)}
                style={[styles.primaryBtn, (saving || !activeItem) && { opacity: 0.6 }]}
              >
                {saving ? (
                  <ActivityIndicator color="#FFFFFF" size="small" />
                ) : (
                  <>
                    <Trash2 size={13} color="#FFFFFF" />
                    <Text style={styles.primaryBtnText}>
                      {t("oos.removeBtn", {
                        qty: removeQty,
                        name: activeItem?.name ?? "",
                      })}
                    </Text>
                  </>
                )}
              </Pressable>

              {activeItem && activeItem.quantity > 1 && removeQty < activeItem.quantity ? (
                <Pressable
                  disabled={saving}
                  onPress={() => void handleSubmit(true)}
                  style={styles.secondaryBtn}
                >
                  <Text style={styles.secondaryBtnText}>
                    {t("oos.removeAllBtn", { qty: activeItem.quantity })}
                  </Text>
                </Pressable>
              ) : null}
            </View>
          </ScrollView>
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
    padding: 16,
  },
  sheet: {
    width: "100%",
    maxWidth: 420,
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
    color: SARAI_V2_COLORS.amber,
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
  body: { padding: 16 },
  sub: {
    fontFamily: "PlusJakartaSans_400Regular",
    fontSize: 12.5,
    lineHeight: 18,
    color: SARAI_V2_COLORS.inkSecondary,
    marginBottom: 12,
  },
  empty: {
    fontFamily: "PlusJakartaSans_500Medium",
    fontSize: 12.5,
    color: SARAI_V2_COLORS.inkSecondary,
    marginBottom: 12,
  },
  itemCard: {
    borderWidth: 1,
    borderColor: SARAI_V2_COLORS.borderSubtle,
    borderRadius: SARAI_V2_RADIUS.md,
    padding: 10,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    backgroundColor: SARAI_V2_COLORS.surface,
  },
  itemCardActive: {
    backgroundColor: SARAI_V2_COLORS.brandPrimary,
    borderColor: SARAI_V2_COLORS.brandPrimary,
  },
  itemName: {
    fontFamily: "PlusJakartaSans_700Bold",
    fontSize: 13,
    color: SARAI_V2_COLORS.inkPrimary,
  },
  itemMeta: {
    fontFamily: "PlusJakartaSans_500Medium",
    fontSize: 11,
    color: SARAI_V2_COLORS.inkSecondary,
    marginTop: 2,
    fontVariant: ["tabular-nums"],
  },
  qtyRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 12,
  },
  qtyStepper: {
    flexDirection: "row",
    alignItems: "center",
    borderWidth: 1,
    borderColor: SARAI_V2_COLORS.borderSubtle,
    borderRadius: SARAI_V2_RADIUS.md,
    overflow: "hidden",
  },
  qtyBtn: {
    width: 32,
    height: 32,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: SARAI_V2_COLORS.subtle,
  },
  qtyPlus: {
    fontFamily: "PlusJakartaSans_700Bold",
    fontSize: 16,
    color: SARAI_V2_COLORS.inkPrimary,
  },
  qtyVal: {
    fontFamily: "PlusJakartaSans_700Bold",
    fontSize: 12.5,
    color: SARAI_V2_COLORS.inkPrimary,
    paddingHorizontal: 10,
    fontVariant: ["tabular-nums"],
  },
  label: {
    fontFamily: "PlusJakartaSans_700Bold",
    fontSize: 11,
    color: SARAI_V2_COLORS.inkSecondary,
    marginBottom: 6,
  },
  input: {
    borderWidth: 1,
    borderColor: SARAI_V2_COLORS.borderSubtle,
    backgroundColor: SARAI_V2_COLORS.subtle,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontFamily: "PlusJakartaSans_500Medium",
    fontSize: 13,
    color: SARAI_V2_COLORS.inkPrimary,
    marginBottom: 10,
    borderRadius: SARAI_V2_RADIUS.md,
  },
  checkRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingVertical: 6,
    marginBottom: 10,
  },
  checkbox: {
    width: 18,
    height: 18,
    borderWidth: 1.5,
    borderColor: SARAI_COLORS.inkPrimary,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#FFFFFF",
  },
  checkboxChecked: { backgroundColor: SARAI_V2_COLORS.brandPrimary, borderColor: SARAI_V2_COLORS.brandPrimary },
  checkText: {
    flex: 1,
    fontFamily: "PlusJakartaSans_600SemiBold",
    fontSize: 12,
    color: SARAI_COLORS.inkPrimary,
  },
  errorText: {
    fontFamily: "PlusJakartaSans_600SemiBold",
    fontSize: 12,
    color: SARAI_COLORS.crimsonBg,
    backgroundColor: "#FEF2F2",
    borderWidth: 1,
    borderColor: "#FCA5A5",
    padding: 8,
    marginBottom: 8,
  },
  primaryBtn: {
    backgroundColor: SARAI_COLORS.crimsonBg,
    paddingVertical: 13,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
  },
  primaryBtnText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 11,
    letterSpacing: 0.6,
    color: "#FFFFFF",
  },
  secondaryBtn: {
    borderWidth: 1,
    borderColor: SARAI_COLORS.inkPrimary,
    paddingVertical: 10,
    alignItems: "center",
  },
  secondaryBtnText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 10,
    letterSpacing: 0.6,
    color: SARAI_COLORS.inkPrimary,
  },
});
