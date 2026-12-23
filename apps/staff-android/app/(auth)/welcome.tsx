import { Pressable, StyleSheet, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";
import { Building2 } from "lucide-react-native";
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
        <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
          <LanguageToggle variant="dark" />
          <BrandMark size={32} color="#FFFFFF" />
        </View>
      </View>

      <View style={styles.centerArt}>
        <View style={styles.iconFrame}>
          <Building2 size={72} color="#3F3F46" strokeWidth={1.2} />
        </View>
        <Text style={styles.kicker}>PILOT · DHANAULTI CORRIDOR</Text>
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
  },
  iconFrame: {
    width: 140,
    height: 140,
    borderWidth: 1,
    borderColor: SARAI_COLORS.hairlineDark,
    backgroundColor: SARAI_COLORS.surfaceDark,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: SARAI_RADIUS.none,
    marginBottom: 16,
  },
  kicker: {
    fontFamily: "JetBrainsMono_500Medium",
    fontSize: 10,
    letterSpacing: 1.6,
    color: "#52525B",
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
