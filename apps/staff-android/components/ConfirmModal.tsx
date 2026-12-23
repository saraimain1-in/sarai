import { Modal, Pressable, StyleSheet, Text, View } from "react-native";
import { SARAI_COLORS, SARAI_RADIUS } from "@sarai/shared";
import { useI18n } from "../lib/i18n";

interface ConfirmModalProps {
  visible: boolean;
  eyebrow?: string;
  title: string;
  body: string;
  confirmLabel?: string;
  declineLabel?: string;
  destructive?: boolean;
  busy?: boolean;
  onConfirm: () => void;
  onDecline: () => void;
}

/**
 * Reusable sharp 0px CRED confirmation modal.
 * Works identically on Android AND Chrome Desktop (unlike Alert.alert on web).
 */
export function ConfirmModal({
  visible,
  eyebrow,
  title,
  body,
  confirmLabel,
  declineLabel,
  destructive = false,
  busy = false,
  onConfirm,
  onDecline,
}: ConfirmModalProps) {
  const { t } = useI18n();
  const resolvedEyebrow = eyebrow ?? t("common.confirm");
  const resolvedConfirm = confirmLabel ?? t("common.confirm");
  const resolvedDecline = declineLabel ?? t("common.decline");
  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onDecline}
    >
      <View style={styles.backdrop}>
        <View style={styles.card}>
          <View
            style={[
              styles.headerBand,
              destructive && { backgroundColor: SARAI_COLORS.crimsonBg },
            ]}
          >
            <Text style={styles.eyebrow}>{resolvedEyebrow}</Text>
          </View>
          <View style={styles.content}>
            <Text style={styles.title}>{title}</Text>
            <Text style={styles.body}>{body}</Text>

            <View style={styles.actions}>
              <Pressable
                disabled={busy}
                onPress={onDecline}
                style={styles.declineBtn}
              >
                <Text style={styles.declineText}>{resolvedDecline}</Text>
              </Pressable>
              <Pressable
                disabled={busy}
                onPress={onConfirm}
                style={[
                  styles.confirmBtn,
                  destructive && { backgroundColor: SARAI_COLORS.crimsonBg },
                  busy && { opacity: 0.6 },
                ]}
              >
                <Text style={styles.confirmText}>
                  {busy ? t("auth.wait") : resolvedConfirm}
                </Text>
              </Pressable>
            </View>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: "rgba(0, 0, 0, 0.72)",
    alignItems: "center",
    justifyContent: "center",
    padding: 20,
  },
  card: {
    width: "100%",
    maxWidth: 380,
    backgroundColor: "#FFFFFF",
    borderWidth: 1,
    borderColor: SARAI_COLORS.inkPrimary,
    borderRadius: SARAI_RADIUS.none,
  },
  headerBand: {
    backgroundColor: SARAI_COLORS.canvasDark,
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  eyebrow: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 10,
    letterSpacing: 1.5,
    color: "#FFFFFF",
  },
  content: {
    padding: 18,
  },
  title: {
    fontFamily: "PlusJakartaSans_800ExtraBold",
    fontSize: 18,
    letterSpacing: -0.4,
    color: SARAI_COLORS.inkPrimary,
    marginBottom: 8,
  },
  body: {
    fontFamily: "PlusJakartaSans_400Regular",
    fontSize: 13,
    lineHeight: 19,
    color: SARAI_COLORS.inkSecondary,
    marginBottom: 18,
  },
  actions: {
    flexDirection: "row",
    gap: 10,
  },
  declineBtn: {
    flex: 1,
    borderWidth: 1,
    borderColor: SARAI_COLORS.inkPrimary,
    paddingVertical: 12,
    alignItems: "center",
    borderRadius: SARAI_RADIUS.none,
  },
  declineText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 11,
    letterSpacing: 0.9,
    color: SARAI_COLORS.inkPrimary,
  },
  confirmBtn: {
    flex: 1,
    backgroundColor: SARAI_COLORS.canvasDark,
    paddingVertical: 12,
    alignItems: "center",
    borderRadius: SARAI_RADIUS.none,
  },
  confirmText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 11,
    letterSpacing: 0.9,
    color: "#FFFFFF",
  },
});
