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
import { SafeAreaView } from "react-native-safe-area-context";
import { X } from "lucide-react-native";
import {
  SARAI_COLORS,
  SARAI_V2_COLORS,
  SARAI_V2_RADIUS,
  roomOperationalDetailSchema,
  type AvailableRoomOption,
  type Json,
} from "@sarai/shared";
import { useI18n } from "../lib/i18n";
import { supabase } from "../lib/supabase";

export interface AddRoomsToGroupModalProps {
  visible: boolean;
  hotelId: string | null;
  stayId: string | null;
  roomId: string | null;
  roomLabel: string;
  guestName: string;
  availableRooms?: AvailableRoomOption[];
  activeSeason?: "off_season" | "peak_season";
  onClose: () => void;
  onAdded: () => Promise<void> | void;
}

export function AddRoomsToGroupModal({
  visible,
  hotelId,
  stayId,
  roomId,
  roomLabel,
  guestName,
  availableRooms: propRooms,
  activeSeason: propSeason,
  onClose,
  onAdded,
}: AddRoomsToGroupModalProps) {
  const { t } = useI18n();

  const [rooms, setRooms] = useState<AvailableRoomOption[]>([]);
  const [season, setSeason] = useState<"off_season" | "peak_season">("off_season");
  const [loading, setLoading] = useState(false);
  const [selected, setSelected] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!visible) return;
    setSelected({});
    setError(null);

    if (propRooms && propSeason) {
      setRooms(propRooms.filter((r) => r.id !== roomId));
      setSeason(propSeason);
      return;
    }

    if (!hotelId || !roomId) return;
    let active = true;
    setLoading(true);
    void (async () => {
      try {
        const { data, error: rpcErr } = await supabase.rpc("get_room_operational_detail", {
          p_hotel_id: hotelId,
          p_room_id: roomId,
        });
        if (rpcErr || !data) throw new Error(rpcErr?.message ?? "Failed to load rooms.");
        const parsed = roomOperationalDetailSchema.parse(data);
        if (!active) return;
        setRooms((parsed.available_rooms ?? []).filter((r) => r.id !== roomId));
        setSeason(parsed.active_season);
      } catch (err) {
        if (!active) return;
        setError(err instanceof Error ? err.message : "Could not load available rooms.");
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [hotelId, propRooms, propSeason, roomId, visible]);

  const getFloor = (r: AvailableRoomOption) =>
    season === "peak_season" ? r.floor_rate_peak_season : r.floor_rate_off_season;

  const toggleRoom = (r: AvailableRoomOption) => {
    setSelected((prev) => {
      const next = { ...prev };
      if (next[r.id] !== undefined) {
        delete next[r.id];
      } else {
        const fl = getFloor(r);
        next[r.id] = String(fl > 0 ? fl : 2000);
      }
      return next;
    });
  };

  const selectedEntries = Object.entries(selected);

  const handleSubmit = async () => {
    if (!hotelId || !stayId || selectedEntries.length === 0) return;
    setError(null);
    const payload: Array<{ room_id: string; nightly_tariff: number }> = [];
    for (const [rid, raw] of selectedEntries) {
      const val = Number.parseFloat(raw);
      if (!Number.isFinite(val) || val < 0) {
        const rm = rooms.find((r) => r.id === rid);
        setError(`Enter a valid nightly rate for Room ${rm?.label ?? ""}.`);
        return;
      }
      payload.push({ room_id: rid, nightly_tariff: val });
    }

    setSubmitting(true);
    try {
      const { error: rpcErr } = await supabase.rpc("add_rooms_to_stay_group", {
        p_hotel_id: hotelId,
        p_stay_id: stayId,
        p_rooms: payload as unknown as Json,
      });
      if (rpcErr) throw new Error(rpcErr.message);
      await onAdded();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not add room(s) to group.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <SafeAreaView style={styles.safe} edges={["top", "bottom"]}>
        <View style={styles.header}>
          <View style={{ flex: 1 }}>
            <Text style={styles.eyebrow}>{t("m6.addRoomModalEyebrow")}</Text>
            <Text style={styles.title}>
              {t("m6.addRoomModalTitle", { name: guestName })}
            </Text>
            <Text style={styles.headerSub}>RM {roomLabel}</Text>
          </View>
          <Pressable onPress={onClose} style={styles.closeBtn}>
            <X size={18} color={SARAI_V2_COLORS.inkPrimary} />
          </Pressable>
        </View>

        <ScrollView style={styles.body} contentContainerStyle={{ padding: 16, paddingBottom: 32 }}>
          <Text style={styles.subNote}>{t("m6.addRoomModalSub")}</Text>

          {loading ? (
            <ActivityIndicator color={SARAI_COLORS.inkPrimary} style={{ marginVertical: 20 }} />
          ) : rooms.length === 0 ? (
            <View style={styles.emptyBox}>
              <Text style={styles.emptyText}>{t("m6.noVacantRooms")}</Text>
            </View>
          ) : (
            <View style={styles.grid}>
              {rooms.map((r) => {
                const isPicked = selected[r.id] !== undefined;
                const fl = getFloor(r);
                return (
                  <Pressable
                    key={r.id}
                    onPress={() => toggleRoom(r)}
                    style={[styles.roomCard, isPicked && styles.roomCardActive]}
                  >
                    <Text style={[styles.roomLabel, isPicked && styles.roomLabelActive]}>
                      RM {r.label}
                    </Text>
                    <Text style={[styles.roomMeta, isPicked && styles.roomMetaActive]}>
                      {r.tier.toUpperCase()} · {r.status.toUpperCase()}
                    </Text>
                    {fl > 0 ? (
                      <Text style={[styles.roomMeta, isPicked && styles.roomMetaActive]}>
                        MIN ₹{fl}
                      </Text>
                    ) : null}
                  </Pressable>
                );
              })}
            </View>
          )}

          {selectedEntries.length > 0 ? (
            <View style={{ marginTop: 16, gap: 10 }}>
              <Text style={styles.sectionLabel}>{t("m6.roomsSection")}</Text>
              {selectedEntries.map(([rid, valStr]) => {
                const rm = rooms.find((r) => r.id === rid);
                return (
                  <View key={rid} style={styles.rateCard}>
                    <View style={styles.rateTop}>
                      <Text style={styles.rateTitle}>RM {rm?.label ?? ""}</Text>
                      <Pressable
                        onPress={() =>
                          setSelected((prev) => {
                            const next = { ...prev };
                            delete next[rid];
                            return next;
                          })
                        }
                      >
                        <Text style={styles.removeText}>{t("m6.removeRoom")}</Text>
                      </Pressable>
                    </View>
                    <Text style={styles.k}>
                      {t("m6.roomTariffLabel", { room: rm?.label ?? "" })}
                    </Text>
                    <TextInput
                      value={valStr}
                      onChangeText={(txt) =>
                        setSelected((prev) => ({ ...prev, [rid]: txt }))
                      }
                      keyboardType="numeric"
                      style={styles.input}
                    />
                  </View>
                );
              })}
            </View>
          ) : null}

          {error ? <Text style={styles.err}>{error}</Text> : null}

          <Pressable
            disabled={submitting || selectedEntries.length === 0}
            onPress={() => void handleSubmit()}
            style={[
              styles.submitBtn,
              (submitting || selectedEntries.length === 0) && { opacity: 0.45 },
            ]}
          >
            {submitting ? (
              <ActivityIndicator color="#FFFFFF" size="small" />
            ) : (
              <Text style={styles.submitText}>
                {t("m6.addRoomsSubmit", { count: selectedEntries.length })}
              </Text>
            )}
          </Pressable>
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: SARAI_V2_COLORS.canvas },
  header: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 16,
    paddingVertical: 14,
    backgroundColor: SARAI_V2_COLORS.surface,
    borderBottomWidth: 1,
    borderBottomColor: SARAI_V2_COLORS.borderSubtle,
  },
  eyebrow: {
    fontFamily: "PlusJakartaSans_700Bold",
    fontSize: 10,
    color: SARAI_V2_COLORS.brandPrimary,
    marginBottom: 2,
  },
  title: {
    fontFamily: "PlusJakartaSans_800ExtraBold",
    fontSize: 18,
    color: SARAI_V2_COLORS.inkPrimary,
  },
  headerSub: {
    fontFamily: "PlusJakartaSans_500Medium",
    fontSize: 11.5,
    color: SARAI_V2_COLORS.inkSecondary,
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
  body: { flex: 1, backgroundColor: SARAI_V2_COLORS.canvas },
  subNote: {
    fontFamily: "PlusJakartaSans_500Medium",
    fontSize: 12,
    color: SARAI_V2_COLORS.amber,
    backgroundColor: SARAI_V2_COLORS.amberSoft,
    borderRadius: SARAI_V2_RADIUS.md,
    borderWidth: 1,
    borderColor: "#FDE68A",
    padding: 10,
    marginBottom: 14,
  },
  emptyBox: {
    borderWidth: 1,
    borderColor: SARAI_V2_COLORS.borderSubtle,
    borderRadius: SARAI_V2_RADIUS.lg,
    backgroundColor: SARAI_V2_COLORS.surface,
    padding: 16,
    alignItems: "center",
  },
  emptyText: {
    fontFamily: "PlusJakartaSans_500Medium",
    fontSize: 12.5,
    color: SARAI_V2_COLORS.inkSecondary,
    textAlign: "center",
  },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  roomCard: {
    width: "48%",
    borderWidth: 1,
    borderColor: SARAI_V2_COLORS.borderSubtle,
    backgroundColor: SARAI_V2_COLORS.surface,
    padding: 12,
    borderRadius: SARAI_V2_RADIUS.lg,
  },
  roomCardActive: {
    backgroundColor: SARAI_V2_COLORS.brandPrimary,
    borderColor: SARAI_V2_COLORS.brandPrimary,
  },
  roomLabel: {
    fontFamily: "PlusJakartaSans_800ExtraBold",
    fontSize: 14,
    color: SARAI_V2_COLORS.inkPrimary,
    marginBottom: 2,
  },
  roomLabelActive: { color: "#FFFFFF" },
  roomMeta: {
    fontFamily: "PlusJakartaSans_500Medium",
    fontSize: 11,
    color: SARAI_V2_COLORS.inkSecondary,
  },
  roomMetaActive: { color: "rgba(255,255,255,0.85)" },
  sectionLabel: {
    fontFamily: "PlusJakartaSans_700Bold",
    fontSize: 11.5,
    color: SARAI_V2_COLORS.inkPrimary,
  },
  rateCard: {
    borderWidth: 1,
    borderColor: SARAI_V2_COLORS.borderSubtle,
    borderRadius: SARAI_V2_RADIUS.lg,
    backgroundColor: SARAI_V2_COLORS.surface,
    padding: 12,
    gap: 4,
  },
  rateTop: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  rateTitle: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 11,
    color: SARAI_COLORS.inkPrimary,
  },
  removeText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 9,
    color: SARAI_COLORS.crimsonAccent,
  },
  k: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 8.5,
    letterSpacing: 1,
    color: SARAI_COLORS.inkSecondary,
  },
  input: {
    borderWidth: 1,
    borderColor: SARAI_V2_COLORS.borderSubtle,
    backgroundColor: SARAI_V2_COLORS.subtle,
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontFamily: "JetBrainsMono_600SemiBold",
    fontSize: 13,
    color: SARAI_V2_COLORS.inkPrimary,
    borderRadius: SARAI_V2_RADIUS.md,
  },
  floorWarn: {
    fontFamily: "JetBrainsMono_600SemiBold",
    fontSize: 10,
    color: SARAI_COLORS.crimsonAccent,
  },
  err: {
    fontFamily: "PlusJakartaSans_600SemiBold",
    fontSize: 12,
    color: SARAI_COLORS.crimsonAccent,
    marginTop: 12,
  },
  submitBtn: {
    backgroundColor: SARAI_V2_COLORS.brandPrimary,
    borderRadius: SARAI_V2_RADIUS.md,
    paddingVertical: 14,
    alignItems: "center",
    marginTop: 18,
  },
  submitText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 11,
    letterSpacing: 1.2,
    color: "#FFFFFF",
  },
});
