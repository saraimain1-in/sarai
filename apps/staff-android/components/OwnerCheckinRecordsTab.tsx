import { createElement, useCallback, useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Image,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { CalendarDays, ChevronLeft, ChevronRight, Search, X } from "lucide-react-native";
import {
  SARAI_COLORS,
  SARAI_RADIUS,
  ownerCheckinRecordsResponseSchema,
  type OwnerCheckinRecord,
} from "@sarai/shared";
import { addDaysToIstDate } from "../lib/desk-helpers";
import {
  buildMonthCalendarGrid,
  formatMonthTitle,
  shiftMonthIso,
} from "../lib/forensic-calendar";
import { useI18n } from "../lib/i18n";
import { supabase } from "../lib/supabase";

type DatePreset = "all" | "today" | "7d" | "custom";

const WEEKDAYS = ["M", "T", "W", "T", "F", "S", "S"] as const;

const ID_LABELS: Record<NonNullable<OwnerCheckinRecord["id_type"]>, string> = {
  aadhaar: "AADHAAR",
  passport: "PASSPORT",
  driving_licence: "DRIVING LICENCE",
  voter_id: "VOTER ID",
  govt_id: "GOVT ID",
};

export interface OwnerCheckinRecordsTabProps {
  hotelId: string | null;
}

export function OwnerCheckinRecordsTab({ hotelId }: OwnerCheckinRecordsTabProps) {
  const { t } = useI18n();

  const [search, setSearch] = useState("");
  const [datePreset, setDatePreset] = useState<DatePreset>("all");
  const [fromDate, setFromDate] = useState<string>("");
  const [toDate, setToDate] = useState<string>("");

  // Native Month Calendar Modal (Android/iOS fallback — Web uses native <input type="date">)
  const [pickerTarget, setPickerTarget] = useState<"from" | "to" | null>(null);
  const [pickerMonth, setPickerMonth] = useState<string>(() => {
    const today = addDaysToIstDate(0);
    return `${today.slice(0, 7)}-01`;
  });

  const [records, setRecords] = useState<OwnerCheckinRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [expandedStayId, setExpandedStayId] = useState<string | null>(null);
  const [mediaByStay, setMediaByStay] = useState<
    Record<string, { front?: string | null; back?: string | null; sig?: string | null; loading?: boolean }>
  >({});
  const [zoomUri, setZoomUri] = useState<string | null>(null);

  const calendarGrid = useMemo(
    () => buildMonthCalendarGrid(pickerMonth, {}),
    [pickerMonth],
  );

  const loadRecords = useCallback(
    async (opts?: { q?: string; from?: string; to?: string }) => {
      if (!hotelId) {
        setLoading(false);
        return;
      }
      setLoading(true);
      try {
        const qVal = (opts?.q ?? search).trim();
        const fromVal = (opts?.from !== undefined ? opts.from : fromDate).trim();
        const toVal = (opts?.to !== undefined ? opts.to : toDate).trim();

        const { data, error: rpcErr } = await supabase.rpc("get_owner_checkin_records", {
          p_hotel_id: hotelId,
          p_search: qVal || undefined,
          p_limit: 100,
          p_from_date: fromVal || undefined,
          p_to_date: toVal || undefined,
        });
        if (rpcErr || !data) {
          throw new Error(rpcErr?.message ?? "Failed to load check-in records.");
        }
        const parsed = ownerCheckinRecordsResponseSchema.parse(data);
        setRecords(parsed.records);
        setError(null);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Could not load guest register.");
      } finally {
        setLoading(false);
      }
    },
    [fromDate, hotelId, search, toDate],
  );

  useEffect(() => {
    void loadRecords();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hotelId, fromDate, toDate]);

  const handleSelectPreset = (preset: DatePreset) => {
    setDatePreset(preset);
    const today = addDaysToIstDate(0);
    if (preset === "all") {
      setFromDate("");
      setToDate("");
    } else if (preset === "today") {
      setFromDate(today);
      setToDate(today);
    } else if (preset === "7d") {
      setFromDate(addDaysToIstDate(-6));
      setToDate(today);
    } else if (preset === "custom") {
      setFromDate((prev) => prev || today);
      setToDate((prev) => prev || today);
    }
  };

  const handleToggleMedia = async (rec: OwnerCheckinRecord) => {
    if (expandedStayId === rec.stay_id) {
      setExpandedStayId(null);
      return;
    }
    setExpandedStayId(rec.stay_id);
    if (mediaByStay[rec.stay_id]?.front !== undefined || mediaByStay[rec.stay_id]?.loading) {
      return;
    }
    if (!rec.id_front_path && !rec.id_back_path && !rec.signature_path) return;

    setMediaByStay((prev) => ({
      ...prev,
      [rec.stay_id]: { loading: true },
    }));

    const [f, b, s] = await Promise.all([
      rec.id_front_path
        ? supabase.storage.from("guest-kyc").createSignedUrl(rec.id_front_path, 300)
        : Promise.resolve({ data: null }),
      rec.id_back_path
        ? supabase.storage.from("guest-kyc").createSignedUrl(rec.id_back_path, 300)
        : Promise.resolve({ data: null }),
      rec.signature_path
        ? supabase.storage.from("guest-kyc").createSignedUrl(rec.signature_path, 300)
        : Promise.resolve({ data: null }),
    ]);

    setMediaByStay((prev) => ({
      ...prev,
      [rec.stay_id]: {
        loading: false,
        front: f.data?.signedUrl ?? null,
        back: b.data?.signedUrl ?? null,
        sig: s.data?.signedUrl ?? null,
      },
    }));
  };

  const hasDateFilter = Boolean(fromDate || toDate);

  return (
    <ScrollView style={styles.root} contentContainerStyle={{ padding: 16, paddingBottom: 32 }}>
      <View style={styles.searchRow}>
        <Search size={14} color={SARAI_COLORS.inkSecondary} />
        <TextInput
          value={search}
          onChangeText={setSearch}
          onSubmitEditing={() => void loadRecords({ q: search })}
          placeholder={t("records.searchPlaceholder")}
          placeholderTextColor="#A1A1AA"
          style={styles.searchInput}
          returnKeyType="search"
        />
        <Pressable onPress={() => void loadRecords({ q: search })} style={styles.searchBtn}>
          <Text style={styles.searchBtnText}>{t("common.go")}</Text>
        </Pressable>
      </View>

      {/* Date Filter Pills */}
      <View style={styles.dateBar}>
        {(
          [
            { id: "all", label: t("records.filterAll") },
            { id: "today", label: t("records.filterToday") },
            { id: "7d", label: t("records.filter7Days") },
            { id: "custom", label: t("records.filterPickDate") },
          ] as const
        ).map((pill) => {
          const active = datePreset === pill.id;
          return (
            <Pressable
              key={pill.id}
              onPress={() => handleSelectPreset(pill.id)}
              style={[styles.datePill, active && styles.datePillActive]}
            >
              {pill.id === "custom" ? (
                <CalendarDays size={11} color={active ? "#FFFFFF" : SARAI_COLORS.inkPrimary} />
              ) : null}
              <Text style={[styles.datePillText, active && styles.datePillTextActive]}>
                {pill.label}
              </Text>
            </Pressable>
          );
        })}
      </View>

      {/* Custom From / To Date Pickers */}
      {datePreset === "custom" ? (
        <View style={styles.dateInputsRow}>
          <View style={styles.dateInputWrap}>
            <Text style={styles.k}>{t("records.fromDate")}</Text>
            {Platform.OS === "web" ? (
              createElement("input", {
                type: "date",
                value: fromDate,
                max: toDate || undefined,
                onChange: (e: { target: { value: string } }) => {
                  const next = e.target.value;
                  setFromDate(next);
                  if (toDate && next && next > toDate) {
                    setToDate(next);
                  }
                },
                style: {
                  width: "100%",
                  maxWidth: "100%",
                  minWidth: 0,
                  boxSizing: "border-box",
                  display: "block",
                  height: 36,
                  border: "1px solid #0A0A0A",
                  borderRadius: 0,
                  paddingLeft: 8,
                  paddingRight: 8,
                  fontFamily: "JetBrains Mono, ui-monospace, monospace",
                  fontSize: 11,
                  fontWeight: 600,
                  color: "#0D0D0D",
                  backgroundColor: "#FFFFFF",
                },
              })
            ) : (
              <Pressable
                onPress={() => {
                  const seed = fromDate || addDaysToIstDate(0);
                  setPickerMonth(`${seed.slice(0, 7)}-01`);
                  setPickerTarget("from");
                }}
                style={styles.nativeDateBtn}
              >
                <CalendarDays size={12} color={SARAI_COLORS.inkPrimary} />
                <Text style={styles.nativeDateText}>{fromDate || "YYYY-MM-DD"}</Text>
              </Pressable>
            )}
          </View>

          <View style={styles.dateInputWrap}>
            <Text style={styles.k}>{t("records.toDate")}</Text>
            {Platform.OS === "web" ? (
              createElement("input", {
                type: "date",
                value: toDate,
                min: fromDate || undefined,
                onChange: (e: { target: { value: string } }) => {
                  const next = e.target.value;
                  setToDate(next);
                  if (fromDate && next && next < fromDate) {
                    setFromDate(next);
                  }
                },
                style: {
                  width: "100%",
                  maxWidth: "100%",
                  minWidth: 0,
                  boxSizing: "border-box",
                  display: "block",
                  height: 36,
                  border: "1px solid #0A0A0A",
                  borderRadius: 0,
                  paddingLeft: 8,
                  paddingRight: 8,
                  fontFamily: "JetBrains Mono, ui-monospace, monospace",
                  fontSize: 11,
                  fontWeight: 600,
                  color: "#0D0D0D",
                  backgroundColor: "#FFFFFF",
                },
              })
            ) : (
              <Pressable
                onPress={() => {
                  const seed = toDate || addDaysToIstDate(0);
                  setPickerMonth(`${seed.slice(0, 7)}-01`);
                  setPickerTarget("to");
                }}
                style={styles.nativeDateBtn}
              >
                <CalendarDays size={12} color={SARAI_COLORS.inkPrimary} />
                <Text style={styles.nativeDateText}>{toDate || "YYYY-MM-DD"}</Text>
              </Pressable>
            )}
          </View>
        </View>
      ) : null}

      {/* Result Count + Clear Filter Row */}
      <View style={styles.summaryRow}>
        <Text style={styles.summaryText}>
          {t("records.countLabel", { count: records.length })}
          {hasDateFilter ? ` · ${fromDate || "..."} → ${toDate || "..."}` : ""}
        </Text>
        {hasDateFilter ? (
          <Pressable onPress={() => handleSelectPreset("all")}>
            <Text style={styles.clearLink}>{t("common.clear")}</Text>
          </Pressable>
        ) : null}
      </View>

      {loading ? <ActivityIndicator color={SARAI_COLORS.inkPrimary} style={{ marginVertical: 20 }} /> : null}
      {error ? <Text style={styles.err}>{error}</Text> : null}

      {!loading && records.length === 0 ? (
        <View style={styles.emptyBox}>
          <Text style={styles.emptyTitle}>{t("records.emptyTitle")}</Text>
          <Text style={styles.emptyBody}>{t("records.emptyBody")}</Text>
        </View>
      ) : null}

      {records.map((rec) => {
        const hasMedia = Boolean(rec.id_front_path || rec.id_back_path || rec.signature_path);
        const expanded = expandedStayId === rec.stay_id;
        const media = mediaByStay[rec.stay_id];
        return (
          <View key={rec.stay_id} style={styles.card}>
            <View style={styles.cardTop}>
              <View style={styles.roomBadge}>
                <Text style={styles.roomBadgeText}>RM {rec.room_label}</Text>
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.guestName}>{rec.guest_name}</Text>
                <Text style={styles.guestPhone}>{rec.guest_phone_e164}</Text>
              </View>
              <Text style={[styles.statusTag, rec.status === "active" && styles.statusActive]}>
                {rec.status === "active" ? t("records.inHouse") : t("records.checkedOut")}
              </Text>
            </View>

            <View style={styles.metaGrid}>
              <Meta label={t("records.father")} value={rec.father_name ?? "—"} />
              <Meta label={t("records.nationality")} value={rec.nationality ?? "Indian"} />
              <Meta label={t("records.comingFrom")} value={rec.coming_from ?? "—"} />
              <Meta label={t("records.goingTo")} value={rec.going_to ?? "—"} />
              <Meta label={t("records.vehicle")} value={rec.vehicle_number ?? t("records.noVehicle")} mono />
              <Meta label={t("records.idType")} value={rec.id_type ? ID_LABELS[rec.id_type] : t("records.notAttached")} />
              <Meta
                label={t("records.checkin")}
                value={new Date(rec.checkin_datetime ?? rec.checked_in_at).toLocaleString("en-IN", {
                  dateStyle: "medium",
                  timeStyle: "short",
                })}
                mono
              />
              <Meta
                label={t("records.checkout")}
                value={
                  rec.status === "checked_out" && rec.checked_out_at
                    ? new Date(rec.checked_out_at).toLocaleString("en-IN", {
                        dateStyle: "medium",
                        timeStyle: "short",
                      })
                    : rec.checkout_datetime
                      ? new Date(rec.checkout_datetime).toLocaleString("en-IN", {
                          dateStyle: "medium",
                          timeStyle: "short",
                        })
                      : rec.planned_checkout_date
                }
                mono
              />
              <Meta label={t("records.tariffAdv")} value={`₹${rec.nightly_tariff} · Adv ₹${rec.advance_paid}`} mono />
              <Meta label={t("records.loggedBy")} value={rec.checked_in_by_name} />
            </View>

            {rec.guest_address ? (
              <View style={{ marginBottom: 8 }}>
                <Text style={styles.k}>{t("records.homeAddress")}</Text>
                <Text style={styles.v}>{rec.guest_address}</Text>
              </View>
            ) : null}

            {hasMedia ? (
              <Pressable onPress={() => void handleToggleMedia(rec)} style={styles.mediaToggle}>
                <Text style={styles.mediaToggleText}>
                  {expanded ? t("records.hideMedia") : t("records.viewMedia")}
                </Text>
              </Pressable>
            ) : null}

            {expanded && media ? (
              <View style={styles.mediaWrap}>
                {media.loading ? (
                  <ActivityIndicator size="small" color={SARAI_COLORS.inkPrimary} />
                ) : (
                  <View style={styles.mediaRow}>
                    {rec.id_front_path ? (
                      <Thumb label={t("records.idFront")} uri={media.front ?? null} onPress={() => media.front && setZoomUri(media.front)} />
                    ) : null}
                    {rec.id_back_path ? (
                      <Thumb label={t("records.idBack")} uri={media.back ?? null} onPress={() => media.back && setZoomUri(media.back)} />
                    ) : null}
                    {rec.signature_path ? (
                      <Thumb label={t("records.signature")} uri={media.sig ?? null} onPress={() => media.sig && setZoomUri(media.sig)} />
                    ) : null}
                  </View>
                )}
              </View>
            ) : null}
          </View>
        );
      })}

      {/* Native Month Calendar Date Picker Modal (Android/iOS) */}
      <Modal
        visible={pickerTarget !== null}
        transparent
        animationType="fade"
        onRequestClose={() => setPickerTarget(null)}
      >
        <View style={styles.calBackdrop}>
          <View style={styles.calSheet}>
            <View style={styles.calHeader}>
              <Text style={styles.calTitle}>
                {pickerTarget === "from" ? t("records.fromDate") : t("records.toDate")}
              </Text>
              <Pressable onPress={() => setPickerTarget(null)} style={styles.calCloseBtn}>
                <X size={16} color="#FFFFFF" />
              </Pressable>
            </View>
            <View style={styles.calNav}>
              <Pressable onPress={() => setPickerMonth((m) => shiftMonthIso(m, -1))} style={styles.calNavBtn}>
                <ChevronLeft size={16} color={SARAI_COLORS.inkPrimary} />
              </Pressable>
              <Text style={styles.calMonth}>{formatMonthTitle(pickerMonth)}</Text>
              <Pressable onPress={() => setPickerMonth((m) => shiftMonthIso(m, 1))} style={styles.calNavBtn}>
                <ChevronRight size={16} color={SARAI_COLORS.inkPrimary} />
              </Pressable>
            </View>
            <View style={styles.calWeekRow}>
              {WEEKDAYS.map((w, i) => (
                <Text key={`${w}-${i}`} style={styles.calWeekLabel}>
                  {w}
                </Text>
              ))}
            </View>
            <View style={styles.calGrid}>
              {calendarGrid.map((cell, idx) => {
                if (!cell.date) {
                  return <View key={`empty-${idx}`} style={styles.calCellEmpty} />;
                }
                const selectedVal = pickerTarget === "from" ? fromDate : toDate;
                const isSelected = cell.date === selectedVal;
                return (
                  <Pressable
                    key={cell.date}
                    onPress={() => {
                      if (pickerTarget === "from") {
                        setFromDate(cell.date!);
                        if (toDate && cell.date! > toDate) setToDate(cell.date!);
                      } else {
                        setToDate(cell.date!);
                        if (fromDate && cell.date! < fromDate) setFromDate(cell.date!);
                      }
                      setPickerTarget(null);
                    }}
                    style={[styles.calCell, isSelected && styles.calCellSelected]}
                  >
                    <Text style={[styles.calCellText, isSelected && styles.calCellTextSelected]}>
                      {cell.dayNum}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
        </View>
      </Modal>

      <Modal visible={Boolean(zoomUri)} transparent animationType="fade" onRequestClose={() => setZoomUri(null)}>
        <View style={styles.zoomBackdrop}>
          <Pressable onPress={() => setZoomUri(null)} style={styles.zoomClose}>
            <X size={20} color="#FFFFFF" />
          </Pressable>
          {zoomUri ? <Image source={{ uri: zoomUri }} style={styles.zoomImg} resizeMode="contain" /> : null}
        </View>
      </Modal>
    </ScrollView>
  );
}

function Meta({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <View style={styles.metaItem}>
      <Text style={styles.k}>{label}</Text>
      <Text style={[styles.v, mono && styles.vMono]} numberOfLines={2}>
        {value}
      </Text>
    </View>
  );
}

function Thumb({ label, uri, onPress }: { label: string; uri: string | null; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={styles.thumb}>
      {uri ? (
        <Image source={{ uri }} style={styles.thumbImg} resizeMode="cover" />
      ) : (
        <View style={styles.thumbMissing}>
          <Text style={styles.thumbMissingText}>N/A</Text>
        </View>
      )}
      <Text style={styles.thumbLabel}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: "#FFFFFF" },
  searchRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    borderWidth: 1,
    borderColor: SARAI_COLORS.canvasDark,
    paddingLeft: 10,
    marginBottom: 10,
  },
  searchInput: {
    flex: 1,
    paddingVertical: 10,
    fontFamily: "PlusJakartaSans_500Medium",
    fontSize: 12,
    color: SARAI_COLORS.inkPrimary,
  },
  searchBtn: {
    backgroundColor: SARAI_COLORS.canvasDark,
    paddingHorizontal: 14,
    paddingVertical: 11,
  },
  searchBtnText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 10,
    color: "#FFFFFF",
  },
  dateBar: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
    marginBottom: 10,
  },
  datePill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    borderWidth: 1,
    borderColor: "#D4D4D8",
    paddingHorizontal: 10,
    paddingVertical: 7,
    backgroundColor: "#FFFFFF",
  },
  datePillActive: {
    backgroundColor: SARAI_COLORS.canvasDark,
    borderColor: SARAI_COLORS.canvasDark,
  },
  datePillText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 9.5,
    letterSpacing: 0.6,
    color: SARAI_COLORS.inkPrimary,
  },
  datePillTextActive: {
    color: "#FFFFFF",
  },
  dateInputsRow: {
    flexDirection: "row",
    gap: 8,
    marginBottom: 10,
    width: "100%",
  },
  dateInputWrap: {
    flex: 1,
    minWidth: 0,
    overflow: "hidden",
  },
  nativeDateBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    borderWidth: 1,
    borderColor: SARAI_COLORS.canvasDark,
    paddingHorizontal: 10,
    height: 36,
    backgroundColor: "#FFFFFF",
  },
  nativeDateText: {
    fontFamily: "JetBrainsMono_600SemiBold",
    fontSize: 11,
    color: SARAI_COLORS.inkPrimary,
  },
  summaryRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 10,
  },
  summaryText: {
    fontFamily: "JetBrainsMono_600SemiBold",
    fontSize: 10,
    color: SARAI_COLORS.inkSecondary,
  },
  clearLink: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 10,
    color: SARAI_COLORS.crimsonAccent,
    textDecorationLine: "underline",
  },
  err: {
    fontFamily: "PlusJakartaSans_600SemiBold",
    fontSize: 12,
    color: SARAI_COLORS.crimsonAccent,
    marginBottom: 12,
  },
  emptyBox: {
    borderWidth: 1,
    borderColor: SARAI_COLORS.dividerLight,
    padding: 20,
    alignItems: "center",
  },
  emptyTitle: {
    fontFamily: "PlusJakartaSans_700Bold",
    fontSize: 14,
    color: SARAI_COLORS.inkPrimary,
    marginBottom: 4,
  },
  emptyBody: {
    fontFamily: "PlusJakartaSans_400Regular",
    fontSize: 12,
    color: SARAI_COLORS.inkSecondary,
    textAlign: "center",
  },
  card: {
    borderWidth: 1,
    borderColor: SARAI_COLORS.canvasDark,
    padding: 12,
    marginBottom: 12,
    backgroundColor: "#FFFFFF",
    borderRadius: SARAI_RADIUS.none,
  },
  cardTop: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    borderBottomWidth: 1,
    borderBottomColor: SARAI_COLORS.dividerLight,
    paddingBottom: 8,
    marginBottom: 10,
  },
  roomBadge: {
    backgroundColor: SARAI_COLORS.canvasDark,
    paddingHorizontal: 8,
    paddingVertical: 6,
  },
  roomBadgeText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 10,
    color: "#FFFFFF",
  },
  guestName: {
    fontFamily: "PlusJakartaSans_800ExtraBold",
    fontSize: 14,
    color: SARAI_COLORS.inkPrimary,
  },
  guestPhone: {
    fontFamily: "JetBrainsMono_500Medium",
    fontSize: 10,
    color: SARAI_COLORS.inkSecondary,
  },
  statusTag: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 8.5,
    letterSpacing: 0.8,
    color: SARAI_COLORS.inkSecondary,
    borderWidth: 1,
    borderColor: "#D4D4D8",
    paddingHorizontal: 6,
    paddingVertical: 3,
  },
  statusActive: {
    color: SARAI_COLORS.emeraldAccent,
    borderColor: SARAI_COLORS.emeraldAccent,
  },
  metaGrid: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginBottom: 8 },
  metaItem: { width: "47%" },
  k: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 8.5,
    letterSpacing: 0.9,
    color: SARAI_COLORS.inkSecondary,
    marginBottom: 1,
  },
  v: {
    fontFamily: "PlusJakartaSans_600SemiBold",
    fontSize: 11.5,
    color: SARAI_COLORS.inkPrimary,
  },
  vMono: { fontFamily: "JetBrainsMono_600SemiBold", fontSize: 10.5 },
  mediaToggle: {
    borderWidth: 1,
    borderColor: SARAI_COLORS.canvasDark,
    paddingVertical: 9,
    alignItems: "center",
    backgroundColor: "#FAFAFA",
  },
  mediaToggleText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 10,
    letterSpacing: 0.8,
    color: SARAI_COLORS.inkPrimary,
  },
  mediaWrap: { marginTop: 10 },
  mediaRow: { flexDirection: "row", gap: 8 },
  thumb: { flex: 1, borderWidth: 1, borderColor: SARAI_COLORS.canvasDark },
  thumbImg: { width: "100%", height: 74, backgroundColor: "#F4F4F5" },
  thumbMissing: {
    width: "100%",
    height: 74,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#F4F4F5",
  },
  thumbMissingText: { fontFamily: "JetBrainsMono_600SemiBold", fontSize: 10, color: "#71717A" },
  thumbLabel: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 8,
    textAlign: "center",
    paddingVertical: 4,
    color: SARAI_COLORS.inkPrimary,
  },
  calBackdrop: {
    flex: 1,
    backgroundColor: "rgba(10,10,10,0.75)",
    justifyContent: "center",
    alignItems: "center",
    padding: 20,
  },
  calSheet: {
    width: "100%",
    maxWidth: 340,
    backgroundColor: "#FFFFFF",
    borderWidth: 1,
    borderColor: SARAI_COLORS.canvasDark,
  },
  calHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    backgroundColor: SARAI_COLORS.canvasDark,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  calTitle: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 11,
    letterSpacing: 1.2,
    color: "#FFFFFF",
  },
  calCloseBtn: { padding: 4 },
  calNav: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: SARAI_COLORS.dividerLight,
  },
  calNavBtn: { padding: 6, borderWidth: 1, borderColor: "#D4D4D8" },
  calMonth: {
    fontFamily: "PlusJakartaSans_700Bold",
    fontSize: 13,
    color: SARAI_COLORS.inkPrimary,
  },
  calWeekRow: {
    flexDirection: "row",
    paddingHorizontal: 10,
    paddingTop: 8,
  },
  calWeekLabel: {
    width: "14.28%",
    textAlign: "center",
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 10,
    color: SARAI_COLORS.inkSecondary,
  },
  calGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    padding: 10,
  },
  calCellEmpty: { width: "14.28%", height: 38 },
  calCell: {
    width: "14.28%",
    height: 38,
    alignItems: "center",
    justifyContent: "center",
  },
  calCellSelected: {
    backgroundColor: SARAI_COLORS.canvasDark,
  },
  calCellText: {
    fontFamily: "JetBrainsMono_600SemiBold",
    fontSize: 12,
    color: SARAI_COLORS.inkPrimary,
  },
  calCellTextSelected: {
    color: "#FFFFFF",
  },
  zoomBackdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.92)",
    justifyContent: "center",
    alignItems: "center",
    padding: 20,
  },
  zoomClose: {
    position: "absolute",
    top: 40,
    right: 20,
    borderWidth: 1,
    borderColor: "#FFFFFF",
    padding: 8,
    zIndex: 10,
  },
  zoomImg: { width: "100%", height: "75%" },
});
