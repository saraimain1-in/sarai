import { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { AlertCircle, ChevronRight } from "lucide-react-native";
import {
  ownerEarningsSummarySchema,
  SARAI_V2_COLORS,
  SARAI_V2_RADIUS,
  type OwnerEarningsSummary,
} from "@sarai/shared";
import { AlertBanner, Card, Input, Pill } from "./ui";
import { addDaysToIstDate } from "../lib/desk-helpers";
import { useI18n } from "../lib/i18n";
import { supabase } from "../lib/supabase";

type EarningsPeriod = "today" | "week" | "month" | "custom";

function inr(n: number): string {
  return `₹${Math.round(n).toLocaleString("en-IN")}`;
}

export interface OwnerEarningsTabProps {
  hotelId: string | null;
  onOpenCalendarLog?: () => void;
}

/**
 * Owner-only Earnings Summary Tab.
 * STRICT ISOLATION: Never imported by Front Desk or Kitchen surfaces.
 */
export function OwnerEarningsTab({
  hotelId,
  onOpenCalendarLog,
}: OwnerEarningsTabProps) {
  const { fonts, lang } = useI18n();
  const [period, setPeriod] = useState<EarningsPeriod>("month");
  const [fromDate, setFromDate] = useState(() => addDaysToIstDate(-6));
  const [toDate, setToDate] = useState(() => addDaysToIstDate(0));
  const [data, setData] = useState<OwnerEarningsSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadSummary = useCallback(async () => {
    if (!hotelId) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const validFrom = /^\d{4}-\d{2}-\d{2}$/.test(fromDate.trim()) ? fromDate.trim() : undefined;
      const validTo = /^\d{4}-\d{2}-\d{2}$/.test(toDate.trim()) ? toDate.trim() : undefined;
      const { data: rpcData, error: rpcErr } = await supabase.rpc(
        "get_owner_earnings_summary",
        {
          p_hotel_id: hotelId,
          p_period: period,
          p_from_date: period === "custom" ? validFrom : undefined,
          p_to_date: period === "custom" ? validTo : undefined,
        },
      );
      if (rpcErr || !rpcData) {
        throw new Error(rpcErr?.message ?? "Failed to load earnings summary");
      }
      setData(ownerEarningsSummarySchema.parse(rpcData));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load earnings");
    } finally {
      setLoading(false);
    }
  }, [fromDate, hotelId, period, toDate]);

  useEffect(() => {
    void loadSummary();
  }, [loadSummary]);

  const maxDaily = Math.max(
    1,
    ...(data?.daily_series ?? []).map((p) => Math.max(0, p.logged_total)),
  );

  return (
    <ScrollView
      style={styles.root}
      contentContainerStyle={styles.content}
      showsVerticalScrollIndicator={false}
    >
      {/* Period Selector Pills */}
      <View style={styles.periodRow}>
        {(
          [
            { id: "today", label: lang === "hi" ? "आज" : "Today" },
            { id: "week", label: lang === "hi" ? "7 दिन" : "7 Days" },
            { id: "month", label: lang === "hi" ? "इस महीने" : "This Month" },
            { id: "custom", label: lang === "hi" ? "तारीख चुनें" : "Pick Date" },
          ] as const
        ).map((p) => (
          <Pill
            key={p.id}
            label={p.label}
            size="md"
            tone={period === p.id ? "dark" : "neutral"}
            onPress={() => setPeriod(p.id)}
          />
        ))}
      </View>

      {period === "custom" ? (
        <View style={styles.twoCol}>
          <View style={{ flex: 1 }}>
            <Input
              label="From (YYYY-MM-DD)"
              value={fromDate}
              onChangeText={setFromDate}
              placeholder="2026-12-01"
            />
          </View>
          <View style={{ flex: 1 }}>
            <Input
              label="To (YYYY-MM-DD)"
              value={toDate}
              onChangeText={setToDate}
              placeholder="2026-12-31"
            />
          </View>
        </View>
      ) : null}

      {error ? <AlertBanner tone="red" title={error} /> : null}

      {loading && !data ? (
        <View style={styles.center}>
          <ActivityIndicator color={SARAI_V2_COLORS.brandPrimary} />
        </View>
      ) : data ? (
        <>
          {/* Top 2 Summary Cards */}
          <View style={styles.twoCol}>
            <Card style={{ flex: 1 }}>
              <Text style={[styles.kpiLabel, { fontFamily: fonts.bold }]}>
                {lang === "hi" ? "दर्ज कमाई" : "Logged Earnings"}
              </Text>
              <Text style={[styles.kpiValueGreen, { fontFamily: fonts.extrabold }]}>
                {inr(data.total_logged)}
              </Text>
              <Text style={[styles.kpiSub, { fontFamily: fonts.medium }]}>
                {inr(data.rooms_total)} Rooms · {inr(data.orders_total)} Orders
              </Text>
            </Card>
            <Card style={{ flex: 1 }}>
              <Text style={[styles.kpiLabel, { fontFamily: fonts.bold }]}>
                {lang === "hi" ? "बाकी रकम" : "Balance Due Now"}
              </Text>
              <Text style={[styles.kpiValueAmber, { fontFamily: fonts.extrabold }]}>
                {inr(data.balance_due_now.total)}
              </Text>
              <Text style={[styles.kpiSub, { fontFamily: fonts.medium }]}>
                {data.balance_due_now.open_rooms_count}{" "}
                {data.balance_due_now.open_rooms_count === 1 ? "room" : "rooms"} open
              </Text>
            </Card>
          </View>

          {/* Payment Mode Breakdown */}
          <Card>
            <Text style={[styles.sectionTitle, { fontFamily: fonts.extrabold }]}>
              {lang === "hi" ? "पेमेंट का विवरण" : "Payment Breakdown"}
            </Text>
            <View style={styles.row}>
              <Text style={[styles.rowLabel, { fontFamily: fonts.semibold }]}>
                {lang === "hi" ? "नकद (Cash)" : "Cash"}
              </Text>
              <Text style={[styles.rowVal, { fontFamily: fonts.extrabold }]}>
                {inr(data.collected_cash)}
              </Text>
            </View>
            <View style={styles.divider} />
            <View style={styles.row}>
              <Text style={[styles.rowLabel, { fontFamily: fonts.semibold }]}>UPI</Text>
              <Text style={[styles.rowVal, { fontFamily: fonts.extrabold }]}>
                {inr(data.collected_upi)}
              </Text>
            </View>
            <View style={styles.divider} />
            <View style={styles.row}>
              <Text style={[styles.rowLabel, { fontFamily: fonts.semibold }]}>
                OTA Prepaid
              </Text>
              <Text style={[styles.rowVal, { fontFamily: fonts.extrabold }]}>
                {inr(data.collected_ota)}
              </Text>
            </View>
            <View style={styles.divider} />
            <Pressable
              disabled={!onOpenCalendarLog}
              onPress={onOpenCalendarLog}
              style={styles.row}
            >
              <View style={styles.shortLeft}>
                <AlertCircle
                  size={14}
                  color={data.short_collected > 0 ? SARAI_V2_COLORS.amber : SARAI_V2_COLORS.inkMuted}
                />
                <Text style={[styles.rowLabel, { fontFamily: fonts.semibold }]}>
                  {lang === "hi"
                    ? "कम वसूली / छूट"
                    : "Short-Collected / Discounts"}
                </Text>
              </View>
              <View style={styles.shortRight}>
                <Text
                  style={[
                    styles.rowVal,
                    {
                      fontFamily: fonts.extrabold,
                      color:
                        data.short_collected > 0
                          ? SARAI_V2_COLORS.amber
                          : SARAI_V2_COLORS.inkSecondary,
                    },
                  ]}
                >
                  {inr(data.short_collected)}
                </Text>
                {onOpenCalendarLog ? (
                  <ChevronRight size={15} color={SARAI_V2_COLORS.inkMuted} />
                ) : null}
              </View>
            </Pressable>
          </Card>

          {/* Rooms vs Food Summary */}
          <Card>
            <Text style={[styles.sectionTitle, { fontFamily: fonts.extrabold }]}>
              {lang === "hi" ? "कमरे बनाम खाना" : "Rooms vs Food Orders"}
            </Text>
            <View style={styles.twoCol}>
              <View style={styles.miniTile}>
                <Text style={[styles.miniVal, { fontFamily: fonts.extrabold }]}>
                  {inr(data.rooms_total)}
                </Text>
                <Text style={[styles.miniLbl, { fontFamily: fonts.medium }]}>
                  {data.room_nights} {data.room_nights === 1 ? "room-night" : "room-nights"}
                </Text>
              </View>
              <View style={styles.miniTile}>
                <Text style={[styles.miniVal, { fontFamily: fonts.extrabold }]}>
                  {inr(data.orders_total)}
                </Text>
                <Text style={[styles.miniLbl, { fontFamily: fonts.medium }]}>
                  {data.orders_count} {data.orders_count === 1 ? "order" : "orders"}
                </Text>
              </View>
            </View>
          </Card>

          {/* Daily Breakdown Bar List */}
          {data.daily_series.length > 0 ? (
            <Card>
              <Text style={[styles.sectionTitle, { fontFamily: fonts.extrabold }]}>
                {lang === "hi" ? "रोज़ाना का हिसाब" : "Daily Breakdown"}
              </Text>
              <View style={{ gap: 10 }}>
                {data.daily_series.slice(-14).map((pt) => {
                  const pct = Math.max(4, Math.round((Math.max(0, pt.logged_total) / maxDaily) * 100));
                  return (
                    <View key={pt.date} style={styles.barItem}>
                      <View style={styles.barTop}>
                        <Text style={[styles.barDate, { fontFamily: fonts.semibold }]}>
                          {pt.date}
                        </Text>
                        <Text style={[styles.barAmt, { fontFamily: fonts.bold }]}>
                          {inr(pt.logged_total)}
                        </Text>
                      </View>
                      <View style={styles.barTrack}>
                        <View style={[styles.barFill, { width: `${pct}%` }]} />
                      </View>
                      <Text style={[styles.barSub, { fontFamily: fonts.medium }]}>
                        Rooms {inr(pt.rooms_total)} · Orders {inr(pt.orders_total)}
                        {pt.short_collected > 0 ? ` · Short ${inr(pt.short_collected)}` : ""}
                      </Text>
                    </View>
                  );
                })}
              </View>
            </Card>
          ) : null}

          <Text style={[styles.disclaimer, { fontFamily: fonts.medium }]}>
            {lang === "hi"
              ? "यहाँ सिर्फ ऐप में दर्ज रकम दिखती है (यह GST या टैक्स रजिस्टर नहीं है)।"
              : "Shows logged amounts only (not a tax or GST register)."}
          </Text>
        </>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: SARAI_V2_COLORS.canvas },
  content: { padding: 16, gap: 12, paddingBottom: 32 },
  periodRow: { flexDirection: "row", flexWrap: "wrap", gap: 7 },
  twoCol: { flexDirection: "row", gap: 10 },
  center: { paddingVertical: 40, alignItems: "center" },
  kpiLabel: { fontSize: 11.5, color: SARAI_V2_COLORS.inkSecondary },
  kpiValueGreen: {
    fontSize: 22,
    color: SARAI_V2_COLORS.green,
    fontVariant: ["tabular-nums"],
  },
  kpiValueAmber: {
    fontSize: 22,
    color: SARAI_V2_COLORS.amber,
    fontVariant: ["tabular-nums"],
  },
  kpiSub: { fontSize: 11, color: SARAI_V2_COLORS.inkSecondary },
  sectionTitle: { fontSize: 14.5, color: SARAI_V2_COLORS.inkPrimary },
  row: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingVertical: 4,
  },
  rowLabel: { fontSize: 13, color: SARAI_V2_COLORS.inkPrimary },
  rowVal: { fontSize: 14, color: SARAI_V2_COLORS.inkPrimary, fontVariant: ["tabular-nums"] },
  divider: { height: 1, backgroundColor: SARAI_V2_COLORS.borderSubtle },
  shortLeft: { flexDirection: "row", alignItems: "center", gap: 6 },
  shortRight: { flexDirection: "row", alignItems: "center", gap: 4 },
  miniTile: {
    flex: 1,
    backgroundColor: SARAI_V2_COLORS.subtle,
    borderRadius: SARAI_V2_RADIUS.md,
    padding: 12,
    gap: 2,
  },
  miniVal: { fontSize: 17, color: SARAI_V2_COLORS.inkPrimary, fontVariant: ["tabular-nums"] },
  miniLbl: { fontSize: 11.5, color: SARAI_V2_COLORS.inkSecondary },
  barItem: { gap: 4 },
  barTop: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  barDate: { fontSize: 12, color: SARAI_V2_COLORS.inkSecondary },
  barAmt: { fontSize: 12.5, color: SARAI_V2_COLORS.inkPrimary, fontVariant: ["tabular-nums"] },
  barTrack: {
    height: 8,
    backgroundColor: SARAI_V2_COLORS.subtle,
    borderRadius: SARAI_V2_RADIUS.pill,
    overflow: "hidden",
  },
  barFill: {
    height: "100%",
    backgroundColor: SARAI_V2_COLORS.brandPrimary,
    borderRadius: SARAI_V2_RADIUS.pill,
  },
  barSub: { fontSize: 10.5, color: SARAI_V2_COLORS.inkMuted },
  disclaimer: {
    fontSize: 11.5,
    color: SARAI_V2_COLORS.inkMuted,
    textAlign: "center",
    paddingVertical: 4,
  },
});
