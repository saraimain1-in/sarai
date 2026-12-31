import type { ReactNode } from "react";
import {
  Pressable,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import { X } from "lucide-react-native";
import {
  SARAI_V2_COLORS,
  SARAI_V2_RADIUS,
} from "@sarai/shared";
import { useI18n } from "../../lib/i18n";

export type PillTone =
  | "brand"
  | "green"
  | "blue"
  | "purple"
  | "amber"
  | "red"
  | "neutral"
  | "dark";

const TONE_MAP: Record<PillTone, { bg: string; fg: string; border?: string }> = {
  brand: { bg: SARAI_V2_COLORS.brandPrimarySoft, fg: SARAI_V2_COLORS.brandPrimary },
  green: { bg: SARAI_V2_COLORS.greenSoft, fg: SARAI_V2_COLORS.green },
  blue: { bg: SARAI_V2_COLORS.blueSoft, fg: SARAI_V2_COLORS.blue },
  purple: { bg: SARAI_V2_COLORS.purpleSoft, fg: SARAI_V2_COLORS.purple },
  amber: { bg: SARAI_V2_COLORS.amberSoft, fg: SARAI_V2_COLORS.amber },
  red: { bg: SARAI_V2_COLORS.redSoft, fg: SARAI_V2_COLORS.red },
  neutral: {
    bg: SARAI_V2_COLORS.subtle,
    fg: SARAI_V2_COLORS.inkSecondary,
    border: SARAI_V2_COLORS.borderSubtle,
  },
  dark: { bg: SARAI_V2_COLORS.inkPrimary, fg: SARAI_V2_COLORS.white },
};

export interface PillProps {
  label: string;
  tone?: PillTone;
  size?: "sm" | "md";
  solid?: boolean;
  leftIcon?: ReactNode;
  onPress?: () => void;
  onRemove?: () => void;
  style?: StyleProp<ViewStyle>;
}

export function Pill({
  label,
  tone = "neutral",
  size = "sm",
  solid = false,
  leftIcon,
  onPress,
  onRemove,
  style,
}: PillProps) {
  const { fonts } = useI18n();
  const base = TONE_MAP[tone];
  const bg = solid && tone !== "neutral" && tone !== "dark" ? base.fg : base.bg;
  const fg = solid && tone !== "neutral" && tone !== "dark" ? SARAI_V2_COLORS.white : base.fg;

  const content = (
    <View
      style={[
        styles.pill,
        size === "md" ? styles.md : styles.sm,
        {
          backgroundColor: bg,
          borderColor: !solid && base.border ? base.border : "transparent",
          borderWidth: !solid && base.border ? 1 : 0,
        },
        style,
      ]}
    >
      {leftIcon}
      <Text
        style={[
          size === "md" ? styles.labelMd : styles.labelSm,
          { fontFamily: fonts.bold, color: fg },
        ]}
        numberOfLines={1}
      >
        {label}
      </Text>
      {onRemove ? (
        <Pressable
          onPress={onRemove}
          hitSlop={6}
          accessibilityRole="button"
          accessibilityLabel={`Remove ${label}`}
        >
          <X size={size === "md" ? 13 : 11} color={fg} strokeWidth={2.5} />
        </Pressable>
      ) : null}
    </View>
  );

  if (onPress) {
    return (
      <Pressable
        onPress={onPress}
        accessibilityRole="button"
        accessibilityLabel={label}
        style={({ pressed }) => pressed && styles.pressed}
      >
        {content}
      </Pressable>
    );
  }

  return content;
}

const styles = StyleSheet.create({
  pill: {
    flexDirection: "row",
    alignItems: "center",
    borderRadius: SARAI_V2_RADIUS.pill,
    gap: 4,
    alignSelf: "flex-start",
  },
  sm: {
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  md: {
    paddingHorizontal: 11,
    paddingVertical: 6,
  },
  labelSm: {
    fontSize: 10,
  },
  labelMd: {
    fontSize: 12,
  },
  pressed: {
    opacity: 0.78,
  },
});
