import { useCallback, useEffect, useState } from "react";
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";
import { ArrowLeft, Plus, Trash2 } from "lucide-react-native";
import { SARAI_COLORS, SARAI_RADIUS } from "@sarai/shared";
import { ConfirmModal } from "../../../components/ConfirmModal";
import { InfoTipButton } from "../../../components/InfoTipButton";
import { useAppContext } from "../../../lib/app-context";
import { useI18n } from "../../../lib/i18n";
import { supabase } from "../../../lib/supabase";

interface EditableRoom {
  id: string;
  label: string;
  originalLabel: string;
  tier: string;
  status: "vacant" | "occupied" | "cleaning" | "maintenance";
  grid_order: number;
  floor_rate_off_season: string;
  floor_rate_peak_season: string;
}

const ROOM_TIERS = ["standard", "deluxe", "suite"] as const;

export default function RoomsRatesScreen() {
  const router = useRouter();
  const { from } = useLocalSearchParams<{ from?: string }>();
  const { activeHotelId } = useAppContext();
  const { t } = useI18n();

  const handleBack = () => {
    if (from === "home") {
      if (router.canGoBack()) {
        router.back();
      }
      router.navigate("/(owner)/home");
      return;
    }
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace("/(owner)/settings");
    }
  };

  const [rooms, setRooms] = useState<EditableRoom[]>([]);
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Add Room inline form
  const [showAddForm, setShowAddForm] = useState(false);
  const [newLabel, setNewLabel] = useState("");
  const [newTier, setNewTier] = useState<(typeof ROOM_TIERS)[number]>("deluxe");
  const [newOffRate, setNewOffRate] = useState("1500");
  const [newPeakRate, setNewPeakRate] = useState("3000");

  // Archive confirm modal
  const [archiveTarget, setArchiveTarget] = useState<EditableRoom | null>(null);

  const loadRooms = useCallback(async () => {
    if (!activeHotelId) return;
    const { data } = await supabase
      .from("rooms")
      .select("id, label, tier, status, grid_order, floor_rate_off_season, floor_rate_peak_season")
      .eq("hotel_id", activeHotelId)
      .eq("is_active", true)
      .order("grid_order", { ascending: true });
    setRooms(
      (data ?? []).map((r) => ({
        id: r.id,
        label: r.label,
        originalLabel: r.label,
        tier: r.tier,
        status: r.status,
        grid_order: r.grid_order,
        floor_rate_off_season: String(r.floor_rate_off_season),
        floor_rate_peak_season: String(r.floor_rate_peak_season),
      })),
    );
  }, [activeHotelId]);

  useEffect(() => {
    void loadRooms();
  }, [loadRooms]);

  const handleSave = async () => {
    if (!activeHotelId) return;
    setMsg(null);
    setError(null);
    setBusy(true);
    try {
      for (const r of rooms) {
        if (r.label.trim() && r.label.trim() !== r.originalLabel) {
          const { error: renErr } = await supabase.rpc("rename_room_label", {
            p_hotel_id: activeHotelId,
            p_room_id: r.id,
            p_new_label: r.label.trim(),
          });
          if (renErr) throw new Error(renErr.message);
        }
      }

      const { error: saveErr } = await supabase.rpc("update_room_floor_rates_and_order", {
        p_hotel_id: activeHotelId,
        p_rooms: rooms.map((r, idx) => ({
          id: r.id,
          tier: r.tier,
          grid_order: idx,
          floor_rate_off_season: Math.max(0, Number(r.floor_rate_off_season) || 0),
          floor_rate_peak_season: Math.max(0, Number(r.floor_rate_peak_season) || 0),
        })),
      });
      if (saveErr) throw new Error(saveErr.message);

      setMsg("Room labels & seasonal floor rates saved.");
      await loadRooms();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save room changes.");
    } finally {
      setBusy(false);
    }
  };

  const handleAddRoom = async () => {
    if (!activeHotelId) return;
    const clean = newLabel.trim();
    if (!clean) {
      setError("Enter a room label (e.g., 111 or Cottage 2).");
      return;
    }
    setBusy(true);
    setMsg(null);
    setError(null);
    try {
      const { error: addErr } = await supabase.rpc("add_hotel_room", {
        p_hotel_id: activeHotelId,
        p_label: clean,
        p_tier: newTier,
        p_floor_rate_off_season: Math.max(0, Number(newOffRate) || 0),
        p_floor_rate_peak_season: Math.max(0, Number(newPeakRate) || 0),
      });
      if (addErr) throw new Error(addErr.message);

      setNewLabel("");
      setShowAddForm(false);
      setMsg(`Room ${clean} added with a new Wall QR sticker ready to print.`);
      await loadRooms();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not add room.");
    } finally {
      setBusy(false);
    }
  };

  const handleToggleDoNotBook = async (r: EditableRoom) => {
    if (!activeHotelId || r.status === "occupied") return;
    const nextStatus = r.status === "maintenance" ? "vacant" : "maintenance";
    setBusy(true);
    setMsg(null);
    setError(null);
    try {
      const { error: stErr } = await supabase.rpc("set_room_status", {
        p_hotel_id: activeHotelId,
        p_room_id: r.id,
        p_status: nextStatus,
      });
      if (stErr) throw new Error(stErr.message);
      setMsg(
        nextStatus === "maintenance"
          ? `Room ${r.label} marked DO NOT BOOK.`
          : `Room ${r.label} is VACANT & bookable again.`,
      );
      await loadRooms();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update room status.");
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmArchive = async () => {
    if (!activeHotelId || !archiveTarget) return;
    setBusy(true);
    setMsg(null);
    setError(null);
    try {
      const { error: arcErr } = await supabase.rpc("archive_hotel_room", {
        p_hotel_id: activeHotelId,
        p_room_id: archiveTarget.id,
        p_reason: "Removed from Edit Rooms",
      });
      if (arcErr) throw new Error(arcErr.message);
      setMsg(`Room ${archiveTarget.label} removed from live grid (history preserved).`);
      setArchiveTarget(null);
      await loadRooms();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not remove room.");
      setArchiveTarget(null);
    } finally {
      setBusy(false);
    }
  };

  return (
    <SafeAreaView style={styles.safeArea} edges={["top", "left", "right"]}>
      <View style={styles.darkStage}>
        <View style={styles.headerTop}>
          <Pressable onPress={handleBack} style={styles.backBtn}>
            <ArrowLeft size={18} color="#FFFFFF" />
          </Pressable>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <InfoTipButton
              title={t("info.roomsTitle")}
              body={t("info.roomsBody")}
              variant="dark"
            />
            <Pressable
              onPress={() => {
                setError(null);
                setShowAddForm((v) => !v);
              }}
              style={styles.addBtn}
            >
              <Plus size={14} color="#0A0A0A" />
              <Text style={styles.addBtnText}>
                {showAddForm ? t("common.close") : t("rooms.addBtn")}
              </Text>
            </Pressable>
          </View>
        </View>
        <Text style={styles.eyebrow}>{t("rooms.eyebrow")}</Text>
        <Text style={styles.title}>{t("rooms.title", { count: rooms.length })}</Text>
      </View>

      <ScrollView
        style={styles.lightSheet}
        contentContainerStyle={{ padding: 16, paddingBottom: 36 }}
      >
        {showAddForm ? (
          <View style={styles.addBox}>
            <Text style={styles.addTitle}>{t("rooms.addTitle")}</Text>
            <TextInput
              style={[styles.input, { marginBottom: 8 }]}
              value={newLabel}
              onChangeText={setNewLabel}
              placeholder="Room Label (e.g. 111, G5, Deluxe 1)"
              placeholderTextColor="#A1A1AA"
              maxLength={20}
            />
            <View style={styles.tierRow}>
              {ROOM_TIERS.map((t) => (
                <Pressable
                  key={t}
                  onPress={() => setNewTier(t)}
                  style={[styles.tierPill, newTier === t && styles.tierPillActive]}
                >
                  <Text
                    style={[
                      styles.tierText,
                      newTier === t && styles.tierTextActive,
                    ]}
                  >
                    {t.toUpperCase()}
                  </Text>
                </Pressable>
              ))}
            </View>
            <View style={styles.ratePair}>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={styles.miniLbl}>{t("rooms.offCol")}</Text>
                <TextInput
                  style={styles.input}
                  value={newOffRate}
                  keyboardType="number-pad"
                  onChangeText={setNewOffRate}
                />
              </View>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={styles.miniLbl}>{t("rooms.peakCol")}</Text>
                <TextInput
                  style={styles.input}
                  value={newPeakRate}
                  keyboardType="number-pad"
                  onChangeText={setNewPeakRate}
                />
              </View>
            </View>
            <Pressable
              disabled={busy}
              onPress={() => void handleAddRoom()}
              style={styles.addSubmitBtn}
            >
              <Text style={styles.saveBtnText}>{t("rooms.createBtn")}</Text>
            </Pressable>
          </View>
        ) : null}

        <View style={styles.colHeaders}>
          <Text style={[styles.colHdr, { width: 68 }]}>{t("rooms.labelCol")}</Text>
          <Text style={[styles.colHdr, { flex: 1, minWidth: 0 }]}>{t("rooms.offCol")}</Text>
          <Text style={[styles.colHdr, { flex: 1, minWidth: 0 }]}>{t("rooms.peakCol")}</Text>
        </View>

        {rooms.map((r) => {
          const isOccupied = r.status === "occupied";
          const isDoNotBook = r.status === "maintenance";
          return (
            <View
              key={r.id}
              style={[styles.roomCard, isDoNotBook && styles.roomCardBlocked]}
            >
              <View style={styles.row}>
                <TextInput
                  style={[styles.input, { width: 68, flexShrink: 0 }]}
                  value={r.label}
                  onChangeText={(val) =>
                    setRooms((prev) =>
                      prev.map((x) => (x.id === r.id ? { ...x, label: val } : x)),
                    )
                  }
                />
                <TextInput
                  style={[styles.input, { flex: 1, minWidth: 0 }]}
                  value={r.floor_rate_off_season}
                  keyboardType="number-pad"
                  onChangeText={(val) =>
                    setRooms((prev) =>
                      prev.map((x) =>
                        x.id === r.id ? { ...x, floor_rate_off_season: val } : x,
                      ),
                    )
                  }
                />
                <TextInput
                  style={[styles.input, { flex: 1, minWidth: 0 }]}
                  value={r.floor_rate_peak_season}
                  keyboardType="number-pad"
                  onChangeText={(val) =>
                    setRooms((prev) =>
                      prev.map((x) =>
                        x.id === r.id ? { ...x, floor_rate_peak_season: val } : x,
                      ),
                    )
                  }
                />
              </View>

              <View style={styles.roomActions}>
                <Text style={styles.tierMeta}>
                  {r.tier.toUpperCase()} · {isDoNotBook ? "DO NOT BOOK" : r.status.toUpperCase()}
                </Text>

                <View style={styles.actionBtns}>
                  <Pressable
                    disabled={busy || isOccupied}
                    onPress={() => void handleToggleDoNotBook(r)}
                    style={[
                      styles.dnbBtn,
                      isDoNotBook && styles.dnbBtnActive,
                      isOccupied && styles.btnDisabled,
                    ]}
                  >
                    <Text
                      style={[
                        styles.dnbBtnText,
                        isDoNotBook && styles.dnbBtnTextActive,
                      ]}
                    >
                      {isOccupied
                        ? t("rooms.occupied")
                        : isDoNotBook
                          ? t("rooms.allowBooking")
                          : t("rooms.doNotBook")}
                    </Text>
                  </Pressable>

                  <Pressable
                    disabled={busy || isOccupied}
                    onPress={() => setArchiveTarget(r)}
                    style={[styles.removeBtn, isOccupied && styles.btnDisabled]}
                  >
                    <Trash2 size={12} color={isOccupied ? "#A1A1AA" : SARAI_COLORS.crimsonBg} />
                    <Text
                      style={[
                        styles.removeBtnText,
                        isOccupied && { color: "#A1A1AA" },
                      ]}
                    >
                      {t("common.remove")}
                    </Text>
                  </Pressable>
                </View>
              </View>
            </View>
          );
        })}

        {error ? <Text style={styles.errorText}>{error}</Text> : null}
        {msg ? <Text style={styles.msg}>{msg}</Text> : null}

        <Pressable
          disabled={busy}
          onPress={() => void handleSave()}
          style={[styles.saveBtn, busy && { opacity: 0.6 }]}
        >
          <Text style={styles.saveBtnText}>{t("rooms.saveAllBtn")}</Text>
        </Pressable>
      </ScrollView>

      <ConfirmModal
        visible={Boolean(archiveTarget)}
        destructive
        eyebrow={t("rooms.removeRoom")}
        title={t("rooms.removeTitle", { label: archiveTarget?.label ?? "" })}
        body={t("rooms.removeBody")}
        confirmLabel={t("rooms.removeRoom")}
        declineLabel={t("rooms.keepRoom")}
        busy={busy}
        onConfirm={() => void handleConfirmArchive()}
        onDecline={() => setArchiveTarget(null)}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: SARAI_COLORS.canvasDark },
  darkStage: { paddingHorizontal: 20, paddingTop: 12, paddingBottom: 18 },
  headerTop: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 14,
  },
  backBtn: {
    width: 36,
    height: 36,
    borderWidth: 1,
    borderColor: SARAI_COLORS.hairlineDark,
    alignItems: "center",
    justifyContent: "center",
  },
  addBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    backgroundColor: "#FFFFFF",
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: SARAI_RADIUS.none,
  },
  addBtnText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 10,
    letterSpacing: 0.8,
    color: "#0A0A0A",
  },
  eyebrow: {
    fontFamily: "JetBrainsMono_600SemiBold",
    fontSize: 10,
    letterSpacing: 1.4,
    color: SARAI_COLORS.inkMutedOnDark,
    marginBottom: 4,
  },
  title: {
    fontFamily: "PlusJakartaSans_800ExtraBold",
    fontSize: 24,
    letterSpacing: -0.6,
    color: "#FFFFFF",
  },
  lightSheet: { flex: 1, backgroundColor: "#FFFFFF" },
  addBox: {
    borderWidth: 1,
    borderColor: SARAI_COLORS.inkPrimary,
    backgroundColor: "#FAFAFA",
    padding: 14,
    marginBottom: 16,
  },
  addTitle: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 10,
    letterSpacing: 1.2,
    color: SARAI_COLORS.inkPrimary,
    marginBottom: 10,
  },
  tierRow: { flexDirection: "row", gap: 6, marginBottom: 10 },
  tierPill: {
    borderWidth: 1,
    borderColor: SARAI_COLORS.dividerLight,
    paddingHorizontal: 10,
    paddingVertical: 6,
    backgroundColor: "#FFFFFF",
  },
  tierPillActive: {
    backgroundColor: SARAI_COLORS.canvasDark,
    borderColor: SARAI_COLORS.canvasDark,
  },
  tierText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 10,
    color: SARAI_COLORS.inkPrimary,
  },
  tierTextActive: { color: "#FFFFFF" },
  ratePair: { flexDirection: "row", gap: 8, marginBottom: 10 },
  miniLbl: {
    fontFamily: "JetBrainsMono_600SemiBold",
    fontSize: 9,
    color: SARAI_COLORS.inkSecondary,
    marginBottom: 3,
  },
  addSubmitBtn: {
    backgroundColor: SARAI_COLORS.canvasDark,
    paddingVertical: 11,
    alignItems: "center",
  },
  colHeaders: { flexDirection: "row", gap: 8, marginBottom: 8 },
  colHdr: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 9,
    letterSpacing: 1.2,
    color: SARAI_COLORS.inkSecondary,
  },
  roomCard: {
    borderWidth: 1,
    borderColor: SARAI_COLORS.dividerLight,
    backgroundColor: "#FFFFFF",
    padding: 10,
    marginBottom: 10,
    overflow: "hidden",
  },
  roomCardBlocked: {
    borderColor: "#D97706",
    backgroundColor: "#FFFBEB",
  },
  row: { flexDirection: "row", gap: 8, width: "100%" },
  input: {
    borderWidth: 1,
    borderColor: SARAI_COLORS.dividerLight,
    backgroundColor: "#FFFFFF",
    paddingHorizontal: 8,
    paddingVertical: 9,
    minWidth: 0,
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 13,
    color: SARAI_COLORS.inkPrimary,
    borderRadius: SARAI_RADIUS.none,
    fontVariant: ["tabular-nums"],
  },
  roomActions: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginTop: 8,
    gap: 8,
    flexWrap: "wrap",
  },
  tierMeta: {
    fontFamily: "JetBrainsMono_600SemiBold",
    fontSize: 9,
    letterSpacing: 0.8,
    color: SARAI_COLORS.inkSecondary,
  },
  actionBtns: { flexDirection: "row", gap: 6 },
  dnbBtn: {
    borderWidth: 1,
    borderColor: SARAI_COLORS.inkPrimary,
    paddingHorizontal: 9,
    paddingVertical: 6,
    backgroundColor: "#FFFFFF",
  },
  dnbBtnActive: {
    backgroundColor: "#92400E",
    borderColor: "#92400E",
  },
  dnbBtnText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 9,
    color: SARAI_COLORS.inkPrimary,
  },
  dnbBtnTextActive: { color: "#FFFFFF" },
  removeBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    borderWidth: 1,
    borderColor: "#FCA5A5",
    backgroundColor: "#FEF2F2",
    paddingHorizontal: 8,
    paddingVertical: 6,
  },
  removeBtnText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 9,
    color: SARAI_COLORS.crimsonBg,
  },
  btnDisabled: { opacity: 0.45 },
  msg: {
    fontFamily: "JetBrainsMono_600SemiBold",
    fontSize: 11,
    color: SARAI_COLORS.emeraldAccent,
    marginVertical: 8,
  },
  errorText: {
    fontFamily: "JetBrainsMono_600SemiBold",
    fontSize: 11,
    color: SARAI_COLORS.crimsonBg,
    marginVertical: 8,
  },
  saveBtn: {
    marginTop: 12,
    backgroundColor: SARAI_COLORS.canvasDark,
    paddingVertical: 14,
    alignItems: "center",
    borderRadius: SARAI_RADIUS.none,
  },
  saveBtnText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 11,
    color: "#FFFFFF",
    letterSpacing: 0.8,
  },
});
