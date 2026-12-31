import { Pressable, StyleSheet, View } from "react-native";
import { SARAI_V2_COLORS, SARAI_V2_RADIUS } from "@sarai/shared";

export interface ToggleSwitchProps {
  value: boolean;
  onValueChange: (next: boolean) => void;
  disabled?: boolean;
  accessibilityLabel?: string;
}

export function ToggleSwitch({
  value,
  onValueChange,
  disabled = false,
  accessibilityLabel,
}: ToggleSwitchProps) {
  return (
    <Pressable
      onPress={() => onValueChange(!value)}
      disabled={disabled}
      hitSlop={6}
      accessibilityRole="switch"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ checked: value, disabled }}
      style={[
        styles.track,
        {
          backgroundColor: value ? SARAI_V2_COLORS.green : SARAI_V2_COLORS.borderStrong,
          alignItems: value ? "flex-end" : "flex-start",
          opacity: disabled ? 0.5 : 1,
        },
      ]}
    >
      <View style={styles.thumb} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  track: {
    width: 48,
    height: 28,
    borderRadius: SARAI_V2_RADIUS.pill,
    padding: 3,
    justifyContent: "center",
  },
  thumb: {
    width: 22,
    height: 22,
    borderRadius: SARAI_V2_RADIUS.pill,
    backgroundColor: SARAI_V2_COLORS.white,
    shadowColor: "#0F172A",
    shadowOpacity: 0.16,
    shadowOffset: { width: 0, height: 1 },
    shadowRadius: 2,
    elevation: 2,
  },
});
