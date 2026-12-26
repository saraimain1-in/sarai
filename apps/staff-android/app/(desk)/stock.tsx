import { useCallback, useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { useRouter } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";
import { BellRing } from "lucide-react-native";
import { SARAI_COLORS } from "@sarai/shared";
import { KitchenMenuBoard } from "../../components/KitchenMenuBoard";
import { useAppContext } from "../../lib/app-context";
import { useI18n } from "../../lib/i18n";
import { supabase } from "../../lib/supabase";

interface DeskRoomRow {
  id: string;
  label: string;
  originalLabel: string;
}

export default function FrontDeskStockScreen() {
  const router = useRouter();
  const { activeStaff } = useAppContext();
  const { t } = useI18n();
  const hotelId = activeStaff?.hotel_id ?? null;

  const [tab, setTab] = useState<"kitchen" | "room_service">("kitchen");
  const [rooms, setRooms] = useState<DeskRoomRow[]>([]);
  const [msg, setMsg] = useState<string | null>(null);

  const loadRooms = useCallback(async () => {
    if (!hotelId) return;
    const { data } = await supabase
      .from("rooms")
      .select("id, label")
      .eq("hotel_id", hotelId)
      .order("grid_order", { ascending: true });
    setRooms(
      (data ?? []).map((r) => ({
        id: r.id,
        label: r.label,
        originalLabel: r.label,
      })),
    );
  }, [hotelId]);

  useEffect(() => {
    if (tab === "room_service") void loadRooms();
  }, [loadRooms, tab]);

  const handleRenameRoom = async (r: DeskRoomRow) => {
    if (!hotelId || !r.label.trim() || r.label.trim() === r.originalLabel) return;
    const { error } = await supabase.rpc("rename_room_label", {
      p_hotel_id: hotelId,
      p_room_id: r.id,
      p_new_label: r.label.trim(),
    });
    setMsg(error ? error.message : `Renamed ${r.originalLabel} → ${r.label.trim()} (logged).`);
    await loadRooms();
  };

  return (
    <SafeAreaView style={styles.safeArea} edges={["top", "left", "right"]}>
      <View style={styles.darkHeader}>
        <Text style={styles.eyebrow}>{t("desk.stockEyebrow")}</Text>
        <Text style={styles.title}>{t("desk.stockTitle")}</Text>
        <View style={styles.tabRow}>
          <Pressable
            onPress={() => setTab("kitchen")}
            style={[styles.modeTab, tab === "kitchen" && styles.modeTabActive]}
          >
            <Text style={[styles.modeTabText, tab === "kitchen" && styles.modeTabTextActive]}>
              KITCHEN
            </Text>
          </Pressable>
          <Pressable
            onPress={() => setTab("room_service")}
            style={[styles.modeTab, tab === "room_service" && styles.modeTabActive]}
          >
            <Text style={[styles.modeTabText, tab === "room_service" && styles.modeTabTextActive]}>
              ROOM
            </Text>
          </Pressable>
        </View>
      </View>

      {tab === "kitchen" ? (
        hotelId ? (
          <KitchenMenuBoard
            hotelId={hotelId}
            role="front_desk"
            departmentFilter="kitchen"
            compactHeader
          />
        ) : null
      ) : hotelId ? (
        <KitchenMenuBoard
          hotelId={hotelId}
          role="front_desk"
          departmentFilter="room_service"
          compactHeader
          footerExtra={
            <View style={styles.roomLabelsSection}>
              <Text style={styles.roomLabelsEyebrow}>
                {t("desk.stockTabRooms", { count: rooms.length })}
              </Text>
              {msg ? <Text style={styles.msg}>{msg}</Text> : null}
              {rooms.map((r) => {
                const changed = r.label.trim() !== r.originalLabel && r.label.trim().length > 0;
                return (
                  <View key={r.id} style={styles.roomRow}>
                    <Text style={styles.roomOrig}>{r.originalLabel}</Text>
                    <TextInput
                      style={styles.roomInput}
                      value={r.label}
                      onChangeText={(val) =>
                        setRooms((prev) =>
                          prev.map((x) => (x.id === r.id ? { ...x, label: val } : x)),
                        )
                      }
                    />
                    {changed ? (
                      <Pressable onPress={() => void handleRenameRoom(r)} style={styles.saveBtn}>
                        <Text style={styles.saveBtnText}>SAVE</Text>
                      </Pressable>
                    ) : null}
                  </View>
                );
              })}

              <Pressable
                onPress={() => router.push("/hardware-spike")}
                style={styles.checkPhoneBtn}
              >
                <BellRing size={14} color="#0D0D0D" />
                <Text style={styles.checkPhoneText}>CHECK PHONE ALARM & BATTERY SETUP</Text>
              </Pressable>
            </View>
          }
        />
      ) : null}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: SARAI_COLORS.canvasDark },
  darkHeader: { paddingHorizontal: 16, paddingTop: 14, paddingBottom: 10 },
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
  tabRow: { flexDirection: "row", gap: 8 },
  modeTab: { flex: 1, borderWidth: 1, borderColor: "#27272A", paddingVertical: 8, alignItems: "center" },
  modeTabActive: { backgroundColor: "#FFFFFF", borderColor: "#FFFFFF" },
  modeTabText: { fontFamily: "JetBrainsMono_700Bold", fontSize: 10, color: "#A1A1AA" },
  modeTabTextActive: { color: "#0A0A0A" },
  lightSheet: { flex: 1, backgroundColor: "#FFFFFF" },
  roomLabelsSection: { marginTop: 18, paddingTop: 16, borderTopWidth: 2, borderTopColor: "#0A0A0A" },
  roomLabelsEyebrow: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 10,
    letterSpacing: 1.2,
    color: "#52525B",
    marginBottom: 8,
  },
  msg: { marginBottom: 10, padding: 8, backgroundColor: "#DCFCE7", borderWidth: 1, borderColor: "#86EFAC", fontFamily: "PlusJakartaSans_600SemiBold", fontSize: 12, color: "#166534" },
  roomRow: { flexDirection: "row", alignItems: "center", gap: 8, borderBottomWidth: 1, borderBottomColor: "#E4E4E7", paddingVertical: 10 },
  roomOrig: { width: 52, fontFamily: "JetBrainsMono_700Bold", fontSize: 12, color: "#71717A" },
  roomInput: { flex: 1, borderWidth: 1, borderColor: "#0A0A0A", height: 38, paddingHorizontal: 10, fontFamily: "JetBrainsMono_600SemiBold", fontSize: 13, color: "#0D0D0D" },
  saveBtn: { backgroundColor: "#0A0A0A", paddingHorizontal: 12, height: 38, justifyContent: "center" },
  saveBtnText: { fontFamily: "JetBrainsMono_700Bold", fontSize: 10, color: "#FFFFFF" },
  checkPhoneBtn: { marginTop: 18, borderWidth: 1, borderColor: "#0A0A0A", paddingVertical: 12, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8 },
  checkPhoneText: { fontFamily: "JetBrainsMono_700Bold", fontSize: 10, color: "#0D0D0D" },
});
