import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import * as Clipboard from "expo-clipboard";
import { useLocalSearchParams, useRouter } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";
import Svg, { Path } from "react-native-svg";
import { ArrowLeft, Copy, MessageCircle, Printer } from "lucide-react-native";
import { SARAI_COLORS, SARAI_RADIUS } from "@sarai/shared";
import { InfoTipButton } from "../../../components/InfoTipButton";
import { useAppContext } from "../../../lib/app-context";
import { useI18n } from "../../../lib/i18n";
import {
  buildHotelCheckinQrUrl,
  buildHotelCheckinShareUrl,
  buildQrSvgPathData,
  buildRoomQrUrl,
  type QrStickerRoom,
} from "../../../lib/qr-pdf";
import {
  printHotelCheckinPosterPdf,
  printWallQrPdf,
} from "../../../lib/qr-print-service";
import { supabase } from "../../../lib/supabase";

export default function QrPrintScreen() {
  const router = useRouter();
  const { from } = useLocalSearchParams<{ from?: string }>();
  const { activeHotelId, activeHotel } = useAppContext();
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

  const [rooms, setRooms] = useState<QrStickerRoom[]>([]);
  const [wifiSsid, setWifiSsid] = useState<string | null>(null);
  const [checkinShortCode, setCheckinShortCode] = useState<string | null>(null);
  const [receptionPhone, setReceptionPhone] = useState<string | null>(null);
  const [city, setCity] = useState<string | null>(null);
  const [printing, setPrinting] = useState(false);
  const [printingPoster, setPrintingPoster] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!activeHotelId) return;
    const { data: hotel } = await supabase
      .from("hotels")
      .select("wifi_ssid, checkin_short_code, reception_phone, city")
      .eq("id", activeHotelId)
      .maybeSingle();
    setWifiSsid(hotel?.wifi_ssid ?? null);
    setCheckinShortCode(hotel?.checkin_short_code ?? null);
    setReceptionPhone(hotel?.reception_phone ?? null);
    setCity(hotel?.city ?? null);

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

  const checkinShareUrl = useMemo(
    () => (checkinShortCode ? buildHotelCheckinShareUrl(checkinShortCode) : ""),
    [checkinShortCode],
  );
  const checkinPermUrl = useMemo(
    () => (checkinShortCode ? buildHotelCheckinQrUrl(checkinShortCode) : ""),
    [checkinShortCode],
  );
  const checkinQrData = useMemo(
    () => (checkinShareUrl ? buildQrSvgPathData(checkinShareUrl) : null),
    [checkinShareUrl],
  );

  const handlePrintPoster = async () => {
    if (!checkinShortCode) return;
    setPrintingPoster(true);
    setMsg(null);
    try {
      const res = await printHotelCheckinPosterPdf({
        hotelName: activeHotel?.hotel_name ?? "Sarai Hotel",
        city,
        checkinShortCode,
        receptionPhone,
      });
      setMsg(
        res.mode === "web_print"
          ? "Opened A4 Self Check-in poster — choose 'Save as PDF'."
          : "Generated A4 Reception Counter QR poster.",
      );
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Could not generate poster");
    } finally {
      setPrintingPoster(false);
    }
  };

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
        <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 16 }}>
          <Pressable onPress={handleBack} style={[styles.backBtn, { marginBottom: 0 }]}>
            <ArrowLeft size={18} color="#FFFFFF" />
          </Pressable>
          <InfoTipButton
            title={t("info.qrTitle")}
            body={t("info.qrBody")}
            variant="dark"
          />
        </View>
        <Text style={styles.eyebrow}>{t("qrPrint.eyebrow")}</Text>
        <Text style={styles.title}>{t("qrPrint.title")}</Text>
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
            {t("qrPrint.printAllBtn", { count: rooms.length })}
          </Text>
        </Pressable>
      </View>

      <ScrollView style={styles.lightSheet} contentContainerStyle={{ padding: 16, paddingBottom: 32 }}>
        {msg ? <Text style={styles.msg}>{msg}</Text> : null}

        {checkinShortCode ? (
          <View style={styles.posterCard}>
            <Text style={styles.posterEyebrow}>{t("qrPrint.posterEyebrow")}</Text>
            <Text style={styles.posterTitle}>{t("qrPrint.posterTitle")}</Text>
            <Text style={styles.posterSub}>{t("qrPrint.posterSub")}</Text>
            <View style={styles.posterRow}>
              {checkinQrData ? (
                <View style={styles.posterQrWrap}>
                  <Svg
                    width={96}
                    height={96}
                    viewBox={`0 0 ${checkinQrData.size} ${checkinQrData.size}`}
                  >
                    <Path d={checkinQrData.path} fill="#0A0A0A" />
                  </Svg>
                </View>
              ) : null}
              <View style={{ flex: 1, gap: 6 }}>
                <Text style={styles.url} numberOfLines={2}>
                  {checkinShareUrl}
                </Text>
                {checkinPermUrl !== checkinShareUrl ? (
                  <Text style={styles.permUrl} numberOfLines={1}>
                    Sticker: {checkinPermUrl}
                  </Text>
                ) : null}
                <View style={styles.posterMiniRow}>
                  <Pressable
                    onPress={async () => {
                      await Clipboard.setStringAsync(checkinShareUrl);
                      setMsg("Copied Hotel Self Check-in URL.");
                    }}
                    style={styles.miniBtn}
                  >
                    <Copy size={12} color={SARAI_COLORS.inkPrimary} />
                    <Text style={styles.miniBtnText}>COPY</Text>
                  </Pressable>
                  <Pressable
                    onPress={() => {
                      const text = `Welcome to ${activeHotel?.hotel_name ?? "our hotel"}! Complete your self check-in here: ${checkinShareUrl}`;
                      void Linking.openURL(`https://wa.me/?text=${encodeURIComponent(text)}`);
                    }}
                    style={styles.miniBtn}
                  >
                    <MessageCircle size={12} color={SARAI_COLORS.emeraldAccent} />
                    <Text style={styles.miniBtnText}>WHATSAPP</Text>
                  </Pressable>
                </View>
              </View>
            </View>
            <Pressable
              disabled={printingPoster}
              onPress={() => void handlePrintPoster()}
              style={[styles.posterPrintBtn, printingPoster && { opacity: 0.6 }]}
            >
              {printingPoster ? (
                <ActivityIndicator color="#FFFFFF" size="small" />
              ) : (
                <Printer size={13} color="#FFFFFF" />
              )}
              <Text style={styles.posterPrintBtnText}>{t("qrPrint.printPosterBtn")}</Text>
            </Pressable>
          </View>
        ) : null}

        <Text style={styles.sectionLabel}>{t("qrPrint.roomSection", { count: rooms.length })}</Text>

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
  posterCard: {
    borderWidth: 2,
    borderColor: SARAI_COLORS.canvasDark,
    padding: 14,
    marginBottom: 18,
    backgroundColor: "#FAFAFA",
  },
  posterEyebrow: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 9,
    letterSpacing: 1.4,
    color: SARAI_COLORS.amberAccent,
    marginBottom: 3,
  },
  posterTitle: {
    fontFamily: "PlusJakartaSans_800ExtraBold",
    fontSize: 16,
    color: SARAI_COLORS.inkPrimary,
    marginBottom: 4,
  },
  posterSub: {
    fontFamily: "PlusJakartaSans_400Regular",
    fontSize: 11,
    lineHeight: 16,
    color: SARAI_COLORS.inkSecondary,
    marginBottom: 12,
  },
  posterRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    marginBottom: 12,
  },
  posterQrWrap: {
    borderWidth: 1,
    borderColor: SARAI_COLORS.canvasDark,
    padding: 4,
    backgroundColor: "#FFFFFF",
  },
  permUrl: {
    fontFamily: "JetBrainsMono_500Medium",
    fontSize: 9,
    color: "#71717A",
  },
  posterMiniRow: {
    flexDirection: "row",
    gap: 6,
  },
  miniBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    borderWidth: 1,
    borderColor: SARAI_COLORS.canvasDark,
    paddingHorizontal: 9,
    paddingVertical: 7,
    backgroundColor: "#FFFFFF",
  },
  miniBtnText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 9,
    color: SARAI_COLORS.inkPrimary,
  },
  posterPrintBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 7,
    backgroundColor: SARAI_COLORS.canvasDark,
    paddingVertical: 11,
  },
  posterPrintBtnText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 10,
    color: "#FFFFFF",
    letterSpacing: 0.6,
  },
  sectionLabel: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 10,
    letterSpacing: 1.4,
    color: SARAI_COLORS.inkSecondary,
    marginBottom: 8,
  },
});
