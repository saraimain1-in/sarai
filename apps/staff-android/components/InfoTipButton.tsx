import { useState } from "react";
import { Modal, Pressable, StyleSheet, Text, View } from "react-native";
import { Info, X } from "lucide-react-native";
import { SARAI_COLORS, SARAI_RADIUS } from "@sarai/shared";
import { useI18n } from "../lib/i18n";

export interface InfoTipButtonProps {
  title: string;
  body: string;
  variant?: "dark" | "light";
}

/**
 * Compact 0px `(i)` info icon that opens a short, plain-language explanation modal
 * for hotel owners & staff. Fully localized via useI18n().
 */
export function InfoTipButton({
  title,
  body,
  variant = "dark",
}: InfoTipButtonProps) {
  const [open, setOpen] = useState(false);
  const { t } = useI18n();
  const isLight = variant === "light";

  return (
    <>
      <Pressable
        onPress={() => setOpen(true)}
        hitSlop={6}
        accessibilityRole="button"
        accessibilityLabel={title}
        style={[styles.btn, isLight ? styles.btnLight : styles.btnDark]}
      >
        <Info size={14} color={isLight ? SARAI_COLORS.inkPrimary : "#FFFFFF"} />
      </Pressable>

      <Modal
        visible={open}
        transparent
        animationType="fade"
        onRequestClose={() => setOpen(false)}
      >
        <View style={styles.backdrop}>
          <View style={styles.sheet}>
            <View style={styles.header}>
              <View style={styles.headerLeft}>
                <Info size={14} color="#FCD34D" />
                <Text style={styles.eyebrow}>{t("info.eyebrow")}</Text>
              </View>
              <Pressable onPress={() => setOpen(false)} hitSlop={8}>
                <X size={16} color="#FFFFFF" />
              </Pressable>
            </View>
            <View style={styles.body}>
              <Text style={styles.title}>{title}</Text>
              <Text style={styles.desc}>{body}</Text>
              <Pressable
                onPress={() => setOpen(false)}
                style={styles.closeBtn}
              >
                <Text style={styles.closeBtnText}>{t("info.gotIt")}</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  btn: {
    width: 28,
    height: 28,
    borderWidth: 1,
    borderRadius: SARAI_RADIUS.none,
    alignItems: "center",
    justifyContent: "center",
  },
  btnDark: {
    backgroundColor: "#18181B",
    borderColor: SARAI_COLORS.hairlineDark,
  },
  btnLight: {
    backgroundColor: "#FAFAFA",
    borderColor: SARAI_COLORS.dividerLight,
  },
  backdrop: {
    flex: 1,
    backgroundColor: "rgba(10,10,10,0.75)",
    justifyContent: "center",
    alignItems: "center",
    padding: 20,
  },
  sheet: {
    width: "100%",
    maxWidth: 360,
    backgroundColor: "#FFFFFF",
    borderWidth: 1,
    borderColor: SARAI_COLORS.canvasDark,
    borderRadius: SARAI_RADIUS.none,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    backgroundColor: SARAI_COLORS.canvasDark,
    paddingHorizontal: 14,
    paddingVertical: 11,
  },
  headerLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
  },
  eyebrow: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 10,
    letterSpacing: 1.2,
    color: "#FFFFFF",
  },
  body: {
    padding: 16,
  },
  title: {
    fontFamily: "PlusJakartaSans_800ExtraBold",
    fontSize: 16,
    color: SARAI_COLORS.inkPrimary,
    marginBottom: 8,
  },
  desc: {
    fontFamily: "PlusJakartaSans_400Regular",
    fontSize: 13,
    lineHeight: 20,
    color: SARAI_COLORS.inkSecondary,
    marginBottom: 16,
  },
  closeBtn: {
    backgroundColor: SARAI_COLORS.canvasDark,
    paddingVertical: 11,
    alignItems: "center",
  },
  closeBtnText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 11,
    letterSpacing: 1,
    color: "#FFFFFF",
  },
});
