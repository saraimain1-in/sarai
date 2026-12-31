import { useState } from "react";
import { Modal, Pressable, StyleSheet, Text, View } from "react-native";
import { Info, X } from "lucide-react-native";
import { SARAI_V2_COLORS, SARAI_V2_RADIUS } from "@sarai/shared";
import { Button } from "./ui";
import { useI18n } from "../lib/i18n";

export interface InfoTipButtonProps {
  title: string;
  body: string;
  variant?: "dark" | "light";
}

/**
 * Compact rounded (i) info button opening a clean Daylight Blue help modal.
 */
export function InfoTipButton({
  title,
  body,
  variant = "light",
}: InfoTipButtonProps) {
  const [open, setOpen] = useState(false);
  const { fonts, t } = useI18n();
  const isDark = variant === "dark";

  return (
    <>
      <Pressable
        onPress={() => setOpen(true)}
        hitSlop={6}
        accessibilityRole="button"
        accessibilityLabel={title}
        style={[styles.btn, isDark ? styles.btnDark : styles.btnLight]}
      >
        <Info size={15} color={isDark ? "#FFFFFF" : SARAI_V2_COLORS.inkSecondary} />
      </Pressable>

      <Modal
        visible={open}
        transparent
        animationType="fade"
        onRequestClose={() => setOpen(false)}
      >
        <Pressable style={styles.backdrop} onPress={() => setOpen(false)}>
          <Pressable style={styles.sheet} onPress={(e) => e.stopPropagation()}>
            <View style={styles.header}>
              <View style={styles.headerLeft}>
                <Info size={16} color={SARAI_V2_COLORS.brandPrimary} />
                <Text style={[styles.eyebrow, { fontFamily: fonts.bold }]}>
                  {t("info.eyebrow")}
                </Text>
              </View>
              <Pressable onPress={() => setOpen(false)} hitSlop={8}>
                <X size={18} color={SARAI_V2_COLORS.inkSecondary} />
              </Pressable>
            </View>
            <View style={styles.body}>
              <Text style={[styles.title, { fontFamily: fonts.extrabold }]}>{title}</Text>
              <Text style={[styles.desc, { fontFamily: fonts.medium }]}>{body}</Text>
              <Button
                label={t("info.gotIt")}
                variant="primary"
                size="md"
                onPress={() => setOpen(false)}
              />
            </View>
          </Pressable>
        </Pressable>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  btn: {
    width: 34,
    height: 34,
    borderRadius: SARAI_V2_RADIUS.md,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
  },
  btnLight: {
    backgroundColor: SARAI_V2_COLORS.surface,
    borderColor: SARAI_V2_COLORS.borderSubtle,
  },
  btnDark: {
    backgroundColor: "rgba(255,255,255,0.12)",
    borderColor: "rgba(255,255,255,0.22)",
  },
  backdrop: {
    flex: 1,
    backgroundColor: "rgba(15, 23, 42, 0.45)",
    alignItems: "center",
    justifyContent: "center",
    padding: 20,
  },
  sheet: {
    width: "100%",
    maxWidth: 380,
    backgroundColor: SARAI_V2_COLORS.surface,
    borderRadius: SARAI_V2_RADIUS.card,
    overflow: "hidden",
    borderWidth: 1,
    borderColor: SARAI_V2_COLORS.borderSubtle,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: SARAI_V2_COLORS.brandPrimarySoft,
  },
  headerLeft: { flexDirection: "row", alignItems: "center", gap: 7 },
  eyebrow: { fontSize: 11, color: SARAI_V2_COLORS.brandPrimary },
  body: { padding: 18, gap: 10 },
  title: { fontSize: 17, color: SARAI_V2_COLORS.inkPrimary },
  desc: { fontSize: 13.5, lineHeight: 20, color: SARAI_V2_COLORS.inkSecondary },
});
