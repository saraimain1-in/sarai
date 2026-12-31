import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { AlertTriangle, ChevronLeft, ChevronRight, Clock } from "lucide-react-native";
import {
  forensicCalendarResponseSchema,
  forensicDayDetailSchema,
  SARAI_V2_COLORS,
  SARAI_V2_RADIUS,
  type ForensicCalendarDay,
  type ForensicCalendarResponse,
  type ForensicDayDetail,
} from "@sarai/shared";
import { InfoTipButton } from "../../components/InfoTipButton";
import { OwnerAlertResolutionModal } from "../../components/OwnerAlertResolutionModal";
import { OwnerCheckinRecordsTab } from "../../components/OwnerCheckinRecordsTab";
import { OwnerEarningsTab } from "../../components/OwnerEarningsTab";
import {
  AlertBanner,
  Card,
  Pill,
  ResolutionDot,
  ScreenShell,
  SegmentedControl,
} from "../../components/ui";
import { useAppContext } from "../../lib/app-context";
import {
  buildMonthCalendarGrid,
  formatFinancialDiffChips,
  formatGapLabel,
  formatMonthTitle,
  getAlertTypeMeta,
  getNextAlertDate,
  shiftMonthIso,
} from "../../lib/forensic-calendar";
import { useI18n } from "../../lib/i18n";
import { supabase } from "../../lib/supabase";

const WEEKDAYS = ["M", "T", "W", "T", "F", "S", "S"] as const;

type RecordsTab = "checkins" | "earnings" | "logs";

export default function OwnerForensicLogScreen() {
  const { activeHotelId } = useAppContext();
  const { fonts, lang, t } = useI18n();

  const [recordsTab, setRecordsTab] = useState<RecordsTab>("checkins");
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
          throw new Error(rpcErr?.message ?? "Failed to load calendar log.");
        }
        const parsed = forensicCalendarResponseSchema.parse(data);
        setCalendar(parsed);
        setMonthStart((prev) => prev ?? parsed.month_start);
        setSelectedDate((prev) => prev ?? parsed.today_ist);
        setError(null);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Could not load calendar log.");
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
    if (selectedDate && recordsTab === "logs") {
      void loadDayDetail(selectedDate);
    }
  }, [loadDayDetail, recordsTab, selectedDate]);

  const daysByDate = useMemo(() => {
    const map: Record<string, ForensicCalendarDay> = {};
    for (const d of calendar?.days ?? []) map[d.date] = d;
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
    if (nextDate) setSelectedDate(nextDate);
  };

  const handleRefreshAll = async () => {
    await loadCalendar();
    if (selectedDate) await loadDayDetail(selectedDate);
  };

  return (
    <ScreenShell
      scroll={false}
      header={
        <View style={styles.headerWrap}>
          <View style={styles.headerTop}>
            <Text style={[styles.title, { fontFamily: fonts.extrabold }]}>
              {lang === "hi" ? "रिकॉर्ड्स" : "Records"}
            </Text>
            <View style={styles.headerRight}>
              {(calendar?.alert_days_count ?? 0) > 0 ? (
                <Pill
                  label={`${calendar!.alert_days_count} ${calendar!.alert_days_count === 1 ? "alert day" : "alert days"}`}
                  tone="red"
                  onPress={() => {
                    setRecordsTab("logs");
                    handleJumpAlertDay();
                  }}
                />
              ) : null}
              <InfoTipButton
                title={t("info.recordsTitle")}
                body={t("info.recordsBody")}
                variant="light"
              />
            </View>
          </View>

          <SegmentedControl<RecordsTab>
            options={[
              { value: "checkins", label: lang === "hi" ? "चेक-इन" : "Check-ins" },
              { value: "earnings", label: lang === "hi" ? "कमाई" : "Earnings" },
              { value: "logs", label: lang === "hi" ? "लॉग कैलेंडर" : "Calendar Log" },
            ]}
            value={recordsTab}
            onChange={setRecordsTab}
          />
        </View>
      }
    >
      {recordsTab === "checkins" ? (
        <OwnerCheckinRecordsTab hotelId={activeHotelId} role="owner" />
      ) : recordsTab === "earnings" ? (
        <OwnerEarningsTab
          hotelId={activeHotelId}
          onOpenCalendarLog={() => setRecordsTab("logs")}
        />
      ) : (
        <ScrollView contentContainerStyle={styles.logContent} showsVerticalScrollIndicator={false}>
          {error ? <AlertBanner tone="red" title={error} /> : null}

          {/* Daylight Dot Calendar Card */}
          <Card>
            <View style={styles.calHeader}>
              <Text style={[styles.calTitle, { fontFamily: fonts.extrabold }]}>
                {lang === "hi" ? "दैनिक लॉग" : "Daily Log"}
              </Text>
              <View style={styles.windowRow}>
                {([30, 60, 90] as const).map((d) => (
                  <Pill
                    key={d}
                    label={`${d}D`}
                    size="sm"
                    tone={windowDays === d ? "dark" : "neutral"}
                    onPress={() => handleWindowChange(d)}
                  />
                ))}
              </View>
            </View>

            <View style={styles.monthNavRow}>
              <Pressable onPress={() => handleShiftMonth(-1)} style={styles.monthBtn}>
                <ChevronLeft size={16} color={SARAI_V2_COLORS.inkPrimary} />
              </Pressable>
              <Text style={[styles.monthTitle, { fontFamily: fonts.extrabold }]}>
                {formatMonthTitle(currentMonthStart)}
              </Text>
              <Pressable onPress={() => handleShiftMonth(1)} style={styles.monthBtn}>
                <ChevronRight size={16} color={SARAI_V2_COLORS.inkPrimary} />
              </Pressable>
            </View>

            <Pressable
              onPress={handleJumpAlertDay}
              disabled={!calendar || calendar.alert_days_count === 0}
              style={[
                styles.jumpPill,
                (!calendar || calendar.alert_days_count === 0) && { opacity: 0.55 },
              ]}
            >
              <AlertTriangle size={13} color={SARAI_V2_COLORS.red} />
              <Text style={[styles.jumpText, { fontFamily: fonts.bold }]}>
                {calendar && calendar.alert_days_count > 0
                  ? `Jump to Alert Days (${calendar.alert_days_count} this month)`
                  : "No open alerts this month"}
              </Text>
            </Pressable>

            <View style={styles.weekRow}>
              {WEEKDAYS.map((w, idx) => (
                <Text key={`${w}-${idx}`} style={[styles.weekLabel, { fontFamily: fonts.bold }]}>
                  {w}
                </Text>
              ))}
            </View>

            {loadingCal ? (
              <ActivityIndicator color={SARAI_V2_COLORS.brandPrimary} style={{ marginVertical: 20 }} />
            ) : (
              <View style={styles.gridWrap}>
                {grid.map((cell, idx) => {
                  const isSelected = cell.date !== null && cell.date === selectedDate;
                  const dotColor =
                    cell.status === "critical"
                      ? SARAI_V2_COLORS.red
                      : cell.status === "override"
                        ? SARAI_V2_COLORS.amber
                        : cell.status === "clean"
                          ? SARAI_V2_COLORS.green
                          : "transparent";

                  return (
                    <Pressable
                      key={cell.date ?? `blank-${idx}`}
                      disabled={!cell.date}
                      onPress={() => {
                        if (cell.date) setSelectedDate(cell.date);
                      }}
                      style={[styles.dayCell, isSelected && styles.dayCellSelected]}
                    >
                      {cell.dayNum ? (
                        <>
                          <Text
                            style={[
                              styles.dayNum,
                              { fontFamily: isSelected ? fonts.extrabold : fonts.semibold },
                              isSelected && { color: SARAI_V2_COLORS.white },
                            ]}
                          >
                            {cell.dayNum}
                          </Text>
                          <View style={[styles.dot, { backgroundColor: dotColor }]} />
                        </>
                      ) : null}
                    </Pressable>
                  );
                })}
              </View>
            )}

            <View style={styles.legendRow}>
              <View style={styles.legendItem}>
                <View style={[styles.dot, { backgroundColor: SARAI_V2_COLORS.red }]} />
                <Text style={[styles.legendText, { fontFamily: fonts.semibold }]}>Open</Text>
              </View>
              <View style={styles.legendItem}>
                <View style={[styles.dot, { backgroundColor: SARAI_V2_COLORS.amber }]} />
                <Text style={[styles.legendText, { fontFamily: fonts.semibold }]}>Review Later</Text>
              </View>
              <View style={styles.legendItem}>
                <View style={[styles.dot, { backgroundColor: SARAI_V2_COLORS.green }]} />
                <Text style={[styles.legendText, { fontFamily: fonts.semibold }]}>Clean / Resolved</Text>
              </View>
            </View>
          </Card>

          {/* Day Context KPI Strip */}
          {dayDetail ? (
            <View style={styles.kpiRow}>
              <View style={styles.kpiBox}>
                <Text style={[styles.kpiVal, { fontFamily: fonts.extrabold }]}>
                  {dayDetail.context.occupied_rooms_count}/{dayDetail.context.total_rooms}
                </Text>
                <Text style={[styles.kpiLbl, { fontFamily: fonts.semibold }]}>Occupied</Text>
              </View>
              <View style={styles.kpiBox}>
                <Text style={[styles.kpiVal, { fontFamily: fonts.extrabold }]}>
                  {dayDetail.context.orders_count}
                </Text>
                <Text style={[styles.kpiLbl, { fontFamily: fonts.semibold }]}>Orders</Text>
              </View>
              <View style={styles.kpiBox}>
                <Text
                  style={[
                    styles.kpiVal,
                    {
                      fontFamily: fonts.extrabold,
                      color:
                        dayDetail.context.critical_count > 0
                          ? SARAI_V2_COLORS.red
                          : SARAI_V2_COLORS.green,
                    },
                  ]}
                >
                  {dayDetail.context.critical_count}
                </Text>
                <Text style={[styles.kpiLbl, { fontFamily: fonts.semibold }]}>Open Alerts</Text>
              </View>
            </View>
          ) : null}

          {loadingDay ? (
            <ActivityIndicator color={SARAI_V2_COLORS.brandPrimary} style={{ marginVertical: 20 }} />
          ) : dayDetail ? (
            <>
              {/* Alerts on This Date (with 🔴 → 🟡 → 🟢 ResolutionDot!) */}
              {dayDetail.alerts_on_day.length > 0 ? (
                <View style={{ gap: 8 }}>
                  <Text style={[styles.sectionTitle, { fontFamily: fonts.extrabold }]}>
                    Alerts on {selectedDate} ({dayDetail.alerts_on_day.length})
                  </Text>
                  {dayDetail.alerts_on_day.map((al) => {
                    const meta = getAlertTypeMeta(al.alert_type);
                    const isResolved =
                      al.status === "acknowledged" ||
                      al.status === "false_alarm_whitelisted" ||
                      al.status === "resolved_auto";
                    return (
                      <Card
                        key={al.id}
                        tone={
                          isResolved
                            ? "green"
                            : al.status === "review_later"
                              ? "amber"
                              : al.severity === "crimson"
                                ? "red"
                                : "amber"
                        }
                        onPress={() => setActiveAlertId(al.id)}
                      >
                        <View style={styles.alertTop}>
                          <ResolutionDot
                            status={al.status}
                            initialSeverity={al.initial_severity ?? al.severity}
                          />
                          {al.room_label ? (
                            <Pill label={`RM ${al.room_label}`} tone="dark" size="sm" />
                          ) : null}
                        </View>
                        <Text style={[styles.alertTitle, { fontFamily: fonts.extrabold }]}>
                          {meta.title}
                        </Text>
                        <Text style={[styles.alertSub, { fontFamily: fonts.medium }]}>
                          {al.summary}
                        </Text>
                        {al.owner_note ? (
                          <Text style={[styles.ownerNote, { fontFamily: fonts.semibold }]}>
                            Note: {al.owner_note}
                          </Text>
                        ) : null}
                      </Card>
                    );
                  })}
                </View>
              ) : null}

              {/* Activity Timeline */}
              <View style={{ gap: 8 }}>
                <Text style={[styles.sectionTitle, { fontFamily: fonts.extrabold }]}>
                  Activity Log ({dayDetail.timeline.length})
                </Text>
                {dayDetail.timeline.length === 0 ? (
                  <Card>
                    <Text style={[styles.emptyText, { fontFamily: fonts.medium }]}>
                      No activity logged for {selectedDate}.
                    </Text>
                  </Card>
                ) : (
                  dayDetail.timeline.map((ev) => {
                    const gapLabel = formatGapLabel(ev.is_backfilled, ev.gap_minutes);
                    const chips = formatFinancialDiffChips(ev.payload);
                    const barColor =
                      ev.severity === "crimson"
                        ? SARAI_V2_COLORS.red
                        : ev.severity === "amber"
                          ? SARAI_V2_COLORS.amber
                          : SARAI_V2_COLORS.brandPrimary;
                    return (
                      <Card key={ev.id} style={[styles.timelineCard, { borderLeftColor: barColor }]}>
                        <View style={styles.evTop}>
                          <Text style={[styles.evSummary, { fontFamily: fonts.bold }]}>
                            {ev.summary}
                          </Text>
                        </View>
                        <View style={styles.evMetaRow}>
                          <Clock size={11} color={SARAI_V2_COLORS.inkMuted} />
                          <Text style={[styles.evMeta, { fontFamily: fonts.medium }]}>
                            {new Date(ev.created_at).toLocaleTimeString("en-IN", {
                              hour: "numeric",
                              minute: "2-digit",
                            })}
                            {ev.room_label ? ` · RM ${ev.room_label}` : ""}
                            {ev.actor_name ? ` · ${ev.actor_name}` : ""}
                          </Text>
                        </View>
                        {(gapLabel || chips.length > 0) ? (
                          <View style={styles.chipWrap}>
                            {gapLabel ? <Pill label={gapLabel} tone="amber" size="sm" /> : null}
                            {chips.map((c) => (
                              <Pill key={c} label={c} tone="neutral" size="sm" />
                            ))}
                          </View>
                        ) : null}
                      </Card>
                    );
                  })
                )}
              </View>
            </>
          ) : null}
        </ScrollView>
      )}

      <OwnerAlertResolutionModal
        visible={Boolean(activeAlertId)}
        hotelId={activeHotelId}
        alertId={activeAlertId}
        onClose={() => setActiveAlertId(null)}
        onResolved={handleRefreshAll}
      />
    </ScreenShell>
  );
}

const styles = StyleSheet.create({
  headerWrap: {
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 10,
    gap: 10,
    backgroundColor: SARAI_V2_COLORS.surface,
    borderBottomWidth: 1,
    borderBottomColor: SARAI_V2_COLORS.borderSubtle,
  },
  headerTop: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  headerRight: { flexDirection: "row", alignItems: "center", gap: 8 },
  title: { fontSize: 20, color: SARAI_V2_COLORS.inkPrimary },
  logContent: { padding: 16, gap: 12, paddingBottom: 32 },
  calHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  calTitle: { fontSize: 15, color: SARAI_V2_COLORS.inkPrimary },
  windowRow: { flexDirection: "row", gap: 6 },
  monthNavRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  monthBtn: {
    width: 34,
    height: 34,
    borderRadius: SARAI_V2_RADIUS.md,
    backgroundColor: SARAI_V2_COLORS.subtle,
    alignItems: "center",
    justifyContent: "center",
  },
  monthTitle: { fontSize: 14.5, color: SARAI_V2_COLORS.inkPrimary },
  jumpPill: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingVertical: 8,
    paddingHorizontal: 12,
    backgroundColor: SARAI_V2_COLORS.redSoft,
    borderRadius: SARAI_V2_RADIUS.md,
  },
  jumpText: { fontSize: 12, color: SARAI_V2_COLORS.red },
  weekRow: { flexDirection: "row", justifyContent: "space-between" },
  weekLabel: {
    width: "14.28%",
    textAlign: "center",
    fontSize: 11,
    color: SARAI_V2_COLORS.inkMuted,
  },
  gridWrap: { flexDirection: "row", flexWrap: "wrap" },
  dayCell: {
    width: "14.28%",
    aspectRatio: 1,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: SARAI_V2_RADIUS.md,
    gap: 3,
  },
  dayCellSelected: {
    backgroundColor: SARAI_V2_COLORS.brandPrimary,
  },
  dayNum: { fontSize: 12.5, color: SARAI_V2_COLORS.inkPrimary },
  dot: { width: 6, height: 6, borderRadius: 3 },
  legendRow: {
    flexDirection: "row",
    justifyContent: "center",
    gap: 14,
    paddingTop: 6,
    borderTopWidth: 1,
    borderTopColor: SARAI_V2_COLORS.borderSubtle,
  },
  legendItem: { flexDirection: "row", alignItems: "center", gap: 5 },
  legendText: { fontSize: 11, color: SARAI_V2_COLORS.inkSecondary },
  kpiRow: { flexDirection: "row", gap: 8 },
  kpiBox: {
    flex: 1,
    backgroundColor: SARAI_V2_COLORS.surface,
    borderWidth: 1,
    borderColor: SARAI_V2_COLORS.borderSubtle,
    borderRadius: SARAI_V2_RADIUS.lg,
    paddingVertical: 10,
    alignItems: "center",
    gap: 1,
  },
  kpiVal: { fontSize: 18, color: SARAI_V2_COLORS.inkPrimary, fontVariant: ["tabular-nums"] },
  kpiLbl: { fontSize: 11, color: SARAI_V2_COLORS.inkSecondary },
  sectionTitle: { fontSize: 14.5, color: SARAI_V2_COLORS.inkPrimary },
  alertTop: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  alertTitle: { fontSize: 14, color: SARAI_V2_COLORS.inkPrimary },
  alertSub: { fontSize: 12.5, color: SARAI_V2_COLORS.inkSecondary },
  ownerNote: { fontSize: 11.5, color: SARAI_V2_COLORS.inkPrimary },
  emptyText: { fontSize: 13, color: SARAI_V2_COLORS.inkSecondary, textAlign: "center", paddingVertical: 8 },
  timelineCard: { borderLeftWidth: 3 },
  evTop: { flexDirection: "row", alignItems: "flex-start" },
  evSummary: { fontSize: 13, color: SARAI_V2_COLORS.inkPrimary, flex: 1 },
  evMetaRow: { flexDirection: "row", alignItems: "center", gap: 5 },
  evMeta: { fontSize: 11, color: SARAI_V2_COLORS.inkSecondary },
  chipWrap: { flexDirection: "row", flexWrap: "wrap", gap: 5 },
});
