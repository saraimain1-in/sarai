import { useCallback, useEffect, useMemo, useState } from "react";
import { Linking, Pressable, StyleSheet, Text, View } from "react-native";
import * as Clipboard from "expo-clipboard";
import { useLocalSearchParams, useRouter } from "expo-router";
import Svg, { Path } from "react-native-svg";
import { Copy, MessageCircle, Printer } from "lucide-react-native";
import { SARAI_V2_COLORS, SARAI_V2_RADIUS } from "@sarai/shared";
import { InfoTipButton } from "../../../components/InfoTipButton";
import {
  AlertBanner,
  AppHeader,
  Button,
  Card,
  ScreenShell,
} from "../../../components/ui";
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
  const { fonts, lang, t } = useI18n();

  const handleBack = () => {
    if (from === "home") {
      if (router.canGoBack()) router.back();
      router.navigate("/(owner)/home");
      return;
    }
    if (router.canGoBack()) router.back();
    else router.replace("/(owner)/settings");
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
          ? "Opened A4 Self Check-in poster — choose Save as PDF."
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
          ? "Opened A4 print sheet — choose Save as PDF."
          : "Generated A4 PDF sticker sheet.",
      );
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Could not generate PDF");
    } finally {
      setPrinting(false);
    }
  };

  return (
    <ScreenShell
      header={
        <AppHeader
          title={lang === "hi" ? "QR स्टिकर प्रिंट करें" : "Print QR Stickers"}
          subtitle={`${rooms.length} room stickers`}
          onBack={handleBack}
          right={
            <InfoTipButton
              title={t("info.qrTitle")}
              body={t("info.qrBody")}
              variant="light"
            />
          }
        />
      }
    >
      <Button
        label={`Print All ${rooms.length} Room Wall Stickers (A4 PDF)`}
        variant="primary"
        size="lg"
        loading={printing}
        disabled={rooms.length === 0}
        leftIcon={<Printer size={16} color={SARAI_V2_COLORS.white} />}
        onPress={() => void handlePrintPdf()}
      />

      {msg ? <AlertBanner tone="green" title={msg} onPress={() => setMsg(null)} /> : null}

      {checkinShortCode ? (
        <Card tone="blue">
          <Text style={[styles.posterTitle, { fontFamily: fonts.extrabold }]}>
            Reception Self Check-In QR Poster
          </Text>
          <Text style={[styles.posterSub, { fontFamily: fonts.medium }]}>
            Guests scan this at reception to fill their details & upload ID on their own phone.
          </Text>
          <View style={styles.posterRow}>
            {checkinQrData ? (
              <View style={styles.qrBox}>
                <Svg
                  width={92}
                  height={92}
                  viewBox={`0 0 ${checkinQrData.size} ${checkinQrData.size}`}
                >
                  <Path d={checkinQrData.path} fill="#0F172A" />
                </Svg>
              </View>
            ) : null}
            <View style={{ flex: 1, gap: 8 }}>
              <Text style={[styles.url, { fontFamily: fonts.semibold }]} numberOfLines={2}>
                {checkinShareUrl}
              </Text>
              {checkinPermUrl !== checkinShareUrl ? (
                <Text style={[styles.permUrl, { fontFamily: fonts.medium }]} numberOfLines={1}>
                  Sticker: {checkinPermUrl}
                </Text>
              ) : null}
              <View style={styles.miniRow}>
                <Button
                  label="Copy"
                  variant="outline"
                  size="sm"
                  fullWidth={false}
                  style={{ flex: 1 }}
                  leftIcon={<Copy size={13} color={SARAI_V2_COLORS.inkPrimary} />}
                  onPress={async () => {
                    await Clipboard.setStringAsync(checkinShareUrl);
                    setMsg("Copied Hotel Self Check-in URL.");
                  }}
                />
                <Button
                  label="WhatsApp"
                  variant="green"
                  size="sm"
                  fullWidth={false}
                  style={{ flex: 1 }}
                  leftIcon={<MessageCircle size={13} color={SARAI_V2_COLORS.white} />}
                  onPress={() => {
                    const text = `Welcome to ${activeHotel?.hotel_name ?? "our hotel"}! Complete your self check-in here: ${checkinShareUrl}`;
                    void Linking.openURL(`https://wa.me/?text=${encodeURIComponent(text)}`);
                  }}
                />
              </View>
            </View>
          </View>
          <Button
            label="Print Reception Counter Poster (A4)"
            variant="outline"
            size="md"
            loading={printingPoster}
            leftIcon={<Printer size={15} color={SARAI_V2_COLORS.inkPrimary} />}
            onPress={() => void handlePrintPoster()}
          />
        </Card>
      ) : null}

      <Card>
        <Text style={[styles.posterTitle, { fontFamily: fonts.extrabold }]}>
          Room QR Links ({rooms.length})
        </Text>
        {rooms.map((room, idx) => {
          const url = buildRoomQrUrl(room.shortCode);
          return (
            <View key={room.id} style={[styles.roomRow, idx > 0 && styles.roomDivider]}>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={[styles.roomLbl, { fontFamily: fonts.bold }]}>
                  Room {room.label}
                </Text>
                <Text style={[styles.url, { fontFamily: fonts.medium }]} numberOfLines={1}>
                  {url}
                </Text>
              </View>
              <Pressable
                onPress={async () => {
                  await Clipboard.setStringAsync(url);
                  setMsg(`Copied Room ${room.label} QR URL.`);
                }}
                style={styles.copyBtn}
              >
                <Copy size={15} color={SARAI_V2_COLORS.brandPrimary} />
              </Pressable>
            </View>
          );
        })}
      </Card>
    </ScreenShell>
  );
}

const styles = StyleSheet.create({
  posterTitle: { fontSize: 15, color: SARAI_V2_COLORS.inkPrimary },
  posterSub: { fontSize: 12, color: SARAI_V2_COLORS.inkSecondary, marginTop: -4 },
  posterRow: { flexDirection: "row", alignItems: "center", gap: 12 },
  qrBox: {
    backgroundColor: SARAI_V2_COLORS.white,
    padding: 6,
    borderRadius: SARAI_V2_RADIUS.md,
    borderWidth: 1,
    borderColor: SARAI_V2_COLORS.borderSubtle,
  },
  url: { fontSize: 11.5, color: SARAI_V2_COLORS.inkSecondary },
  permUrl: { fontSize: 10.5, color: SARAI_V2_COLORS.inkMuted },
  miniRow: { flexDirection: "row", gap: 8 },
  roomRow: { flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 8 },
  roomDivider: { borderTopWidth: 1, borderTopColor: SARAI_V2_COLORS.borderSubtle },
  roomLbl: { fontSize: 13.5, color: SARAI_V2_COLORS.inkPrimary },
  copyBtn: {
    width: 34,
    height: 34,
    borderRadius: SARAI_V2_RADIUS.md,
    backgroundColor: SARAI_V2_COLORS.brandPrimarySoft,
    alignItems: "center",
    justifyContent: "center",
  },
});
