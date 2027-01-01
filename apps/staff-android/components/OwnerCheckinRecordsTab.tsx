import { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  Image,
  Linking,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { CalendarDays, FileText, IdCard, ReceiptText, Search, X } from "lucide-react-native";
import { isPdfKycAsset } from "../lib/kyc-upload";
import {
  ownerCheckinRecordsResponseSchema,
  SARAI_V2_COLORS,
  SARAI_V2_RADIUS,
  type OwnerCheckinRecord,
} from "@sarai/shared";
import { AddRoomsToGroupModal } from "./AddRoomsToGroupModal";
import {
  EditCheckinRecordModal,
  type EditCheckinRecordInitial,
} from "./EditCheckinRecordModal";
import { SaraiDateTimePickerModal } from "./SaraiDateTimePickerModal";
import { StayBillModal } from "./StayBillModal";
import { AlertBanner, Button, Card, Pill } from "./ui";
import { addDaysToIstDate } from "../lib/desk-helpers";
import { useI18n } from "../lib/i18n";
import { supabase } from "../lib/supabase";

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
  aadhaar: "Aadhaar",
  passport: "Passport",
  driving_licence: "Driving Licence",
  voter_id: "Voter ID",
  govt_id: "Govt ID",
};

export interface OwnerCheckinRecordsTabProps {
  hotelId: string | null;
  role?: "owner" | "front_desk";
}

export function OwnerCheckinRecordsTab({
  hotelId,
  role = "owner",
}: OwnerCheckinRecordsTabProps) {
  const { fonts, lang } = useI18n();
  const isOwner = role === "owner";

  const [editingRecord, setEditingRecord] = useState<EditCheckinRecordInitial | null>(null);
  const [billStayId, setBillStayId] = useState<string | null>(null);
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
    <ScrollView
      style={styles.root}
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
    >
      {/* Search Bar */}
      <View style={styles.searchRow}>
        <Search size={16} color={SARAI_V2_COLORS.inkMuted} />
        <TextInput
          value={search}
          onChangeText={setSearch}
          onSubmitEditing={() => void loadRecords({ q: search })}
          placeholder={
            lang === "hi"
              ? "मेहमान, फ़ोन या गाड़ी नंबर खोजें..."
              : "Search guest, phone, vehicle..."
          }
          placeholderTextColor={SARAI_V2_COLORS.inkMuted}
          style={[styles.searchInput, { fontFamily: fonts.medium }]}
          returnKeyType="search"
        />
        <Pressable
          onPress={() => void loadRecords({ q: search })}
          style={styles.searchBtn}
        >
          <Text style={[styles.searchBtnText, { fontFamily: fonts.bold }]}>
            {lang === "hi" ? "खोजें" : "Go"}
          </Text>
        </Pressable>
      </View>

      {/* Date Filter Pills */}
      <View style={styles.dateBar}>
        {(
          [
            { id: "all", label: lang === "hi" ? "सभी" : "All" },
            { id: "today", label: lang === "hi" ? "आज" : "Today" },
            { id: "7d", label: lang === "hi" ? "7 दिन" : "7 Days" },
            { id: "custom", label: lang === "hi" ? "तारीख चुनें" : "Pick Date" },
          ] as const
        ).map((pill) => (
          <Pill
            key={pill.id}
            label={pill.label}
            size="md"
            tone={datePreset === pill.id ? "dark" : "neutral"}
            leftIcon={
              pill.id === "custom" ? (
                <CalendarDays
                  size={12}
                  color={datePreset === "custom" ? SARAI_V2_COLORS.white : SARAI_V2_COLORS.inkSecondary}
                />
              ) : undefined
            }
            onPress={() => handleSelectPreset(pill.id)}
          />
        ))}
      </View>

      {datePreset === "custom" ? (
        <View style={styles.dateInputsRow}>
          <View style={{ flex: 1, gap: 4 }}>
            <Text style={[styles.metaLabel, { fontFamily: fonts.semibold }]}>From</Text>
            <Pressable
              onPress={() => setPickerTarget("from")}
              style={styles.dateBtn}
            >
              <CalendarDays size={14} color={SARAI_V2_COLORS.inkPrimary} />
              <Text style={[styles.dateBtnText, { fontFamily: fonts.semibold }]}>
                {fromDate || "YYYY-MM-DD"}
              </Text>
            </Pressable>
          </View>
          <View style={{ flex: 1, gap: 4 }}>
            <Text style={[styles.metaLabel, { fontFamily: fonts.semibold }]}>To</Text>
            <Pressable
              onPress={() => setPickerTarget("to")}
              style={styles.dateBtn}
            >
              <CalendarDays size={14} color={SARAI_V2_COLORS.inkPrimary} />
              <Text style={[styles.dateBtnText, { fontFamily: fonts.semibold }]}>
                {toDate || "YYYY-MM-DD"}
              </Text>
            </Pressable>
          </View>
        </View>
      ) : null}

      <View style={styles.summaryRow}>
        <Text style={[styles.summaryText, { fontFamily: fonts.semibold }]}>
          {records.length} {records.length === 1 ? "stay" : "stays"}
          {hasDateFilter ? ` · ${fromDate || "..."} → ${toDate || "..."}` : ""}
        </Text>
        {hasDateFilter ? (
          <Pressable onPress={() => handleSelectPreset("all")}>
            <Text style={[styles.clearLink, { fontFamily: fonts.bold }]}>
              {lang === "hi" ? "साफ़ करें" : "Clear"}
            </Text>
          </Pressable>
        ) : null}
      </View>

      {loading ? (
        <ActivityIndicator color={SARAI_V2_COLORS.brandPrimary} style={{ marginVertical: 24 }} />
      ) : null}
      {error ? <AlertBanner tone="red" title={error} /> : null}

      {!loading && records.length === 0 ? (
        <Card>
          <Text style={[styles.emptyTitle, { fontFamily: fonts.extrabold }]}>
            {lang === "hi" ? "कोई रिकॉर्ड नहीं मिला" : "No Check-In Records"}
          </Text>
          <Text style={[styles.emptyBody, { fontFamily: fonts.medium }]}>
            {lang === "hi"
              ? "चेक-इन होते ही मेहमानों का रिकॉर्ड यहाँ दिखेगा।"
              : "Guest stays will appear here as soon as check-ins are logged."}
          </Text>
        </Card>
      ) : null}

      {records.map((rec) => {
        const coGuests = rec.additional_guests ?? [];
        const hasMedia = Boolean(
          rec.id_front_path || rec.id_back_path || rec.signature_path || coGuests.length > 0,
        );
        const expanded = expandedStayId === rec.stay_id;
        const media = mediaByStay[rec.stay_id];

        return (
          <Card key={rec.stay_id}>
            <View style={styles.cardTopBar}>
              <View style={styles.cardTopLeft}>
                <View style={styles.roomBadge}>
                  <Text style={[styles.roomBadgeText, { fontFamily: fonts.extrabold }]}>
                    RM {rec.room_label}
                  </Text>
                </View>
                <Pill
                  label={
                    rec.status === "active"
                      ? lang === "hi"
                        ? "ठहरे हुए"
                        : "In-House"
                      : lang === "hi"
                        ? "चेक आउट"
                        : "Checked Out"
                  }
                  tone={rec.status === "active" ? "green" : "neutral"}
                />
              </View>
              <View style={styles.cardTopActions}>
                <Pill
                  label={lang === "hi" ? "बदलें" : "Edit"}
                  tone="neutral"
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
                />
                {rec.status === "active" ? (
                  <Pill
                    label="+ Room"
                    tone="brand"
                    onPress={() =>
                      setAddRoomTarget({
                        stay_id: rec.stay_id,
                        room_id: rec.room_id,
                        room_label: rec.room_label,
                        guest_name: rec.guest_name,
                      })
                    }
                  />
                ) : null}
              </View>
            </View>

            <View>
              <Text style={[styles.guestName, { fontFamily: fonts.extrabold }]}>
                {rec.guest_name}
              </Text>
              <Text style={[styles.guestPhone, { fontFamily: fonts.medium }]}>
                {rec.guest_phone_e164} · {formatRecordGuests(rec)}
                {(rec.group_rooms_count ?? 1) > 1
                  ? ` · ${rec.group_rooms_count} Rooms`
                  : ""}
                {coGuests.length > 0 ? ` · +${coGuests.length} ID` : ""}
              </Text>
            </View>

            <View style={styles.metaGrid}>
              <Meta label="Coming From" value={rec.coming_from ?? "—"} />
              <Meta label="Going To" value={rec.going_to ?? "—"} />
              <Meta label="Vehicle" value={rec.vehicle_number ?? "None"} />
              <Meta
                label="ID Type"
                value={rec.id_type ? ID_LABELS[rec.id_type] : "Not attached"}
              />
              <Meta
                label="Check-In"
                value={new Date(rec.checkin_datetime ?? rec.checked_in_at).toLocaleString(
                  "en-IN",
                  { dateStyle: "medium", timeStyle: "short" },
                )}
              />
              <Meta
                label="Check-Out"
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
              />
              {isOwner && rec.nightly_tariff !== null ? (
                <Meta
                  label="Rate / Advance"
                  value={`₹${rec.nightly_tariff} · Adv ₹${rec.advance_paid ?? 0}`}
                />
              ) : null}
              <Meta label="Logged By" value={rec.checked_in_by_name} />
            </View>

            {rec.staff_note ? (
              <View style={styles.noteBox}>
                <Text style={[styles.metaLabel, { fontFamily: fonts.bold }]}>Staff Note</Text>
                <Text style={[styles.metaValue, { fontFamily: fonts.medium }]}>
                  {rec.staff_note}
                </Text>
              </View>
            ) : null}

            {/* Primary 2-Button Action Row: ID & Signature + View Bill */}
            <View style={styles.actionsRow}>
              <Button
                label={
                  hasMedia
                    ? expanded
                      ? lang === "hi"
                        ? "ID छुपाएं"
                        : "Hide ID"
                      : lang === "hi"
                        ? "ID और साइन"
                        : "ID & Signature"
                    : lang === "hi"
                      ? "कोई ID नहीं"
                      : "No ID Photo"
                }
                variant="soft"
                size="sm"
                disabled={!hasMedia}
                style={{ flex: 1 }}
                leftIcon={<IdCard size={14} color={SARAI_V2_COLORS.brandPrimary} />}
                onPress={() => void handleToggleMedia(rec)}
              />
              <Button
                label={lang === "hi" ? "बिल देखें" : "View Bill"}
                variant="outline"
                size="sm"
                style={{ flex: 1 }}
                leftIcon={<ReceiptText size={14} color={SARAI_V2_COLORS.inkPrimary} />}
                onPress={() => setBillStayId(rec.stay_id)}
              />
            </View>

            {expanded && media ? (
              <View style={styles.mediaWrap}>
                {media.loading ? (
                  <ActivityIndicator size="small" color={SARAI_V2_COLORS.brandPrimary} />
                ) : (
                  <View style={{ gap: 10 }}>
                    {rec.id_front_path || rec.id_back_path || rec.signature_path ? (
                      <View style={styles.mediaRow}>
                        {rec.id_front_path ? (
                          <Thumb
                            label="ID Front"
                            uri={media.front ?? null}
                            onPress={() => media.front && setZoomUri(media.front)}
                          />
                        ) : null}
                        {rec.id_back_path ? (
                          <Thumb
                            label="ID Back"
                            uri={media.back ?? null}
                            onPress={() => media.back && setZoomUri(media.back)}
                          />
                        ) : null}
                        {rec.signature_path ? (
                          <Thumb
                            label="Signature"
                            uri={media.sig ?? null}
                            onPress={() => media.sig && setZoomUri(media.sig)}
                          />
                        ) : null}
                      </View>
                    ) : null}
                    {coGuests.map((cg, idx) => {
                      const cm = media.co?.[idx];
                      return (
                        <View key={`${cg.full_name}-${idx}`} style={styles.coGuestBlock}>
                          <Text style={[styles.metaLabel, { fontFamily: fonts.bold }]}>
                            #{idx + 2} · {cg.full_name} ({ID_LABELS[cg.id_type]})
                          </Text>
                          <View style={styles.mediaRow}>
                            {cg.id_front_path ? (
                              <Thumb
                                label="ID Front"
                                uri={cm?.front ?? null}
                                onPress={() => cm?.front && setZoomUri(cm.front)}
                              />
                            ) : null}
                            {cg.id_back_path ? (
                              <Thumb
                                label="ID Back"
                                uri={cm?.back ?? null}
                                onPress={() => cm?.back && setZoomUri(cm.back)}
                              />
                            ) : null}
                            {cg.signature_path ? (
                              <Thumb
                                label="Signature"
                                uri={cm?.sig ?? null}
                                onPress={() => cm?.sig && setZoomUri(cm.sig)}
                              />
                            ) : null}
                          </View>
                        </View>
                      );
                    })}
                  </View>
                )}
              </View>
            ) : null}
          </Card>
        );
      })}

      <SaraiDateTimePickerModal
        visible={pickerTarget !== null}
        mode="date"
        title={pickerTarget === "from" ? "From Date" : "To Date"}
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

      <Modal
        visible={Boolean(zoomUri)}
        transparent
        animationType="fade"
        onRequestClose={() => setZoomUri(null)}
      >
        <View style={styles.zoomBackdrop}>
          <Pressable onPress={() => setZoomUri(null)} style={styles.zoomClose}>
            <X size={20} color="#FFFFFF" />
          </Pressable>
          {zoomUri ? (
            <Image source={{ uri: zoomUri }} style={styles.zoomImg} resizeMode="contain" />
          ) : null}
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

      <StayBillModal
        visible={Boolean(billStayId)}
        hotelId={hotelId}
        stayId={billStayId}
        onClose={() => setBillStayId(null)}
        onSaved={() => loadRecords()}
      />
    </ScrollView>
  );
}

function Meta({ label, value }: { label: string; value: string }) {
  const { fonts } = useI18n();
  return (
    <View style={styles.metaItem}>
      <Text style={[styles.metaLabel, { fontFamily: fonts.semibold }]}>{label}</Text>
      <Text style={[styles.metaValue, { fontFamily: fonts.bold }]} numberOfLines={2}>
        {value}
      </Text>
    </View>
  );
}

function Thumb({
  label,
  uri,
  onPress,
}: {
  label: string;
  uri: string | null;
  onPress: () => void;
}) {
  const { fonts } = useI18n();
  const isPdf = isPdfKycAsset(uri);
  return (
    <Pressable
      onPress={() => {
        if (isPdf && uri) {
          void Linking.openURL(uri);
          return;
        }
        onPress();
      }}
      style={styles.thumb}
    >
      {uri ? (
        isPdf ? (
          <View style={[styles.thumbMissing, { backgroundColor: "#EFF6FF", gap: 3 }]}>
            <FileText size={20} color={SARAI_V2_COLORS.brandPrimary} />
            <Text style={[styles.thumbMissingText, { fontFamily: fonts.bold, color: SARAI_V2_COLORS.brandPrimary }]}>
              PDF
            </Text>
          </View>
        ) : (
          <Image source={{ uri }} style={styles.thumbImg} resizeMode="cover" />
        )
      ) : (
        <View style={styles.thumbMissing}>
          <Text style={[styles.thumbMissingText, { fontFamily: fonts.bold }]}>N/A</Text>
        </View>
      )}
      <Text style={[styles.thumbLabel, { fontFamily: fonts.semibold }]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: SARAI_V2_COLORS.canvas },
  content: { padding: 16, gap: 10, paddingBottom: 32 },
  searchRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: SARAI_V2_COLORS.surface,
    borderWidth: 1,
    borderColor: SARAI_V2_COLORS.borderSubtle,
    borderRadius: SARAI_V2_RADIUS.lg,
    paddingLeft: 12,
    paddingRight: 5,
    height: 44,
  },
  searchInput: {
    flex: 1,
    fontSize: 13.5,
    color: SARAI_V2_COLORS.inkPrimary,
    paddingVertical: 0,
  },
  searchBtn: {
    backgroundColor: SARAI_V2_COLORS.brandPrimary,
    borderRadius: SARAI_V2_RADIUS.md,
    paddingHorizontal: 12,
    height: 34,
    justifyContent: "center",
  },
  searchBtnText: { fontSize: 12, color: SARAI_V2_COLORS.white },
  dateBar: { flexDirection: "row", flexWrap: "wrap", gap: 7 },
  dateInputsRow: { flexDirection: "row", gap: 10 },
  dateBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    backgroundColor: SARAI_V2_COLORS.surface,
    borderWidth: 1,
    borderColor: SARAI_V2_COLORS.borderSubtle,
    borderRadius: SARAI_V2_RADIUS.md,
    paddingHorizontal: 12,
    height: 42,
  },
  dateBtnText: { fontSize: 13, color: SARAI_V2_COLORS.inkPrimary },
  summaryRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 2,
  },
  summaryText: { fontSize: 12, color: SARAI_V2_COLORS.inkSecondary },
  clearLink: { fontSize: 12, color: SARAI_V2_COLORS.brandPrimary },
  emptyTitle: { fontSize: 15, color: SARAI_V2_COLORS.inkPrimary, textAlign: "center" },
  emptyBody: {
    fontSize: 12.5,
    color: SARAI_V2_COLORS.inkSecondary,
    textAlign: "center",
    marginTop: -4,
  },
  cardTopBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  cardTopLeft: { flexDirection: "row", alignItems: "center", gap: 7 },
  cardTopActions: { flexDirection: "row", alignItems: "center", gap: 6 },
  roomBadge: {
    backgroundColor: SARAI_V2_COLORS.inkPrimary,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: SARAI_V2_RADIUS.sm,
  },
  roomBadgeText: { fontSize: 11.5, color: SARAI_V2_COLORS.white },
  guestName: { fontSize: 16.5, color: SARAI_V2_COLORS.inkPrimary },
  guestPhone: { fontSize: 12, color: SARAI_V2_COLORS.inkSecondary, marginTop: 2 },
  metaGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    rowGap: 8,
    columnGap: 10,
    backgroundColor: SARAI_V2_COLORS.subtle,
    borderRadius: SARAI_V2_RADIUS.md,
    padding: 10,
  },
  metaItem: { width: "47.5%", gap: 1 },
  metaLabel: { fontSize: 10.5, color: SARAI_V2_COLORS.inkSecondary },
  metaValue: { fontSize: 12.5, color: SARAI_V2_COLORS.inkPrimary },
  noteBox: {
    backgroundColor: SARAI_V2_COLORS.amberSoft,
    borderRadius: SARAI_V2_RADIUS.md,
    padding: 10,
    gap: 2,
  },
  actionsRow: { flexDirection: "row", gap: 8 },
  mediaWrap: {
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: SARAI_V2_COLORS.borderSubtle,
  },
  mediaRow: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  coGuestBlock: {
    borderTopWidth: 1,
    borderTopColor: SARAI_V2_COLORS.borderSubtle,
    paddingTop: 8,
    gap: 6,
  },
  thumb: {
    width: 92,
    borderWidth: 1,
    borderColor: SARAI_V2_COLORS.borderSubtle,
    borderRadius: SARAI_V2_RADIUS.md,
    overflow: "hidden",
    backgroundColor: SARAI_V2_COLORS.subtle,
  },
  thumbImg: { width: "100%", height: 64 },
  thumbMissing: {
    width: "100%",
    height: 64,
    alignItems: "center",
    justifyContent: "center",
  },
  thumbMissingText: { fontSize: 11, color: SARAI_V2_COLORS.inkMuted },
  thumbLabel: {
    fontSize: 10,
    color: SARAI_V2_COLORS.inkSecondary,
    textAlign: "center",
    paddingVertical: 4,
  },
  zoomBackdrop: {
    flex: 1,
    backgroundColor: "rgba(15,23,42,0.92)",
    justifyContent: "center",
    alignItems: "center",
    padding: 20,
  },
  zoomClose: {
    position: "absolute",
    top: 48,
    right: 20,
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: "rgba(255,255,255,0.18)",
    alignItems: "center",
    justifyContent: "center",
    zIndex: 10,
  },
  zoomImg: { width: "100%", height: "80%" },
});
