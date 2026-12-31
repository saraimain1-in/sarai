import { useMemo, useState } from "react";
import { Linking, Pressable, StyleSheet, Text, View } from "react-native";
import * as Clipboard from "expo-clipboard";
import Svg, { Path, Rect } from "react-native-svg";
import { Check, Copy, MessageCircle } from "lucide-react-native";
import { SARAI_V2_COLORS, SARAI_V2_RADIUS } from "@sarai/shared";
import { buildRoomLinkWhatsAppUrl } from "../lib/desk-helpers";
import { useI18n } from "../lib/i18n";
import {
  buildQrSvgPathData,
  buildRoomShareUrl,
  buildStaySessionShareUrl,
} from "../lib/qr-pdf";

interface RoomQrCardProps {
  roomLabel: string;
  shortCode: string;
  staySessionToken?: string | null;
  hotelName: string;
  guestName: string;
  guestPhoneE164: string;
  wifiSsid?: string | null;
}

export function RoomQrCard({
  roomLabel,
  shortCode,
  staySessionToken,
  hotelName,
  guestName,
  guestPhoneE164,
  wifiSsid,
}: RoomQrCardProps) {
  const { fonts, t } = useI18n();
  const [copied, setCopied] = useState(false);

  const roomUrl = useMemo(
    () =>
      staySessionToken
        ? buildStaySessionShareUrl(staySessionToken)
        : buildRoomShareUrl(shortCode),
    [shortCode, staySessionToken],
  );
  const qr = useMemo(() => buildQrSvgPathData(roomUrl), [roomUrl]);
  const waUrl = useMemo(
    () =>
      buildRoomLinkWhatsAppUrl({
        phoneE164: guestPhoneE164,
        hotelName,
        roomLabel,
        guestName,
        roomUrl,
        wifiSsid,
      }),
    [guestName, guestPhoneE164, hotelName, roomLabel, roomUrl, wifiSsid],
  );

  const handleCopy = async () => {
    await Clipboard.setStringAsync(roomUrl);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <View style={styles.card}>
      <View style={styles.qrFrame}>
        <Svg width={88} height={88} viewBox={`0 0 ${qr.size} ${qr.size}`}>
          <Rect x={0} y={0} width={qr.size} height={qr.size} fill="#FFFFFF" />
          <Path d={qr.path} fill="#0F172A" />
        </Svg>
      </View>

      <View style={styles.right}>
        <Text style={[styles.eyebrow, { fontFamily: fonts.bold }]}>
          {t("qrCard.roomLinkEyebrow", { room: roomLabel.toUpperCase() })}
        </Text>
        <Text style={[styles.url, { fontFamily: fonts.medium }]} selectable numberOfLines={2}>
          {roomUrl}
        </Text>

        <View style={styles.actions}>
          <Pressable
            onPress={() => void handleCopy()}
            style={[styles.btn, styles.copyBtn, copied && styles.copyBtnDone]}
          >
            {copied ? (
              <Check size={13} color="#FFFFFF" />
            ) : (
              <Copy size={13} color={SARAI_V2_COLORS.inkPrimary} />
            )}
            <Text style={[styles.copyText, { fontFamily: fonts.bold }, copied && { color: "#FFFFFF" }]}>
              {copied ? t("common.copied") : t("common.copyLink")}
            </Text>
          </Pressable>

          <Pressable
            onPress={() => void Linking.openURL(waUrl)}
            style={[styles.btn, styles.waBtn]}
          >
            <MessageCircle size={13} color="#FFFFFF" />
            <Text style={[styles.waText, { fontFamily: fonts.bold }]}>{t("common.whatsapp")}</Text>
          </Pressable>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    flexDirection: "row",
    gap: 12,
    borderWidth: 1,
    borderColor: SARAI_V2_COLORS.borderSubtle,
    backgroundColor: SARAI_V2_COLORS.surface,
    padding: 12,
    marginBottom: 12,
    alignItems: "center",
    borderRadius: SARAI_V2_RADIUS.lg,
  },
  qrFrame: {
    borderWidth: 1,
    borderColor: SARAI_V2_COLORS.borderSubtle,
    backgroundColor: "#FFFFFF",
    padding: 4,
    borderRadius: SARAI_V2_RADIUS.md,
  },
  right: { flex: 1, minWidth: 0 },
  eyebrow: {
    fontSize: 10.5,
    color: SARAI_V2_COLORS.brandPrimary,
    marginBottom: 4,
  },
  url: {
    fontSize: 11,
    color: SARAI_V2_COLORS.inkSecondary,
    lineHeight: 15,
    marginBottom: 8,
  },
  actions: { flexDirection: "row", gap: 6, flexWrap: "wrap" },
  btn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 5,
    paddingHorizontal: 11,
    paddingVertical: 8,
    borderRadius: SARAI_V2_RADIUS.md,
  },
  copyBtn: {
    borderWidth: 1,
    borderColor: SARAI_V2_COLORS.borderSubtle,
    backgroundColor: SARAI_V2_COLORS.subtle,
  },
  copyBtnDone: {
    backgroundColor: SARAI_V2_COLORS.green,
    borderColor: SARAI_V2_COLORS.green,
  },
  copyText: { fontSize: 11.5, color: SARAI_V2_COLORS.inkPrimary },
  waBtn: { backgroundColor: SARAI_V2_COLORS.green },
  waText: { fontSize: 11.5, color: "#FFFFFF" },
});
