import { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { Check, Clock, X } from "lucide-react-native";
import { SARAI_COLORS, SARAI_RADIUS } from "@sarai/shared";
import { useI18n } from "../lib/i18n";
import { supabase } from "../lib/supabase";

export interface KitchenDelayModalProps {
  visible: boolean;
  hotelId: string | null;
  currentDelayMinutes: number;
  basePrepMinutes: number;
  onUpdated: () => Promise<void> | void;
  onClose: () => void;
}

const PRESETS = [0, 15, 30, 45] as const;
const DURATIONS = [60, 120, 180] as const;

export function KitchenDelayModal({
  visible,
  hotelId,
  currentDelayMinutes,
  basePrepMinutes,
  onUpdated,
  onClose,
}: KitchenDelayModalProps) {
  const { t } = useI18n();
  const [delayMinutes, setDelayMinutes] = useState(currentDelayMinutes);
  const [customInput, setCustomInput] = useState(
    currentDelayMinutes > 0 ? String(currentDelayMinutes) : "",
  );
  const [durationMinutes, setDurationMinutes] = useState(60);
  const [applyToActive, setApplyToActive] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!visible) return;
    setDelayMinutes(currentDelayMinutes);
    setCustomInput(currentDelayMinutes > 0 ? String(currentDelayMinutes) : "");
    setDurationMinutes(60);
    setApplyToActive(true);
    setError(null);
  }, [visible, currentDelayMinutes]);

  const effectiveEta = basePrepMinutes + Math.max(0, Math.min(120, delayMinutes));
  const etaUpper = effectiveEta + (effectiveEta >= 35 ? 10 : 5);

  const handleSelectPreset = (mins: number) => {
    setDelayMinutes(mins);
    setCustomInput(mins === 0 ? "" : String(mins));
    setError(null);
  };

  const handleCustomChange = (val: string) => {
    const digits = val.replace(/[^0-9]/g, "").slice(0, 3);
    setCustomInput(digits);
    const parsed = Number.parseInt(digits || "0", 10);
    setDelayMinutes(Number.isNaN(parsed) ? 0 : Math.min(120, parsed));
    setError(null);
  };

  const handleSave = async () => {
    if (!hotelId) return;
    if (delayMinutes < 0 || delayMinutes > 120) {
      setError(t("delay.invalidMins"));
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const { error: rpcErr } = await supabase.rpc("set_kitchen_busy_delay", {
        p_hotel_id: hotelId,
        p_delay_minutes: delayMinutes,
        p_duration_minutes: durationMinutes,
        p_apply_to_active_orders: delayMinutes > 0 && applyToActive,
      });
      if (rpcErr) {
        throw new Error(rpcErr.message);
      }
      await onUpdated();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("delay.saveError"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View style={styles.sheet}>
          <View style={styles.header}>
            <View style={{ flex: 1 }}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                <Clock size={12} color={SARAI_COLORS.amberAccent} />
                <Text style={styles.eyebrow}>{t("delay.eyebrow")}</Text>
              </View>
              <Text style={styles.title}>{t("delay.title")}</Text>
            </View>
            <Pressable onPress={onClose} style={styles.closeBtn}>
              <X size={16} color="#FFFFFF" />
            </Pressable>
          </View>

          <View style={styles.body}>
            <Text style={styles.sub}>{t("delay.sub")}</Text>

            <View style={styles.presetGrid}>
              {PRESETS.map((mins) => {
                const active = delayMinutes === mins;
                const label =
                  mins === 0
                    ? t("delay.presetNormal")
                    : mins === 15
                      ? t("delay.presetBusy")
                      : mins === 30
                        ? t("delay.presetPacked")
                        : t("delay.presetHeavy");
                return (
                  <Pressable
                    key={mins}
                    onPress={() => handleSelectPreset(mins)}
                    style={[styles.presetBtn, active && styles.presetBtnActive]}
                  >
                    <Text
                      style={[
                        styles.presetText,
                        active && styles.presetTextActive,
                      ]}
                    >
                      {label}
                    </Text>
                    <Text
                      style={[
                        styles.presetSub,
                        active && { color: "#D4D4D8" },
                      ]}
                    >
                      {mins === 0 ? `${basePrepMinutes}m` : `+${mins}m`}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            <Text style={styles.label}>{t("delay.customLabel")}</Text>
            <TextInput
              value={customInput}
              onChangeText={handleCustomChange}
              placeholder="0 – 120"
              placeholderTextColor="#A1A1AA"
              keyboardType="number-pad"
              style={styles.input}
            />

            {delayMinutes > 0 ? (
              <>
                <Text style={[styles.label, { marginTop: 12 }]}>
                  {t("delay.autoResetLabel")}
                </Text>
                <View style={styles.durationRow}>
                  {DURATIONS.map((dur) => {
                    const active = durationMinutes === dur;
                    return (
                      <Pressable
                        key={dur}
                        onPress={() => setDurationMinutes(dur)}
                        style={[
                          styles.durChip,
                          active && styles.durChipActive,
                        ]}
                      >
                        <Text
                          style={[
                            styles.durChipText,
                            active && styles.durChipTextActive,
                          ]}
                        >
                          {dur / 60} {dur === 60 ? "HR" : "HRS"}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>

                <Pressable
                  onPress={() => setApplyToActive((prev) => !prev)}
                  style={styles.checkRow}
                >
                  <View
                    style={[
                      styles.checkbox,
                      applyToActive && styles.checkboxChecked,
                    ]}
                  >
                    {applyToActive ? <Check size={12} color="#FFFFFF" /> : null}
                  </View>
                  <Text style={styles.checkText}>{t("delay.applyToActive")}</Text>
                </Pressable>
              </>
            ) : null}

            <View style={styles.previewBox}>
              <Text style={styles.previewEyebrow}>{t("delay.guestPreview")}</Text>
              <Text style={styles.previewValue}>
                APPROX. {effectiveEta}–{etaUpper} MINS
              </Text>
            </View>

            {error ? <Text style={styles.errorText}>{error}</Text> : null}

            <Pressable
              disabled={saving}
              onPress={() => void handleSave()}
              style={[styles.saveBtn, saving && { opacity: 0.6 }]}
            >
              {saving ? (
                <ActivityIndicator color="#FFFFFF" size="small" />
              ) : (
                <Text style={styles.saveBtnText}>
                  {delayMinutes === 0 ? t("delay.resetBtn") : t("delay.applyBtn", { mins: delayMinutes })}
                </Text>
              )}
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.72)",
    justifyContent: "center",
    alignItems: "center",
    padding: 16,
  },
  sheet: {
    width: "100%",
    maxWidth: 420,
    backgroundColor: "#FFFFFF",
    borderRadius: SARAI_RADIUS.none,
    borderWidth: 1,
    borderColor: SARAI_COLORS.inkPrimary,
  },
  header: {
    backgroundColor: SARAI_COLORS.canvasDark,
    paddingHorizontal: 16,
    paddingVertical: 14,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  eyebrow: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 9,
    letterSpacing: 1.4,
    color: SARAI_COLORS.amberAccent,
  },
  title: {
    fontFamily: "PlusJakartaSans_800ExtraBold",
    fontSize: 18,
    color: "#FFFFFF",
    marginTop: 2,
  },
  closeBtn: {
    width: 34,
    height: 34,
    borderWidth: 1,
    borderColor: SARAI_COLORS.hairlineDark,
    alignItems: "center",
    justifyContent: "center",
  },
  body: { padding: 16 },
  sub: {
    fontFamily: "PlusJakartaSans_400Regular",
    fontSize: 12,
    lineHeight: 18,
    color: SARAI_COLORS.inkSecondary,
    marginBottom: 12,
  },
  presetGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    marginBottom: 12,
  },
  presetBtn: {
    width: "48.5%",
    borderWidth: 1,
    borderColor: SARAI_COLORS.inkPrimary,
    paddingVertical: 10,
    paddingHorizontal: 10,
    backgroundColor: "#FFFFFF",
  },
  presetBtnActive: {
    backgroundColor: SARAI_COLORS.canvasDark,
  },
  presetText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 11,
    color: SARAI_COLORS.inkPrimary,
  },
  presetTextActive: { color: "#FFFFFF" },
  presetSub: {
    fontFamily: "JetBrainsMono_500Medium",
    fontSize: 10,
    color: SARAI_COLORS.inkSecondary,
    marginTop: 2,
    fontVariant: ["tabular-nums"],
  },
  label: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 9,
    letterSpacing: 1.2,
    color: SARAI_COLORS.inkSecondary,
    marginBottom: 6,
  },
  input: {
    borderWidth: 1,
    borderColor: SARAI_COLORS.inkPrimary,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 14,
    color: SARAI_COLORS.inkPrimary,
    borderRadius: SARAI_RADIUS.none,
  },
  durationRow: { flexDirection: "row", gap: 8, marginBottom: 12 },
  durChip: {
    flex: 1,
    borderWidth: 1,
    borderColor: SARAI_COLORS.inkPrimary,
    paddingVertical: 8,
    alignItems: "center",
  },
  durChipActive: { backgroundColor: SARAI_COLORS.canvasDark },
  durChipText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 11,
    color: SARAI_COLORS.inkPrimary,
  },
  durChipTextActive: { color: "#FFFFFF" },
  checkRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingVertical: 6,
    marginBottom: 10,
  },
  checkbox: {
    width: 18,
    height: 18,
    borderWidth: 1.5,
    borderColor: SARAI_COLORS.inkPrimary,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#FFFFFF",
  },
  checkboxChecked: { backgroundColor: SARAI_COLORS.canvasDark },
  checkText: {
    flex: 1,
    fontFamily: "PlusJakartaSans_600SemiBold",
    fontSize: 12,
    color: SARAI_COLORS.inkPrimary,
  },
  previewBox: {
    backgroundColor: "#FEF3C7",
    borderWidth: 1,
    borderColor: "#D97706",
    padding: 10,
    marginTop: 4,
    marginBottom: 12,
  },
  previewEyebrow: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 9,
    letterSpacing: 1,
    color: "#92400E",
  },
  previewValue: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 14,
    color: "#78350F",
    marginTop: 2,
    fontVariant: ["tabular-nums"],
  },
  errorText: {
    fontFamily: "PlusJakartaSans_600SemiBold",
    fontSize: 12,
    color: SARAI_COLORS.crimsonBg,
    backgroundColor: "#FEF2F2",
    borderWidth: 1,
    borderColor: "#FCA5A5",
    padding: 8,
    marginBottom: 10,
  },
  saveBtn: {
    backgroundColor: SARAI_COLORS.canvasDark,
    paddingVertical: 14,
    alignItems: "center",
    borderRadius: SARAI_RADIUS.none,
  },
  saveBtnText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 12,
    letterSpacing: 0.8,
    color: "#FFFFFF",
  },
});
