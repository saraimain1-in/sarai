import type { ReactNode } from "react";
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { X } from "lucide-react-native";
import {
  SARAI_V2_COLORS,
  SARAI_V2_RADIUS,
  SARAI_V2_SPACING,
} from "@sarai/shared";
import { useI18n } from "../../lib/i18n";

export interface BottomSheetProps {
  visible: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  children: ReactNode;
  footer?: ReactNode;
}

export function BottomSheet({
  visible,
  onClose,
  title,
  subtitle,
  children,
  footer,
}: BottomSheetProps) {
  const { fonts } = useI18n();
  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={onClose}
    >
      <KeyboardAvoidingView
        style={styles.overlay}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <Pressable style={styles.backdrop} onPress={onClose} accessibilityLabel="Close sheet" />
        <View style={styles.sheet}>
          <View style={styles.handle} />
          <View style={styles.header}>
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
            <Pressable
              onPress={onClose}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel="Close"
              style={({ pressed }) => [styles.closeBtn, pressed && { opacity: 0.7 }]}
            >
              <X size={18} color={SARAI_V2_COLORS.inkSecondary} strokeWidth={2.2} />
            </Pressable>
          </View>
          <ScrollView
            style={styles.scroll}
            contentContainerStyle={styles.body}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
          >
            {children}
          </ScrollView>
          {footer ? <View style={styles.footer}>{footer}</View> : null}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    justifyContent: "flex-end",
  },
  backdrop: {
    ...StyleSheet.absoluteFill,
    backgroundColor: "rgba(15, 23, 42, 0.45)",
  },
  sheet: {
    backgroundColor: SARAI_V2_COLORS.surface,
    borderTopLeftRadius: SARAI_V2_RADIUS.sheet,
    borderTopRightRadius: SARAI_V2_RADIUS.sheet,
    maxHeight: "88%",
    paddingTop: SARAI_V2_SPACING.sm,
  },
  handle: {
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: SARAI_V2_COLORS.borderStrong,
    alignSelf: "center",
    marginBottom: SARAI_V2_SPACING.sm,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: SARAI_V2_SPACING.lg,
    paddingBottom: SARAI_V2_SPACING.md,
    borderBottomWidth: 1,
    borderBottomColor: SARAI_V2_COLORS.borderSubtle,
    gap: SARAI_V2_SPACING.sm,
  },
  titles: {
    flex: 1,
    minWidth: 0,
  },
  title: {
    fontSize: 17,
    color: SARAI_V2_COLORS.inkPrimary,
  },
  subtitle: {
    fontSize: 12,
    color: SARAI_V2_COLORS.inkSecondary,
    marginTop: 1,
  },
  closeBtn: {
    width: 34,
    height: 34,
    borderRadius: SARAI_V2_RADIUS.pill,
    backgroundColor: SARAI_V2_COLORS.subtle,
    alignItems: "center",
    justifyContent: "center",
  },
  scroll: {
    flexGrow: 0,
  },
  body: {
    paddingHorizontal: SARAI_V2_SPACING.lg,
    paddingVertical: SARAI_V2_SPACING.md,
    gap: SARAI_V2_SPACING.md,
  },
  footer: {
    borderTopWidth: 1,
    borderTopColor: SARAI_V2_COLORS.borderSubtle,
    paddingHorizontal: SARAI_V2_SPACING.lg,
    paddingVertical: SARAI_V2_SPACING.md,
  },
});
