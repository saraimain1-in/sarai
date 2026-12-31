import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, StyleSheet, Text, View } from "react-native";
import { Plus, X } from "lucide-react-native";
import {
  frontDeskHomePayloadSchema,
  normalizeIndianPhoneE164,
  SARAI_V2_COLORS,
  type FrontDeskHomePayload,
} from "@sarai/shared";
import {
  RoomOperationalDrawer,
  type PrefillBookingInput,
} from "../../components/RoomOperationalDrawer";
import {
  AlertBanner,
  Button,
  Card,
  Input,
  Pill,
  ScreenShell,
  Stepper,
} from "../../components/ui";
import { useAppContext } from "../../lib/app-context";
import { addDaysToIstDate } from "../../lib/desk-helpers";
import { useI18n } from "../../lib/i18n";
import { useOfflineSync } from "../../lib/offline-queue/useOfflineSync";
import { supabase } from "../../lib/supabase";

const PAYMENT_MODES = ["unpaid", "upi", "cash", "ota_prepaid"] as const;
type PaymentMode = (typeof PAYMENT_MODES)[number];

export default function FrontDeskBookingsScreen() {
  const { activeStaff } = useAppContext();
  const { fonts, lang } = useI18n();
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
          ? "Offline — booking saved locally and will sync."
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
    <ScreenShell
      header={
        <View style={styles.header}>
          <View style={{ flex: 1 }}>
            <Text style={[styles.title, { fontFamily: fonts.extrabold }]}>
              {lang === "hi" ? "आने वाली बुकिंग" : "Upcoming Bookings"}
            </Text>
            <Text style={[styles.sub, { fontFamily: fonts.medium }]}>
              {payload?.bookings.length ?? 0}{" "}
              {(payload?.bookings.length ?? 0) === 1 ? "booking" : "bookings"}
            </Text>
          </View>
          <Button
            label={showForm ? (lang === "hi" ? "बंद करें" : "Cancel") : (lang === "hi" ? "नई बुकिंग" : "New Booking")}
            variant={showForm ? "outline" : "primary"}
            size="sm"
            fullWidth={false}
            leftIcon={
              showForm ? (
                <X size={14} color={SARAI_V2_COLORS.inkPrimary} />
              ) : (
                <Plus size={14} color={SARAI_V2_COLORS.white} />
              )
            }
            onPress={() => setShowForm((v) => !v)}
          />
        </View>
      }
    >
      {msg ? <AlertBanner tone="green" title={msg} onPress={() => setMsg(null)} /> : null}
      {err ? <AlertBanner tone="red" title={err} onPress={() => setErr(null)} /> : null}

      {showForm ? (
        <Card tone="brand">
          <Text style={[styles.formTitle, { fontFamily: fonts.extrabold }]}>
            {lang === "hi" ? "नई बुकिंग जोड़ें" : "Add Upcoming Booking"}
          </Text>
          <Input
            label="Guest Name"
            value={guestName}
            onChangeText={setGuestName}
            placeholder="Full name"
          />
          <Input
            label="Mobile / WhatsApp"
            prefix="+91"
            value={guestPhone}
            onChangeText={(v) => setGuestPhone(v.replace(/\D/g, "").slice(0, 10))}
            keyboardType="phone-pad"
            placeholder="9876543210"
          />
          <View style={styles.twoCol}>
            <View style={{ flex: 1 }}>
              <Input label="Arrival Date" value={arrivalDate} onChangeText={setArrivalDate} />
            </View>
            <View style={{ width: 105 }}>
              <Input label="Time" value={arrivalTime} onChangeText={setArrivalTime} />
            </View>
          </View>
          <View style={styles.twoCol}>
            <View style={{ flex: 1, gap: 6 }}>
              <Text style={[styles.label, { fontFamily: fonts.semibold }]}>Nights</Text>
              <Stepper value={nights} min={1} max={30} onChange={setNights} />
            </View>
            <View style={{ flex: 1 }}>
              <Input
                label="Room Rate / Night"
                prefix="₹"
                value={quotedTariff}
                keyboardType="number-pad"
                onChangeText={setQuotedTariff}
              />
            </View>
          </View>

          <Text style={[styles.label, { fontFamily: fonts.semibold }]}>
            Assign Room (optional)
          </Text>
          <View style={styles.chipWrap}>
            <Pill
              label="On Arrival"
              tone={roomId === null ? "brand" : "neutral"}
              solid={roomId === null}
              onPress={() => setRoomId(null)}
            />
            {rooms.map((r) => (
              <Pill
                key={r.id}
                label={r.label}
                tone={roomId === r.id ? "brand" : "neutral"}
                solid={roomId === r.id}
                onPress={() => setRoomId(r.id)}
              />
            ))}
          </View>

          <Input
            label="Advance Paid"
            prefix="₹"
            value={advancePaid}
            keyboardType="number-pad"
            onChangeText={setAdvancePaid}
          />
          <View style={styles.chipWrap}>
            {PAYMENT_MODES.map((m) => (
              <Pill
                key={m}
                label={m === "ota_prepaid" ? "OTA Prepaid" : m.toUpperCase()}
                tone={advanceMode === m ? "dark" : "neutral"}
                onPress={() => setAdvanceMode(m)}
              />
            ))}
          </View>

          <Button
            label={saving ? "Saving..." : "Save Booking"}
            variant="primary"
            size="md"
            loading={saving}
            onPress={() => void handleSaveBooking()}
          />
        </Card>
      ) : null}

      {loading ? (
        <ActivityIndicator color={SARAI_V2_COLORS.brandPrimary} style={{ marginVertical: 20 }} />
      ) : null}

      {(payload?.bookings ?? []).length === 0 && !loading ? (
        <Card>
          <Text style={[styles.empty, { fontFamily: fonts.medium }]}>
            {lang === "hi"
              ? "अभी कोई आने वाली बुकिंग नहीं है।"
              : "No upcoming bookings yet. Tap New Booking to add one."}
          </Text>
        </Card>
      ) : (
        (payload?.bookings ?? []).map((b) => {
          const roomLbl = b.room_id ? rooms.find((r) => r.id === b.room_id)?.label : null;
          const balance = Math.max(0, b.quoted_tariff - b.advance_paid);
          return (
            <Card key={b.id} tone="purple">
              <View style={styles.cardTop}>
                <Pill
                  label={`${b.check_in_date}${b.expected_arrival_time ? ` · ${b.expected_arrival_time}` : ""}`}
                  tone="purple"
                />
                <Pill label={roomLbl ? `RM ${roomLbl}` : "Assign on Arrival"} tone="neutral" />
              </View>
              <Text style={[styles.cardName, { fontFamily: fonts.extrabold }]}>
                {b.guest_name}
              </Text>
              <Text style={[styles.cardMeta, { fontFamily: fonts.medium }]}>
                {b.guest_phone_e164} · ₹{b.quoted_tariff}/night · Adv ₹{b.advance_paid}
              </Text>
              <View style={styles.cardBottom}>
                <Pill
                  label={balance > 0 ? `Balance ₹${balance}` : "Fully Paid"}
                  tone={balance > 0 ? "amber" : "green"}
                />
                <Button
                  label={lang === "hi" ? "चेक-इन करें" : "Check In Now"}
                  variant="green"
                  size="sm"
                  fullWidth={false}
                  onPress={() => handleConvert(b)}
                />
              </View>
            </Card>
          );
        })
      )}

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
    </ScreenShell>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 12,
    backgroundColor: SARAI_V2_COLORS.surface,
    borderBottomWidth: 1,
    borderBottomColor: SARAI_V2_COLORS.borderSubtle,
    gap: 10,
  },
  title: { fontSize: 20, color: SARAI_V2_COLORS.inkPrimary },
  sub: { fontSize: 12, color: SARAI_V2_COLORS.inkSecondary, marginTop: 1 },
  formTitle: { fontSize: 16, color: SARAI_V2_COLORS.inkPrimary },
  twoCol: { flexDirection: "row", gap: 10, alignItems: "flex-end" },
  label: { fontSize: 12, color: SARAI_V2_COLORS.inkSecondary },
  chipWrap: { flexDirection: "row", flexWrap: "wrap", gap: 7 },
  empty: {
    fontSize: 13,
    color: SARAI_V2_COLORS.inkSecondary,
    paddingVertical: 14,
    textAlign: "center",
  },
  cardTop: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  cardName: { fontSize: 16, color: SARAI_V2_COLORS.inkPrimary },
  cardMeta: { fontSize: 12.5, color: SARAI_V2_COLORS.inkSecondary },
  cardBottom: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginTop: 2,
  },
});
