import { Pressable, StyleSheet, Text } from "react-native";
import {
  SARAI_COLORS,
  SARAI_RADIUS,
  SARAI_V2_COLORS,
  SARAI_V2_FONTS,
  SARAI_V2_HINDI_FONTS,
  SARAI_V2_RADIUS,
} from "@sarai/shared";
import { useI18n } from "../lib/i18n";

export interface LanguageToggleProps {
  variant?: "dark" | "light";
}

/**
 * Compact pill to switch between English (EN) and Hindi (हिं).
 * "light" uses the v2 daylight Partner + Guard style; "dark" preserves legacy dark headers.
 */
export function LanguageToggle({ variant = "dark" }: LanguageToggleProps) {
  const { lang, toggleLang, t } = useI18n();
  const isLight = variant === "light";

  return (
    <Pressable
      onPress={toggleLang}
      accessibilityRole="button"
      accessibilityLabel={t("common.langSwitchA11y")}
      style={({ pressed }) => [
        styles.btn,
        isLight ? styles.btnLight : styles.btnDark,
        pressed && { opacity: 0.78 },
      ]}
    >
      <Text
        style={[
          styles.label,
          isLight ? styles.labelLight : styles.labelDark,
          {
            fontFamily:
              lang === "en"
                ? SARAI_V2_HINDI_FONTS.bold
                : SARAI_V2_FONTS.bold,
          },
        ]}
      >
        {lang === "en" ? "हिं" : "EN"}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  btn: {
    minWidth: 40,
    height: 32,
    paddingHorizontal: 10,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  btnDark: {
    backgroundColor: "#18181B",
    borderColor: SARAI_COLORS.hairlineDark,
    borderRadius: SARAI_RADIUS.none,
  },
  btnLight: {
    backgroundColor: SARAI_V2_COLORS.surface,
    borderColor: SARAI_V2_COLORS.borderSubtle,
    borderRadius: SARAI_V2_RADIUS.pill,
  },
  label: {
    fontSize: 12,
  },
  labelDark: {
    color: "#FFFFFF",
    letterSpacing: 0.4,
  },
  labelLight: {
    color: SARAI_V2_COLORS.brandPrimary,
  },
});
