import { Pressable, StyleSheet, Text } from "react-native";
import { SARAI_COLORS, SARAI_RADIUS } from "@sarai/shared";
import { useI18n } from "../lib/i18n";

export interface LanguageToggleProps {
  variant?: "dark" | "light";
}

/**
 * Compact 0px navbar pill to switch between English (EN) and Hindi (हिं).
 */
export function LanguageToggle({ variant = "dark" }: LanguageToggleProps) {
  const { lang, toggleLang, t } = useI18n();
  const isLight = variant === "light";

  return (
    <Pressable
      onPress={toggleLang}
      accessibilityRole="button"
      accessibilityLabel={t("common.langSwitchA11y")}
      style={[styles.btn, isLight ? styles.btnLight : styles.btnDark]}
    >
      <Text style={[styles.label, isLight ? styles.labelLight : styles.labelDark]}>
        {lang === "en" ? "हिं" : "EN"}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  btn: {
    minWidth: 34,
    height: 30,
    paddingHorizontal: 8,
    borderWidth: 1,
    borderRadius: SARAI_RADIUS.none,
    alignItems: "center",
    justifyContent: "center",
  },
  btnDark: {
    backgroundColor: "#18181B",
    borderColor: SARAI_COLORS.hairlineDark,
  },
  btnLight: {
    backgroundColor: "#FFFFFF",
    borderColor: SARAI_COLORS.canvasDark,
  },
  label: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 10,
    letterSpacing: 0.6,
  },
  labelDark: {
    color: "#FFFFFF",
  },
  labelLight: {
    color: SARAI_COLORS.inkPrimary,
  },
});
