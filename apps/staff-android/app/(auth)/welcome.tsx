import { Pressable, StyleSheet, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";
import { SARAI_COLORS, SARAI_RADIUS } from "@sarai/shared";
import { BrandMark } from "../../components/BrandMark";
import { LanguageToggle } from "../../components/LanguageToggle";
import { useI18n } from "../../lib/i18n";

export default function WelcomeScreen() {
  const router = useRouter();
  const { t } = useI18n();

  return (
    <SafeAreaView style={styles.root}>
      <View style={styles.topRow}>
        <Text style={styles.wordmark}>SARAI DESK</Text>
        <LanguageToggle variant="dark" />
      </View>

      <View style={styles.centerArt}>
        <View style={styles.logoFrame}>
          <BrandMark size={96} />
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
    paddingBottom: 24,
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
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 16,
  },
  logoFrame: {
    width: 144,
    height: 144,
    borderWidth: 1,
    borderColor: "#27272A",
    backgroundColor: "#121214",
    alignItems: "center",
    justifyContent: "center",
    borderRadius: SARAI_RADIUS.none,
  },
  bottom: {
    gap: 0,
  },
  eyebrow: {
    fontFamily: "JetBrainsMono_600SemiBold",
    fontSize: 10,
    letterSpacing: 1.6,
    color: SARAI_COLORS.inkMutedOnDark,
    marginBottom: 8,
  },
  headline: {
    fontFamily: "PlusJakartaSans_800ExtraBold",
    fontSize: 32,
    lineHeight: 38,
    letterSpacing: -0.8,
    color: "#FFFFFF",
    marginBottom: 10,
  },
  sub: {
    fontFamily: "PlusJakartaSans_400Regular",
    fontSize: 13,
    lineHeight: 19,
    color: SARAI_COLORS.inkMutedOnDark,
    marginBottom: 22,
  },
  primaryBtn: {
    backgroundColor: "#FFFFFF",
    paddingVertical: 15,
    paddingHorizontal: 22,
    alignSelf: "flex-start",
    borderRadius: SARAI_RADIUS.none,
    marginBottom: 16,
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
    paddingTop: 12,
    fontFamily: "JetBrainsMono_500Medium",
    fontSize: 10,
    lineHeight: 15,
    color: "#71717A",
  },
});
