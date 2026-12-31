import type { ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import {
  SARAI_V2_COLORS,
  SARAI_V2_RADIUS,
  SARAI_V2_SPACING,
} from "@sarai/shared";
import { useI18n } from "../../lib/i18n";

export type AlertBannerTone = "brand" | "blue" | "amber" | "green" | "red";

const TONES: Record<
  AlertBannerTone,
  { bg: string; border: string; title: string; body: string; ctaBg: string; ctaFg: string }
> = {
  brand: {
    bg: SARAI_V2_COLORS.brandPrimary,
    border: SARAI_V2_COLORS.brandPrimary,
    title: SARAI_V2_COLORS.white,
    body: SARAI_V2_COLORS.brandPrimarySoft,
    ctaBg: SARAI_V2_COLORS.white,
    ctaFg: SARAI_V2_COLORS.brandPrimary,
  },
  blue: {
    bg: SARAI_V2_COLORS.blueSoft,
    border: SARAI_V2_COLORS.blue,
    title: SARAI_V2_COLORS.blue,
    body: SARAI_V2_COLORS.inkPrimary,
    ctaBg: SARAI_V2_COLORS.blue,
    ctaFg: SARAI_V2_COLORS.white,
  },
  amber: {
    bg: SARAI_V2_COLORS.amberSoft,
    border: SARAI_V2_COLORS.amber,
    title: SARAI_V2_COLORS.amber,
    body: SARAI_V2_COLORS.inkPrimary,
    ctaBg: SARAI_V2_COLORS.green,
    ctaFg: SARAI_V2_COLORS.white,
  },
  green: {
    bg: SARAI_V2_COLORS.greenSoft,
    border: SARAI_V2_COLORS.green,
    title: SARAI_V2_COLORS.green,
    body: SARAI_V2_COLORS.inkPrimary,
    ctaBg: SARAI_V2_COLORS.green,
    ctaFg: SARAI_V2_COLORS.white,
  },
  red: {
    bg: SARAI_V2_COLORS.redSoft,
    border: SARAI_V2_COLORS.red,
    title: SARAI_V2_COLORS.red,
    body: SARAI_V2_COLORS.inkPrimary,
    ctaBg: SARAI_V2_COLORS.red,
    ctaFg: SARAI_V2_COLORS.white,
  },
};

export interface AlertBannerProps {
  tone?: AlertBannerTone;
  eyebrow?: string;
  title: string;
  subtitle?: string;
  leftIcon?: ReactNode;
  actionLabel?: string;
  onAction?: () => void;
  onPress?: () => void;
}

export function AlertBanner({
  tone = "blue",
  eyebrow,
  title,
  subtitle,
  leftIcon,
  actionLabel,
  onAction,
  onPress,
}: AlertBannerProps) {
  const { fonts } = useI18n();
  const t = TONES[tone];

  const mainContent = (
    <>
      {leftIcon ? <View style={styles.iconWrap}>{leftIcon}</View> : null}
      <View style={styles.textWrap}>
        {eyebrow ? (
          <Text
            style={[styles.eyebrow, { fontFamily: fonts.extrabold, color: t.title }]}
            numberOfLines={1}
          >
            {eyebrow}
          </Text>
        ) : null}
        <Text
          style={[
            styles.title,
            { fontFamily: fonts.extrabold, color: eyebrow ? t.body : t.title },
          ]}
          numberOfLines={1}
        >
          {title}
        </Text>
        {subtitle ? (
          <Text
            style={[styles.subtitle, { fontFamily: fonts.medium, color: t.body }]}
            numberOfLines={2}
          >
            {subtitle}
          </Text>
        ) : null}
      </View>
    </>
  );

  // Never nest <Pressable> inside <Pressable> (causes invalid nested <button> DOM on React Native Web).
  return (
    <View
      style={[
        styles.container,
        { backgroundColor: t.bg, borderColor: t.border },
      ]}
    >
      {onPress ? (
        <Pressable
          onPress={onPress}
          accessibilityRole="button"
          style={({ pressed }) => [styles.mainPressable, pressed && { opacity: 0.85 }]}
        >
          {mainContent}
        </Pressable>
      ) : (
        <View style={styles.mainPressable}>{mainContent}</View>
      )}
      {actionLabel && onAction ? (
        <Pressable
          onPress={onAction}
          accessibilityRole="button"
          accessibilityLabel={actionLabel}
          style={({ pressed }) => [
            styles.cta,
            { backgroundColor: t.ctaBg, opacity: pressed ? 0.8 : 1 },
          ]}
        >
          <Text style={[styles.ctaLabel, { fontFamily: fonts.bold, color: t.ctaFg }]}>
            {actionLabel}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: "row",
    alignItems: "center",
    borderRadius: SARAI_V2_RADIUS.lg,
    borderWidth: 1,
    padding: SARAI_V2_SPACING.md,
    gap: SARAI_V2_SPACING.sm + 2,
  },
  mainPressable: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: SARAI_V2_SPACING.sm + 2,
    minWidth: 0,
  },
  iconWrap: {
    width: 34,
    height: 34,
    borderRadius: SARAI_V2_RADIUS.md,
    backgroundColor: "rgba(255,255,255,0.22)",
    alignItems: "center",
    justifyContent: "center",
  },
  textWrap: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  eyebrow: {
    fontSize: 10,
    letterSpacing: 0.6,
  },
  title: {
    fontSize: 13.5,
  },
  subtitle: {
    fontSize: 11.5,
    lineHeight: 15,
  },
  cta: {
    borderRadius: SARAI_V2_RADIUS.pill,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  ctaLabel: {
    fontSize: 12,
  },
});
