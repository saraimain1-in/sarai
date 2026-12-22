import { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import * as Clipboard from "expo-clipboard";
import { useLocalSearchParams, useRouter } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";
import { ArrowLeft, Copy, Printer } from "lucide-react-native";
import { SARAI_COLORS, SARAI_RADIUS } from "@sarai/shared";
import { useAppContext } from "../../../lib/app-context";
import { buildRoomQrUrl, type QrStickerRoom } from "../../../lib/qr-pdf";
import { printWallQrPdf } from "../../../lib/qr-print-service";
import { supabase } from "../../../lib/supabase";

export default function QrPrintScreen() {
  const router = useRouter();
  const { from } = useLocalSearchParams<{ from?: string }>();
  const { activeHotelId, activeHotel } = useAppContext();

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

  const [rooms, setRooms] = useState<QrStickerRoom[]>([]);
  const [wifiSsid, setWifiSsid] = useState<string | null>(null);
  const [printing, setPrinting] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!activeHotelId) return;
    const { data: hotel } = await supabase
      .from("hotels")
      .select("wifi_ssid")
      .eq("id", activeHotelId)
      .maybeSingle();
    setWifiSsid(hotel?.wifi_ssid ?? null);

    const { data: qrRows } = await supabase
      .from("qr_shortlinks")
      .select("short_code, room_id, rooms(label, grid_order)")
      .eq("hotel_id", activeHotelId);

    const mapped: QrStickerRoom[] = (qrRows ?? []).map((row) => {
      const rm = row.rooms as unknown as { label: string; grid_order: number } | null;
      return {
        id: row.room_id,
        label: rm?.label ?? row.short_code,
        shortCode: row.short_code,
      };
    });
    mapped.sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true }));
    setRooms(mapped);
  }, [activeHotelId]);

  useEffect(() => {
    void load();
  }, [load]);

  const handlePrintPdf = async () => {
    if (rooms.length === 0) return;
    setPrinting(true);
    setMsg(null);
    try {
      const res = await printWallQrPdf({
        hotelName: activeHotel?.hotel_name ?? "Sarai Hotel",
        wifiSsid,
        rooms,
      });
      setMsg(
        res.mode === "web_print"
          ? "Opened A4 print sheet — choose 'Save as PDF'."
          : "Generated A4 PDF sticker sheet for sharing/printing.",
      );
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Could not generate PDF");
    } finally {
      setPrinting(false);
    }
  };

  return (
    <SafeAreaView style={styles.safeArea} edges={["top", "left", "right"]}>
      <View style={styles.darkStage}>
        <Pressable onPress={handleBack} style={styles.backBtn}>
          <ArrowLeft size={18} color="#FFFFFF" />
        </Pressable>
        <Text style={styles.eyebrow}>VECTOR SVG · 4 STICKERS / A4 PAGE</Text>
        <Text style={styles.title}>Print Wall QR Stickers</Text>
        <Pressable
          disabled={printing || rooms.length === 0}
          onPress={() => void handlePrintPdf()}
          style={[styles.printBtn, (printing || rooms.length === 0) && { opacity: 0.6 }]}
        >
          {printing ? (
            <ActivityIndicator color="#0D0D0D" size="small" />
          ) : (
            <Printer size={15} color="#0D0D0D" />
          )}
          <Text style={styles.printBtnText}>
            PRINT / SAVE A4 PDF ({rooms.length} ROOMS)
          </Text>
        </Pressable>
      </View>

      <ScrollView style={styles.lightSheet} contentContainerStyle={{ padding: 16, paddingBottom: 32 }}>
        {msg ? <Text style={styles.msg}>{msg}</Text> : null}

        {rooms.map((room) => {
          const url = buildRoomQrUrl(room.shortCode);
          return (
            <View key={room.id} style={styles.card}>
              <View style={{ flex: 1 }}>
                <Text style={styles.roomLabel}>ROOM {room.label}</Text>
                <Text style={styles.url} numberOfLines={1}>
                  {url}
                </Text>
              </View>
              <Pressable
                onPress={async () => {
                  await Clipboard.setStringAsync(url);
                  setMsg(`Copied ${room.label} QR URL.`);
                }}
                style={styles.copyBtn}
              >
                <Copy size={13} color="#FFFFFF" />
              </Pressable>
            </View>
          );
        })}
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
    marginBottom: 16,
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
    marginBottom: 14,
  },
  printBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    backgroundColor: "#FFFFFF",
    paddingVertical: 13,
    borderRadius: SARAI_RADIUS.none,
  },
  printBtnText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 11,
    color: SARAI_COLORS.inkPrimary,
  },
  lightSheet: { flex: 1, backgroundColor: "#FFFFFF" },
  msg: {
    fontFamily: "JetBrainsMono_600SemiBold",
    fontSize: 11,
    color: SARAI_COLORS.emeraldAccent,
    marginBottom: 12,
  },
  card: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    borderWidth: 1,
    borderColor: SARAI_COLORS.dividerLight,
    padding: 12,
    marginBottom: 8,
    borderRadius: SARAI_RADIUS.none,
  },
  roomLabel: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 13,
    color: SARAI_COLORS.inkPrimary,
    marginBottom: 2,
  },
  url: {
    fontFamily: "JetBrainsMono_400Regular",
    fontSize: 10,
    color: SARAI_COLORS.inkSecondary,
  },
  copyBtn: {
    backgroundColor: SARAI_COLORS.canvasDark,
    padding: 10,
    borderRadius: SARAI_RADIUS.none,
  },
});
