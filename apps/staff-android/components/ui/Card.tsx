import type { ReactNode } from "react";
import {
  Pressable,
  StyleSheet,
  View,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import {
  SARAI_V2_COLORS,
  SARAI_V2_RADIUS,
  SARAI_V2_SPACING,
} from "@sarai/shared";

export type CardTone =
  | "default"
  | "brand"
  | "green"
  | "blue"
  | "purple"
  | "amber"
  | "red";

const TONE_STYLES: Record<CardTone, { bg: string; border: string }> = {
  default: { bg: SARAI_V2_COLORS.surface, border: SARAI_V2_COLORS.borderSubtle },
  brand: { bg: SARAI_V2_COLORS.surface, border: SARAI_V2_COLORS.brandPrimary },
  green: { bg: SARAI_V2_COLORS.greenSoft, border: SARAI_V2_COLORS.green },
  blue: { bg: SARAI_V2_COLORS.blueSoft, border: SARAI_V2_COLORS.blue },
  purple: { bg: SARAI_V2_COLORS.surface, border: SARAI_V2_COLORS.purple },
  amber: { bg: SARAI_V2_COLORS.surface, border: SARAI_V2_COLORS.amber },
  red: { bg: SARAI_V2_COLORS.redSoft, border: SARAI_V2_COLORS.red },
};

export interface CardProps {
  children: ReactNode;
  tone?: CardTone;
  padding?: number;
  style?: StyleProp<ViewStyle>;
  onPress?: () => void;
  accessibilityLabel?: string;
}

export function Card({
  children,
  tone = "default",
  padding = SARAI_V2_SPACING.md + 2,
  style,
  onPress,
  accessibilityLabel,
}: CardProps) {
  const palette = TONE_STYLES[tone];
  const cardStyle = [
    styles.card,
    {
      backgroundColor: palette.bg,
      borderColor: palette.border,
      borderWidth: tone === "default" ? 1 : 1.5,
      padding,
    },
    style,
  ];

  if (onPress) {
    return (
      <Pressable
        onPress={onPress}
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
        style={({ pressed }) => [cardStyle, pressed && styles.pressed]}
      >
        {children}
      </Pressable>
    );
  }

  return <View style={cardStyle}>{children}</View>;
}

const styles = StyleSheet.create({
  card: {
    borderRadius: SARAI_V2_RADIUS.card,
    gap: SARAI_V2_SPACING.sm + 2,
    shadowColor: "#0F172A",
    shadowOpacity: 0.04,
    shadowOffset: { width: 0, height: 2 },
    shadowRadius: 8,
    elevation: 1,
  },
  pressed: {
    opacity: 0.84,
  },
});
