import { Pressable, StyleSheet, Text, View } from "react-native";
import { Minus, Plus } from "lucide-react-native";
import {
  SARAI_V2_COLORS,
  SARAI_V2_RADIUS,
} from "@sarai/shared";
import { useI18n } from "../../lib/i18n";

export interface StepperProps {
  label?: string;
  value: number;
  onChange: (next: number) => void;
  min?: number;
  max?: number;
  compact?: boolean;
}

export function Stepper({
  label,
  value,
  onChange,
  min = 0,
  max = 50,
  compact = false,
}: StepperProps) {
  const { fonts } = useI18n();
  const canDec = value > min;
  const canInc = value < max;

  return (
    <View style={[styles.wrap, compact && styles.wrapCompact]}>
      {label ? <Text style={[styles.label, { fontFamily: fonts.bold }]}>{label}</Text> : null}
      <View style={styles.row}>
        <Pressable
          onPress={() => canDec && onChange(value - 1)}
          disabled={!canDec}
          hitSlop={6}
          accessibilityRole="button"
          accessibilityLabel={`Decrease ${label ?? "count"}`}
          style={[
            styles.btn,
            compact && styles.btnCompact,
            !canDec && styles.btnDisabled,
          ]}
        >
          <Minus
            size={compact ? 13 : 15}
            color={canDec ? SARAI_V2_COLORS.inkPrimary : SARAI_V2_COLORS.inkMuted}
            strokeWidth={2.5}
          />
        </Pressable>
        <Text style={[styles.value, { fontFamily: fonts.extrabold }, compact && styles.valueCompact]}>{value}</Text>
        <Pressable
          onPress={() => canInc && onChange(value + 1)}
          disabled={!canInc}
          hitSlop={6}
          accessibilityRole="button"
          accessibilityLabel={`Increase ${label ?? "count"}`}
          style={[
            styles.btn,
            styles.btnPlus,
            compact && styles.btnCompact,
            !canInc && styles.btnDisabled,
          ]}
        >
          <Plus
            size={compact ? 13 : 15}
            color={canInc ? SARAI_V2_COLORS.brandPrimary : SARAI_V2_COLORS.inkMuted}
            strokeWidth={2.5}
          />
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  wrapCompact: {
    flexDirection: "column",
    alignItems: "center",
    backgroundColor: SARAI_V2_COLORS.subtle,
    borderWidth: 1,
    borderColor: SARAI_V2_COLORS.borderSubtle,
    borderRadius: SARAI_V2_RADIUS.md,
    paddingVertical: 8,
    paddingHorizontal: 6,
    gap: 6,
    flex: 1,
  },
  label: {
    fontSize: 12,
    color: SARAI_V2_COLORS.inkSecondary,
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  btn: {
    width: 32,
    height: 32,
    borderRadius: SARAI_V2_RADIUS.sm,
    backgroundColor: SARAI_V2_COLORS.subtle,
    borderWidth: 1,
    borderColor: SARAI_V2_COLORS.borderSubtle,
    alignItems: "center",
    justifyContent: "center",
  },
  btnPlus: {
    backgroundColor: SARAI_V2_COLORS.brandPrimarySoft,
    borderColor: SARAI_V2_COLORS.brandPrimary,
  },
  btnCompact: {
    width: 24,
    height: 24,
  },
  btnDisabled: {
    opacity: 0.45,
  },
  value: {
    fontSize: 17,
    color: SARAI_V2_COLORS.inkPrimary,
    minWidth: 24,
    textAlign: "center",
    fontVariant: ["tabular-nums"],
  },
  valueCompact: {
    fontSize: 15,
    minWidth: 18,
  },
});
