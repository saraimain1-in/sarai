import type { ReactNode } from "react";
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import {
  SARAI_V2_COLORS,
  SARAI_V2_RADIUS,
  SARAI_V2_SPACING,
} from "@sarai/shared";
import { useI18n } from "../../lib/i18n";

export type ButtonVariant = "primary" | "green" | "soft" | "outline" | "danger";
export type ButtonSize = "sm" | "md" | "lg";

const VARIANT_STYLES: Record<
  ButtonVariant,
  { bg: string; fg: string; border?: string }
> = {
  primary: { bg: SARAI_V2_COLORS.brandPrimary, fg: SARAI_V2_COLORS.white },
  green: { bg: SARAI_V2_COLORS.green, fg: SARAI_V2_COLORS.white },
  soft: { bg: SARAI_V2_COLORS.brandPrimarySoft, fg: SARAI_V2_COLORS.brandPrimary },
  outline: {
    bg: SARAI_V2_COLORS.surface,
    fg: SARAI_V2_COLORS.inkPrimary,
    border: SARAI_V2_COLORS.borderSubtle,
  },
  danger: {
    bg: SARAI_V2_COLORS.redSoft,
    fg: SARAI_V2_COLORS.red,
    border: SARAI_V2_COLORS.red,
  },
};

const SIZE_STYLES: Record<ButtonSize, { height: number; fontSize: number; px: number }> = {
  sm: { height: 38, fontSize: 12, px: 12 },
  md: { height: 46, fontSize: 14, px: 16 },
  lg: { height: 52, fontSize: 15, px: 18 },
};

export interface ButtonProps {
  label: string;
  onPress: () => void;
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  disabled?: boolean;
  leftIcon?: ReactNode;
  fullWidth?: boolean;
  style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
}

export function Button({
  label,
  onPress,
  variant = "primary",
  size = "md",
  loading = false,
  disabled = false,
  leftIcon,
  fullWidth = true,
  style,
  accessibilityLabel,
}: ButtonProps) {
  const { fonts } = useI18n();
  const v = VARIANT_STYLES[variant];
  const s = SIZE_STYLES[size];
  const isDisabled = disabled || loading;

  return (
    <Pressable
      onPress={onPress}
      disabled={isDisabled}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled: isDisabled, busy: loading }}
      style={({ pressed }) => [
        styles.base,
        {
          backgroundColor: v.bg,
          borderColor: v.border ?? "transparent",
          borderWidth: v.border ? 1 : 0,
          height: s.height,
          paddingHorizontal: s.px,
          width: fullWidth ? "100%" : undefined,
          opacity: isDisabled ? 0.55 : pressed ? 0.84 : 1,
        },
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator size="small" color={v.fg} />
      ) : (
        <View style={styles.content}>
          {leftIcon}
          <Text
            style={[
              styles.label,
              { fontFamily: fonts.bold, color: v.fg, fontSize: s.fontSize },
            ]}
            numberOfLines={1}
            ellipsizeMode="tail"
          >
            {label}
          </Text>
        </View>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: {
    borderRadius: SARAI_V2_RADIUS.lg,
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
  },
  content: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: SARAI_V2_SPACING.xs + 2,
    maxWidth: "100%",
    minWidth: 0,
  },
  label: {
    letterSpacing: -0.1,
    flexShrink: 1,
  },
});
