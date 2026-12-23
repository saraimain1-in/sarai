import { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  Linking,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import * as ImagePicker from "expo-image-picker";
import { Check, ChevronDown, MessageCircle, X } from "lucide-react-native";
import {
  SARAI_COLORS,
  SARAI_RADIUS,
  normalizeIndianPhoneE164,
  roomOperationalDetailSchema,
  type Json,
  type KycIdType,
  type RoomOperationalDetail,
} from "@sarai/shared";
import {
  addDaysToIstDate,
  buildCheckoutReturnCodeWhatsAppUrl,
  buildWelcomeWhatsAppUrl,
  computeStayNights,
  formatElapsedLabel,
} from "../lib/desk-helpers";
import type { OfflineExecuteResult } from "../lib/offline-queue/useOfflineSync";
import type { OfflineMutationType } from "../lib/offline-queue/types";
import { buildRoomShareUrl } from "../lib/qr-pdf";
import { formatRoomStatusDisplay } from "../lib/room-presets";
import { supabase } from "../lib/supabase";
import { useI18n } from "../lib/i18n";
import { PendingSelfCheckinCard } from "./PendingSelfCheckinCard";
import { RoomQrCard } from "./RoomQrCard";

const REGISTER_ID_TYPES: Array<{ value: KycIdType; label: string }> = [
  { value: "aadhaar", label: "Aadhaar" },
  { value: "passport", label: "Passport" },
  { value: "driving_licence", label: "DL" },
  { value: "voter_id", label: "Voter ID" },
  { value: "govt_id", label: "Govt ID" },
];

export interface PrefillBookingInput {
  id: string;
  guest_name: string;
  guest_phone_e164: string;
  quoted_tariff: number;
  advance_paid: number;
  planned_checkout_date: string;
  room_id: string | null;
}

export interface RoomDrawerRoomOption {
  id: string;
  label: string;
  status: string;
}

export interface RoomOperationalDrawerProps {
  visible: boolean;
  hotelId: string | null;
  roomId: string | null;
  roomFallbackLabel?: string;
  allRooms: RoomDrawerRoomOption[];
  initialBooking?: PrefillBookingInput | null;
  onClose: () => void;
  onMutated: () => Promise<void> | void;
  executeOrQueue: <T = Record<string, unknown>>(input: {
    type: OfflineMutationType;
    payload: Record<string, unknown>;
    onlineRun: (mutationUuid: string, clientRecordedAt: string) => Promise<T>;
  }) => Promise<OfflineExecuteResult<T>>;
}

const SHIFT_REASONS = [
  "Guest preference",
  "Maintenance / Geyser",
  "Upgrade",
] as const;

const PAYMENT_MODES = ["unpaid", "upi", "cash", "ota_prepaid"] as const;
type PaymentMode = (typeof PAYMENT_MODES)[number];

export function RoomOperationalDrawer({
  visible,
  hotelId,
  roomId,
  roomFallbackLabel,
  allRooms,
  initialBooking,
  onClose,
  onMutated,
  executeOrQueue,
}: RoomOperationalDrawerProps) {
  const [detail, setDetail] = useState<RoomOperationalDetail | null>(null);
  const { t } = useI18n();
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Vacant tabs (STATUS moved to inline tappable pill under Room label)
  const [vacantTab, setVacantTab] = useState<"checkin" | "booking">("checkin");
  const [statusPickerOpen, setStatusPickerOpen] = useState(false);
  const [guestName, setGuestName] = useState("");
  const [guestPhone, setGuestPhone] = useState("");
  const [guestCount, setGuestCount] = useState(2);
  const [nights, setNights] = useState(1);
  const [tariff, setTariff] = useState("");
  const [advancePaid, setAdvancePaid] = useState("0");
  const [advanceMode, setAdvanceMode] = useState<PaymentMode>("unpaid");
  const [returnCodeInput, setReturnCodeInput] = useState("");
  const [bookingArrivalDate, setBookingArrivalDate] = useState(() => addDaysToIstDate(0));
  const [bookingArrivalTime, setBookingArrivalTime] = useState("14:00");
  const [selectedBookingId, setSelectedBookingId] = useState<string | null>(null);

  // Optional Guest / Police Register fields for manual staff check-in (only Name + Phone mandatory)
  const [regOpen, setRegOpen] = useState(false);
  const [regFatherName, setRegFatherName] = useState("");
  const [regNationality, setRegNationality] = useState("Indian");
  const [regAddress, setRegAddress] = useState("");
  const [regComingFrom, setRegComingFrom] = useState("");
  const [regGoingTo, setRegGoingTo] = useState("");
  const [regVehicle, setRegVehicle] = useState("");
  const [regIdType, setRegIdType] = useState<KycIdType | null>(null);
  const [regIdFrontPath, setRegIdFrontPath] = useState<string | null>(null);
  const [regIdBackPath, setRegIdBackPath] = useState<string | null>(null);
  const [uploadingKyc, setUploadingKyc] = useState<"front" | "back" | null>(null);

  // Occupied tabs
  const [occTab, setOccTab] = useState<"orders" | "shift" | "amend" | "checkout">("orders");
  const [targetRoomId, setTargetRoomId] = useState<string | null>(null);
  const [shiftReason, setShiftReason] = useState<string>(SHIFT_REASONS[0]);
  const [amendTariff, setAmendTariff] = useState("");
  const [amendAdvance, setAmendAdvance] = useState("");
  const [amendReason, setAmendReason] = useState("");
  const [nextRoomStatus, setNextRoomStatus] = useState<"cleaning" | "vacant">("cleaning");

  // Receipt / Return code banners
  const [welcomeWaUrl, setWelcomeWaUrl] = useState<string | null>(null);
  const [checkoutReceipt, setCheckoutReceipt] = useState<{
    returnCode: string;
    waUrl: string;
  } | null>(null);

  const loadDetail = useCallback(async () => {
    if (!hotelId || !roomId || !visible) return;
    setLoading(true);
    setError(null);
    try {
      const { data, error: rpcErr } = await supabase.rpc(
        "get_room_operational_detail",
        {
          p_hotel_id: hotelId,
          p_room_id: roomId,
        },
      );
      if (rpcErr || !data) {
        throw new Error(rpcErr?.message ?? "Could not load room detail");
      }
      const parsed = roomOperationalDetailSchema.parse(data);
      setDetail(parsed);

      const floor =
        parsed.active_season === "peak_season"
          ? parsed.room.floor_rate_peak_season
          : parsed.room.floor_rate_off_season;

      if (parsed.active_stay) {
        setAmendTariff(String(parsed.active_stay.nightly_tariff));
        setAmendAdvance(String(parsed.active_stay.advance_paid));
      } else if (initialBooking) {
        setGuestName(initialBooking.guest_name);
        setGuestPhone(initialBooking.guest_phone_e164.replace(/^\+91/, ""));
        setTariff(String(initialBooking.quoted_tariff));
        setAdvancePaid(String(initialBooking.advance_paid));
        setAdvanceMode(initialBooking.advance_paid > 0 ? "upi" : "unpaid");
        setNights(computeStayNights(addDaysToIstDate(0), initialBooking.planned_checkout_date));
        setSelectedBookingId(initialBooking.id);
        setVacantTab("checkin");
      } else {
        setTariff((prev) => (prev ? prev : String(floor || 2000)));
        setSelectedBookingId(null);
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Offline — you can still queue check-in or status updates.",
      );
    } finally {
      setLoading(false);
    }
  }, [hotelId, initialBooking, roomId, visible]);

  useEffect(() => {
    if (!visible) return;
    setNotice(null);
    setWelcomeWaUrl(null);
    setCheckoutReceipt(null);
    setOccTab("orders");
    setTargetRoomId(null);
    setAmendReason("");
    setReturnCodeInput("");
    setRegOpen(false);
    setRegFatherName("");
    setRegNationality("Indian");
    setRegAddress("");
    setRegComingFrom("");
    setRegGoingTo("");
    setRegVehicle("");
    setRegIdType(null);
    setRegIdFrontPath(null);
    setRegIdBackPath(null);
    if (initialBooking) {
      setGuestName(initialBooking.guest_name);
      setGuestPhone(initialBooking.guest_phone_e164.replace(/^\+91/, ""));
      setTariff(String(initialBooking.quoted_tariff));
      setAdvancePaid(String(initialBooking.advance_paid));
      setAdvanceMode(initialBooking.advance_paid > 0 ? "upi" : "unpaid");
      setNights(computeStayNights(addDaysToIstDate(0), initialBooking.planned_checkout_date));
      setSelectedBookingId(initialBooking.id);
      setVacantTab("checkin");
    } else {
      setGuestName("");
      setGuestPhone("");
      setAdvancePaid("0");
      setAdvanceMode("unpaid");
      setNights(1);
      setSelectedBookingId(null);
      setVacantTab("checkin");
    }
    void loadDetail();
  }, [initialBooking, loadDetail, visible]);

  const activeSeasonFloor = detail
    ? detail.active_season === "peak_season"
      ? detail.room.floor_rate_peak_season
      : detail.room.floor_rate_off_season
    : 0;
  const parsedTariff = Number.parseFloat(tariff) || 0;
  const isBelowFloor = activeSeasonFloor > 0 && parsedTariff > 0 && parsedTariff < activeSeasonFloor;

  const vacantTargets = allRooms.filter(
    (r) => r.id !== roomId && (r.status === "vacant" || r.status === "cleaning"),
  );

  const roomLabel = detail?.room.label ?? roomFallbackLabel ?? "ROOM";
  const isOccupied = Boolean(detail?.active_stay) || detail?.room.status === "occupied";

  const handleUploadStaffKyc = async (side: "front" | "back") => {
    if (!hotelId) return;
    setError(null);
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) {
      setError("Photo library permission is needed to attach ID images.");
      return;
    }
    const picked = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ["images"],
      quality: 0.7,
    });
    if (picked.canceled || !picked.assets[0]) return;
    const asset = picked.assets[0];
    setUploadingKyc(side);
    try {
      const response = await fetch(asset.uri);
      const blob = await response.blob();
      const mime = asset.mimeType || blob.type || "image/jpeg";
      const ext = mime === "image/png" ? "png" : mime === "webp" ? "webp" : "jpg";
      const folderUuid = crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
      const objectPath = `${hotelId}/${folderUuid}/id-${side}.${ext}`;
      const { error: upErr } = await supabase.storage
        .from("guest-kyc")
        .upload(objectPath, blob, { contentType: mime, upsert: true });
      if (upErr) throw new Error(upErr.message);
      if (side === "front") setRegIdFrontPath(objectPath);
      else setRegIdBackPath(objectPath);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not upload ID photo.");
    } finally {
      setUploadingKyc(null);
    }
  };

  const handleCheckIn = async () => {
    if (!hotelId || !roomId) return;
    setError(null);
    setNotice(null);
    const cleanName = guestName.trim();
    if (cleanName.length < 2) {
      setError("Enter guest name.");
      return;
    }
    let phoneE164: string;
    try {
      phoneE164 = normalizeIndianPhoneE164(guestPhone);
    } catch {
      setError("Enter a valid 10-digit Indian mobile number.");
      return;
    }
    const advNum = Math.max(0, Number.parseFloat(advancePaid) || 0);
    const mode: PaymentMode = advNum > 0 && advanceMode === "unpaid" ? "cash" : advanceMode;
    const checkoutDate = addDaysToIstDate(nights);
    const registerData: Record<string, unknown> = {};
    if (regFatherName.trim()) registerData.father_name = regFatherName.trim();
    if (regNationality.trim() && regNationality.trim() !== "Indian") registerData.nationality = regNationality.trim();
    if (regAddress.trim()) registerData.guest_address = regAddress.trim();
    if (regComingFrom.trim()) registerData.coming_from = regComingFrom.trim();
    if (regGoingTo.trim()) registerData.going_to = regGoingTo.trim();
    if (regVehicle.trim()) registerData.vehicle_number = regVehicle.trim().toUpperCase();
    if (regIdType) registerData.id_type = regIdType;
    if (regIdFrontPath) registerData.id_front_path = regIdFrontPath;
    if (regIdBackPath) registerData.id_back_path = regIdBackPath;
    const hasRegisterData = Object.keys(registerData).length > 0;

    setSubmitting(true);
    try {
      const outcome = await executeOrQueue({
        type: "create_checkin",
        payload: {
          hotel_id: hotelId,
          room_id: roomId,
          guest_name: cleanName,
          guest_phone_e164: phoneE164,
          nightly_tariff: Math.max(0, parsedTariff),
          planned_checkout_date: checkoutDate,
          source: selectedBookingId ? "booking" : "walk_in",
          guest_count: guestCount,
          advance_paid: advNum,
          advance_payment_mode: mode,
          ...(selectedBookingId ? { booking_id: selectedBookingId } : {}),
          ...(returnCodeInput.trim() ? { return_code: returnCodeInput.trim().toUpperCase() } : {}),
        },
        onlineRun: async (mutationUuid, clientRecordedAt) => {
          const { data, error: rpcErr } = await supabase.rpc("create_checkin", {
            p_hotel_id: hotelId,
            p_room_id: roomId,
            p_guest_name: cleanName,
            p_guest_phone_e164: phoneE164,
            p_nightly_tariff: Math.max(0, parsedTariff),
            p_planned_checkout_date: checkoutDate,
            p_source: selectedBookingId ? "booking" : "walk_in",
            p_guest_count: guestCount,
            p_advance_paid: advNum,
            p_advance_payment_mode: mode,
            p_booking_id: selectedBookingId ?? undefined,
            p_return_code: returnCodeInput.trim()
              ? returnCodeInput.trim().toUpperCase()
              : undefined,
            p_client_recorded_at: clientRecordedAt,
            p_mutation_uuid: mutationUuid,
            p_register_data: hasRegisterData ? (registerData as Json) : undefined,
          });
          if (rpcErr) throw new Error(rpcErr.message);
          return data;
        },
      });

      const waUrl = buildWelcomeWhatsAppUrl({
        phoneE164,
        hotelName: detail?.hotel_meta.name ?? "Our Hotel",
        roomLabel,
        guestName: cleanName,
        wifiSsid: detail?.hotel_meta.wifi_ssid,
        roomUrl: detail?.room.short_code
          ? buildRoomShareUrl(detail.room.short_code)
          : null,
        tariff: Math.max(0, parsedTariff),
        advancePaid: advNum,
      });
      setWelcomeWaUrl(waUrl);
      setNotice(
        outcome.mode === "queued"
          ? `Offline — Check-in queued for Room ${roomLabel}. Will sync automatically.`
          : `Checked in ${cleanName} to Room ${roomLabel}.`,
      );
      await onMutated();
      if (outcome.mode === "synced") {
        await loadDetail();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Check-in failed.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleCreateRoomBooking = async () => {
    if (!hotelId || !roomId) return;
    setError(null);
    setNotice(null);
    const cleanName = guestName.trim();
    if (cleanName.length < 2) {
      setError("Enter guest name.");
      return;
    }
    let phoneE164: string;
    try {
      phoneE164 = normalizeIndianPhoneE164(guestPhone);
    } catch {
      setError("Enter a valid 10-digit Indian mobile number.");
      return;
    }
    const advNum = Math.max(0, Number.parseFloat(advancePaid) || 0);
    const mode: PaymentMode = advNum > 0 && advanceMode === "unpaid" ? "upi" : advanceMode;
    const checkoutDate = addDaysToIstDate(nights, new Date(`${bookingArrivalDate}T00:00:00Z`));

    setSubmitting(true);
    try {
      const outcome = await executeOrQueue({
        type: "create_booking",
        payload: {
          hotel_id: hotelId,
          room_id: roomId,
          guest_name: cleanName,
          guest_phone_e164: phoneE164,
          check_in_date: bookingArrivalDate,
          expected_arrival_time: bookingArrivalTime || "14:00",
          planned_checkout_date: checkoutDate,
          quoted_tariff: Math.max(0, parsedTariff),
          advance_paid: advNum,
          advance_payment_mode: mode,
          source: "booking",
        },
        onlineRun: async (mutationUuid, clientRecordedAt) => {
          const { data, error: rpcErr } = await supabase.rpc("create_booking", {
            p_hotel_id: hotelId,
            p_room_id: roomId,
            p_guest_name: cleanName,
            p_guest_phone_e164: phoneE164,
            p_check_in_date: bookingArrivalDate,
            p_expected_arrival_time: bookingArrivalTime || "14:00",
            p_planned_checkout_date: checkoutDate,
            p_quoted_tariff: Math.max(0, parsedTariff),
            p_advance_paid: advNum,
            p_advance_payment_mode: mode,
            p_source: "booking",
            p_client_recorded_at: clientRecordedAt,
            p_mutation_uuid: mutationUuid,
          });
          if (rpcErr) throw new Error(rpcErr.message);
          return data;
        },
      });
      setNotice(
        outcome.mode === "queued"
          ? `Offline — Booking for ${cleanName} queued.`
          : `Booking saved for Room ${roomLabel} (${bookingArrivalDate}).`,
      );
      await onMutated();
      if (outcome.mode === "synced") await loadDetail();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save booking.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleSetRoomStatus = async (status: "vacant" | "cleaning" | "maintenance") => {
    if (!hotelId || !roomId) return;
    setError(null);
    setSubmitting(true);
    try {
      const { error: rpcErr } = await supabase.rpc("set_room_status", {
        p_hotel_id: hotelId,
        p_room_id: roomId,
        p_status: status,
      });
      if (rpcErr) throw new Error(rpcErr.message);
      setNotice(`Room ${roomLabel} marked ${status.toUpperCase()}.`);
      await onMutated();
      await loadDetail();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Status update failed.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleMarkOrderDelivered = async (orderId: string) => {
    if (!hotelId) return;
    setError(null);
    const { error: rpcErr } = await supabase.rpc("update_order_status", {
      p_hotel_id: hotelId,
      p_order_id: orderId,
      p_new_status: "delivered",
    });
    if (rpcErr) {
      setError(rpcErr.message);
      return;
    }
    setNotice("Order marked DELIVERED.");
    await onMutated();
    await loadDetail();
  };

  const handleShiftRoom = async () => {
    if (!hotelId || !detail?.active_stay || !targetRoomId) {
      setError("Pick a vacant room to shift into.");
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const outcome = await executeOrQueue({
        type: "shift_room",
        payload: {
          hotel_id: hotelId,
          stay_id: detail.active_stay.id,
          to_room_id: targetRoomId,
          reason: shiftReason,
        },
        onlineRun: async (mutationUuid, clientRecordedAt) => {
          const { data, error: rpcErr } = await supabase.rpc("shift_room", {
            p_hotel_id: hotelId,
            p_stay_id: detail.active_stay!.id,
            p_to_room_id: targetRoomId,
            p_reason: shiftReason,
            p_client_recorded_at: clientRecordedAt,
            p_mutation_uuid: mutationUuid,
          });
          if (rpcErr) throw new Error(rpcErr.message);
          return data;
        },
      });
      const destLabel =
        vacantTargets.find((r) => r.id === targetRoomId)?.label ?? "new room";
      setNotice(
        outcome.mode === "queued"
          ? `Offline — Room shift ${roomLabel} → ${destLabel} queued.`
          : `Shifted stay & in-flight orders: ${roomLabel} → ${destLabel}.`,
      );
      await onMutated();
      if (outcome.mode === "synced") {
        onClose();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Room shift failed.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleAmendFinancials = async () => {
    if (!hotelId || !detail?.active_stay) return;
    if (amendReason.trim().length < 3) {
      setError("Enter a brief reason (min 3 characters).");
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const nextTariff = Math.max(0, Number.parseFloat(amendTariff) || 0);
      const nextAdv = Math.max(0, Number.parseFloat(amendAdvance) || 0);
      const outcome = await executeOrQueue({
        type: "amend_stay_financials",
        payload: {
          hotel_id: hotelId,
          stay_id: detail.active_stay.id,
          new_nightly_tariff: nextTariff,
          new_advance_paid: nextAdv,
          reason: amendReason.trim(),
        },
        onlineRun: async () => {
          const { data, error: rpcErr } = await supabase.rpc(
            "amend_stay_financials",
            {
              p_hotel_id: hotelId,
              p_stay_id: detail.active_stay!.id,
              p_new_nightly_tariff: nextTariff,
              p_new_advance_paid: nextAdv,
              p_reason: amendReason.trim(),
            },
          );
          if (rpcErr) throw new Error(rpcErr.message);
          return data;
        },
      });
      setNotice(
        outcome.mode === "queued"
          ? "Offline — Stay amendment queued."
          : "Stay tariff / advance updated (logged).",
      );
      setAmendReason("");
      await onMutated();
      if (outcome.mode === "synced") await loadDetail();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Amendment failed.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleCheckout = async () => {
    if (!hotelId || !detail?.active_stay) return;
    const stay = detail.active_stay;
    const stayNights = computeStayNights(stay.checked_in_at, stay.planned_checkout_date);
    const ordersTotal = detail.room_orders
      .filter((o) => o.status !== "cancelled")
      .reduce((sum, o) => sum + o.total_amount, 0);
    const balanceDue = Math.max(0, stay.nightly_tariff * stayNights + ordersTotal - stay.advance_paid);

    setSubmitting(true);
    setError(null);
    try {
      const outcome = await executeOrQueue<{ return_code?: string }>({
        type: "checkout_stay",
        payload: {
          hotel_id: hotelId,
          stay_id: stay.id,
          next_room_status: nextRoomStatus,
        },
        onlineRun: async (mutationUuid, clientRecordedAt) => {
          const { data, error: rpcErr } = await supabase.rpc("checkout_stay", {
            p_hotel_id: hotelId,
            p_stay_id: stay.id,
            p_next_room_status: nextRoomStatus,
            p_client_recorded_at: clientRecordedAt,
            p_mutation_uuid: mutationUuid,
          });
          if (rpcErr) throw new Error(rpcErr.message);
          return data as unknown as { return_code?: string };
        },
      });

      if (outcome.mode === "synced" && outcome.data?.return_code) {
        const waUrl = buildCheckoutReturnCodeWhatsAppUrl({
          phoneE164: stay.guest_phone_e164,
          hotelName: detail.hotel_meta.name,
          roomLabel,
          guestName: stay.guest_name,
          returnCode: outcome.data.return_code,
          balanceDue,
        });
        setCheckoutReceipt({ returnCode: outcome.data.return_code, waUrl });
        setNotice(`Checked out Room ${roomLabel}. Return Code ready below.`);
      } else {
        setNotice(`Offline — Checkout queued for Room ${roomLabel}.`);
      }
      await onMutated();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Checkout failed.");
    } finally {
      setSubmitting(false);
    }
  };

  const stay = detail?.active_stay ?? null;
  const stayNights = stay ? computeStayNights(stay.checked_in_at, stay.planned_checkout_date) : 1;
  const ordersTotal = (detail?.room_orders ?? [])
    .filter((o) => o.status !== "cancelled")
    .reduce((sum, o) => sum + o.total_amount, 0);
  const balanceDue = stay
    ? Math.max(0, stay.nightly_tariff * stayNights + ordersTotal - stay.advance_paid)
    : 0;

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <SafeAreaView style={styles.root}>
        <View style={styles.header}>
          <View style={{ flex: 1 }}>
            <Text style={styles.eyebrow}>
              {detail?.active_season === "peak_season" ? "PEAK FLOOR" : "OFF FLOOR"} ₹
              {activeSeasonFloor}
            </Text>
            <Text style={styles.title}>Room {roomLabel}</Text>
            {isOccupied ? (
              <View style={[styles.inlineStatusPill, { borderColor: "#4ADE80" }]}>
                <Text style={[styles.inlineStatusText, { color: "#4ADE80" }]}>
                  OCCUPIED
                </Text>
              </View>
            ) : (
              <Pressable
                disabled={submitting}
                onPress={() => setStatusPickerOpen(true)}
                style={[
                  styles.inlineStatusPill,
                  detail?.room.status === "maintenance" && {
                    borderColor: "#F59E0B",
                    backgroundColor: "#451A03",
                  },
                ]}
              >
                <Text
                  style={[
                    styles.inlineStatusText,
                    detail?.room.status === "maintenance" && { color: "#FCD34D" },
                  ]}
                >
                  {formatRoomStatusDisplay(detail?.room.status ?? "vacant")}
                </Text>
                <ChevronDown
                  size={12}
                  color={detail?.room.status === "maintenance" ? "#FCD34D" : "#FFFFFF"}
                />
              </Pressable>
            )}
          </View>
          <Pressable onPress={onClose} style={styles.closeBtn}>
            <X size={18} color="#FFFFFF" />
          </Pressable>
        </View>

        <ScrollView style={styles.body} contentContainerStyle={{ padding: 16, paddingBottom: 40 }}>
          {loading ? (
            <ActivityIndicator color={SARAI_COLORS.inkPrimary} style={{ marginVertical: 20 }} />
          ) : null}

          {notice ? (
            <View style={styles.noticeBox}>
              <Text style={styles.noticeText}>{notice}</Text>
            </View>
          ) : null}

          {error ? (
            <View style={styles.errorBox}>
              <Text style={styles.errorText}>{error}</Text>
            </View>
          ) : null}

          {welcomeWaUrl ? (
            <Pressable
              onPress={() => void Linking.openURL(welcomeWaUrl)}
              style={styles.waBtn}
            >
              <MessageCircle size={15} color="#FFFFFF" />
              <Text style={styles.waBtnText}>SEND WELCOME RECEIPT (wa.me) →</Text>
            </Pressable>
          ) : null}

          {checkoutReceipt ? (
            <View style={styles.returnCodeBox}>
              <Text style={styles.returnCodeEyebrow}>SINGLE-USE RETURN CODE</Text>
              <Text style={styles.returnCodeVal}>{checkoutReceipt.returnCode}</Text>
              <Pressable
                onPress={() => void Linking.openURL(checkoutReceipt.waUrl)}
                style={styles.waBtn}
              >
                <MessageCircle size={15} color="#FFFFFF" />
                <Text style={styles.waBtnText}>SEND CHECKOUT + RETURN CODE (wa.me) →</Text>
              </Pressable>
            </View>
          ) : null}

          {isOccupied && stay && !checkoutReceipt ? (
            <>
              {detail?.room.short_code ? (
                <RoomQrCard
                  roomLabel={roomLabel}
                  shortCode={detail.room.short_code}
                  hotelName={detail.hotel_meta.name}
                  guestName={stay.guest_name}
                  guestPhoneE164={stay.guest_phone_e164}
                  wifiSsid={detail.hotel_meta.wifi_ssid}
                />
              ) : null}

              <View style={styles.stayCard}>
                <View style={styles.stayTop}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.guestName}>{stay.guest_name}</Text>
                    <Text style={styles.guestPhone}>{stay.guest_phone_e164}</Text>
                  </View>
                  {stay.is_backfilled ? (
                    <View style={styles.backfillBadge}>
                      <Text style={styles.backfillText}>BACKFILLED</Text>
                    </View>
                  ) : null}
                </View>

                <View style={styles.stayStats}>
                  <View style={styles.stayStatCell}>
                    <Text style={styles.statLabel}>TARIFF/NT</Text>
                    <Text style={styles.statVal}>₹{stay.nightly_tariff}</Text>
                  </View>
                  <View style={styles.stayStatCell}>
                    <Text style={styles.statLabel}>ADVANCE</Text>
                    <Text style={styles.statVal}>₹{stay.advance_paid}</Text>
                  </View>
                  <View style={styles.stayStatCell}>
                    <Text style={styles.statLabel}>EST. BALANCE</Text>
                    <Text style={styles.statVal}>₹{balanceDue}</Text>
                  </View>
                </View>
                <Text style={styles.checkoutLine}>
                  CHECKOUT: {stay.planned_checkout_date} · {stayNights} NIGHT
                  {stayNights === 1 ? "" : "S"} · ORDERS ₹{ordersTotal}
                </Text>
              </View>

              <View style={styles.tabRow}>
                {(["orders", "shift", "amend", "checkout"] as const).map((t) => (
                  <Pressable
                    key={t}
                    onPress={() => setOccTab(t)}
                    style={[styles.tabPill, occTab === t && styles.tabPillActive]}
                  >
                    <Text
                      style={[
                        styles.tabPillText,
                        occTab === t && styles.tabPillTextActive,
                      ]}
                    >
                      {t.toUpperCase()}
                    </Text>
                  </Pressable>
                ))}
              </View>

              {occTab === "orders" ? (
                <View style={{ gap: 8 }}>
                  {(detail?.room_orders ?? []).length === 0 ? (
                    <Text style={styles.muted}>No orders placed for this stay yet.</Text>
                  ) : (
                    (detail?.room_orders ?? []).map((ord) => (
                      <View key={ord.id} style={styles.orderCard}>
                        <View style={styles.orderTop}>
                          <Text style={styles.orderDept}>
                            {ord.department === "room_service" ? "RM SVC" : "KITCHEN"} ·{" "}
                            {ord.status.toUpperCase()} · {formatElapsedLabel(ord.created_at)}
                          </Text>
                          <Text style={styles.orderAmt}>₹{ord.total_amount}</Text>
                        </View>
                        {ord.moved_from_room_label ? (
                          <View style={styles.movedBadge}>
                            <Text style={styles.movedBadgeText}>
                              MOVED: {ord.moved_from_room_label} → {roomLabel}
                            </Text>
                          </View>
                        ) : null}
                        {ord.items.map((it, idx) => (
                          <Text key={idx} style={styles.orderItem}>
                            {it.quantity}× {it.name}
                            {it.notes ? ` (${it.notes})` : ""}
                          </Text>
                        ))}
                        {ord.note ? (
                          <Text style={styles.orderNote}>Note: {ord.note}</Text>
                        ) : null}
                        {ord.status !== "delivered" && ord.status !== "cancelled" ? (
                          <Pressable
                            onPress={() => void handleMarkOrderDelivered(ord.id)}
                            style={styles.deliverBtn}
                          >
                            <Check size={13} color="#FFFFFF" />
                            <Text style={styles.deliverBtnText}>MARK DELIVERED</Text>
                          </Pressable>
                        ) : null}
                      </View>
                    ))
                  )}
                </View>
              ) : null}

              {occTab === "shift" ? (
                <View style={styles.sectionBox}>
                  <Text style={styles.label}>SHIFT TO VACANT ROOM</Text>
                  <View style={styles.chipsWrap}>
                    {vacantTargets.length === 0 ? (
                      <Text style={styles.muted}>No vacant rooms available.</Text>
                    ) : (
                      vacantTargets.map((r) => (
                        <Pressable
                          key={r.id}
                          onPress={() => setTargetRoomId(r.id)}
                          style={[
                            styles.chip,
                            targetRoomId === r.id && styles.chipActive,
                          ]}
                        >
                          <Text
                            style={[
                              styles.chipText,
                              targetRoomId === r.id && styles.chipTextActive,
                            ]}
                          >
                            {r.label}
                          </Text>
                        </Pressable>
                      ))
                    )}
                  </View>

                  <Text style={[styles.label, { marginTop: 12 }]}>REASON</Text>
                  <View style={styles.chipsWrap}>
                    {SHIFT_REASONS.map((reason) => (
                      <Pressable
                        key={reason}
                        onPress={() => setShiftReason(reason)}
                        style={[
                          styles.chip,
                          shiftReason === reason && styles.chipActive,
                        ]}
                      >
                        <Text
                          style={[
                            styles.chipText,
                            shiftReason === reason && styles.chipTextActive,
                          ]}
                        >
                          {reason}
                        </Text>
                      </Pressable>
                    ))}
                  </View>

                  <Pressable
                    disabled={submitting || !targetRoomId}
                    onPress={() => void handleShiftRoom()}
                    style={[
                      styles.primaryBtn,
                      (submitting || !targetRoomId) && { opacity: 0.5 },
                    ]}
                  >
                    <Text style={styles.primaryBtnText}>CONFIRM ROOM SHIFT →</Text>
                  </Pressable>
                </View>
              ) : null}

              {occTab === "amend" ? (
                <View style={styles.sectionBox}>
                  <Text style={styles.label}>NIGHTLY TARIFF (₹)</Text>
                  <TextInput
                    style={styles.input}
                    value={amendTariff}
                    keyboardType="number-pad"
                    onChangeText={(v) => setAmendTariff(v.replace(/[^0-9.]/g, ""))}
                  />
                  <Text style={styles.label}>{t("drawer.advance")}</Text>
                  <TextInput
                    style={styles.input}
                    value={amendAdvance}
                    keyboardType="number-pad"
                    onChangeText={(v) => setAmendAdvance(v.replace(/[^0-9.]/g, ""))}
                  />
                  <Text style={styles.label}>REASON (REQUIRED · LOGGED)</Text>
                  <TextInput
                    style={styles.input}
                    value={amendReason}
                    onChangeText={setAmendReason}
                    placeholder="e.g. Owner-approved repeat guest rate"
                    placeholderTextColor="#A1A1AA"
                  />
                  <Pressable
                    disabled={submitting}
                    onPress={() => void handleAmendFinancials()}
                    style={[styles.primaryBtn, submitting && { opacity: 0.6 }]}
                  >
                    <Text style={styles.primaryBtnText}>SAVE AMENDMENT →</Text>
                  </Pressable>
                </View>
              ) : null}

              {occTab === "checkout" ? (
                <View style={styles.sectionBox}>
                  <Text style={styles.label}>NEXT ROOM STATUS</Text>
                  <View style={styles.chipsWrap}>
                    {(["cleaning", "vacant"] as const).map((s) => (
                      <Pressable
                        key={s}
                        onPress={() => setNextRoomStatus(s)}
                        style={[
                          styles.chip,
                          nextRoomStatus === s && styles.chipActive,
                        ]}
                      >
                        <Text
                          style={[
                            styles.chipText,
                            nextRoomStatus === s && styles.chipTextActive,
                          ]}
                        >
                          {s.toUpperCase()}
                        </Text>
                      </Pressable>
                    ))}
                  </View>

                  <Text style={[styles.muted, { marginTop: 12 }]}>
                    Generates a single-use direct-repeat Return Code for{" "}
                    {stay.guest_name} (estimated balance ₹{balanceDue}).
                  </Text>

                  <Pressable
                    disabled={submitting}
                    onPress={() => void handleCheckout()}
                    style={[styles.primaryBtn, submitting && { opacity: 0.6 }]}
                  >
                    <Text style={styles.primaryBtnText}>COMPLETE CHECKOUT →</Text>
                  </Pressable>
                </View>
              ) : null}
            </>
          ) : !checkoutReceipt ? (
            <>
              {detail?.pending_self_checkin ? (
                <PendingSelfCheckinCard
                  hotelId={hotelId ?? ""}
                  roomLabel={roomLabel}
                  request={detail.pending_self_checkin}
                  defaultTariff={activeSeasonFloor || 2000}
                  floorRate={activeSeasonFloor}
                  onProcessed={async () => {
                    setNotice(`Updated self check-in request for Room ${roomLabel}.`);
                    await onMutated();
                    await loadDetail();
                  }}
                />
              ) : null}

              {detail?.room.status === "maintenance" ? (
                <View style={styles.dnbBanner}>
                  <Text style={styles.dnbBannerTitle}>
                    {t("drawer.dnbTitle")}
                  </Text>
                  <Text style={styles.dnbBannerBody}>
                    {t("drawer.dnbBody")}
                  </Text>
                  <Pressable
                    disabled={submitting}
                    onPress={() => void handleSetRoomStatus("vacant")}
                    style={styles.dnbRestoreBtn}
                  >
                    <Text style={styles.dnbRestoreText}>{t("drawer.restoreVacantBtn")}</Text>
                  </Pressable>
                </View>
              ) : null}

              <View style={styles.tabRow}>
                {(
                  [
                    { id: "checkin", label: t("drawer.tabCheckin") },
                    { id: "booking", label: t("drawer.tabBooking") },
                  ] as const
                ).map((tab) => (
                  <Pressable
                    key={tab.id}
                    onPress={() => setVacantTab(tab.id)}
                    style={[styles.tabPill, vacantTab === tab.id && styles.tabPillActive]}
                  >
                    <Text
                      style={[
                        styles.tabPillText,
                        vacantTab === tab.id && styles.tabPillTextActive,
                      ]}
                    >
                      {tab.label}
                    </Text>
                  </Pressable>
                ))}
              </View>

              <View style={styles.sectionBox}>
                  {selectedBookingId && vacantTab === "checkin" ? (
                    <View style={styles.bookingBadge}>
                      <Text style={styles.bookingBadgeText}>
                        CONVERTING CONFIRMED BOOKING TO CHECK-IN
                      </Text>
                    </View>
                  ) : null}

                  <Text style={styles.label}>{t("drawer.guestName")}</Text>
                  <TextInput
                    style={styles.input}
                    value={guestName}
                    onChangeText={setGuestName}
                    placeholder="Full name"
                    placeholderTextColor="#A1A1AA"
                  />

                  <Text style={styles.label}>{t("drawer.phone")}</Text>
                  <TextInput
                    style={styles.input}
                    value={guestPhone}
                    onChangeText={(v) => setGuestPhone(v.replace(/[^0-9]/g, "").slice(0, 10))}
                    placeholder="9876543210"
                    placeholderTextColor="#A1A1AA"
                    keyboardType="phone-pad"
                    maxLength={10}
                  />

                  {vacantTab === "booking" ? (
                    <View style={styles.twoCol}>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.label}>ARRIVAL DATE</Text>
                        <TextInput
                          style={styles.input}
                          value={bookingArrivalDate}
                          onChangeText={setBookingArrivalDate}
                          placeholder="YYYY-MM-DD"
                        />
                      </View>
                      <View style={{ width: 96 }}>
                        <Text style={styles.label}>TIME</Text>
                        <TextInput
                          style={styles.input}
                          value={bookingArrivalTime}
                          onChangeText={setBookingArrivalTime}
                          placeholder="14:00"
                        />
                      </View>
                    </View>
                  ) : null}

                  <View style={styles.twoCol}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.label}>{t("drawer.nights")}</Text>
                      <View style={styles.stepper}>
                        <Pressable
                          onPress={() => setNights((n) => Math.max(1, n - 1))}
                          style={styles.stepBtn}
                        >
                          <Text style={styles.stepText}>−</Text>
                        </Pressable>
                        <Text style={styles.stepVal}>{nights}</Text>
                        <Pressable
                          onPress={() => setNights((n) => Math.min(30, n + 1))}
                          style={styles.stepBtn}
                        >
                          <Text style={styles.stepText}>+</Text>
                        </Pressable>
                      </View>
                    </View>

                    <View style={{ flex: 1 }}>
                      <Text style={styles.label}>{t("drawer.tariff")}</Text>
                      <TextInput
                        style={styles.input}
                        value={tariff}
                        keyboardType="number-pad"
                        onChangeText={(v) => setTariff(v.replace(/[^0-9.]/g, ""))}
                      />
                    </View>
                  </View>

                  {isBelowFloor ? (
                    <Text style={styles.floorWarn}>
                      Below seasonal floor ₹{activeSeasonFloor} (allowed — logged for Owner).
                    </Text>
                  ) : null}

                  {vacantTab === "checkin" ? (
                    <View style={{ marginBottom: 10 }}>
                      <Text style={styles.label}>{t("drawer.guests")}</Text>
                      <View style={styles.stepper}>
                        <Pressable
                          onPress={() => setGuestCount((c) => Math.max(1, c - 1))}
                          style={styles.stepBtn}
                        >
                          <Text style={styles.stepText}>−</Text>
                        </Pressable>
                        <Text style={styles.stepVal}>{guestCount}</Text>
                        <Pressable
                          onPress={() => setGuestCount((c) => Math.min(12, c + 1))}
                          style={styles.stepBtn}
                        >
                          <Text style={styles.stepText}>+</Text>
                        </Pressable>
                      </View>
                    </View>
                  ) : null}

                  <Text style={styles.label}>{t("drawer.advance")}</Text>
                  <TextInput
                    style={styles.input}
                    value={advancePaid}
                    keyboardType="number-pad"
                    onChangeText={(v) => setAdvancePaid(v.replace(/[^0-9.]/g, ""))}
                  />
                  <View style={styles.chipsWrap}>
                    {PAYMENT_MODES.map((m) => (
                      <Pressable
                        key={m}
                        onPress={() => setAdvanceMode(m)}
                        style={[
                          styles.chip,
                          advanceMode === m && styles.chipActive,
                        ]}
                      >
                        <Text
                          style={[
                            styles.chipText,
                            advanceMode === m && styles.chipTextActive,
                          ]}
                        >
                          {m.replace("_", " ").toUpperCase()}
                        </Text>
                      </Pressable>
                    ))}
                  </View>

                  {vacantTab === "checkin" ? (
                    <>
                      <Text style={[styles.label, { marginTop: 10 }]}>
                        {t("drawer.returnCode")}
                      </Text>
                      <TextInput
                        style={styles.input}
                        value={returnCodeInput}
                        autoCapitalize="characters"
                        onChangeText={setReturnCodeInput}
                        placeholder="SARAI-XXXXXX"
                        placeholderTextColor="#A1A1AA"
                      />

                      <Pressable
                        onPress={() => setRegOpen((v) => !v)}
                        style={{
                          marginTop: 12,
                          marginBottom: 8,
                          borderWidth: 1,
                          borderColor: "#D4D4D8",
                          paddingVertical: 10,
                          paddingHorizontal: 12,
                          backgroundColor: "#FAFAFA",
                        }}
                      >
                        <Text
                          style={{
                            fontFamily: "JetBrainsMono_700Bold",
                            fontSize: 10,
                            color: SARAI_COLORS.inkPrimary,
                          }}
                        >
                          {regOpen ? t("drawer.optionalRegisterHide") : t("drawer.optionalRegisterShow")}
                        </Text>
                      </Pressable>

                      {regOpen ? (
                        <View
                          style={{
                            borderWidth: 1,
                            borderColor: "#EBEBEB",
                            padding: 10,
                            marginBottom: 10,
                            backgroundColor: "#FAFAFA",
                          }}
                        >
                          <Text style={styles.label}>{t("records.father")}</Text>
                          <TextInput style={styles.input} value={regFatherName} onChangeText={setRegFatherName} placeholder="Optional" placeholderTextColor="#A1A1AA" />
                          <Text style={styles.label}>{t("records.nationality")}</Text>
                          <TextInput style={styles.input} value={regNationality} onChangeText={setRegNationality} placeholder="Indian" placeholderTextColor="#A1A1AA" />
                          <Text style={styles.label}>{t("records.homeAddress")}</Text>
                          <TextInput style={styles.input} value={regAddress} onChangeText={setRegAddress} placeholder="City, State" placeholderTextColor="#A1A1AA" />
                          <View style={styles.twoCol}>
                            <View style={{ flex: 1 }}>
                              <Text style={styles.label}>{t("records.comingFrom")}</Text>
                              <TextInput style={styles.input} value={regComingFrom} onChangeText={setRegComingFrom} placeholder="City" placeholderTextColor="#A1A1AA" />
                            </View>
                            <View style={{ flex: 1 }}>
                              <Text style={styles.label}>{t("records.goingTo")}</Text>
                              <TextInput style={styles.input} value={regGoingTo} onChangeText={setRegGoingTo} placeholder="Next stop" placeholderTextColor="#A1A1AA" />
                            </View>
                          </View>
                          <Text style={styles.label}>{t("records.vehicle")}</Text>
                          <TextInput style={styles.input} value={regVehicle} autoCapitalize="characters" onChangeText={setRegVehicle} placeholder="UK07AB1234" placeholderTextColor="#A1A1AA" />
                          <Text style={styles.label}>{t("records.idType")}</Text>
                          <View style={styles.chipsWrap}>
                            {REGISTER_ID_TYPES.map((opt) => (
                              <Pressable
                                key={opt.value}
                                onPress={() => setRegIdType(regIdType === opt.value ? null : opt.value)}
                                style={[styles.chip, regIdType === opt.value && styles.chipActive]}
                              >
                                <Text style={[styles.chipText, regIdType === opt.value && styles.chipTextActive]}>
                                  {opt.label.toUpperCase()}
                                </Text>
                              </Pressable>
                            ))}
                          </View>
                          <View style={[styles.twoCol, { marginTop: 10 }]}>
                            <Pressable
                              disabled={uploadingKyc !== null}
                              onPress={() => void handleUploadStaffKyc("front")}
                              style={[styles.chip, { flex: 1, alignItems: "center", paddingVertical: 10 }]}
                            >
                              <Text style={styles.chipText}>
                                {uploadingKyc === "front" ? "UPLOADING..." : regIdFrontPath ? "✓ ID FRONT" : "+ ID FRONT"}
                              </Text>
                            </Pressable>
                            <Pressable
                              disabled={uploadingKyc !== null}
                              onPress={() => void handleUploadStaffKyc("back")}
                              style={[styles.chip, { flex: 1, alignItems: "center", paddingVertical: 10 }]}
                            >
                              <Text style={styles.chipText}>
                                {uploadingKyc === "back" ? "UPLOADING..." : regIdBackPath ? "✓ ID BACK" : "+ ID BACK"}
                              </Text>
                            </Pressable>
                          </View>
                        </View>
                      ) : null}
                    </>
                  ) : null}

                  <Pressable
                    disabled={submitting || detail?.room.status === "maintenance"}
                    onPress={() =>
                      void (vacantTab === "checkin"
                        ? handleCheckIn()
                        : handleCreateRoomBooking())
                    }
                    style={[
                      styles.primaryBtn,
                      (submitting || detail?.room.status === "maintenance") && {
                        opacity: 0.45,
                      },
                    ]}
                  >
                    {submitting ? (
                      <ActivityIndicator color="#FFFFFF" />
                    ) : (
                      <Text style={styles.primaryBtnText}>
                        {vacantTab === "checkin"
                          ? t("drawer.checkinRoomBtn", { room: roomLabel })
                          : t("drawer.saveBookingBtn", { room: roomLabel })}
                      </Text>
                    )}
                  </Pressable>
                </View>
            </>
          ) : null}
        </ScrollView>

        {/* Inline Room Status Picker Popup */}
        <Modal
          visible={statusPickerOpen}
          transparent
          animationType="fade"
          onRequestClose={() => setStatusPickerOpen(false)}
        >
          <View style={styles.statusBackdrop}>
            <View style={styles.statusModal}>
              <View style={styles.statusModalHeader}>
                <Text style={styles.statusModalEyebrow}>
                  {t("drawer.changeStatus")} · {roomLabel}
                </Text>
                <Pressable onPress={() => setStatusPickerOpen(false)}>
                  <X size={16} color="#FFFFFF" />
                </Pressable>
              </View>
              <View style={{ padding: 14, gap: 8 }}>
                {(
                  [
                    {
                      id: "vacant",
                      title: t("drawer.statusVacant"),
                      sub: t("drawer.statusVacantSub"),
                    },
                    {
                      id: "cleaning",
                      title: t("drawer.statusCleaning"),
                      sub: t("drawer.statusCleaningSub"),
                    },
                    {
                      id: "maintenance",
                      title: t("drawer.statusBlocked"),
                      sub: t("drawer.statusBlockedSub"),
                    },
                  ] as const
                ).map((opt) => {
                  const active = (detail?.room.status ?? "vacant") === opt.id;
                  return (
                    <Pressable
                      key={opt.id}
                      disabled={submitting}
                      onPress={() => {
                        setStatusPickerOpen(false);
                        void handleSetRoomStatus(opt.id);
                      }}
                      style={[
                        styles.statusOption,
                        active && styles.statusOptionActive,
                      ]}
                    >
                      <Text
                        style={[
                          styles.statusOptionTitle,
                          active && { color: "#FFFFFF" },
                        ]}
                      >
                        {opt.title}
                      </Text>
                      <Text
                        style={[
                          styles.statusOptionSub,
                          active && { color: "#D4D4D8" },
                        ]}
                      >
                        {opt.sub}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
          </View>
        </Modal>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: SARAI_COLORS.canvasDark },
  header: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: SARAI_COLORS.canvasDark,
    paddingHorizontal: 20,
    paddingVertical: 16,
    borderBottomWidth: 1,
    borderBottomColor: SARAI_COLORS.hairlineDark,
  },
  eyebrow: {
    fontFamily: "JetBrainsMono_600SemiBold",
    fontSize: 10,
    letterSpacing: 1.4,
    color: SARAI_COLORS.inkMutedOnDark,
    marginBottom: 4,
  },
  title: {
    fontFamily: "PlusJakartaSans_800ExtraBold",
    fontSize: 24,
    letterSpacing: -0.6,
    color: "#FFFFFF",
  },
  closeBtn: {
    width: 36,
    height: 36,
    borderWidth: 1,
    borderColor: SARAI_COLORS.hairlineDark,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: SARAI_RADIUS.none,
  },
  body: { flex: 1, backgroundColor: "#FFFFFF" },
  noticeBox: {
    backgroundColor: "#DCFCE7",
    borderWidth: 1,
    borderColor: "#86EFAC",
    padding: 10,
    marginBottom: 10,
  },
  noticeText: {
    fontFamily: "PlusJakartaSans_600SemiBold",
    fontSize: 12,
    color: "#166534",
  },
  errorBox: {
    backgroundColor: "#FEF2F2",
    borderWidth: 1,
    borderColor: "#FCA5A5",
    padding: 10,
    marginBottom: 10,
  },
  errorText: {
    fontFamily: "PlusJakartaSans_600SemiBold",
    fontSize: 12,
    color: SARAI_COLORS.crimsonBg,
  },
  waBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    backgroundColor: "#166534",
    paddingVertical: 12,
    marginBottom: 12,
    borderRadius: SARAI_RADIUS.none,
  },
  waBtnText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 10,
    letterSpacing: 0.6,
    color: "#FFFFFF",
  },
  returnCodeBox: {
    borderWidth: 2,
    borderColor: SARAI_COLORS.inkPrimary,
    padding: 14,
    marginBottom: 12,
    backgroundColor: "#FAFAFA",
  },
  returnCodeEyebrow: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 10,
    letterSpacing: 1.4,
    color: SARAI_COLORS.inkSecondary,
  },
  returnCodeVal: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 28,
    letterSpacing: 2,
    color: SARAI_COLORS.inkPrimary,
    marginVertical: 8,
    fontVariant: ["tabular-nums"],
  },
  stayCard: {
    backgroundColor: SARAI_COLORS.canvasDark,
    padding: 14,
    marginBottom: 12,
    borderRadius: SARAI_RADIUS.none,
  },
  stayTop: { flexDirection: "row", alignItems: "flex-start", gap: 8, marginBottom: 12 },
  guestName: {
    fontFamily: "PlusJakartaSans_800ExtraBold",
    fontSize: 18,
    color: "#FFFFFF",
  },
  guestPhone: {
    fontFamily: "JetBrainsMono_500Medium",
    fontSize: 11,
    color: SARAI_COLORS.inkMutedOnDark,
    marginTop: 2,
  },
  backfillBadge: {
    backgroundColor: SARAI_COLORS.amberAccent,
    paddingHorizontal: 6,
    paddingVertical: 3,
  },
  backfillText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 9,
    color: "#0A0A0A",
  },
  stayStats: { flexDirection: "row", gap: 8, marginBottom: 10 },
  stayStatCell: {
    flex: 1,
    borderWidth: 1,
    borderColor: SARAI_COLORS.hairlineDark,
    backgroundColor: SARAI_COLORS.surfaceDark,
    padding: 8,
  },
  statLabel: {
    fontFamily: "JetBrainsMono_600SemiBold",
    fontSize: 9,
    color: SARAI_COLORS.inkMutedOnDark,
  },
  statVal: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 15,
    color: "#FFFFFF",
    marginTop: 2,
    fontVariant: ["tabular-nums"],
  },
  checkoutLine: {
    fontFamily: "JetBrainsMono_500Medium",
    fontSize: 10,
    color: SARAI_COLORS.inkMutedOnDark,
  },
  tabRow: { flexDirection: "row", gap: 6, marginBottom: 12 },
  tabPill: {
    flex: 1,
    borderWidth: 1,
    borderColor: SARAI_COLORS.dividerLight,
    paddingVertical: 9,
    alignItems: "center",
    borderRadius: SARAI_RADIUS.none,
  },
  tabPillActive: {
    backgroundColor: SARAI_COLORS.canvasDark,
    borderColor: SARAI_COLORS.canvasDark,
  },
  tabPillText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 10,
    color: SARAI_COLORS.inkPrimary,
  },
  tabPillTextActive: { color: "#FFFFFF" },
  sectionBox: { gap: 4 },
  bookingBadge: {
    backgroundColor: "#FEF3C7",
    borderWidth: 1,
    borderColor: "#F59E0B",
    padding: 8,
    marginBottom: 8,
  },
  bookingBadgeText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 9,
    color: "#92400E",
  },
  label: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 9,
    letterSpacing: 1.2,
    color: SARAI_COLORS.inkSecondary,
    marginBottom: 5,
    marginTop: 4,
  },
  input: {
    borderWidth: 1,
    borderColor: SARAI_COLORS.dividerLight,
    backgroundColor: "#FFFFFF",
    paddingHorizontal: 10,
    paddingVertical: 9,
    fontFamily: "PlusJakartaSans_500Medium",
    fontSize: 13,
    color: SARAI_COLORS.inkPrimary,
    marginBottom: 8,
    borderRadius: SARAI_RADIUS.none,
  },
  twoCol: { flexDirection: "row", gap: 8 },
  stepper: {
    flexDirection: "row",
    alignItems: "center",
    borderWidth: 1,
    borderColor: SARAI_COLORS.dividerLight,
    height: 38,
    marginBottom: 8,
  },
  stepBtn: {
    width: 36,
    height: "100%",
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#F4F4F5",
  },
  stepText: { fontFamily: "JetBrainsMono_700Bold", fontSize: 16, color: SARAI_COLORS.inkPrimary },
  stepVal: {
    flex: 1,
    textAlign: "center",
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 14,
    color: SARAI_COLORS.inkPrimary,
    fontVariant: ["tabular-nums"],
  },
  floorWarn: {
    fontFamily: "JetBrainsMono_600SemiBold",
    fontSize: 10,
    color: "#92400E",
    backgroundColor: "#FEF3C7",
    padding: 8,
    marginBottom: 8,
  },
  chipsWrap: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  chip: {
    borderWidth: 1,
    borderColor: SARAI_COLORS.dividerLight,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: SARAI_RADIUS.none,
  },
  chipActive: {
    backgroundColor: SARAI_COLORS.canvasDark,
    borderColor: SARAI_COLORS.canvasDark,
  },
  chipText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 10,
    color: SARAI_COLORS.inkPrimary,
  },
  chipTextActive: { color: "#FFFFFF" },
  primaryBtn: {
    backgroundColor: SARAI_COLORS.canvasDark,
    paddingVertical: 14,
    alignItems: "center",
    marginTop: 14,
    borderRadius: SARAI_RADIUS.none,
  },
  primaryBtnText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 11,
    letterSpacing: 0.8,
    color: "#FFFFFF",
  },
  orderCard: {
    borderWidth: 1,
    borderColor: SARAI_COLORS.dividerLight,
    padding: 12,
    backgroundColor: "#FFFFFF",
    borderRadius: SARAI_RADIUS.none,
  },
  orderTop: {
    flexDirection: "row",
    justifyContent: "space-between",
    marginBottom: 6,
  },
  orderDept: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 10,
    color: SARAI_COLORS.inkSecondary,
  },
  orderAmt: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 12,
    color: SARAI_COLORS.inkPrimary,
    fontVariant: ["tabular-nums"],
  },
  movedBadge: {
    backgroundColor: "#FEF3C7",
    borderWidth: 1,
    borderColor: "#F59E0B",
    alignSelf: "flex-start",
    paddingHorizontal: 6,
    paddingVertical: 2,
    marginBottom: 6,
  },
  movedBadgeText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 9,
    color: "#92400E",
  },
  orderItem: {
    fontFamily: "PlusJakartaSans_600SemiBold",
    fontSize: 13,
    color: SARAI_COLORS.inkPrimary,
  },
  orderNote: {
    fontFamily: "PlusJakartaSans_400Regular",
    fontSize: 11,
    color: SARAI_COLORS.inkSecondary,
    marginTop: 4,
  },
  deliverBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 5,
    backgroundColor: SARAI_COLORS.canvasDark,
    paddingVertical: 8,
    marginTop: 8,
  },
  deliverBtnText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 10,
    color: "#FFFFFF",
  },
  muted: {
    fontFamily: "PlusJakartaSans_400Regular",
    fontSize: 12,
    color: SARAI_COLORS.inkSecondary,
  },
  inlineStatusPill: {
    alignSelf: "flex-start",
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    marginTop: 6,
    borderWidth: 1,
    borderColor: "#52525B",
    backgroundColor: "#18181B",
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: SARAI_RADIUS.none,
  },
  inlineStatusText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 10,
    letterSpacing: 1,
    color: "#FFFFFF",
  },
  dnbBanner: {
    borderWidth: 1,
    borderColor: "#D97706",
    backgroundColor: "#FFFBEB",
    padding: 12,
    marginBottom: 12,
  },
  dnbBannerTitle: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 10,
    letterSpacing: 1,
    color: "#92400E",
    marginBottom: 4,
  },
  dnbBannerBody: {
    fontFamily: "PlusJakartaSans_400Regular",
    fontSize: 12,
    lineHeight: 17,
    color: "#78350F",
    marginBottom: 8,
  },
  dnbRestoreBtn: {
    alignSelf: "flex-start",
    backgroundColor: "#92400E",
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  dnbRestoreText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 10,
    color: "#FFFFFF",
  },
  statusBackdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.72)",
    justifyContent: "center",
    alignItems: "center",
    padding: 20,
  },
  statusModal: {
    width: "100%",
    maxWidth: 360,
    backgroundColor: "#FFFFFF",
    borderWidth: 1,
    borderColor: SARAI_COLORS.inkPrimary,
  },
  statusModalHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    backgroundColor: SARAI_COLORS.canvasDark,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  statusModalEyebrow: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 10,
    letterSpacing: 1.2,
    color: "#FFFFFF",
  },
  statusOption: {
    borderWidth: 1,
    borderColor: SARAI_COLORS.dividerLight,
    padding: 12,
    backgroundColor: "#FFFFFF",
  },
  statusOptionActive: {
    backgroundColor: SARAI_COLORS.canvasDark,
    borderColor: SARAI_COLORS.canvasDark,
  },
  statusOptionTitle: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 12,
    color: SARAI_COLORS.inkPrimary,
  },
  statusOptionSub: {
    fontFamily: "PlusJakartaSans_400Regular",
    fontSize: 11,
    color: SARAI_COLORS.inkSecondary,
    marginTop: 2,
  },
});
