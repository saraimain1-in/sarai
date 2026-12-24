import { useMemo, useState } from "react";
import { Linking, Pressable, StyleSheet, Text, View } from "react-native";
import * as Clipboard from "expo-clipboard";
import Svg, { Path, Rect } from "react-native-svg";
import { Check, Copy, MessageCircle } from "lucide-react-native";
import { SARAI_COLORS, SARAI_RADIUS } from "@sarai/shared";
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
  const { t } = useI18n();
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
        <Svg width={92} height={92} viewBox={`0 0 ${qr.size} ${qr.size}`}>
          <Rect x={0} y={0} width={qr.size} height={qr.size} fill="#FFFFFF" />
          <Path d={qr.path} fill="#0A0A0A" />
        </Svg>
      </View>

      <View style={styles.right}>
        <Text style={styles.eyebrow}>{t("qrCard.roomLinkEyebrow", { room: roomLabel.toUpperCase() })}</Text>
        <Text style={styles.url} selectable numberOfLines={2}>
          {roomUrl}
        </Text>

        <View style={styles.actions}>
          <Pressable
            onPress={() => void handleCopy()}
            style={[styles.btn, styles.copyBtn, copied && styles.copyBtnDone]}
          >
            {copied ? (
              <Check size={12} color="#FFFFFF" />
            ) : (
              <Copy size={12} color={SARAI_COLORS.inkPrimary} />
            )}
            <Text style={[styles.copyText, copied && { color: "#FFFFFF" }]}>
              {copied ? t("common.copied") : t("common.copyLink")}
            </Text>
          </Pressable>

          <Pressable
            onPress={() => void Linking.openURL(waUrl)}
            style={[styles.btn, styles.waBtn]}
          >
            <MessageCircle size={12} color="#FFFFFF" />
            <Text style={styles.waText}>{t("common.whatsapp")} →</Text>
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
    borderColor: SARAI_COLORS.inkPrimary,
    backgroundColor: "#FAFAFA",
    padding: 12,
    marginBottom: 12,
    alignItems: "center",
    borderRadius: SARAI_RADIUS.none,
  },
  qrFrame: {
    borderWidth: 1,
    borderColor: SARAI_COLORS.inkPrimary,
    backgroundColor: "#FFFFFF",
    padding: 3,
    borderRadius: SARAI_RADIUS.none,
  },
  right: {
    flex: 1,
    minWidth: 0,
  },
  eyebrow: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 9,
    letterSpacing: 1.1,
    color: SARAI_COLORS.inkSecondary,
    marginBottom: 4,
  },
  url: {
    fontFamily: "JetBrainsMono_600SemiBold",
    fontSize: 10,
    color: SARAI_COLORS.inkPrimary,
    lineHeight: 14,
    marginBottom: 8,
  },
  actions: {
    flexDirection: "row",
    gap: 6,
    flexWrap: "wrap",
  },
  btn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: SARAI_RADIUS.none,
  },
  copyBtn: {
    borderWidth: 1,
    borderColor: SARAI_COLORS.inkPrimary,
    backgroundColor: "#FFFFFF",
  },
  copyBtnDone: {
    backgroundColor: SARAI_COLORS.emeraldAccent,
    borderColor: SARAI_COLORS.emeraldAccent,
  },
  copyText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 9,
    color: SARAI_COLORS.inkPrimary,
  },
  waBtn: {
    backgroundColor: "#15803D",
  },
  waText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 9,
    color: "#FFFFFF",
  },
});
