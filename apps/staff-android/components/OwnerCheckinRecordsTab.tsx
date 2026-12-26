import { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  Image,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { CalendarDays, Search, X } from "lucide-react-native";
import {
  SARAI_COLORS,
  SARAI_RADIUS,
  ownerCheckinRecordsResponseSchema,
  type OwnerCheckinRecord,
} from "@sarai/shared";
import { addDaysToIstDate } from "../lib/desk-helpers";
import { useI18n } from "../lib/i18n";
import { supabase } from "../lib/supabase";
import { SaraiDateTimePickerModal } from "./SaraiDateTimePickerModal";
import {
  EditCheckinRecordModal,
  type EditCheckinRecordInitial,
} from "./EditCheckinRecordModal";
import { AddRoomsToGroupModal } from "./AddRoomsToGroupModal";

type DatePreset = "all" | "today" | "7d" | "custom";

function formatRecordGuests(rec: OwnerCheckinRecord): string {
  const m = rec.men_count ?? 0;
  const w = rec.women_count ?? 0;
  const b = rec.boys_count ?? 0;
  const g = rec.girls_count ?? 0;
  const sum = m + w + b + g;
  if (sum > 0) {
    return `${sum} (${m}M · ${w}W · ${b}B · ${g}G)`;
  }
  return String(rec.guest_count);
}

const ID_LABELS: Record<NonNullable<OwnerCheckinRecord["id_type"]>, string> = {
  aadhaar: "AADHAAR",
  passport: "PASSPORT",
  driving_licence: "DRIVING LICENCE",
  voter_id: "VOTER ID",
  govt_id: "GOVT ID",
};

export interface OwnerCheckinRecordsTabProps {
  hotelId: string | null;
  role?: "owner" | "front_desk";
}

export function OwnerCheckinRecordsTab({
  hotelId,
  role = "owner",
}: OwnerCheckinRecordsTabProps) {
  const { t } = useI18n();
  const isOwner = role === "owner";

  const [editingRecord, setEditingRecord] = useState<EditCheckinRecordInitial | null>(null);
  const [addRoomTarget, setAddRoomTarget] = useState<{
    stay_id: string;
    room_id: string;
    room_label: string;
    guest_name: string;
  } | null>(null);

  const [search, setSearch] = useState("");
  const [datePreset, setDatePreset] = useState<DatePreset>("all");
  const [fromDate, setFromDate] = useState<string>("");
  const [toDate, setToDate] = useState<string>("");

  // Bordered CRED Calendar Date Picker Modal (Web + Android)
  const [pickerTarget, setPickerTarget] = useState<"from" | "to" | null>(null);

  const [records, setRecords] = useState<OwnerCheckinRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [expandedStayId, setExpandedStayId] = useState<string | null>(null);
  const [mediaByStay, setMediaByStay] = useState<
    Record<
      string,
      {
        front?: string | null;
        back?: string | null;
        sig?: string | null;
        co?: Record<number, { front?: string | null; back?: string | null; sig?: string | null }>;
        loading?: boolean;
      }
    >
  >({});
  const [zoomUri, setZoomUri] = useState<string | null>(null);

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

        const { data, error: rpcErr } = await supabase.rpc("get_checkin_register_records", {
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
    if (
      !rec.id_front_path &&
      !rec.id_back_path &&
      !rec.signature_path &&
      (rec.additional_guests ?? []).length === 0
    ) {
      return;
    }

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

    const coMap: Record<number, { front?: string | null; back?: string | null; sig?: string | null }> = {};
    await Promise.all(
      (rec.additional_guests ?? []).map(async (cg, idx) => {
        const [cf, cb, cs] = await Promise.all([
          cg.id_front_path
            ? supabase.storage.from("guest-kyc").createSignedUrl(cg.id_front_path, 300)
            : Promise.resolve({ data: null }),
          cg.id_back_path
            ? supabase.storage.from("guest-kyc").createSignedUrl(cg.id_back_path, 300)
            : Promise.resolve({ data: null }),
          cg.signature_path
            ? supabase.storage.from("guest-kyc").createSignedUrl(cg.signature_path, 300)
            : Promise.resolve({ data: null }),
        ]);
        coMap[idx] = {
          front: cf.data?.signedUrl ?? null,
          back: cb.data?.signedUrl ?? null,
          sig: cs.data?.signedUrl ?? null,
        };
      }),
    );

    setMediaByStay((prev) => ({
      ...prev,
      [rec.stay_id]: {
        loading: false,
        front: f.data?.signedUrl ?? null,
        back: b.data?.signedUrl ?? null,
        sig: s.data?.signedUrl ?? null,
        co: coMap,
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

      {/* Custom From / To Date Pickers (Bordered CRED Calendar on Web + Android) */}
      {datePreset === "custom" ? (
        <View style={styles.dateInputsRow}>
          <View style={styles.dateInputWrap}>
            <Text style={styles.k}>{t("records.fromDate")}</Text>
            <Pressable
              onPress={() => setPickerTarget("from")}
              style={styles.nativeDateBtn}
            >
              <CalendarDays size={12} color={SARAI_COLORS.inkPrimary} />
              <Text style={styles.nativeDateText}>{fromDate || "YYYY-MM-DD"}</Text>
            </Pressable>
          </View>

          <View style={styles.dateInputWrap}>
            <Text style={styles.k}>{t("records.toDate")}</Text>
            <Pressable
              onPress={() => setPickerTarget("to")}
              style={styles.nativeDateBtn}
            >
              <CalendarDays size={12} color={SARAI_COLORS.inkPrimary} />
              <Text style={styles.nativeDateText}>{toDate || "YYYY-MM-DD"}</Text>
            </Pressable>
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
        const coGuests = rec.additional_guests ?? [];
        const hasMedia = Boolean(
          rec.id_front_path || rec.id_back_path || rec.signature_path || coGuests.length > 0,
        );
        const expanded = expandedStayId === rec.stay_id;
        const media = mediaByStay[rec.stay_id];
        return (
          <View key={rec.stay_id} style={styles.card}>
            <View style={styles.cardTopBar}>
              <View style={styles.cardTopLeft}>
                <View style={styles.roomBadge}>
                  <Text style={styles.roomBadgeText}>RM {rec.room_label}</Text>
                </View>
                <Text style={[styles.statusTag, rec.status === "active" && styles.statusActive]}>
                  {rec.status === "active" ? t("records.inHouse") : t("records.checkedOut")}
                </Text>
              </View>
              <View style={styles.cardTopActions}>
                <Pressable
                  onPress={() =>
                    setEditingRecord({
                      stay_id: rec.stay_id,
                      room_label: rec.room_label,
                      guest_name: rec.guest_name,
                      guest_phone_e164: rec.guest_phone_e164,
                      father_name: rec.father_name,
                      nationality: rec.nationality,
                      guest_address: rec.guest_address,
                      coming_from: rec.coming_from,
                      going_to: rec.going_to,
                      vehicle_number: rec.vehicle_number,
                      id_type: rec.id_type,
                      id_front_path: rec.id_front_path,
                      id_back_path: rec.id_back_path,
                      signature_path: rec.signature_path,
                      men_count: rec.men_count ?? 0,
                      women_count: rec.women_count ?? 0,
                      boys_count: rec.boys_count ?? 0,
                      girls_count: rec.girls_count ?? 0,
                      staff_note: rec.staff_note ?? null,
                      additional_guests: coGuests,
                    })
                  }
                  style={styles.editBtn}
                >
                  <Text style={styles.editBtnText}>{t("m6.editBtnShort")}</Text>
                </Pressable>
                {rec.status === "active" ? (
                  <Pressable
                    onPress={() =>
                      setAddRoomTarget({
                        stay_id: rec.stay_id,
                        room_id: rec.room_id,
                        room_label: rec.room_label,
                        guest_name: rec.guest_name,
                      })
                    }
                    style={styles.addRoomShortBtn}
                  >
                    <Text style={styles.addRoomShortText}>{t("m6.addRoomShort")}</Text>
                  </Pressable>
                ) : null}
              </View>
            </View>

            <View style={styles.cardGuestBlock}>
              <Text style={styles.guestName}>{rec.guest_name}</Text>
              <Text style={styles.guestPhone}>
                {rec.guest_phone_e164}
                {(rec.group_rooms_count ?? 1) > 1
                  ? ` · ${t("m6.groupBadge", { count: rec.group_rooms_count ?? 1 })}`
                  : ""}
                {coGuests.length > 0
                  ? ` · ${t("m6.coGuestCount", { count: coGuests.length })}`
                  : ""}
              </Text>
            </View>

            <View style={styles.metaGrid}>
              <Meta label={t("records.father")} value={rec.father_name ?? "—"} />
              <Meta label={t("records.nationality")} value={rec.nationality ?? "Indian"} />
              <Meta label={t("records.guests")} value={formatRecordGuests(rec)} mono />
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
              {isOwner && rec.nightly_tariff !== null ? (
                <Meta
                  label={t("records.tariffAdv")}
                  value={`₹${rec.nightly_tariff} · Adv ₹${rec.advance_paid ?? 0}`}
                  mono
                />
              ) : null}
              {isOwner && (rec.bill_adjustment_amount ?? 0) !== 0 ? (
                <Meta
                  label="ADJ / DISC"
                  value={`${(rec.bill_adjustment_amount ?? 0) < 0 ? "−" : "+"}₹${Math.abs(rec.bill_adjustment_amount ?? 0)}${rec.bill_adjustment_reason ? ` (${rec.bill_adjustment_reason})` : ""}`}
                  mono
                />
              ) : null}
              <Meta label={t("records.loggedBy")} value={rec.checked_in_by_name} />
            </View>

            {rec.staff_note ? (
              <View style={styles.noteBox}>
                <Text style={styles.k}>{t("m6.staffNoteLabel")}</Text>
                <Text style={styles.v}>{rec.staff_note}</Text>
              </View>
            ) : null}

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
                  <View style={{ gap: 8 }}>
                    {rec.id_front_path || rec.id_back_path || rec.signature_path ? (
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
                    ) : null}
                    {coGuests.map((cg, idx) => {
                      const cm = media.co?.[idx];
                      return (
                        <View key={`${cg.full_name}-${idx}`} style={{ borderTopWidth: 1, borderTopColor: "#E4E4E7", paddingTop: 6 }}>
                          <Text style={[styles.k, { marginBottom: 4 }]}>
                            #{idx + 2} · {cg.full_name.toUpperCase()} ({ID_LABELS[cg.id_type]})
                          </Text>
                          <View style={styles.mediaRow}>
                            {cg.id_front_path ? (
                              <Thumb label={t("records.idFront")} uri={cm?.front ?? null} onPress={() => cm?.front && setZoomUri(cm.front)} />
                            ) : null}
                            {cg.id_back_path ? (
                              <Thumb label={t("records.idBack")} uri={cm?.back ?? null} onPress={() => cm?.back && setZoomUri(cm.back)} />
                            ) : null}
                            {cg.signature_path ? (
                              <Thumb label={t("records.signature")} uri={cm?.sig ?? null} onPress={() => cm?.sig && setZoomUri(cm.sig)} />
                            ) : null}
                          </View>
                        </View>
                      );
                    })}
                  </View>
                )}
              </View>
            ) : null}
          </View>
        );
      })}

      <SaraiDateTimePickerModal
        visible={pickerTarget !== null}
        mode="date"
        title={pickerTarget === "from" ? t("records.fromDate") : t("records.toDate")}
        value={pickerTarget === "from" ? fromDate || addDaysToIstDate(0) : toDate || addDaysToIstDate(0)}
        minDate={pickerTarget === "to" && fromDate ? fromDate : undefined}
        maxDate={pickerTarget === "from" && toDate ? toDate : undefined}
        onSelect={(pickedDate) => {
          if (pickerTarget === "from") {
            setFromDate(pickedDate);
            if (toDate && pickedDate > toDate) setToDate(pickedDate);
          } else {
            setToDate(pickedDate);
            if (fromDate && pickedDate < fromDate) setFromDate(pickedDate);
          }
        }}
        onClose={() => setPickerTarget(null)}
      />

      <Modal visible={Boolean(zoomUri)} transparent animationType="fade" onRequestClose={() => setZoomUri(null)}>
        <View style={styles.zoomBackdrop}>
          <Pressable onPress={() => setZoomUri(null)} style={styles.zoomClose}>
            <X size={20} color="#FFFFFF" />
          </Pressable>
          {zoomUri ? <Image source={{ uri: zoomUri }} style={styles.zoomImg} resizeMode="contain" /> : null}
        </View>
      </Modal>

      <EditCheckinRecordModal
        visible={editingRecord !== null}
        hotelId={hotelId}
        record={editingRecord}
        onClose={() => setEditingRecord(null)}
        onSaved={async () => {
          if (editingRecord) {
            setMediaByStay((prev) => {
              const next = { ...prev };
              delete next[editingRecord.stay_id];
              return next;
            });
          }
          await loadRecords();
        }}
      />

      <AddRoomsToGroupModal
        visible={addRoomTarget !== null}
        hotelId={hotelId}
        stayId={addRoomTarget?.stay_id ?? null}
        roomId={addRoomTarget?.room_id ?? null}
        roomLabel={addRoomTarget?.room_label ?? ""}
        guestName={addRoomTarget?.guest_name ?? ""}
        onClose={() => setAddRoomTarget(null)}
        onAdded={async () => {
          await loadRecords();
        }}
      />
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
  cardTopBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    flexWrap: "wrap",
    gap: 6,
    marginBottom: 8,
  },
  cardTopLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  cardTopActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  cardGuestBlock: {
    borderBottomWidth: 1,
    borderBottomColor: SARAI_COLORS.dividerLight,
    paddingBottom: 8,
    marginBottom: 10,
  },
  roomBadge: {
    backgroundColor: SARAI_COLORS.canvasDark,
    paddingHorizontal: 8,
    paddingVertical: 5,
  },
  roomBadgeText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 10,
    color: "#FFFFFF",
  },
  guestName: {
    fontFamily: "PlusJakartaSans_800ExtraBold",
    fontSize: 15,
    lineHeight: 20,
    color: SARAI_COLORS.inkPrimary,
    marginBottom: 2,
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
  editBtn: {
    borderWidth: 1,
    borderColor: SARAI_COLORS.canvasDark,
    backgroundColor: "#FFFFFF",
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  editBtnText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 8.5,
    color: SARAI_COLORS.inkPrimary,
  },
  addRoomShortBtn: {
    borderWidth: 1,
    borderColor: SARAI_COLORS.canvasDark,
    backgroundColor: SARAI_COLORS.canvasDark,
    paddingHorizontal: 7,
    paddingVertical: 4,
  },
  addRoomShortText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 8.5,
    color: "#FFFFFF",
  },
  noteBox: {
    borderWidth: 1,
    borderColor: "#FDE68A",
    backgroundColor: "#FFFBEB",
    padding: 8,
    marginBottom: 8,
  },
});
