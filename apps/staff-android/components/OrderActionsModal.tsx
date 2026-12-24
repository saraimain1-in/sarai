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
import { Check, Clock, Minus, Pause, Play, Trash2, X } from "lucide-react-native";
import { SARAI_COLORS, SARAI_RADIUS } from "@sarai/shared";
import { useI18n } from "../lib/i18n";
import { supabase } from "../lib/supabase";

export interface OrderActionItem {
  menu_item_id?: string | null;
  name: string;
  quantity: number;
  unit_price?: number;
  notes?: string | null;
}

export interface OrderActionsTarget {
  orderId: string;
  roomLabel: string;
  status: string;
  deliveryMode: "live" | "morning_scheduled";
  etaMinutes: number | null;
  isHeld: boolean;
  source?: "guest_qr" | "staff_manual";
  contestStatus?: "none" | "contested" | "resolved_cancelled" | "resolved_kept";
  contestReason?: string | null;
  items: OrderActionItem[];
}

export interface OrderActionsModalProps {
  visible: boolean;
  hotelId: string | null;
  order: OrderActionsTarget | null;
  onUpdated: () => Promise<void> | void;
  onClose: () => void;
}

const ETA_PRESETS = [15, 25, 35, 45, 60] as const;

type ModalTab = "time" | "adjust";

export function OrderActionsModal({
  visible,
  hotelId,
  order,
  onUpdated,
  onClose,
}: OrderActionsModalProps) {
  const { t } = useI18n();
  const canEditTimeOrHold =
    Boolean(order) &&
    order?.deliveryMode === "live" &&
    (order.status === "new" || order.status === "preparing");
  const canAdjustItems =
    Boolean(order) && order!.status !== "cancelled" && order!.items.length > 0;

  const [tab, setTab] = useState<ModalTab>("time");
  const [selectedEta, setSelectedEta] = useState<number | null>(null);
  const [customEta, setCustomEta] = useState("");
  const [selectedRef, setSelectedRef] = useState("");
  const [removeQty, setRemoveQty] = useState(1);
  const [markMenuOos, setMarkMenuOos] = useState(true);
  const [reason, setReason] = useState("Out of stock");
  const [contestNote, setContestNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!visible || !order) return;
    const defaultTab: ModalTab =
      order.deliveryMode === "live" &&
      (order.status === "new" || order.status === "preparing")
        ? "time"
        : "adjust";
    setTab(defaultTab);
    setSelectedEta(order.etaMinutes ?? null);
    setCustomEta(order.etaMinutes != null ? String(order.etaMinutes) : "");
    const first = order.items[0];
    setSelectedRef(first?.menu_item_id || first?.name || "");
    setRemoveQty(1);
    setMarkMenuOos(true);
    setReason("Out of stock");
    setContestNote("");
    setError(null);
  }, [visible, order]);

  if (!order) return null;

  const activeItem =
    order.items.find((it) => (it.menu_item_id || it.name) === selectedRef) ??
    order.items[0] ??
    null;

  const etaUpper =
    selectedEta != null ? selectedEta + (selectedEta >= 35 ? 10 : 5) : null;

  const handleCustomEtaChange = (val: string) => {
    const digits = val.replace(/[^0-9]/g, "").slice(0, 3);
    setCustomEta(digits);
    if (!digits) {
      setSelectedEta(null);
      setError(null);
      return;
    }
    const parsed = Number.parseInt(digits, 10);
    setSelectedEta(Number.isNaN(parsed) ? null : parsed);
    setError(null);
  };

  const handleSaveEta = async () => {
    if (!hotelId) return;
    if (selectedEta !== null && (selectedEta < 5 || selectedEta > 240)) {
      setError(t("orderModal.etaInvalid"));
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const { error: rpcErr } = await supabase.rpc("set_order_eta", {
        p_hotel_id: hotelId,
        p_order_id: order.orderId,
        p_eta_minutes: selectedEta ?? undefined,
      });
      if (rpcErr) throw new Error(rpcErr.message);
      await onUpdated();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("orderModal.etaSaveError"));
    } finally {
      setSaving(false);
    }
  };

  const handleToggleHold = async () => {
    if (!hotelId) return;
    setSaving(true);
    setError(null);
    try {
      const { error: rpcErr } = await supabase.rpc("toggle_order_hold", {
        p_hotel_id: hotelId,
        p_order_id: order.orderId,
        p_is_held: !order.isHeld,
      });
      if (rpcErr) throw new Error(rpcErr.message);
      await onUpdated();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("orderModal.holdError"));
    } finally {
      setSaving(false);
    }
  };

  const handleRemoveItem = async (removeAllOfSelected: boolean) => {
    if (!hotelId || !activeItem) return;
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
        p_order_id: order.orderId,
        p_remove_item_ref: activeItem.menu_item_id || activeItem.name,
        p_remove_quantity: qtyToRemove,
        p_reason: cleanReason,
        p_mark_menu_item_oos: markMenuOos,
      });
      if (rpcErr) throw new Error(rpcErr.message);
      await onUpdated();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("oos.saveError"));
    } finally {
      setSaving(false);
    }
  };

  const handleResolveContest = async (resolution: "cancel_order" | "keep_order") => {
    if (!hotelId) return;
    setSaving(true);
    setError(null);
    try {
      const { error: rpcErr } = await supabase.rpc("resolve_order_contest", {
        p_hotel_id: hotelId,
        p_order_id: order.orderId,
        p_resolution: resolution,
        p_note: contestNote.trim() || undefined,
      });
      if (rpcErr) throw new Error(rpcErr.message);
      await onUpdated();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("contest.resolveError"));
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
                {t("orderModal.eyebrow", { room: order.roomLabel })}
              </Text>
              <Text style={styles.title}>{t("orderModal.title")}</Text>
            </View>
            <Pressable onPress={onClose} style={styles.closeBtn}>
              <X size={16} color="#FFFFFF" />
            </Pressable>
          </View>

          {canEditTimeOrHold && canAdjustItems ? (
            <View style={styles.tabsRow}>
              <Pressable
                onPress={() => {
                  setTab("time");
                  setError(null);
                }}
                style={[styles.tabBtn, tab === "time" && styles.tabBtnActive]}
              >
                <Clock size={12} color={tab === "time" ? "#FFFFFF" : SARAI_COLORS.inkPrimary} />
                <Text
                  style={[styles.tabText, tab === "time" && styles.tabTextActive]}
                >
                  {t("orderModal.tabTime")}
                </Text>
              </Pressable>
              <Pressable
                onPress={() => {
                  setTab("adjust");
                  setError(null);
                }}
                style={[styles.tabBtn, tab === "adjust" && styles.tabBtnActive]}
              >
                <Trash2 size={12} color={tab === "adjust" ? "#FFFFFF" : SARAI_COLORS.inkPrimary} />
                <Text
                  style={[styles.tabText, tab === "adjust" && styles.tabTextActive]}
                >
                  {t("orderModal.tabAdjust")}
                </Text>
              </Pressable>
            </View>
          ) : null}

          <ScrollView style={{ maxHeight: 470 }} contentContainerStyle={styles.body}>
            {order.contestStatus === "contested" ? (
              <View style={styles.contestBox}>
                <Text style={styles.contestEyebrow}>{t("contest.eyebrow")}</Text>
                <Text style={styles.contestReason}>
                  &ldquo;{order.contestReason || t("contest.defaultReason")}&rdquo;
                </Text>
                <TextInput
                  value={contestNote}
                  onChangeText={setContestNote}
                  placeholder={t("contest.notePlaceholder")}
                  placeholderTextColor="#71717A"
                  style={styles.input}
                />
                <View style={{ flexDirection: "row", gap: 8 }}>
                  <Pressable
                    disabled={saving}
                    onPress={() => void handleResolveContest("cancel_order")}
                    style={[styles.contestCancelBtn, saving && { opacity: 0.6 }]}
                  >
                    <Text style={styles.contestCancelBtnText}>
                      {t("contest.cancelBillBtn")}
                    </Text>
                  </Pressable>
                  <Pressable
                    disabled={saving}
                    onPress={() => void handleResolveContest("keep_order")}
                    style={[styles.contestKeepBtn, saving && { opacity: 0.6 }]}
                  >
                    <Text style={styles.contestKeepBtnText}>
                      {t("contest.keepBillBtn")}
                    </Text>
                  </Pressable>
                </View>
              </View>
            ) : null}

            {tab === "time" && canEditTimeOrHold ? (
              <>
                <Text style={styles.sub}>{t("orderModal.timeSub")}</Text>

                <View style={styles.presetGrid}>
                  <Pressable
                    onPress={() => {
                      setSelectedEta(null);
                      setCustomEta("");
                      setError(null);
                    }}
                    style={[
                      styles.presetBtn,
                      selectedEta === null && styles.presetBtnActive,
                    ]}
                  >
                    <Text
                      style={[
                        styles.presetText,
                        selectedEta === null && styles.presetTextActive,
                      ]}
                    >
                      {t("orderModal.clearTime")}
                    </Text>
                  </Pressable>
                  {ETA_PRESETS.map((mins) => {
                    const active = selectedEta === mins;
                    return (
                      <Pressable
                        key={mins}
                        onPress={() => {
                          setSelectedEta(mins);
                          setCustomEta(String(mins));
                          setError(null);
                        }}
                        style={[styles.presetBtn, active && styles.presetBtnActive]}
                      >
                        <Text
                          style={[
                            styles.presetText,
                            active && styles.presetTextActive,
                          ]}
                        >
                          {mins}M
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>

                <Text style={styles.label}>{t("orderModal.customEtaLabel")}</Text>
                <TextInput
                  value={customEta}
                  onChangeText={handleCustomEtaChange}
                  placeholder="5 – 240"
                  placeholderTextColor="#A1A1AA"
                  keyboardType="number-pad"
                  style={styles.input}
                />

                <View
                  style={[
                    styles.previewBox,
                    selectedEta === null && styles.previewBoxMuted,
                  ]}
                >
                  <Text style={styles.previewEyebrow}>{t("delay.guestPreview")}</Text>
                  <Text
                    style={[
                      styles.previewValue,
                      selectedEta === null && { color: SARAI_COLORS.inkSecondary },
                    ]}
                  >
                    {selectedEta != null && etaUpper != null
                      ? `APPROX. ${selectedEta}–${etaUpper} MINS`
                      : t("orderModal.noTimeShown")}
                  </Text>
                </View>

                {error ? <Text style={styles.errorText}>{error}</Text> : null}

                <Pressable
                  disabled={saving}
                  onPress={() => void handleSaveEta()}
                  style={[styles.primaryDarkBtn, saving && { opacity: 0.6 }]}
                >
                  {saving ? (
                    <ActivityIndicator color="#FFFFFF" size="small" />
                  ) : (
                    <Text style={styles.primaryBtnText}>
                      {selectedEta === null
                        ? t("orderModal.clearTimeBtn")
                        : t("orderModal.saveTimeBtn", { mins: selectedEta })}
                    </Text>
                  )}
                </Pressable>

                <Pressable
                  disabled={saving}
                  onPress={() => void handleToggleHold()}
                  style={[
                    styles.holdBtn,
                    order.isHeld && styles.holdBtnActive,
                    saving && { opacity: 0.6 },
                  ]}
                >
                  {order.isHeld ? (
                    <Play size={13} color="#92400E" />
                  ) : (
                    <Pause size={13} color={SARAI_COLORS.inkPrimary} />
                  )}
                  <Text
                    style={[
                      styles.holdBtnText,
                      order.isHeld && { color: "#92400E" },
                    ]}
                  >
                    {order.isHeld ? t("orderModal.resumeOrder") : t("orderModal.holdOrder")}
                  </Text>
                </Pressable>
              </>
            ) : canAdjustItems ? (
              <>
                <Text style={styles.sub}>{t("oos.sub")}</Text>
                <View style={{ gap: 8, marginBottom: 14 }}>
                  {order.items.map((item, idx) => {
                    const ref = item.menu_item_id || item.name;
                    const active =
                      ref === (activeItem?.menu_item_id || activeItem?.name);
                    return (
                      <Pressable
                        key={`${ref}-${idx}`}
                        onPress={() => {
                          setSelectedRef(ref);
                          setRemoveQty(1);
                          setError(null);
                        }}
                        style={[styles.itemCard, active && styles.itemCardActive]}
                      >
                        <View style={{ flex: 1 }}>
                          <Text
                            style={[styles.itemName, active && { color: "#FFFFFF" }]}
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
                        {active ? (
                          <Check size={16} color={SARAI_COLORS.amberAccent} />
                        ) : null}
                      </Pressable>
                    );
                  })}
                </View>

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
                  <View
                    style={[
                      styles.checkbox,
                      markMenuOos && styles.checkboxChecked,
                    ]}
                  >
                    {markMenuOos ? <Check size={12} color="#FFFFFF" /> : null}
                  </View>
                  <Text style={styles.checkText}>{t("oos.markMenuOos")}</Text>
                </Pressable>

                {error ? <Text style={styles.errorText}>{error}</Text> : null}

                <View style={{ gap: 8, marginTop: 4 }}>
                  <Pressable
                    disabled={saving || !activeItem}
                    onPress={() => void handleRemoveItem(false)}
                    style={[
                      styles.primaryBtn,
                      (saving || !activeItem) && { opacity: 0.6 },
                    ]}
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

                  {activeItem &&
                  activeItem.quantity > 1 &&
                  removeQty < activeItem.quantity ? (
                    <Pressable
                      disabled={saving}
                      onPress={() => void handleRemoveItem(true)}
                      style={styles.secondaryBtn}
                    >
                      <Text style={styles.secondaryBtnText}>
                        {t("oos.removeAllBtn", { qty: activeItem.quantity })}
                      </Text>
                    </Pressable>
                  ) : null}
                </View>
              </>
            ) : (
              <Text style={styles.sub}>{t("oos.empty")}</Text>
            )}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.72)",
    justifyContent: "center",
    alignItems: "center",
    padding: 16,
  },
  sheet: {
    width: "100%",
    maxWidth: 420,
    backgroundColor: "#FFFFFF",
    borderRadius: SARAI_RADIUS.none,
    borderWidth: 1,
    borderColor: SARAI_COLORS.inkPrimary,
  },
  header: {
    backgroundColor: SARAI_COLORS.canvasDark,
    paddingHorizontal: 16,
    paddingVertical: 14,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  eyebrow: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 9,
    letterSpacing: 1.4,
    color: SARAI_COLORS.amberAccent,
  },
  title: {
    fontFamily: "PlusJakartaSans_800ExtraBold",
    fontSize: 18,
    color: "#FFFFFF",
    marginTop: 2,
  },
  closeBtn: {
    width: 34,
    height: 34,
    borderWidth: 1,
    borderColor: SARAI_COLORS.hairlineDark,
    alignItems: "center",
    justifyContent: "center",
  },
  tabsRow: {
    flexDirection: "row",
    borderBottomWidth: 1,
    borderBottomColor: SARAI_COLORS.inkPrimary,
  },
  tabBtn: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingVertical: 11,
    backgroundColor: "#F4F4F5",
  },
  tabBtnActive: {
    backgroundColor: SARAI_COLORS.canvasDark,
  },
  tabText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 10,
    letterSpacing: 0.7,
    color: SARAI_COLORS.inkPrimary,
  },
  tabTextActive: { color: "#FFFFFF" },
  body: { padding: 16 },
  sub: {
    fontFamily: "PlusJakartaSans_400Regular",
    fontSize: 12,
    lineHeight: 18,
    color: SARAI_COLORS.inkSecondary,
    marginBottom: 12,
  },
  presetGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    marginBottom: 12,
  },
  presetBtn: {
    width: "31.5%",
    borderWidth: 1,
    borderColor: SARAI_COLORS.inkPrimary,
    paddingVertical: 10,
    alignItems: "center",
    backgroundColor: "#FFFFFF",
  },
  presetBtnActive: {
    backgroundColor: SARAI_COLORS.canvasDark,
  },
  presetText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 11,
    color: SARAI_COLORS.inkPrimary,
    fontVariant: ["tabular-nums"],
  },
  presetTextActive: { color: "#FFFFFF" },
  label: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 9,
    letterSpacing: 1.2,
    color: SARAI_COLORS.inkSecondary,
    marginBottom: 6,
  },
  input: {
    borderWidth: 1,
    borderColor: SARAI_COLORS.inkPrimary,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontFamily: "PlusJakartaSans_500Medium",
    fontSize: 13,
    color: SARAI_COLORS.inkPrimary,
    marginBottom: 10,
    borderRadius: SARAI_RADIUS.none,
  },
  previewBox: {
    backgroundColor: "#FEF3C7",
    borderWidth: 1,
    borderColor: "#D97706",
    padding: 10,
    marginBottom: 12,
  },
  previewBoxMuted: {
    backgroundColor: "#F4F4F5",
    borderColor: SARAI_COLORS.dividerLight,
  },
  previewEyebrow: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 9,
    letterSpacing: 1,
    color: "#92400E",
  },
  previewValue: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 13,
    color: "#78350F",
    marginTop: 2,
    fontVariant: ["tabular-nums"],
  },
  holdBtn: {
    marginTop: 8,
    borderWidth: 1,
    borderColor: SARAI_COLORS.inkPrimary,
    paddingVertical: 11,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    backgroundColor: "#FFFFFF",
  },
  holdBtnActive: {
    backgroundColor: "#FEF3C7",
    borderColor: "#D97706",
  },
  holdBtnText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 11,
    letterSpacing: 0.6,
    color: SARAI_COLORS.inkPrimary,
  },
  itemCard: {
    borderWidth: 1,
    borderColor: SARAI_COLORS.inkPrimary,
    padding: 10,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    backgroundColor: "#FFFFFF",
  },
  itemCardActive: {
    backgroundColor: SARAI_COLORS.canvasDark,
  },
  itemName: {
    fontFamily: "PlusJakartaSans_700Bold",
    fontSize: 13,
    color: SARAI_COLORS.inkPrimary,
  },
  itemMeta: {
    fontFamily: "JetBrainsMono_500Medium",
    fontSize: 10,
    color: SARAI_COLORS.inkSecondary,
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
    borderColor: SARAI_COLORS.inkPrimary,
  },
  qtyBtn: {
    width: 32,
    height: 32,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#F4F4F5",
  },
  qtyPlus: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 16,
    color: SARAI_COLORS.inkPrimary,
  },
  qtyVal: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 12,
    color: SARAI_COLORS.inkPrimary,
    paddingHorizontal: 10,
    fontVariant: ["tabular-nums"],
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
  checkboxChecked: { backgroundColor: SARAI_COLORS.canvasDark },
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
  primaryDarkBtn: {
    backgroundColor: SARAI_COLORS.canvasDark,
    paddingVertical: 13,
    alignItems: "center",
    justifyContent: "center",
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
  contestBox: {
    borderWidth: 1.5,
    borderColor: SARAI_COLORS.crimsonBg,
    backgroundColor: "#FEF2F2",
    padding: 12,
    marginBottom: 14,
  },
  contestEyebrow: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 9,
    letterSpacing: 1.2,
    color: SARAI_COLORS.crimsonBg,
    marginBottom: 4,
  },
  contestReason: {
    fontFamily: "PlusJakartaSans_700Bold",
    fontSize: 13,
    color: "#7F1D1D",
    marginBottom: 8,
  },
  contestCancelBtn: {
    flex: 1,
    backgroundColor: SARAI_COLORS.crimsonBg,
    paddingVertical: 10,
    alignItems: "center",
    justifyContent: "center",
  },
  contestCancelBtnText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 9,
    color: "#FFFFFF",
    textAlign: "center",
  },
  contestKeepBtn: {
    flex: 1,
    borderWidth: 1,
    borderColor: SARAI_COLORS.inkPrimary,
    backgroundColor: "#FFFFFF",
    paddingVertical: 10,
    alignItems: "center",
    justifyContent: "center",
  },
  contestKeepBtnText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 9,
    color: SARAI_COLORS.inkPrimary,
    textAlign: "center",
  },
});
