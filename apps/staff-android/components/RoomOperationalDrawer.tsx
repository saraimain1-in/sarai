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
import {
  ArrowLeft,
  ArrowRightLeft,
  CalendarClock,
  CalendarDays,
  CalendarPlus,
  Camera,
  Check,
  ChevronDown,
  FileText,
  LogOut,
  MessageCircle,
  Plus,
  QrCode,
  Receipt,
  UserPen,
  UtensilsCrossed,
  X,
} from "lucide-react-native";
import {
  SARAI_COLORS,
  SARAI_RADIUS,
  SARAI_V2_COLORS,
  SARAI_V2_FONTS,
  SARAI_V2_RADIUS,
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
import { isPdfKycAsset, prepareKycUploadPayload } from "../lib/kyc-upload";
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
import { StayBillModal } from "./StayBillModal";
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
  onOpenSelfCheckinQr?: () => void;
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

const PAYMENT_MODES = ["upi", "cash", "ota_prepaid", "unpaid"] as const;
type PaymentMode = (typeof PAYMENT_MODES)[number];

const PAYMENT_MODE_LABELS: Record<PaymentMode, string> = {
  upi: "UPI",
  cash: "Cash",
  ota_prepaid: "OTA Prepaid",
  unpaid: "Unpaid",
};

const SHORT_MONTHS = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
] as const;

function formatTierLabel(raw?: string | null): string {
  if (!raw) return "Room";
  const cleaned = raw.replace(/[_-]+/g, " ").trim();
  if (!cleaned) return "Room";
  return cleaned.replace(/\b\w/g, (ch) => ch.toUpperCase());
}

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
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(localDt.trim());
  if (m) {
    const monthIdx = Math.max(0, Math.min(11, Number.parseInt(m[2]!, 10) - 1));
    const dayNum = Number.parseInt(m[3]!, 10);
    const hour24 = Number.parseInt(m[4]!, 10);
    const minute = m[5]!;
    const period = hour24 >= 12 ? "PM" : "AM";
    const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12;
    return `${dayNum} ${SHORT_MONTHS[monthIdx]} · ${hour12}:${minute} ${period}`;
  }
  return localDt || "Select Date & Time";
}

function formatDateOnlyLabel(isoDate: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate.trim());
  if (!m) return isoDate || "Select Date";
  const year = m[1]!;
  const monthIdx = Math.max(0, Math.min(11, Number.parseInt(m[2]!, 10) - 1));
  const dayNum = Number.parseInt(m[3]!, 10);
  return `${dayNum} ${SHORT_MONTHS[monthIdx]} ${year}`;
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
  onOpenSelfCheckinQr,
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
  const cardYRef = useRef<Record<string, number>>({});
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
  const [stayBillOpen, setStayBillOpen] = useState(false);
  const [qrExpanded, setQrExpanded] = useState(false);
  const [directStaffNote, setDirectStaffNote] = useState("");
  const [focusedField, setFocusedField] = useState<string | null>(null);
  const [showExtraOptions, setShowExtraOptions] = useState(false);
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

  const scrollToField = useCallback((fieldKey: string, parentRowKey?: string, cardKey?: string) => {
    const cardY = cardKey ? (cardYRef.current[cardKey] ?? 0) : 0;
    const localY = parentRowKey
      ? (rowYRef.current[parentRowKey] ?? 0)
      : (fieldYRef.current[fieldKey] ?? 0);
    const targetY = Math.max(0, sectionYRef.current + cardY + localY - 24);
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
    setQrExpanded(false);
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
      const prepared = await prepareKycUploadPayload(picked);
      const ts = Date.now().toString(36);
      const objectPath = `${hotelId}/${submissionId}/id-${side}-${ts}.${prepared.ext}`;
      const { error: upErr } = await supabase.storage
        .from("guest-kyc")
        .upload(objectPath, prepared.blob, { contentType: prepared.mime, upsert: true });
      if (upErr) throw new Error(upErr.message);
      if (side === "front") {
        setRegIdFrontPath(objectPath);
        setIdFrontPreviewUri(prepared.previewUri);
        clearCheckinError("idFrontPath");
      } else {
        setRegIdBackPath(objectPath);
        setIdBackPreviewUri(prepared.previewUri);
        clearCheckinError("idBackPath");
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Could not upload ID file.";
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
      const prepared = await prepareKycUploadPayload(picked);
      const ts = Date.now().toString(36);
      const objectPath = `${hotelId}/${submissionId}/id-${side}-${localId}${ts}.${prepared.ext}`;
      const { error: upErr } = await supabase.storage
        .from("guest-kyc")
        .upload(objectPath, prepared.blob, { contentType: prepared.mime, upsert: true });
      if (upErr) throw new Error(upErr.message);
      updateDirectCoGuest(
        localId,
        side === "front"
          ? { idFrontPath: objectPath, idFrontPreview: prepared.previewUri }
          : { idBackPath: objectPath, idBackPreview: prepared.previewUri },
      );
    } catch (err) {
      setServerError(err instanceof Error ? err.message : "Could not upload co-guest ID file.");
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
          idFrontPath: "idPhotosRow",
          idBackPath: "idPhotosRow",
        };
        const cardMap: Partial<Record<StaffCheckinFieldKey, string>> = {
          guestPhone: "card1",
          guestName: "card1",
          checkinDatetimeLocal: "card1",
          checkoutDatetimeLocal: "card1",
          tariff: "card1",
          advancePaid: "card1",
          guestDemographics: "card2",
          fatherName: "card3",
          nationality: "card3",
          comingFrom: "card3",
          goingTo: "card3",
          vehicleNumber: "card3",
          guestAddress: "card3",
          returnCode: "card3",
          idType: "card4",
          idFrontPath: "card4",
          idBackPath: "card4",
          signature: "card4",
        };
        scrollToField(
          validation.firstErrorField,
          parentRowMap[validation.firstErrorField],
          cardMap[validation.firstErrorField],
        );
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
        scrollToField(validation.firstErrorField);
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
      <View
        onLayout={(e) => {
          fieldYRef.current[field] = e.nativeEvent.layout.y;
        }}
      >
        <Text style={[styles.ciFieldLabel, errText && styles.labelError]}>{label}</Text>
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
            styles.ciDtPickerBtn,
            errText && styles.inputError,
          ]}
        >
          <Text
            style={[
              styles.ciDtPickerBtnText,
              errText && { color: "#DC2626" },
            ]}
            numberOfLines={1}
          >
            {formatDtButtonLabel(value)}
          </Text>
          <CalendarDays size={16} color={errText ? "#DC2626" : "#475569"} />
        </Pressable>
        {errText ? <Text style={styles.fieldErrText}>{errText}</Text> : null}
      </View>
    );
  };

  const roomStatus = detail?.room.status ?? "vacant";
  const headerTitle = !isOccupied
    ? vacantTab === "checkin"
      ? `Room ${roomLabel} · Check-In`
      : `Room ${roomLabel} · Booking`
    : `Room ${roomLabel}`;
  const headerSubtitle =
    isOccupied && stay
      ? `${formatTierLabel(detail?.room.tier)} · ${stay.guest_count} ${stay.guest_count === 1 ? "Guest" : "Guests"} · Checkout ${formatDateOnlyLabel(stay.planned_checkout_date)}`
      : `${formatTierLabel(detail?.room.tier)} · ₹${activeSeasonFloor.toLocaleString("en-IN")} / night`;
  const isMaintenance = roomStatus === "maintenance";
  const isCleaning = roomStatus === "cleaning";
  const extraOptionsVisible =
    showExtraOptions || returnCodeInput.trim().length > 0 || directStaffNote.trim().length > 0;

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <SafeAreaView style={styles.root}>
        <View style={styles.header}>
          <Pressable
            onPress={onClose}
            accessibilityRole="button"
            accessibilityLabel="Back"
            style={styles.backBtn}
          >
            <ArrowLeft size={18} color={SARAI_V2_COLORS.inkPrimary} />
          </Pressable>
          <View style={styles.headerCenter}>
            <Text style={styles.headerTitle} numberOfLines={1}>
              {headerTitle}
            </Text>
            <Text style={styles.headerSub} numberOfLines={1}>
              {headerSubtitle}
            </Text>
          </View>
          {isOccupied ? (
            <View style={[styles.statusBadge, styles.statusBadgeOccupied]}>
              <Text style={[styles.statusBadgeText, styles.statusBadgeTextOccupied]}>
                Occupied
              </Text>
            </View>
          ) : (
            <Pressable
              disabled={submitting}
              onPress={() => setStatusPickerOpen(true)}
              style={[
                styles.statusBadge,
                isMaintenance || isCleaning
                  ? styles.statusBadgeAmber
                  : styles.statusBadgeVacant,
              ]}
            >
              <Text
                style={[
                  styles.statusBadgeText,
                  isMaintenance || isCleaning
                    ? styles.statusBadgeTextAmber
                    : styles.statusBadgeTextVacant,
                ]}
              >
                {formatRoomStatusDisplay(roomStatus)}
              </Text>
              {(isMaintenance || isCleaning) ? (
                <ChevronDown size={12} color="#B45309" />
              ) : null}
            </Pressable>
          )}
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
            <View style={styles.ciFormWrap}>
              {/* ── Guest Summary Card (Screen 15 · Daylight Blue) ── */}
              <View style={styles.ciCard}>
                <View style={styles.occGuestTop}>
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <View style={styles.occNameRow}>
                      <Text style={styles.occGuestName} numberOfLines={2}>
                        {stay.guest_name}
                      </Text>
                      {stay.is_backfilled ? (
                        <View style={styles.occBackfillPill}>
                          <Text style={styles.occBackfillPillText}>Backfilled</Text>
                        </View>
                      ) : null}
                    </View>
                    <Text style={styles.occGuestPhone}>{stay.guest_phone_e164}</Text>
                  </View>

                  {detail?.room.short_code ? (
                    <Pressable
                      onPress={() => setQrExpanded((prev) => !prev)}
                      accessibilityRole="button"
                      style={[
                        styles.occQrToggleBtn,
                        qrExpanded && styles.occQrToggleBtnActive,
                      ]}
                    >
                      <QrCode
                        size={14}
                        color={qrExpanded ? "#FFFFFF" : SARAI_V2_COLORS.brandPrimary}
                      />
                      <Text
                        style={[
                          styles.occQrToggleText,
                          qrExpanded && styles.occQrToggleTextActive,
                        ]}
                      >
                        {qrExpanded ? "Hide QR" : "Room QR"}
                      </Text>
                    </Pressable>
                  ) : null}
                </View>

                <View style={styles.occKpiRow}>
                  <View style={[styles.occKpiTile, { backgroundColor: "#EFF6FF" }]}>
                    <Text style={[styles.occKpiLabel, { color: "#1D4ED8" }]}>
                      Rate / Night
                    </Text>
                    <Text style={[styles.occKpiValue, { color: "#007BFF" }]}>
                      ₹{Math.round(stay.nightly_tariff).toLocaleString("en-IN")}
                    </Text>
                  </View>
                  <View style={[styles.occKpiTile, { backgroundColor: "#ECFDF5" }]}>
                    <Text style={[styles.occKpiLabel, { color: "#15803D" }]}>
                      Advance Paid
                    </Text>
                    <Text style={[styles.occKpiValue, { color: "#16A34A" }]}>
                      ₹{Math.round(stay.advance_paid).toLocaleString("en-IN")}
                    </Text>
                  </View>
                  <View
                    style={[
                      styles.occKpiTile,
                      {
                        backgroundColor: balanceDue > 0 ? "#FEF2F2" : "#ECFDF5",
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.occKpiLabel,
                        { color: balanceDue > 0 ? "#B91C1C" : "#15803D" },
                      ]}
                    >
                      Est. Balance
                    </Text>
                    <Text
                      style={[
                        styles.occKpiValue,
                        { color: balanceDue > 0 ? "#DC2626" : "#16A34A" },
                      ]}
                    >
                      ₹{Math.round(balanceDue).toLocaleString("en-IN")}
                    </Text>
                  </View>
                </View>

                <View style={styles.occMetaRow}>
                  <Text style={styles.occMetaText}>
                    Checkout {formatDateOnlyLabel(stay.planned_checkout_date)} · {stayNights}{" "}
                    {stayNights === 1 ? "Night" : "Nights"} · Orders ₹
                    {Math.round(ordersTotal).toLocaleString("en-IN")}
                  </Text>
                  {detail?.group_billing_summary || (stay.additional_guests?.length ?? 0) > 0 ? (
                    <View style={styles.occMetaPills}>
                      {detail?.group_billing_summary ? (
                        <View style={styles.occSoftPillBlue}>
                          <Text style={styles.occSoftPillBlueText}>
                            {t("m6.groupBadge", {
                              count: detail.group_billing_summary.total_rooms_count,
                            })}
                          </Text>
                        </View>
                      ) : null}
                      {(stay.additional_guests?.length ?? 0) > 0 ? (
                        <View style={styles.occSoftPillSlate}>
                          <Text style={styles.occSoftPillSlateText}>
                            {t("m6.coGuestCount", {
                              count: stay.additional_guests.length,
                            })}
                          </Text>
                        </View>
                      ) : null}
                    </View>
                  ) : null}
                </View>

                {stay.staff_note ? (
                  <View style={styles.occStaffNoteBox}>
                    <Text style={styles.occStaffNoteLabel}>
                      {t("m6.staffNoteLabel")}
                    </Text>
                    <Text style={styles.occStaffNoteBody}>{stay.staff_note}</Text>
                  </View>
                ) : null}
              </View>

              {qrExpanded && detail?.room.short_code ? (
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

              {/* ── 2×3 Quick Action Grid ── */}
              <View style={styles.occActionGrid}>
                <View style={styles.occActionRow}>
                  <Pressable
                    onPress={() => setManualOrderOpen(true)}
                    style={({ pressed }) => [
                      styles.occActionTile,
                      pressed && { opacity: 0.85 },
                    ]}
                  >
                    <View
                      style={[
                        styles.occActionIconWrap,
                        { backgroundColor: "#EFF6FF" },
                      ]}
                    >
                      <UtensilsCrossed size={18} color="#007BFF" />
                    </View>
                    <Text style={styles.occActionLabel} numberOfLines={1}>
                      Take Order
                    </Text>
                  </Pressable>

                  <Pressable
                    onPress={() => setStayBillOpen(true)}
                    style={({ pressed }) => [
                      styles.occActionTile,
                      pressed && { opacity: 0.85 },
                    ]}
                  >
                    <View
                      style={[
                        styles.occActionIconWrap,
                        { backgroundColor: "#EEF2FF" },
                      ]}
                    >
                      <Receipt size={18} color="#4F46E5" />
                    </View>
                    <Text style={styles.occActionLabel} numberOfLines={1}>
                      Stay Bill
                    </Text>
                  </Pressable>

                  <Pressable
                    onPress={() => {
                      setServerError(null);
                      setOccTab((prev) => (prev === "shift" ? "orders" : "shift"));
                    }}
                    style={({ pressed }) => [
                      styles.occActionTile,
                      occTab === "shift" && styles.occActionTileActive,
                      pressed && { opacity: 0.85 },
                    ]}
                  >
                    <View
                      style={[
                        styles.occActionIconWrap,
                        { backgroundColor: "#FFFBEB" },
                      ]}
                    >
                      <ArrowRightLeft size={18} color="#D97706" />
                    </View>
                    <Text
                      style={[
                        styles.occActionLabel,
                        occTab === "shift" && styles.occActionLabelActive,
                      ]}
                      numberOfLines={1}
                    >
                      Shift Room
                    </Text>
                  </Pressable>
                </View>

                <View style={styles.occActionRow}>
                  <Pressable
                    onPress={() => {
                      setServerError(null);
                      setOccTab((prev) => (prev === "amend" ? "orders" : "amend"));
                    }}
                    style={({ pressed }) => [
                      styles.occActionTile,
                      occTab === "amend" && styles.occActionTileActive,
                      pressed && { opacity: 0.85 },
                    ]}
                  >
                    <View
                      style={[
                        styles.occActionIconWrap,
                        { backgroundColor: "#F0F9FF" },
                      ]}
                    >
                      <CalendarClock size={18} color="#0284C7" />
                    </View>
                    <Text
                      style={[
                        styles.occActionLabel,
                        occTab === "amend" && styles.occActionLabelActive,
                      ]}
                      numberOfLines={1}
                    >
                      Extend / Edit
                    </Text>
                  </Pressable>

                  <Pressable
                    onPress={() => {
                      setServerError(null);
                      if (occTab === "book") {
                        setOccTab("orders");
                        return;
                      }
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
                      setOccTab("book");
                    }}
                    style={({ pressed }) => [
                      styles.occActionTile,
                      occTab === "book" && styles.occActionTileActive,
                      pressed && { opacity: 0.85 },
                    ]}
                  >
                    <View
                      style={[
                        styles.occActionIconWrap,
                        { backgroundColor: "#ECFDF5" },
                      ]}
                    >
                      <CalendarPlus size={18} color="#16A34A" />
                    </View>
                    <Text
                      style={[
                        styles.occActionLabel,
                        occTab === "book" && styles.occActionLabelActive,
                      ]}
                      numberOfLines={1}
                    >
                      Book Next
                    </Text>
                  </Pressable>

                  <Pressable
                    onPress={() => setEditRecordOpen(true)}
                    style={({ pressed }) => [
                      styles.occActionTile,
                      pressed && { opacity: 0.85 },
                    ]}
                  >
                    <View
                      style={[
                        styles.occActionIconWrap,
                        { backgroundColor: "#F1F5F9" },
                      ]}
                    >
                      <UserPen size={18} color="#475569" />
                    </View>
                    <Text style={styles.occActionLabel} numberOfLines={1}>
                      Edit Details
                    </Text>
                  </Pressable>
                </View>

                {(detail?.available_rooms?.length ?? 0) > 0 ? (
                  <Pressable
                    onPress={() => setAddRoomModalOpen(true)}
                    style={({ pressed }) => [
                      styles.occAddGroupStrip,
                      pressed && { opacity: 0.85 },
                    ]}
                  >
                    <Plus size={15} color={SARAI_V2_COLORS.brandPrimary} />
                    <Text style={styles.occAddGroupStripText}>
                      Add Another Room to This Group
                    </Text>
                  </Pressable>
                ) : null}
              </View>

              {/* ── Inline Sub-Panel: Book Next ── */}
              {occTab === "book" ? (
                <View style={styles.ciCard}>
                  <View style={styles.ciCardHeaderRow}>
                    <Text style={[styles.ciCardTitle, { marginBottom: 0 }]}>
                      Book Next Stay
                    </Text>
                    <Pressable
                      onPress={() => {
                        setServerError(null);
                        setOccTab("orders");
                      }}
                      style={styles.occClosePill}
                    >
                      <Text style={styles.occClosePillText}>Close</Text>
                    </Pressable>
                  </View>

                  <View style={styles.occHintBox}>
                    <Text style={styles.occHintTitle}>
                      {t("drawer.futureBookingEyebrow", { room: roomLabel })}
                    </Text>
                    <Text style={styles.occHintBody}>
                      {t("drawer.futureBookingHint", {
                        room: roomLabel,
                        date: formatDateOnlyLabel(stay.planned_checkout_date),
                      })}
                    </Text>
                  </View>

                  {(() => {
                    const roomBookings = (detail?.upcoming_bookings ?? []).filter(
                      (b) => b.room_id === roomId,
                    );
                    if (roomBookings.length === 0) return null;
                    return (
                      <View style={{ marginBottom: 12, gap: 6 }}>
                        <Text style={styles.ciFieldLabel}>
                          {t("drawer.upcomingOnRoom", {
                            room: roomLabel,
                            count: roomBookings.length,
                          })}
                        </Text>
                        {roomBookings.map((b) => (
                          <View key={b.id} style={styles.ciExistingBookingRow}>
                            <View style={{ flex: 1 }}>
                              <Text style={styles.ciExistingBookingName}>
                                {b.guest_name}
                              </Text>
                              <Text style={styles.ciExistingBookingMeta}>
                                {formatDateOnlyLabel(b.check_in_date)} →{" "}
                                {formatDateOnlyLabel(b.planned_checkout_date)}
                              </Text>
                            </View>
                            <Text style={styles.ciExistingBookingAmt}>
                              ₹{b.quoted_tariff} · Adv ₹{b.advance_paid}
                            </Text>
                          </View>
                        ))}
                      </View>
                    );
                  })()}

                  <Text
                    style={[
                      styles.ciFieldLabel,
                      bookingErrors.guestPhone && styles.labelError,
                    ]}
                  >
                    Guest Mobile Number *
                  </Text>
                  <View
                    style={[
                      styles.ciPhoneRow,
                      focusedField === "occBookPhone" && styles.ciPhoneRowFocused,
                      bookingErrors.guestPhone && styles.inputError,
                    ]}
                  >
                    <Text style={styles.ciPhonePrefix}>+91</Text>
                    <TextInput
                      style={styles.ciPhoneInput}
                      value={guestPhone}
                      onFocus={() => setFocusedField("occBookPhone")}
                      onBlur={() => setFocusedField(null)}
                      onChangeText={(v) => {
                        setGuestPhone(v.replace(/[^0-9]/g, "").slice(0, 10));
                        clearBookingError("guestPhone");
                      }}
                      placeholder="98765 43210"
                      placeholderTextColor="#94A3B8"
                      keyboardType="phone-pad"
                      maxLength={10}
                    />
                  </View>
                  {bookingErrors.guestPhone ? (
                    <Text style={styles.fieldErrText}>{bookingErrors.guestPhone}</Text>
                  ) : null}

                  <Text
                    style={[
                      styles.ciFieldLabel,
                      bookingErrors.guestName && styles.labelError,
                    ]}
                  >
                    Guest Full Name *
                  </Text>
                  <TextInput
                    style={[
                      styles.ciInput,
                      focusedField === "occBookName" && styles.ciInputFocused,
                      bookingErrors.guestName && styles.inputError,
                    ]}
                    value={guestName}
                    onFocus={() => setFocusedField("occBookName")}
                    onBlur={() => setFocusedField(null)}
                    onChangeText={(v) => {
                      setGuestName(v);
                      clearBookingError("guestName");
                    }}
                    placeholder="Full name as per ID"
                    placeholderTextColor="#94A3B8"
                  />
                  {bookingErrors.guestName ? (
                    <Text style={styles.fieldErrText}>{bookingErrors.guestName}</Text>
                  ) : null}

                  <View>
                    <Text
                      style={[
                        styles.ciFieldLabel,
                        bookingErrors.bookingArrivalDate && styles.labelError,
                      ]}
                    >
                      Arrival Date
                    </Text>
                    <Pressable
                      onPress={() =>
                        setDtPicker({
                          kind: "bookingArrival",
                          mode: "date",
                          title: "Arrival Date",
                          value: bookingArrivalDate || stay.planned_checkout_date,
                          minDate:
                            stay.planned_checkout_date >= addDaysToIstDate(0)
                              ? stay.planned_checkout_date
                              : addDaysToIstDate(0),
                        })
                      }
                      style={[
                        styles.ciDtPickerBtn,
                        bookingErrors.bookingArrivalDate && styles.inputError,
                      ]}
                    >
                      <Text
                        style={[
                          styles.ciDtPickerBtnText,
                          bookingErrors.bookingArrivalDate && { color: "#DC2626" },
                        ]}
                        numberOfLines={1}
                      >
                        {formatDateOnlyLabel(
                          bookingArrivalDate || stay.planned_checkout_date,
                        )}
                      </Text>
                      <CalendarDays
                        size={15}
                        color={
                          bookingErrors.bookingArrivalDate ? "#DC2626" : "#475569"
                        }
                      />
                    </Pressable>
                    {bookingErrors.bookingArrivalDate ? (
                      <Text style={styles.fieldErrText}>
                        {bookingErrors.bookingArrivalDate}
                      </Text>
                    ) : null}
                  </View>

                  <View>
                    <Text style={styles.ciFieldLabel}>Time</Text>
                    <TextInput
                      style={[
                        styles.ciInput,
                        focusedField === "occBookTime" && styles.ciInputFocused,
                      ]}
                      value={bookingArrivalTime}
                      onFocus={() => setFocusedField("occBookTime")}
                      onBlur={() => setFocusedField(null)}
                      onChangeText={setBookingArrivalTime}
                      placeholder="14:00"
                      placeholderTextColor="#94A3B8"
                    />
                  </View>

                  <View>
                    <Text style={styles.ciFieldLabel}>Nights</Text>
                    <View style={styles.ciBookingStepper}>
                      <Pressable
                        onPress={() => setNights((n) => Math.max(1, n - 1))}
                        style={styles.ciGuestStepBtn}
                      >
                        <Text style={styles.ciGuestMinus}>−</Text>
                      </Pressable>
                      <Text style={styles.ciGuestVal}>{nights}</Text>
                      <Pressable
                        onPress={() => setNights((n) => Math.min(30, n + 1))}
                        style={styles.ciGuestStepBtn}
                      >
                        <Text style={styles.ciGuestPlus}>+</Text>
                      </Pressable>
                    </View>
                  </View>

                  <View>
                    <Text
                      style={[
                        styles.ciFieldLabel,
                        bookingErrors.tariff && styles.labelError,
                      ]}
                    >
                      Rate / Night (₹) *
                    </Text>
                    <TextInput
                      style={[
                        styles.ciInputBold,
                        focusedField === "occBookTariff" && styles.ciInputFocused,
                        bookingErrors.tariff && styles.inputError,
                      ]}
                      value={tariff}
                      onFocus={() => setFocusedField("occBookTariff")}
                      onBlur={() => setFocusedField(null)}
                      onChangeText={(v) => {
                        setTariff(v);
                        clearBookingError("tariff");
                      }}
                      keyboardType="numeric"
                      placeholder="2000"
                      placeholderTextColor="#94A3B8"
                    />
                    {bookingErrors.tariff ? (
                      <Text style={styles.fieldErrText}>{bookingErrors.tariff}</Text>
                    ) : null}
                  </View>

                  <Text style={styles.ciFieldLabel}>Advance Paid (₹)</Text>
                  <TextInput
                    style={[
                      styles.ciInputBold,
                      focusedField === "occBookAdv" && styles.ciInputFocused,
                    ]}
                    value={advancePaid}
                    onFocus={() => setFocusedField("occBookAdv")}
                    onBlur={() => setFocusedField(null)}
                    onChangeText={setAdvancePaid}
                    keyboardType="numeric"
                    placeholder="0"
                    placeholderTextColor="#94A3B8"
                  />

                  <Text style={styles.ciEyebrow}>PAYMENT MODE</Text>
                  <View style={[styles.chipsWrap, { marginBottom: 12 }]}>
                    {PAYMENT_MODES.map((m) => {
                      const active = advanceMode === m;
                      return (
                        <Pressable
                          key={m}
                          onPress={() => setAdvanceMode(m)}
                          style={[
                            styles.ciPayChip,
                            active && styles.ciPayChipActive,
                          ]}
                        >
                          <Text
                            style={[
                              styles.ciPayChipText,
                              active && styles.ciPayChipTextActive,
                            ]}
                          >
                            {m === "ota_prepaid"
                              ? "OTA Prepaid"
                              : m === "upi"
                                ? "UPI"
                                : m === "cash"
                                  ? "Cash"
                                  : "Unpaid"}
                            {active ? " ✓" : ""}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>

                  {serverError ? (
                    <View style={styles.errorBox}>
                      <Text style={styles.errorText}>{serverError}</Text>
                    </View>
                  ) : null}

                  <Pressable
                    disabled={submitting}
                    onPress={() => void handleCreateRoomBooking()}
                    style={[styles.ciBookingSubmitBtn, submitting && { opacity: 0.6 }]}
                  >
                    {submitting ? (
                      <ActivityIndicator color="#FFFFFF" />
                    ) : (
                      <Text style={styles.ciSubmitBtnText}>
                        Save Booking · Room {roomLabel}
                      </Text>
                    )}
                  </Pressable>
                </View>
              ) : null}

              {/* ── Inline Sub-Panel: Stay Orders (Default) ── */}
              {occTab === "orders" ? (
                <View style={styles.ciCard}>
                  <View style={styles.ciCardHeaderRow}>
                    <Text style={[styles.ciCardTitle, { marginBottom: 0 }]}>
                      Stay Orders ({(detail?.room_orders ?? []).length})
                    </Text>
                    <Pressable
                      onPress={() => setManualOrderOpen(true)}
                      style={styles.occAddOrderPill}
                    >
                      <Plus size={13} color={SARAI_V2_COLORS.brandPrimary} />
                      <Text style={styles.occAddOrderPillText}>Add Order</Text>
                    </Pressable>
                  </View>

                  {(detail?.room_orders ?? []).length === 0 ? (
                    <View style={styles.occEmptyOrders}>
                      <Text style={styles.occEmptyOrdersText}>
                        No orders placed for this stay yet.
                      </Text>
                    </View>
                  ) : (
                    <View style={{ gap: 10 }}>
                      {(detail?.room_orders ?? []).map((ord) => {
                        const isCancelled = ord.status === "cancelled";
                        const isDelivered = ord.status === "delivered";
                        const isReady = ord.status === "ready";
                        const isPreparing = ord.status === "preparing";
                        const statusBg = isDelivered
                          ? "#DCFCE7"
                          : isCancelled
                            ? "#FEE2E2"
                            : isReady
                              ? "#DCFCE7"
                              : isPreparing
                                ? "#FEF3C7"
                                : "#FEE2E2";
                        const statusColor = isDelivered
                          ? "#15803D"
                          : isCancelled
                            ? "#B91C1C"
                            : isReady
                              ? "#15803D"
                              : isPreparing
                                ? "#B45309"
                                : "#DC2626";
                        const statusLabel = isDelivered
                          ? "Delivered"
                          : isCancelled
                            ? "Cancelled"
                            : isReady
                              ? "Ready"
                              : isPreparing
                                ? "Preparing"
                                : "New";
                        return (
                          <View
                            key={ord.id}
                            style={[
                              styles.occOrderCard,
                              ord.contest_status === "contested" && {
                                borderColor: "#FCA5A5",
                                backgroundColor: "#FEF2F2",
                              },
                            ]}
                          >
                            <View style={styles.occOrderTop}>
                              <View style={styles.occOrderPills}>
                                <View
                                  style={[
                                    styles.occOrderPill,
                                    { backgroundColor: statusBg },
                                  ]}
                                >
                                  <Text
                                    style={[
                                      styles.occOrderPillText,
                                      { color: statusColor },
                                    ]}
                                  >
                                    {statusLabel}
                                  </Text>
                                </View>
                                <View style={styles.occSoftPillSlate}>
                                  <Text style={styles.occSoftPillSlateText}>
                                    {ord.department === "room_service"
                                      ? "Room Service"
                                      : "Kitchen"}
                                  </Text>
                                </View>
                                {ord.source === "staff_manual" ? (
                                  <View style={styles.occSoftPillBlue}>
                                    <Text style={styles.occSoftPillBlueText}>
                                      Added by Desk
                                    </Text>
                                  </View>
                                ) : null}
                                <Text style={styles.occOrderElapsed}>
                                  {formatElapsedLabel(ord.created_at)}
                                  {ord.delivery_mode === "live" &&
                                  ord.eta_minutes != null &&
                                  !isDelivered &&
                                  !isCancelled
                                    ? ` · ${ord.eta_minutes}m ETA`
                                    : ""}
                                </Text>
                              </View>
                              <Text style={styles.occOrderAmt}>
                                ₹{Math.round(ord.total_amount).toLocaleString("en-IN")}
                              </Text>
                            </View>

                            {ord.contest_status === "contested" ? (
                              <View style={styles.occContestBanner}>
                                <Text style={styles.occContestBannerText}>
                                  {t("contest.badge")}: {ord.contest_reason ?? ""}
                                </Text>
                              </View>
                            ) : null}

                            {ord.is_held ? (
                              <View style={styles.occSoftPillAmber}>
                                <Text style={styles.occSoftPillAmberText}>
                                  {t("kds.heldBadge")}
                                </Text>
                              </View>
                            ) : null}

                            {ord.moved_from_room_label ? (
                              <View style={styles.occSoftPillAmber}>
                                <Text style={styles.occSoftPillAmberText}>
                                  Moved from Room {ord.moved_from_room_label} →{" "}
                                  {roomLabel}
                                </Text>
                              </View>
                            ) : null}

                            <View style={{ gap: 2, marginTop: 2 }}>
                              {ord.items.map((it, idx) => (
                                <Text
                                  key={idx}
                                  style={[
                                    styles.occOrderItem,
                                    isCancelled && {
                                      textDecorationLine: "line-through",
                                      color: "#94A3B8",
                                    },
                                  ]}
                                >
                                  {it.quantity} × {it.name}
                                  {it.notes ? ` (${it.notes})` : ""}
                                </Text>
                              ))}
                              {(ord.removed_items ?? []).map((rm, rIdx) => (
                                <Text
                                  key={`rm-${rIdx}`}
                                  style={[
                                    styles.occOrderItem,
                                    {
                                      color: "#DC2626",
                                      textDecorationLine: "line-through",
                                    },
                                  ]}
                                >
                                  {t("kds.removedPrefix")} {rm.quantity} × {rm.name} (
                                  {rm.reason})
                                </Text>
                              ))}
                            </View>

                            {ord.note ? (
                              <Text style={styles.occOrderNote}>Note: {ord.note}</Text>
                            ) : null}

                            {!isDelivered && !isCancelled ? (
                              <View style={styles.occOrderActions}>
                                <Pressable
                                  onPress={() => void handleMarkOrderDelivered(ord.id)}
                                  style={styles.occMarkDeliveredBtn}
                                >
                                  <Check size={14} color="#FFFFFF" strokeWidth={2.5} />
                                  <Text style={styles.occMarkDeliveredText}>
                                    Mark Delivered
                                  </Text>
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
                                  style={styles.occOrderMoreBtn}
                                >
                                  <Text style={styles.occOrderMoreText}>More</Text>
                                </Pressable>
                              </View>
                            ) : isDelivered && ord.contest_status === "contested" ? (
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
                                  styles.occMarkDeliveredBtn,
                                  {
                                    backgroundColor: SARAI_V2_COLORS.red,
                                    marginTop: 8,
                                  },
                                ]}
                              >
                                <Text style={styles.occMarkDeliveredText}>
                                  Resolve Contest
                                </Text>
                              </Pressable>
                            ) : null}
                          </View>
                        );
                      })}
                    </View>
                  )}
                </View>
              ) : null}

              {/* ── Inline Sub-Panel: Shift Room ── */}
              {occTab === "shift" ? (
                <View style={styles.ciCard}>
                  <View style={styles.ciCardHeaderRow}>
                    <Text style={[styles.ciCardTitle, { marginBottom: 0 }]}>
                      Shift Guest to Another Room
                    </Text>
                    <Pressable
                      onPress={() => {
                        setServerError(null);
                        setOccTab("orders");
                      }}
                      style={styles.occClosePill}
                    >
                      <Text style={styles.occClosePillText}>Close</Text>
                    </Pressable>
                  </View>

                  <Text style={styles.ciFieldLabel}>Select Vacant Room</Text>
                  <View style={[styles.chipsWrap, { marginBottom: 12 }]}>
                    {vacantTargets.length === 0 ? (
                      <Text style={styles.muted}>No vacant rooms available.</Text>
                    ) : (
                      vacantTargets.map((r) => {
                        const active = targetRoomId === r.id;
                        return (
                          <Pressable
                            key={r.id}
                            onPress={() => setTargetRoomId(r.id)}
                            style={[
                              styles.ciIdChip,
                              active && styles.ciIdChipActive,
                            ]}
                          >
                            <Text
                              style={[
                                styles.ciIdChipText,
                                active && styles.ciIdChipTextActive,
                              ]}
                            >
                              Room {r.label}
                              {active ? " ✓" : ""}
                            </Text>
                          </Pressable>
                        );
                      })
                    )}
                  </View>

                  <Text style={styles.ciFieldLabel}>Reason</Text>
                  <View style={[styles.chipsWrap, { marginBottom: 12 }]}>
                    {SHIFT_REASONS.map((reason) => {
                      const active = shiftReason === reason;
                      return (
                        <Pressable
                          key={reason}
                          onPress={() => setShiftReason(reason)}
                          style={[
                            styles.ciPayChip,
                            active && styles.ciPayChipActive,
                          ]}
                        >
                          <Text
                            style={[
                              styles.ciPayChipText,
                              active && styles.ciPayChipTextActive,
                            ]}
                          >
                            {reason}
                            {active ? " ✓" : ""}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>

                  {serverError ? (
                    <View style={styles.errorBox}>
                      <Text style={styles.errorText}>{serverError}</Text>
                    </View>
                  ) : null}

                  <Pressable
                    disabled={submitting || !targetRoomId}
                    onPress={() => void handleShiftRoom()}
                    style={[
                      styles.ciBookingSubmitBtn,
                      (submitting || !targetRoomId) && { opacity: 0.5 },
                    ]}
                  >
                    <Text style={styles.ciSubmitBtnText}>Confirm Room Shift</Text>
                  </Pressable>
                </View>
              ) : null}

              {/* ── Inline Sub-Panel: Extend / Edit Stay ── */}
              {occTab === "amend" ? (
                <View
                  style={styles.ciCard}
                  onLayout={(e) => {
                    sectionYRef.current = e.nativeEvent.layout.y;
                  }}
                >
                  <View style={styles.ciCardHeaderRow}>
                    <Text style={[styles.ciCardTitle, { marginBottom: 0 }]}>
                      Extend / Edit Stay
                    </Text>
                    <Pressable
                      onPress={() => {
                        setServerError(null);
                        setOccTab("orders");
                      }}
                      style={styles.occClosePill}
                    >
                      <Text style={styles.occClosePillText}>Close</Text>
                    </Pressable>
                  </View>

                  <View
                    onLayout={(e) => {
                      fieldYRef.current.amendCheckoutDate = e.nativeEvent.layout.y;
                    }}
                  >
                    <Text
                      style={[
                        styles.ciFieldLabel,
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
                        style={styles.occNightAdjustBtn}
                      >
                        <Text style={styles.occNightAdjustText}>
                          {t("drawer.minusNight")}
                        </Text>
                      </Pressable>
                      <Pressable
                        onPress={() => {
                          setAmendCheckoutDate((d) =>
                            shiftIsoDate(d, 1, stayCheckinDatePart),
                          );
                          clearAmendError("amendCheckoutDate");
                        }}
                        style={styles.occNightAdjustBtn}
                      >
                        <Text style={styles.occNightAdjustText}>
                          {t("drawer.plusNight")}
                        </Text>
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
                        styles.ciDtPickerBtn,
                        { marginBottom: amendErrors.amendCheckoutDate ? 4 : 6 },
                        amendErrors.amendCheckoutDate && styles.inputError,
                      ]}
                    >
                      <Text
                        style={[
                          styles.ciDtPickerBtnText,
                          amendErrors.amendCheckoutDate && { color: "#DC2626" },
                        ]}
                      >
                        {formatDateOnlyLabel(amendCheckoutDate || stayCheckinDatePart)}
                      </Text>
                      <CalendarDays
                        size={15}
                        color={
                          amendErrors.amendCheckoutDate ? "#DC2626" : "#475569"
                        }
                      />
                    </Pressable>
                    {amendErrors.amendCheckoutDate ? (
                      <Text style={styles.fieldErrText}>
                        {amendErrors.amendCheckoutDate}
                      </Text>
                    ) : (
                      <Text style={styles.occHelperText}>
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
                        styles.ciFieldLabel,
                        amendErrors.amendTariff && styles.labelError,
                      ]}
                    >
                      Rate / Night (₹)
                    </Text>
                    <TextInput
                      ref={(el) => {
                        inputRefs.current.amendTariff = el;
                      }}
                      style={[
                        styles.ciInputBold,
                        focusedField === "amendTariff" && styles.ciInputFocused,
                        amendErrors.amendTariff && styles.inputError,
                      ]}
                      value={amendTariff}
                      onFocus={() => setFocusedField("amendTariff")}
                      onBlur={() => setFocusedField(null)}
                      keyboardType="number-pad"
                      onChangeText={(v) => {
                        setAmendTariff(v.replace(/[^0-9.]/g, ""));
                        clearAmendError("amendTariff");
                      }}
                    />
                    {amendErrors.amendTariff ? (
                      <Text style={styles.fieldErrText}>
                        {amendErrors.amendTariff}
                      </Text>
                    ) : null}
                  </View>

                  <View
                    onLayout={(e) => {
                      fieldYRef.current.amendAdvance = e.nativeEvent.layout.y;
                    }}
                  >
                    <Text
                      style={[
                        styles.ciFieldLabel,
                        amendErrors.amendAdvance && styles.labelError,
                      ]}
                    >
                      Advance Paid (₹)
                    </Text>
                    <TextInput
                      ref={(el) => {
                        inputRefs.current.amendAdvance = el;
                      }}
                      style={[
                        styles.ciInputBold,
                        focusedField === "amendAdvance" && styles.ciInputFocused,
                        amendErrors.amendAdvance && styles.inputError,
                      ]}
                      value={amendAdvance}
                      onFocus={() => setFocusedField("amendAdvance")}
                      onBlur={() => setFocusedField(null)}
                      keyboardType="number-pad"
                      onChangeText={(v) => {
                        setAmendAdvance(v.replace(/[^0-9.]/g, ""));
                        clearAmendError("amendAdvance");
                      }}
                    />
                    {amendErrors.amendAdvance ? (
                      <Text style={styles.fieldErrText}>
                        {amendErrors.amendAdvance}
                      </Text>
                    ) : null}
                  </View>

                  <View
                    onLayout={(e) => {
                      fieldYRef.current.amendReason = e.nativeEvent.layout.y;
                    }}
                  >
                    <Text
                      style={[
                        styles.ciFieldLabel,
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
                        styles.ciInput,
                        focusedField === "amendReason" && styles.ciInputFocused,
                        amendErrors.amendReason && styles.inputError,
                      ]}
                      value={amendReason}
                      onFocus={() => setFocusedField("amendReason")}
                      onBlur={() => setFocusedField(null)}
                      onChangeText={(v) => {
                        setAmendReason(v);
                        clearAmendError("amendReason");
                      }}
                      placeholder={t("drawer.amendReasonPlaceholder")}
                      placeholderTextColor="#94A3B8"
                    />
                    {amendErrors.amendReason ? (
                      <Text style={styles.fieldErrText}>
                        {amendErrors.amendReason}
                      </Text>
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
                    style={[styles.ciBookingSubmitBtn, submitting && { opacity: 0.6 }]}
                  >
                    <Text style={styles.ciSubmitBtnText}>Save Stay Changes</Text>
                  </Pressable>
                </View>
              ) : null}

              {/* ── Inline Sub-Panel: Checkout & Billing ── */}
              {occTab === "checkout" ? (
                <View style={styles.ciCard}>
                  <View style={styles.ciCardHeaderRow}>
                    <Text style={[styles.ciCardTitle, { marginBottom: 0 }]}>
                      Checkout & Billing
                    </Text>
                    <Pressable
                      onPress={() => {
                        setServerError(null);
                        setOccTab("orders");
                      }}
                      style={styles.occClosePill}
                    >
                      <Text style={styles.occClosePillText}>Close</Text>
                    </Pressable>
                  </View>

                  <Pressable
                    onPress={() => setStayBillOpen(true)}
                    style={({ pressed }) => [
                      styles.occAddGroupStrip,
                      { marginBottom: 12 },
                      pressed && { opacity: 0.85 },
                    ]}
                  >
                    <Receipt size={15} color={SARAI_V2_COLORS.brandPrimary} />
                    <Text style={styles.occAddGroupStripText}>
                      Open Full Stay Bill (Edit Items / PDF)
                    </Text>
                  </Pressable>

                  {detail?.group_billing_summary ? (
                    <View style={styles.occBillBox}>
                      <View style={styles.occBillHeaderRow}>
                        <Text style={styles.occBillTitle}>
                          {t("m6.cumulativeBillTitle", {
                            count: detail.group_billing_summary.total_rooms_count,
                          })}
                        </Text>
                        <View style={styles.occSoftPillSlate}>
                          <Text style={styles.occSoftPillSlateText}>
                            {t("bill.nonGst")}
                          </Text>
                        </View>
                      </View>
                      <View style={styles.occBillLine}>
                        <Text style={styles.occBillLabel}>{t("m6.combinedTariff")}</Text>
                        <Text style={styles.occBillVal}>
                          ₹{Math.round(detail.group_billing_summary.combined_room_tariff_total).toLocaleString("en-IN")}
                        </Text>
                      </View>
                      <View style={styles.occBillLine}>
                        <Text style={styles.occBillLabel}>{t("m6.combinedOrders")}</Text>
                        <Text style={styles.occBillVal}>
                          ₹{Math.round(detail.group_billing_summary.combined_delivered_orders_total).toLocaleString("en-IN")}
                        </Text>
                      </View>
                      {detail.group_billing_summary.combined_adjustments_total !== 0 ? (
                        <View style={styles.occBillLine}>
                          <Text style={styles.occBillLabel}>{t("m6.combinedAdj")}</Text>
                          <Text
                            style={[
                              styles.occBillVal,
                              detail.group_billing_summary.combined_adjustments_total < 0 && {
                                color: "#DC2626",
                              },
                            ]}
                          >
                            {detail.group_billing_summary.combined_adjustments_total < 0
                              ? "−"
                              : "+"}
                            ₹
                            {Math.round(
                              Math.abs(
                                detail.group_billing_summary.combined_adjustments_total,
                              ),
                            ).toLocaleString("en-IN")}
                          </Text>
                        </View>
                      ) : null}
                      {detail.group_billing_summary.separately_settled_total > 0 ? (
                        <View style={styles.occBillLine}>
                          <Text style={[styles.occBillLabel, { color: "#15803D" }]}>
                            {t("m6.separatelySettled")}
                          </Text>
                          <Text style={[styles.occBillVal, { color: "#15803D" }]}>
                            −₹
                            {Math.round(
                              detail.group_billing_summary.separately_settled_total,
                            ).toLocaleString("en-IN")}
                          </Text>
                        </View>
                      ) : null}
                      <View style={styles.occBillLine}>
                        <Text style={[styles.occBillLabel, { color: "#15803D" }]}>
                          {t("m6.combinedAdvance")}
                        </Text>
                        <Text style={[styles.occBillVal, { color: "#15803D" }]}>
                          −₹
                          {Math.round(
                            detail.group_billing_summary.combined_advance_paid,
                          ).toLocaleString("en-IN")}
                        </Text>
                      </View>
                      <View style={styles.occBillTotalRow}>
                        <Text style={styles.occBillTotalLabel}>
                          {t("m6.groupBalanceDue")}
                        </Text>
                        <Text style={styles.occBillTotalVal}>
                          ₹
                          {Math.round(
                            Math.max(
                              0,
                              detail.group_billing_summary.estimated_group_balance_due +
                                (adjMode === "discount"
                                  ? -(Number.parseFloat(adjAmount) || 0)
                                  : adjMode === "extra"
                                    ? Number.parseFloat(adjAmount) || 0
                                    : 0),
                            ),
                          ).toLocaleString("en-IN")}
                        </Text>
                      </View>

                      <Pressable
                        onPress={() => setGroupBillExpanded((p) => !p)}
                        style={styles.occExpandBtn}
                      >
                        <Text style={styles.occExpandBtnText}>
                          {groupBillExpanded
                            ? t("m6.roomWiseHide")
                            : t("m6.roomWiseShow")}
                        </Text>
                      </Pressable>

                      {groupBillExpanded ? (
                        <View style={{ marginTop: 8, gap: 8 }}>
                          {detail.group_billing_summary.rooms.map((rm) => (
                            <View key={rm.stay_id} style={styles.occSubRoomCard}>
                              <View style={styles.occBillHeaderRow}>
                                <Text style={styles.occSubRoomTitle}>
                                  Room {rm.room_label}
                                  {rm.is_group_primary ? " (Primary)" : ""}
                                </Text>
                                <View
                                  style={
                                    rm.status === "checked_out"
                                      ? styles.occSoftPillGreen
                                      : styles.occSoftPillSlate
                                  }
                                >
                                  <Text
                                    style={
                                      rm.status === "checked_out"
                                        ? styles.occSoftPillGreenText
                                        : styles.occSoftPillSlateText
                                    }
                                  >
                                    {rm.status === "checked_out"
                                      ? rm.group_settlement_mode ===
                                        "settled_separately"
                                        ? "Checked Out · Paid"
                                        : "Checked Out · Group"
                                      : "In-House"}
                                  </Text>
                                </View>
                              </View>
                              <Text style={styles.occSubRoomMeta}>
                                {rm.nights} {rm.nights === 1 ? "night" : "nights"} × ₹
                                {rm.nightly_tariff} = ₹{rm.room_tariff_total}
                              </Text>
                              {rm.orders.map((ord) => (
                                <Text key={ord.id} style={styles.occSubRoomOrder}>
                                  •{" "}
                                  {ord.items
                                    .map((i) => `${i.quantity} × ${i.name}`)
                                    .join(", ")}{" "}
                                  — ₹{ord.total_amount} ({ord.status})
                                </Text>
                              ))}
                              {rm.bill_adjustment_amount !== 0 ? (
                                <Text
                                  style={[
                                    styles.occSubRoomOrder,
                                    {
                                      color:
                                        rm.bill_adjustment_amount < 0
                                          ? "#DC2626"
                                          : SARAI_V2_COLORS.inkPrimary,
                                    },
                                  ]}
                                >
                                  Adj: {rm.bill_adjustment_amount < 0 ? "−" : "+"}₹
                                  {Math.abs(rm.bill_adjustment_amount)} (
                                  {rm.bill_adjustment_reason})
                                </Text>
                              ) : null}
                              <Text style={styles.occSubRoomSubtotal}>
                                Room Subtotal: ₹{rm.room_total}
                              </Text>
                            </View>
                          ))}
                        </View>
                      ) : null}
                    </View>
                  ) : detail?.billing_summary ? (
                    <View style={styles.occBillBox}>
                      <View style={styles.occBillHeaderRow}>
                        <Text style={styles.occBillTitle}>{t("bill.title")}</Text>
                        <View style={styles.occSoftPillSlate}>
                          <Text style={styles.occSoftPillSlateText}>
                            {t("bill.nonGst")}
                          </Text>
                        </View>
                      </View>
                      <View style={styles.occBillLine}>
                        <Text style={styles.occBillLabel}>
                          {t("bill.roomStay", {
                            nights: detail.billing_summary.nights,
                            rate: stay.nightly_tariff,
                          })}
                        </Text>
                        <Text style={styles.occBillVal}>
                          ₹{Math.round(detail.billing_summary.room_tariff_total).toLocaleString("en-IN")}
                        </Text>
                      </View>
                      <View style={styles.occBillLine}>
                        <Text style={styles.occBillLabel}>
                          {t("bill.deliveredOrders", {
                            count: detail.billing_summary.delivered_orders_count,
                          })}
                        </Text>
                        <Text style={styles.occBillVal}>
                          ₹{Math.round(detail.billing_summary.delivered_orders_total).toLocaleString("en-IN")}
                        </Text>
                      </View>
                      {detail.billing_summary.pending_orders_count > 0 ? (
                        <Text style={styles.occBillAmberNote}>
                          {t("bill.pendingNote", {
                            count: detail.billing_summary.pending_orders_count,
                            amt: detail.billing_summary.pending_orders_total,
                          })}
                        </Text>
                      ) : null}
                      {detail.billing_summary.contested_orders_count > 0 ? (
                        <Text style={styles.occBillRedNote}>
                          {t("bill.contestedWarn", {
                            count: detail.billing_summary.contested_orders_count,
                          })}
                        </Text>
                      ) : null}
                      <View style={styles.occBillLine}>
                        <Text style={[styles.occBillLabel, { color: "#15803D" }]}>
                          {t("bill.advancePaid")}
                        </Text>
                        <Text style={[styles.occBillVal, { color: "#15803D" }]}>
                          −₹{Math.round(detail.billing_summary.advance_paid).toLocaleString("en-IN")}
                        </Text>
                      </View>
                      <View style={styles.occBillTotalRow}>
                        <Text style={styles.occBillTotalLabel}>
                          {t("bill.balanceDue")}
                        </Text>
                        <Text style={styles.occBillTotalVal}>
                          ₹
                          {Math.round(
                            Math.max(
                              0,
                              detail.billing_summary.estimated_balance_due +
                                (adjMode === "discount"
                                  ? -(Number.parseFloat(adjAmount) || 0)
                                  : adjMode === "extra"
                                    ? Number.parseFloat(adjAmount) || 0
                                    : 0),
                            ),
                          ).toLocaleString("en-IN")}
                        </Text>
                      </View>

                      <Pressable
                        onPress={() => setSingleBillExpanded((p) => !p)}
                        style={styles.occExpandBtn}
                      >
                        <Text style={styles.occExpandBtnText}>
                          {singleBillExpanded
                            ? t("m6.fullBillHide")
                            : t("m6.fullBillShow")}
                        </Text>
                      </Pressable>

                      {singleBillExpanded
                        ? (() => {
                            const nonCancelledOrders = detail.room_orders.filter(
                              (o) => o.status !== "cancelled",
                            );
                            const savedAdj =
                              detail.billing_summary.bill_adjustment_amount ?? 0;
                            const liveAdj =
                              adjMode === "discount"
                                ? -(Number.parseFloat(adjAmount) || 0)
                                : adjMode === "extra"
                                  ? Number.parseFloat(adjAmount) || 0
                                  : 0;
                            const netBalance = Math.max(
                              0,
                              detail.billing_summary.estimated_balance_due + liveAdj,
                            );
                            return (
                              <View style={[styles.occSubRoomCard, { marginTop: 8 }]}>
                                <View style={styles.occBillHeaderRow}>
                                  <Text style={styles.occSubRoomTitle}>
                                    Room {roomLabel}
                                  </Text>
                                  <View style={styles.occSoftPillSlate}>
                                    <Text style={styles.occSoftPillSlateText}>
                                      In-House
                                    </Text>
                                  </View>
                                </View>
                                <Text style={styles.occSubRoomMeta}>
                                  {detail.billing_summary.nights}{" "}
                                  {detail.billing_summary.nights === 1
                                    ? "night"
                                    : "nights"}{" "}
                                  × ₹{stay.nightly_tariff} = ₹
                                  {detail.billing_summary.room_tariff_total}
                                </Text>
                                {nonCancelledOrders.length === 0 ? (
                                  <Text style={styles.occSubRoomMeta}>
                                    {t("m6.noBillOrders")}
                                  </Text>
                                ) : (
                                  nonCancelledOrders.map((ord) => (
                                    <Text key={ord.id} style={styles.occSubRoomOrder}>
                                      •{" "}
                                      {ord.items
                                        .map((i) => `${i.quantity} × ${i.name}`)
                                        .join(", ")}{" "}
                                      — ₹{ord.total_amount} ({ord.status})
                                    </Text>
                                  ))
                                )}
                                {savedAdj !== 0 ? (
                                  <Text
                                    style={[
                                      styles.occSubRoomOrder,
                                      {
                                        color:
                                          savedAdj < 0
                                            ? "#DC2626"
                                            : SARAI_V2_COLORS.inkPrimary,
                                      },
                                    ]}
                                  >
                                    Saved Adj: {savedAdj < 0 ? "−" : "+"}₹
                                    {Math.abs(savedAdj)}
                                    {detail.billing_summary.bill_adjustment_reason
                                      ? ` (${detail.billing_summary.bill_adjustment_reason})`
                                      : ""}
                                  </Text>
                                ) : null}
                                {liveAdj !== 0 ? (
                                  <Text
                                    style={[
                                      styles.occSubRoomOrder,
                                      {
                                        color:
                                          liveAdj < 0
                                            ? "#DC2626"
                                            : SARAI_V2_COLORS.inkPrimary,
                                      },
                                    ]}
                                  >
                                    Preview Adj: {liveAdj < 0 ? "−" : "+"}₹
                                    {Math.abs(liveAdj)}
                                    {adjReason.trim() ? ` (${adjReason.trim()})` : ""}
                                  </Text>
                                ) : null}
                                <View style={styles.occSubRoomFooter}>
                                  <Text
                                    style={[styles.occBillLabel, { color: "#15803D" }]}
                                  >
                                    Advance Paid: −₹{detail.billing_summary.advance_paid}
                                  </Text>
                                  <Text style={styles.occSubRoomSubtotal}>
                                    Net Balance Due: ₹{netBalance}
                                  </Text>
                                </View>
                              </View>
                            );
                          })()
                        : null}
                    </View>
                  ) : null}

                  {/* Bill Adjustment / Discount Section */}
                  <View style={styles.occAdjCard}>
                    <Text style={styles.ciFieldLabel}>{t("m6.adjSection")}</Text>
                    <View style={styles.chipsWrap}>
                      {(
                        [
                          { id: "none", label: t("m6.adjNone") },
                          { id: "discount", label: t("m6.adjDiscount") },
                          { id: "extra", label: t("m6.adjExtra") },
                        ] as const
                      ).map((opt) => {
                        const active = adjMode === opt.id;
                        return (
                          <Pressable
                            key={opt.id}
                            onPress={() => setAdjMode(opt.id)}
                            style={[
                              styles.ciPayChip,
                              active && styles.ciPayChipActive,
                            ]}
                          >
                            <Text
                              style={[
                                styles.ciPayChipText,
                                active && styles.ciPayChipTextActive,
                              ]}
                            >
                              {opt.label}
                              {active ? " ✓" : ""}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </View>
                    {adjMode !== "none" ? (
                      <View style={{ marginTop: 10, gap: 2 }}>
                        <Text style={styles.ciFieldLabel}>{t("m6.adjAmountLabel")}</Text>
                        <TextInput
                          value={adjAmount}
                          onFocus={() => setFocusedField("adjAmount")}
                          onBlur={() => setFocusedField(null)}
                          onChangeText={setAdjAmount}
                          keyboardType="numeric"
                          placeholder="0"
                          placeholderTextColor="#94A3B8"
                          style={[
                            styles.ciInputBold,
                            focusedField === "adjAmount" && styles.ciInputFocused,
                          ]}
                        />
                        <Text style={styles.ciFieldLabel}>{t("m6.adjReasonLabel")}</Text>
                        <TextInput
                          value={adjReason}
                          onFocus={() => setFocusedField("adjReason")}
                          onBlur={() => setFocusedField(null)}
                          onChangeText={setAdjReason}
                          placeholder={t("m6.adjReasonPlaceholder")}
                          placeholderTextColor="#94A3B8"
                          style={[
                            styles.ciInput,
                            focusedField === "adjReason" && styles.ciInputFocused,
                          ]}
                        />
                      </View>
                    ) : null}
                  </View>

                  <Text style={styles.ciFieldLabel}>Next Room Status</Text>
                  <View style={[styles.chipsWrap, { marginBottom: 14 }]}>
                    {(
                      [
                        { id: "cleaning", label: "Needs Cleaning" },
                        { id: "vacant", label: "Mark Vacant" },
                      ] as const
                    ).map((s) => {
                      const active = nextRoomStatus === s.id;
                      return (
                        <Pressable
                          key={s.id}
                          onPress={() => setNextRoomStatus(s.id)}
                          style={[
                            styles.ciPayChip,
                            active && styles.ciPayChipActive,
                          ]}
                        >
                          <Text
                            style={[
                              styles.ciPayChipText,
                              active && styles.ciPayChipTextActive,
                            ]}
                          >
                            {s.label}
                            {active ? " ✓" : ""}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>

                  {detail?.group_billing_summary &&
                  detail.group_billing_summary.active_rooms_count > 1 ? (
                    <View style={{ gap: 10 }}>
                      <Pressable
                        disabled={submitting}
                        onPress={() => void handleCheckout("group")}
                        style={[styles.ciSubmitBtn, submitting && { opacity: 0.6 }]}
                      >
                        <Text style={styles.ciSubmitBtnText}>
                          Checkout All{" "}
                          {detail.group_billing_summary.active_rooms_count} Rooms
                        </Text>
                      </Pressable>

                      <View style={styles.occSubDivider}>
                        <Text style={styles.ciFieldLabel}>
                          {t("m6.settlementModeLabel", { room: roomLabel })}
                        </Text>
                        <View style={{ gap: 6, marginBottom: 8 }}>
                          <Pressable
                            onPress={() => setSingleSettlementMode("in_group")}
                            style={[
                              styles.ciPayChip,
                              singleSettlementMode === "in_group" &&
                                styles.ciPayChipActive,
                            ]}
                          >
                            <Text
                              style={[
                                styles.ciPayChipText,
                                singleSettlementMode === "in_group" &&
                                  styles.ciPayChipTextActive,
                              ]}
                            >
                              {t("m6.settleInGroup")}
                              {singleSettlementMode === "in_group" ? " ✓" : ""}
                            </Text>
                          </Pressable>
                          <Pressable
                            onPress={() =>
                              setSingleSettlementMode("settled_separately")
                            }
                            style={[
                              styles.ciPayChip,
                              singleSettlementMode === "settled_separately" &&
                                styles.ciPayChipActive,
                            ]}
                          >
                            <Text
                              style={[
                                styles.ciPayChipText,
                                singleSettlementMode === "settled_separately" &&
                                  styles.ciPayChipTextActive,
                              ]}
                            >
                              {t("m6.settleSeparately")}
                              {singleSettlementMode === "settled_separately"
                                ? " ✓"
                                : ""}
                            </Text>
                          </Pressable>
                        </View>
                        <Pressable
                          disabled={submitting}
                          onPress={() => void handleCheckout("single")}
                          style={[
                            styles.occOutlineSubmitBtn,
                            submitting && { opacity: 0.6 },
                          ]}
                        >
                          <Text style={styles.occOutlineSubmitBtnText}>
                            {t("m6.checkoutSingleBtn", { room: roomLabel })}
                          </Text>
                        </Pressable>
                      </View>
                    </View>
                  ) : (
                    <>
                      <Text style={[styles.muted, { marginBottom: 10 }]}>
                        Generates a single-use direct-repeat Return Code for{" "}
                        {stay.guest_name} (estimated balance ₹
                        {Math.round(balanceDue).toLocaleString("en-IN")}).
                      </Text>

                      <Pressable
                        disabled={submitting}
                        onPress={() => void handleCheckout("single")}
                        style={[styles.ciSubmitBtn, submitting && { opacity: 0.6 }]}
                      >
                        <Text style={styles.ciSubmitBtnText}>
                          Complete Checkout · Room {roomLabel}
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

              {/* ── Primary Bottom CTA: Checkout ── */}
              {occTab !== "checkout" ? (
                <Pressable
                  onPress={() => {
                    setServerError(null);
                    setOccTab("checkout");
                    setTimeout(() => {
                      scrollRef.current?.scrollToEnd({ animated: true });
                    }, 120);
                  }}
                  style={({ pressed }) => [
                    styles.occCheckoutCtaBtn,
                    pressed && { opacity: 0.9 },
                  ]}
                >
                  <LogOut size={17} color="#FFFFFF" />
                  <Text style={styles.ciSubmitBtnText}>
                    Checkout & Send Return Code
                  </Text>
                </Pressable>
              ) : null}
            </View>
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

              <View style={styles.ciSegWrap}>
                {(
                  [
                    { id: "checkin", label: "Walk-In Guest" },
                    { id: "booking", label: "Upcoming Booking" },
                  ] as const
                ).map((tab) => {
                  const active = vacantTab === tab.id;
                  return (
                    <Pressable
                      key={tab.id}
                      onPress={() => {
                        setVacantTab(tab.id);
                        setCheckinStep("form");
                        setServerError(null);
                      }}
                      style={[styles.ciSegTab, active && styles.ciSegTabActive]}
                    >
                      <Text
                        style={[
                          styles.ciSegText,
                          active && styles.ciSegTextActive,
                        ]}
                      >
                        {tab.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>

              {vacantTab === "checkin" && onOpenSelfCheckinQr ? (
                <Pressable
                  onPress={onOpenSelfCheckinQr}
                  style={({ pressed }) => [
                    styles.ciQrBanner,
                    pressed && { opacity: 0.9 },
                  ]}
                >
                  <View style={styles.ciQrIconBox}>
                    <QrCode size={22} color="#FFFFFF" />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.ciQrTitle}>Show Guest Self Check-In QR</Text>
                    <Text style={styles.ciQrSub}>
                      Guest fills this form on their own phone →
                    </Text>
                  </View>
                </Pressable>
              ) : null}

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
                          onPress={() => {
                            if (isPdfKycAsset(regIdFrontPath || idFrontPreviewUri)) {
                              void Linking.openURL(idFrontPreviewUri);
                            } else {
                              setZoomUri(idFrontPreviewUri);
                            }
                          }}
                          style={styles.reviewThumb}
                        >
                          {isPdfKycAsset(regIdFrontPath || idFrontPreviewUri) ? (
                            <View style={[styles.reviewThumbImg, { alignItems: "center", justifyContent: "center", backgroundColor: "#EFF6FF", gap: 3 }]}>
                              <FileText size={20} color={SARAI_V2_COLORS.brandPrimary} />
                              <Text style={{ fontFamily: SARAI_V2_FONTS.bold, fontSize: 10, color: SARAI_V2_COLORS.brandPrimary }}>PDF</Text>
                            </View>
                          ) : (
                            <Image
                              source={{ uri: idFrontPreviewUri }}
                              style={styles.reviewThumbImg}
                              resizeMode="cover"
                            />
                          )}
                          <Text style={styles.reviewThumbLbl}>{t("records.idFront")}</Text>
                        </Pressable>
                      ) : null}
                      {idBackPreviewUri ? (
                        <Pressable
                          onPress={() => {
                            if (isPdfKycAsset(regIdBackPath || idBackPreviewUri)) {
                              void Linking.openURL(idBackPreviewUri);
                            } else {
                              setZoomUri(idBackPreviewUri);
                            }
                          }}
                          style={styles.reviewThumb}
                        >
                          {isPdfKycAsset(regIdBackPath || idBackPreviewUri) ? (
                            <View style={[styles.reviewThumbImg, { alignItems: "center", justifyContent: "center", backgroundColor: "#EFF6FF", gap: 3 }]}>
                              <FileText size={20} color={SARAI_V2_COLORS.brandPrimary} />
                              <Text style={{ fontFamily: SARAI_V2_FONTS.bold, fontSize: 10, color: SARAI_V2_COLORS.brandPrimary }}>PDF</Text>
                            </View>
                          ) : (
                            <Image
                              source={{ uri: idBackPreviewUri }}
                              style={styles.reviewThumbImg}
                              resizeMode="cover"
                            />
                          )}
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
                                    onPress={() => {
                                      if (isPdfKycAsset(cg.idFrontPath || cg.idFrontPreview)) {
                                        void Linking.openURL(cg.idFrontPreview!);
                                      } else {
                                        setZoomUri(cg.idFrontPreview);
                                      }
                                    }}
                                    style={styles.reviewThumb}
                                  >
                                    {isPdfKycAsset(cg.idFrontPath || cg.idFrontPreview) ? (
                                      <View style={[styles.reviewThumbImg, { alignItems: "center", justifyContent: "center", backgroundColor: "#EFF6FF", gap: 3 }]}>
                                        <FileText size={20} color={SARAI_V2_COLORS.brandPrimary} />
                                        <Text style={{ fontFamily: SARAI_V2_FONTS.bold, fontSize: 10, color: SARAI_V2_COLORS.brandPrimary }}>PDF</Text>
                                      </View>
                                    ) : (
                                      <Image
                                        source={{ uri: cg.idFrontPreview }}
                                        style={styles.reviewThumbImg}
                                        resizeMode="cover"
                                      />
                                    )}
                                    <Text style={styles.reviewThumbLbl}>{t("records.idFront")}</Text>
                                  </Pressable>
                                ) : null}
                                {cg.idBackPreview ? (
                                  <Pressable
                                    onPress={() => {
                                      if (isPdfKycAsset(cg.idBackPath || cg.idBackPreview)) {
                                        void Linking.openURL(cg.idBackPreview!);
                                      } else {
                                        setZoomUri(cg.idBackPreview);
                                      }
                                    }}
                                    style={styles.reviewThumb}
                                  >
                                    {isPdfKycAsset(cg.idBackPath || cg.idBackPreview) ? (
                                      <View style={[styles.reviewThumbImg, { alignItems: "center", justifyContent: "center", backgroundColor: "#EFF6FF", gap: 3 }]}>
                                        <FileText size={20} color={SARAI_V2_COLORS.brandPrimary} />
                                        <Text style={{ fontFamily: SARAI_V2_FONTS.bold, fontSize: 10, color: SARAI_V2_COLORS.brandPrimary }}>PDF</Text>
                                      </View>
                                    ) : (
                                      <Image
                                        source={{ uri: cg.idBackPreview }}
                                        style={styles.reviewThumbImg}
                                        resizeMode="cover"
                                      />
                                    )}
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
                /* ================= FULL STAFF CHECK-IN FORM (4-CARD LAYOUT) ================= */
                <View
                  style={styles.ciFormWrap}
                  onLayout={(e) => {
                    sectionYRef.current = e.nativeEvent.layout.y;
                  }}
                >
                  {selectedBookingId ? (
                    <View style={styles.bookingBadge}>
                      <Text style={styles.bookingBadgeText}>
                        Converting confirmed booking to check-in
                      </Text>
                    </View>
                  ) : null}

                  {/* ── Card 1: Primary Guest & Stay ── */}
                  <View
                    style={styles.ciCard}
                    onLayout={(e) => {
                      cardYRef.current.card1 = e.nativeEvent.layout.y;
                    }}
                  >
                    <Text style={styles.ciCardTitle}>1. Primary Guest &amp; Stay</Text>

                    <View
                      onLayout={(e) => {
                        fieldYRef.current.guestPhone = e.nativeEvent.layout.y;
                      }}
                    >
                      <Text
                        style={[
                          styles.ciFieldLabel,
                          checkinErrors.guestPhone && styles.labelError,
                        ]}
                      >
                        Guest Mobile Number *
                      </Text>
                      <View
                        style={[
                          styles.ciPhoneRow,
                          focusedField === "guestPhone" && styles.ciPhoneRowFocused,
                          checkinErrors.guestPhone && styles.inputError,
                        ]}
                      >
                        <Text style={styles.ciPhonePrefix}>+91</Text>
                        <TextInput
                          ref={(el) => {
                            inputRefs.current.guestPhone = el;
                          }}
                          style={styles.ciPhoneInput}
                          selectionColor="#93C5FD"
                          value={guestPhone}
                          onFocus={() => setFocusedField("guestPhone")}
                          onBlur={() => setFocusedField((curr) => (curr === "guestPhone" ? null : curr))}
                          onChangeText={(v) => {
                            setGuestPhone(v.replace(/[^0-9]/g, "").slice(0, 10));
                            clearCheckinError("guestPhone");
                          }}
                          placeholder="98765 43210"
                          placeholderTextColor="#94A3B8"
                          keyboardType="phone-pad"
                          maxLength={10}
                        />
                      </View>
                      {checkinErrors.guestPhone ? (
                        <Text style={styles.fieldErrText}>{checkinErrors.guestPhone}</Text>
                      ) : null}
                    </View>

                    <View
                      onLayout={(e) => {
                        fieldYRef.current.guestName = e.nativeEvent.layout.y;
                      }}
                    >
                      <Text
                        style={[
                          styles.ciFieldLabel,
                          checkinErrors.guestName && styles.labelError,
                        ]}
                      >
                        Guest Full Name *
                      </Text>
                      <TextInput
                        ref={(el) => {
                          inputRefs.current.guestName = el;
                        }}
                        style={[
                          styles.ciInput,
                          focusedField === "guestName" && styles.ciInputFocused,
                          checkinErrors.guestName && styles.inputError,
                        ]}
                        selectionColor="#93C5FD"
                        onFocus={() => setFocusedField("guestName")}
                        onBlur={() => setFocusedField((curr) => (curr === "guestName" ? null : curr))}
                        value={guestName}
                        onChangeText={(v) => {
                          setGuestName(v);
                          clearCheckinError("guestName");
                        }}
                        placeholder="Full name as per ID"
                        placeholderTextColor="#94A3B8"
                      />
                      {checkinErrors.guestName ? (
                        <Text style={styles.fieldErrText}>{checkinErrors.guestName}</Text>
                      ) : null}
                    </View>

                    {renderCheckinDtInput(
                      "checkinDatetimeLocal",
                      "Check-In Date & Time *",
                      regCheckinLocal,
                    )}
                    {renderCheckinDtInput(
                      "checkoutDatetimeLocal",
                      "Check-Out Date & Time *",
                      regCheckoutLocal,
                    )}

                    <View
                      onLayout={(e) => {
                        fieldYRef.current.tariff = e.nativeEvent.layout.y;
                      }}
                    >
                      <Text
                        style={[
                          styles.ciFieldLabel,
                          checkinErrors.tariff && styles.labelError,
                        ]}
                      >
                        Room Rate / Night (₹) *
                      </Text>
                      <TextInput
                        ref={(el) => {
                          inputRefs.current.tariff = el;
                        }}
                        style={[
                          styles.ciInputBold,
                          focusedField === "tariff" && styles.ciInputFocused,
                          checkinErrors.tariff && styles.inputError,
                        ]}
                        selectionColor="#93C5FD"
                        onFocus={() => setFocusedField("tariff")}
                        onBlur={() => setFocusedField((curr) => (curr === "tariff" ? null : curr))}
                        value={tariff}
                        keyboardType="number-pad"
                        placeholder="1,400"
                        placeholderTextColor="#94A3B8"
                        onChangeText={(v) => {
                          setTariff(v.replace(/[^0-9.]/g, ""));
                          clearCheckinError("tariff");
                        }}
                      />
                      {checkinErrors.tariff ? (
                        <Text style={styles.fieldErrText}>{checkinErrors.tariff}</Text>
                      ) : null}
                    </View>

                    <View
                      onLayout={(e) => {
                        fieldYRef.current.advancePaid = e.nativeEvent.layout.y;
                      }}
                    >
                      <Text
                        style={[
                          styles.ciFieldLabel,
                          checkinErrors.advancePaid && styles.labelError,
                        ]}
                      >
                        Advance Paid (₹)
                      </Text>
                      <TextInput
                        ref={(el) => {
                          inputRefs.current.advancePaid = el;
                        }}
                        style={[
                          styles.ciInputBold,
                          focusedField === "advancePaid" && styles.ciInputFocused,
                          checkinErrors.advancePaid && styles.inputError,
                        ]}
                        selectionColor="#93C5FD"
                        onFocus={() => setFocusedField("advancePaid")}
                        onBlur={() => setFocusedField((curr) => (curr === "advancePaid" ? null : curr))}
                        value={advancePaid}
                        keyboardType="number-pad"
                        placeholder="0"
                        placeholderTextColor="#94A3B8"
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

                    <Text style={styles.ciEyebrow}>PAYMENT MODE</Text>
                    <View style={styles.chipsWrap}>
                      {PAYMENT_MODES.map((m) => {
                        const active = advanceMode === m;
                        return (
                          <Pressable
                            key={m}
                            onPress={() => setAdvanceMode(m)}
                            style={[
                              styles.ciPayChip,
                              active && styles.ciPayChipActive,
                            ]}
                          >
                            <Text
                              style={[
                                styles.ciPayChipText,
                                active && styles.ciPayChipTextActive,
                              ]}
                            >
                              {PAYMENT_MODE_LABELS[m]}
                              {active ? " ✓" : ""}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </View>

                    {extraRooms.length > 0 ? (
                      <View style={{ marginTop: 12, gap: 8 }}>
                        {extraRooms.map((er, idx) => (
                          <View key={er.room_id} style={styles.ciExtraRoomCard}>
                            <View style={styles.ciExtraRoomTop}>
                              <Text style={styles.ciExtraRoomTitle}>
                                Room {er.room_label}
                              </Text>
                              <Pressable
                                onPress={() =>
                                  setExtraRooms((prev) => prev.filter((_, i) => i !== idx))
                                }
                              >
                                <Text style={styles.ciRemoveText}>
                                  {t("m6.removeRoom")}
                                </Text>
                              </Pressable>
                            </View>
                            <Text style={styles.ciFieldLabel}>
                              {t("m6.roomTariffLabel", { room: er.room_label })}
                            </Text>
                            <TextInput
                              style={[styles.ciInputBold, { marginBottom: 0 }]}
                              value={er.tariff}
                              keyboardType="numeric"
                              onChangeText={(val) =>
                                setExtraRooms((prev) =>
                                  prev.map((item, i) =>
                                    i === idx ? { ...item, tariff: val } : item,
                                  ),
                                )
                              }
                            />
                          </View>
                        ))}
                      </View>
                    ) : null}

                    {(detail?.available_rooms ?? []).filter(
                      (r) => r.id !== roomId && !extraRooms.some((er) => er.room_id === r.id),
                    ).length > 0 ? (
                      <View style={{ marginTop: 12 }}>
                        <Pressable
                          onPress={() => setShowAddExtraRoom((p) => !p)}
                          style={styles.ciAddRoomBtn}
                        >
                          <Text style={styles.ciAddRoomBtnText}>
                            {showAddExtraRoom ? t("common.close") : t("m6.addAnotherRoom")}
                          </Text>
                        </Pressable>
                        {showAddExtraRoom ? (
                          <View style={[styles.chipsWrap, { marginTop: 8 }]}>
                            {(detail?.available_rooms ?? [])
                              .filter(
                                (r) =>
                                  r.id !== roomId &&
                                  !extraRooms.some((er) => er.room_id === r.id),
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
                                    style={styles.ciPayChip}
                                  >
                                    <Text style={styles.ciPayChipText}>RM {r.label}</Text>
                                  </Pressable>
                                );
                              })}
                          </View>
                        ) : null}
                      </View>
                    ) : null}
                  </View>

                  {/* ── Card 2: Number of Guests ── */}
                  <View
                    style={[
                      styles.ciCard,
                      Boolean(checkinErrors.guestDemographics) && styles.demoBoxError,
                    ]}
                    onLayout={(e) => {
                      cardYRef.current.card2 = e.nativeEvent.layout.y;
                      fieldYRef.current.guestDemographics = 0;
                    }}
                  >
                    <View style={styles.ciCardHeaderRow}>
                      <Text
                        style={[
                          styles.ciCardTitle,
                          { marginBottom: 0 },
                          Boolean(checkinErrors.guestDemographics) && styles.labelError,
                        ]}
                      >
                        2. Number of Guests
                      </Text>
                      <View
                        style={[
                          styles.ciTotalPill,
                          Boolean(checkinErrors.guestDemographics) && {
                            backgroundColor: "#DC2626",
                          },
                        ]}
                      >
                        <Text
                          style={[
                            styles.ciTotalPillText,
                            Boolean(checkinErrors.guestDemographics) && {
                              color: "#FFFFFF",
                            },
                          ]}
                        >
                          Total: {totalGuests} {totalGuests === 1 ? "Guest" : "Guests"}
                        </Text>
                      </View>
                    </View>
                    <View style={{ gap: 8 }}>
                      {(
                        [
                          [
                            { label: "Men", val: menCount, set: setMenCount },
                            { label: "Women", val: womenCount, set: setWomenCount },
                          ],
                          [
                            { label: "Boys", val: boysCount, set: setBoysCount },
                            { label: "Girls", val: girlsCount, set: setGirlsCount },
                          ],
                        ] as const
                      ).map((row, rowIdx) => (
                        <View key={rowIdx} style={styles.ciGuestRow}>
                          {row.map((item) => (
                            <View key={item.label} style={styles.ciGuestTile}>
                              <Text style={styles.ciGuestLbl}>{item.label}</Text>
                              <View style={styles.ciGuestStepper}>
                                <Pressable
                                  hitSlop={6}
                                  onPress={() => {
                                    item.set((c) => Math.max(0, c - 1));
                                    clearCheckinError("guestDemographics");
                                  }}
                                  style={styles.ciGuestStepBtn}
                                >
                                  <Text style={styles.ciGuestMinus}>−</Text>
                                </Pressable>
                                <Text style={styles.ciGuestVal}>{item.val}</Text>
                                <Pressable
                                  hitSlop={6}
                                  onPress={() => {
                                    item.set((c) => Math.min(20, c + 1));
                                    clearCheckinError("guestDemographics");
                                  }}
                                  style={styles.ciGuestStepBtn}
                                >
                                  <Text style={styles.ciGuestPlus}>+</Text>
                                </Pressable>
                              </View>
                            </View>
                          ))}
                        </View>
                      ))}
                    </View>
                    {checkinErrors.guestDemographics ? (
                      <Text style={[styles.fieldErrText, { marginBottom: 0, marginTop: 8 }]}>
                        {checkinErrors.guestDemographics}
                      </Text>
                    ) : null}
                  </View>

                  {/* ── Card 3: Register Details (Police / Hotel Register) ── */}
                  <View
                    style={styles.ciCard}
                    onLayout={(e) => {
                      cardYRef.current.card3 = e.nativeEvent.layout.y;
                    }}
                  >
                    <Text style={styles.ciCardTitle}>
                      3. Register Details (Police / Hotel Register)
                    </Text>

                    <View
                      onLayout={(e) => {
                        fieldYRef.current.fatherName = e.nativeEvent.layout.y;
                      }}
                    >
                      <Text
                        style={[
                          styles.ciFieldLabel,
                          checkinErrors.fatherName && styles.labelError,
                        ]}
                      >
                        Father / Guardian Name
                      </Text>
                      <TextInput
                        ref={(el) => {
                          inputRefs.current.fatherName = el;
                        }}
                        style={[
                          styles.ciInput,
                          focusedField === "fatherName" && styles.ciInputFocused,
                          checkinErrors.fatherName && styles.inputError,
                        ]}
                        selectionColor="#93C5FD"
                        onFocus={() => setFocusedField("fatherName")}
                        onBlur={() => setFocusedField((curr) => (curr === "fatherName" ? null : curr))}
                        value={regFatherName}
                        onChangeText={(v) => {
                          setRegFatherName(v);
                          clearCheckinError("fatherName");
                        }}
                        placeholder="Full name"
                        placeholderTextColor="#94A3B8"
                      />
                      {checkinErrors.fatherName ? (
                        <Text style={styles.fieldErrText}>{checkinErrors.fatherName}</Text>
                      ) : null}
                    </View>

                    <View
                      onLayout={(e) => {
                        fieldYRef.current.nationality = e.nativeEvent.layout.y;
                      }}
                    >
                      <Text
                        style={[
                          styles.ciFieldLabel,
                          checkinErrors.nationality && styles.labelError,
                        ]}
                      >
                        Nationality
                      </Text>
                      <TextInput
                        ref={(el) => {
                          inputRefs.current.nationality = el;
                        }}
                        style={[
                          styles.ciInput,
                          focusedField === "nationality" && styles.ciInputFocused,
                          checkinErrors.nationality && styles.inputError,
                        ]}
                        selectionColor="#93C5FD"
                        onFocus={() => setFocusedField("nationality")}
                        onBlur={() => setFocusedField((curr) => (curr === "nationality" ? null : curr))}
                        value={regNationality}
                        onChangeText={(v) => {
                          setRegNationality(v);
                          clearCheckinError("nationality");
                        }}
                        placeholder="Indian"
                        placeholderTextColor="#94A3B8"
                      />
                      {checkinErrors.nationality ? (
                        <Text style={styles.fieldErrText}>{checkinErrors.nationality}</Text>
                      ) : null}
                    </View>

                    <View
                      onLayout={(e) => {
                        fieldYRef.current.comingFrom = e.nativeEvent.layout.y;
                      }}
                    >
                      <Text
                        style={[
                          styles.ciFieldLabel,
                          checkinErrors.comingFrom && styles.labelError,
                        ]}
                      >
                        Coming From
                      </Text>
                      <TextInput
                        ref={(el) => {
                          inputRefs.current.comingFrom = el;
                        }}
                        style={[
                          styles.ciInput,
                          focusedField === "comingFrom" && styles.ciInputFocused,
                          checkinErrors.comingFrom && styles.inputError,
                        ]}
                        selectionColor="#93C5FD"
                        onFocus={() => setFocusedField("comingFrom")}
                        onBlur={() => setFocusedField((curr) => (curr === "comingFrom" ? null : curr))}
                        value={regComingFrom}
                        onChangeText={(v) => {
                          setRegComingFrom(v);
                          clearCheckinError("comingFrom");
                        }}
                        placeholder="City"
                        placeholderTextColor="#94A3B8"
                      />
                      {checkinErrors.comingFrom ? (
                        <Text style={styles.fieldErrText}>{checkinErrors.comingFrom}</Text>
                      ) : null}
                    </View>

                    <View
                      onLayout={(e) => {
                        fieldYRef.current.goingTo = e.nativeEvent.layout.y;
                      }}
                    >
                      <Text
                        style={[
                          styles.ciFieldLabel,
                          checkinErrors.goingTo && styles.labelError,
                        ]}
                      >
                        Going To
                      </Text>
                      <TextInput
                        ref={(el) => {
                          inputRefs.current.goingTo = el;
                        }}
                        style={[
                          styles.ciInput,
                          focusedField === "goingTo" && styles.ciInputFocused,
                          checkinErrors.goingTo && styles.inputError,
                        ]}
                        selectionColor="#93C5FD"
                        onFocus={() => setFocusedField("goingTo")}
                        onBlur={() => setFocusedField((curr) => (curr === "goingTo" ? null : curr))}
                        value={regGoingTo}
                        onChangeText={(v) => {
                          setRegGoingTo(v);
                          clearCheckinError("goingTo");
                        }}
                        placeholder="Next stop"
                        placeholderTextColor="#94A3B8"
                      />
                      {checkinErrors.goingTo ? (
                        <Text style={styles.fieldErrText}>{checkinErrors.goingTo}</Text>
                      ) : null}
                    </View>

                    <View
                      onLayout={(e) => {
                        fieldYRef.current.vehicleNumber = e.nativeEvent.layout.y;
                      }}
                    >
                      <View style={styles.ciVehHeader}>
                        <Text
                          style={[
                            styles.ciFieldLabel,
                            { marginTop: 0, marginBottom: 0 },
                            checkinErrors.vehicleNumber && styles.labelError,
                          ]}
                        >
                          {regNoVehicle ? "Vehicle Number" : "Vehicle Number *"}
                        </Text>
                        <Pressable
                          accessibilityRole="checkbox"
                          accessibilityState={{ checked: regNoVehicle }}
                          onPress={() => {
                            const next = !regNoVehicle;
                            setRegNoVehicle(next);
                            if (next) setRegVehicle("");
                            clearCheckinError("vehicleNumber");
                          }}
                          style={styles.ciNoVehCheckboxRow}
                        >
                          <View
                            style={[
                              styles.ciNoVehBox,
                              regNoVehicle && styles.ciNoVehBoxChecked,
                            ]}
                          >
                            {regNoVehicle ? (
                              <Check size={12} color="#FFFFFF" strokeWidth={3} />
                            ) : null}
                          </View>
                          <Text style={styles.ciNoVehCheckboxText}>
                            No Vehicle / Taxi / Bus
                          </Text>
                        </Pressable>
                      </View>
                      <TextInput
                        ref={(el) => {
                          inputRefs.current.vehicleNumber = el;
                        }}
                        editable={!regNoVehicle}
                        style={[
                          styles.ciInput,
                          focusedField === "vehicleNumber" && !regNoVehicle && styles.ciInputFocused,
                          regNoVehicle && { backgroundColor: "#F8FAFC", color: "#94A3B8" },
                          checkinErrors.vehicleNumber && styles.inputError,
                        ]}
                        selectionColor="#93C5FD"
                        onFocus={() => setFocusedField("vehicleNumber")}
                        onBlur={() => setFocusedField((curr) => (curr === "vehicleNumber" ? null : curr))}
                        value={regVehicle}
                        autoCapitalize="characters"
                        onChangeText={(v) => {
                          setRegVehicle(v.toUpperCase());
                          clearCheckinError("vehicleNumber");
                        }}
                        placeholder={regNoVehicle ? "No private vehicle" : "UK07AB1234"}
                        placeholderTextColor="#94A3B8"
                      />
                      {checkinErrors.vehicleNumber ? (
                        <Text style={styles.fieldErrText}>
                          {checkinErrors.vehicleNumber}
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
                          styles.ciFieldLabel,
                          checkinErrors.guestAddress && styles.labelError,
                        ]}
                      >
                        Home Address
                      </Text>
                      <TextInput
                        ref={(el) => {
                          inputRefs.current.guestAddress = el;
                        }}
                        style={[
                          styles.ciInput,
                          { minHeight: 68, textAlignVertical: "top", marginBottom: 4 },
                          focusedField === "guestAddress" && styles.ciInputFocused,
                          checkinErrors.guestAddress && styles.inputError,
                        ]}
                        selectionColor="#93C5FD"
                        onFocus={() => setFocusedField("guestAddress")}
                        onBlur={() => setFocusedField((curr) => (curr === "guestAddress" ? null : curr))}
                        multiline
                        value={regAddress}
                        onChangeText={(v) => {
                          setRegAddress(v);
                          clearCheckinError("guestAddress");
                        }}
                        placeholder="House / Street, City, State, PIN"
                        placeholderTextColor="#94A3B8"
                      />
                      {checkinErrors.guestAddress ? (
                        <Text style={styles.fieldErrText}>{checkinErrors.guestAddress}</Text>
                      ) : null}
                    </View>

                    <Pressable
                      onPress={() => setShowExtraOptions((p) => !p)}
                      style={styles.ciExtraToggle}
                    >
                      <Text style={styles.ciExtraToggleText}>
                        {extraOptionsVisible
                          ? "Hide Return Code & Staff Note"
                          : "+ Add Return Code or Staff Note (optional)"}
                      </Text>
                    </Pressable>

                    {extraOptionsVisible ? (
                      <View style={{ marginTop: 8 }}>
                        <View
                          onLayout={(e) => {
                            fieldYRef.current.returnCode = e.nativeEvent.layout.y;
                          }}
                        >
                          <Text
                            style={[
                              styles.ciFieldLabel,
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
                              styles.ciInput,
                              focusedField === "returnCode" && styles.ciInputFocused,
                              checkinErrors.returnCode && styles.inputError,
                            ]}
                            selectionColor="#93C5FD"
                            onFocus={() => setFocusedField("returnCode")}
                            onBlur={() => setFocusedField((curr) => (curr === "returnCode" ? null : curr))}
                            value={returnCodeInput}
                            autoCapitalize="characters"
                            onChangeText={(v) => {
                              setReturnCodeInput(v);
                              clearCheckinError("returnCode");
                            }}
                            placeholder="SARAI-XXXXXX"
                            placeholderTextColor="#94A3B8"
                          />
                          {checkinErrors.returnCode ? (
                            <Text style={styles.fieldErrText}>
                              {checkinErrors.returnCode}
                            </Text>
                          ) : null}
                        </View>

                        <View>
                          <Text style={styles.ciFieldLabel}>
                            {t("m6.staffNoteLabel")} · {t("m6.staffNotePrivate")}
                          </Text>
                          <TextInput
                            style={[
                              styles.ciInput,
                              { minHeight: 48, marginBottom: 0 },
                              focusedField === "directStaffNote" && styles.ciInputFocused,
                            ]}
                            selectionColor="#93C5FD"
                            onFocus={() => setFocusedField("directStaffNote")}
                            onBlur={() => setFocusedField((curr) => (curr === "directStaffNote" ? null : curr))}
                            value={directStaffNote}
                            onChangeText={setDirectStaffNote}
                            multiline
                            placeholder={t("m6.staffNotePlaceholder")}
                            placeholderTextColor="#94A3B8"
                          />
                        </View>
                      </View>
                    ) : null}
                  </View>

                  {/* ── Card 4: ID Proof & Guest Signature ── */}
                  <View
                    style={styles.ciCard}
                    onLayout={(e) => {
                      cardYRef.current.card4 = e.nativeEvent.layout.y;
                    }}
                  >
                    <View style={styles.ciCardHeaderRow}>
                      <Text
                        style={[
                          styles.ciCardTitle,
                          { flex: 1, marginBottom: 0, paddingRight: 8 },
                        ]}
                      >
                        4. ID Proof &amp; Guest Signature
                      </Text>
                      <Pressable
                        onPress={handleAddDirectCoGuest}
                        style={({ pressed }) => [
                          styles.ciAddGuestBtn,
                          pressed && { opacity: 0.85 },
                        ]}
                      >
                        <Text style={styles.ciAddGuestBtnText}>+ Add Guest ID</Text>
                      </Pressable>
                    </View>

                    <View
                      style={{ marginBottom: 12 }}
                      onLayout={(e) => {
                        fieldYRef.current.idType = e.nativeEvent.layout.y;
                      }}
                    >
                      <View style={styles.chipsWrap}>
                        {REGISTER_ID_TYPES.map((opt) => {
                          const active = regIdType === opt.value;
                          return (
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
                                styles.ciIdChip,
                                active && styles.ciIdChipActive,
                              ]}
                            >
                              <Text
                                style={[
                                  styles.ciIdChipText,
                                  active && styles.ciIdChipTextActive,
                                ]}
                              >
                                {opt.label}
                                {active ? " ✓" : ""}
                              </Text>
                            </Pressable>
                          );
                        })}
                      </View>
                      {checkinErrors.idType ? (
                        <Text style={styles.fieldErrText}>{checkinErrors.idType}</Text>
                      ) : null}
                    </View>

                    <View
                      style={[styles.twoCol, { marginBottom: 14 }]}
                      onLayout={(e) => {
                        rowYRef.current.idPhotosRow = e.nativeEvent.layout.y;
                      }}
                    >
                      <View style={styles.colField}>
                        <Pressable
                          disabled={uploadingKyc !== null}
                          onPress={() => setPhotoPromptSide("front")}
                          style={[
                            styles.ciPhotoCard,
                            Boolean(regIdFrontPath) && styles.ciPhotoCardDone,
                            Boolean(checkinErrors.idFrontPath) && styles.ciPhotoCardError,
                          ]}
                        >
                          {idFrontPreviewUri ? (
                            isPdfKycAsset(regIdFrontPath || idFrontPreviewUri) ? (
                              <View style={[styles.ciPhotoThumb, { alignItems: "center", justifyContent: "center", backgroundColor: "#EFF6FF", borderWidth: 1, borderColor: "#BFDBFE" }]}>
                                <FileText size={16} color={SARAI_V2_COLORS.brandPrimary} />
                              </View>
                            ) : (
                              <Image
                                source={{ uri: idFrontPreviewUri }}
                                style={styles.ciPhotoThumb}
                                resizeMode="cover"
                              />
                            )
                          ) : (
                            <Camera
                              size={20}
                              color={
                                checkinErrors.idFrontPath
                                  ? "#DC2626"
                                  : regIdFrontPath
                                    ? "#16A34A"
                                    : "#475569"
                              }
                            />
                          )}
                          <Text
                            style={[
                              styles.ciPhotoTitle,
                              Boolean(regIdFrontPath) && styles.ciPhotoTitleDone,
                              Boolean(checkinErrors.idFrontPath) && styles.labelError,
                            ]}
                            numberOfLines={1}
                          >
                            {uploadingKyc === "front"
                              ? "Uploading..."
                              : regIdFrontPath
                                ? "ID Front Captured ✓"
                                : "ID Front Photo"}
                          </Text>
                          <Text style={styles.ciPhotoSub}>
                            {regIdFrontPath ? "Tap to retake" : "Tap to capture"}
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
                            styles.ciPhotoCard,
                            Boolean(regIdBackPath) && styles.ciPhotoCardDone,
                            Boolean(checkinErrors.idBackPath) && styles.ciPhotoCardError,
                          ]}
                        >
                          {idBackPreviewUri ? (
                            isPdfKycAsset(regIdBackPath || idBackPreviewUri) ? (
                              <View style={[styles.ciPhotoThumb, { alignItems: "center", justifyContent: "center", backgroundColor: "#EFF6FF", borderWidth: 1, borderColor: "#BFDBFE" }]}>
                                <FileText size={16} color={SARAI_V2_COLORS.brandPrimary} />
                              </View>
                            ) : (
                              <Image
                                source={{ uri: idBackPreviewUri }}
                                style={styles.ciPhotoThumb}
                                resizeMode="cover"
                              />
                            )
                          ) : (
                            <Camera
                              size={20}
                              color={
                                checkinErrors.idBackPath
                                  ? "#DC2626"
                                  : regIdBackPath
                                    ? "#16A34A"
                                    : "#475569"
                              }
                            />
                          )}
                          <Text
                            style={[
                              styles.ciPhotoTitle,
                              Boolean(regIdBackPath) && styles.ciPhotoTitleDone,
                              Boolean(checkinErrors.idBackPath) && styles.labelError,
                            ]}
                            numberOfLines={1}
                          >
                            {uploadingKyc === "back"
                              ? "Uploading..."
                              : regIdBackPath
                                ? "ID Back Captured ✓"
                                : isStaffIdBackRequired(regIdType)
                                  ? "ID Back Photo"
                                  : "ID Back (Optional)"}
                          </Text>
                          <Text style={styles.ciPhotoSub}>
                            {regIdBackPath ? "Tap to retake" : "Tap to capture"}
                          </Text>
                        </Pressable>
                        {checkinErrors.idBackPath ? (
                          <Text style={styles.fieldErrText}>
                            {checkinErrors.idBackPath}
                          </Text>
                        ) : null}
                      </View>
                    </View>

                    {directCoGuests.length > 0 ? (
                      <View style={{ marginBottom: 14, gap: 10 }}>
                        {directCoGuests.map((cg, idx) => (
                          <View key={cg.localId} style={styles.ciCoGuestCard}>
                            <View style={styles.ciCoGuestHeader}>
                              <Text style={styles.ciCoGuestTitle}>
                                Guest #{idx + 2} ID
                              </Text>
                              <Pressable onPress={() => handleRemoveDirectCoGuest(cg.localId)}>
                                <Text style={styles.ciRemoveText}>
                                  {t("m6.removeGuest")}
                                </Text>
                              </Pressable>
                            </View>

                            <View>
                              <Text style={styles.ciFieldLabel}>{t("m6.coGuestName")}</Text>
                              <TextInput
                                style={styles.ciInput}
                                value={cg.fullName}
                                onChangeText={(txt) =>
                                  updateDirectCoGuest(cg.localId, { fullName: txt })
                                }
                                placeholder="Full Name"
                                placeholderTextColor="#94A3B8"
                              />
                            </View>

                            <View style={{ marginBottom: 10 }}>
                              <Text style={styles.ciFieldLabel}>{t("records.idType")}</Text>
                              <View style={styles.chipsWrap}>
                                {REGISTER_ID_TYPES.map((opt) => {
                                  const active = cg.idType === opt.value;
                                  return (
                                    <Pressable
                                      key={opt.value}
                                      onPress={() =>
                                        updateDirectCoGuest(cg.localId, { idType: opt.value })
                                      }
                                      style={[
                                        styles.ciIdChip,
                                        active && styles.ciIdChipActive,
                                      ]}
                                    >
                                      <Text
                                        style={[
                                          styles.ciIdChipText,
                                          active && styles.ciIdChipTextActive,
                                        ]}
                                      >
                                        {opt.label}
                                        {active ? " ✓" : ""}
                                      </Text>
                                    </Pressable>
                                  );
                                })}
                              </View>
                            </View>

                            <View style={[styles.twoCol, { marginBottom: 10 }]}>
                              <Pressable
                                disabled={uploadingCoKyc}
                                onPress={() =>
                                  setCoPhotoPrompt({ localId: cg.localId, side: "front" })
                                }
                                style={[
                                  styles.colField,
                                  styles.ciPhotoCard,
                                  Boolean(cg.idFrontPath) && styles.ciPhotoCardDone,
                                  { minHeight: 74, paddingVertical: 8 },
                                ]}
                              >
                                {cg.idFrontPreview ? (
                                  isPdfKycAsset(cg.idFrontPath || cg.idFrontPreview) ? (
                                    <View style={[styles.ciPhotoThumb, { alignItems: "center", justifyContent: "center", backgroundColor: "#EFF6FF", borderWidth: 1, borderColor: "#BFDBFE" }]}>
                                      <FileText size={16} color={SARAI_V2_COLORS.brandPrimary} />
                                    </View>
                                  ) : (
                                    <Image
                                      source={{ uri: cg.idFrontPreview }}
                                      style={styles.ciPhotoThumb}
                                      resizeMode="cover"
                                    />
                                  )
                                ) : (
                                  <Camera
                                    size={18}
                                    color={cg.idFrontPath ? "#16A34A" : "#475569"}
                                  />
                                )}
                                <Text
                                  style={[
                                    styles.ciPhotoTitle,
                                    Boolean(cg.idFrontPath) && styles.ciPhotoTitleDone,
                                  ]}
                                >
                                  {cg.idFrontPath ? "ID Front ✓" : "ID Front"}
                                </Text>
                              </Pressable>

                              <Pressable
                                disabled={uploadingCoKyc}
                                onPress={() =>
                                  setCoPhotoPrompt({ localId: cg.localId, side: "back" })
                                }
                                style={[
                                  styles.colField,
                                  styles.ciPhotoCard,
                                  Boolean(cg.idBackPath) && styles.ciPhotoCardDone,
                                  { minHeight: 74, paddingVertical: 8 },
                                ]}
                              >
                                {cg.idBackPreview ? (
                                  isPdfKycAsset(cg.idBackPath || cg.idBackPreview) ? (
                                    <View style={[styles.ciPhotoThumb, { alignItems: "center", justifyContent: "center", backgroundColor: "#EFF6FF", borderWidth: 1, borderColor: "#BFDBFE" }]}>
                                      <FileText size={16} color={SARAI_V2_COLORS.brandPrimary} />
                                    </View>
                                  ) : (
                                    <Image
                                      source={{ uri: cg.idBackPreview }}
                                      style={styles.ciPhotoThumb}
                                      resizeMode="cover"
                                    />
                                  )
                                ) : (
                                  <Camera
                                    size={18}
                                    color={cg.idBackPath ? "#16A34A" : "#475569"}
                                  />
                                )}
                                <Text
                                  style={[
                                    styles.ciPhotoTitle,
                                    Boolean(cg.idBackPath) && styles.ciPhotoTitleDone,
                                  ]}
                                >
                                  {cg.idBackPath ? "ID Back ✓" : "ID Back"}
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
                              label="Co-Guest Signature *"
                              clearLabel="Clear"
                              hint=""
                            />
                          </View>
                        ))}
                      </View>
                    ) : null}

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
                        label="Guest Signature *"
                        clearLabel="Clear"
                        hint=""
                        hasError={Boolean(checkinErrors.signature)}
                        errorText={checkinErrors.signature}
                      />
                    </View>
                  </View>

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
                    style={({ pressed }) => [
                      styles.ciSubmitBtn,
                      (preparingReview ||
                        uploadingKyc !== null ||
                        detail?.room.status === "maintenance") && { opacity: 0.45 },
                      pressed && { opacity: 0.88 },
                    ]}
                  >
                    {preparingReview ? (
                      <ActivityIndicator color="#FFFFFF" />
                    ) : (
                      <Text style={styles.ciSubmitBtnText}>
                        Complete Check-In · Room {roomLabel}
                      </Text>
                    )}
                  </Pressable>
                </View>
              ) : (
                /* ================= + BOOKING TAB (DAYLIGHT CARD UI) ================= */
                <View
                  style={styles.ciFormWrap}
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
                      <View style={styles.ciCard}>
                        <Text style={styles.ciCardTitle}>
                          Upcoming Bookings · Room {roomLabel}
                        </Text>
                        <View style={{ gap: 8 }}>
                          {roomBookings.map((b) => (
                            <View key={b.id} style={styles.ciExistingBookingRow}>
                              <View style={{ flex: 1, minWidth: 0 }}>
                                <Text style={styles.ciExistingBookingName} numberOfLines={1}>
                                  {b.guest_name}
                                </Text>
                                <Text style={styles.ciExistingBookingMeta}>
                                  {formatDateOnlyLabel(b.check_in_date)} → {formatDateOnlyLabel(b.planned_checkout_date)}
                                </Text>
                              </View>
                              <Text style={styles.ciExistingBookingAmt}>
                                ₹{b.quoted_tariff} · Adv ₹{b.advance_paid}
                              </Text>
                            </View>
                          ))}
                        </View>
                      </View>
                    );
                  })()}

                  <View style={styles.ciCard}>
                    <Text style={styles.ciCardTitle}>Booking Details</Text>

                    <View
                      onLayout={(e) => {
                        fieldYRef.current.guestPhone = e.nativeEvent.layout.y;
                      }}
                    >
                      <Text
                        style={[
                          styles.ciFieldLabel,
                          bookingErrors.guestPhone && styles.labelError,
                        ]}
                      >
                        Guest Mobile Number *
                      </Text>
                      <View
                        style={[
                          styles.ciPhoneRow,
                          focusedField === "bkPhone" && styles.ciPhoneRowFocused,
                          bookingErrors.guestPhone && styles.inputError,
                        ]}
                      >
                        <Text style={styles.ciPhonePrefix}>+91</Text>
                        <TextInput
                          ref={(el) => {
                            inputRefs.current.guestPhone = el;
                          }}
                          style={styles.ciPhoneInput}
                          selectionColor="#93C5FD"
                          onFocus={() => setFocusedField("bkPhone")}
                          onBlur={() =>
                            setFocusedField((curr) => (curr === "bkPhone" ? null : curr))
                          }
                          value={guestPhone}
                          onChangeText={(v) => {
                            setGuestPhone(v.replace(/[^0-9]/g, "").slice(0, 10));
                            clearBookingError("guestPhone");
                          }}
                          placeholder="98765 43210"
                          placeholderTextColor="#94A3B8"
                          keyboardType="phone-pad"
                          maxLength={10}
                        />
                      </View>
                      {bookingErrors.guestPhone ? (
                        <Text style={styles.fieldErrText}>{bookingErrors.guestPhone}</Text>
                      ) : null}
                    </View>

                    <View
                      onLayout={(e) => {
                        fieldYRef.current.guestName = e.nativeEvent.layout.y;
                      }}
                    >
                      <Text
                        style={[
                          styles.ciFieldLabel,
                          bookingErrors.guestName && styles.labelError,
                        ]}
                      >
                        Guest Full Name *
                      </Text>
                      <TextInput
                        ref={(el) => {
                          inputRefs.current.guestName = el;
                        }}
                        style={[
                          styles.ciInput,
                          focusedField === "bkName" && styles.ciInputFocused,
                          bookingErrors.guestName && styles.inputError,
                        ]}
                        selectionColor="#93C5FD"
                        onFocus={() => setFocusedField("bkName")}
                        onBlur={() =>
                          setFocusedField((curr) => (curr === "bkName" ? null : curr))
                        }
                        value={guestName}
                        onChangeText={(v) => {
                          setGuestName(v);
                          clearBookingError("guestName");
                        }}
                        placeholder="Full name"
                        placeholderTextColor="#94A3B8"
                      />
                      {bookingErrors.guestName ? (
                        <Text style={styles.fieldErrText}>{bookingErrors.guestName}</Text>
                      ) : null}
                    </View>

                    <View
                      onLayout={(e) => {
                        fieldYRef.current.bookingArrivalDate = e.nativeEvent.layout.y;
                      }}
                    >
                      <Text
                        style={[
                          styles.ciFieldLabel,
                          bookingErrors.bookingArrivalDate && styles.labelError,
                        ]}
                      >
                        Arrival Date *
                      </Text>
                      <Pressable
                        onPress={() =>
                          setDtPicker({
                            kind: "bookingArrival",
                            mode: "date",
                            title: "Arrival Date",
                            value: bookingArrivalDate || addDaysToIstDate(0),
                            minDate: addDaysToIstDate(0),
                          })
                        }
                        style={[
                          styles.ciDtPickerBtn,
                          bookingErrors.bookingArrivalDate && styles.inputError,
                        ]}
                      >
                        <Text
                          style={[
                            styles.ciDtPickerBtnText,
                            bookingErrors.bookingArrivalDate && { color: "#DC2626" },
                          ]}
                          numberOfLines={1}
                        >
                          {formatDateOnlyLabel(bookingArrivalDate)}
                        </Text>
                        <CalendarDays
                          size={16}
                          color={bookingErrors.bookingArrivalDate ? "#DC2626" : "#475569"}
                        />
                      </Pressable>
                      {bookingErrors.bookingArrivalDate ? (
                        <Text style={styles.fieldErrText}>
                          {bookingErrors.bookingArrivalDate}
                        </Text>
                      ) : null}
                    </View>

                    <View>
                      <Text style={styles.ciFieldLabel}>Arrival Time</Text>
                      <TextInput
                        style={[
                          styles.ciInput,
                          { height: 44 },
                          focusedField === "bkTime" && styles.ciInputFocused,
                        ]}
                        selectionColor="#93C5FD"
                        onFocus={() => setFocusedField("bkTime")}
                        onBlur={() =>
                          setFocusedField((curr) => (curr === "bkTime" ? null : curr))
                        }
                        value={bookingArrivalTime}
                        onChangeText={setBookingArrivalTime}
                        placeholder="14:00"
                        placeholderTextColor="#94A3B8"
                      />
                    </View>

                    <View>
                      <Text style={styles.ciFieldLabel}>Nights</Text>
                      <View style={styles.ciBookingStepper}>
                        <Pressable
                          hitSlop={6}
                          onPress={() => setNights((n) => Math.max(1, n - 1))}
                          style={styles.ciGuestStepBtn}
                        >
                          <Text style={styles.ciGuestMinus}>−</Text>
                        </Pressable>
                        <Text style={styles.ciGuestVal}>{nights}</Text>
                        <Pressable
                          hitSlop={6}
                          onPress={() => setNights((n) => Math.min(30, n + 1))}
                          style={styles.ciGuestStepBtn}
                        >
                          <Text style={styles.ciGuestPlus}>+</Text>
                        </Pressable>
                      </View>
                    </View>

                    <View
                      onLayout={(e) => {
                        fieldYRef.current.tariff = e.nativeEvent.layout.y;
                      }}
                    >
                      <Text
                        style={[
                          styles.ciFieldLabel,
                          bookingErrors.tariff && styles.labelError,
                        ]}
                      >
                        Room Rate / Night (₹) *
                      </Text>
                      <TextInput
                        ref={(el) => {
                          inputRefs.current.tariff = el;
                        }}
                        style={[
                          styles.ciInputBold,
                          { height: 44 },
                          focusedField === "bkTariff" && styles.ciInputFocused,
                          bookingErrors.tariff && styles.inputError,
                        ]}
                        selectionColor="#93C5FD"
                        onFocus={() => setFocusedField("bkTariff")}
                        onBlur={() =>
                          setFocusedField((curr) => (curr === "bkTariff" ? null : curr))
                        }
                        value={tariff}
                        keyboardType="number-pad"
                        placeholder="1,500"
                        placeholderTextColor="#94A3B8"
                        onChangeText={(v) => {
                          setTariff(v.replace(/[^0-9.]/g, ""));
                          clearBookingError("tariff");
                        }}
                      />
                      {bookingErrors.tariff ? (
                        <Text style={styles.fieldErrText}>{bookingErrors.tariff}</Text>
                      ) : null}
                    </View>

                    <View
                      onLayout={(e) => {
                        fieldYRef.current.advancePaid = e.nativeEvent.layout.y;
                      }}
                    >
                      <Text
                        style={[
                          styles.ciFieldLabel,
                          bookingErrors.advancePaid && styles.labelError,
                        ]}
                      >
                        Advance Paid (₹)
                      </Text>
                      <TextInput
                        ref={(el) => {
                          inputRefs.current.advancePaid = el;
                        }}
                        style={[
                          styles.ciInputBold,
                          focusedField === "bkAdvance" && styles.ciInputFocused,
                          bookingErrors.advancePaid && styles.inputError,
                        ]}
                        selectionColor="#93C5FD"
                        onFocus={() => setFocusedField("bkAdvance")}
                        onBlur={() =>
                          setFocusedField((curr) => (curr === "bkAdvance" ? null : curr))
                        }
                        value={advancePaid}
                        keyboardType="number-pad"
                        placeholder="0"
                        placeholderTextColor="#94A3B8"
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

                    <Text style={styles.ciEyebrow}>PAYMENT MODE</Text>
                    <View style={styles.chipsWrap}>
                      {PAYMENT_MODES.map((m) => {
                        const active = advanceMode === m;
                        return (
                          <Pressable
                            key={m}
                            onPress={() => setAdvanceMode(m)}
                            style={[
                              styles.ciPayChip,
                              active && styles.ciPayChipActive,
                            ]}
                          >
                            <Text
                              style={[
                                styles.ciPayChipText,
                                active && styles.ciPayChipTextActive,
                              ]}
                            >
                              {PAYMENT_MODE_LABELS[m]}
                              {active ? " ✓" : ""}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </View>
                  </View>

                  {serverError ? (
                    <View style={styles.errorBox}>
                      <Text style={styles.errorText}>{serverError}</Text>
                    </View>
                  ) : null}

                  <Pressable
                    disabled={submitting || detail?.room.status === "maintenance"}
                    onPress={() => void handleCreateRoomBooking()}
                    style={({ pressed }) => [
                      styles.ciBookingSubmitBtn,
                      (submitting || detail?.room.status === "maintenance") && {
                        opacity: 0.45,
                      },
                      pressed && { opacity: 0.88 },
                    ]}
                  >
                    {submitting ? (
                      <ActivityIndicator color="#FFFFFF" />
                    ) : (
                      <Text style={styles.ciSubmitBtnText}>
                        Save Booking · Room {roomLabel}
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
                <Pressable onPress={() => setStatusPickerOpen(false)} hitSlop={8}>
                  <X size={18} color={SARAI_V2_COLORS.inkPrimary} />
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
                          active && { color: SARAI_V2_COLORS.brandPrimary },
                        ]}
                      >
                        {opt.title}
                      </Text>
                      <Text
                        style={[
                          styles.statusOptionSub,
                          active && { color: SARAI_V2_COLORS.inkPrimary },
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

        <StayBillModal
          visible={stayBillOpen && Boolean(stay)}
          hotelId={hotelId}
          stayId={stay?.id ?? null}
          onClose={() => setStayBillOpen(false)}
          onSaved={async () => {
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
  root: { flex: 1, backgroundColor: SARAI_V2_COLORS.canvas },
  header: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: SARAI_V2_COLORS.surface,
    paddingHorizontal: 18,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: SARAI_V2_COLORS.borderSubtle,
  },
  eyebrow: {
    fontFamily: SARAI_V2_FONTS.bold,
    fontSize: 10,
    letterSpacing: 0.6,
    color: SARAI_V2_COLORS.brandPrimary,
    marginBottom: 2,
  },
  title: {
    fontFamily: SARAI_V2_FONTS.extrabold,
    fontSize: 22,
    letterSpacing: -0.4,
    color: SARAI_V2_COLORS.inkPrimary,
  },
  closeBtn: {
    width: 36,
    height: 36,
    borderWidth: 1,
    borderColor: SARAI_V2_COLORS.borderSubtle,
    backgroundColor: SARAI_V2_COLORS.subtle,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: SARAI_V2_RADIUS.md,
  },
  body: { flex: 1, backgroundColor: SARAI_V2_COLORS.canvas },
  noticeBox: {
    backgroundColor: SARAI_V2_COLORS.greenSoft,
    borderWidth: 1,
    borderColor: "#BBF7D0",
    borderRadius: SARAI_V2_RADIUS.md,
    padding: 10,
    marginBottom: 10,
  },
  noticeText: {
    fontFamily: SARAI_V2_FONTS.semibold,
    fontSize: 12,
    color: SARAI_V2_COLORS.green,
  },
  errorBox: {
    backgroundColor: SARAI_V2_COLORS.redSoft,
    borderWidth: 1,
    borderColor: "#FECACA",
    borderRadius: SARAI_V2_RADIUS.md,
    padding: 10,
    marginBottom: 10,
  },
  errorText: {
    fontFamily: SARAI_V2_FONTS.semibold,
    fontSize: 12,
    color: SARAI_V2_COLORS.red,
  },
  waBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    backgroundColor: SARAI_V2_COLORS.green,
    paddingVertical: 13,
    marginBottom: 12,
    borderRadius: 14,
  },
  waBtnText: {
    fontFamily: SARAI_V2_FONTS.bold,
    fontSize: 13.5,
    color: "#FFFFFF",
  },
  returnCodeBox: {
    borderWidth: 1,
    borderColor: SARAI_V2_COLORS.borderSubtle,
    borderRadius: 16,
    padding: 16,
    marginBottom: 12,
    backgroundColor: SARAI_V2_COLORS.surface,
  },
  returnCodeEyebrow: {
    fontFamily: SARAI_V2_FONTS.bold,
    fontSize: 11,
    color: "#64748B",
  },
  returnCodeVal: {
    fontFamily: SARAI_V2_FONTS.extrabold,
    fontSize: 30,
    letterSpacing: 2,
    color: SARAI_V2_COLORS.brandPrimary,
    marginVertical: 8,
    fontVariant: ["tabular-nums"],
  },
  stayCard: {
    backgroundColor: SARAI_V2_COLORS.surface,
    borderWidth: 1,
    borderColor: SARAI_V2_COLORS.borderSubtle,
    padding: 16,
    marginBottom: 12,
    borderRadius: SARAI_V2_RADIUS.card,
  },
  stayTop: { flexDirection: "row", alignItems: "flex-start", gap: 8, marginBottom: 12 },
  guestName: {
    fontFamily: "PlusJakartaSans_800ExtraBold",
    fontSize: 18,
    color: SARAI_V2_COLORS.inkPrimary,
  },
  guestPhone: {
    fontFamily: "JetBrainsMono_500Medium",
    fontSize: 11,
    color: SARAI_V2_COLORS.inkSecondary,
    marginTop: 2,
  },
  backfillBadge: {
    backgroundColor: SARAI_COLORS.amberAccent,
    borderRadius: SARAI_V2_RADIUS.sm,
    paddingHorizontal: 6,
    paddingVertical: 3,
  },
  backfillText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 9,
    color: "#FFFFFF",
  },
  stayStats: { flexDirection: "row", gap: 8, marginBottom: 10 },
  stayStatCell: {
    flex: 1,
    borderWidth: 1,
    borderColor: SARAI_V2_COLORS.borderSubtle,
    backgroundColor: SARAI_V2_COLORS.subtle,
    borderRadius: SARAI_V2_RADIUS.md,
    padding: 8,
  },
  statLabel: {
    fontFamily: "JetBrainsMono_600SemiBold",
    fontSize: 9,
    color: SARAI_V2_COLORS.inkSecondary,
  },
  statVal: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 15,
    color: SARAI_V2_COLORS.inkPrimary,
    marginTop: 2,
    fontVariant: ["tabular-nums"],
  },
  checkoutLine: {
    fontFamily: "JetBrainsMono_500Medium",
    fontSize: 10,
    color: SARAI_V2_COLORS.inkSecondary,
  },
  tabRow: { flexDirection: "row", gap: 6, marginBottom: 12 },
  tabPill: {
    flex: 1,
    borderWidth: 1,
    borderColor: SARAI_V2_COLORS.borderSubtle,
    backgroundColor: SARAI_V2_COLORS.surface,
    paddingVertical: 9,
    paddingHorizontal: 4,
    alignItems: "center",
    borderRadius: SARAI_V2_RADIUS.pill,
  },
  tabPillActive: {
    backgroundColor: SARAI_V2_COLORS.brandPrimary,
    borderColor: SARAI_V2_COLORS.brandPrimary,
  },
  tabPillText: {
    fontFamily: SARAI_V2_FONTS.bold,
    fontSize: 10,
    color: SARAI_V2_COLORS.inkSecondary,
  },
  tabPillTextActive: { color: SARAI_V2_COLORS.white },
  sectionBox: { gap: 4 },
  sectionDivider: {
    fontFamily: SARAI_V2_FONTS.extrabold,
    fontSize: 12,
    color: SARAI_V2_COLORS.inkPrimary,
    borderBottomWidth: 1,
    borderBottomColor: SARAI_V2_COLORS.borderSubtle,
    paddingBottom: 6,
    marginTop: 10,
    marginBottom: 8,
  },
  bookingBadge: {
    backgroundColor: SARAI_V2_COLORS.amberSoft,
    borderWidth: 1,
    borderColor: "#FDE68A",
    borderRadius: SARAI_V2_RADIUS.md,
    padding: 8,
    marginBottom: 8,
  },
  bookingBadgeText: {
    fontFamily: SARAI_V2_FONTS.bold,
    fontSize: 11,
    color: SARAI_V2_COLORS.amber,
  },
  label: {
    fontFamily: SARAI_V2_FONTS.semibold,
    fontSize: 11,
    color: SARAI_V2_COLORS.inkSecondary,
    marginBottom: 5,
    marginTop: 4,
  },
  labelError: {
    color: "#DC2626",
  },
  input: {
    borderWidth: 1,
    borderColor: SARAI_V2_COLORS.borderSubtle,
    backgroundColor: SARAI_V2_COLORS.subtle,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontFamily: SARAI_V2_FONTS.medium,
    fontSize: 13,
    color: SARAI_V2_COLORS.inkPrimary,
    marginBottom: 8,
    borderRadius: SARAI_V2_RADIUS.md,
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
    borderColor: SARAI_V2_COLORS.borderSubtle,
    backgroundColor: SARAI_V2_COLORS.subtle,
    paddingHorizontal: 10,
    height: 42,
    marginBottom: 8,
    borderRadius: SARAI_V2_RADIUS.md,
  },
  dtPickerBtnText: {
    flex: 1,
    fontFamily: SARAI_V2_FONTS.semibold,
    fontSize: 12,
    color: SARAI_V2_COLORS.inkPrimary,
    fontVariant: ["tabular-nums"],
  },
  demoBox: {
    borderWidth: 1,
    borderColor: SARAI_V2_COLORS.borderSubtle,
    backgroundColor: SARAI_V2_COLORS.surface,
    padding: 12,
    marginTop: 4,
    marginBottom: 10,
    borderRadius: SARAI_V2_RADIUS.lg,
  },
  demoBoxError: {
    borderColor: SARAI_V2_COLORS.red,
    borderWidth: 1.5,
    backgroundColor: SARAI_V2_COLORS.redSoft,
  },
  demoHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 8,
  },
  demoTotalBadge: {
    backgroundColor: SARAI_V2_COLORS.brandPrimarySoft,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: SARAI_V2_RADIUS.pill,
  },
  demoTotalText: {
    fontFamily: SARAI_V2_FONTS.bold,
    fontSize: 11,
    color: SARAI_V2_COLORS.brandPrimary,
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
    fontFamily: SARAI_V2_FONTS.semibold,
    fontSize: 10,
    color: SARAI_V2_COLORS.inkSecondary,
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
    width: 17,
    height: 17,
    borderRadius: 5,
    borderWidth: 1.5,
    borderColor: SARAI_V2_COLORS.borderStrong,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: SARAI_V2_COLORS.surface,
  },
  checkboxChecked: {
    backgroundColor: SARAI_V2_COLORS.brandPrimary,
    borderColor: SARAI_V2_COLORS.brandPrimary,
  },
  noVehText: {
    fontFamily: SARAI_V2_FONTS.semibold,
    fontSize: 11.5,
    color: SARAI_V2_COLORS.inkPrimary,
  },
  uploadCard: {
    borderWidth: 1,
    borderColor: SARAI_V2_COLORS.borderSubtle,
    borderRadius: SARAI_V2_RADIUS.md,
    backgroundColor: SARAI_V2_COLORS.surface,
    padding: 8,
  },
  uploadCardError: {
    borderColor: SARAI_V2_COLORS.red,
    borderWidth: 1.5,
    backgroundColor: SARAI_V2_COLORS.redSoft,
  },
  uploadLbl: {
    fontFamily: SARAI_V2_FONTS.bold,
    fontSize: 10.5,
    color: SARAI_V2_COLORS.inkPrimary,
    marginBottom: 6,
  },
  uploadPreview: {
    width: "100%",
    height: 76,
    borderRadius: SARAI_V2_RADIUS.sm,
    borderWidth: 1,
    borderColor: SARAI_V2_COLORS.borderSubtle,
    marginBottom: 5,
    backgroundColor: "#FFFFFF",
  },
  uploadPlaceholder: {
    width: "100%",
    height: 76,
    borderRadius: SARAI_V2_RADIUS.sm,
    borderWidth: 1,
    borderStyle: "dashed",
    borderColor: SARAI_V2_COLORS.borderStrong,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: SARAI_V2_COLORS.subtle,
    marginBottom: 5,
  },
  uploadPlaceholderTxt: {
    fontFamily: SARAI_V2_FONTS.semibold,
    fontSize: 10.5,
    color: SARAI_V2_COLORS.inkSecondary,
  },
  uploadStatus: {
    fontFamily: SARAI_V2_FONTS.bold,
    fontSize: 10,
    color: SARAI_V2_COLORS.green,
  },
  stepper: {
    flexDirection: "row",
    alignItems: "center",
    borderWidth: 1,
    borderColor: SARAI_V2_COLORS.borderSubtle,
    borderRadius: SARAI_V2_RADIUS.md,
    backgroundColor: SARAI_V2_COLORS.surface,
    overflow: "hidden",
    height: 40,
    marginBottom: 8,
  },
  stepBtn: {
    width: 36,
    height: "100%",
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: SARAI_V2_COLORS.subtle,
  },
  stepText: { fontFamily: SARAI_V2_FONTS.bold, fontSize: 16, color: SARAI_V2_COLORS.inkPrimary },
  stepVal: {
    flex: 1,
    textAlign: "center",
    fontFamily: SARAI_V2_FONTS.bold,
    fontSize: 14,
    color: SARAI_V2_COLORS.inkPrimary,
    fontVariant: ["tabular-nums"],
  },
  floorWarn: {
    fontFamily: SARAI_V2_FONTS.semibold,
    fontSize: 11.5,
    color: SARAI_V2_COLORS.amber,
    backgroundColor: SARAI_V2_COLORS.amberSoft,
    borderRadius: SARAI_V2_RADIUS.md,
    padding: 8,
    marginBottom: 8,
  },
  chipsWrap: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  chip: {
    borderWidth: 1,
    borderColor: SARAI_V2_COLORS.borderSubtle,
    backgroundColor: SARAI_V2_COLORS.surface,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: SARAI_V2_RADIUS.pill,
  },
  chipActive: {
    backgroundColor: SARAI_V2_COLORS.brandPrimary,
    borderColor: SARAI_V2_COLORS.brandPrimary,
  },
  chipText: {
    fontFamily: SARAI_V2_FONTS.semibold,
    fontSize: 11.5,
    color: SARAI_V2_COLORS.inkPrimary,
  },
  chipTextActive: { color: "#FFFFFF" },
  checkoutEditRow: { flexDirection: "row", gap: 8, marginBottom: 6 },
  nightAdjustBtn: {
    flex: 1,
    borderWidth: 1,
    borderColor: SARAI_V2_COLORS.borderSubtle,
    borderRadius: SARAI_V2_RADIUS.md,
    backgroundColor: SARAI_V2_COLORS.surface,
    paddingVertical: 9,
    alignItems: "center",
  },
  nightAdjustText: {
    fontFamily: SARAI_V2_FONTS.bold,
    fontSize: 11,
    color: SARAI_V2_COLORS.inkPrimary,
  },
  primaryBtn: {
    backgroundColor: SARAI_V2_COLORS.brandPrimary,
    paddingVertical: 14,
    alignItems: "center",
    marginTop: 14,
    borderRadius: SARAI_V2_RADIUS.md,
  },
  primaryBtnText: {
    fontFamily: SARAI_V2_FONTS.bold,
    fontSize: 13.5,
    color: "#FFFFFF",
  },
  reviewBox: {
    borderWidth: 1,
    borderColor: SARAI_V2_COLORS.borderSubtle,
    borderRadius: SARAI_V2_RADIUS.card,
    overflow: "hidden",
    backgroundColor: SARAI_V2_COLORS.surface,
  },
  reviewBand: {
    backgroundColor: SARAI_V2_COLORS.brandPrimarySoft,
    padding: 14,
  },
  reviewEyebrow: {
    fontFamily: SARAI_V2_FONTS.bold,
    fontSize: 10,
    color: SARAI_V2_COLORS.brandPrimary,
    marginBottom: 4,
  },
  reviewTitle: {
    fontFamily: SARAI_V2_FONTS.extrabold,
    fontSize: 19,
    color: SARAI_V2_COLORS.inkPrimary,
  },
  reviewSub: {
    fontFamily: SARAI_V2_FONTS.medium,
    fontSize: 12,
    color: SARAI_V2_COLORS.inkSecondary,
    marginTop: 2,
  },
  reviewBody: { padding: 14 },
  reviewFinGrid: {
    flexDirection: "row",
    borderWidth: 1,
    borderColor: SARAI_V2_COLORS.borderSubtle,
    borderRadius: SARAI_V2_RADIUS.md,
    backgroundColor: SARAI_V2_COLORS.subtle,
    marginBottom: 12,
  },
  reviewFinCell: {
    flex: 1,
    padding: 8,
    borderRightWidth: 1,
    borderRightColor: SARAI_V2_COLORS.borderSubtle,
  },
  reviewMetaGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    marginBottom: 10,
  },
  reviewMetaItem: { width: "47%" },
  reviewK: {
    fontFamily: SARAI_V2_FONTS.semibold,
    fontSize: 10,
    color: SARAI_V2_COLORS.inkSecondary,
    marginBottom: 2,
  },
  reviewV: {
    fontFamily: SARAI_V2_FONTS.semibold,
    fontSize: 12.5,
    color: SARAI_V2_COLORS.inkPrimary,
  },
  reviewVMono: {
    fontFamily: SARAI_V2_FONTS.bold,
    fontSize: 12,
    color: SARAI_V2_COLORS.inkPrimary,
  },
  reviewThumbsRow: { flexDirection: "row", gap: 8 },
  reviewThumb: {
    flex: 1,
    borderWidth: 1,
    borderColor: SARAI_V2_COLORS.borderSubtle,
    borderRadius: SARAI_V2_RADIUS.md,
    overflow: "hidden",
    backgroundColor: SARAI_V2_COLORS.subtle,
  },
  reviewThumbImg: { width: "100%", height: 74, backgroundColor: "#FFFFFF" },
  reviewThumbLbl: {
    fontFamily: SARAI_V2_FONTS.bold,
    fontSize: 9,
    textAlign: "center",
    paddingVertical: 4,
    color: SARAI_V2_COLORS.inkPrimary,
  },
  reviewActions: { flexDirection: "row", gap: 8, marginTop: 14 },
  editDetailsBtn: {
    flex: 1,
    borderWidth: 1,
    borderColor: SARAI_V2_COLORS.borderSubtle,
    borderRadius: SARAI_V2_RADIUS.md,
    paddingVertical: 13,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: SARAI_V2_COLORS.surface,
  },
  editDetailsText: {
    fontFamily: SARAI_V2_FONTS.bold,
    fontSize: 12,
    color: SARAI_V2_COLORS.inkPrimary,
  },
  confirmCheckinBtn: {
    flex: 1.4,
    backgroundColor: SARAI_V2_COLORS.green,
    borderRadius: SARAI_V2_RADIUS.md,
    paddingVertical: 13,
    alignItems: "center",
    justifyContent: "center",
  },
  confirmCheckinText: {
    fontFamily: SARAI_V2_FONTS.bold,
    fontSize: 12.5,
    color: "#FFFFFF",
  },
  orderCard: {
    borderWidth: 1,
    borderColor: SARAI_V2_COLORS.borderSubtle,
    padding: 12,
    backgroundColor: SARAI_V2_COLORS.surface,
    borderRadius: SARAI_V2_RADIUS.lg,
  },
  orderTop: {
    flexDirection: "row",
    justifyContent: "space-between",
    marginBottom: 6,
  },
  orderDept: {
    fontFamily: SARAI_V2_FONTS.bold,
    fontSize: 11,
    color: SARAI_V2_COLORS.inkSecondary,
  },
  orderAmt: {
    fontFamily: SARAI_V2_FONTS.bold,
    fontSize: 12.5,
    color: SARAI_V2_COLORS.inkPrimary,
    fontVariant: ["tabular-nums"],
  },
  movedBadge: {
    backgroundColor: SARAI_V2_COLORS.amberSoft,
    borderRadius: SARAI_V2_RADIUS.sm,
    alignSelf: "flex-start",
    paddingHorizontal: 7,
    paddingVertical: 3,
    marginBottom: 6,
  },
  movedBadgeText: {
    fontFamily: SARAI_V2_FONTS.bold,
    fontSize: 10,
    color: SARAI_V2_COLORS.amber,
  },
  orderItem: {
    fontFamily: SARAI_V2_FONTS.semibold,
    fontSize: 13,
    color: SARAI_V2_COLORS.inkPrimary,
  },
  orderNote: {
    fontFamily: SARAI_V2_FONTS.medium,
    fontSize: 11.5,
    color: SARAI_V2_COLORS.inkSecondary,
    marginTop: 4,
  },
  deliverBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 5,
    backgroundColor: SARAI_V2_COLORS.brandPrimary,
    borderRadius: SARAI_V2_RADIUS.md,
    paddingVertical: 9,
    marginTop: 8,
  },
  deliverBtnText: {
    fontFamily: SARAI_V2_FONTS.bold,
    fontSize: 11.5,
    color: "#FFFFFF",
  },
  muted: {
    fontFamily: SARAI_V2_FONTS.medium,
    fontSize: 12.5,
    color: SARAI_V2_COLORS.inkSecondary,
  },
  inlineStatusPill: {
    alignSelf: "flex-start",
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    marginTop: 6,
    borderWidth: 1,
    borderColor: SARAI_V2_COLORS.borderSubtle,
    backgroundColor: SARAI_V2_COLORS.subtle,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: SARAI_V2_RADIUS.pill,
  },
  inlineStatusText: {
    fontFamily: SARAI_V2_FONTS.bold,
    fontSize: 11,
    color: SARAI_V2_COLORS.inkPrimary,
  },
  dnbBanner: {
    borderWidth: 1,
    borderColor: "#FDE68A",
    borderRadius: SARAI_V2_RADIUS.lg,
    backgroundColor: SARAI_V2_COLORS.amberSoft,
    padding: 12,
    marginBottom: 12,
  },
  dnbBannerTitle: {
    fontFamily: SARAI_V2_FONTS.bold,
    fontSize: 12,
    color: SARAI_V2_COLORS.amber,
    marginBottom: 4,
  },
  dnbBannerBody: {
    fontFamily: SARAI_V2_FONTS.medium,
    fontSize: 12,
    lineHeight: 17,
    color: SARAI_V2_COLORS.inkPrimary,
    marginBottom: 8,
  },
  dnbRestoreBtn: {
    alignSelf: "flex-start",
    backgroundColor: SARAI_V2_COLORS.amber,
    borderRadius: SARAI_V2_RADIUS.md,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  dnbRestoreText: {
    fontFamily: SARAI_V2_FONTS.bold,
    fontSize: 11.5,
    color: "#FFFFFF",
  },
  statusBackdrop: {
    flex: 1,
    backgroundColor: "rgba(15, 23, 42, 0.45)",
    justifyContent: "center",
    alignItems: "center",
    padding: 20,
  },
  statusModal: {
    width: "100%",
    maxWidth: 360,
    backgroundColor: SARAI_V2_COLORS.surface,
    borderRadius: SARAI_V2_RADIUS.card,
    overflow: "hidden",
    borderWidth: 1,
    borderColor: SARAI_V2_COLORS.borderSubtle,
  },
  statusModalHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    backgroundColor: SARAI_V2_COLORS.surface,
    borderBottomWidth: 1,
    borderBottomColor: SARAI_V2_COLORS.borderSubtle,
    paddingHorizontal: 16,
    paddingVertical: 14,
  },
  statusModalEyebrow: {
    fontFamily: SARAI_V2_FONTS.extrabold,
    fontSize: 14,
    color: SARAI_V2_COLORS.inkPrimary,
  },
  statusOption: {
    borderWidth: 1,
    borderColor: SARAI_V2_COLORS.borderSubtle,
    borderRadius: SARAI_V2_RADIUS.lg,
    padding: 13,
    backgroundColor: SARAI_V2_COLORS.surface,
  },
  statusOptionActive: {
    backgroundColor: SARAI_V2_COLORS.brandPrimarySoft,
    borderColor: SARAI_V2_COLORS.brandPrimary,
  },
  statusOptionTitle: {
    fontFamily: SARAI_V2_FONTS.extrabold,
    fontSize: 13.5,
    color: SARAI_V2_COLORS.inkPrimary,
  },
  statusOptionSub: {
    fontFamily: SARAI_V2_FONTS.medium,
    fontSize: 11.5,
    color: SARAI_V2_COLORS.inkSecondary,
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

  /* ── v2 Screen 13: Room Check-In 4-Card Layout ── */
  backBtn: {
    width: 38,
    height: 38,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: SARAI_V2_COLORS.borderSubtle,
    backgroundColor: SARAI_V2_COLORS.surface,
    alignItems: "center",
    justifyContent: "center",
  },
  headerCenter: {
    flex: 1,
    marginHorizontal: 12,
    minWidth: 0,
  },
  headerTitle: {
    fontFamily: SARAI_V2_FONTS.extrabold,
    fontSize: 17,
    letterSpacing: -0.3,
    color: SARAI_V2_COLORS.inkPrimary,
  },
  headerSub: {
    fontFamily: SARAI_V2_FONTS.medium,
    fontSize: 12,
    color: "#64748B",
    marginTop: 1,
  },
  statusBadge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
  },
  statusBadgeVacant: { backgroundColor: "#DCFCE7" },
  statusBadgeOccupied: { backgroundColor: "#DBEAFE" },
  statusBadgeAmber: { backgroundColor: "#FEF3C7" },
  statusBadgeText: { fontFamily: SARAI_V2_FONTS.bold, fontSize: 12 },
  statusBadgeTextVacant: { color: "#15803D" },
  statusBadgeTextOccupied: { color: "#2563EB" },
  statusBadgeTextAmber: { color: "#B45309" },

  ciSegWrap: {
    flexDirection: "row",
    backgroundColor: "#E8EEF5",
    borderRadius: 12,
    padding: 4,
    marginBottom: 12,
  },
  ciSegTab: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: 9,
    alignItems: "center",
    justifyContent: "center",
  },
  ciSegTabActive: {
    backgroundColor: SARAI_V2_COLORS.surface,
  },
  ciSegText: {
    fontFamily: SARAI_V2_FONTS.semibold,
    fontSize: 13,
    color: "#475569",
  },
  ciSegTextActive: {
    fontFamily: SARAI_V2_FONTS.bold,
    color: SARAI_V2_COLORS.brandPrimary,
  },

  ciQrBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    backgroundColor: SARAI_V2_COLORS.brandPrimary,
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 12,
    marginBottom: 14,
  },
  ciQrIconBox: {
    width: 36,
    height: 36,
    borderRadius: 10,
    backgroundColor: "rgba(255,255,255,0.16)",
    alignItems: "center",
    justifyContent: "center",
  },
  ciQrTitle: {
    fontFamily: SARAI_V2_FONTS.bold,
    fontSize: 14,
    color: "#FFFFFF",
  },
  ciQrSub: {
    fontFamily: SARAI_V2_FONTS.medium,
    fontSize: 11.5,
    color: "rgba(255,255,255,0.86)",
    marginTop: 1,
  },

  ciFormWrap: {
    gap: 12,
  },
  ciCard: {
    backgroundColor: SARAI_V2_COLORS.surface,
    borderWidth: 1,
    borderColor: SARAI_V2_COLORS.borderSubtle,
    borderRadius: 16,
    padding: 16,
  },
  ciCardHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
    marginBottom: 12,
  },
  ciCardTitle: {
    fontFamily: SARAI_V2_FONTS.extrabold,
    fontSize: 15,
    color: SARAI_V2_COLORS.inkPrimary,
    marginBottom: 12,
  },
  ciFieldLabel: {
    fontFamily: SARAI_V2_FONTS.semibold,
    fontSize: 11.5,
    color: "#64748B",
    marginBottom: 5,
    marginTop: 2,
  },
  ciEyebrow: {
    fontFamily: SARAI_V2_FONTS.bold,
    fontSize: 10,
    letterSpacing: 0.6,
    color: "#94A3B8",
    marginTop: 4,
    marginBottom: 8,
  },
  ciPhoneRow: {
    flexDirection: "row",
    alignItems: "center",
    height: 46,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: SARAI_V2_COLORS.borderSubtle,
    backgroundColor: SARAI_V2_COLORS.subtle,
    paddingHorizontal: 12,
    marginBottom: 10,
  },
  ciPhoneRowFocused: {
    borderColor: "#93C5FD",
    borderWidth: 1.5,
    backgroundColor: SARAI_V2_COLORS.surface,
  },
  ciInputFocused: {
    borderColor: "#93C5FD",
    borderWidth: 1.5,
    backgroundColor: SARAI_V2_COLORS.surface,
  },
  ciPhonePrefix: {
    fontFamily: SARAI_V2_FONTS.bold,
    fontSize: 14,
    color: SARAI_V2_COLORS.inkPrimary,
    marginRight: 10,
  },
  ciPhoneInput: {
    flex: 1,
    fontFamily: SARAI_V2_FONTS.bold,
    fontSize: 14.5,
    color: SARAI_V2_COLORS.inkPrimary,
    height: "100%",
    minWidth: 0,
    paddingVertical: 0,
  },
  ciInput: {
    borderWidth: 1,
    borderColor: SARAI_V2_COLORS.borderSubtle,
    backgroundColor: SARAI_V2_COLORS.subtle,
    paddingHorizontal: 12,
    paddingVertical: 11,
    fontFamily: SARAI_V2_FONTS.medium,
    fontSize: 13.5,
    color: SARAI_V2_COLORS.inkPrimary,
    marginBottom: 10,
    borderRadius: 12,
    minWidth: 0,
  },
  ciInputBold: {
    borderWidth: 1,
    borderColor: SARAI_V2_COLORS.borderSubtle,
    backgroundColor: SARAI_V2_COLORS.subtle,
    paddingHorizontal: 12,
    paddingVertical: 11,
    fontFamily: SARAI_V2_FONTS.extrabold,
    fontSize: 14.5,
    color: SARAI_V2_COLORS.inkPrimary,
    marginBottom: 10,
    borderRadius: 12,
    minWidth: 0,
    fontVariant: ["tabular-nums"],
  },
  ciDtPickerBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 6,
    borderWidth: 1,
    borderColor: SARAI_V2_COLORS.borderSubtle,
    backgroundColor: SARAI_V2_COLORS.subtle,
    paddingHorizontal: 10,
    height: 44,
    marginBottom: 10,
    borderRadius: 12,
  },
  ciDtPickerBtnText: {
    flex: 1,
    fontFamily: SARAI_V2_FONTS.semibold,
    fontSize: 12,
    color: SARAI_V2_COLORS.inkPrimary,
    fontVariant: ["tabular-nums"],
  },
  ciPayChip: {
    backgroundColor: SARAI_V2_COLORS.subtle,
    paddingHorizontal: 13,
    paddingVertical: 8,
    borderRadius: 10,
  },
  ciPayChipActive: {
    backgroundColor: SARAI_V2_COLORS.brandPrimary,
  },
  ciPayChipText: {
    fontFamily: SARAI_V2_FONTS.semibold,
    fontSize: 12,
    color: "#334155",
  },
  ciPayChipTextActive: {
    fontFamily: SARAI_V2_FONTS.bold,
    color: "#FFFFFF",
  },

  ciTotalPill: {
    backgroundColor: "#E0F2FE",
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
  },
  ciTotalPillText: {
    fontFamily: SARAI_V2_FONTS.bold,
    fontSize: 11.5,
    color: "#0284C7",
    fontVariant: ["tabular-nums"],
  },
  ciGuestRow: {
    flexDirection: "row",
    gap: 8,
  },
  ciGuestTile: {
    flex: 1,
    backgroundColor: "#F8FAFC",
    borderWidth: 1,
    borderColor: SARAI_V2_COLORS.borderSubtle,
    borderRadius: 12,
    paddingVertical: 10,
    paddingHorizontal: 12,
    minWidth: 0,
  },
  ciGuestLbl: {
    fontFamily: SARAI_V2_FONTS.medium,
    fontSize: 11.5,
    color: "#64748B",
    marginBottom: 6,
  },
  ciGuestStepper: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  ciGuestStepBtn: {
    width: 30,
    height: 30,
    borderRadius: 8,
    backgroundColor: "#FFFFFF",
    borderWidth: 1,
    borderColor: SARAI_V2_COLORS.borderSubtle,
    alignItems: "center",
    justifyContent: "center",
  },
  ciGuestMinus: {
    fontFamily: SARAI_V2_FONTS.bold,
    fontSize: 16,
    color: "#64748B",
  },
  ciGuestVal: {
    fontFamily: SARAI_V2_FONTS.extrabold,
    fontSize: 14.5,
    color: SARAI_V2_COLORS.inkPrimary,
    minWidth: 16,
    textAlign: "center",
    fontVariant: ["tabular-nums"],
  },
  ciGuestPlus: {
    fontFamily: SARAI_V2_FONTS.extrabold,
    fontSize: 16,
    color: SARAI_V2_COLORS.brandPrimary,
  },

  ciVehHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 5,
    marginTop: 2,
  },
  ciNoVehToggle: {
    paddingHorizontal: 4,
    paddingVertical: 2,
  },
  ciNoVehLabel: {
    fontFamily: SARAI_V2_FONTS.semibold,
    fontSize: 11.5,
    color: "#94A3B8",
  },
  ciNoVehCheckboxRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
  },
  ciNoVehBox: {
    width: 18,
    height: 18,
    borderRadius: 5,
    borderWidth: 1.5,
    borderColor: "#94A3B8",
    backgroundColor: "#FFFFFF",
    alignItems: "center",
    justifyContent: "center",
  },
  ciNoVehBoxChecked: {
    backgroundColor: SARAI_V2_COLORS.brandPrimary,
    borderColor: SARAI_V2_COLORS.brandPrimary,
  },
  ciNoVehCheckboxText: {
    fontFamily: SARAI_V2_FONTS.semibold,
    fontSize: 12,
    color: SARAI_V2_COLORS.inkPrimary,
  },
  ciExistingBookingRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
    borderWidth: 1,
    borderColor: SARAI_V2_COLORS.borderSubtle,
    borderRadius: 12,
    backgroundColor: "#F8FAFC",
    padding: 12,
  },
  ciExistingBookingName: {
    fontFamily: SARAI_V2_FONTS.bold,
    fontSize: 13,
    color: SARAI_V2_COLORS.inkPrimary,
  },
  ciExistingBookingMeta: {
    fontFamily: SARAI_V2_FONTS.medium,
    fontSize: 11.5,
    color: "#64748B",
    marginTop: 2,
  },
  ciExistingBookingAmt: {
    fontFamily: SARAI_V2_FONTS.bold,
    fontSize: 12,
    color: SARAI_V2_COLORS.inkPrimary,
    fontVariant: ["tabular-nums"],
  },
  ciBookingStepper: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    height: 44,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: SARAI_V2_COLORS.borderSubtle,
    backgroundColor: "#F8FAFC",
    paddingHorizontal: 10,
    marginBottom: 10,
  },
  ciBookingSubmitBtn: {
    backgroundColor: SARAI_V2_COLORS.brandPrimary,
    borderRadius: 14,
    height: 52,
    alignItems: "center",
    justifyContent: "center",
    marginTop: 4,
  },
  ciExtraToggle: {
    paddingTop: 8,
    alignSelf: "flex-start",
  },
  ciExtraToggleText: {
    fontFamily: SARAI_V2_FONTS.semibold,
    fontSize: 12,
    color: SARAI_V2_COLORS.brandPrimary,
  },

  ciAddGuestBtn: {
    backgroundColor: SARAI_V2_COLORS.brandPrimary,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  ciAddGuestBtnText: {
    fontFamily: SARAI_V2_FONTS.bold,
    fontSize: 12,
    color: "#FFFFFF",
  },
  ciIdChip: {
    backgroundColor: SARAI_V2_COLORS.subtle,
    borderWidth: 1,
    borderColor: "transparent",
    paddingHorizontal: 13,
    paddingVertical: 7,
    borderRadius: 999,
  },
  ciIdChipActive: {
    backgroundColor: "#E0F2FE",
    borderColor: SARAI_V2_COLORS.brandPrimary,
    borderWidth: 1.5,
  },
  ciIdChipText: {
    fontFamily: SARAI_V2_FONTS.semibold,
    fontSize: 12,
    color: "#334155",
  },
  ciIdChipTextActive: {
    fontFamily: SARAI_V2_FONTS.bold,
    color: SARAI_V2_COLORS.brandPrimary,
  },
  ciPhotoCard: {
    minHeight: 96,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: SARAI_V2_COLORS.borderSubtle,
    backgroundColor: SARAI_V2_COLORS.subtle,
    paddingHorizontal: 10,
    paddingVertical: 14,
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
  },
  ciPhotoCardDone: {
    backgroundColor: "#DCFCE7",
    borderColor: "#22C55E",
  },
  ciPhotoCardError: {
    backgroundColor: SARAI_V2_COLORS.redSoft,
    borderColor: SARAI_V2_COLORS.red,
    borderWidth: 1.5,
  },
  ciPhotoThumb: {
    width: 44,
    height: 30,
    borderRadius: 6,
    marginBottom: 2,
  },
  ciPhotoTitle: {
    fontFamily: SARAI_V2_FONTS.bold,
    fontSize: 12,
    color: SARAI_V2_COLORS.inkPrimary,
    textAlign: "center",
  },
  ciPhotoTitleDone: {
    color: "#15803D",
  },
  ciPhotoSub: {
    fontFamily: SARAI_V2_FONTS.medium,
    fontSize: 10.5,
    color: "#64748B",
    textAlign: "center",
  },

  ciCoGuestCard: {
    borderWidth: 1,
    borderColor: SARAI_V2_COLORS.borderSubtle,
    backgroundColor: "#F8FAFC",
    borderRadius: 14,
    padding: 12,
  },
  ciCoGuestHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    borderBottomWidth: 1,
    borderBottomColor: SARAI_V2_COLORS.borderSubtle,
    paddingBottom: 6,
    marginBottom: 10,
  },
  ciCoGuestTitle: {
    fontFamily: SARAI_V2_FONTS.bold,
    fontSize: 12.5,
    color: SARAI_V2_COLORS.inkPrimary,
  },
  ciRemoveText: {
    fontFamily: SARAI_V2_FONTS.bold,
    fontSize: 11.5,
    color: SARAI_V2_COLORS.red,
  },

  ciExtraRoomCard: {
    borderWidth: 1,
    borderColor: SARAI_V2_COLORS.borderSubtle,
    borderRadius: 12,
    backgroundColor: "#F8FAFC",
    padding: 10,
    gap: 4,
  },
  ciExtraRoomTop: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  ciExtraRoomTitle: {
    fontFamily: SARAI_V2_FONTS.bold,
    fontSize: 12,
    color: SARAI_V2_COLORS.inkPrimary,
  },
  ciAddRoomBtn: {
    borderWidth: 1,
    borderColor: SARAI_V2_COLORS.brandPrimary,
    backgroundColor: SARAI_V2_COLORS.brandPrimarySoft,
    borderRadius: 10,
    paddingVertical: 9,
    alignItems: "center",
  },
  ciAddRoomBtnText: {
    fontFamily: SARAI_V2_FONTS.bold,
    fontSize: 12,
    color: SARAI_V2_COLORS.brandPrimary,
  },

  ciSubmitBtn: {
    backgroundColor: SARAI_V2_COLORS.green,
    borderRadius: 14,
    height: 52,
    alignItems: "center",
    justifyContent: "center",
    marginTop: 4,
  },
  ciSubmitBtnText: {
    fontFamily: SARAI_V2_FONTS.bold,
    fontSize: 15,
    color: "#FFFFFF",
  },

  /* ── v2 Screen 15: Occupied Room (Daylight Blue) ── */
  occGuestTop: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: 10,
    marginBottom: 14,
  },
  occNameRow: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: 6,
  },
  occGuestName: {
    fontFamily: SARAI_V2_FONTS.extrabold,
    fontSize: 18,
    color: SARAI_V2_COLORS.inkPrimary,
    letterSpacing: -0.2,
  },
  occGuestPhone: {
    fontFamily: SARAI_V2_FONTS.medium,
    fontSize: 13,
    color: "#64748B",
    marginTop: 2,
    fontVariant: ["tabular-nums"],
  },
  occBackfillPill: {
    backgroundColor: "#FEF3C7",
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  occBackfillPillText: {
    fontFamily: SARAI_V2_FONTS.bold,
    fontSize: 10,
    color: "#B45309",
  },
  occQrToggleBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    backgroundColor: "#EFF6FF",
    borderWidth: 1,
    borderColor: "#BFDBFE",
    borderRadius: 999,
    paddingHorizontal: 11,
    paddingVertical: 6,
  },
  occQrToggleBtnActive: {
    backgroundColor: SARAI_V2_COLORS.brandPrimary,
    borderColor: SARAI_V2_COLORS.brandPrimary,
  },
  occQrToggleText: {
    fontFamily: SARAI_V2_FONTS.bold,
    fontSize: 11.5,
    color: SARAI_V2_COLORS.brandPrimary,
  },
  occQrToggleTextActive: {
    color: "#FFFFFF",
  },
  occKpiRow: {
    flexDirection: "row",
    gap: 8,
    marginBottom: 12,
  },
  occKpiTile: {
    flex: 1,
    borderRadius: 12,
    paddingHorizontal: 10,
    paddingVertical: 10,
    minWidth: 0,
  },
  occKpiLabel: {
    fontFamily: SARAI_V2_FONTS.semibold,
    fontSize: 10.5,
    marginBottom: 3,
  },
  occKpiValue: {
    fontFamily: SARAI_V2_FONTS.extrabold,
    fontSize: 15,
    fontVariant: ["tabular-nums"],
  },
  occMetaRow: {
    gap: 6,
  },
  occMetaText: {
    fontFamily: SARAI_V2_FONTS.semibold,
    fontSize: 12,
    color: "#64748B",
  },
  occMetaPills: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
  },
  occSoftPillBlue: {
    backgroundColor: "#EFF6FF",
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 3,
    alignSelf: "flex-start",
  },
  occSoftPillBlueText: {
    fontFamily: SARAI_V2_FONTS.bold,
    fontSize: 10.5,
    color: "#007BFF",
  },
  occSoftPillSlate: {
    backgroundColor: "#F1F5F9",
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 3,
    alignSelf: "flex-start",
  },
  occSoftPillSlateText: {
    fontFamily: SARAI_V2_FONTS.semibold,
    fontSize: 10.5,
    color: "#475569",
  },
  occSoftPillGreen: {
    backgroundColor: "#DCFCE7",
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 3,
    alignSelf: "flex-start",
  },
  occSoftPillGreenText: {
    fontFamily: SARAI_V2_FONTS.bold,
    fontSize: 10.5,
    color: "#15803D",
  },
  occSoftPillAmber: {
    backgroundColor: "#FEF3C7",
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 3,
    alignSelf: "flex-start",
  },
  occSoftPillAmberText: {
    fontFamily: SARAI_V2_FONTS.bold,
    fontSize: 10.5,
    color: "#B45309",
  },
  occStaffNoteBox: {
    marginTop: 10,
    backgroundColor: "#FFFBEB",
    borderWidth: 1,
    borderColor: "#FDE68A",
    borderRadius: 12,
    padding: 10,
  },
  occStaffNoteLabel: {
    fontFamily: SARAI_V2_FONTS.bold,
    fontSize: 10.5,
    color: "#92400E",
    marginBottom: 2,
  },
  occStaffNoteBody: {
    fontFamily: SARAI_V2_FONTS.medium,
    fontSize: 12.5,
    color: SARAI_V2_COLORS.inkPrimary,
  },
  occActionGrid: {
    gap: 8,
  },
  occActionRow: {
    flexDirection: "row",
    gap: 8,
  },
  occActionTile: {
    flex: 1,
    backgroundColor: SARAI_V2_COLORS.surface,
    borderWidth: 1,
    borderColor: SARAI_V2_COLORS.borderSubtle,
    borderRadius: 14,
    paddingVertical: 12,
    paddingHorizontal: 6,
    alignItems: "center",
    justifyContent: "center",
    gap: 7,
    minWidth: 0,
  },
  occActionTileActive: {
    backgroundColor: "#EFF6FF",
    borderColor: SARAI_V2_COLORS.brandPrimary,
    borderWidth: 1.5,
  },
  occActionIconWrap: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: "center",
    justifyContent: "center",
  },
  occActionLabel: {
    fontFamily: SARAI_V2_FONTS.bold,
    fontSize: 11.5,
    color: SARAI_V2_COLORS.inkPrimary,
    textAlign: "center",
  },
  occActionLabelActive: {
    color: SARAI_V2_COLORS.brandPrimary,
  },
  occAddGroupStrip: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    backgroundColor: "#EFF6FF",
    borderWidth: 1,
    borderColor: "#BFDBFE",
    borderRadius: 12,
    paddingVertical: 10,
  },
  occAddGroupStripText: {
    fontFamily: SARAI_V2_FONTS.bold,
    fontSize: 12.5,
    color: SARAI_V2_COLORS.brandPrimary,
  },
  occClosePill: {
    backgroundColor: "#F1F5F9",
    borderRadius: 999,
    paddingHorizontal: 11,
    paddingVertical: 5,
  },
  occClosePillText: {
    fontFamily: SARAI_V2_FONTS.bold,
    fontSize: 11.5,
    color: "#475569",
  },
  occHintBox: {
    backgroundColor: "#FFFBEB",
    borderWidth: 1,
    borderColor: "#FDE68A",
    borderRadius: 12,
    padding: 10,
    marginBottom: 12,
  },
  occHintTitle: {
    fontFamily: SARAI_V2_FONTS.bold,
    fontSize: 11,
    color: "#92400E",
    marginBottom: 2,
  },
  occHintBody: {
    fontFamily: SARAI_V2_FONTS.medium,
    fontSize: 12,
    color: "#78350F",
  },
  occAddOrderPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: "#EFF6FF",
    borderRadius: 999,
    paddingHorizontal: 11,
    paddingVertical: 6,
  },
  occAddOrderPillText: {
    fontFamily: SARAI_V2_FONTS.bold,
    fontSize: 12,
    color: SARAI_V2_COLORS.brandPrimary,
  },
  occEmptyOrders: {
    backgroundColor: "#F8FAFC",
    borderRadius: 12,
    paddingVertical: 20,
    paddingHorizontal: 12,
    alignItems: "center",
  },
  occEmptyOrdersText: {
    fontFamily: SARAI_V2_FONTS.medium,
    fontSize: 13,
    color: "#64748B",
  },
  occOrderCard: {
    backgroundColor: "#F8FAFC",
    borderWidth: 1,
    borderColor: SARAI_V2_COLORS.borderSubtle,
    borderRadius: 14,
    padding: 12,
    gap: 6,
  },
  occOrderTop: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: 8,
  },
  occOrderPills: {
    flex: 1,
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: 5,
  },
  occOrderPill: {
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  occOrderPillText: {
    fontFamily: SARAI_V2_FONTS.bold,
    fontSize: 10.5,
  },
  occOrderElapsed: {
    fontFamily: SARAI_V2_FONTS.medium,
    fontSize: 11.5,
    color: "#64748B",
  },
  occOrderAmt: {
    fontFamily: SARAI_V2_FONTS.extrabold,
    fontSize: 14,
    color: SARAI_V2_COLORS.inkPrimary,
    fontVariant: ["tabular-nums"],
  },
  occContestBanner: {
    backgroundColor: "#FEF2F2",
    borderWidth: 1,
    borderColor: "#FECACA",
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 5,
  },
  occContestBannerText: {
    fontFamily: SARAI_V2_FONTS.bold,
    fontSize: 11.5,
    color: "#B91C1C",
  },
  occOrderItem: {
    fontFamily: SARAI_V2_FONTS.semibold,
    fontSize: 14,
    color: SARAI_V2_COLORS.inkPrimary,
  },
  occOrderNote: {
    fontFamily: SARAI_V2_FONTS.medium,
    fontSize: 12,
    color: "#64748B",
  },
  occOrderActions: {
    flexDirection: "row",
    gap: 8,
    marginTop: 4,
  },
  occMarkDeliveredBtn: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    backgroundColor: SARAI_V2_COLORS.green,
    borderRadius: 10,
    paddingVertical: 10,
  },
  occMarkDeliveredText: {
    fontFamily: SARAI_V2_FONTS.bold,
    fontSize: 12.5,
    color: "#FFFFFF",
  },
  occOrderMoreBtn: {
    borderWidth: 1,
    borderColor: SARAI_V2_COLORS.borderSubtle,
    backgroundColor: "#FFFFFF",
    borderRadius: 10,
    paddingHorizontal: 14,
    alignItems: "center",
    justifyContent: "center",
  },
  occOrderMoreText: {
    fontFamily: SARAI_V2_FONTS.bold,
    fontSize: 12.5,
    color: SARAI_V2_COLORS.inkPrimary,
  },
  occNightAdjustBtn: {
    flex: 1,
    borderWidth: 1,
    borderColor: "#BFDBFE",
    backgroundColor: "#EFF6FF",
    borderRadius: 10,
    paddingVertical: 9,
    alignItems: "center",
  },
  occNightAdjustText: {
    fontFamily: SARAI_V2_FONTS.bold,
    fontSize: 12,
    color: SARAI_V2_COLORS.brandPrimary,
  },
  occHelperText: {
    fontFamily: SARAI_V2_FONTS.medium,
    fontSize: 12,
    color: "#64748B",
    marginBottom: 10,
  },
  occBillBox: {
    backgroundColor: "#F8FAFC",
    borderWidth: 1,
    borderColor: SARAI_V2_COLORS.borderSubtle,
    borderRadius: 14,
    padding: 14,
    marginBottom: 12,
    gap: 7,
  },
  occBillHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    marginBottom: 2,
  },
  occBillTitle: {
    fontFamily: SARAI_V2_FONTS.extrabold,
    fontSize: 13.5,
    color: SARAI_V2_COLORS.inkPrimary,
    flex: 1,
  },
  occBillLine: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: 8,
  },
  occBillLabel: {
    fontFamily: SARAI_V2_FONTS.medium,
    fontSize: 12.5,
    color: "#475569",
    flex: 1,
  },
  occBillVal: {
    fontFamily: SARAI_V2_FONTS.bold,
    fontSize: 13,
    color: SARAI_V2_COLORS.inkPrimary,
    fontVariant: ["tabular-nums"],
  },
  occBillTotalRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    borderTopWidth: 1,
    borderTopColor: SARAI_V2_COLORS.borderSubtle,
    paddingTop: 9,
    marginTop: 2,
  },
  occBillTotalLabel: {
    fontFamily: SARAI_V2_FONTS.extrabold,
    fontSize: 13,
    color: SARAI_V2_COLORS.inkPrimary,
  },
  occBillTotalVal: {
    fontFamily: SARAI_V2_FONTS.extrabold,
    fontSize: 20,
    color: SARAI_V2_COLORS.inkPrimary,
    fontVariant: ["tabular-nums"],
  },
  occBillAmberNote: {
    fontFamily: SARAI_V2_FONTS.semibold,
    fontSize: 11.5,
    color: "#B45309",
    marginTop: 2,
  },
  occBillRedNote: {
    fontFamily: SARAI_V2_FONTS.bold,
    fontSize: 11.5,
    color: "#DC2626",
    marginTop: 2,
  },
  occExpandBtn: {
    marginTop: 4,
    backgroundColor: "#FFFFFF",
    borderWidth: 1,
    borderColor: SARAI_V2_COLORS.borderSubtle,
    borderRadius: 10,
    paddingVertical: 9,
    alignItems: "center",
  },
  occExpandBtnText: {
    fontFamily: SARAI_V2_FONTS.bold,
    fontSize: 12,
    color: SARAI_V2_COLORS.brandPrimary,
  },
  occSubRoomCard: {
    backgroundColor: "#FFFFFF",
    borderWidth: 1,
    borderColor: SARAI_V2_COLORS.borderSubtle,
    borderRadius: 12,
    padding: 10,
    gap: 4,
  },
  occSubRoomTitle: {
    fontFamily: SARAI_V2_FONTS.bold,
    fontSize: 12.5,
    color: SARAI_V2_COLORS.inkPrimary,
  },
  occSubRoomMeta: {
    fontFamily: SARAI_V2_FONTS.medium,
    fontSize: 11.5,
    color: "#64748B",
  },
  occSubRoomOrder: {
    fontFamily: SARAI_V2_FONTS.medium,
    fontSize: 11.5,
    color: "#334155",
  },
  occSubRoomFooter: {
    borderTopWidth: 1,
    borderTopColor: SARAI_V2_COLORS.borderSubtle,
    marginTop: 4,
    paddingTop: 6,
    gap: 2,
  },
  occSubRoomSubtotal: {
    fontFamily: SARAI_V2_FONTS.bold,
    fontSize: 12,
    color: SARAI_V2_COLORS.inkPrimary,
    marginTop: 2,
  },
  occAdjCard: {
    backgroundColor: "#F8FAFC",
    borderWidth: 1,
    borderColor: SARAI_V2_COLORS.borderSubtle,
    borderRadius: 14,
    padding: 12,
    marginBottom: 12,
  },
  occSubDivider: {
    borderTopWidth: 1,
    borderTopColor: SARAI_V2_COLORS.borderSubtle,
    paddingTop: 10,
  },
  occOutlineSubmitBtn: {
    borderWidth: 1,
    borderColor: SARAI_V2_COLORS.borderSubtle,
    backgroundColor: "#FFFFFF",
    borderRadius: 12,
    paddingVertical: 13,
    alignItems: "center",
  },
  occOutlineSubmitBtnText: {
    fontFamily: SARAI_V2_FONTS.bold,
    fontSize: 13,
    color: SARAI_V2_COLORS.inkPrimary,
  },
  occCheckoutCtaBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    backgroundColor: SARAI_V2_COLORS.green,
    borderRadius: 14,
    height: 52,
    marginTop: 2,
  },
});
