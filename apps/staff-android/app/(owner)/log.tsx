import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { AlertTriangle, ChevronLeft, ChevronRight, Clock } from "lucide-react-native";
import {
  SARAI_COLORS,
  SARAI_RADIUS,
  forensicCalendarResponseSchema,
  forensicDayDetailSchema,
  type ForensicCalendarDay,
  type ForensicCalendarResponse,
  type ForensicDayDetail,
} from "@sarai/shared";
import { InfoTipButton } from "../../components/InfoTipButton";
import { OwnerAlertResolutionModal } from "../../components/OwnerAlertResolutionModal";
import { OwnerCheckinRecordsTab } from "../../components/OwnerCheckinRecordsTab";
import { useAppContext } from "../../lib/app-context";
import { useI18n } from "../../lib/i18n";
import {
  buildMonthCalendarGrid,
  formatFinancialDiffChips,
  formatGapLabel,
  formatMonthTitle,
  getAlertTypeMeta,
  getNextAlertDate,
  shiftMonthIso,
} from "../../lib/forensic-calendar";
import { supabase } from "../../lib/supabase";

const WEEKDAYS = ["M", "T", "W", "T", "F", "S", "S"] as const;

export default function OwnerForensicLogScreen() {
  const { activeHotelId, activeHotel } = useAppContext();
  const { t } = useI18n();

  const [recordsTab, setRecordsTab] = useState<"checkins" | "logs">("checkins");
  const [windowDays, setWindowDays] = useState<30 | 60 | 90>(30);
  const [monthStart, setMonthStart] = useState<string | null>(null);
  const [selectedDate, setSelectedDate] = useState<string | null>(null);

  const [calendar, setCalendar] = useState<ForensicCalendarResponse | null>(null);
  const [dayDetail, setDayDetail] = useState<ForensicDayDetail | null>(null);
  const [loadingCal, setLoadingCal] = useState(true);
  const [loadingDay, setLoadingDay] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeAlertId, setActiveAlertId] = useState<string | null>(null);

  const loadCalendar = useCallback(
    async (opts?: { days?: 30 | 60 | 90; month?: string | null }) => {
      if (!activeHotelId) {
        setLoadingCal(false);
        return;
      }
      setLoadingCal(true);
      try {
        const daysParam = opts?.days ?? windowDays;
        const monthParam = opts?.month !== undefined ? opts.month : monthStart;
        const { data, error: rpcErr } = await supabase.rpc(
          "get_owner_forensic_calendar",
          {
            p_hotel_id: activeHotelId,
            p_days: daysParam,
            p_month_start: monthParam ?? undefined,
          },
        );
        if (rpcErr || !data) {
          throw new Error(rpcErr?.message ?? "Failed to load forensic calendar.");
        }
        const parsed = forensicCalendarResponseSchema.parse(data);
        setCalendar(parsed);
        setMonthStart((prev) => prev ?? parsed.month_start);
        setSelectedDate((prev) => prev ?? parsed.today_ist);
        setError(null);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Could not load forensic calendar.");
      } finally {
        setLoadingCal(false);
      }
    },
    [activeHotelId, monthStart, windowDays],
  );

  const loadDayDetail = useCallback(
    async (dateIso: string) => {
      if (!activeHotelId) return;
      setLoadingDay(true);
      try {
        const { data, error: rpcErr } = await supabase.rpc(
          "get_owner_forensic_day_detail",
          {
            p_hotel_id: activeHotelId,
            p_date: dateIso,
          },
        );
        if (rpcErr || !data) {
          throw new Error(rpcErr?.message ?? "Failed to load day timeline.");
        }
        setDayDetail(forensicDayDetailSchema.parse(data));
      } catch (err) {
        setError(err instanceof Error ? err.message : "Could not load day detail.");
      } finally {
        setLoadingDay(false);
      }
    },
    [activeHotelId],
  );

  useEffect(() => {
    void loadCalendar();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeHotelId]);

  useEffect(() => {
    if (selectedDate) {
      void loadDayDetail(selectedDate);
    }
  }, [loadDayDetail, selectedDate]);

  const daysByDate = useMemo(() => {
    const map: Record<string, ForensicCalendarDay> = {};
    for (const d of calendar?.days ?? []) {
      map[d.date] = d;
    }
    return map;
  }, [calendar?.days]);

  const currentMonthStart = monthStart ?? calendar?.month_start ?? "2026-12-01";
  const grid = useMemo(
    () => buildMonthCalendarGrid(currentMonthStart, daysByDate),
    [currentMonthStart, daysByDate],
  );

  const handleWindowChange = (next: 30 | 60 | 90) => {
    setWindowDays(next);
    void loadCalendar({ days: next });
  };

  const handleShiftMonth = (delta: number) => {
    const nextMonth = shiftMonthIso(currentMonthStart, delta);
    setMonthStart(nextMonth);
    void loadCalendar({ month: nextMonth });
  };

  const handleJumpAlertDay = () => {
    if (!calendar) return;
    const nextDate = getNextAlertDate(calendar.alert_dates, selectedDate ?? "");
    if (nextDate) {
      setSelectedDate(nextDate);
    }
  };

  const handleRefreshAll = async () => {
    await loadCalendar();
    if (selectedDate) {
      await loadDayDetail(selectedDate);
    }
  };

  return (
    <SafeAreaView style={styles.root} edges={["top", "left", "right"]}>
      {/* TOP RECORDS SWITCHER: CHECK-INS (Digital Guest Register) | LOGS (Forensic Calendar) */}
      <View
        style={{
          flexDirection: "row",
          backgroundColor: SARAI_COLORS.canvasDark,
          paddingHorizontal: 16,
          paddingTop: 10,
          paddingBottom: 10,
          gap: 8,
          alignItems: "center",
          borderBottomWidth: 1,
          borderBottomColor: SARAI_COLORS.hairlineDark,
        }}
      >
        {(
          [
            { id: "checkins", label: t("records.tabCheckins") },
            { id: "logs", label: t("records.tabLogs") },
          ] as const
        ).map((tab) => {
          const active = recordsTab === tab.id;
          return (
            <Pressable
              key={tab.id}
              onPress={() => setRecordsTab(tab.id)}
              style={{
                flex: 1,
                paddingVertical: 10,
                borderWidth: 1,
                borderColor: active ? "#FFFFFF" : SARAI_COLORS.hairlineDark,
                backgroundColor: active ? "#FFFFFF" : "transparent",
                alignItems: "center",
              }}
            >
              <Text
                style={{
                  fontFamily: "JetBrainsMono_700Bold",
                  fontSize: 11,
                  letterSpacing: 1.2,
                  color: active ? SARAI_COLORS.inkPrimary : SARAI_COLORS.inkMutedOnDark,
                }}
              >
                {tab.label}
              </Text>
            </Pressable>
          );
        })}
        <InfoTipButton
          title={t("info.recordsTitle")}
          body={t("info.recordsBody")}
          variant="dark"
        />
      </View>

      {recordsTab === "checkins" ? (
        <OwnerCheckinRecordsTab hotelId={activeHotelId} />
      ) : (
      <ScrollView contentContainerStyle={{ paddingBottom: 28 }}>
        {/* PITCH-BLACK TOP STAGE: 30/60/90D + DOT CALENDAR */}
        <View style={styles.darkStage}>
          <View style={styles.headerRow}>
            <View style={{ flex: 1 }}>
              <Text style={styles.eyebrow}>
                {t("records.calendarEyebrow")} · {activeHotel?.hotel_name ?? "HOTEL"}
              </Text>
              <Text style={styles.title}>{t("records.calendarTitle")}</Text>
            </View>
            <View style={styles.windowRow}>
              {([30, 60, 90] as const).map((d) => (
                <Pressable
                  key={d}
                  onPress={() => handleWindowChange(d)}
                  style={[
                    styles.windowPill,
                    windowDays === d && styles.windowPillActive,
                  ]}
                >
                  <Text
                    style={[
                      styles.windowText,
                      windowDays === d && styles.windowTextActive,
                    ]}
                  >
                    {d}D
                  </Text>
                </Pressable>
              ))}
            </View>
          </View>

          <View style={styles.monthNavRow}>
            <Pressable
              onPress={() => handleShiftMonth(-1)}
              style={styles.monthBtn}
            >
              <ChevronLeft size={14} color="#FFFFFF" />
            </Pressable>
            <Text style={styles.monthTitle}>
              {formatMonthTitle(currentMonthStart).toUpperCase()}
            </Text>
            <Pressable
              onPress={() => handleShiftMonth(1)}
              style={styles.monthBtn}
            >
              <ChevronRight size={14} color="#FFFFFF" />
            </Pressable>
          </View>

          <Pressable
            onPress={handleJumpAlertDay}
            disabled={!calendar || calendar.alert_days_count === 0}
            style={[
              styles.jumpPill,
              (!calendar || calendar.alert_days_count === 0) && { opacity: 0.5 },
            ]}
          >
            <AlertTriangle size={12} color="#FECACA" />
            <Text style={styles.jumpPillText}>
              {calendar && calendar.alert_days_count > 0
                ? `JUMP TO ALERT DAYS (${calendar.alert_days_count} THIS MONTH) →`
                : "NO ANOMALY DAYS THIS MONTH"}
            </Text>
          </Pressable>

          {/* 7-Column Mon–Sun Dot Calendar */}
          <View style={styles.calendarBox}>
            <View style={styles.weekRow}>
              {WEEKDAYS.map((w, idx) => (
                <Text key={`${w}-${idx}`} style={styles.weekLabel}>
                  {w}
                </Text>
              ))}
            </View>

            {loadingCal ? (
              <ActivityIndicator color="#FFFFFF" style={{ marginVertical: 20 }} />
            ) : (
              <View style={styles.gridWrap}>
                {grid.map((cell, idx) => {
                  const isSelected = cell.date !== null && cell.date === selectedDate;
                  const dotColor =
                    cell.status === "critical"
                      ? SARAI_COLORS.crimsonAccent
                      : cell.status === "override"
                        ? SARAI_COLORS.amberAccent
                        : cell.status === "clean"
                          ? SARAI_COLORS.emeraldAccent
                          : "transparent";

                  return (
                    <Pressable
                      key={cell.date ?? `blank-${idx}`}
                      disabled={!cell.date}
                      onPress={() => {
                        if (cell.date) setSelectedDate(cell.date);
                      }}
                      style={[
                        styles.dayCell,
                        isSelected && styles.dayCellSelected,
                      ]}
                    >
                      {cell.dayNum ? (
                        <>
                          <Text
                            style={[
                              styles.dayNum,
                              isSelected && styles.dayNumSelected,
                            ]}
                          >
                            {cell.dayNum}
                          </Text>
                          <View
                            style={[
                              styles.dot,
                              { backgroundColor: dotColor },
                            ]}
                          />
                        </>
                      ) : null}
                    </Pressable>
                  );
                })}
              </View>
            )}

            <View style={styles.legendRow}>
              <View style={styles.legendItem}>
                <View style={[styles.dot, { backgroundColor: SARAI_COLORS.crimsonAccent }]} />
                <Text style={styles.legendText}>CRITICAL</Text>
              </View>
              <View style={styles.legendItem}>
                <View style={[styles.dot, { backgroundColor: SARAI_COLORS.amberAccent }]} />
                <Text style={styles.legendText}>OVERRIDE</Text>
              </View>
              <View style={styles.legendItem}>
                <View style={[styles.dot, { backgroundColor: SARAI_COLORS.emeraldAccent }]} />
                <Text style={styles.legendText}>CLEAN</Text>
              </View>
            </View>
          </View>
        </View>

        {/* STARK WHITE OPERATIONAL SHEET: DAY CONTEXT + IMMUTABLE TIMELINE */}
        <View style={styles.lightSheet}>
          {error ? <Text style={styles.errorBox}>{error}</Text> : null}

          <View style={styles.dayHeader}>
            <Text style={styles.sectionLabel}>
              DAY CONTEXT · {selectedDate ?? "—"}
            </Text>
            {dayDetail ? (
              <View style={styles.contextStrip}>
                <View style={styles.ctxCard}>
                  <Text style={styles.ctxVal}>
                    {dayDetail.context.occupied_rooms_count}/{dayDetail.context.total_rooms}
                  </Text>
                  <Text style={styles.ctxLabel}>OCCUPIED</Text>
                </View>
                <View style={styles.ctxCard}>
                  <Text style={styles.ctxVal}>{dayDetail.context.orders_count}</Text>
                  <Text style={styles.ctxLabel}>
                    {dayDetail.context.kitchen_orders_count}K·
                    {dayDetail.context.room_service_orders_count}R
                  </Text>
                </View>
                <View style={styles.ctxCard}>
                  <Text
                    style={[
                      styles.ctxVal,
                      dayDetail.context.critical_count > 0 && {
                        color: SARAI_COLORS.crimsonBg,
                      },
                    ]}
                  >
                    {dayDetail.context.critical_count}
                  </Text>
                  <Text style={styles.ctxLabel}>CRITICAL</Text>
                </View>
              </View>
            ) : null}
          </View>

          {loadingDay ? (
            <ActivityIndicator color={SARAI_COLORS.inkPrimary} style={{ marginVertical: 20 }} />
          ) : dayDetail ? (
            <>
              {/* Day Alerts */}
              {dayDetail.alerts_on_day.length > 0 ? (
                <View style={{ marginBottom: 18 }}>
                  <Text style={styles.sectionLabel}>
                    ALERTS ON THIS DATE ({dayDetail.alerts_on_day.length})
                  </Text>
                  {dayDetail.alerts_on_day.map((al) => {
                    const meta = getAlertTypeMeta(al.alert_type);
                    const isCrit = al.severity === "crimson";
                    return (
                      <Pressable
                        key={al.id}
                        onPress={() => setActiveAlertId(al.id)}
                        style={[
                          styles.alertRow,
                          isCrit ? styles.alertRowCrit : styles.alertRowAmber,
                        ]}
                      >
                        <View style={styles.alertRowTop}>
                          <Text
                            style={[
                              styles.alertBadge,
                              {
                                color: isCrit
                                  ? SARAI_COLORS.crimsonBg
                                  : SARAI_COLORS.amberBg,
                              },
                            ]}
                          >
                            {al.severity.toUpperCase()} ·{" "}
                            {al.status.replaceAll("_", " ").toUpperCase()}
                            {al.room_label ? ` · RM ${al.room_label}` : ""}
                          </Text>
                          <Text style={styles.alertLink}>OPEN →</Text>
                        </View>
                        <Text style={styles.alertTitle}>{meta.title}</Text>
                        <Text style={styles.alertSub}>{al.summary}</Text>
                        {al.owner_note ? (
                          <Text style={styles.ownerNoteText}>
                            OWNER NOTE: {al.owner_note}
                          </Text>
                        ) : null}
                      </Pressable>
                    );
                  })}
                </View>
              ) : null}

              {/* Immutable Evidence Timeline */}
              <Text style={styles.sectionLabel}>
                IMMUTABLE EVIDENCE TIMELINE ({dayDetail.timeline.length})
              </Text>
              {dayDetail.timeline.length === 0 ? (
                <Text style={styles.emptyText}>
                  No logged operational events for this date.
                </Text>
              ) : (
                dayDetail.timeline.map((ev) => {
                  const gapLabel = formatGapLabel(ev.is_backfilled, ev.gap_minutes);
                  const chips = formatFinancialDiffChips(ev.payload);
                  const barColor =
                    ev.severity === "crimson"
                      ? SARAI_COLORS.crimsonAccent
                      : ev.severity === "amber"
                        ? SARAI_COLORS.amberAccent
                        : SARAI_COLORS.inkPrimary;

                  return (
                    <View
                      key={ev.id}
                      style={[styles.timelineRow, { borderLeftColor: barColor }]}
                    >
                      <View style={styles.timelineTop}>
                        <Text style={styles.timelineTime}>
                          {new Date(ev.server_received_at).toLocaleTimeString("en-IN", {
                            hour: "2-digit",
                            minute: "2-digit",
                          })}
                          {ev.room_label ? ` · RM ${ev.room_label}` : ""}
                        </Text>
                        <Text style={styles.actorTag}>
                          {(ev.actor_name || ev.actor_role || "SYSTEM").toUpperCase()}
                        </Text>
                      </View>

                      <Text style={styles.timelineSummary}>{ev.summary}</Text>

                      {gapLabel ? (
                        <View style={styles.gapBadge}>
                          <Clock size={11} color={SARAI_COLORS.amberBg} />
                          <Text style={styles.gapBadgeText}>
                            {gapLabel}
                            {ev.client_recorded_at
                              ? ` · Device ${new Date(ev.client_recorded_at).toLocaleTimeString(
                                  "en-IN",
                                  { hour: "2-digit", minute: "2-digit" },
                                )}`
                              : ""}
                          </Text>
                        </View>
                      ) : null}

                      {chips.length > 0 ? (
                        <View style={styles.chipsWrap}>
                          {chips.map((c) => (
                            <View key={`${ev.id}-${c}`} style={styles.chip}>
                              <Text style={styles.chipText}>{c}</Text>
                            </View>
                          ))}
                        </View>
                      ) : null}

                      {ev.owner_note ? (
                        <Text style={styles.ownerNoteText}>
                          OWNER NOTE: {ev.owner_note}
                        </Text>
                      ) : null}
                    </View>
                  );
                })
              )}
            </>
          ) : null}
        </View>
      </ScrollView>
      )}

      <OwnerAlertResolutionModal
        visible={activeAlertId !== null}
        hotelId={activeHotelId}
        alertId={activeAlertId}
        onClose={() => setActiveAlertId(null)}
        onResolved={handleRefreshAll}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: SARAI_COLORS.canvasDark },
  darkStage: { paddingHorizontal: 16, paddingTop: 14, paddingBottom: 18 },
  headerRow: {
    flexDirection: "row",
    alignItems: "flex-end",
    justifyContent: "space-between",
    marginBottom: 12,
  },
  eyebrow: {
    fontFamily: "JetBrainsMono_600SemiBold",
    fontSize: 9,
    letterSpacing: 1.4,
    color: SARAI_COLORS.inkMutedOnDark,
    marginBottom: 2,
  },
  title: {
    fontFamily: "PlusJakartaSans_800ExtraBold",
    fontSize: 24,
    letterSpacing: -0.6,
    color: "#FFFFFF",
  },
  windowRow: { flexDirection: "row", gap: 4 },
  windowPill: {
    borderWidth: 1,
    borderColor: SARAI_COLORS.hairlineDark,
    paddingHorizontal: 9,
    paddingVertical: 6,
  },
  windowPillActive: {
    backgroundColor: "#FFFFFF",
    borderColor: "#FFFFFF",
  },
  windowText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 10,
    color: SARAI_COLORS.inkMutedOnDark,
  },
  windowTextActive: { color: SARAI_COLORS.canvasDark },
  monthNavRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 8,
  },
  monthBtn: {
    width: 30,
    height: 30,
    borderWidth: 1,
    borderColor: SARAI_COLORS.hairlineDark,
    alignItems: "center",
    justifyContent: "center",
  },
  monthTitle: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 12,
    letterSpacing: 1.2,
    color: "#FFFFFF",
  },
  jumpPill: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    backgroundColor: SARAI_COLORS.crimsonBg,
    paddingVertical: 8,
    paddingHorizontal: 10,
    marginBottom: 10,
  },
  jumpPillText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 10,
    letterSpacing: 0.8,
    color: "#FFFFFF",
  },
  calendarBox: {
    backgroundColor: SARAI_COLORS.surfaceDark,
    borderWidth: 1,
    borderColor: SARAI_COLORS.hairlineDark,
    padding: 8,
  },
  weekRow: {
    flexDirection: "row",
    marginBottom: 4,
  },
  weekLabel: {
    width: "14.285%",
    textAlign: "center",
    fontFamily: "JetBrainsMono_600SemiBold",
    fontSize: 9,
    color: SARAI_COLORS.inkMutedOnDark,
  },
  gridWrap: { flexDirection: "row", flexWrap: "wrap" },
  dayCell: {
    width: "14.285%",
    height: 38,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: "transparent",
  },
  dayCellSelected: {
    backgroundColor: "#FFFFFF",
    borderColor: "#FFFFFF",
  },
  dayNum: {
    fontFamily: "JetBrainsMono_600SemiBold",
    fontSize: 11,
    color: "#FFFFFF",
    fontVariant: ["tabular-nums"],
  },
  dayNumSelected: { color: SARAI_COLORS.canvasDark },
  dot: {
    width: 5,
    height: 5,
    marginTop: 2,
    borderRadius: SARAI_RADIUS.none,
  },
  legendRow: {
    flexDirection: "row",
    justifyContent: "flex-end",
    gap: 12,
    borderTopWidth: 1,
    borderTopColor: SARAI_COLORS.hairlineDark,
    paddingTop: 6,
    marginTop: 4,
  },
  legendItem: { flexDirection: "row", alignItems: "center", gap: 4 },
  legendText: {
    fontFamily: "JetBrainsMono_600SemiBold",
    fontSize: 9,
    color: SARAI_COLORS.inkMutedOnDark,
  },
  lightSheet: { flex: 1, backgroundColor: "#FFFFFF", padding: 16 },
  errorBox: {
    borderWidth: 1,
    borderColor: "#FCA5A5",
    backgroundColor: "#FEF2F2",
    color: SARAI_COLORS.crimsonBg,
    fontFamily: "JetBrainsMono_600SemiBold",
    fontSize: 11,
    padding: 10,
    marginBottom: 12,
  },
  dayHeader: { marginBottom: 16 },
  sectionLabel: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 10,
    letterSpacing: 1.3,
    color: SARAI_COLORS.inkSecondary,
    marginBottom: 8,
  },
  contextStrip: { flexDirection: "row", gap: 8 },
  ctxCard: {
    flex: 1,
    borderWidth: 1,
    borderColor: SARAI_COLORS.dividerLight,
    backgroundColor: "#FAFAFA",
    padding: 10,
  },
  ctxVal: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 17,
    color: SARAI_COLORS.inkPrimary,
    fontVariant: ["tabular-nums"],
  },
  ctxLabel: {
    fontFamily: "JetBrainsMono_600SemiBold",
    fontSize: 9,
    color: SARAI_COLORS.inkSecondary,
    marginTop: 2,
  },
  alertRow: {
    borderWidth: 1,
    padding: 12,
    marginBottom: 8,
  },
  alertRowCrit: {
    borderColor: "#FCA5A5",
    backgroundColor: "#FEF2F2",
  },
  alertRowAmber: {
    borderColor: "#FCD34D",
    backgroundColor: "#FFFBEB",
  },
  alertRowTop: {
    flexDirection: "row",
    justifyContent: "space-between",
    marginBottom: 4,
  },
  alertBadge: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 9,
    letterSpacing: 0.8,
  },
  alertLink: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 9,
    color: SARAI_COLORS.inkPrimary,
  },
  alertTitle: {
    fontFamily: "PlusJakartaSans_700Bold",
    fontSize: 14,
    color: SARAI_COLORS.inkPrimary,
  },
  alertSub: {
    fontFamily: "PlusJakartaSans_400Regular",
    fontSize: 12,
    color: SARAI_COLORS.inkSecondary,
    marginTop: 2,
  },
  ownerNoteText: {
    fontFamily: "JetBrainsMono_600SemiBold",
    fontSize: 10,
    color: "#166534",
    backgroundColor: "#F0FDF4",
    borderLeftWidth: 2,
    borderLeftColor: SARAI_COLORS.emeraldAccent,
    paddingHorizontal: 8,
    paddingVertical: 4,
    marginTop: 6,
  },
  emptyText: {
    fontFamily: "PlusJakartaSans_400Regular",
    fontSize: 13,
    color: SARAI_COLORS.inkSecondary,
    paddingVertical: 12,
  },
  timelineRow: {
    borderLeftWidth: 3,
    borderBottomWidth: 1,
    borderBottomColor: SARAI_COLORS.dividerLight,
    paddingLeft: 12,
    paddingVertical: 10,
    marginBottom: 4,
  },
  timelineTop: {
    flexDirection: "row",
    justifyContent: "space-between",
    marginBottom: 3,
  },
  timelineTime: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 10,
    color: SARAI_COLORS.inkSecondary,
    fontVariant: ["tabular-nums"],
  },
  actorTag: {
    fontFamily: "JetBrainsMono_600SemiBold",
    fontSize: 9,
    color: SARAI_COLORS.inkSecondary,
  },
  timelineSummary: {
    fontFamily: "PlusJakartaSans_600SemiBold",
    fontSize: 13,
    color: SARAI_COLORS.inkPrimary,
  },
  gapBadge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: "#FFFBEB",
    borderWidth: 1,
    borderColor: "#FCD34D",
    paddingHorizontal: 6,
    paddingVertical: 3,
    marginTop: 5,
    alignSelf: "flex-start",
  },
  gapBadgeText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 9,
    color: SARAI_COLORS.amberBg,
  },
  chipsWrap: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 5,
    marginTop: 6,
  },
  chip: {
    borderWidth: 1,
    borderColor: SARAI_COLORS.dividerLight,
    backgroundColor: "#FAFAFA",
    paddingHorizontal: 6,
    paddingVertical: 3,
  },
  chipText: {
    fontFamily: "JetBrainsMono_600SemiBold",
    fontSize: 9,
    color: SARAI_COLORS.inkPrimary,
  },
});
