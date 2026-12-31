import type { ReactNode } from "react";
import {
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  View,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { SARAI_V2_COLORS, SARAI_V2_SPACING } from "@sarai/shared";

export interface ScreenShellProps {
  children: ReactNode;
  header?: ReactNode;
  footer?: ReactNode;
  scroll?: boolean;
  backgroundColor?: string;
  contentContainerStyle?: StyleProp<ViewStyle>;
  horizontalPadding?: number;
  keyboardAvoiding?: boolean;
  onEndReached?: () => void;
}

export function ScreenShell({
  children,
  header,
  footer,
  scroll = true,
  backgroundColor = SARAI_V2_COLORS.canvas,
  contentContainerStyle,
  horizontalPadding = SARAI_V2_SPACING.lg,
  keyboardAvoiding = false,
  onEndReached,
}: ScreenShellProps) {
  const body = scroll ? (
    <ScrollView
      style={styles.flex}
      contentContainerStyle={[
        styles.scrollContent,
        { paddingHorizontal: horizontalPadding },
        contentContainerStyle,
      ]}
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
      scrollEventThrottle={120}
      onScroll={
        onEndReached
          ? ({ nativeEvent }) => {
              const { layoutMeasurement, contentOffset, contentSize } = nativeEvent;
              if (layoutMeasurement.height + contentOffset.y >= contentSize.height - 180) {
                onEndReached();
              }
            }
          : undefined
      }
    >
      {children}
    </ScrollView>
  ) : (
    <View
      style={[
        styles.flex,
        { paddingHorizontal: horizontalPadding },
        contentContainerStyle,
      ]}
    >
      {children}
    </View>
  );

  const inner = (
    <View style={styles.flex}>
      {header}
      {body}
      {footer ? <View style={styles.footer}>{footer}</View> : null}
    </View>
  );

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor }]} edges={["top", "left", "right"]}>
      {keyboardAvoiding ? (
        <KeyboardAvoidingView
          style={styles.flex}
          behavior={Platform.OS === "ios" ? "padding" : undefined}
        >
          {inner}
        </KeyboardAvoidingView>
      ) : (
        inner
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: {
    flex: 1,
  },
  flex: {
    flex: 1,
  },
  scrollContent: {
    paddingTop: SARAI_V2_SPACING.xs,
    paddingBottom: SARAI_V2_SPACING.xxl,
    gap: SARAI_V2_SPACING.md,
  },
  footer: {
    backgroundColor: SARAI_V2_COLORS.surface,
    borderTopWidth: 1,
    borderTopColor: SARAI_V2_COLORS.borderSubtle,
    paddingHorizontal: SARAI_V2_SPACING.lg,
    paddingVertical: SARAI_V2_SPACING.md,
  },
});
