import { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Plus, X } from "lucide-react-native";
import {
  SARAI_COLORS,
  SARAI_RADIUS,
  frontDeskHomePayloadSchema,
  normalizeIndianPhoneE164,
  type FrontDeskHomePayload,
} from "@sarai/shared";
import {
  RoomOperationalDrawer,
  type PrefillBookingInput,
} from "../../components/RoomOperationalDrawer";
import { useAppContext } from "../../lib/app-context";
import { addDaysToIstDate } from "../../lib/desk-helpers";
import { useI18n } from "../../lib/i18n";
import { useOfflineSync } from "../../lib/offline-queue/useOfflineSync";
import { supabase } from "../../lib/supabase";

const PAYMENT_MODES = ["unpaid", "upi", "cash", "ota_prepaid"] as const;
type PaymentMode = (typeof PAYMENT_MODES)[number];

export default function FrontDeskBookingsScreen() {
  const { activeStaff } = useAppContext();
  const { t } = useI18n();
  const hotelId = activeStaff?.hotel_id ?? null;

  const [payload, setPayload] = useState<FrontDeskHomePayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const [guestName, setGuestName] = useState("");
  const [guestPhone, setGuestPhone] = useState("");
  const [roomId, setRoomId] = useState<string | null>(null);
  const [arrivalDate, setArrivalDate] = useState(() => addDaysToIstDate(0));
  const [arrivalTime, setArrivalTime] = useState("14:00");
  const [nights, setNights] = useState(1);
  const [quotedTariff, setQuotedTariff] = useState("2500");
  const [advancePaid, setAdvancePaid] = useState("0");
  const [advanceMode, setAdvanceMode] = useState<PaymentMode>("unpaid");

  const [convertRoomId, setConvertRoomId] = useState<string | null>(null);
  const [prefillBooking, setPrefillBooking] = useState<PrefillBookingInput | null>(null);

  const loadBookings = useCallback(async () => {
    if (!hotelId) return;
    setLoading(true);
    try {
      const { data } = await supabase.rpc("get_role_home_payload", {
        p_hotel_id: hotelId,
        p_requested_role: "front_desk",
      });
      if (data) setPayload(frontDeskHomePayloadSchema.parse(data));
    } finally {
      setLoading(false);
    }
  }, [hotelId]);

  const offline = useOfflineSync(hotelId, () => void loadBookings());

  useEffect(() => {
    void loadBookings();
  }, [loadBookings]);

  const handleSaveBooking = async () => {
    if (!hotelId) return;
    setErr(null);
    setMsg(null);
    if (guestName.trim().length < 2) {
      setErr("Enter guest name.");
      return;
    }
    let phoneE164: string;
    try {
      phoneE164 = normalizeIndianPhoneE164(guestPhone);
    } catch {
      setErr("Enter a valid 10-digit Indian phone number.");
      return;
    }
    const tariffNum = Math.max(0, Number.parseFloat(quotedTariff) || 0);
    const advNum = Math.max(0, Number.parseFloat(advancePaid) || 0);
    const mode: PaymentMode = advNum > 0 && advanceMode === "unpaid" ? "upi" : advanceMode;
    const checkoutDate = addDaysToIstDate(nights, new Date(`${arrivalDate}T00:00:00Z`));

    setSaving(true);
    try {
      const out = await offline.executeOrQueue({
        type: "create_booking",
        payload: {
          hotel_id: hotelId,
          ...(roomId ? { room_id: roomId } : {}),
          guest_name: guestName.trim(),
          guest_phone_e164: phoneE164,
          check_in_date: arrivalDate,
          expected_arrival_time: arrivalTime || "14:00",
          planned_checkout_date: checkoutDate,
          quoted_tariff: tariffNum,
          advance_paid: advNum,
          advance_payment_mode: mode,
          source: "booking",
        },
        onlineRun: async (mutationUuid, clientRecordedAt) => {
          const { data, error } = await supabase.rpc("create_booking", {
            p_hotel_id: hotelId,
            p_room_id: roomId ?? undefined,
            p_guest_name: guestName.trim(),
            p_guest_phone_e164: phoneE164,
            p_check_in_date: arrivalDate,
            p_expected_arrival_time: arrivalTime || "14:00",
            p_planned_checkout_date: checkoutDate,
            p_quoted_tariff: tariffNum,
            p_advance_paid: advNum,
            p_advance_payment_mode: mode,
            p_source: "booking",
            p_client_recorded_at: clientRecordedAt,
            p_mutation_uuid: mutationUuid,
          });
          if (error) throw new Error(error.message);
          return data;
        },
      });
      setShowForm(false);
      setGuestName("");
      setGuestPhone("");
      setAdvancePaid("0");
      setAdvanceMode("unpaid");
      setRoomId(null);
      setMsg(
        out.mode === "queued"
          ? "Offline — Upcoming booking queued."
          : "Upcoming booking saved.",
      );
      await loadBookings();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not save booking");
    } finally {
      setSaving(false);
    }
  };

  const rooms = payload?.rooms ?? [];

  const handleConvert = (b: FrontDeskHomePayload["bookings"][number]) => {
    const vacant = rooms.find((r) => r.status === "vacant" || r.status === "cleaning");
    const targetRoomId = b.room_id ?? vacant?.id ?? null;
    if (!targetRoomId) {
      setErr("No vacant room available right now.");
      return;
    }
    setPrefillBooking({
      id: b.id,
      guest_name: b.guest_name,
      guest_phone_e164: b.guest_phone_e164,
      quoted_tariff: b.quoted_tariff,
      advance_paid: b.advance_paid,
      planned_checkout_date: b.planned_checkout_date,
      room_id: b.room_id,
    });
    setConvertRoomId(targetRoomId);
  };

  return (
    <SafeAreaView style={styles.safeArea} edges={["top", "left", "right"]}>
      <View style={styles.darkStage}>
        <Text style={styles.eyebrow}>{t("desk.bookingsEyebrow")}</Text>
        <Text style={styles.title}>{t("desk.bookingsTitle")}</Text>
        <Pressable
          onPress={() => setShowForm((v) => !v)}
          style={styles.addBtn}
        >
          {showForm ? (
            <X size={14} color="#0A0A0A" />
          ) : (
            <Plus size={14} color="#0A0A0A" />
          )}
          <Text style={styles.addBtnText}>
            {showForm ? t("common.cancel") : t("desk.newBookingBtn")}
          </Text>
        </Pressable>
      </View>

      <ScrollView style={styles.lightSheet} contentContainerStyle={{ padding: 16, paddingBottom: 32 }}>
        {msg ? <Text style={styles.msg}>{msg}</Text> : null}
        {err ? <Text style={styles.err}>{err}</Text> : null}

        {showForm ? (
          <View style={styles.formCard}>
            <Text style={styles.formTitle}>NEW BOOKING (~15s)</Text>
            <Text style={styles.label}>GUEST NAME *</Text>
            <TextInput style={styles.input} value={guestName} onChangeText={setGuestName} placeholder="Full name" />
            <Text style={styles.label}>WHATSAPP / MOBILE *</Text>
            <TextInput
              style={styles.input}
              value={guestPhone}
              onChangeText={(v) => setGuestPhone(v.replace(/\D/g, "").slice(0, 10))}
              keyboardType="phone-pad"
              placeholder="9876543210"
            />
            <View style={{ flexDirection: "row", gap: 8 }}>
              <View style={{ flex: 1 }}>
                <Text style={styles.label}>ARRIVAL DATE</Text>
                <TextInput style={styles.input} value={arrivalDate} onChangeText={setArrivalDate} />
              </View>
              <View style={{ width: 90 }}>
                <Text style={styles.label}>TIME</Text>
                <TextInput style={styles.input} value={arrivalTime} onChangeText={setArrivalTime} />
              </View>
            </View>
            <View style={{ flexDirection: "row", gap: 8 }}>
              <View style={{ flex: 1 }}>
                <Text style={styles.label}>NIGHTS</Text>
                <TextInput
                  style={styles.input}
                  value={String(nights)}
                  keyboardType="number-pad"
                  onChangeText={(v) => setNights(Math.max(1, Number.parseInt(v, 10) || 1))}
                />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.label}>AGREED TARIFF (₹)</Text>
                <TextInput style={styles.input} value={quotedTariff} keyboardType="number-pad" onChangeText={setQuotedTariff} />
              </View>
            </View>
            <Text style={styles.label}>ASSIGN ROOM (OPTIONAL)</Text>
            <View style={styles.chipsRow}>
              <Pressable
                onPress={() => setRoomId(null)}
                style={[styles.chip, roomId === null && styles.chipActive]}
              >
                <Text style={[styles.chipText, roomId === null && styles.chipTextActive]}>
                  ON ARRIVAL
                </Text>
              </Pressable>
              {rooms.map((r) => (
                <Pressable
                  key={r.id}
                  onPress={() => setRoomId(r.id)}
                  style={[styles.chip, roomId === r.id && styles.chipActive]}
                >
                  <Text style={[styles.chipText, roomId === r.id && styles.chipTextActive]}>
                    {r.label}
                  </Text>
                </Pressable>
              ))}
            </View>
            <Text style={[styles.label, { marginTop: 8 }]}>ADVANCE PAID (₹)</Text>
            <TextInput style={styles.input} value={advancePaid} keyboardType="number-pad" onChangeText={setAdvancePaid} />
            <View style={styles.chipsRow}>
              {PAYMENT_MODES.map((m) => (
                <Pressable
                  key={m}
                  onPress={() => setAdvanceMode(m)}
                  style={[styles.chip, advanceMode === m && styles.chipActive]}
                >
                  <Text style={[styles.chipText, advanceMode === m && styles.chipTextActive]}>
                    {m.replace("_", " ").toUpperCase()}
                  </Text>
                </Pressable>
              ))}
            </View>
            <Pressable
              disabled={saving}
              onPress={() => void handleSaveBooking()}
              style={[styles.saveBtn, saving && { opacity: 0.6 }]}
            >
              {saving ? (
                <ActivityIndicator color="#FFFFFF" />
              ) : (
                <Text style={styles.saveBtnText}>{t("desk.saveBookingBtn")}</Text>
              )}
            </Pressable>
          </View>
        ) : null}

        {loading ? <ActivityIndicator color={SARAI_COLORS.inkPrimary} /> : null}
        {(payload?.bookings ?? []).length === 0 && !loading ? (
          <Text style={styles.empty}>{t("desk.noBookings")}</Text>
        ) : (
          (payload?.bookings ?? []).map((b) => {
            const roomLbl = b.room_id ? rooms.find((r) => r.id === b.room_id)?.label : null;
            return (
              <View key={b.id} style={styles.card}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.cardEyebrow}>
                    {b.check_in_date}
                    {b.expected_arrival_time ? ` · ${b.expected_arrival_time}` : ""} ·{" "}
                    {roomLbl ? `RM ${roomLbl}` : t("desk.assignOnArrival")}
                  </Text>
                  <Text style={styles.cardName}>{b.guest_name}</Text>
                  <Text style={styles.cardMeta}>
                    {b.guest_phone_e164} · ₹{b.quoted_tariff} · Adv ₹{b.advance_paid}
                  </Text>
                  <Text style={styles.balance}>
                    {t("desk.balanceDue", {
                      balance: Math.max(0, b.quoted_tariff - b.advance_paid),
                      adv: b.advance_paid,
                    })}
                  </Text>
                </View>
                <Pressable onPress={() => handleConvert(b)} style={styles.convertBtn}>
                  <Text style={styles.convertText}>{t("desk.convertBtn")}</Text>
                </Pressable>
              </View>
            );
          })
        )}
      </ScrollView>

      <RoomOperationalDrawer
        visible={Boolean(convertRoomId)}
        hotelId={hotelId}
        roomId={convertRoomId}
        roomFallbackLabel={rooms.find((r) => r.id === convertRoomId)?.label}
        allRooms={rooms.map((r) => ({ id: r.id, label: r.label, status: r.status }))}
        initialBooking={prefillBooking}
        onClose={() => {
          setConvertRoomId(null);
          setPrefillBooking(null);
        }}
        onMutated={loadBookings}
        executeOrQueue={offline.executeOrQueue}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: SARAI_COLORS.canvasDark },
  darkStage: { paddingHorizontal: 16, paddingTop: 14, paddingBottom: 14 },
  eyebrow: { fontFamily: "JetBrainsMono_600SemiBold", fontSize: 10, letterSpacing: 1.4, color: SARAI_COLORS.inkMutedOnDark },
  title: { fontFamily: "PlusJakartaSans_800ExtraBold", fontSize: 24, letterSpacing: -0.6, color: "#FFFFFF", marginBottom: 10 },
  addBtn: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, backgroundColor: "#FFFFFF", paddingVertical: 11 },
  addBtnText: { fontFamily: "JetBrainsMono_700Bold", fontSize: 10, letterSpacing: 0.8, color: "#0A0A0A" },
  lightSheet: { flex: 1, backgroundColor: "#FFFFFF" },
  msg: { backgroundColor: "#DCFCE7", borderWidth: 1, borderColor: "#86EFAC", padding: 8, marginBottom: 10, fontFamily: "PlusJakartaSans_600SemiBold", fontSize: 12, color: "#166534" },
  err: { backgroundColor: "#FEF2F2", borderWidth: 1, borderColor: "#FCA5A5", padding: 8, marginBottom: 10, fontFamily: "PlusJakartaSans_600SemiBold", fontSize: 12, color: SARAI_COLORS.crimsonBg },
  formCard: { borderWidth: 1.5, borderColor: SARAI_COLORS.inkPrimary, padding: 12, marginBottom: 14, backgroundColor: "#FAFAFA" },
  formTitle: { fontFamily: "JetBrainsMono_700Bold", fontSize: 10, letterSpacing: 1, color: SARAI_COLORS.inkPrimary, marginBottom: 8 },
  label: { fontFamily: "JetBrainsMono_700Bold", fontSize: 9, letterSpacing: 1, color: SARAI_COLORS.inkSecondary, marginBottom: 4 },
  input: { borderWidth: 1, borderColor: SARAI_COLORS.dividerLight, backgroundColor: "#FFFFFF", paddingHorizontal: 10, paddingVertical: 8, fontFamily: "PlusJakartaSans_500Medium", fontSize: 12, marginBottom: 8 },
  chipsRow: { flexDirection: "row", flexWrap: "wrap", gap: 5 },
  chip: { borderWidth: 1, borderColor: SARAI_COLORS.dividerLight, backgroundColor: "#FFFFFF", paddingHorizontal: 8, paddingVertical: 6 },
  chipActive: { backgroundColor: SARAI_COLORS.canvasDark, borderColor: SARAI_COLORS.canvasDark },
  chipText: { fontFamily: "JetBrainsMono_700Bold", fontSize: 9, color: SARAI_COLORS.inkPrimary },
  chipTextActive: { color: "#FFFFFF" },
  saveBtn: { backgroundColor: SARAI_COLORS.canvasDark, paddingVertical: 12, alignItems: "center", marginTop: 12 },
  saveBtnText: { fontFamily: "JetBrainsMono_700Bold", fontSize: 11, color: "#FFFFFF" },
  empty: { fontFamily: "PlusJakartaSans_400Regular", fontSize: 13, color: SARAI_COLORS.inkSecondary, paddingVertical: 28, textAlign: "center" },
  card: { borderWidth: 1, borderColor: SARAI_COLORS.dividerLight, padding: 12, marginBottom: 8, flexDirection: "row", alignItems: "center", gap: 8, borderRadius: SARAI_RADIUS.none },
  cardEyebrow: { fontFamily: "JetBrainsMono_700Bold", fontSize: 9, color: SARAI_COLORS.inkSecondary },
  cardName: { fontFamily: "PlusJakartaSans_700Bold", fontSize: 15, color: SARAI_COLORS.inkPrimary, marginTop: 2 },
  cardMeta: { fontFamily: "JetBrainsMono_500Medium", fontSize: 10, color: SARAI_COLORS.inkSecondary, marginTop: 2 },
  balance: { fontFamily: "JetBrainsMono_700Bold", fontSize: 11, color: SARAI_COLORS.inkPrimary, marginTop: 3 },
  convertBtn: { backgroundColor: SARAI_COLORS.canvasDark, paddingHorizontal: 10, paddingVertical: 9 },
  convertText: { fontFamily: "JetBrainsMono_700Bold", fontSize: 10, color: "#FFFFFF" },
});
