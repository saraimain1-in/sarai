import { useState } from "react";
import {
  StyleSheet,
  Text,
  TextInput,
  View,
  type TextInputProps,
} from "react-native";
import {
  SARAI_V2_COLORS,
  SARAI_V2_RADIUS,
  SARAI_V2_SPACING,
} from "@sarai/shared";
import { useI18n } from "../../lib/i18n";

export interface InputProps extends TextInputProps {
  label?: string;
  hint?: string;
  prefix?: string;
  error?: string | null;
}

export function Input({
  label,
  hint,
  prefix,
  error,
  multiline,
  style,
  onFocus,
  onBlur,
  ...rest
}: InputProps) {
  const { fonts } = useI18n();
  const [focused, setFocused] = useState(false);

  return (
    <View style={styles.wrap}>
      {label || hint ? (
        <View style={styles.labelRow}>
          {label ? <Text style={[styles.label, { fontFamily: fonts.semibold }]}>{label}</Text> : <View />}
          {hint ? <Text style={[styles.hint, { fontFamily: fonts.medium }]}>{hint}</Text> : null}
        </View>
      ) : null}
      <View
        style={[
          styles.field,
          multiline && styles.multilineField,
          focused && styles.fieldFocused,
          error ? styles.fieldError : null,
        ]}
      >
        {prefix ? (
          <View style={styles.prefixWrap}>
            <Text style={[styles.prefix, { fontFamily: fonts.bold }]}>{prefix}</Text>
            <View style={styles.divider} />
          </View>
        ) : null}
        <TextInput
          {...rest}
          multiline={multiline}
          selectionColor="#93C5FD"
          placeholderTextColor={SARAI_V2_COLORS.inkMuted}
          style={[styles.input, { fontFamily: fonts.medium }, multiline && styles.multilineInput, style]}
          onFocus={(e) => {
            setFocused(true);
            onFocus?.(e);
          }}
          onBlur={(e) => {
            setFocused(false);
            onBlur?.(e);
          }}
        />
      </View>
      {error ? <Text style={[styles.errorText, { fontFamily: fonts.medium }]}>{error}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    gap: 5,
  },
  labelRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  label: {
    fontSize: 12,
    color: SARAI_V2_COLORS.inkSecondary,
  },
  hint: {
    fontSize: 11,
    color: SARAI_V2_COLORS.inkMuted,
  },
  field: {
    flexDirection: "row",
    alignItems: "center",
    minHeight: 44,
    paddingHorizontal: SARAI_V2_SPACING.md,
    borderRadius: SARAI_V2_RADIUS.md,
    backgroundColor: SARAI_V2_COLORS.subtle,
    borderWidth: 1,
    borderColor: SARAI_V2_COLORS.borderSubtle,
    gap: SARAI_V2_SPACING.sm,
  },
  multilineField: {
    alignItems: "flex-start",
    paddingVertical: SARAI_V2_SPACING.sm + 2,
    minHeight: 76,
  },
  fieldFocused: {
    borderColor: "#93C5FD",
    borderWidth: 1.5,
    backgroundColor: SARAI_V2_COLORS.surface,
  },
  fieldError: {
    borderColor: SARAI_V2_COLORS.red,
    borderWidth: 1.5,
  },
  prefixWrap: {
    flexDirection: "row",
    alignItems: "center",
    gap: SARAI_V2_SPACING.sm,
  },
  prefix: {
    fontSize: 13,
    color: SARAI_V2_COLORS.inkPrimary,
  },
  divider: {
    width: 1,
    height: 18,
    backgroundColor: SARAI_V2_COLORS.borderStrong,
  },
  input: {
    flex: 1,
    fontSize: 14,
    color: SARAI_V2_COLORS.inkPrimary,
    paddingVertical: 0,
  },
  multilineInput: {
    textAlignVertical: "top",
    minHeight: 56,
  },
  errorText: {
    fontSize: 11,
    color: SARAI_V2_COLORS.red,
  },
});
