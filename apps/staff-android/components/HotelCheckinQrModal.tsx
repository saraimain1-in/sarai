import { useMemo, useState } from "react";
import { Linking, Modal, StyleSheet, Text, View } from "react-native";
import * as Clipboard from "expo-clipboard";
import Svg, { Path } from "react-native-svg";
import { Copy, MessageCircle, Printer } from "lucide-react-native";
import {
  SARAI_V2_COLORS,
  SARAI_V2_RADIUS,
} from "@sarai/shared";
import {
  buildHotelCheckinShareUrl,
  buildQrSvgPathData,
} from "../lib/qr-pdf";
import { printHotelCheckinPosterPdf } from "../lib/qr-print-service";
import { useI18n } from "../lib/i18n";
import { AppHeader, Button, Card, Pill, ScreenShell } from "./ui";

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
  const { fonts, lang } = useI18n();

  const shareUrl = useMemo(
    () => (checkinShortCode ? buildHotelCheckinShareUrl(checkinShortCode) : ""),
    [checkinShortCode],
  );
  const qrData = useMemo(
    () => (shareUrl ? buildQrSvgPathData(shareUrl) : null),
    [shareUrl],
  );

  if (!checkinShortCode) return null;

  const handleCopy = async () => {
    await Clipboard.setStringAsync(shareUrl);
    setMsg(lang === "hi" ? "लिंक कॉपी हो गया।" : "Self check-in link copied.");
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
          ? (lang === "hi" ? "A4 पोस्टर खुला — 'Save as PDF' चुनें।" : "Opened A4 poster — choose 'Save as PDF'.")
          : (lang === "hi" ? "A4 रिसेप्शन QR पोस्टर तैयार है।" : "Generated A4 Reception Counter QR poster."),
      );
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Could not print poster.");
    } finally {
      setPrinting(false);
    }
  };

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <ScreenShell
        header={
          <AppHeader
            title={lang === "hi" ? "सेल्फ चेक-इन QR" : "Self Check-In QR"}
            subtitle={lang === "hi" ? "रिसेप्शन डेस्क पर गेस्ट को दिखाएं" : "Show at reception desk"}
            onBack={onClose}
          />
        }
        footer={
          <View style={styles.footer}>
            <View style={styles.rowBtns}>
              <Button
                label={lang === "hi" ? "लिंक कॉपी" : "Copy Link"}
                variant="outline"
                size="md"
                style={{ flex: 1 }}
                fullWidth={false}
                leftIcon={<Copy size={16} color={SARAI_V2_COLORS.inkPrimary} />}
                onPress={() => void handleCopy()}
              />
              <Button
                label="WhatsApp"
                variant="soft"
                size="md"
                style={{ flex: 1 }}
                fullWidth={false}
                leftIcon={<MessageCircle size={16} color={SARAI_V2_COLORS.brandPrimary} />}
                onPress={() => void handleWhatsApp()}
              />
            </View>
            <Button
              label={lang === "hi" ? "काउंटर पोस्टर प्रिंट करें (A4 PDF)" : "Print Counter Poster (A4 PDF)"}
              variant="primary"
              size="lg"
              loading={printing}
              leftIcon={<Printer size={17} color={SARAI_V2_COLORS.white} />}
              onPress={() => void handlePrint()}
            />
          </View>
        }
      >
        <Card style={styles.qrCard}>
          <Pill
            label={`${hotelName}${city ? ` · ${city}` : ""}`.toUpperCase()}
            tone="brand"
          />
          <Text style={[styles.heading, { fontFamily: fonts.extrabold }]}>
            {lang === "hi" ? "चेक-इन के लिए स्कैन करें" : "Scan to Check In"}
          </Text>
          <Text style={[styles.sub, { fontFamily: fonts.regular }]}>
            {lang === "hi"
              ? "कोई ऐप डाउनलोड नहीं करना — सीधे ब्राउज़र में खुलता है"
              : "No app download required · Works in browser"}
          </Text>

          {qrData ? (
            <View style={styles.qrFrame}>
              <Svg
                width={200}
                height={200}
                viewBox={`0 0 ${qrData.size} ${qrData.size}`}
              >
                <Path d={qrData.path} fill={SARAI_V2_COLORS.inkPrimary} />
              </Svg>
            </View>
          ) : null}

          <Text style={[styles.urlText, { fontFamily: fonts.bold }]} numberOfLines={2}>
            {shareUrl}
          </Text>
          {msg ? (
            <Text style={[styles.toast, { fontFamily: fonts.semibold }]}>{msg}</Text>
          ) : null}
        </Card>

        <Card>
          <Text style={[styles.eyebrow, { fontFamily: fonts.extrabold }]}>
            {lang === "hi" ? "यह कैसे काम करता है" : "HOW IT WORKS"}
          </Text>
          {[
            lang === "hi" ? "गेस्ट अपने फ़ोन कैमरे से यह QR स्कैन करेगा" : "Guest scans this QR on their phone camera",
            lang === "hi" ? "रजिस्टर की जानकारी भरेगा और ID फोटो लगाएगा" : "Fills register details & uploads ID photo",
            lang === "hi" ? "होम स्क्रीन पर दिखेगा — आप कमरा चुनकर मंज़ूर करें" : "Pops up on Home — you assign room(s)",
          ].map((txt, idx) => (
            <View key={idx} style={styles.stepRow}>
              <View style={styles.stepNum}>
                <Text style={[styles.stepNumText, { fontFamily: fonts.extrabold }]}>
                  {idx + 1}
                </Text>
              </View>
              <Text style={[styles.stepText, { fontFamily: fonts.medium }]}>
                {txt}
              </Text>
            </View>
          ))}
        </Card>
      </ScreenShell>
    </Modal>
  );
}

const styles = StyleSheet.create({
  qrCard: {
    alignItems: "center",
    paddingVertical: 22,
    gap: 10,
  },
  heading: {
    fontSize: 22,
    color: SARAI_V2_COLORS.inkPrimary,
    textAlign: "center",
  },
  sub: {
    fontSize: 12,
    color: SARAI_V2_COLORS.inkSecondary,
    textAlign: "center",
  },
  qrFrame: {
    padding: 14,
    backgroundColor: SARAI_V2_COLORS.white,
    borderRadius: SARAI_V2_RADIUS.card,
    borderWidth: 2,
    borderColor: SARAI_V2_COLORS.inkPrimary,
    marginVertical: 4,
  },
  urlText: {
    fontSize: 12,
    color: SARAI_V2_COLORS.brandPrimary,
    textAlign: "center",
  },
  toast: {
    fontSize: 12,
    color: SARAI_V2_COLORS.green,
    textAlign: "center",
  },
  eyebrow: {
    fontSize: 10,
    letterSpacing: 0.6,
    color: SARAI_V2_COLORS.inkMuted,
  },
  stepRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  stepNum: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: SARAI_V2_COLORS.brandPrimarySoft,
    alignItems: "center",
    justifyContent: "center",
  },
  stepNumText: {
    fontSize: 12,
    color: SARAI_V2_COLORS.brandPrimary,
  },
  stepText: {
    flex: 1,
    fontSize: 13,
    color: SARAI_V2_COLORS.inkPrimary,
  },
  footer: {
    gap: 8,
  },
  rowBtns: {
    flexDirection: "row",
    gap: 10,
  },
});
