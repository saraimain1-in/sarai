import { useMemo, useState } from "react";
import {
  ActivityIndicator,
  Linking,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import * as Clipboard from "expo-clipboard";
import Svg, { Path } from "react-native-svg";
import { Copy, MessageCircle, Printer, X } from "lucide-react-native";
import { SARAI_COLORS, SARAI_RADIUS } from "@sarai/shared";
import {
  buildHotelCheckinQrUrl,
  buildHotelCheckinShareUrl,
  buildQrSvgPathData,
} from "../lib/qr-pdf";
import { printHotelCheckinPosterPdf } from "../lib/qr-print-service";

export interface HotelCheckinQrModalProps {
  visible: boolean;
  hotelName: string;
  city?: string | null;
  checkinShortCode: string | null;
  receptionPhone?: string | null;
  onClose: () => void;
}

export function HotelCheckinQrModal({
  visible,
  hotelName,
  city,
  checkinShortCode,
  receptionPhone,
  onClose,
}: HotelCheckinQrModalProps) {
  const [msg, setMsg] = useState<string | null>(null);
  const [printing, setPrinting] = useState(false);

  const shareUrl = useMemo(
    () => (checkinShortCode ? buildHotelCheckinShareUrl(checkinShortCode) : ""),
    [checkinShortCode],
  );
  const permanentUrl = useMemo(
    () => (checkinShortCode ? buildHotelCheckinQrUrl(checkinShortCode) : ""),
    [checkinShortCode],
  );
  const qrData = useMemo(
    () => (shareUrl ? buildQrSvgPathData(shareUrl) : null),
    [shareUrl],
  );

  if (!checkinShortCode) return null;

  const handleCopy = async () => {
    await Clipboard.setStringAsync(shareUrl);
    setMsg("Copied Self Check-in link.");
  };

  const handleWhatsApp = async () => {
    const text = `Welcome to ${hotelName}! Please complete your digital self check-in here: ${shareUrl}`;
    await Linking.openURL(`https://wa.me/?text=${encodeURIComponent(text)}`);
  };

  const handlePrint = async () => {
    setPrinting(true);
    setMsg(null);
    try {
      const res = await printHotelCheckinPosterPdf({
        hotelName,
        city,
        checkinShortCode,
        receptionPhone,
      });
      setMsg(
        res.mode === "web_print"
          ? "Opened A4 poster — choose 'Save as PDF'."
          : "Generated A4 Reception Counter QR poster.",
      );
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Could not print poster.");
    } finally {
      setPrinting(false);
    }
  };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View style={styles.sheet}>
          <View style={styles.header}>
            <View style={{ flex: 1 }}>
              <Text style={styles.eyebrow}>RECEPTION COUNTER QR</Text>
              <Text style={styles.title}>Guest Self Check-in</Text>
            </View>
            <Pressable onPress={onClose} style={styles.closeBtn}>
              <X size={16} color="#FFFFFF" />
            </Pressable>
          </View>

          <View style={styles.body}>
            <Text style={styles.sub}>
              Ask walk-in or booked guests to scan this at the desk. Their ID &amp; signature come directly to your app for approval.
            </Text>

            {qrData ? (
              <View style={styles.qrFrame}>
                <Svg
                  width={184}
                  height={184}
                  viewBox={`0 0 ${qrData.size} ${qrData.size}`}
                >
                  <Path d={qrData.path} fill="#0A0A0A" />
                </Svg>
              </View>
            ) : null}

            <Text style={styles.urlText} numberOfLines={2}>
              {shareUrl}
            </Text>
            {permanentUrl !== shareUrl ? (
              <Text style={styles.permHint} numberOfLines={1}>
                Sticker URL: {permanentUrl}
              </Text>
            ) : null}

            {msg ? <Text style={styles.msg}>{msg}</Text> : null}

            <View style={styles.actionRow}>
              <Pressable onPress={() => void handleCopy()} style={styles.secondaryBtn}>
                <Copy size={13} color={SARAI_COLORS.inkPrimary} />
                <Text style={styles.secondaryBtnText}>COPY LINK</Text>
              </Pressable>
              <Pressable onPress={() => void handleWhatsApp()} style={styles.secondaryBtn}>
                <MessageCircle size={13} color={SARAI_COLORS.emeraldAccent} />
                <Text style={styles.secondaryBtnText}>WHATSAPP</Text>
              </Pressable>
            </View>

            <Pressable
              disabled={printing}
              onPress={() => void handlePrint()}
              style={[styles.primaryBtn, printing && { opacity: 0.6 }]}
            >
              {printing ? (
                <ActivityIndicator color="#FFFFFF" size="small" />
              ) : (
                <Printer size={14} color="#FFFFFF" />
              )}
              <Text style={styles.primaryBtnText}>PRINT A4 COUNTER POSTER</Text>
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: "rgba(10,10,10,0.78)",
    justifyContent: "center",
    alignItems: "center",
    padding: 20,
  },
  sheet: {
    width: "100%",
    maxWidth: 390,
    backgroundColor: "#FFFFFF",
    borderWidth: 1,
    borderColor: SARAI_COLORS.canvasDark,
    borderRadius: SARAI_RADIUS.none,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: SARAI_COLORS.canvasDark,
    paddingHorizontal: 18,
    paddingVertical: 14,
  },
  eyebrow: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 9,
    letterSpacing: 1.5,
    color: SARAI_COLORS.amberAccent,
    marginBottom: 2,
  },
  title: {
    fontFamily: "PlusJakartaSans_800ExtraBold",
    fontSize: 18,
    color: "#FFFFFF",
  },
  closeBtn: {
    width: 34,
    height: 34,
    borderWidth: 1,
    borderColor: SARAI_COLORS.hairlineDark,
    alignItems: "center",
    justifyContent: "center",
  },
  body: {
    padding: 18,
    alignItems: "center",
  },
  sub: {
    fontFamily: "PlusJakartaSans_400Regular",
    fontSize: 12,
    lineHeight: 18,
    color: SARAI_COLORS.inkSecondary,
    textAlign: "center",
    marginBottom: 14,
  },
  qrFrame: {
    borderWidth: 2,
    borderColor: SARAI_COLORS.canvasDark,
    padding: 10,
    backgroundColor: "#FFFFFF",
    marginBottom: 12,
  },
  urlText: {
    fontFamily: "JetBrainsMono_600SemiBold",
    fontSize: 10,
    color: SARAI_COLORS.inkPrimary,
    textAlign: "center",
  },
  permHint: {
    fontFamily: "JetBrainsMono_500Medium",
    fontSize: 9,
    color: "#71717A",
    marginTop: 4,
    textAlign: "center",
  },
  msg: {
    fontFamily: "JetBrainsMono_600SemiBold",
    fontSize: 10,
    color: SARAI_COLORS.emeraldAccent,
    marginTop: 10,
  },
  actionRow: {
    flexDirection: "row",
    gap: 8,
    width: "100%",
    marginTop: 14,
    marginBottom: 8,
  },
  secondaryBtn: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    borderWidth: 1,
    borderColor: SARAI_COLORS.canvasDark,
    paddingVertical: 11,
  },
  secondaryBtnText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 10,
    color: SARAI_COLORS.inkPrimary,
  },
  primaryBtn: {
    width: "100%",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    backgroundColor: SARAI_COLORS.canvasDark,
    paddingVertical: 13,
  },
  primaryBtnText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 11,
    color: "#FFFFFF",
    letterSpacing: 0.6,
  },
});
