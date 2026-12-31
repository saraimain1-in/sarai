import { useEffect, useMemo, useState } from "react";
import { Modal, Pressable, StyleSheet, Text, View } from "react-native";
import { ChevronLeft, ChevronRight, X } from "lucide-react-native";
import { SARAI_COLORS, SARAI_RADIUS, SARAI_V2_COLORS, SARAI_V2_RADIUS } from "@sarai/shared";
import { addDaysToIstDate } from "../lib/desk-helpers";
import {
  buildMonthCalendarGrid,
  formatMonthTitle,
  shiftMonthIso,
} from "../lib/forensic-calendar";
import { useI18n } from "../lib/i18n";

const WEEKDAYS = ["M", "T", "W", "T", "F", "S", "S"] as const;
const QUICK_TIMES = ["11:00", "12:00", "14:00"] as const;

export interface SaraiDateTimePickerModalProps {
  visible: boolean;
  mode: "date" | "datetime";
  title: string;
  value: string;
  minDate?: string;
  maxDate?: string;
  onSelect: (nextValue: string) => void;
  onClose: () => void;
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function parseValue(val: string, mode: "date" | "datetime"): {
  date: string;
  hour: number;
  minute: number;
} {
  const today = addDaysToIstDate(0);
  const now = new Date();
  const trimmed = val.trim();
  const dateMatch = /^(\d{4}-\d{2}-\d{2})/.exec(trimmed);
  const date = dateMatch ? dateMatch[1]! : today;

  if (mode === "date") {
    return { date, hour: 11, minute: 0 };
  }
  const timeMatch = /T(\d{2}):(\d{2})/.exec(trimmed);
  if (timeMatch) {
    const h = Math.min(23, Math.max(0, Number.parseInt(timeMatch[1]!, 10)));
    const m = Math.min(59, Math.max(0, Number.parseInt(timeMatch[2]!, 10)));
    return { date, hour: Number.isFinite(h) ? h : 11, minute: Number.isFinite(m) ? m : 0 };
  }
  return { date, hour: now.getHours(), minute: now.getMinutes() };
}

export function SaraiDateTimePickerModal({
  visible,
  mode,
  title,
  value,
  minDate,
  maxDate,
  onSelect,
  onClose,
}: SaraiDateTimePickerModalProps) {
  const { t } = useI18n();
  const todayIso = addDaysToIstDate(0);

  const [draftDate, setDraftDate] = useState(() => parseValue(value, mode).date);
  const [draftHour, setDraftHour] = useState(() => parseValue(value, mode).hour);
  const [draftMinute, setDraftMinute] = useState(() => parseValue(value, mode).minute);
  const [monthIso, setMonthIso] = useState(() => `${parseValue(value, mode).date.slice(0, 7)}-01`);

  useEffect(() => {
    if (!visible) return;
    const parsed = parseValue(value, mode);
    setDraftDate(parsed.date);
    setDraftHour(parsed.hour);
    setDraftMinute(parsed.minute);
    setMonthIso(`${parsed.date.slice(0, 7)}-01`);
  }, [mode, value, visible]);

  const calendarGrid = useMemo(() => buildMonthCalendarGrid(monthIso, {}), [monthIso]);

  const isDisabledDate = (iso: string): boolean => {
    if (minDate && iso < minDate) return true;
    if (maxDate && iso > maxDate) return true;
    return false;
  };

  const formatCommit = (d: string, h: number, m: number): string =>
    mode === "date" ? d : `${d}T${pad2(h)}:${pad2(m)}`;

  const handleDayPress = (iso: string) => {
    if (isDisabledDate(iso)) return;
    if (mode === "date") {
      onSelect(iso);
      onClose();
      return;
    }
    setDraftDate(iso);
  };

  const handleToday = () => {
    const now = new Date();
    let targetDate = todayIso;
    if (minDate && targetDate < minDate) targetDate = minDate;
    if (maxDate && targetDate > maxDate) targetDate = maxDate;
    if (mode === "date") {
      onSelect(targetDate);
      onClose();
      return;
    }
    setDraftDate(targetDate);
    setMonthIso(`${targetDate.slice(0, 7)}-01`);
    setDraftHour(now.getHours());
    setDraftMinute(now.getMinutes());
  };

  const handleDone = () => {
    onSelect(formatCommit(draftDate, draftHour, draftMinute));
    onClose();
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onClose}
    >
      <View style={styles.backdrop}>
        <View style={styles.sheet}>
          <View style={styles.header}>
            <Text style={styles.headerTitle} numberOfLines={1}>
              {title}
            </Text>
            <Pressable onPress={onClose} style={styles.closeBtn} accessibilityLabel={t("common.close")}>
              <X size={16} color={SARAI_V2_COLORS.inkPrimary} />
            </Pressable>
          </View>

          <View style={styles.monthNav}>
            <Pressable
              onPress={() => setMonthIso((m) => shiftMonthIso(m, -1))}
              style={styles.navBtn}
              accessibilityLabel="Previous month"
            >
              <ChevronLeft size={16} color={SARAI_COLORS.inkPrimary} />
            </Pressable>
            <Text style={styles.monthTitle}>{formatMonthTitle(monthIso)}</Text>
            <Pressable
              onPress={() => setMonthIso((m) => shiftMonthIso(m, 1))}
              style={styles.navBtn}
              accessibilityLabel="Next month"
            >
              <ChevronRight size={16} color={SARAI_COLORS.inkPrimary} />
            </Pressable>
          </View>

          <View style={styles.weekRow}>
            {WEEKDAYS.map((w, i) => (
              <Text key={`${w}-${i}`} style={styles.weekLabel}>
                {w}
              </Text>
            ))}
          </View>

          <View style={styles.grid}>
            {calendarGrid.map((cell, idx) => {
              if (!cell.date) {
                return <View key={`empty-${idx}`} style={styles.cellEmpty} />;
              }
              const disabled = isDisabledDate(cell.date);
              const selected = cell.date === draftDate;
              const isToday = cell.date === todayIso;
              return (
                <Pressable
                  key={cell.date}
                  disabled={disabled}
                  onPress={() => handleDayPress(cell.date!)}
                  style={[
                    styles.cell,
                    isToday && !selected && styles.cellToday,
                    selected && styles.cellSelected,
                    disabled && styles.cellDisabled,
                  ]}
                >
                  <Text
                    style={[
                      styles.cellText,
                      selected && styles.cellTextSelected,
                      disabled && styles.cellTextDisabled,
                    ]}
                  >
                    {cell.dayNum}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          {mode === "datetime" ? (
            <View style={styles.timeBox}>
              <View style={styles.timeHeaderRow}>
                <Text style={styles.timeLabel}>{t("cal.timeLabel")}</Text>
                <Text style={styles.timePreview}>
                  {draftDate} · {pad2(draftHour)}:{pad2(draftMinute)}
                </Text>
              </View>

              <View style={styles.steppersRow}>
                <View style={styles.stepperCol}>
                  <Text style={styles.unitLbl}>{t("cal.hour")}</Text>
                  <View style={styles.stepper}>
                    <Pressable
                      onPress={() => setDraftHour((h) => (h + 23) % 24)}
                      style={styles.stepBtn}
                    >
                      <Text style={styles.stepSign}>−</Text>
                    </Pressable>
                    <Text style={styles.stepVal}>{pad2(draftHour)}</Text>
                    <Pressable
                      onPress={() => setDraftHour((h) => (h + 1) % 24)}
                      style={styles.stepBtn}
                    >
                      <Text style={styles.stepSign}>+</Text>
                    </Pressable>
                  </View>
                </View>

                <Text style={styles.colon}>:</Text>

                <View style={styles.stepperCol}>
                  <Text style={styles.unitLbl}>{t("cal.min")}</Text>
                  <View style={styles.stepper}>
                    <Pressable
                      onPress={() => setDraftMinute((m) => (m + 55) % 60)}
                      style={styles.stepBtn}
                    >
                      <Text style={styles.stepSign}>−</Text>
                    </Pressable>
                    <Text style={styles.stepVal}>{pad2(draftMinute)}</Text>
                    <Pressable
                      onPress={() => setDraftMinute((m) => (m + 5) % 60)}
                      style={styles.stepBtn}
                    >
                      <Text style={styles.stepSign}>+</Text>
                    </Pressable>
                  </View>
                </View>
              </View>

              <View style={styles.presetRow}>
                {QUICK_TIMES.map((qt) => {
                  const [hStr, mStr] = qt.split(":");
                  const qh = Number.parseInt(hStr!, 10);
                  const qm = Number.parseInt(mStr!, 10);
                  const active = draftHour === qh && draftMinute === qm;
                  return (
                    <Pressable
                      key={qt}
                      onPress={() => {
                        setDraftHour(qh);
                        setDraftMinute(qm);
                      }}
                      style={[styles.presetChip, active && styles.presetChipActive]}
                    >
                      <Text style={[styles.presetText, active && styles.presetTextActive]}>
                        {qt}
                      </Text>
                    </Pressable>
                  );
                })}
                <Pressable
                  onPress={() => {
                    const now = new Date();
                    setDraftHour(now.getHours());
                    setDraftMinute(now.getMinutes());
                  }}
                  style={styles.presetChip}
                >
                  <Text style={styles.presetText}>{t("cal.now")}</Text>
                </Pressable>
              </View>
            </View>
          ) : null}

          <View style={styles.footer}>
            <Pressable onPress={handleToday} style={styles.todayBtn}>
              <Text style={styles.todayBtnText}>{t("cal.today")}</Text>
            </Pressable>
            {mode === "datetime" ? (
              <Pressable onPress={handleDone} style={styles.doneBtn}>
                <Text style={styles.doneBtnText}>{t("cal.done")}</Text>
              </Pressable>
            ) : (
              <Pressable onPress={onClose} style={styles.doneBtn}>
                <Text style={styles.doneBtnText}>{t("common.close")}</Text>
              </Pressable>
            )}
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: "rgba(15, 23, 42, 0.48)",
    justifyContent: "center",
    alignItems: "center",
    padding: 16,
  },
  sheet: {
    width: "100%",
    maxWidth: 360,
    backgroundColor: SARAI_V2_COLORS.surface,
    borderWidth: 1,
    borderColor: SARAI_V2_COLORS.borderSubtle,
    borderRadius: SARAI_V2_RADIUS.card,
    overflow: "hidden",
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    backgroundColor: SARAI_V2_COLORS.surface,
    borderBottomWidth: 1,
    borderBottomColor: SARAI_V2_COLORS.borderSubtle,
    paddingHorizontal: 16,
    paddingVertical: 13,
  },
  headerTitle: {
    flex: 1,
    fontFamily: "PlusJakartaSans_800ExtraBold",
    fontSize: 14,
    color: SARAI_V2_COLORS.inkPrimary,
    paddingRight: 8,
  },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: SARAI_V2_RADIUS.md,
    backgroundColor: SARAI_V2_COLORS.subtle,
    alignItems: "center",
    justifyContent: "center",
  },
  monthNav: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: SARAI_V2_COLORS.borderSubtle,
    backgroundColor: SARAI_V2_COLORS.canvas,
  },
  navBtn: {
    width: 34,
    height: 34,
    borderWidth: 1,
    borderColor: SARAI_V2_COLORS.borderSubtle,
    backgroundColor: SARAI_V2_COLORS.surface,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: SARAI_V2_RADIUS.md,
  },
  monthTitle: {
    fontFamily: "PlusJakartaSans_800ExtraBold",
    fontSize: 13.5,
    color: SARAI_V2_COLORS.inkPrimary,
  },
  weekRow: {
    flexDirection: "row",
    paddingHorizontal: 10,
    paddingTop: 10,
    paddingBottom: 6,
  },
  weekLabel: {
    width: "14.285%",
    textAlign: "center",
    fontFamily: "PlusJakartaSans_700Bold",
    fontSize: 11,
    color: SARAI_V2_COLORS.inkSecondary,
  },
  grid: {
    flexDirection: "row",
    flexWrap: "wrap",
    paddingHorizontal: 10,
    paddingBottom: 10,
  },
  cellEmpty: {
    width: "14.285%",
    height: 38,
  },
  cell: {
    width: "14.285%",
    height: 38,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#FFFFFF",
    borderRadius: SARAI_V2_RADIUS.md,
  },
  cellToday: {
    borderWidth: 1.5,
    borderColor: SARAI_V2_COLORS.brandPrimary,
  },
  cellSelected: {
    backgroundColor: SARAI_V2_COLORS.brandPrimary,
  },
  cellDisabled: {
    backgroundColor: SARAI_V2_COLORS.subtle,
  },
  cellText: {
    fontFamily: "PlusJakartaSans_600SemiBold",
    fontSize: 12.5,
    color: SARAI_V2_COLORS.inkPrimary,
    fontVariant: ["tabular-nums"],
  },
  cellTextSelected: {
    color: "#FFFFFF",
    fontFamily: "PlusJakartaSans_800ExtraBold",
  },
  cellTextDisabled: {
    color: SARAI_V2_COLORS.inkMuted,
  },
  timeBox: {
    borderTopWidth: 1,
    borderTopColor: SARAI_V2_COLORS.borderSubtle,
    backgroundColor: SARAI_V2_COLORS.canvas,
    padding: 12,
  },
  timeHeaderRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 8,
  },
  timeLabel: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 9.5,
    letterSpacing: 1,
    color: SARAI_COLORS.inkSecondary,
    textTransform: "uppercase",
  },
  timePreview: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 11,
    color: SARAI_COLORS.inkPrimary,
    fontVariant: ["tabular-nums"],
  },
  steppersRow: {
    flexDirection: "row",
    alignItems: "flex-end",
    gap: 8,
    marginBottom: 10,
  },
  stepperCol: { flex: 1 },
  unitLbl: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 8.5,
    letterSpacing: 0.9,
    color: SARAI_COLORS.inkSecondary,
    marginBottom: 4,
    textTransform: "uppercase",
  },
  stepper: {
    flexDirection: "row",
    alignItems: "center",
    borderWidth: 1,
    borderColor: SARAI_V2_COLORS.borderSubtle,
    backgroundColor: "#FFFFFF",
    height: 40,
    borderRadius: SARAI_V2_RADIUS.md,
    overflow: "hidden",
  },
  stepBtn: {
    width: 36,
    height: "100%",
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#F4F4F5",
  },
  stepSign: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 16,
    color: SARAI_COLORS.inkPrimary,
  },
  stepVal: {
    flex: 1,
    textAlign: "center",
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 15,
    color: SARAI_COLORS.inkPrimary,
    fontVariant: ["tabular-nums"],
  },
  colon: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 18,
    color: SARAI_COLORS.inkPrimary,
    paddingBottom: 9,
  },
  presetRow: {
    flexDirection: "row",
    gap: 6,
  },
  presetChip: {
    flex: 1,
    borderWidth: 1,
    borderColor: SARAI_V2_COLORS.borderSubtle,
    backgroundColor: "#FFFFFF",
    paddingVertical: 7,
    alignItems: "center",
    borderRadius: SARAI_V2_RADIUS.md,
  },
  presetChipActive: {
    backgroundColor: SARAI_V2_COLORS.brandPrimary,
    borderColor: SARAI_V2_COLORS.brandPrimary,
  },
  presetText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 10,
    color: SARAI_COLORS.inkPrimary,
    fontVariant: ["tabular-nums"],
  },
  presetTextActive: {
    color: "#FFFFFF",
  },
  footer: {
    flexDirection: "row",
    gap: 8,
    borderTopWidth: 1,
    borderTopColor: SARAI_V2_COLORS.borderSubtle,
    padding: 10,
    backgroundColor: "#FFFFFF",
  },
  todayBtn: {
    flex: 1,
    borderWidth: 1,
    borderColor: SARAI_V2_COLORS.borderSubtle,
    paddingVertical: 11,
    alignItems: "center",
    backgroundColor: SARAI_V2_COLORS.subtle,
    borderRadius: SARAI_V2_RADIUS.md,
  },
  todayBtnText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 10.5,
    letterSpacing: 0.8,
    color: SARAI_V2_COLORS.inkPrimary,
  },
  doneBtn: {
    flex: 1.3,
    backgroundColor: SARAI_V2_COLORS.brandPrimary,
    paddingVertical: 11,
    alignItems: "center",
    borderRadius: SARAI_V2_RADIUS.md,
  },
  doneBtnText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 10.5,
    letterSpacing: 0.8,
    color: "#FFFFFF",
  },
});
