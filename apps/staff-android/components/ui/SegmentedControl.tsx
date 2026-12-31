import { Pressable, StyleSheet, Text, View } from "react-native";
import {
  SARAI_V2_COLORS,
  SARAI_V2_RADIUS,
} from "@sarai/shared";
import { useI18n } from "../../lib/i18n";

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
}

export interface SegmentedControlProps<T extends string> {
  options: ReadonlyArray<SegmentedOption<T>>;
  value: T;
  onChange: (value: T) => void;
}

export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
}: SegmentedControlProps<T>) {
  const { fonts } = useI18n();
  return (
    <View style={styles.track} accessibilityRole="tablist">
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <Pressable
            key={opt.value}
            onPress={() => onChange(opt.value)}
            accessibilityRole="tab"
            accessibilityState={{ selected: active }}
            style={[styles.item, active && styles.itemActive]}
          >
            <Text
              style={[
                styles.label,
                { fontFamily: active ? fonts.extrabold : fonts.semibold },
                active && styles.labelActive,
              ]}
              numberOfLines={1}
            >
              {opt.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  track: {
    flexDirection: "row",
    backgroundColor: SARAI_V2_COLORS.subtle,
    borderRadius: SARAI_V2_RADIUS.lg,
    padding: 4,
    gap: 4,
  },
  item: {
    flex: 1,
    minHeight: 34,
    borderRadius: SARAI_V2_RADIUS.sm + 1,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 8,
  },
  itemActive: {
    backgroundColor: SARAI_V2_COLORS.surface,
    shadowColor: "#0F172A",
    shadowOpacity: 0.06,
    shadowOffset: { width: 0, height: 1 },
    shadowRadius: 3,
    elevation: 1,
  },
  label: {
    fontSize: 12,
    color: SARAI_V2_COLORS.inkSecondary,
  },
  labelActive: {
    color: SARAI_V2_COLORS.brandPrimary,
  },
});
