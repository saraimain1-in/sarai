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
import { ArrowLeft } from "lucide-react-native";
import { SARAI_COLORS, SARAI_RADIUS } from "@sarai/shared";
import { useAppContext } from "../../../lib/app-context";
import { supabase } from "../../../lib/supabase";

interface EditableRoom {
  id: string;
  label: string;
  originalLabel: string;
  tier: string;
  grid_order: number;
  floor_rate_off_season: string;
  floor_rate_peak_season: string;
}

export default function RoomsRatesScreen() {
  const router = useRouter();
  const { from } = useLocalSearchParams<{ from?: string }>();
  const { activeHotelId } = useAppContext();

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

  const loadRooms = useCallback(async () => {
    if (!activeHotelId) return;
    const { data } = await supabase
      .from("rooms")
      .select("id, label, tier, grid_order, floor_rate_off_season, floor_rate_peak_season")
      .eq("hotel_id", activeHotelId)
      .order("grid_order", { ascending: true });
    setRooms(
      (data ?? []).map((r) => ({
        id: r.id,
        label: r.label,
        originalLabel: r.label,
        tier: r.tier,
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

    // Rename any modified labels through audited rename_room_label (preserves short_code)
    for (const r of rooms) {
      if (r.label.trim() && r.label.trim() !== r.originalLabel) {
        await supabase.rpc("rename_room_label", {
          p_hotel_id: activeHotelId,
          p_room_id: r.id,
          p_new_label: r.label.trim(),
        });
      }
    }

    const { error } = await supabase.rpc("update_room_floor_rates_and_order", {
      p_hotel_id: activeHotelId,
      p_rooms: rooms.map((r, idx) => ({
        id: r.id,
        tier: r.tier,
        grid_order: idx,
        floor_rate_off_season: Math.max(0, Number(r.floor_rate_off_season) || 0),
        floor_rate_peak_season: Math.max(0, Number(r.floor_rate_peak_season) || 0),
      })),
    });

    setMsg(error ? error.message : "Room labels & seasonal floor rates saved.");
    await loadRooms();
  };

  return (
    <SafeAreaView style={styles.safeArea} edges={["top", "left", "right"]}>
      <View style={styles.darkStage}>
        <Pressable onPress={handleBack} style={styles.backBtn}>
          <ArrowLeft size={18} color="#FFFFFF" />
        </Pressable>
        <Text style={styles.eyebrow}>IMMUTABLE QR · AUDITED RENAMES</Text>
        <Text style={styles.title}>Rooms &amp; Floor Rates</Text>
      </View>

      <ScrollView style={styles.lightSheet} contentContainerStyle={{ padding: 16, paddingBottom: 32 }}>
        <View style={styles.colHeaders}>
          <Text style={[styles.colHdr, { width: 70 }]}>LABEL</Text>
          <Text style={[styles.colHdr, { flex: 1 }]}>OFF (₹)</Text>
          <Text style={[styles.colHdr, { flex: 1 }]}>PEAK (₹)</Text>
        </View>

        {rooms.map((r) => (
          <View key={r.id} style={styles.row}>
            <TextInput
              style={[styles.input, { width: 70 }]}
              value={r.label}
              onChangeText={(val) =>
                setRooms((prev) =>
                  prev.map((x) => (x.id === r.id ? { ...x, label: val } : x)),
                )
              }
            />
            <TextInput
              style={[styles.input, { flex: 1 }]}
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
              style={[styles.input, { flex: 1 }]}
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
        ))}

        {msg ? <Text style={styles.msg}>{msg}</Text> : null}

        <Pressable onPress={() => void handleSave()} style={styles.saveBtn}>
          <Text style={styles.saveBtnText}>SAVE ROOMS &amp; FLOOR RATES</Text>
        </Pressable>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: SARAI_COLORS.canvasDark },
  darkStage: { paddingHorizontal: 20, paddingTop: 12, paddingBottom: 20 },
  backBtn: {
    width: 36,
    height: 36,
    borderWidth: 1,
    borderColor: SARAI_COLORS.hairlineDark,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 18,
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
  },
  lightSheet: { flex: 1, backgroundColor: "#FFFFFF" },
  colHeaders: { flexDirection: "row", gap: 8, marginBottom: 8 },
  colHdr: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 9,
    letterSpacing: 1.2,
    color: SARAI_COLORS.inkSecondary,
  },
  row: { flexDirection: "row", gap: 8, marginBottom: 8 },
  input: {
    borderWidth: 1,
    borderColor: SARAI_COLORS.dividerLight,
    paddingHorizontal: 10,
    paddingVertical: 10,
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 13,
    color: SARAI_COLORS.inkPrimary,
    borderRadius: SARAI_RADIUS.none,
    fontVariant: ["tabular-nums"],
  },
  msg: {
    fontFamily: "JetBrainsMono_600SemiBold",
    fontSize: 11,
    color: SARAI_COLORS.emeraldAccent,
    marginVertical: 10,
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
