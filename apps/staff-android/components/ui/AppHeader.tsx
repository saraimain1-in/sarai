import type { ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { ArrowLeft } from "lucide-react-native";
import {
  SARAI_V2_COLORS,
  SARAI_V2_RADIUS,
  SARAI_V2_SPACING,
} from "@sarai/shared";
import { useI18n } from "../../lib/i18n";

export interface AppHeaderProps {
  title: string;
  subtitle?: string;
  onBack?: () => void;
  right?: ReactNode;
}

export function AppHeader({ title, subtitle, onBack, right }: AppHeaderProps) {
  const { fonts } = useI18n();
  return (
    <View style={styles.container}>
      <View style={styles.left}>
        {onBack ? (
          <Pressable
            onPress={onBack}
            accessibilityRole="button"
            accessibilityLabel="Go back"
            hitSlop={8}
            style={({ pressed }) => [styles.backBtn, pressed && styles.pressed]}
          >
            <ArrowLeft size={18} color={SARAI_V2_COLORS.inkPrimary} strokeWidth={2.2} />
          </Pressable>
        ) : null}
        <View style={styles.titles}>
          <Text style={[styles.title, { fontFamily: fonts.extrabold }]} numberOfLines={1}>
            {title}
          </Text>
          {subtitle ? (
            <Text style={[styles.subtitle, { fontFamily: fonts.medium }]} numberOfLines={1}>
              {subtitle}
            </Text>
          ) : null}
        </View>
      </View>
      {right ? <View style={styles.right}>{right}</View> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: SARAI_V2_SPACING.lg,
    paddingTop: SARAI_V2_SPACING.sm,
    paddingBottom: SARAI_V2_SPACING.md,
    gap: SARAI_V2_SPACING.sm,
  },
  left: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: SARAI_V2_SPACING.sm + 2,
    minWidth: 0,
  },
  backBtn: {
    width: 36,
    height: 36,
    borderRadius: SARAI_V2_RADIUS.md,
    backgroundColor: SARAI_V2_COLORS.surface,
    borderWidth: 1,
    borderColor: SARAI_V2_COLORS.borderSubtle,
    alignItems: "center",
    justifyContent: "center",
  },
  pressed: {
    opacity: 0.72,
  },
  titles: {
    flex: 1,
    minWidth: 0,
  },
  title: {
    fontSize: 18,
    color: SARAI_V2_COLORS.inkPrimary,
    letterSpacing: -0.3,
  },
  subtitle: {
    fontSize: 12,
    color: SARAI_V2_COLORS.inkSecondary,
    marginTop: 1,
  },
  right: {
    flexDirection: "row",
    alignItems: "center",
    gap: SARAI_V2_SPACING.xs + 2,
  },
});
