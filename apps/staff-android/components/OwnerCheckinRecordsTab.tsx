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
import { Search, X } from "lucide-react-native";
import {
  SARAI_COLORS,
  SARAI_RADIUS,
  ownerCheckinRecordsResponseSchema,
  type OwnerCheckinRecord,
} from "@sarai/shared";
import { supabase } from "../lib/supabase";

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
  const [search, setSearch] = useState("");
  const [records, setRecords] = useState<OwnerCheckinRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [expandedStayId, setExpandedStayId] = useState<string | null>(null);
  const [mediaByStay, setMediaByStay] = useState<
    Record<string, { front?: string | null; back?: string | null; sig?: string | null; loading?: boolean }>
  >({});
  const [zoomUri, setZoomUri] = useState<string | null>(null);

  const loadRecords = useCallback(
    async (q?: string) => {
      if (!hotelId) {
        setLoading(false);
        return;
      }
      setLoading(true);
      try {
        const { data, error: rpcErr } = await supabase.rpc("get_owner_checkin_records", {
          p_hotel_id: hotelId,
          p_search: (q ?? search).trim() || undefined,
          p_limit: 50,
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
    [hotelId, search],
  );

  useEffect(() => {
    void loadRecords("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hotelId]);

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

  return (
    <ScrollView style={styles.root} contentContainerStyle={{ padding: 16, paddingBottom: 32 }}>
      <View style={styles.searchRow}>
        <Search size={14} color={SARAI_COLORS.inkSecondary} />
        <TextInput
          value={search}
          onChangeText={setSearch}
          onSubmitEditing={() => void loadRecords(search)}
          placeholder="Search guest, phone, room, father, vehicle..."
          placeholderTextColor="#A1A1AA"
          style={styles.searchInput}
          returnKeyType="search"
        />
        <Pressable onPress={() => void loadRecords(search)} style={styles.searchBtn}>
          <Text style={styles.searchBtnText}>GO</Text>
        </Pressable>
      </View>

      {loading ? <ActivityIndicator color={SARAI_COLORS.inkPrimary} style={{ marginVertical: 20 }} /> : null}
      {error ? <Text style={styles.err}>{error}</Text> : null}

      {!loading && records.length === 0 ? (
        <View style={styles.emptyBox}>
          <Text style={styles.emptyTitle}>No Check-in Records Yet</Text>
          <Text style={styles.emptyBody}>
            Manual and guest self-check-in Police Register entries appear here strictly for Owners.
          </Text>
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
                {rec.status === "active" ? "IN-HOUSE" : "CHECKED OUT"}
              </Text>
            </View>

            <View style={styles.metaGrid}>
              <Meta label="FATHER / GUARDIAN" value={rec.father_name ?? "—"} />
              <Meta label="NATIONALITY" value={rec.nationality ?? "Indian"} />
              <Meta label="COMING FROM" value={rec.coming_from ?? "—"} />
              <Meta label="GOING TO" value={rec.going_to ?? "—"} />
              <Meta label="VEHICLE" value={rec.vehicle_number ?? "No vehicle"} mono />
              <Meta label="ID TYPE" value={rec.id_type ? ID_LABELS[rec.id_type] : "Not attached"} />
              <Meta
                label="CHECK-IN"
                value={new Date(rec.checkin_datetime ?? rec.checked_in_at).toLocaleString("en-IN", {
                  dateStyle: "medium",
                  timeStyle: "short",
                })}
                mono
              />
              <Meta
                label="CHECK-OUT"
                value={
                  rec.checkout_datetime
                    ? new Date(rec.checkout_datetime).toLocaleString("en-IN", {
                        dateStyle: "medium",
                        timeStyle: "short",
                      })
                    : rec.planned_checkout_date
                }
                mono
              />
              <Meta label="TARIFF / ADV" value={`₹${rec.nightly_tariff} · Adv ₹${rec.advance_paid}`} mono />
              <Meta label="LOGGED BY" value={rec.checked_in_by_name} />
            </View>

            {rec.guest_address ? (
              <View style={{ marginBottom: 8 }}>
                <Text style={styles.k}>HOME ADDRESS</Text>
                <Text style={styles.v}>{rec.guest_address}</Text>
              </View>
            ) : null}

            {hasMedia ? (
              <Pressable onPress={() => void handleToggleMedia(rec)} style={styles.mediaToggle}>
                <Text style={styles.mediaToggleText}>
                  {expanded ? "HIDE ID & SIGNATURE ▲" : "VIEW ID & SIGNATURE ▼"}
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
                      <Thumb label="ID FRONT" uri={media.front ?? null} onPress={() => media.front && setZoomUri(media.front)} />
                    ) : null}
                    {rec.id_back_path ? (
                      <Thumb label="ID BACK" uri={media.back ?? null} onPress={() => media.back && setZoomUri(media.back)} />
                    ) : null}
                    {rec.signature_path ? (
                      <Thumb label="SIGNATURE" uri={media.sig ?? null} onPress={() => media.sig && setZoomUri(media.sig)} />
                    ) : null}
                  </View>
                )}
              </View>
            ) : null}
          </View>
        );
      })}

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
    marginBottom: 14,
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
