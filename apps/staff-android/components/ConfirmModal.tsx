import { Modal, Pressable, StyleSheet, Text, View } from "react-native";
import { SARAI_V2_COLORS, SARAI_V2_RADIUS } from "@sarai/shared";
import { Button } from "./ui";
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
 * Daylight Blue rounded confirmation modal.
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
  const { fonts, t } = useI18n();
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
      <Pressable style={styles.backdrop} onPress={onDecline}>
        <Pressable style={styles.card} onPress={(e) => e.stopPropagation()}>
          <View
            style={[
              styles.headerBand,
              destructive && { backgroundColor: SARAI_V2_COLORS.redSoft },
            ]}
          >
            <Text
              style={[
                styles.eyebrow,
                {
                  fontFamily: fonts.bold,
                  color: destructive ? SARAI_V2_COLORS.red : SARAI_V2_COLORS.brandPrimary,
                },
              ]}
            >
              {resolvedEyebrow}
            </Text>
          </View>
          <View style={styles.content}>
            <Text style={[styles.title, { fontFamily: fonts.extrabold }]}>{title}</Text>
            <Text style={[styles.body, { fontFamily: fonts.medium }]}>{body}</Text>

            <View style={styles.actions}>
              <Button
                label={resolvedDecline}
                variant="outline"
                size="md"
                disabled={busy}
                style={{ flex: 1 }}
                onPress={onDecline}
              />
              <Button
                label={resolvedConfirm}
                variant={destructive ? "danger" : "primary"}
                size="md"
                loading={busy}
                style={{ flex: 1 }}
                onPress={onConfirm}
              />
            </View>
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: "rgba(15, 23, 42, 0.48)",
    alignItems: "center",
    justifyContent: "center",
    padding: 20,
  },
  card: {
    width: "100%",
    maxWidth: 380,
    backgroundColor: SARAI_V2_COLORS.surface,
    borderRadius: SARAI_V2_RADIUS.card,
    overflow: "hidden",
    borderWidth: 1,
    borderColor: SARAI_V2_COLORS.borderSubtle,
  },
  headerBand: {
    backgroundColor: SARAI_V2_COLORS.brandPrimarySoft,
    paddingHorizontal: 18,
    paddingVertical: 11,
  },
  eyebrow: {
    fontSize: 11,
    letterSpacing: 0.4,
  },
  content: {
    padding: 18,
    gap: 10,
  },
  title: {
    fontSize: 18,
    color: SARAI_V2_COLORS.inkPrimary,
  },
  body: {
    fontSize: 13.5,
    lineHeight: 20,
    color: SARAI_V2_COLORS.inkSecondary,
  },
  actions: {
    flexDirection: "row",
    gap: 10,
    marginTop: 6,
  },
});
