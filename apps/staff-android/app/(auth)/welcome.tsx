import { Pressable, StyleSheet, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";
import { SARAI_COLORS, SARAI_RADIUS } from "@sarai/shared";
import { BrandMark } from "../../components/BrandMark";
import { LanguageToggle } from "../../components/LanguageToggle";
import { useI18n } from "../../lib/i18n";

const PREVIEW_ROOMS = [
  { label: "101", status: "OCCUPIED", dotColor: "#16A34A", borderColor: "#27272A", labelColor: "#FFFFFF" },
  { label: "102", status: "LIVE ORDER", dotColor: "#F59E0B", borderColor: "#52525B", labelColor: "#FFFFFF" },
  { label: "103", status: "VACANT", dotColor: "#52525B", borderColor: "#1F1F23", labelColor: "#71717A" },
  { label: "104", status: "QR ACTIVE", dotColor: "#FFFFFF", borderColor: "#FFFFFF", labelColor: "#FFFFFF" },
] as const;

export default function WelcomeScreen() {
  const router = useRouter();
  const { t } = useI18n();

  return (
    <SafeAreaView style={styles.root}>
      <View style={styles.topRow}>
        <Text style={styles.wordmark}>SARAI DESK</Text>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
          <LanguageToggle variant="dark" />
          <BrandMark size={32} color="#FFFFFF" />
        </View>
      </View>

      <View style={styles.centerArt}>
        <View style={styles.previewCard}>
          <View style={styles.previewTopBar}>
            <View style={styles.previewBrandRow}>
              <BrandMark size={20} color="#FFFFFF" />
              <View style={styles.liveDot} />
              <Text style={styles.previewEyebrow}>ROOM OPS · QR INTERCOM · ALERTS</Text>
            </View>
          </View>

          <View style={styles.roomGrid}>
            {PREVIEW_ROOMS.map((room) => (
              <View
                key={room.label}
                style={[styles.roomTile, { borderColor: room.borderColor }]}
              >
                <View style={styles.roomTileHead}>
                  <Text style={[styles.roomNum, { color: room.labelColor }]}>
                    {room.label}
                  </Text>
                  <View
                    style={[styles.statusDot, { backgroundColor: room.dotColor }]}
                  />
                </View>
                <Text style={styles.roomStatus}>{room.status}</Text>
              </View>
            ))}
          </View>

          <View style={styles.previewFooter}>
            <Text style={styles.footerTag}>WALL QR</Text>
            <View style={styles.footerDivider} />
            <Text style={styles.footerTag}>REGISTER</Text>
            <View style={styles.footerDivider} />
            <Text style={styles.footerTag}>ALERTS</Text>
          </View>
        </View>
      </View>

      <View style={styles.bottom}>
        <Text style={styles.eyebrow}>{t("auth.eyebrow")}</Text>
        <Text style={styles.headline}>{t("auth.welcomeTitle")}</Text>
        <Text style={styles.sub}>{t("auth.welcomeSub")}</Text>

        <Pressable
          onPress={() => router.push("/(auth)/phone-otp")}
          style={styles.primaryBtn}
        >
          <Text style={styles.primaryBtnText}>{t("auth.continuePhone")}</Text>
        </Pressable>

        <Text style={styles.footerNote}>{t("auth.phoneHint")}</Text>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: SARAI_COLORS.canvasDark,
    justifyContent: "space-between",
    paddingHorizontal: 24,
    paddingTop: 16,
    paddingBottom: 28,
  },
  topRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  wordmark: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 11,
    letterSpacing: 2.2,
    color: SARAI_COLORS.inkMutedOnDark,
  },
  centerArt: {
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 12,
  },
  previewCard: {
    width: "100%",
    maxWidth: 360,
    backgroundColor: "#121214",
    borderWidth: 1,
    borderColor: "#27272A",
    borderRadius: SARAI_RADIUS.none,
    padding: 16,
    gap: 14,
  },
  previewTopBar: {
    borderBottomWidth: 1,
    borderBottomColor: "#27272A",
    paddingBottom: 12,
  },
  previewBrandRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  liveDot: {
    width: 6,
    height: 6,
    backgroundColor: "#16A34A",
    borderRadius: SARAI_RADIUS.none,
  },
  previewEyebrow: {
    fontFamily: "JetBrainsMono_600SemiBold",
    fontSize: 9,
    letterSpacing: 1.4,
    color: "#A1A1AA",
  },
  roomGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 10,
  },
  roomTile: {
    width: "48%",
    backgroundColor: "#0A0A0A",
    borderWidth: 1,
    borderRadius: SARAI_RADIUS.none,
    paddingHorizontal: 14,
    paddingVertical: 14,
    gap: 8,
  },
  roomTileHead: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  roomNum: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 18,
    letterSpacing: -0.3,
  },
  statusDot: {
    width: 7,
    height: 7,
    borderRadius: SARAI_RADIUS.none,
  },
  roomStatus: {
    fontFamily: "PlusJakartaSans_600SemiBold",
    fontSize: 10,
    letterSpacing: 1.1,
    color: "#A1A1AA",
  },
  previewFooter: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    borderTopWidth: 1,
    borderTopColor: "#27272A",
    paddingTop: 12,
    paddingHorizontal: 4,
  },
  footerTag: {
    fontFamily: "JetBrainsMono_600SemiBold",
    fontSize: 10,
    letterSpacing: 1.5,
    color: "#71717A",
  },
  footerDivider: {
    width: 1,
    height: 10,
    backgroundColor: "#27272A",
  },
  bottom: {
    gap: 0,
  },
  eyebrow: {
    fontFamily: "JetBrainsMono_600SemiBold",
    fontSize: 10,
    letterSpacing: 1.6,
    color: SARAI_COLORS.inkMutedOnDark,
    marginBottom: 10,
  },
  headline: {
    fontFamily: "PlusJakartaSans_800ExtraBold",
    fontSize: 34,
    lineHeight: 38,
    letterSpacing: -0.9,
    color: "#FFFFFF",
    marginBottom: 10,
  },
  sub: {
    fontFamily: "PlusJakartaSans_400Regular",
    fontSize: 13,
    lineHeight: 19,
    color: SARAI_COLORS.inkMutedOnDark,
    marginBottom: 24,
  },
  primaryBtn: {
    backgroundColor: "#FFFFFF",
    paddingVertical: 16,
    paddingHorizontal: 22,
    alignSelf: "flex-start",
    borderRadius: SARAI_RADIUS.none,
    marginBottom: 18,
  },
  primaryBtnText: {
    fontFamily: "PlusJakartaSans_800ExtraBold",
    fontSize: 14,
    color: SARAI_COLORS.inkPrimary,
    letterSpacing: -0.1,
  },
  footerNote: {
    borderTopWidth: 1,
    borderTopColor: SARAI_COLORS.hairlineDark,
    paddingTop: 14,
    fontFamily: "JetBrainsMono_500Medium",
    fontSize: 10,
    lineHeight: 15,
    color: "#71717A",
  },
});
