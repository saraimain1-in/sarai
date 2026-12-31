import { StyleSheet, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { SARAI_V2_COLORS, SARAI_V2_SPACING } from "@sarai/shared";
import { BrandMark } from "../../components/BrandMark";
import { LanguageToggle } from "../../components/LanguageToggle";
import { Button, ScreenShell } from "../../components/ui";
import { useI18n } from "../../lib/i18n";

export default function WelcomeScreen() {
  const router = useRouter();
  const { t, fonts } = useI18n();

  return (
    <ScreenShell
      scroll={false}
      backgroundColor={SARAI_V2_COLORS.canvas}
      horizontalPadding={SARAI_V2_SPACING.xl}
    >
      <View style={styles.root}>
        <View style={styles.topRow}>
          <Text style={[styles.brandName, { fontFamily: fonts.bold }]}>
            Sarai Desk
          </Text>
          <LanguageToggle variant="light" />
        </View>

        <View style={styles.heroCenter}>
          <BrandMark size={116} />
        </View>

        <View style={styles.bottom}>
          <Text style={[styles.eyebrow, { fontFamily: fonts.semibold }]}>
            {t("auth.eyebrow")}
          </Text>
          <Text style={[styles.headline, { fontFamily: fonts.extrabold }]}>
            {t("auth.welcomeTitle")}
          </Text>
          <Text style={[styles.sub, { fontFamily: fonts.regular }]}>
            {t("auth.welcomeSub")}
          </Text>

          <Button
            label={t("auth.continuePhone")}
            variant="primary"
            size="lg"
            onPress={() => router.push("/(auth)/phone-otp")}
          />
        </View>
      </View>
    </ScreenShell>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    justifyContent: "space-between",
    paddingTop: SARAI_V2_SPACING.sm,
    paddingBottom: SARAI_V2_SPACING.xxl,
  },
  topRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  brandName: {
    fontSize: 15,
    color: SARAI_V2_COLORS.inkSecondary,
    letterSpacing: -0.2,
  },
  heroCenter: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  bottom: {
    gap: 10,
  },
  eyebrow: {
    fontSize: 15,
    color: SARAI_V2_COLORS.inkSecondary,
  },
  headline: {
    fontSize: 34,
    lineHeight: 42,
    letterSpacing: -0.7,
    color: SARAI_V2_COLORS.inkPrimary,
  },
  sub: {
    fontSize: 14,
    lineHeight: 21,
    color: SARAI_V2_COLORS.inkSecondary,
    marginBottom: 18,
  },
});
