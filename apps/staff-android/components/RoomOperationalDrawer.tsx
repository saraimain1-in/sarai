import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ComponentRef,
} from "react";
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
import { SafeAreaView } from "react-native-safe-area-context";
import { CalendarDays, Check, ChevronDown, MessageCircle, X } from "lucide-react-native";
import {
  SARAI_COLORS,
  SARAI_RADIUS,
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
import { buildRoomShareUrl, buildStaySessionShareUrl } from "../lib/qr-pdf";
import { formatRoomStatusDisplay } from "../lib/room-presets";
import type { SigStroke } from "../lib/signature-png";
import {
  extractLocalDatePart,
  getDefaultStaffCheckinWindow,
  isStaffIdBackRequired,
  validateAmendStayDraft,
  validateStaffBookingDraft,
  validateStaffCheckinDraft,
  type StaffAmendFieldKey,
  type StaffBookingFieldKey,
  type StaffCheckinFieldKey,
  type StaffValidationErrorCode,
} from "../lib/staff-checkin-validation";
import { supabase } from "../lib/supabase";
import { useI18n } from "../lib/i18n";
import { ManualOrderModal } from "./ManualOrderModal";
import { PendingSelfCheckinCard } from "./PendingSelfCheckinCard";
import { EditCheckinRecordModal } from "./EditCheckinRecordModal";
import { AddRoomsToGroupModal } from "./AddRoomsToGroupModal";
import {
  OrderActionsModal,
  type OrderActionsTarget,
} from "./OrderActionsModal";
import { PhotoSourceModal, type PickedPhotoAsset } from "./PhotoSourceModal";
import { RoomQrCard } from "./RoomQrCard";
import { SaraiDateTimePickerModal } from "./SaraiDateTimePickerModal";
import {
  StaffSignaturePad,
  type StaffSignaturePadHandle,
} from "./StaffSignaturePad";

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

interface DirectCoGuestDraft {
  localId: string;
  fullName: string;
  idType: KycIdType;
  idFrontPath: string | null;
  idBackPath: string | null;
  idFrontPreview: string | null;
  idBackPreview: string | null;
  signaturePath: string | null;
  sigPreviewUri: string | null;
  sigStrokes: SigStroke[];
  sigDirty: boolean;
}

const ERROR_CODE_TO_KEY: Record<StaffValidationErrorCode, string> = {
  errName: "drawer.errName",
  errFather: "drawer.errFather",
  errPhone: "drawer.errPhone",
  errNationality: "drawer.errNationality",
  errGuestCount: "drawer.errGuestCount",
  errAddress: "drawer.errAddress",
  errCheckin: "drawer.errCheckin",
  errCheckout: "drawer.errCheckout",
  errCheckoutOrder: "drawer.errCheckoutOrder",
  errComingFrom: "drawer.errComingFrom",
  errGoingTo: "drawer.errGoingTo",
  errVehicle: "drawer.errVehicle",
  errIdType: "drawer.errIdType",
  errIdFront: "drawer.errIdFront",
  errIdBack: "drawer.errIdBack",
  errSignature: "drawer.errSignature",
  errTariff: "drawer.errTariff",
  errAdvance: "drawer.errAdvance",
  errArrivalDate: "drawer.errArrivalDate",
  errAmendCheckoutBefore: "drawer.errAmendCheckoutBefore",
  errAmendReason: "drawer.errAmendReason",
};

function makeSubmissionUuid(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.floor(Math.random() * 1e9)}`;
}

function shiftIsoDate(dateStr: string, deltaDays: number, minDate?: string): string {
  const base = /^\d{4}-\d{2}-\d{2}$/.test(dateStr)
    ? new Date(`${dateStr}T00:00:00Z`)
    : new Date();
  base.setUTCDate(base.getUTCDate() + deltaDays);
  const next = base.toISOString().slice(0, 10);
  if (minDate && next < minDate) return minDate;
  return next;
}

function formatDtButtonLabel(localDt: string): string {
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/.exec(localDt.trim());
  if (m) return `${m[1]} · ${m[2]}`;
  return localDt || "SELECT DATE & TIME";
}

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
  const { t } = useI18n();
  const resolveValidationMsg = useCallback(
    (code: StaffValidationErrorCode) => t(ERROR_CODE_TO_KEY[code] as Parameters<typeof t>[0]),
    [t],
  );

  const scrollRef = useRef<ComponentRef<typeof ScrollView>>(null);
  const sigPadRef = useRef<StaffSignaturePadHandle | null>(null);
  const sectionYRef = useRef(0);
  const rowYRef = useRef<Record<string, number>>({});
  const fieldYRef = useRef<Record<string, number>>({});
  const inputRefs = useRef<Record<string, ComponentRef<typeof TextInput> | null>>({});

  const [detail, setDetail] = useState<RoomOperationalDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  // Server / network errors only (shown inline near submit button — NEVER top-of-form validation banner)
  const [serverError, setServerError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [zoomUri, setZoomUri] = useState<string | null>(null);
  const [moreOrderTarget, setMoreOrderTarget] = useState<OrderActionsTarget | null>(null);
  const [manualOrderOpen, setManualOrderOpen] = useState(false);
  const [editRecordOpen, setEditRecordOpen] = useState(false);
  const [addRoomModalOpen, setAddRoomModalOpen] = useState(false);
  const [directStaffNote, setDirectStaffNote] = useState("");
  const [extraRooms, setExtraRooms] = useState<
    Array<{ room_id: string; room_label: string; tariff: string }>
  >([]);
  const [showAddExtraRoom, setShowAddExtraRoom] = useState(false);

  // Additional co-guests for direct staff check-in (e.g. unmarried couples / groups)
  const [directCoGuests, setDirectCoGuests] = useState<DirectCoGuestDraft[]>([]);
  const directCoSigRefs = useRef<Record<string, StaffSignaturePadHandle | null>>({});
  const directCoCounter = useRef(0);
  const [coPhotoPrompt, setCoPhotoPrompt] = useState<{
    localId: string;
    side: "front" | "back";
  } | null>(null);
  const [uploadingCoKyc, setUploadingCoKyc] = useState(false);

  // Checkout adjustment & group billing UI state
  const [adjMode, setAdjMode] = useState<"none" | "discount" | "extra">("none");
  const [adjAmount, setAdjAmount] = useState("");
  const [adjReason, setAdjReason] = useState("");
  const [groupBillExpanded, setGroupBillExpanded] = useState(false);
  const [singleBillExpanded, setSingleBillExpanded] = useState(false);
  const [singleSettlementMode, setSingleSettlementMode] = useState<
    "in_group" | "settled_separately"
  >("in_group");

  // Vacant tabs
  const [vacantTab, setVacantTab] = useState<"checkin" | "booking">("checkin");
  const [checkinStep, setCheckinStep] = useState<"form" | "review">("form");
  const [submissionId, setSubmissionId] = useState<string>(() => makeSubmissionUuid());
  const [statusPickerOpen, setStatusPickerOpen] = useState(false);

  // Core shared fields (Check-in & Booking)
  const [guestName, setGuestName] = useState("");
  const [guestPhone, setGuestPhone] = useState("");
  const [menCount, setMenCount] = useState(1);
  const [womenCount, setWomenCount] = useState(0);
  const [boysCount, setBoysCount] = useState(0);
  const [girlsCount, setGirlsCount] = useState(0);
  const totalGuests = menCount + womenCount + boysCount + girlsCount;
  const [nights, setNights] = useState(1);
  const [dtPicker, setDtPicker] = useState<{
    kind: "checkin" | "checkout" | "amendCheckout" | "bookingArrival";
    mode: "date" | "datetime";
    title: string;
    value: string;
    minDate?: string;
  } | null>(null);
  const [photoPromptSide, setPhotoPromptSide] = useState<"front" | "back" | null>(null);
  const [tariff, setTariff] = useState("");
  const [advancePaid, setAdvancePaid] = useState("0");
  const [advanceMode, setAdvanceMode] = useState<PaymentMode>("unpaid");
  const [returnCodeInput, setReturnCodeInput] = useState("");
  const [bookingArrivalDate, setBookingArrivalDate] = useState(() => addDaysToIstDate(0));
  const [bookingArrivalTime, setBookingArrivalTime] = useState("14:00");
  const [selectedBookingId, setSelectedBookingId] = useState<string | null>(null);

  // Full Guest / Police Register fields (unified with Guest Self Check-In QR)
  const [regFatherName, setRegFatherName] = useState("");
  const [regNationality, setRegNationality] = useState("Indian");
  const [regAddress, setRegAddress] = useState("");
  const [regCheckinLocal, setRegCheckinLocal] = useState(
    () => getDefaultStaffCheckinWindow().checkinLocal,
  );
  const [regCheckoutLocal, setRegCheckoutLocal] = useState(
    () => getDefaultStaffCheckinWindow().checkoutLocal,
  );
  const [regComingFrom, setRegComingFrom] = useState("");
  const [regGoingTo, setRegGoingTo] = useState("");
  const [regVehicle, setRegVehicle] = useState("");
  const [regNoVehicle, setRegNoVehicle] = useState(false);
  const [regIdType, setRegIdType] = useState<KycIdType>("aadhaar");
  const [regIdFrontPath, setRegIdFrontPath] = useState<string | null>(null);
  const [regIdBackPath, setRegIdBackPath] = useState<string | null>(null);
  const [idFrontPreviewUri, setIdFrontPreviewUri] = useState<string | null>(null);
  const [idBackPreviewUri, setIdBackPreviewUri] = useState<string | null>(null);
  const [uploadingKyc, setUploadingKyc] = useState<"front" | "back" | null>(null);
  const [sigStrokes, setSigStrokes] = useState<SigStroke[]>([]);
  const [sigDirty, setSigDirty] = useState(true);
  const [regSignaturePath, setRegSignaturePath] = useState<string | null>(null);
  const [sigPreviewUri, setSigPreviewUri] = useState<string | null>(null);
  const [preparingReview, setPreparingReview] = useState(false);

  // Field-level inline error maps
  const [checkinErrors, setCheckinErrors] = useState<
    Partial<Record<StaffCheckinFieldKey, string>>
  >({});
  const [bookingErrors, setBookingErrors] = useState<
    Partial<Record<StaffBookingFieldKey, string>>
  >({});
  const [amendErrors, setAmendErrors] = useState<
    Partial<Record<StaffAmendFieldKey, string>>
  >({});

  // Occupied tabs
  const [occTab, setOccTab] = useState<"orders" | "book" | "shift" | "amend" | "checkout">("orders");
  const [targetRoomId, setTargetRoomId] = useState<string | null>(null);
  const [shiftReason, setShiftReason] = useState<string>(SHIFT_REASONS[0]);
  const [amendTariff, setAmendTariff] = useState("");
  const [amendAdvance, setAmendAdvance] = useState("");
  const [amendCheckoutDate, setAmendCheckoutDate] = useState("");
  const [amendReason, setAmendReason] = useState("");
  const [nextRoomStatus, setNextRoomStatus] = useState<"cleaning" | "vacant">("cleaning");

  // Receipt / Return code banners
  const [welcomeWaUrl, setWelcomeWaUrl] = useState<string | null>(null);
  const [checkoutReceipt, setCheckoutReceipt] = useState<{
    returnCode: string;
    waUrl: string;
  } | null>(null);

  const scrollToField = useCallback((fieldKey: string, parentRowKey?: string) => {
    const localY = parentRowKey
      ? (rowYRef.current[parentRowKey] ?? 0)
      : (fieldYRef.current[fieldKey] ?? 0);
    const targetY = Math.max(0, sectionYRef.current + localY - 24);
    scrollRef.current?.scrollTo({ y: targetY, animated: true });
    const inp = inputRefs.current[fieldKey];
    if (inp && typeof inp.focus === "function") {
      setTimeout(() => {
        inp.focus();
      }, 220);
    }
  }, []);

  const clearCheckinError = useCallback((key: StaffCheckinFieldKey) => {
    setCheckinErrors((prev) => {
      if (!prev[key]) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  }, []);

  const clearBookingError = useCallback((key: StaffBookingFieldKey) => {
    setBookingErrors((prev) => {
      if (!prev[key]) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  }, []);

  const clearAmendError = useCallback((key: StaffAmendFieldKey) => {
    setAmendErrors((prev) => {
      if (!prev[key]) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  }, []);

  const loadDetail = useCallback(async () => {
    if (!hotelId || !roomId || !visible) return;
    setLoading(true);
    setServerError(null);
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
        setAmendCheckoutDate(parsed.active_stay.planned_checkout_date);
      } else if (initialBooking) {
        const win = getDefaultStaffCheckinWindow(initialBooking.planned_checkout_date);
        setGuestName(initialBooking.guest_name);
        setGuestPhone(initialBooking.guest_phone_e164.replace(/^\+91/, ""));
        setTariff(String(initialBooking.quoted_tariff));
        setAdvancePaid(String(initialBooking.advance_paid));
        setAdvanceMode(initialBooking.advance_paid > 0 ? "upi" : "unpaid");
        setNights(computeStayNights(addDaysToIstDate(0), initialBooking.planned_checkout_date));
        setRegCheckinLocal(win.checkinLocal);
        setRegCheckoutLocal(win.checkoutLocal);
        setSelectedBookingId(initialBooking.id);
        setVacantTab("checkin");
      } else {
        setTariff((prev) => (prev ? prev : String(floor || 2000)));
        setSelectedBookingId(null);
      }
    } catch (err) {
      setServerError(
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
    const win = getDefaultStaffCheckinWindow(initialBooking?.planned_checkout_date);
    setNotice(null);
    setServerError(null);
    setWelcomeWaUrl(null);
    setCheckoutReceipt(null);
    setOccTab("orders");
    setTargetRoomId(null);
    setAmendReason("");
    setReturnCodeInput("");
    setCheckinStep("form");
    setSubmissionId(makeSubmissionUuid());
    setCheckinErrors({});
    setBookingErrors({});
    setAmendErrors({});
    setRegFatherName("");
    setRegNationality("Indian");
    setMenCount(1);
    setWomenCount(0);
    setBoysCount(0);
    setGirlsCount(0);
    setDtPicker(null);
    setPhotoPromptSide(null);
    setCoPhotoPrompt(null);
    setDirectCoGuests([]);
    directCoSigRefs.current = {};
    directCoCounter.current = 0;
    setDirectStaffNote("");
    setExtraRooms([]);
    setShowAddExtraRoom(false);
    setRegAddress("");
    setRegCheckinLocal(win.checkinLocal);
    setRegCheckoutLocal(win.checkoutLocal);
    setRegComingFrom("");
    setRegGoingTo("");
    setRegVehicle("");
    setRegNoVehicle(false);
    setRegIdType("aadhaar");
    setRegIdFrontPath(null);
    setRegIdBackPath(null);
    setIdFrontPreviewUri(null);
    setIdBackPreviewUri(null);
    setSigStrokes([]);
    setSigDirty(true);
    setRegSignaturePath(null);
    setSigPreviewUri(null);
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
  const isBelowFloor =
    activeSeasonFloor > 0 && parsedTariff > 0 && parsedTariff < activeSeasonFloor;

  const vacantTargets = allRooms.filter(
    (r) => r.id !== roomId && (r.status === "vacant" || r.status === "cleaning"),
  );

  const roomLabel = detail?.room.label ?? roomFallbackLabel ?? "ROOM";
  const isOccupied = Boolean(detail?.active_stay) || detail?.room.status === "occupied";

  const handleUploadStaffKyc = async (
    side: "front" | "back",
    picked: PickedPhotoAsset,
  ) => {
    if (!hotelId) return;
    setServerError(null);
    setUploadingKyc(side);
    try {
      const blob = picked.blob ?? (await (await fetch(picked.uri)).blob());
      const mime = picked.mimeType || blob.type || "image/jpeg";
      const ext = mime === "image/png" ? "png" : mime === "webp" ? "webp" : "jpg";
      const objectPath = `${hotelId}/${submissionId}/id-${side}.${ext}`;
      const { error: upErr } = await supabase.storage
        .from("guest-kyc")
        .upload(objectPath, blob, { contentType: mime, upsert: true });
      if (upErr) throw new Error(upErr.message);
      if (side === "front") {
        setRegIdFrontPath(objectPath);
        setIdFrontPreviewUri(picked.uri);
        clearCheckinError("idFrontPath");
      } else {
        setRegIdBackPath(objectPath);
        setIdBackPreviewUri(picked.uri);
        clearCheckinError("idBackPath");
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Could not upload ID photo.";
      if (side === "front") {
        setCheckinErrors((p) => ({ ...p, idFrontPath: msg }));
      } else {
        setCheckinErrors((p) => ({ ...p, idBackPath: msg }));
      }
    } finally {
      setUploadingKyc(null);
    }
  };

  const handleAddDirectCoGuest = () => {
    if (directCoGuests.length >= 10) return;
    directCoCounter.current += 1;
    const localId = `g${directCoCounter.current}`;
    setDirectCoGuests((prev) => [
      ...prev,
      {
        localId,
        fullName: "",
        idType: "aadhaar",
        idFrontPath: null,
        idBackPath: null,
        idFrontPreview: null,
        idBackPreview: null,
        signaturePath: null,
        sigPreviewUri: null,
        sigStrokes: [],
        sigDirty: false,
      },
    ]);
  };

  const handleRemoveDirectCoGuest = (localId: string) => {
    setDirectCoGuests((prev) => prev.filter((g) => g.localId !== localId));
    delete directCoSigRefs.current[localId];
  };

  const updateDirectCoGuest = (localId: string, patch: Partial<DirectCoGuestDraft>) => {
    setDirectCoGuests((prev) =>
      prev.map((g) => (g.localId === localId ? { ...g, ...patch } : g)),
    );
  };

  const handleUploadCoGuestKyc = async (
    localId: string,
    side: "front" | "back",
    picked: PickedPhotoAsset,
  ) => {
    if (!hotelId) return;
    setServerError(null);
    setUploadingCoKyc(true);
    try {
      const blob = picked.blob ?? (await (await fetch(picked.uri)).blob());
      const mime = picked.mimeType || blob.type || "image/jpeg";
      const ext = mime === "image/png" ? "png" : mime === "webp" ? "webp" : "jpg";
      const ts = Date.now().toString(36);
      const objectPath = `${hotelId}/${submissionId}/id-${side}-${localId}${ts}.${ext}`;
      const { error: upErr } = await supabase.storage
        .from("guest-kyc")
        .upload(objectPath, blob, { contentType: mime, upsert: true });
      if (upErr) throw new Error(upErr.message);
      updateDirectCoGuest(
        localId,
        side === "front"
          ? { idFrontPath: objectPath, idFrontPreview: picked.uri }
          : { idBackPath: objectPath, idBackPreview: picked.uri },
      );
    } catch (err) {
      setServerError(err instanceof Error ? err.message : "Could not upload co-guest ID photo.");
    } finally {
      setUploadingCoKyc(false);
    }
  };

  const handleProceedToReview = async () => {
    if (!hotelId || !roomId) return;
    setServerError(null);

    const validation = validateStaffCheckinDraft(
      {
        guestName,
        fatherName: regFatherName,
        guestPhone,
        nationality: regNationality,
        menCount,
        womenCount,
        boysCount,
        girlsCount,
        guestAddress: regAddress,
        checkinDatetimeLocal: regCheckinLocal,
        checkoutDatetimeLocal: regCheckoutLocal,
        comingFrom: regComingFrom,
        goingTo: regGoingTo,
        vehicleNumber: regVehicle,
        noVehicle: regNoVehicle,
        idType: regIdType,
        idFrontPath: regIdFrontPath,
        idBackPath: regIdBackPath,
        hasSignature: sigStrokes.length > 0,
        tariff,
        advancePaid,
      },
      resolveValidationMsg,
    );

    setCheckinErrors(validation.fieldErrors);

    if (!validation.ok) {
      if (validation.firstErrorField) {
        const parentRowMap: Partial<Record<StaffCheckinFieldKey, string>> = {
          checkinDatetimeLocal: "datesRow",
          checkoutDatetimeLocal: "datesRow",
          comingFrom: "routeRow",
          goingTo: "routeRow",
          idFrontPath: "idPhotosRow",
          idBackPath: "idPhotosRow",
          tariff: "tariffRow",
        };
        scrollToField(validation.firstErrorField, parentRowMap[validation.firstErrorField]);
      }
      return;
    }

    setPreparingReview(true);
    try {
      // Upload signature PNG if newly drawn / changed
      if (sigDirty || !regSignaturePath) {
        const exported = await sigPadRef.current?.exportSignature();
        if (!exported) {
          setCheckinErrors({ signature: resolveValidationMsg("errSignature") });
          scrollToField("signature");
          return;
        }
        const sigPath = `${hotelId}/${submissionId}/signature.png`;
        const uploadPayload = exported.blob ?? exported.bytes;
        const { error: upErr } = await supabase.storage
          .from("guest-kyc")
          .upload(sigPath, uploadPayload, {
            contentType: "image/png",
            upsert: true,
          });
        if (upErr) {
          setServerError(`Signature upload failed: ${upErr.message}`);
          return;
        }
        setRegSignaturePath(sigPath);
        setSigPreviewUri(exported.dataUri);
        setSigDirty(false);
      }

      // Validate & upload any additional co-guest signatures
      for (let i = 0; i < directCoGuests.length; i += 1) {
        const g = directCoGuests[i];
        if (!g || !g.fullName.trim()) {
          setServerError(`Enter full name for Guest #${i + 2}.`);
          return;
        }
      }

      if (directCoGuests.length > 0) {
        const updatedCoGuests = [...directCoGuests];
        for (let i = 0; i < updatedCoGuests.length; i += 1) {
          const g = updatedCoGuests[i];
          if (!g) continue;
          if ((g.sigDirty || !g.signaturePath) && g.sigStrokes.length > 0) {
            const exported = await directCoSigRefs.current[g.localId]?.exportSignature();
            if (exported) {
              const ts = Date.now().toString(36);
              const sigPath = `${hotelId}/${submissionId}/signature-${g.localId}${ts}.png`;
              const { error: upErr } = await supabase.storage
                .from("guest-kyc")
                .upload(sigPath, exported.blob ?? exported.bytes, {
                  contentType: "image/png",
                  upsert: true,
                });
              if (upErr) {
                setServerError(`Guest #${i + 2} signature upload failed: ${upErr.message}`);
                return;
              }
              updatedCoGuests[i] = {
                ...g,
                signaturePath: sigPath,
                sigPreviewUri: exported.dataUri,
                sigDirty: false,
              };
            }
          }
        }
        setDirectCoGuests(updatedCoGuests);
      }

      setCheckinStep("review");
      scrollRef.current?.scrollTo({ y: 0, animated: true });
    } catch (err) {
      setServerError(
        err instanceof Error ? err.message : "Could not prepare check-in review.",
      );
    } finally {
      setPreparingReview(false);
    }
  };

  const handleConfirmCheckIn = async () => {
    if (!hotelId || !roomId) return;
    setServerError(null);
    setNotice(null);

    const validation = validateStaffCheckinDraft(
      {
        guestName,
        fatherName: regFatherName,
        guestPhone,
        nationality: regNationality,
        menCount,
        womenCount,
        boysCount,
        girlsCount,
        guestAddress: regAddress,
        checkinDatetimeLocal: regCheckinLocal,
        checkoutDatetimeLocal: regCheckoutLocal,
        comingFrom: regComingFrom,
        goingTo: regGoingTo,
        vehicleNumber: regVehicle,
        noVehicle: regNoVehicle,
        idType: regIdType,
        idFrontPath: regIdFrontPath,
        idBackPath: regIdBackPath,
        hasSignature: sigStrokes.length > 0,
        tariff,
        advancePaid,
      },
      resolveValidationMsg,
    );

    if (
      !validation.ok ||
      !validation.normalizedPhoneE164 ||
      !validation.checkinIso ||
      !validation.checkoutIso ||
      !validation.plannedCheckoutDate
    ) {
      setCheckinStep("form");
      setCheckinErrors(validation.fieldErrors);
      if (validation.firstErrorField) {
        scrollToField(validation.firstErrorField);
      }
      return;
    }

    const phoneE164 = validation.normalizedPhoneE164;
    const cleanName = guestName.trim();
    const advNum = Math.max(0, validation.parsedAdvance);
    const tariffNum = Math.max(0, validation.parsedTariff);
    const mode: PaymentMode =
      advNum > 0 && advanceMode === "unpaid" ? "cash" : advanceMode;
    const checkoutDate = validation.plannedCheckoutDate;

    const registerData: Record<string, unknown> = {
      father_name: regFatherName.trim(),
      nationality: regNationality.trim(),
      guest_address: regAddress.trim(),
      checkin_datetime: validation.checkinIso,
      checkout_datetime: validation.checkoutIso,
      coming_from: regComingFrom.trim(),
      going_to: regGoingTo.trim(),
      id_type: regIdType,
      id_front_path: regIdFrontPath,
      men_count: menCount,
      women_count: womenCount,
      boys_count: boysCount,
      girls_count: girlsCount,
      ...(regIdBackPath ? { id_back_path: regIdBackPath } : {}),
      ...(regNoVehicle
        ? {}
        : { vehicle_number: regVehicle.trim().toUpperCase() }),
      ...(regSignaturePath ? { signature_path: regSignaturePath } : {}),
    };

    setSubmitting(true);
    try {
      const outcome = await executeOrQueue({
        type: "create_checkin",
        payload: {
          hotel_id: hotelId,
          room_id: roomId,
          guest_name: cleanName,
          guest_phone_e164: phoneE164,
          nightly_tariff: tariffNum,
          planned_checkout_date: checkoutDate,
          source: selectedBookingId ? "booking" : "walk_in",
          guest_count: Math.max(1, totalGuests),
          advance_paid: advNum,
          advance_payment_mode: mode,
          ...(selectedBookingId ? { booking_id: selectedBookingId } : {}),
          ...(returnCodeInput.trim()
            ? { return_code: returnCodeInput.trim().toUpperCase() }
            : {}),
          register_data: registerData,
          additional_guests: directCoGuests.map((g) => ({
            full_name: g.fullName.trim(),
            id_type: g.idType,
            id_front_path: g.idFrontPath,
            id_back_path: g.idBackPath,
            signature_path: g.signaturePath,
          })),
        },
        onlineRun: async (mutationUuid, clientRecordedAt) => {
          const { data, error: rpcErr } = await supabase.rpc("create_checkin", {
            p_hotel_id: hotelId,
            p_room_id: roomId,
            p_guest_name: cleanName,
            p_guest_phone_e164: phoneE164,
            p_nightly_tariff: tariffNum,
            p_planned_checkout_date: checkoutDate,
            p_source: selectedBookingId ? "booking" : "walk_in",
            p_guest_count: Math.max(1, totalGuests),
            p_advance_paid: advNum,
            p_advance_payment_mode: mode,
            p_booking_id: selectedBookingId ?? undefined,
            p_return_code: returnCodeInput.trim()
              ? returnCodeInput.trim().toUpperCase()
              : undefined,
            p_client_recorded_at: clientRecordedAt,
            p_mutation_uuid: mutationUuid,
            p_register_data: registerData as Json,
            p_extra_rooms: extraRooms.map((er) => ({
              room_id: er.room_id,
              nightly_tariff: Number.parseFloat(er.tariff) || tariffNum,
            })) as unknown as Json,
            p_staff_note: directStaffNote.trim() || undefined,
            p_additional_guests: directCoGuests.map((g) => ({
              full_name: g.fullName.trim(),
              id_type: g.idType,
              id_front_path: g.idFrontPath,
              id_back_path: g.idBackPath,
              signature_path: g.signaturePath,
            })) as unknown as Json,
          });
          if (rpcErr) throw new Error(rpcErr.message);
          return data;
        },
      });

      const syncedResult =
        outcome.mode === "synced" && outcome.data && typeof outcome.data === "object"
          ? (outcome.data as { stay_session_token?: string | null })
          : null;
      const roomShareUrl = syncedResult?.stay_session_token
        ? buildStaySessionShareUrl(syncedResult.stay_session_token)
        : detail?.room.short_code
          ? buildRoomShareUrl(detail.room.short_code)
          : null;

      const waUrl = buildWelcomeWhatsAppUrl({
        phoneE164,
        hotelName: detail?.hotel_meta.name ?? "Our Hotel",
        roomLabel,
        guestName: cleanName,
        wifiSsid: detail?.hotel_meta.wifi_ssid,
        roomUrl: roomShareUrl,
        tariff: tariffNum,
        advancePaid: advNum,
      });
      setWelcomeWaUrl(waUrl);
      setCheckinStep("form");
      setNotice(
        outcome.mode === "queued"
          ? `Offline — Check-in queued for Room ${roomLabel}. Will sync automatically.`
          : `Checked in ${cleanName} to Room ${roomLabel}.`,
      );
      await onMutated();
      if (outcome.mode === "synced") {
        await loadDetail();
      }
      scrollRef.current?.scrollTo({ y: 0, animated: true });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Check-in failed.";
      if (msg.includes("RETURN_CODE")) {
        setCheckinStep("form");
        setCheckinErrors((p) => ({
          ...p,
          returnCode: t("drawer.errReturnCode"),
        }));
        setTimeout(() => scrollToField("returnCode"), 120);
      } else {
        setServerError(msg);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleCreateRoomBooking = async () => {
    if (!hotelId || !roomId) return;
    setServerError(null);
    setNotice(null);

    const validation = validateStaffBookingDraft(
      {
        guestName,
        guestPhone,
        bookingArrivalDate,
        tariff,
        advancePaid,
      },
      resolveValidationMsg,
    );
    setBookingErrors(validation.fieldErrors);

    if (!validation.ok || !validation.normalizedPhoneE164) {
      if (validation.firstErrorField) {
        const parentRowMap: Partial<Record<StaffBookingFieldKey, string>> = {
          bookingArrivalDate: "bookingArrivalRow",
          tariff: "bookingTariffRow",
        };
        scrollToField(validation.firstErrorField, parentRowMap[validation.firstErrorField]);
      }
      return;
    }

    const cleanName = guestName.trim();
    const phoneE164 = validation.normalizedPhoneE164;
    const advNum = Math.max(0, validation.parsedAdvance);
    const tariffNum = Math.max(0, validation.parsedTariff);
    const mode: PaymentMode =
      advNum > 0 && advanceMode === "unpaid" ? "upi" : advanceMode;
    const checkoutDate = addDaysToIstDate(
      nights,
      new Date(`${bookingArrivalDate}T00:00:00Z`),
    );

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
          quoted_tariff: tariffNum,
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
            p_quoted_tariff: tariffNum,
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
      setGuestName("");
      setGuestPhone("");
      setAdvancePaid("0");
      setAdvanceMode("unpaid");
      setNights(1);
      await onMutated();
      if (outcome.mode === "synced") await loadDetail();
    } catch (err) {
      setServerError(err instanceof Error ? err.message : "Could not save booking.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleSetRoomStatus = async (status: "vacant" | "cleaning" | "maintenance") => {
    if (!hotelId || !roomId) return;
    setServerError(null);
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
      setServerError(err instanceof Error ? err.message : "Status update failed.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleMarkOrderDelivered = async (orderId: string) => {
    if (!hotelId) return;
    setServerError(null);
    const { error: rpcErr } = await supabase.rpc("update_order_status", {
      p_hotel_id: hotelId,
      p_order_id: orderId,
      p_new_status: "delivered",
    });
    if (rpcErr) {
      setServerError(rpcErr.message);
      return;
    }
    setNotice("Order marked DELIVERED.");
    await onMutated();
    await loadDetail();
  };

  const handleShiftRoom = async () => {
    if (!hotelId || !detail?.active_stay || !targetRoomId) {
      setServerError("Pick a vacant room to shift into.");
      return;
    }
    setSubmitting(true);
    setServerError(null);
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
      setServerError(err instanceof Error ? err.message : "Room shift failed.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleAmendFinancials = async () => {
    if (!hotelId || !detail?.active_stay) return;
    setServerError(null);
    const checkinDatePart =
      extractLocalDatePart(detail.active_stay.checked_in_at) ??
      addDaysToIstDate(0);

    const validation = validateAmendStayDraft(
      {
        checkinDate: checkinDatePart,
        amendCheckoutDate,
        amendTariff,
        amendAdvance,
        amendReason,
      },
      resolveValidationMsg,
    );
    setAmendErrors(validation.fieldErrors);

    if (!validation.ok) {
      if (validation.firstErrorField) {
        scrollToField(validation.firstErrorField);
      }
      return;
    }

    setSubmitting(true);
    try {
      const nextTariff = Math.max(0, validation.parsedTariff);
      const nextAdv = Math.max(0, validation.parsedAdvance);
      const nextCheckout = amendCheckoutDate.trim();
      const outcome = await executeOrQueue({
        type: "amend_stay_financials",
        payload: {
          hotel_id: hotelId,
          stay_id: detail.active_stay.id,
          new_nightly_tariff: nextTariff,
          new_advance_paid: nextAdv,
          new_planned_checkout_date: nextCheckout,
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
              p_new_planned_checkout_date: nextCheckout,
            },
          );
          if (rpcErr) throw new Error(rpcErr.message);
          return data;
        },
      });
      setNotice(
        outcome.mode === "queued"
          ? "Offline — Stay amendment queued."
          : "Stay rate / advance / checkout updated (logged).",
      );
      setAmendReason("");
      setAmendErrors({});
      await onMutated();
      if (outcome.mode === "synced") await loadDetail();
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Amendment failed.";
      if (msg.includes("INVALID_CHECKOUT_DATE")) {
        setAmendErrors((p) => ({
          ...p,
          amendCheckoutDate: resolveValidationMsg("errAmendCheckoutBefore"),
        }));
        scrollToField("amendCheckoutDate");
      } else {
        setServerError(msg);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleCheckout = async (scope: "single" | "group" = "single") => {
    if (!hotelId || !detail?.active_stay) return;
    const stay = detail.active_stay;
    const rawAdj = Math.max(0, Number.parseFloat(adjAmount) || 0);
    const signedAdj =
      adjMode === "discount" ? -rawAdj : adjMode === "extra" ? rawAdj : 0;
    if (signedAdj !== 0 && adjReason.trim().length < 3) {
      setServerError(t("m6.adjReasonErr"));
      return;
    }

    const stayNights = computeStayNights(stay.checked_in_at, stay.planned_checkout_date);
    const ordersTotal = detail.room_orders
      .filter((o) => o.status !== "cancelled")
      .reduce((sum, o) => sum + o.total_amount, 0);
    const balanceDue = Math.max(
      0,
      (scope === "group" && detail.group_billing_summary
        ? detail.group_billing_summary.estimated_group_balance_due
        : stay.nightly_tariff * stayNights + ordersTotal - stay.advance_paid) +
        signedAdj,
    );

    setSubmitting(true);
    setServerError(null);
    try {
      const outcome = await executeOrQueue<{
        return_code?: string;
        checked_out_room_labels?: string[];
      }>({
        type: "checkout_stay",
        payload: {
          hotel_id: hotelId,
          stay_id: stay.id,
          next_room_status: nextRoomStatus,
          checkout_scope: scope,
          group_settlement_mode: scope === "group" ? "in_group" : singleSettlementMode,
          bill_adjustment_amount: signedAdj,
          bill_adjustment_reason: signedAdj !== 0 ? adjReason.trim() : null,
        },
        onlineRun: async (mutationUuid, clientRecordedAt) => {
          const { data, error: rpcErr } = await supabase.rpc("checkout_stay", {
            p_hotel_id: hotelId,
            p_stay_id: stay.id,
            p_next_room_status: nextRoomStatus,
            p_client_recorded_at: clientRecordedAt,
            p_mutation_uuid: mutationUuid,
            p_checkout_scope: scope,
            p_group_settlement_mode: scope === "group" ? "in_group" : singleSettlementMode,
            p_bill_adjustment_amount: signedAdj,
            p_bill_adjustment_reason: signedAdj !== 0 ? adjReason.trim() : undefined,
          });
          if (rpcErr) throw new Error(rpcErr.message);
          return data as unknown as {
            return_code?: string;
            checked_out_room_labels?: string[];
          };
        },
      });

      const checkedLabels =
        outcome.mode === "synced" && outcome.data?.checked_out_room_labels?.length
          ? outcome.data.checked_out_room_labels.join(", ")
          : roomLabel;

      if (outcome.mode === "synced" && outcome.data?.return_code) {
        const waUrl = buildCheckoutReturnCodeWhatsAppUrl({
          phoneE164: stay.guest_phone_e164,
          hotelName: detail.hotel_meta.name,
          roomLabel: checkedLabels,
          guestName: stay.guest_name,
          returnCode: outcome.data.return_code,
          balanceDue,
        });
        setCheckoutReceipt({ returnCode: outcome.data.return_code, waUrl });
        setNotice(`Checked out Room ${checkedLabels}. Return Code ready below.`);
        setAdjMode("none");
        setAdjAmount("");
        setAdjReason("");
      } else {
        setNotice(`Offline — Checkout queued for Room ${roomLabel}.`);
      }
      await onMutated();
    } catch (err) {
      setServerError(err instanceof Error ? err.message : "Checkout failed.");
    } finally {
      setSubmitting(false);
    }
  };

  const stay = detail?.active_stay ?? null;
  const stayCheckinDatePart = stay
    ? (extractLocalDatePart(stay.checked_in_at) ?? addDaysToIstDate(0))
    : addDaysToIstDate(0);
  const stayNights = stay
    ? computeStayNights(stay.checked_in_at, stay.planned_checkout_date)
    : 1;
  const ordersTotal = (detail?.room_orders ?? [])
    .filter((o) => o.status !== "cancelled")
    .reduce((sum, o) => sum + o.total_amount, 0);
  const balanceDue = stay
    ? Math.max(0, stay.nightly_tariff * stayNights + ordersTotal - stay.advance_paid)
    : 0;

  const amendNightsPreview =
    stay && /^\d{4}-\d{2}-\d{2}$/.test(amendCheckoutDate)
      ? computeStayNights(stay.checked_in_at, amendCheckoutDate)
      : stayNights;
  const amendBalancePreview = Math.max(
    0,
    (Number.parseFloat(amendTariff) || 0) * amendNightsPreview +
      ordersTotal -
      (Number.parseFloat(amendAdvance) || 0),
  );

  const reviewNights = computeStayNights(regCheckinLocal, regCheckoutLocal.slice(0, 10));
  const reviewTariff = Math.max(0, Number.parseFloat(tariff) || 0);
  const reviewAdvance = Math.max(0, Number.parseFloat(advancePaid) || 0);
  const reviewBalance = Math.max(0, reviewTariff * reviewNights - reviewAdvance);

  const renderCheckinDtInput = (
    field: "checkinDatetimeLocal" | "checkoutDatetimeLocal",
    label: string,
    value: string,
  ) => {
    const errText = checkinErrors[field];
    const kind = field === "checkinDatetimeLocal" ? "checkin" : "checkout";
    const minDate =
      kind === "checkout" ? (extractLocalDatePart(regCheckinLocal) ?? undefined) : undefined;
    return (
      <View style={styles.colField}>
        <Text style={[styles.label, errText && styles.labelError]}>{label}</Text>
        <Pressable
          onPress={() => {
            setDtPicker({
              kind,
              mode: "datetime",
              title: label.replace(/\s*\*$/, ""),
              value,
              minDate,
            });
          }}
          style={[
            styles.dtPickerBtn,
            errText && styles.inputError,
          ]}
        >
          <CalendarDays size={13} color={errText ? "#DC2626" : SARAI_COLORS.inkPrimary} />
          <Text
            style={[
              styles.dtPickerBtnText,
              errText && { color: "#DC2626" },
            ]}
            numberOfLines={1}
          >
            {formatDtButtonLabel(value)}
          </Text>
        </Pressable>
        {errText ? <Text style={styles.fieldErrText}>{errText}</Text> : null}
      </View>
    );
  };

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

        <ScrollView
          ref={scrollRef}
          style={styles.body}
          contentContainerStyle={{ padding: 16, paddingBottom: 40 }}
          keyboardShouldPersistTaps="handled"
        >
          {loading ? (
            <ActivityIndicator color={SARAI_COLORS.inkPrimary} style={{ marginVertical: 20 }} />
          ) : null}

          {notice ? (
            <View style={styles.noticeBox}>
              <Text style={styles.noticeText}>{notice}</Text>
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
                  staySessionToken={stay.stay_session_token ?? null}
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
                  {detail?.group_billing_summary
                    ? ` · ${t("m6.groupBadge", { count: detail.group_billing_summary.total_rooms_count })}`
                    : ""}
                  {(stay.additional_guests?.length ?? 0) > 0
                    ? ` · ${t("m6.coGuestCount", { count: stay.additional_guests.length })}`
                    : ""}
                </Text>
                {stay.staff_note ? (
                  <View
                    style={{
                      marginTop: 8,
                      borderWidth: 1,
                      borderColor: "#FDE68A",
                      backgroundColor: "#FFFBEB",
                      padding: 8,
                    }}
                  >
                    <Text style={{ fontFamily: "JetBrainsMono_700Bold", fontSize: 8.5, color: "#92400E" }}>
                      {t("m6.staffNoteLabel")}
                    </Text>
                    <Text style={{ fontFamily: "PlusJakartaSans_500Medium", fontSize: 12, color: SARAI_COLORS.inkPrimary, marginTop: 2 }}>
                      {stay.staff_note}
                    </Text>
                  </View>
                ) : null}
                <Pressable
                  onPress={() => setEditRecordOpen(true)}
                  style={{
                    marginTop: 8,
                    borderWidth: 1,
                    borderColor: SARAI_COLORS.canvasDark,
                    backgroundColor: "#FFFFFF",
                    paddingVertical: 8,
                    alignItems: "center",
                  }}
                >
                  <Text style={{ fontFamily: "JetBrainsMono_700Bold", fontSize: 9.5, color: SARAI_COLORS.inkPrimary }}>
                    {t("m6.editRecordBtn")}
                  </Text>
                </Pressable>
                {(detail?.available_rooms?.length ?? 0) > 0 ? (
                  <Pressable
                    onPress={() => setAddRoomModalOpen(true)}
                    style={{
                      marginTop: 6,
                      borderWidth: 1,
                      borderColor: SARAI_COLORS.canvasDark,
                      backgroundColor: SARAI_COLORS.canvasDark,
                      paddingVertical: 8,
                      alignItems: "center",
                    }}
                  >
                    <Text style={{ fontFamily: "JetBrainsMono_700Bold", fontSize: 9.5, color: "#FFFFFF" }}>
                      {t("m6.addRoomToGroupBtn")}
                    </Text>
                  </Pressable>
                ) : null}
              </View>

              <View style={styles.tabRow}>
                {(["orders", "book", "shift", "amend", "checkout"] as const).map((tabId) => (
                  <Pressable
                    key={tabId}
                    onPress={() => {
                      setOccTab(tabId);
                      setServerError(null);
                      if (tabId === "book" && stay) {
                        const todayIst = addDaysToIstDate(0);
                        const minArrival =
                          stay.planned_checkout_date >= todayIst
                            ? stay.planned_checkout_date
                            : addDaysToIstDate(1);
                        setBookingArrivalDate(minArrival);
                        setBookingArrivalTime("14:00");
                        setNights(1);
                        setGuestName("");
                        setGuestPhone("");
                        setAdvancePaid("0");
                        setAdvanceMode("unpaid");
                        setTariff(
                          String(activeSeasonFloor || stay.nightly_tariff || 2000),
                        );
                        setBookingErrors({});
                      }
                    }}
                    style={[styles.tabPill, occTab === tabId && styles.tabPillActive]}
                  >
                    <Text
                      numberOfLines={1}
                      style={[
                        styles.tabPillText,
                        occTab === tabId && styles.tabPillTextActive,
                      ]}
                    >
                      {tabId === "book" ? t("drawer.tabBook") : tabId.toUpperCase()}
                    </Text>
                  </Pressable>
                ))}
              </View>

              {occTab === "book" ? (
                <View style={styles.sectionBox}>
                  <View
                    style={{
                      borderWidth: 1,
                      borderColor: "#FDE68A",
                      backgroundColor: "#FFFBEB",
                      padding: 10,
                      marginBottom: 8,
                    }}
                  >
                    <Text
                      style={{
                        fontFamily: "JetBrainsMono_700Bold",
                        fontSize: 9,
                        letterSpacing: 1,
                        color: "#92400E",
                        marginBottom: 2,
                      }}
                    >
                      {t("drawer.futureBookingEyebrow", { room: roomLabel })}
                    </Text>
                    <Text
                      style={{
                        fontFamily: "PlusJakartaSans_500Medium",
                        fontSize: 11.5,
                        color: SARAI_COLORS.inkPrimary,
                      }}
                    >
                      {t("drawer.futureBookingHint", {
                        room: roomLabel,
                        date: stay.planned_checkout_date,
                      })}
                    </Text>
                  </View>

                  {(() => {
                    const roomBookings = (detail?.upcoming_bookings ?? []).filter(
                      (b) => b.room_id === roomId,
                    );
                    if (roomBookings.length === 0) return null;
                    return (
                      <View style={{ marginBottom: 10, gap: 6 }}>
                        <Text style={styles.label}>
                          {t("drawer.upcomingOnRoom", {
                            room: roomLabel,
                            count: roomBookings.length,
                          })}
                        </Text>
                        {roomBookings.map((b) => (
                          <View
                            key={b.id}
                            style={{
                              borderWidth: 1,
                              borderColor: SARAI_COLORS.dividerLight,
                              backgroundColor: "#FAFAFA",
                              padding: 9,
                              flexDirection: "row",
                              justifyContent: "space-between",
                              alignItems: "center",
                            }}
                          >
                            <View style={{ flex: 1 }}>
                              <Text
                                style={{
                                  fontFamily: "PlusJakartaSans_700Bold",
                                  fontSize: 12,
                                  color: SARAI_COLORS.inkPrimary,
                                }}
                              >
                                {b.guest_name}
                              </Text>
                              <Text
                                style={{
                                  fontFamily: "JetBrainsMono_500Medium",
                                  fontSize: 10,
                                  color: SARAI_COLORS.inkSecondary,
                                }}
                              >
                                {b.check_in_date} → {b.planned_checkout_date}
                              </Text>
                            </View>
                            <Text
                              style={{
                                fontFamily: "JetBrainsMono_700Bold",
                                fontSize: 10.5,
                                color: SARAI_COLORS.inkPrimary,
                              }}
                            >
                              ₹{b.quoted_tariff} · Adv ₹{b.advance_paid}
                            </Text>
                          </View>
                        ))}
                      </View>
                    );
                  })()}

                  <Text
                    style={[
                      styles.label,
                      bookingErrors.guestName && styles.labelError,
                    ]}
                  >
                    {t("drawer.guestName")}
                  </Text>
                  <TextInput
                    style={[
                      styles.input,
                      bookingErrors.guestName && styles.inputError,
                    ]}
                    value={guestName}
                    onChangeText={(v) => {
                      setGuestName(v);
                      clearBookingError("guestName");
                    }}
                    placeholder="Full name"
                    placeholderTextColor="#A1A1AA"
                  />
                  {bookingErrors.guestName ? (
                    <Text style={styles.fieldErrText}>{bookingErrors.guestName}</Text>
                  ) : null}

                  <Text
                    style={[
                      styles.label,
                      bookingErrors.guestPhone && styles.labelError,
                    ]}
                  >
                    {t("drawer.phone")}
                  </Text>
                  <TextInput
                    style={[
                      styles.input,
                      bookingErrors.guestPhone && styles.inputError,
                    ]}
                    value={guestPhone}
                    onChangeText={(v) => {
                      setGuestPhone(v.replace(/[^0-9]/g, "").slice(0, 10));
                      clearBookingError("guestPhone");
                    }}
                    placeholder="9876543210"
                    placeholderTextColor="#A1A1AA"
                    keyboardType="phone-pad"
                    maxLength={10}
                  />
                  {bookingErrors.guestPhone ? (
                    <Text style={styles.fieldErrText}>{bookingErrors.guestPhone}</Text>
                  ) : null}

                  <View style={styles.twoCol}>
                    <View style={styles.colField}>
                      <Text
                        style={[
                          styles.label,
                          bookingErrors.bookingArrivalDate && styles.labelError,
                        ]}
                      >
                        ARRIVAL DATE
                      </Text>
                      <Pressable
                        onPress={() =>
                          setDtPicker({
                            kind: "bookingArrival",
                            mode: "date",
                            title: "ARRIVAL DATE",
                            value: bookingArrivalDate || stay.planned_checkout_date,
                            minDate:
                              stay.planned_checkout_date >= addDaysToIstDate(0)
                                ? stay.planned_checkout_date
                                : addDaysToIstDate(0),
                          })
                        }
                        style={[
                          styles.dtPickerBtn,
                          bookingErrors.bookingArrivalDate && styles.inputError,
                        ]}
                      >
                        <CalendarDays
                          size={13}
                          color={
                            bookingErrors.bookingArrivalDate
                              ? "#DC2626"
                              : SARAI_COLORS.inkPrimary
                          }
                        />
                        <Text
                          style={[
                            styles.dtPickerBtnText,
                            bookingErrors.bookingArrivalDate && { color: "#DC2626" },
                          ]}
                        >
                          {bookingArrivalDate || stay.planned_checkout_date}
                        </Text>
                      </Pressable>
                      {bookingErrors.bookingArrivalDate ? (
                        <Text style={styles.fieldErrText}>
                          {bookingErrors.bookingArrivalDate}
                        </Text>
                      ) : null}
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

                  <View style={styles.twoCol}>
                    <View style={styles.colField}>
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
                    <View style={styles.colField}>
                      <Text
                        style={[
                          styles.label,
                          bookingErrors.tariff && styles.labelError,
                        ]}
                      >
                        {t("drawer.tariff")}
                      </Text>
                      <TextInput
                        style={[
                          styles.input,
                          bookingErrors.tariff && styles.inputError,
                        ]}
                        value={tariff}
                        onChangeText={(v) => {
                          setTariff(v);
                          clearBookingError("tariff");
                        }}
                        keyboardType="numeric"
                        placeholder="2000"
                      />
                      {bookingErrors.tariff ? (
                        <Text style={styles.fieldErrText}>{bookingErrors.tariff}</Text>
                      ) : null}
                    </View>
                  </View>

                  <Text style={styles.label}>{t("drawer.advance")}</Text>
                  <TextInput
                    style={styles.input}
                    value={advancePaid}
                    onChangeText={setAdvancePaid}
                    keyboardType="numeric"
                    placeholder="0"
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

                  {serverError ? (
                    <View style={[styles.errorBox, { marginTop: 10 }]}>
                      <Text style={styles.errorText}>{serverError}</Text>
                    </View>
                  ) : null}

                  <Pressable
                    disabled={submitting}
                    onPress={() => void handleCreateRoomBooking()}
                    style={[styles.primaryBtn, submitting && { opacity: 0.6 }]}
                  >
                    {submitting ? (
                      <ActivityIndicator color="#FFFFFF" />
                    ) : (
                      <Text style={styles.primaryBtnText}>
                        {t("drawer.saveBookingBtn", { room: roomLabel })}
                      </Text>
                    )}
                  </Pressable>
                </View>
              ) : null}

              {occTab === "orders" ? (
                <View style={{ gap: 8 }}>
                  {detail?.active_stay ? (
                    <Pressable
                      onPress={() => setManualOrderOpen(true)}
                      style={[
                        styles.deliverBtn,
                        {
                          backgroundColor: SARAI_COLORS.canvasDark,
                          marginTop: 0,
                          marginBottom: 4,
                        },
                      ]}
                    >
                      <Text style={styles.deliverBtnText}>{t("manual.openBtn")}</Text>
                    </Pressable>
                  ) : null}
                  {(detail?.room_orders ?? []).length === 0 ? (
                    <Text style={styles.muted}>No orders placed for this stay yet.</Text>
                  ) : (
                    (detail?.room_orders ?? []).map((ord) => (
                      <View
                        key={ord.id}
                        style={[
                          styles.orderCard,
                          ord.contest_status === "contested" && {
                            borderColor: SARAI_COLORS.crimsonBg,
                            borderWidth: 1.5,
                          },
                        ]}
                      >
                        <View style={styles.orderTop}>
                          <Text style={styles.orderDept}>
                            {ord.department === "room_service" ? "RM SVC" : "KITCHEN"} ·{" "}
                            {ord.status.toUpperCase()} · {formatElapsedLabel(ord.created_at)}
                            {ord.delivery_mode === "live" &&
                            ord.eta_minutes != null &&
                            ord.status !== "delivered" &&
                            ord.status !== "cancelled"
                              ? ` · ${t("kds.etaTag", { mins: ord.eta_minutes })}`
                              : ""}
                          </Text>
                          <Text style={styles.orderAmt}>₹{ord.total_amount}</Text>
                        </View>
                        {ord.source === "staff_manual" ? (
                          <View
                            style={[
                              styles.movedBadge,
                              { backgroundColor: "#F4F4F5", borderColor: SARAI_COLORS.inkPrimary },
                            ]}
                          >
                            <Text style={[styles.movedBadgeText, { color: SARAI_COLORS.inkPrimary }]}>
                              {t("manual.badge")}
                            </Text>
                          </View>
                        ) : null}
                        {ord.contest_status === "contested" ? (
                          <View
                            style={[
                              styles.movedBadge,
                              { backgroundColor: "#FEF2F2", borderColor: SARAI_COLORS.crimsonBg },
                            ]}
                          >
                            <Text style={[styles.movedBadgeText, { color: SARAI_COLORS.crimsonBg }]}>
                              {t("contest.badge")}: {ord.contest_reason ?? ""}
                            </Text>
                          </View>
                        ) : null}
                        {ord.is_held ? (
                          <View style={styles.movedBadge}>
                            <Text style={styles.movedBadgeText}>{t("kds.heldBadge")}</Text>
                          </View>
                        ) : null}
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
                        {(ord.removed_items ?? []).map((rm, rIdx) => (
                          <Text
                            key={`rm-${rIdx}`}
                            style={[
                              styles.orderItem,
                              {
                                color: "#991B1B",
                                textDecorationLine: "line-through",
                              },
                            ]}
                          >
                            {t("kds.removedPrefix")} {rm.quantity}× {rm.name} ({rm.reason})
                          </Text>
                        ))}
                        {ord.note ? (
                          <Text style={styles.orderNote}>Note: {ord.note}</Text>
                        ) : null}
                        {ord.status !== "delivered" && ord.status !== "cancelled" ? (
                          <View style={{ flexDirection: "row", gap: 8, marginTop: 6 }}>
                            <Pressable
                              onPress={() => void handleMarkOrderDelivered(ord.id)}
                              style={[styles.deliverBtn, { flex: 1, marginTop: 0 }]}
                            >
                              <Check size={13} color="#FFFFFF" />
                              <Text style={styles.deliverBtnText}>MARK DELIVERED</Text>
                            </Pressable>
                            <Pressable
                              onPress={() =>
                                setMoreOrderTarget({
                                  orderId: ord.id,
                                  roomLabel,
                                  status: ord.status,
                                  deliveryMode: ord.delivery_mode,
                                  etaMinutes: ord.eta_minutes ?? null,
                                  isHeld: Boolean(ord.is_held),
                                  source: ord.source,
                                  contestStatus: ord.contest_status,
                                  contestReason: ord.contest_reason,
                                  items: ord.items,
                                })
                              }
                              style={[
                                styles.deliverBtn,
                                {
                                  flex: 0,
                                  paddingHorizontal: 14,
                                  marginTop: 0,
                                  backgroundColor: "#FFFFFF",
                                  borderWidth: 1,
                                  borderColor: SARAI_COLORS.inkPrimary,
                                },
                              ]}
                            >
                              <Text
                                style={[
                                  styles.deliverBtnText,
                                  { color: SARAI_COLORS.inkPrimary },
                                ]}
                              >
                                {t("common.more")}
                              </Text>
                            </Pressable>
                          </View>
                        ) : ord.status === "delivered" &&
                          ord.contest_status === "contested" ? (
                          <Pressable
                            onPress={() =>
                              setMoreOrderTarget({
                                orderId: ord.id,
                                roomLabel,
                                status: ord.status,
                                deliveryMode: ord.delivery_mode,
                                etaMinutes: ord.eta_minutes ?? null,
                                isHeld: Boolean(ord.is_held),
                                source: ord.source,
                                contestStatus: ord.contest_status,
                                contestReason: ord.contest_reason,
                                items: ord.items,
                              })
                            }
                            style={[
                              styles.deliverBtn,
                              {
                                backgroundColor: SARAI_COLORS.crimsonBg,
                                marginTop: 6,
                              },
                            ]}
                          >
                            <Text style={styles.deliverBtnText}>RESOLVE CONTEST</Text>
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

                  {serverError ? (
                    <View style={[styles.errorBox, { marginTop: 10 }]}>
                      <Text style={styles.errorText}>{serverError}</Text>
                    </View>
                  ) : null}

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
                <View
                  style={styles.sectionBox}
                  onLayout={(e) => {
                    sectionYRef.current = e.nativeEvent.layout.y;
                  }}
                >
                  <View
                    onLayout={(e) => {
                      fieldYRef.current.amendCheckoutDate = e.nativeEvent.layout.y;
                    }}
                  >
                    <Text
                      style={[
                        styles.label,
                        amendErrors.amendCheckoutDate && styles.labelError,
                      ]}
                    >
                      {t("drawer.amendCheckoutLabel")}
                    </Text>
                    <View style={styles.checkoutEditRow}>
                      <Pressable
                        onPress={() => {
                          setAmendCheckoutDate((d) =>
                            shiftIsoDate(d, -1, stayCheckinDatePart),
                          );
                          clearAmendError("amendCheckoutDate");
                        }}
                        style={styles.nightAdjustBtn}
                      >
                        <Text style={styles.nightAdjustText}>{t("drawer.minusNight")}</Text>
                      </Pressable>
                      <Pressable
                        onPress={() => {
                          setAmendCheckoutDate((d) => shiftIsoDate(d, 1, stayCheckinDatePart));
                          clearAmendError("amendCheckoutDate");
                        }}
                        style={styles.nightAdjustBtn}
                      >
                        <Text style={styles.nightAdjustText}>{t("drawer.plusNight")}</Text>
                      </Pressable>
                    </View>

                    <Pressable
                      onPress={() =>
                        setDtPicker({
                          kind: "amendCheckout",
                          mode: "date",
                          title: t("drawer.amendCheckoutLabel"),
                          value: amendCheckoutDate || stayCheckinDatePart,
                          minDate: stayCheckinDatePart,
                        })
                      }
                      style={[
                        styles.dtPickerBtn,
                        { marginBottom: amendErrors.amendCheckoutDate ? 4 : 6 },
                        amendErrors.amendCheckoutDate && styles.inputError,
                      ]}
                    >
                      <CalendarDays
                        size={13}
                        color={
                          amendErrors.amendCheckoutDate
                            ? "#DC2626"
                            : SARAI_COLORS.inkPrimary
                        }
                      />
                      <Text
                        style={[
                          styles.dtPickerBtnText,
                          amendErrors.amendCheckoutDate && { color: "#DC2626" },
                        ]}
                      >
                        {amendCheckoutDate || "YYYY-MM-DD"}
                      </Text>
                    </Pressable>
                    {amendErrors.amendCheckoutDate ? (
                      <Text style={styles.fieldErrText}>
                        {amendErrors.amendCheckoutDate}
                      </Text>
                    ) : (
                      <Text style={styles.helperMono}>
                        {t("drawer.amendUpdatedNights", {
                          nights: amendNightsPreview,
                          balance: amendBalancePreview,
                        })}
                      </Text>
                    )}
                  </View>

                  <View
                    onLayout={(e) => {
                      fieldYRef.current.amendTariff = e.nativeEvent.layout.y;
                    }}
                  >
                    <Text
                      style={[
                        styles.label,
                        amendErrors.amendTariff && styles.labelError,
                      ]}
                    >
                      {t("drawer.tariff")}
                    </Text>
                    <TextInput
                      ref={(el) => {
                        inputRefs.current.amendTariff = el;
                      }}
                      style={[
                        styles.input,
                        amendErrors.amendTariff && styles.inputError,
                      ]}
                      value={amendTariff}
                      keyboardType="number-pad"
                      onChangeText={(v) => {
                        setAmendTariff(v.replace(/[^0-9.]/g, ""));
                        clearAmendError("amendTariff");
                      }}
                    />
                    {amendErrors.amendTariff ? (
                      <Text style={styles.fieldErrText}>{amendErrors.amendTariff}</Text>
                    ) : null}
                  </View>

                  <View
                    onLayout={(e) => {
                      fieldYRef.current.amendAdvance = e.nativeEvent.layout.y;
                    }}
                  >
                    <Text
                      style={[
                        styles.label,
                        amendErrors.amendAdvance && styles.labelError,
                      ]}
                    >
                      {t("drawer.advance")}
                    </Text>
                    <TextInput
                      ref={(el) => {
                        inputRefs.current.amendAdvance = el;
                      }}
                      style={[
                        styles.input,
                        amendErrors.amendAdvance && styles.inputError,
                      ]}
                      value={amendAdvance}
                      keyboardType="number-pad"
                      onChangeText={(v) => {
                        setAmendAdvance(v.replace(/[^0-9.]/g, ""));
                        clearAmendError("amendAdvance");
                      }}
                    />
                    {amendErrors.amendAdvance ? (
                      <Text style={styles.fieldErrText}>{amendErrors.amendAdvance}</Text>
                    ) : null}
                  </View>

                  <View
                    onLayout={(e) => {
                      fieldYRef.current.amendReason = e.nativeEvent.layout.y;
                    }}
                  >
                    <Text
                      style={[
                        styles.label,
                        amendErrors.amendReason && styles.labelError,
                      ]}
                    >
                      {t("drawer.amendReasonLabel")}
                    </Text>
                    <TextInput
                      ref={(el) => {
                        inputRefs.current.amendReason = el;
                      }}
                      style={[
                        styles.input,
                        amendErrors.amendReason && styles.inputError,
                      ]}
                      value={amendReason}
                      onChangeText={(v) => {
                        setAmendReason(v);
                        clearAmendError("amendReason");
                      }}
                      placeholder={t("drawer.amendReasonPlaceholder")}
                      placeholderTextColor="#A1A1AA"
                    />
                    {amendErrors.amendReason ? (
                      <Text style={styles.fieldErrText}>{amendErrors.amendReason}</Text>
                    ) : null}
                  </View>

                  {serverError ? (
                    <View style={styles.errorBox}>
                      <Text style={styles.errorText}>{serverError}</Text>
                    </View>
                  ) : null}

                  <Pressable
                    disabled={submitting}
                    onPress={() => void handleAmendFinancials()}
                    style={[styles.primaryBtn, submitting && { opacity: 0.6 }]}
                  >
                    <Text style={styles.primaryBtnText}>{t("drawer.amendSaveBtn")}</Text>
                  </Pressable>
                </View>
              ) : null}

              {occTab === "checkout" ? (
                <View style={styles.sectionBox}>
                  {detail?.group_billing_summary ? (
                    <View
                      style={{
                        borderWidth: 2,
                        borderColor: SARAI_COLORS.inkPrimary,
                        backgroundColor: "#FFFFFF",
                        padding: 12,
                        marginBottom: 14,
                        gap: 6,
                      }}
                    >
                      <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 4 }}>
                        <Text style={[styles.label, { marginBottom: 0 }]}>
                          {t("m6.cumulativeBillTitle", { count: detail.group_billing_summary.total_rooms_count })}
                        </Text>
                        <Text style={{ fontFamily: "JetBrainsMono_600SemiBold", fontSize: 8, color: SARAI_COLORS.inkSecondary }}>
                          {t("bill.nonGst")}
                        </Text>
                      </View>
                      <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
                        <Text style={{ fontFamily: "PlusJakartaSans_500Medium", fontSize: 12, color: SARAI_COLORS.inkPrimary }}>
                          {t("m6.combinedTariff")}
                        </Text>
                        <Text style={{ fontFamily: "JetBrainsMono_700Bold", fontSize: 12, color: SARAI_COLORS.inkPrimary }}>
                          ₹{detail.group_billing_summary.combined_room_tariff_total}
                        </Text>
                      </View>
                      <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
                        <Text style={{ fontFamily: "PlusJakartaSans_500Medium", fontSize: 12, color: SARAI_COLORS.inkPrimary }}>
                          {t("m6.combinedOrders")}
                        </Text>
                        <Text style={{ fontFamily: "JetBrainsMono_700Bold", fontSize: 12, color: SARAI_COLORS.inkPrimary }}>
                          ₹{detail.group_billing_summary.combined_delivered_orders_total}
                        </Text>
                      </View>
                      {detail.group_billing_summary.combined_adjustments_total !== 0 ? (
                        <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
                          <Text style={{ fontFamily: "PlusJakartaSans_500Medium", fontSize: 12, color: SARAI_COLORS.inkPrimary }}>
                            {t("m6.combinedAdj")}
                          </Text>
                          <Text style={{ fontFamily: "JetBrainsMono_700Bold", fontSize: 12, color: detail.group_billing_summary.combined_adjustments_total < 0 ? SARAI_COLORS.crimsonAccent : SARAI_COLORS.inkPrimary }}>
                            {detail.group_billing_summary.combined_adjustments_total < 0 ? "−" : "+"}₹{Math.abs(detail.group_billing_summary.combined_adjustments_total)}
                          </Text>
                        </View>
                      ) : null}
                      {detail.group_billing_summary.separately_settled_total > 0 ? (
                        <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
                          <Text style={{ fontFamily: "PlusJakartaSans_500Medium", fontSize: 12, color: "#166534" }}>
                            {t("m6.separatelySettled")}
                          </Text>
                          <Text style={{ fontFamily: "JetBrainsMono_700Bold", fontSize: 12, color: "#166534" }}>
                            −₹{detail.group_billing_summary.separately_settled_total}
                          </Text>
                        </View>
                      ) : null}
                      <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
                        <Text style={{ fontFamily: "PlusJakartaSans_500Medium", fontSize: 12, color: "#166534" }}>
                          {t("m6.combinedAdvance")}
                        </Text>
                        <Text style={{ fontFamily: "JetBrainsMono_700Bold", fontSize: 12, color: "#166534" }}>
                          −₹{detail.group_billing_summary.combined_advance_paid}
                        </Text>
                      </View>
                      <View style={{ borderTopWidth: 1, borderTopColor: SARAI_COLORS.inkPrimary, paddingTop: 8, marginTop: 2, flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
                        <Text style={{ fontFamily: "JetBrainsMono_700Bold", fontSize: 11, color: SARAI_COLORS.inkPrimary }}>
                          {t("m6.groupBalanceDue")}
                        </Text>
                        <Text style={{ fontFamily: "JetBrainsMono_700Bold", fontSize: 18, color: SARAI_COLORS.inkPrimary }}>
                          ₹{Math.max(0, detail.group_billing_summary.estimated_group_balance_due + (adjMode === "discount" ? -(Number.parseFloat(adjAmount) || 0) : adjMode === "extra" ? (Number.parseFloat(adjAmount) || 0) : 0))}
                        </Text>
                      </View>

                      <Pressable
                        onPress={() => setGroupBillExpanded((p) => !p)}
                        style={{
                          marginTop: 6,
                          borderWidth: 1,
                          borderColor: SARAI_COLORS.canvasDark,
                          backgroundColor: "#FAFAFA",
                          paddingVertical: 8,
                          alignItems: "center",
                        }}
                      >
                        <Text style={{ fontFamily: "JetBrainsMono_700Bold", fontSize: 9.5, color: SARAI_COLORS.inkPrimary }}>
                          {groupBillExpanded ? t("m6.roomWiseHide") : t("m6.roomWiseShow")}
                        </Text>
                      </Pressable>

                      {groupBillExpanded ? (
                        <View style={{ marginTop: 6, gap: 8 }}>
                          {detail.group_billing_summary.rooms.map((rm) => (
                            <View
                              key={rm.stay_id}
                              style={{
                                borderWidth: 1,
                                borderColor: "#D4D4D8",
                                backgroundColor: "#FAFAFA",
                                padding: 8,
                                gap: 3,
                              }}
                            >
                              <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
                                <Text style={{ fontFamily: "JetBrainsMono_700Bold", fontSize: 10, color: SARAI_COLORS.inkPrimary }}>
                                  RM {rm.room_label} {rm.is_group_primary ? "(PRIMARY)" : ""}
                                </Text>
                                <Text style={{ fontFamily: "JetBrainsMono_700Bold", fontSize: 9, color: rm.status === "checked_out" ? "#166534" : SARAI_COLORS.inkSecondary }}>
                                  {rm.status === "checked_out"
                                    ? rm.group_settlement_mode === "settled_separately"
                                      ? "CHECKED OUT · PAID"
                                      : "CHECKED OUT · ON GROUP"
                                    : "IN-HOUSE"}
                                </Text>
                              </View>
                              <Text style={{ fontFamily: "PlusJakartaSans_500Medium", fontSize: 11, color: SARAI_COLORS.inkSecondary }}>
                                {rm.nights} night(s) × ₹{rm.nightly_tariff} = ₹{rm.room_tariff_total}
                              </Text>
                              {rm.orders.map((ord) => (
                                <Text key={ord.id} style={{ fontFamily: "JetBrainsMono_500Medium", fontSize: 9.5, color: SARAI_COLORS.inkSecondary }}>
                                  • {ord.items.map((i) => `${i.quantity}× ${i.name}`).join(", ")} — ₹{ord.total_amount} ({ord.status})
                                </Text>
                              ))}
                              {rm.bill_adjustment_amount !== 0 ? (
                                <Text style={{ fontFamily: "JetBrainsMono_600SemiBold", fontSize: 9.5, color: rm.bill_adjustment_amount < 0 ? SARAI_COLORS.crimsonAccent : SARAI_COLORS.inkPrimary }}>
                                  Adj: {rm.bill_adjustment_amount < 0 ? "−" : "+"}₹{Math.abs(rm.bill_adjustment_amount)} ({rm.bill_adjustment_reason})
                                </Text>
                              ) : null}
                              <Text style={{ fontFamily: "JetBrainsMono_700Bold", fontSize: 10, color: SARAI_COLORS.inkPrimary, marginTop: 2 }}>
                                Room Subtotal: ₹{rm.room_total}
                              </Text>
                            </View>
                          ))}
                        </View>
                      ) : null}
                    </View>
                  ) : detail?.billing_summary ? (
                    <View
                      style={{
                        borderWidth: 1,
                        borderColor: SARAI_COLORS.inkPrimary,
                        backgroundColor: "#FAFAFA",
                        padding: 12,
                        marginBottom: 14,
                        gap: 6,
                      }}
                    >
                      <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 4 }}>
                        <Text style={[styles.label, { marginBottom: 0 }]}>{t("bill.title")}</Text>
                        <Text style={{ fontFamily: "JetBrainsMono_600SemiBold", fontSize: 8, color: SARAI_COLORS.inkSecondary }}>
                          {t("bill.nonGst")}
                        </Text>
                      </View>
                      <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
                        <Text style={{ fontFamily: "PlusJakartaSans_500Medium", fontSize: 12, color: SARAI_COLORS.inkPrimary }}>
                          {t("bill.roomStay", {
                            nights: detail.billing_summary.nights,
                            rate: stay.nightly_tariff,
                          })}
                        </Text>
                        <Text style={{ fontFamily: "JetBrainsMono_700Bold", fontSize: 12, color: SARAI_COLORS.inkPrimary }}>
                          ₹{detail.billing_summary.room_tariff_total}
                        </Text>
                      </View>
                      <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
                        <Text style={{ fontFamily: "PlusJakartaSans_500Medium", fontSize: 12, color: SARAI_COLORS.inkPrimary }}>
                          {t("bill.deliveredOrders", {
                            count: detail.billing_summary.delivered_orders_count,
                          })}
                        </Text>
                        <Text style={{ fontFamily: "JetBrainsMono_700Bold", fontSize: 12, color: SARAI_COLORS.inkPrimary }}>
                          ₹{detail.billing_summary.delivered_orders_total}
                        </Text>
                      </View>
                      {detail.billing_summary.pending_orders_count > 0 ? (
                        <Text style={{ fontFamily: "JetBrainsMono_500Medium", fontSize: 10, color: "#92400E" }}>
                          {t("bill.pendingNote", {
                            count: detail.billing_summary.pending_orders_count,
                            amt: detail.billing_summary.pending_orders_total,
                          })}
                        </Text>
                      ) : null}
                      {detail.billing_summary.contested_orders_count > 0 ? (
                        <Text style={{ fontFamily: "JetBrainsMono_700Bold", fontSize: 10, color: SARAI_COLORS.crimsonBg }}>
                          {t("bill.contestedWarn", {
                            count: detail.billing_summary.contested_orders_count,
                          })}
                        </Text>
                      ) : null}
                      <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
                        <Text style={{ fontFamily: "PlusJakartaSans_500Medium", fontSize: 12, color: "#166534" }}>
                          {t("bill.advancePaid")}
                        </Text>
                        <Text style={{ fontFamily: "JetBrainsMono_700Bold", fontSize: 12, color: "#166534" }}>
                          -₹{detail.billing_summary.advance_paid}
                        </Text>
                      </View>
                      <View style={{ borderTopWidth: 1, borderTopColor: SARAI_COLORS.inkPrimary, paddingTop: 8, marginTop: 2, flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
                        <Text style={{ fontFamily: "JetBrainsMono_700Bold", fontSize: 11, color: SARAI_COLORS.inkPrimary }}>
                          {t("bill.balanceDue")}
                        </Text>
                        <Text style={{ fontFamily: "JetBrainsMono_700Bold", fontSize: 18, color: SARAI_COLORS.inkPrimary }}>
                          ₹{Math.max(0, detail.billing_summary.estimated_balance_due + (adjMode === "discount" ? -(Number.parseFloat(adjAmount) || 0) : adjMode === "extra" ? (Number.parseFloat(adjAmount) || 0) : 0))}
                        </Text>
                      </View>

                      <Pressable
                        onPress={() => setSingleBillExpanded((p) => !p)}
                        style={{
                          marginTop: 6,
                          borderWidth: 1,
                          borderColor: SARAI_COLORS.canvasDark,
                          backgroundColor: "#FFFFFF",
                          paddingVertical: 8,
                          alignItems: "center",
                        }}
                      >
                        <Text style={{ fontFamily: "JetBrainsMono_700Bold", fontSize: 9.5, color: SARAI_COLORS.inkPrimary }}>
                          {singleBillExpanded ? t("m6.fullBillHide") : t("m6.fullBillShow")}
                        </Text>
                      </Pressable>

                      {singleBillExpanded ? (() => {
                        const nonCancelledOrders = detail.room_orders.filter((o) => o.status !== "cancelled");
                        const savedAdj = detail.billing_summary.bill_adjustment_amount ?? 0;
                        const liveAdj =
                          adjMode === "discount"
                            ? -(Number.parseFloat(adjAmount) || 0)
                            : adjMode === "extra"
                              ? (Number.parseFloat(adjAmount) || 0)
                              : 0;
                        const netBalance = Math.max(
                          0,
                          detail.billing_summary.estimated_balance_due + liveAdj,
                        );
                        return (
                          <View
                            style={{
                              marginTop: 6,
                              borderWidth: 1,
                              borderColor: "#D4D4D8",
                              backgroundColor: "#FFFFFF",
                              padding: 10,
                              gap: 4,
                            }}
                          >
                            <View style={{ flexDirection: "row", justifyContent: "space-between", marginBottom: 2 }}>
                              <Text style={{ fontFamily: "JetBrainsMono_700Bold", fontSize: 10, color: SARAI_COLORS.inkPrimary }}>
                                RM {roomLabel}
                              </Text>
                              <Text style={{ fontFamily: "JetBrainsMono_700Bold", fontSize: 9, color: SARAI_COLORS.inkSecondary }}>
                                IN-HOUSE
                              </Text>
                            </View>
                            <Text style={{ fontFamily: "PlusJakartaSans_500Medium", fontSize: 11, color: SARAI_COLORS.inkSecondary }}>
                              {detail.billing_summary.nights} night(s) × ₹{stay.nightly_tariff} = ₹{detail.billing_summary.room_tariff_total}
                            </Text>
                            {nonCancelledOrders.length === 0 ? (
                              <Text style={{ fontFamily: "PlusJakartaSans_400Regular", fontSize: 11, color: SARAI_COLORS.inkSecondary }}>
                                {t("m6.noBillOrders")}
                              </Text>
                            ) : (
                              nonCancelledOrders.map((ord) => (
                                <Text
                                  key={ord.id}
                                  style={{ fontFamily: "JetBrainsMono_500Medium", fontSize: 9.5, color: SARAI_COLORS.inkSecondary }}
                                >
                                  • {ord.items.map((i) => `${i.quantity}× ${i.name}`).join(", ")} — ₹{ord.total_amount} ({ord.status})
                                </Text>
                              ))
                            )}
                            {savedAdj !== 0 ? (
                              <Text
                                style={{
                                  fontFamily: "JetBrainsMono_600SemiBold",
                                  fontSize: 9.5,
                                  color: savedAdj < 0 ? SARAI_COLORS.crimsonAccent : SARAI_COLORS.inkPrimary,
                                }}
                              >
                                Saved Adj: {savedAdj < 0 ? "−" : "+"}₹{Math.abs(savedAdj)}
                                {detail.billing_summary.bill_adjustment_reason
                                  ? ` (${detail.billing_summary.bill_adjustment_reason})`
                                  : ""}
                              </Text>
                            ) : null}
                            {liveAdj !== 0 ? (
                              <Text
                                style={{
                                  fontFamily: "JetBrainsMono_600SemiBold",
                                  fontSize: 9.5,
                                  color: liveAdj < 0 ? SARAI_COLORS.crimsonAccent : SARAI_COLORS.inkPrimary,
                                }}
                              >
                                Preview Adj: {liveAdj < 0 ? "−" : "+"}₹{Math.abs(liveAdj)}
                                {adjReason.trim() ? ` (${adjReason.trim()})` : ""}
                              </Text>
                            ) : null}
                            <View style={{ borderTopWidth: 1, borderTopColor: "#E4E4E7", marginTop: 4, paddingTop: 4, gap: 2 }}>
                              <Text style={{ fontFamily: "JetBrainsMono_600SemiBold", fontSize: 10, color: "#166534" }}>
                                Advance Paid: −₹{detail.billing_summary.advance_paid}
                              </Text>
                              <Text style={{ fontFamily: "JetBrainsMono_700Bold", fontSize: 10.5, color: SARAI_COLORS.inkPrimary }}>
                                Net Balance Due: ₹{netBalance}
                              </Text>
                            </View>
                          </View>
                        );
                      })() : null}
                    </View>
                  ) : null}

                  {/* Bill Adjustment / Discount Section */}
                  <View style={{ borderWidth: 1, borderColor: "#D4D4D8", backgroundColor: "#FAFAFA", padding: 10, marginBottom: 14 }}>
                    <Text style={styles.label}>{t("m6.adjSection")}</Text>
                    <View style={styles.chipsWrap}>
                      {(
                        [
                          { id: "none", label: t("m6.adjNone") },
                          { id: "discount", label: t("m6.adjDiscount") },
                          { id: "extra", label: t("m6.adjExtra") },
                        ] as const
                      ).map((opt) => (
                        <Pressable
                          key={opt.id}
                          onPress={() => setAdjMode(opt.id)}
                          style={[styles.chip, adjMode === opt.id && styles.chipActive]}
                        >
                          <Text style={[styles.chipText, adjMode === opt.id && styles.chipTextActive]}>
                            {opt.label}
                          </Text>
                        </Pressable>
                      ))}
                    </View>
                    {adjMode !== "none" ? (
                      <View style={{ marginTop: 8, gap: 8 }}>
                        <Text style={styles.label}>{t("m6.adjAmountLabel")}</Text>
                        <TextInput
                          value={adjAmount}
                          onChangeText={setAdjAmount}
                          keyboardType="numeric"
                          placeholder="0"
                          style={styles.input}
                        />
                        <Text style={styles.label}>{t("m6.adjReasonLabel")}</Text>
                        <TextInput
                          value={adjReason}
                          onChangeText={setAdjReason}
                          placeholder={t("m6.adjReasonPlaceholder")}
                          style={styles.input}
                        />
                        {adjMode === "discount" ? (
                          <Text style={{ fontFamily: "JetBrainsMono_700Bold", fontSize: 9.5, color: SARAI_COLORS.crimsonAccent }}>
                            {t("m6.adjDiscountWarn")}
                          </Text>
                        ) : null}
                      </View>
                    ) : null}
                  </View>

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

                  {detail?.group_billing_summary && detail.group_billing_summary.active_rooms_count > 1 ? (
                    <View style={{ marginTop: 14, gap: 8 }}>
                      <Pressable
                        disabled={submitting}
                        onPress={() => void handleCheckout("group")}
                        style={[styles.primaryBtn, submitting && { opacity: 0.6 }]}
                      >
                        <Text style={styles.primaryBtnText}>
                          {t("m6.checkoutAllBtn", {
                            count: detail.group_billing_summary.active_rooms_count,
                          })}
                        </Text>
                      </Pressable>

                      <View style={{ borderTopWidth: 1, borderTopColor: "#E4E4E7", paddingTop: 10, gap: 6 }}>
                        <Text style={styles.label}>
                          {t("m6.settlementModeLabel", { room: roomLabel })}
                        </Text>
                        <Pressable
                          onPress={() => setSingleSettlementMode("in_group")}
                          style={[
                            styles.chip,
                            singleSettlementMode === "in_group" && styles.chipActive,
                          ]}
                        >
                          <Text style={[styles.chipText, singleSettlementMode === "in_group" && styles.chipTextActive]}>
                            {t("m6.settleInGroup")}
                          </Text>
                        </Pressable>
                        <Pressable
                          onPress={() => setSingleSettlementMode("settled_separately")}
                          style={[
                            styles.chip,
                            singleSettlementMode === "settled_separately" && styles.chipActive,
                          ]}
                        >
                          <Text style={[styles.chipText, singleSettlementMode === "settled_separately" && styles.chipTextActive]}>
                            {t("m6.settleSeparately")}
                          </Text>
                        </Pressable>
                        <Pressable
                          disabled={submitting}
                          onPress={() => void handleCheckout("single")}
                          style={[
                            { borderColor: SARAI_COLORS.canvasDark, borderWidth: 1, paddingVertical: 12, alignItems: "center" },
                            submitting && { opacity: 0.6 },
                          ]}
                        >
                          <Text style={{ fontFamily: "JetBrainsMono_700Bold", fontSize: 10.5, color: SARAI_COLORS.inkPrimary }}>
                            {t("m6.checkoutSingleBtn", { room: roomLabel })}
                          </Text>
                        </Pressable>
                      </View>
                    </View>
                  ) : (
                    <>
                      <Text style={[styles.muted, { marginTop: 12 }]}>
                        Generates a single-use direct-repeat Return Code for{" "}
                        {stay.guest_name} (estimated balance ₹{balanceDue}).
                      </Text>

                      <Pressable
                        disabled={submitting}
                        onPress={() => void handleCheckout("single")}
                        style={[styles.primaryBtn, submitting && { opacity: 0.6 }]}
                      >
                        <Text style={styles.primaryBtnText}>
                          {t("drawer.completeCheckout")}
                        </Text>
                      </Pressable>
                    </>
                  )}

                  {serverError ? (
                    <View style={[styles.errorBox, { marginTop: 10 }]}>
                      <Text style={styles.errorText}>{serverError}</Text>
                    </View>
                  ) : null}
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
                  activeSeason={detail.active_season}
                  availableRooms={detail.available_rooms}
                  onProcessed={async () => {
                    setNotice(`Updated self check-in request for Room ${roomLabel}.`);
                    await onMutated();
                    await loadDetail();
                  }}
                />
              ) : (
                <>
                  {detail?.room.status === "maintenance" ? (
                <View style={styles.dnbBanner}>
                  <Text style={styles.dnbBannerTitle}>{t("drawer.dnbTitle")}</Text>
                  <Text style={styles.dnbBannerBody}>{t("drawer.dnbBody")}</Text>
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
                    onPress={() => {
                      setVacantTab(tab.id);
                      setCheckinStep("form");
                      setServerError(null);
                    }}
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

              {/* ================= CHECK-IN REVIEW PAGE (NO APPROVAL NEEDED) ================= */}
              {vacantTab === "checkin" && checkinStep === "review" ? (
                <View style={styles.reviewBox}>
                  <View style={styles.reviewBand}>
                    <Text style={styles.reviewEyebrow}>{t("drawer.reviewEyebrow")}</Text>
                    <Text style={styles.reviewTitle}>
                      {t("drawer.reviewTitle", { room: roomLabel })}
                    </Text>
                    <Text style={styles.reviewSub}>{t("drawer.reviewSub")}</Text>
                  </View>

                  <View style={styles.reviewBody}>
                    <View style={styles.reviewFinGrid}>
                      <View style={styles.reviewFinCell}>
                        <Text style={styles.reviewK}>{t("drawer.tariff")}</Text>
                        <Text style={styles.reviewVMono}>₹{reviewTariff}/nt</Text>
                      </View>
                      <View style={styles.reviewFinCell}>
                        <Text style={styles.reviewK}>{t("drawer.advance")}</Text>
                        <Text style={styles.reviewVMono}>
                          ₹{reviewAdvance} ({advanceMode.replace("_", " ").toUpperCase()})
                        </Text>
                      </View>
                      <View style={styles.reviewFinCell}>
                        <Text style={styles.reviewK}>{t("drawer.reviewBalance")}</Text>
                        <Text style={styles.reviewVMono}>
                          ₹{reviewBalance} ({reviewNights} nt)
                        </Text>
                      </View>
                    </View>

                    {isBelowFloor ? (
                      <Text style={styles.floorWarn}>
                        {t("drawer.floorWarn", { floor: activeSeasonFloor })}
                      </Text>
                    ) : null}

                    <View style={styles.reviewMetaGrid}>
                      <ReviewItem label={t("drawer.guestName")} value={guestName.trim()} />
                      <ReviewItem label={t("records.father")} value={regFatherName.trim()} />
                      <ReviewItem label={t("drawer.phone")} value={`+91 ${guestPhone}`} mono />
                      <ReviewItem label={t("records.nationality")} value={regNationality.trim()} />
                      <ReviewItem
                        label={t("records.checkin")}
                        value={regCheckinLocal.replace("T", " ")}
                        mono
                      />
                      <ReviewItem
                        label={t("records.checkout")}
                        value={regCheckoutLocal.replace("T", " ")}
                        mono
                      />
                      <ReviewItem label={t("records.comingFrom")} value={regComingFrom.trim()} />
                      <ReviewItem label={t("records.goingTo")} value={regGoingTo.trim()} />
                      <ReviewItem
                        label={t("records.vehicle")}
                        value={regNoVehicle ? t("records.noVehicle") : regVehicle.trim().toUpperCase()}
                        mono
                      />
                      <ReviewItem
                        label={t("records.idType")}
                        value={
                          REGISTER_ID_TYPES.find((o) => o.value === regIdType)?.label ??
                          regIdType.toUpperCase()
                        }
                      />
                      <ReviewItem
                        label={t("drawer.guests")}
                        value={`${totalGuests} (${menCount}M · ${womenCount}W · ${boysCount}B · ${girlsCount}G)`}
                        mono
                      />
                      {returnCodeInput.trim() ? (
                        <ReviewItem
                          label={t("drawer.returnCode")}
                          value={returnCodeInput.trim().toUpperCase()}
                          mono
                        />
                      ) : null}
                    </View>

                    <View style={{ marginBottom: 12 }}>
                      <Text style={styles.reviewK}>{t("records.homeAddress")}</Text>
                      <Text style={styles.reviewV}>{regAddress.trim()}</Text>
                    </View>

                    <Text style={[styles.reviewK, { marginBottom: 6 }]}>
                      {t("drawer.reviewMedia")}
                    </Text>
                    <View style={styles.reviewThumbsRow}>
                      {idFrontPreviewUri ? (
                        <Pressable
                          onPress={() => setZoomUri(idFrontPreviewUri)}
                          style={styles.reviewThumb}
                        >
                          <Image
                            source={{ uri: idFrontPreviewUri }}
                            style={styles.reviewThumbImg}
                            resizeMode="cover"
                          />
                          <Text style={styles.reviewThumbLbl}>{t("records.idFront")}</Text>
                        </Pressable>
                      ) : null}
                      {idBackPreviewUri ? (
                        <Pressable
                          onPress={() => setZoomUri(idBackPreviewUri)}
                          style={styles.reviewThumb}
                        >
                          <Image
                            source={{ uri: idBackPreviewUri }}
                            style={styles.reviewThumbImg}
                            resizeMode="cover"
                          />
                          <Text style={styles.reviewThumbLbl}>{t("records.idBack")}</Text>
                        </Pressable>
                      ) : null}
                      {sigPreviewUri ? (
                        <Pressable
                          onPress={() => setZoomUri(sigPreviewUri)}
                          style={styles.reviewThumb}
                        >
                          <Image
                            source={{ uri: sigPreviewUri }}
                            style={styles.reviewThumbImg}
                            resizeMode="contain"
                          />
                          <Text style={styles.reviewThumbLbl}>{t("records.signature")}</Text>
                        </Pressable>
                      ) : null}
                    </View>

                    {directCoGuests.length > 0 ? (
                      <View style={{ marginTop: 10, gap: 8 }}>
                        <Text style={styles.label}>
                          {t("m6.coGuestsTitle", { count: directCoGuests.length })}
                        </Text>
                        {directCoGuests.map((cg, idx) => (
                          <View
                            key={cg.localId}
                            style={{
                              borderWidth: 1,
                              borderColor: "#D4D4D8",
                              backgroundColor: "#FAFAFA",
                              padding: 8,
                              gap: 6,
                            }}
                          >
                            <Text style={{ fontFamily: "JetBrainsMono_700Bold", fontSize: 10, color: SARAI_COLORS.inkPrimary }}>
                              #{idx + 2} · {cg.fullName.trim()} ({cg.idType.toUpperCase().replace("_", " ")})
                            </Text>
                            {cg.idFrontPreview || cg.idBackPreview || cg.sigPreviewUri ? (
                              <View style={styles.reviewThumbsRow}>
                                {cg.idFrontPreview ? (
                                  <Pressable
                                    onPress={() => setZoomUri(cg.idFrontPreview)}
                                    style={styles.reviewThumb}
                                  >
                                    <Image
                                      source={{ uri: cg.idFrontPreview }}
                                      style={styles.reviewThumbImg}
                                      resizeMode="cover"
                                    />
                                    <Text style={styles.reviewThumbLbl}>{t("records.idFront")}</Text>
                                  </Pressable>
                                ) : null}
                                {cg.idBackPreview ? (
                                  <Pressable
                                    onPress={() => setZoomUri(cg.idBackPreview)}
                                    style={styles.reviewThumb}
                                  >
                                    <Image
                                      source={{ uri: cg.idBackPreview }}
                                      style={styles.reviewThumbImg}
                                      resizeMode="cover"
                                    />
                                    <Text style={styles.reviewThumbLbl}>{t("records.idBack")}</Text>
                                  </Pressable>
                                ) : null}
                                {cg.sigPreviewUri ? (
                                  <Pressable
                                    onPress={() => setZoomUri(cg.sigPreviewUri)}
                                    style={styles.reviewThumb}
                                  >
                                    <Image
                                      source={{ uri: cg.sigPreviewUri }}
                                      style={styles.reviewThumbImg}
                                      resizeMode="contain"
                                    />
                                    <Text style={styles.reviewThumbLbl}>{t("records.signature")}</Text>
                                  </Pressable>
                                ) : null}
                              </View>
                            ) : null}
                          </View>
                        ))}
                      </View>
                    ) : null}

                    {serverError ? (
                      <View style={[styles.errorBox, { marginTop: 10 }]}>
                        <Text style={styles.errorText}>{serverError}</Text>
                      </View>
                    ) : null}

                    <View style={styles.reviewActions}>
                      <Pressable
                        disabled={submitting}
                        onPress={() => {
                          setCheckinStep("form");
                          setServerError(null);
                          scrollRef.current?.scrollTo({ y: 0, animated: true });
                        }}
                        style={styles.editDetailsBtn}
                      >
                        <Text style={styles.editDetailsText}>
                          {t("drawer.editDetailsBtn")}
                        </Text>
                      </Pressable>
                      <Pressable
                        disabled={submitting}
                        onPress={() => void handleConfirmCheckIn()}
                        style={[styles.confirmCheckinBtn, submitting && { opacity: 0.6 }]}
                      >
                        {submitting ? (
                          <ActivityIndicator color="#FFFFFF" />
                        ) : (
                          <Text style={styles.confirmCheckinText}>
                            {t("drawer.confirmCheckinBtn")}
                          </Text>
                        )}
                      </Pressable>
                    </View>
                  </View>
                </View>
              ) : vacantTab === "checkin" ? (
                /* ================= FULL STAFF CHECK-IN FORM ================= */
                <View
                  style={styles.sectionBox}
                  onLayout={(e) => {
                    sectionYRef.current = e.nativeEvent.layout.y;
                  }}
                >
                  {selectedBookingId ? (
                    <View style={styles.bookingBadge}>
                      <Text style={styles.bookingBadgeText}>
                        CONVERTING CONFIRMED BOOKING TO CHECK-IN
                      </Text>
                    </View>
                  ) : null}

                  <Text style={styles.sectionDivider}>
                    {t("drawer.registerSection")}
                  </Text>

                  <View
                    onLayout={(e) => {
                      fieldYRef.current.guestName = e.nativeEvent.layout.y;
                    }}
                  >
                    <Text
                      style={[
                        styles.label,
                        checkinErrors.guestName && styles.labelError,
                      ]}
                    >
                      {t("drawer.guestName")}
                    </Text>
                    <TextInput
                      ref={(el) => {
                        inputRefs.current.guestName = el;
                      }}
                      style={[
                        styles.input,
                        checkinErrors.guestName && styles.inputError,
                      ]}
                      value={guestName}
                      onChangeText={(v) => {
                        setGuestName(v);
                        clearCheckinError("guestName");
                      }}
                      placeholder="Full name as per ID"
                      placeholderTextColor="#A1A1AA"
                    />
                    {checkinErrors.guestName ? (
                      <Text style={styles.fieldErrText}>{checkinErrors.guestName}</Text>
                    ) : null}
                  </View>

                  <View
                    onLayout={(e) => {
                      fieldYRef.current.fatherName = e.nativeEvent.layout.y;
                    }}
                  >
                    <Text
                      style={[
                        styles.label,
                        checkinErrors.fatherName && styles.labelError,
                      ]}
                    >
                      {t("records.father")} *
                    </Text>
                    <TextInput
                      ref={(el) => {
                        inputRefs.current.fatherName = el;
                      }}
                      style={[
                        styles.input,
                        checkinErrors.fatherName && styles.inputError,
                      ]}
                      value={regFatherName}
                      onChangeText={(v) => {
                        setRegFatherName(v);
                        clearCheckinError("fatherName");
                      }}
                      placeholder="Father / Guardian full name"
                      placeholderTextColor="#A1A1AA"
                    />
                    {checkinErrors.fatherName ? (
                      <Text style={styles.fieldErrText}>{checkinErrors.fatherName}</Text>
                    ) : null}
                  </View>

                  <View
                    onLayout={(e) => {
                      fieldYRef.current.guestPhone = e.nativeEvent.layout.y;
                    }}
                  >
                    <Text
                      style={[
                        styles.label,
                        checkinErrors.guestPhone && styles.labelError,
                      ]}
                    >
                      {t("drawer.phone")}
                    </Text>
                    <TextInput
                      ref={(el) => {
                        inputRefs.current.guestPhone = el;
                      }}
                      style={[
                        styles.input,
                        checkinErrors.guestPhone && styles.inputError,
                      ]}
                      value={guestPhone}
                      onChangeText={(v) => {
                        setGuestPhone(v.replace(/[^0-9]/g, "").slice(0, 10));
                        clearCheckinError("guestPhone");
                      }}
                      placeholder="9876543210"
                      placeholderTextColor="#A1A1AA"
                      keyboardType="phone-pad"
                      maxLength={10}
                    />
                    {checkinErrors.guestPhone ? (
                      <Text style={styles.fieldErrText}>{checkinErrors.guestPhone}</Text>
                    ) : null}
                  </View>

                  <View
                    onLayout={(e) => {
                      fieldYRef.current.nationality = e.nativeEvent.layout.y;
                    }}
                  >
                    <Text
                      style={[
                        styles.label,
                        checkinErrors.nationality && styles.labelError,
                      ]}
                    >
                      {t("records.nationality")} *
                    </Text>
                    <TextInput
                      ref={(el) => {
                        inputRefs.current.nationality = el;
                      }}
                      style={[
                        styles.input,
                        checkinErrors.nationality && styles.inputError,
                      ]}
                      value={regNationality}
                      onChangeText={(v) => {
                        setRegNationality(v);
                        clearCheckinError("nationality");
                      }}
                      placeholder="Indian"
                      placeholderTextColor="#A1A1AA"
                    />
                    {checkinErrors.nationality ? (
                      <Text style={styles.fieldErrText}>{checkinErrors.nationality}</Text>
                    ) : null}
                  </View>

                  <View
                    style={[
                      styles.demoBox,
                      Boolean(checkinErrors.guestDemographics) && styles.demoBoxError,
                    ]}
                    onLayout={(e) => {
                      fieldYRef.current.guestDemographics = e.nativeEvent.layout.y;
                    }}
                  >
                    <View style={styles.demoHeader}>
                      <Text
                        style={[
                          styles.label,
                          { marginTop: 0, marginBottom: 0 },
                          Boolean(checkinErrors.guestDemographics) && styles.labelError,
                        ]}
                      >
                        {t("drawer.guestCountTitle")}
                      </Text>
                      <View
                        style={[
                          styles.demoTotalBadge,
                          Boolean(checkinErrors.guestDemographics) && {
                            backgroundColor: "#DC2626",
                          },
                        ]}
                      >
                        <Text style={styles.demoTotalText}>
                          {t("drawer.totalGuests", { count: totalGuests })}
                        </Text>
                      </View>
                    </View>
                    <View style={styles.demoGrid}>
                      {(
                        [
                          { label: t("drawer.men"), val: menCount, set: setMenCount },
                          { label: t("drawer.women"), val: womenCount, set: setWomenCount },
                          { label: t("drawer.boys"), val: boysCount, set: setBoysCount },
                          { label: t("drawer.girls"), val: girlsCount, set: setGirlsCount },
                        ] as const
                      ).map((item) => (
                        <View key={item.label} style={styles.demoCell}>
                          <Text style={styles.demoCellLbl}>{item.label}</Text>
                          <View style={styles.stepper}>
                            <Pressable
                              onPress={() => {
                                item.set((c) => Math.max(0, c - 1));
                                clearCheckinError("guestDemographics");
                              }}
                              style={styles.stepBtn}
                            >
                              <Text style={styles.stepText}>−</Text>
                            </Pressable>
                            <Text style={styles.stepVal}>{item.val}</Text>
                            <Pressable
                              onPress={() => {
                                item.set((c) => Math.min(20, c + 1));
                                clearCheckinError("guestDemographics");
                              }}
                              style={styles.stepBtn}
                            >
                              <Text style={styles.stepText}>+</Text>
                            </Pressable>
                          </View>
                        </View>
                      ))}
                    </View>
                    {checkinErrors.guestDemographics ? (
                      <Text style={[styles.fieldErrText, { marginBottom: 0, marginTop: 4 }]}>
                        {checkinErrors.guestDemographics}
                      </Text>
                    ) : null}
                  </View>

                  <View
                    onLayout={(e) => {
                      fieldYRef.current.guestAddress = e.nativeEvent.layout.y;
                    }}
                  >
                    <Text
                      style={[
                        styles.label,
                        checkinErrors.guestAddress && styles.labelError,
                      ]}
                    >
                      {t("records.homeAddress")} *
                    </Text>
                    <TextInput
                      ref={(el) => {
                        inputRefs.current.guestAddress = el;
                      }}
                      style={[
                        styles.input,
                        { minHeight: 60, textAlignVertical: "top" },
                        checkinErrors.guestAddress && styles.inputError,
                      ]}
                      multiline
                      value={regAddress}
                      onChangeText={(v) => {
                        setRegAddress(v);
                        clearCheckinError("guestAddress");
                      }}
                      placeholder="House/Street, City, State, PIN"
                      placeholderTextColor="#A1A1AA"
                    />
                    {checkinErrors.guestAddress ? (
                      <Text style={styles.fieldErrText}>{checkinErrors.guestAddress}</Text>
                    ) : null}
                  </View>

                  <View
                    style={styles.twoCol}
                    onLayout={(e) => {
                      rowYRef.current.datesRow = e.nativeEvent.layout.y;
                    }}
                  >
                    {renderCheckinDtInput(
                      "checkinDatetimeLocal",
                      `${t("records.checkin")} *`,
                      regCheckinLocal,
                    )}
                    {renderCheckinDtInput(
                      "checkoutDatetimeLocal",
                      `${t("records.checkout")} *`,
                      regCheckoutLocal,
                    )}
                  </View>

                  <View
                    style={styles.twoCol}
                    onLayout={(e) => {
                      rowYRef.current.routeRow = e.nativeEvent.layout.y;
                    }}
                  >
                    <View style={styles.colField}>
                      <Text
                        style={[
                          styles.label,
                          checkinErrors.comingFrom && styles.labelError,
                        ]}
                      >
                        {t("records.comingFrom")} *
                      </Text>
                      <TextInput
                        ref={(el) => {
                          inputRefs.current.comingFrom = el;
                        }}
                        style={[
                          styles.input,
                          checkinErrors.comingFrom && styles.inputError,
                        ]}
                        value={regComingFrom}
                        onChangeText={(v) => {
                          setRegComingFrom(v);
                          clearCheckinError("comingFrom");
                        }}
                        placeholder="City"
                        placeholderTextColor="#A1A1AA"
                      />
                      {checkinErrors.comingFrom ? (
                        <Text style={styles.fieldErrText}>{checkinErrors.comingFrom}</Text>
                      ) : null}
                    </View>

                    <View style={styles.colField}>
                      <Text
                        style={[
                          styles.label,
                          checkinErrors.goingTo && styles.labelError,
                        ]}
                      >
                        {t("records.goingTo")} *
                      </Text>
                      <TextInput
                        ref={(el) => {
                          inputRefs.current.goingTo = el;
                        }}
                        style={[
                          styles.input,
                          checkinErrors.goingTo && styles.inputError,
                        ]}
                        value={regGoingTo}
                        onChangeText={(v) => {
                          setRegGoingTo(v);
                          clearCheckinError("goingTo");
                        }}
                        placeholder="Next stop"
                        placeholderTextColor="#A1A1AA"
                      />
                      {checkinErrors.goingTo ? (
                        <Text style={styles.fieldErrText}>{checkinErrors.goingTo}</Text>
                      ) : null}
                    </View>
                  </View>

                  <View
                    onLayout={(e) => {
                      fieldYRef.current.vehicleNumber = e.nativeEvent.layout.y;
                    }}
                  >
                    <View style={styles.vehHeader}>
                      <Text
                        style={[
                          styles.label,
                          { marginTop: 0, marginBottom: 0 },
                          checkinErrors.vehicleNumber && styles.labelError,
                        ]}
                      >
                        {regNoVehicle ? t("records.vehicle") : `${t("records.vehicle")} *`}
                      </Text>
                      <Pressable
                        onPress={() => {
                          const next = !regNoVehicle;
                          setRegNoVehicle(next);
                          if (next) setRegVehicle("");
                          clearCheckinError("vehicleNumber");
                        }}
                        style={styles.noVehCheckRow}
                      >
                        <View
                          style={[
                            styles.checkbox,
                            regNoVehicle && styles.checkboxChecked,
                          ]}
                        >
                          {regNoVehicle ? <Check size={10} color="#FFFFFF" /> : null}
                        </View>
                        <Text style={styles.noVehText}>{t("drawer.noVehicle")}</Text>
                      </Pressable>
                    </View>
                    <TextInput
                      ref={(el) => {
                        inputRefs.current.vehicleNumber = el;
                      }}
                      editable={!regNoVehicle}
                      style={[
                        styles.input,
                        regNoVehicle && { backgroundColor: "#F4F4F5", color: "#71717A" },
                        checkinErrors.vehicleNumber && styles.inputError,
                      ]}
                      value={regVehicle}
                      autoCapitalize="characters"
                      onChangeText={(v) => {
                        setRegVehicle(v.toUpperCase());
                        clearCheckinError("vehicleNumber");
                      }}
                      placeholder={regNoVehicle ? t("records.noVehicle") : "UK07AB1234"}
                      placeholderTextColor="#A1A1AA"
                    />
                    {checkinErrors.vehicleNumber ? (
                      <Text style={styles.fieldErrText}>
                        {checkinErrors.vehicleNumber}
                      </Text>
                    ) : null}
                  </View>

                  <View
                    onLayout={(e) => {
                      fieldYRef.current.idType = e.nativeEvent.layout.y;
                    }}
                  >
                    <Text
                      style={[
                        styles.label,
                        checkinErrors.idType && styles.labelError,
                      ]}
                    >
                      {t("records.idType")} *
                    </Text>
                    <View style={styles.chipsWrap}>
                      {REGISTER_ID_TYPES.map((opt) => (
                        <Pressable
                          key={opt.value}
                          onPress={() => {
                            setRegIdType(opt.value);
                            clearCheckinError("idType");
                            if (!isStaffIdBackRequired(opt.value)) {
                              clearCheckinError("idBackPath");
                            }
                          }}
                          style={[
                            styles.chip,
                            regIdType === opt.value && styles.chipActive,
                          ]}
                        >
                          <Text
                            style={[
                              styles.chipText,
                              regIdType === opt.value && styles.chipTextActive,
                            ]}
                          >
                            {opt.label.toUpperCase()}
                          </Text>
                        </Pressable>
                      ))}
                    </View>
                    {checkinErrors.idType ? (
                      <Text style={styles.fieldErrText}>{checkinErrors.idType}</Text>
                    ) : null}
                  </View>

                  <View
                    style={[styles.twoCol, { marginTop: 10, marginBottom: 10 }]}
                    onLayout={(e) => {
                      rowYRef.current.idPhotosRow = e.nativeEvent.layout.y;
                    }}
                  >
                    <View style={styles.colField}>
                      <Pressable
                        disabled={uploadingKyc !== null}
                        onPress={() => setPhotoPromptSide("front")}
                        style={[
                          styles.uploadCard,
                          Boolean(checkinErrors.idFrontPath) && styles.uploadCardError,
                        ]}
                      >
                        <Text
                          style={[
                            styles.uploadLbl,
                            Boolean(checkinErrors.idFrontPath) && styles.labelError,
                          ]}
                        >
                          {t("drawer.idFront")}
                        </Text>
                        {idFrontPreviewUri ? (
                          <Image
                            source={{ uri: idFrontPreviewUri }}
                            style={styles.uploadPreview}
                            resizeMode="cover"
                          />
                        ) : (
                          <View style={styles.uploadPlaceholder}>
                            <Text style={styles.uploadPlaceholderTxt}>
                              {uploadingKyc === "front"
                                ? t("drawer.uploading")
                                : t("drawer.tapUpload")}
                            </Text>
                          </View>
                        )}
                        <Text style={styles.uploadStatus}>
                          {uploadingKyc === "front"
                            ? t("drawer.uploading")
                            : regIdFrontPath
                              ? t("drawer.uploaded")
                              : t("drawer.choosePhoto")}
                        </Text>
                      </Pressable>
                      {checkinErrors.idFrontPath ? (
                        <Text style={styles.fieldErrText}>
                          {checkinErrors.idFrontPath}
                        </Text>
                      ) : null}
                    </View>

                    <View style={styles.colField}>
                      <Pressable
                        disabled={uploadingKyc !== null}
                        onPress={() => setPhotoPromptSide("back")}
                        style={[
                          styles.uploadCard,
                          Boolean(checkinErrors.idBackPath) && styles.uploadCardError,
                        ]}
                      >
                        <Text
                          style={[
                            styles.uploadLbl,
                            Boolean(checkinErrors.idBackPath) && styles.labelError,
                          ]}
                        >
                          {isStaffIdBackRequired(regIdType)
                            ? t("drawer.idBackReq")
                            : t("drawer.idBackOpt")}
                        </Text>
                        {idBackPreviewUri ? (
                          <Image
                            source={{ uri: idBackPreviewUri }}
                            style={styles.uploadPreview}
                            resizeMode="cover"
                          />
                        ) : (
                          <View style={styles.uploadPlaceholder}>
                            <Text style={styles.uploadPlaceholderTxt}>
                              {uploadingKyc === "back"
                                ? t("drawer.uploading")
                                : t("drawer.tapUpload")}
                            </Text>
                          </View>
                        )}
                        <Text style={styles.uploadStatus}>
                          {uploadingKyc === "back"
                            ? t("drawer.uploading")
                            : regIdBackPath
                              ? t("drawer.uploaded")
                              : t("drawer.choosePhoto")}
                        </Text>
                      </Pressable>
                      {checkinErrors.idBackPath ? (
                        <Text style={styles.fieldErrText}>
                          {checkinErrors.idBackPath}
                        </Text>
                      ) : null}
                    </View>
                  </View>

                  <View
                    onLayout={(e) => {
                      fieldYRef.current.signature = e.nativeEvent.layout.y;
                    }}
                  >
                    <StaffSignaturePad
                      ref={sigPadRef}
                      strokes={sigStrokes}
                      onChangeStrokes={(next) => {
                        setSigStrokes(next);
                        setSigDirty(true);
                        if (next.length > 0) clearCheckinError("signature");
                      }}
                      label={t("drawer.signatureLabel")}
                      clearLabel={t("drawer.signatureClear")}
                      hint={t("drawer.signatureHint")}
                      hasError={Boolean(checkinErrors.signature)}
                      errorText={checkinErrors.signature}
                    />
                  </View>

                  {/* Additional Co-Guests (Unmarried Couples / Groups) */}
                  <View style={{ marginTop: 12, gap: 10 }}>
                    {directCoGuests.map((cg, idx) => (
                      <View
                        key={cg.localId}
                        style={{
                          borderWidth: 1,
                          borderColor: SARAI_COLORS.canvasDark,
                          backgroundColor: "#FAFAFA",
                          padding: 12,
                          gap: 8,
                        }}
                      >
                        <View
                          style={{
                            flexDirection: "row",
                            justifyContent: "space-between",
                            alignItems: "center",
                            borderBottomWidth: 1,
                            borderBottomColor: "#E4E4E7",
                            paddingBottom: 6,
                          }}
                        >
                          <Text
                            style={{
                              fontFamily: "JetBrainsMono_700Bold",
                              fontSize: 10,
                              letterSpacing: 1.1,
                              color: SARAI_COLORS.inkPrimary,
                            }}
                          >
                            {t("m6.guestNum", { num: idx + 2 })}
                          </Text>
                          <Pressable onPress={() => handleRemoveDirectCoGuest(cg.localId)}>
                            <Text
                              style={{
                                fontFamily: "JetBrainsMono_700Bold",
                                fontSize: 9,
                                color: SARAI_COLORS.crimsonAccent,
                              }}
                            >
                              {t("m6.removeGuest")}
                            </Text>
                          </Pressable>
                        </View>

                        <View>
                          <Text style={styles.label}>{t("m6.coGuestName")}</Text>
                          <TextInput
                            style={styles.input}
                            value={cg.fullName}
                            onChangeText={(txt) =>
                              updateDirectCoGuest(cg.localId, { fullName: txt })
                            }
                            placeholder="Full Name"
                            placeholderTextColor="#A1A1AA"
                          />
                        </View>

                        <View>
                          <Text style={styles.label}>{t("records.idType")}</Text>
                          <View style={styles.chipsWrap}>
                            {REGISTER_ID_TYPES.map((opt) => (
                              <Pressable
                                key={opt.value}
                                onPress={() =>
                                  updateDirectCoGuest(cg.localId, { idType: opt.value })
                                }
                                style={[
                                  styles.chip,
                                  cg.idType === opt.value && styles.chipActive,
                                ]}
                              >
                                <Text
                                  style={[
                                    styles.chipText,
                                    cg.idType === opt.value && styles.chipTextActive,
                                  ]}
                                >
                                  {opt.label}
                                </Text>
                              </Pressable>
                            ))}
                          </View>
                        </View>

                        <View style={styles.twoCol}>
                          <Pressable
                            disabled={uploadingCoKyc}
                            onPress={() =>
                              setCoPhotoPrompt({ localId: cg.localId, side: "front" })
                            }
                            style={[
                              styles.colField,
                              {
                                borderWidth: 1,
                                borderColor: SARAI_COLORS.canvasDark,
                                backgroundColor: "#FFFFFF",
                                padding: 8,
                                alignItems: "center",
                                justifyContent: "center",
                                minHeight: 54,
                              },
                            ]}
                          >
                            {cg.idFrontPreview ? (
                              <Image
                                source={{ uri: cg.idFrontPreview }}
                                style={{ width: "100%", height: 52, marginBottom: 4 }}
                                resizeMode="cover"
                              />
                            ) : null}
                            <Text
                              style={{
                                fontFamily: "JetBrainsMono_700Bold",
                                fontSize: 9,
                                color: SARAI_COLORS.inkPrimary,
                              }}
                            >
                              {cg.idFrontPath ? `✓ ${t("records.idFront")}` : t("records.idFront")}
                            </Text>
                          </Pressable>

                          <Pressable
                            disabled={uploadingCoKyc}
                            onPress={() =>
                              setCoPhotoPrompt({ localId: cg.localId, side: "back" })
                            }
                            style={[
                              styles.colField,
                              {
                                borderWidth: 1,
                                borderColor: SARAI_COLORS.canvasDark,
                                backgroundColor: "#FFFFFF",
                                padding: 8,
                                alignItems: "center",
                                justifyContent: "center",
                                minHeight: 54,
                              },
                            ]}
                          >
                            {cg.idBackPreview ? (
                              <Image
                                source={{ uri: cg.idBackPreview }}
                                style={{ width: "100%", height: 52, marginBottom: 4 }}
                                resizeMode="cover"
                              />
                            ) : null}
                            <Text
                              style={{
                                fontFamily: "JetBrainsMono_700Bold",
                                fontSize: 9,
                                color: SARAI_COLORS.inkPrimary,
                              }}
                            >
                              {cg.idBackPath ? `✓ ${t("records.idBack")}` : t("records.idBack")}
                            </Text>
                          </Pressable>
                        </View>

                        <StaffSignaturePad
                          ref={(el) => {
                            directCoSigRefs.current[cg.localId] = el;
                          }}
                          strokes={cg.sigStrokes}
                          onChangeStrokes={(next) =>
                            updateDirectCoGuest(cg.localId, {
                              sigStrokes: next,
                              sigDirty: next.length > 0,
                            })
                          }
                          label={t("drawer.signatureLabel")}
                          clearLabel={t("drawer.signatureClear")}
                          hint={t("drawer.signatureHint")}
                        />
                      </View>
                    ))}

                    <Text
                      style={{
                        fontFamily: "JetBrainsMono_500Medium",
                        fontSize: 9.5,
                        color: SARAI_COLORS.inkSecondary,
                      }}
                    >
                      {t("m6.coGuestHint")}
                    </Text>
                    <Pressable
                      onPress={handleAddDirectCoGuest}
                      style={{
                        borderWidth: 1,
                        borderColor: SARAI_COLORS.canvasDark,
                        backgroundColor: "#FFFFFF",
                        paddingVertical: 11,
                        alignItems: "center",
                      }}
                    >
                      <Text
                        style={{
                          fontFamily: "JetBrainsMono_700Bold",
                          fontSize: 10.5,
                          letterSpacing: 1,
                          color: SARAI_COLORS.inkPrimary,
                        }}
                      >
                        {t("m6.addGuestBtn")}
                      </Text>
                    </Pressable>
                  </View>

                  <Text style={styles.sectionDivider}>
                    {t("drawer.financialsSection")}
                  </Text>

                  <View
                    onLayout={(e) => {
                      rowYRef.current.tariffRow = e.nativeEvent.layout.y;
                      fieldYRef.current.tariff = e.nativeEvent.layout.y;
                    }}
                  >
                    <Text
                      style={[
                        styles.label,
                        checkinErrors.tariff && styles.labelError,
                      ]}
                    >
                      {t("drawer.tariff")}
                    </Text>
                    <TextInput
                      ref={(el) => {
                        inputRefs.current.tariff = el;
                      }}
                      style={[
                        styles.input,
                        checkinErrors.tariff && styles.inputError,
                      ]}
                      value={tariff}
                      keyboardType="number-pad"
                      onChangeText={(v) => {
                        setTariff(v.replace(/[^0-9.]/g, ""));
                        clearCheckinError("tariff");
                      }}
                    />
                    {checkinErrors.tariff ? (
                      <Text style={styles.fieldErrText}>{checkinErrors.tariff}</Text>
                    ) : null}
                  </View>

                  {isBelowFloor ? (
                    <Text style={styles.floorWarn}>
                      {t("drawer.floorWarn", { floor: activeSeasonFloor })}
                    </Text>
                  ) : null}

                  <View
                    onLayout={(e) => {
                      fieldYRef.current.advancePaid = e.nativeEvent.layout.y;
                    }}
                  >
                    <Text
                      style={[
                        styles.label,
                        checkinErrors.advancePaid && styles.labelError,
                      ]}
                    >
                      {t("drawer.advance")}
                    </Text>
                    <TextInput
                      ref={(el) => {
                        inputRefs.current.advancePaid = el;
                      }}
                      style={[
                        styles.input,
                        checkinErrors.advancePaid && styles.inputError,
                      ]}
                      value={advancePaid}
                      keyboardType="number-pad"
                      onChangeText={(v) => {
                        setAdvancePaid(v.replace(/[^0-9.]/g, ""));
                        clearCheckinError("advancePaid");
                      }}
                    />
                    {checkinErrors.advancePaid ? (
                      <Text style={styles.fieldErrText}>
                        {checkinErrors.advancePaid}
                      </Text>
                    ) : null}
                  </View>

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

                  <View
                    onLayout={(e) => {
                      fieldYRef.current.returnCode = e.nativeEvent.layout.y;
                    }}
                  >
                    <Text
                      style={[
                        styles.label,
                        { marginTop: 10 },
                        checkinErrors.returnCode && styles.labelError,
                      ]}
                    >
                      {t("drawer.returnCode")}
                    </Text>
                    <TextInput
                      ref={(el) => {
                        inputRefs.current.returnCode = el;
                      }}
                      style={[
                        styles.input,
                        checkinErrors.returnCode && styles.inputError,
                      ]}
                      value={returnCodeInput}
                      autoCapitalize="characters"
                      onChangeText={(v) => {
                        setReturnCodeInput(v);
                        clearCheckinError("returnCode");
                      }}
                      placeholder="SARAI-XXXXXX"
                      placeholderTextColor="#A1A1AA"
                    />
                    {checkinErrors.returnCode ? (
                      <Text style={styles.fieldErrText}>
                        {checkinErrors.returnCode}
                      </Text>
                    ) : null}
                  </View>

                  {/* Internal Staff Note & Multi-Room Group Allocation */}
                  <View style={{ marginBottom: 12 }}>
                    <Text style={styles.label}>
                      {t("m6.staffNoteLabel")} · {t("m6.staffNotePrivate")}
                    </Text>
                    <TextInput
                      style={[styles.input, { minHeight: 46 }]}
                      value={directStaffNote}
                      onChangeText={setDirectStaffNote}
                      multiline
                      placeholder={t("m6.staffNotePlaceholder")}
                      placeholderTextColor="#A1A1AA"
                    />
                  </View>

                  {extraRooms.map((er, idx) => (
                    <View
                      key={er.room_id}
                      style={{
                        borderWidth: 1,
                        borderColor: SARAI_COLORS.canvasDark,
                        backgroundColor: "#FAFAFA",
                        padding: 8,
                        marginBottom: 8,
                        gap: 6,
                      }}
                    >
                      <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
                        <Text style={{ fontFamily: "JetBrainsMono_700Bold", fontSize: 10 }}>
                          RM {er.room_label}
                        </Text>
                        <Pressable
                          onPress={() =>
                            setExtraRooms((prev) => prev.filter((_, i) => i !== idx))
                          }
                        >
                          <Text style={{ fontFamily: "JetBrainsMono_700Bold", fontSize: 9, color: SARAI_COLORS.crimsonAccent }}>
                            {t("m6.removeRoom")}
                          </Text>
                        </Pressable>
                      </View>
                      <Text style={styles.label}>
                        {t("m6.roomTariffLabel", { room: er.room_label })}
                      </Text>
                      <TextInput
                        style={styles.input}
                        value={er.tariff}
                        keyboardType="numeric"
                        onChangeText={(val) =>
                          setExtraRooms((prev) =>
                            prev.map((item, i) => (i === idx ? { ...item, tariff: val } : item)),
                          )
                        }
                      />
                    </View>
                  ))}

                  {(detail?.available_rooms ?? []).filter(
                    (r) => r.id !== roomId && !extraRooms.some((er) => er.room_id === r.id),
                  ).length > 0 ? (
                    <View style={{ marginBottom: 12 }}>
                      <Pressable
                        onPress={() => setShowAddExtraRoom((p) => !p)}
                        style={{
                          borderWidth: 1,
                          borderColor: SARAI_COLORS.canvasDark,
                          paddingVertical: 9,
                          alignItems: "center",
                        }}
                      >
                        <Text style={{ fontFamily: "JetBrainsMono_700Bold", fontSize: 9.5, color: SARAI_COLORS.inkPrimary }}>
                          {showAddExtraRoom ? t("common.close") : t("m6.addAnotherRoom")}
                        </Text>
                      </Pressable>
                      {showAddExtraRoom ? (
                        <View style={[styles.chipsWrap, { marginTop: 8 }]}>
                          {(detail?.available_rooms ?? [])
                            .filter(
                              (r) =>
                                r.id !== roomId && !extraRooms.some((er) => er.room_id === r.id),
                            )
                            .map((r) => {
                              const fl =
                                detail?.active_season === "peak_season"
                                  ? r.floor_rate_peak_season
                                  : r.floor_rate_off_season;
                              return (
                                <Pressable
                                  key={r.id}
                                  onPress={() => {
                                    setExtraRooms((prev) => [
                                      ...prev,
                                      {
                                        room_id: r.id,
                                        room_label: r.label,
                                        tariff: String(fl || Number.parseFloat(tariff) || 2000),
                                      },
                                    ]);
                                    setShowAddExtraRoom(false);
                                  }}
                                  style={styles.chip}
                                >
                                  <Text style={styles.chipText}>RM {r.label}</Text>
                                </Pressable>
                              );
                            })}
                        </View>
                      ) : null}
                    </View>
                  ) : null}

                  {serverError ? (
                    <View style={styles.errorBox}>
                      <Text style={styles.errorText}>{serverError}</Text>
                    </View>
                  ) : null}

                  <Pressable
                    disabled={
                      preparingReview ||
                      uploadingKyc !== null ||
                      detail?.room.status === "maintenance"
                    }
                    onPress={() => void handleProceedToReview()}
                    style={[
                      styles.primaryBtn,
                      (preparingReview ||
                        uploadingKyc !== null ||
                        detail?.room.status === "maintenance") && { opacity: 0.45 },
                    ]}
                  >
                    {preparingReview ? (
                      <ActivityIndicator color="#FFFFFF" />
                    ) : (
                      <Text style={styles.primaryBtnText}>
                        {t("drawer.reviewCheckinBtn")}
                      </Text>
                    )}
                  </Pressable>
                </View>
              ) : (
                /* ================= + BOOKING TAB ================= */
                <View
                  style={styles.sectionBox}
                  onLayout={(e) => {
                    sectionYRef.current = e.nativeEvent.layout.y;
                  }}
                >
                  {(() => {
                    const roomBookings = (detail?.upcoming_bookings ?? []).filter(
                      (b) => b.room_id === roomId,
                    );
                    if (roomBookings.length === 0) return null;
                    return (
                      <View style={{ marginBottom: 10, gap: 6 }}>
                        <Text style={styles.label}>
                          {t("drawer.upcomingOnRoom", {
                            room: roomLabel,
                            count: roomBookings.length,
                          })}
                        </Text>
                        {roomBookings.map((b) => (
                          <View
                            key={b.id}
                            style={{
                              borderWidth: 1,
                              borderColor: SARAI_COLORS.dividerLight,
                              backgroundColor: "#FAFAFA",
                              padding: 9,
                              flexDirection: "row",
                              justifyContent: "space-between",
                              alignItems: "center",
                            }}
                          >
                            <View style={{ flex: 1 }}>
                              <Text
                                style={{
                                  fontFamily: "PlusJakartaSans_700Bold",
                                  fontSize: 12,
                                  color: SARAI_COLORS.inkPrimary,
                                }}
                              >
                                {b.guest_name}
                              </Text>
                              <Text
                                style={{
                                  fontFamily: "JetBrainsMono_500Medium",
                                  fontSize: 10,
                                  color: SARAI_COLORS.inkSecondary,
                                }}
                              >
                                {b.check_in_date} → {b.planned_checkout_date}
                              </Text>
                            </View>
                            <Text
                              style={{
                                fontFamily: "JetBrainsMono_700Bold",
                                fontSize: 10.5,
                                color: SARAI_COLORS.inkPrimary,
                              }}
                            >
                              ₹{b.quoted_tariff} · Adv ₹{b.advance_paid}
                            </Text>
                          </View>
                        ))}
                      </View>
                    );
                  })()}
                  <View
                    onLayout={(e) => {
                      fieldYRef.current.guestName = e.nativeEvent.layout.y;
                    }}
                  >
                    <Text
                      style={[
                        styles.label,
                        bookingErrors.guestName && styles.labelError,
                      ]}
                    >
                      {t("drawer.guestName")}
                    </Text>
                    <TextInput
                      ref={(el) => {
                        inputRefs.current.guestName = el;
                      }}
                      style={[
                        styles.input,
                        bookingErrors.guestName && styles.inputError,
                      ]}
                      value={guestName}
                      onChangeText={(v) => {
                        setGuestName(v);
                        clearBookingError("guestName");
                      }}
                      placeholder="Full name"
                      placeholderTextColor="#A1A1AA"
                    />
                    {bookingErrors.guestName ? (
                      <Text style={styles.fieldErrText}>{bookingErrors.guestName}</Text>
                    ) : null}
                  </View>

                  <View
                    onLayout={(e) => {
                      fieldYRef.current.guestPhone = e.nativeEvent.layout.y;
                    }}
                  >
                    <Text
                      style={[
                        styles.label,
                        bookingErrors.guestPhone && styles.labelError,
                      ]}
                    >
                      {t("drawer.phone")}
                    </Text>
                    <TextInput
                      ref={(el) => {
                        inputRefs.current.guestPhone = el;
                      }}
                      style={[
                        styles.input,
                        bookingErrors.guestPhone && styles.inputError,
                      ]}
                      value={guestPhone}
                      onChangeText={(v) => {
                        setGuestPhone(v.replace(/[^0-9]/g, "").slice(0, 10));
                        clearBookingError("guestPhone");
                      }}
                      placeholder="9876543210"
                      placeholderTextColor="#A1A1AA"
                      keyboardType="phone-pad"
                      maxLength={10}
                    />
                    {bookingErrors.guestPhone ? (
                      <Text style={styles.fieldErrText}>{bookingErrors.guestPhone}</Text>
                    ) : null}
                  </View>

                  <View
                    style={styles.twoCol}
                    onLayout={(e) => {
                      rowYRef.current.bookingArrivalRow = e.nativeEvent.layout.y;
                    }}
                  >
                    <View style={styles.colField}>
                      <Text
                        style={[
                          styles.label,
                          bookingErrors.bookingArrivalDate && styles.labelError,
                        ]}
                      >
                        ARRIVAL DATE
                      </Text>
                      <Pressable
                        onPress={() =>
                          setDtPicker({
                            kind: "bookingArrival",
                            mode: "date",
                            title: "ARRIVAL DATE",
                            value: bookingArrivalDate || addDaysToIstDate(0),
                            minDate: addDaysToIstDate(0),
                          })
                        }
                        style={[
                          styles.dtPickerBtn,
                          bookingErrors.bookingArrivalDate && styles.inputError,
                        ]}
                      >
                        <CalendarDays
                          size={13}
                          color={
                            bookingErrors.bookingArrivalDate
                              ? "#DC2626"
                              : SARAI_COLORS.inkPrimary
                          }
                        />
                        <Text
                          style={[
                            styles.dtPickerBtnText,
                            bookingErrors.bookingArrivalDate && { color: "#DC2626" },
                          ]}
                        >
                          {bookingArrivalDate || "YYYY-MM-DD"}
                        </Text>
                      </Pressable>
                      {bookingErrors.bookingArrivalDate ? (
                        <Text style={styles.fieldErrText}>
                          {bookingErrors.bookingArrivalDate}
                        </Text>
                      ) : null}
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

                  <View
                    style={styles.twoCol}
                    onLayout={(e) => {
                      rowYRef.current.bookingTariffRow = e.nativeEvent.layout.y;
                    }}
                  >
                    <View style={styles.colField}>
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

                    <View style={styles.colField}>
                      <Text
                        style={[
                          styles.label,
                          bookingErrors.tariff && styles.labelError,
                        ]}
                      >
                        {t("drawer.tariff")}
                      </Text>
                      <TextInput
                        ref={(el) => {
                          inputRefs.current.tariff = el;
                        }}
                        style={[
                          styles.input,
                          bookingErrors.tariff && styles.inputError,
                        ]}
                        value={tariff}
                        keyboardType="number-pad"
                        onChangeText={(v) => {
                          setTariff(v.replace(/[^0-9.]/g, ""));
                          clearBookingError("tariff");
                        }}
                      />
                      {bookingErrors.tariff ? (
                        <Text style={styles.fieldErrText}>{bookingErrors.tariff}</Text>
                      ) : null}
                    </View>
                  </View>

                  {isBelowFloor ? (
                    <Text style={styles.floorWarn}>
                      {t("drawer.floorWarn", { floor: activeSeasonFloor })}
                    </Text>
                  ) : null}

                  <View
                    onLayout={(e) => {
                      fieldYRef.current.advancePaid = e.nativeEvent.layout.y;
                    }}
                  >
                    <Text
                      style={[
                        styles.label,
                        bookingErrors.advancePaid && styles.labelError,
                      ]}
                    >
                      {t("drawer.advance")}
                    </Text>
                    <TextInput
                      ref={(el) => {
                        inputRefs.current.advancePaid = el;
                      }}
                      style={[
                        styles.input,
                        bookingErrors.advancePaid && styles.inputError,
                      ]}
                      value={advancePaid}
                      keyboardType="number-pad"
                      onChangeText={(v) => {
                        setAdvancePaid(v.replace(/[^0-9.]/g, ""));
                        clearBookingError("advancePaid");
                      }}
                    />
                    {bookingErrors.advancePaid ? (
                      <Text style={styles.fieldErrText}>
                        {bookingErrors.advancePaid}
                      </Text>
                    ) : null}
                  </View>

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

                  {serverError ? (
                    <View style={[styles.errorBox, { marginTop: 10 }]}>
                      <Text style={styles.errorText}>{serverError}</Text>
                    </View>
                  ) : null}

                  <Pressable
                    disabled={submitting || detail?.room.status === "maintenance"}
                    onPress={() => void handleCreateRoomBooking()}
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
                        {t("drawer.saveBookingBtn", { room: roomLabel })}
                      </Text>
                    )}
                  </Pressable>
                </View>
              )}
                </>
              )}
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

        {/* Fullscreen Zoom Modal for ID / Signature Preview */}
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
              <Image
                source={{ uri: zoomUri }}
                style={styles.zoomImg}
                resizeMode="contain"
              />
            ) : null}
          </View>
        </Modal>
        <SaraiDateTimePickerModal
          visible={dtPicker !== null}
          mode={dtPicker?.mode ?? "date"}
          title={dtPicker?.title ?? ""}
          value={dtPicker?.value ?? addDaysToIstDate(0)}
          minDate={dtPicker?.minDate}
          onSelect={(nextVal) => {
            if (!dtPicker) return;
            if (dtPicker.kind === "checkin") {
              setRegCheckinLocal(nextVal);
              clearCheckinError("checkinDatetimeLocal");
            } else if (dtPicker.kind === "checkout") {
              setRegCheckoutLocal(nextVal);
              clearCheckinError("checkoutDatetimeLocal");
            } else if (dtPicker.kind === "amendCheckout") {
              setAmendCheckoutDate(nextVal);
              clearAmendError("amendCheckoutDate");
            } else if (dtPicker.kind === "bookingArrival") {
              setBookingArrivalDate(nextVal);
              clearBookingError("bookingArrivalDate");
            }
          }}
          onClose={() => setDtPicker(null)}
        />

        <PhotoSourceModal
          visible={photoPromptSide !== null || coPhotoPrompt !== null}
          title={
            (coPhotoPrompt?.side ?? photoPromptSide) === "back"
              ? t("photo.titleBack")
              : t("photo.titleFront")
          }
          onPickAsset={(picked) => {
            if (coPhotoPrompt) {
              void handleUploadCoGuestKyc(
                coPhotoPrompt.localId,
                coPhotoPrompt.side,
                picked,
              );
            } else {
              const side = photoPromptSide ?? "front";
              void handleUploadStaffKyc(side, picked);
            }
          }}
          onError={(errMsg) => {
            if (coPhotoPrompt) {
              setServerError(errMsg);
            } else if (photoPromptSide === "back") {
              setCheckinErrors((p) => ({ ...p, idBackPath: errMsg }));
            } else {
              setCheckinErrors((p) => ({ ...p, idFrontPath: errMsg }));
            }
          }}
          onClose={() => {
            setPhotoPromptSide(null);
            setCoPhotoPrompt(null);
          }}
        />
        <ManualOrderModal
          visible={manualOrderOpen}
          hotelId={hotelId}
          roomId={roomId}
          roomLabel={roomLabel}
          menuItems={detail?.hotel_menu_items ?? []}
          onCreated={async () => {
            await onMutated();
            await loadDetail();
          }}
          onClose={() => setManualOrderOpen(false)}
        />

        <OrderActionsModal
          visible={Boolean(moreOrderTarget)}
          hotelId={hotelId}
          order={moreOrderTarget}
          onUpdated={async () => {
            await onMutated();
            await loadDetail();
          }}
          onClose={() => setMoreOrderTarget(null)}
        />

        <EditCheckinRecordModal
          visible={editRecordOpen && Boolean(stay)}
          hotelId={hotelId}
          record={
            stay
              ? {
                  stay_id: stay.id,
                  room_label: roomLabel,
                  guest_name: stay.guest_name,
                  guest_phone_e164: stay.guest_phone_e164,
                  father_name: stay.father_name ?? null,
                  nationality: stay.nationality ?? null,
                  guest_address: stay.guest_address ?? null,
                  coming_from: stay.coming_from ?? null,
                  going_to: stay.going_to ?? null,
                  vehicle_number: stay.vehicle_number ?? null,
                  id_type: stay.id_type ?? null,
                  id_front_path: stay.id_front_path ?? null,
                  id_back_path: stay.id_back_path ?? null,
                  signature_path: stay.signature_path ?? null,
                  men_count: stay.men_count ?? 0,
                  women_count: stay.women_count ?? 0,
                  boys_count: stay.boys_count ?? 0,
                  girls_count: stay.girls_count ?? 0,
                  staff_note: stay.staff_note ?? null,
                  additional_guests: stay.additional_guests ?? [],
                }
              : null
          }
          onClose={() => setEditRecordOpen(false)}
          onSaved={async () => {
            await onMutated();
            await loadDetail();
          }}
        />

        <AddRoomsToGroupModal
          visible={addRoomModalOpen && Boolean(stay)}
          hotelId={hotelId}
          stayId={stay?.id ?? null}
          roomId={roomId}
          roomLabel={roomLabel}
          guestName={stay?.guest_name ?? ""}
          availableRooms={detail?.available_rooms ?? []}
          activeSeason={detail?.active_season ?? "off_season"}
          onClose={() => setAddRoomModalOpen(false)}
          onAdded={async () => {
            await onMutated();
            await loadDetail();
          }}
        />
      </SafeAreaView>
    </Modal>
  );
}

function ReviewItem({
  label,
  value,
  mono,
}: {
  label: string;
  value: string;
  mono?: boolean;
}) {
  return (
    <View style={styles.reviewMetaItem}>
      <Text style={styles.reviewK}>{label}</Text>
      <Text style={[styles.reviewV, mono && styles.reviewVMono]}>{value}</Text>
    </View>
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
  tabRow: { flexDirection: "row", gap: 4, marginBottom: 12 },
  tabPill: {
    flex: 1,
    borderWidth: 1,
    borderColor: SARAI_COLORS.dividerLight,
    paddingVertical: 8,
    paddingHorizontal: 2,
    alignItems: "center",
    borderRadius: SARAI_RADIUS.none,
  },
  tabPillActive: {
    backgroundColor: SARAI_COLORS.canvasDark,
    borderColor: SARAI_COLORS.canvasDark,
  },
  tabPillText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 9,
    color: SARAI_COLORS.inkPrimary,
  },
  tabPillTextActive: { color: "#FFFFFF" },
  sectionBox: { gap: 4 },
  sectionDivider: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 10,
    letterSpacing: 1.4,
    color: SARAI_COLORS.inkPrimary,
    borderBottomWidth: 1,
    borderBottomColor: SARAI_COLORS.inkPrimary,
    paddingBottom: 5,
    marginTop: 8,
    marginBottom: 8,
  },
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
    letterSpacing: 1.1,
    color: SARAI_COLORS.inkSecondary,
    marginBottom: 5,
    marginTop: 4,
  },
  labelError: {
    color: "#DC2626",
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
    minWidth: 0,
  },
  inputError: {
    borderColor: "#DC2626",
    borderWidth: 1.5,
    backgroundColor: "#FEF2F2",
    marginBottom: 3,
  },
  fieldErrText: {
    fontFamily: "PlusJakartaSans_600SemiBold",
    fontSize: 11,
    color: "#DC2626",
    marginBottom: 8,
  },
  helperMono: {
    fontFamily: "JetBrainsMono_500Medium",
    fontSize: 10,
    color: SARAI_COLORS.inkSecondary,
    marginBottom: 8,
  },
  twoCol: { flexDirection: "row", gap: 8, width: "100%" },
  colField: { flex: 1, minWidth: 0, overflow: "hidden" },
  dtPickerBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    borderWidth: 1,
    borderColor: SARAI_COLORS.canvasDark,
    backgroundColor: "#FFFFFF",
    paddingHorizontal: 10,
    height: 40,
    marginBottom: 8,
    borderRadius: SARAI_RADIUS.none,
  },
  dtPickerBtnText: {
    flex: 1,
    fontFamily: "JetBrainsMono_600SemiBold",
    fontSize: 11,
    color: SARAI_COLORS.inkPrimary,
    fontVariant: ["tabular-nums"],
  },
  demoBox: {
    borderWidth: 1,
    borderColor: SARAI_COLORS.canvasDark,
    backgroundColor: "#FAFAFA",
    padding: 10,
    marginTop: 4,
    marginBottom: 8,
    borderRadius: SARAI_RADIUS.none,
  },
  demoBoxError: {
    borderColor: "#DC2626",
    borderWidth: 1.5,
    backgroundColor: "#FEF2F2",
  },
  demoHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 8,
  },
  demoTotalBadge: {
    backgroundColor: SARAI_COLORS.canvasDark,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: SARAI_RADIUS.none,
  },
  demoTotalText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 9.5,
    letterSpacing: 0.7,
    color: "#FFFFFF",
    fontVariant: ["tabular-nums"],
  },
  demoGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  demoCell: {
    width: "48%",
    flexGrow: 1,
  },
  demoCellLbl: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 8.5,
    letterSpacing: 0.9,
    color: SARAI_COLORS.inkSecondary,
    marginBottom: 4,
  },
  vehHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginTop: 4,
    marginBottom: 5,
    gap: 8,
  },
  noVehCheckRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  checkbox: {
    width: 15,
    height: 15,
    borderWidth: 1.5,
    borderColor: SARAI_COLORS.inkPrimary,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#FFFFFF",
  },
  checkboxChecked: {
    backgroundColor: SARAI_COLORS.canvasDark,
  },
  noVehText: {
    fontFamily: "PlusJakartaSans_600SemiBold",
    fontSize: 11,
    color: SARAI_COLORS.inkPrimary,
  },
  uploadCard: {
    borderWidth: 1,
    borderColor: SARAI_COLORS.inkPrimary,
    backgroundColor: "#FAFAFA",
    padding: 8,
  },
  uploadCardError: {
    borderColor: "#DC2626",
    borderWidth: 1.5,
    backgroundColor: "#FEF2F2",
  },
  uploadLbl: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 9,
    color: SARAI_COLORS.inkPrimary,
    marginBottom: 6,
  },
  uploadPreview: {
    width: "100%",
    height: 76,
    borderWidth: 1,
    borderColor: "#D4D4D8",
    marginBottom: 5,
    backgroundColor: "#FFFFFF",
  },
  uploadPlaceholder: {
    width: "100%",
    height: 76,
    borderWidth: 1,
    borderStyle: "dashed",
    borderColor: "#A1A1AA",
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#FFFFFF",
    marginBottom: 5,
  },
  uploadPlaceholderTxt: {
    fontFamily: "JetBrainsMono_600SemiBold",
    fontSize: 9,
    color: "#71717A",
  },
  uploadStatus: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 9,
    color: "#059669",
  },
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
  checkoutEditRow: { flexDirection: "row", gap: 8, marginBottom: 6 },
  nightAdjustBtn: {
    flex: 1,
    borderWidth: 1,
    borderColor: SARAI_COLORS.inkPrimary,
    backgroundColor: "#FAFAFA",
    paddingVertical: 8,
    alignItems: "center",
  },
  nightAdjustText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 10,
    color: SARAI_COLORS.inkPrimary,
  },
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
  reviewBox: {
    borderWidth: 1.5,
    borderColor: SARAI_COLORS.inkPrimary,
    backgroundColor: "#FFFFFF",
  },
  reviewBand: {
    backgroundColor: SARAI_COLORS.canvasDark,
    padding: 14,
  },
  reviewEyebrow: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 9,
    letterSpacing: 1.2,
    color: "#4ADE80",
    marginBottom: 4,
  },
  reviewTitle: {
    fontFamily: "PlusJakartaSans_800ExtraBold",
    fontSize: 19,
    color: "#FFFFFF",
  },
  reviewSub: {
    fontFamily: "PlusJakartaSans_400Regular",
    fontSize: 12,
    color: "#D4D4D8",
    marginTop: 2,
  },
  reviewBody: { padding: 14 },
  reviewFinGrid: {
    flexDirection: "row",
    borderWidth: 1,
    borderColor: SARAI_COLORS.inkPrimary,
    backgroundColor: "#FAFAFA",
    marginBottom: 12,
  },
  reviewFinCell: {
    flex: 1,
    padding: 8,
    borderRightWidth: 1,
    borderRightColor: "#E4E4E7",
  },
  reviewMetaGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    marginBottom: 10,
  },
  reviewMetaItem: { width: "47%" },
  reviewK: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 8.5,
    letterSpacing: 0.9,
    color: SARAI_COLORS.inkSecondary,
    marginBottom: 2,
  },
  reviewV: {
    fontFamily: "PlusJakartaSans_600SemiBold",
    fontSize: 12,
    color: SARAI_COLORS.inkPrimary,
  },
  reviewVMono: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 11,
    color: SARAI_COLORS.inkPrimary,
  },
  reviewThumbsRow: { flexDirection: "row", gap: 8 },
  reviewThumb: {
    flex: 1,
    borderWidth: 1,
    borderColor: SARAI_COLORS.inkPrimary,
    backgroundColor: "#FAFAFA",
  },
  reviewThumbImg: { width: "100%", height: 74, backgroundColor: "#FFFFFF" },
  reviewThumbLbl: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 8,
    textAlign: "center",
    paddingVertical: 4,
    color: SARAI_COLORS.inkPrimary,
  },
  reviewActions: { flexDirection: "row", gap: 8, marginTop: 14 },
  editDetailsBtn: {
    flex: 1,
    borderWidth: 1.5,
    borderColor: SARAI_COLORS.inkPrimary,
    paddingVertical: 13,
    alignItems: "center",
    justifyContent: "center",
  },
  editDetailsText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 10,
    color: SARAI_COLORS.inkPrimary,
  },
  confirmCheckinBtn: {
    flex: 1.4,
    backgroundColor: "#15803D",
    paddingVertical: 13,
    alignItems: "center",
    justifyContent: "center",
  },
  confirmCheckinText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 10,
    letterSpacing: 0.6,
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
  zoomBackdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.92)",
    justifyContent: "center",
    alignItems: "center",
    padding: 20,
  },
  zoomClose: {
    position: "absolute",
    top: 44,
    right: 20,
    padding: 10,
    borderWidth: 1,
    borderColor: "#52525B",
  },
  zoomImg: { width: "100%", height: "75%" },
});
