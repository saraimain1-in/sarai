/**
 * Client-safe pure helpers and lightweight DTO types for Hotel Self-Check-in QR Webapp.
 * IMPORTANT: Do NOT import @sarai/shared (Zod) or @supabase/* here so browser
 * bundles stay ultra-light on flaky hill-station 4G.
 */

import { normalizeGuestPhoneClient } from "./guest-session";

export type KycIdType =
  | "aadhaar"
  | "passport"
  | "driving_licence"
  | "voter_id"
  | "govt_id";

export interface BookingPreviewDto {
  booking_id: string;
  guest_name: string;
  masked_phone: string;
  check_in_date: string;
  planned_checkout_date: string;
}

export interface CheckinRoomOptionDto {
  id: string;
  label: string;
  tier: string;
  status: "vacant" | "cleaning";
  has_confirmed_booking: boolean;
  booking_preview: BookingPreviewDto | null;
}

export interface HotelCheckinQrDto {
  hotel_id: string;
  hotel_name: string;
  city: string;
  checkin_short_code: string;
  reception_phone: string | null;
  rooms: CheckinRoomOptionDto[];
}

export interface SelfCheckinStatusDto {
  request_id: string;
  status: "pending" | "approved" | "rejected";
  room_label: string;
  room_short_code: string | null;
  room_qr_session_version: number | null;
  stay_session_token?: string | null;
  rejection_reason: string | null;
}

export const ID_TYPE_OPTIONS: Array<{ value: KycIdType; label: string }> = [
  { value: "aadhaar", label: "Aadhaar" },
  { value: "passport", label: "Passport" },
  { value: "driving_licence", label: "Driving Licence" },
  { value: "voter_id", label: "Voter ID" },
  { value: "govt_id", label: "Govt ID" },
];

export interface SelfCheckinDraft {
  roomId: string;
  checkinMode: "walk_in" | "booking";
  guestName: string;
  fatherName: string;
  nationality: string;
  guestAddress: string;
  guestPhone: string;
  menCount: number;
  womenCount: number;
  boysCount: number;
  girlsCount: number;
  checkinDatetimeLocal: string;
  checkoutDatetimeLocal: string;
  comingFrom: string;
  goingTo: string;
  idType: KycIdType;
  idFrontPath: string | null;
  idBackPath: string | null;
  vehicleNumber: string;
  noVehicle: boolean;
  hasSignatureStroke: boolean;
}

export type SelfCheckinFieldKey =
  | "roomId"
  | "guestName"
  | "fatherName"
  | "guestPhone"
  | "nationality"
  | "guestDemographics"
  | "guestAddress"
  | "checkinDatetimeLocal"
  | "checkoutDatetimeLocal"
  | "comingFrom"
  | "goingTo"
  | "vehicleNumber"
  | "idFrontPath"
  | "idBackPath"
  | "signature";

export type SelfCheckinErrorCode =
  | "errRoom"
  | "errName"
  | "errFather"
  | "errPhone"
  | "errNationality"
  | "errGuestCount"
  | "errAddress"
  | "errCheckin"
  | "errCheckout"
  | "errCheckoutOrder"
  | "errComingFrom"
  | "errGoingTo"
  | "errVehicle"
  | "errIdFront"
  | "errIdBack"
  | "errSignature";

export interface SelfCheckinValidationResult {
  ok: boolean;
  error: string | null;
  fieldErrors: Partial<Record<SelfCheckinFieldKey, string>>;
  fieldErrorCodes: Partial<Record<SelfCheckinFieldKey, SelfCheckinErrorCode>>;
  firstErrorField: SelfCheckinFieldKey | null;
  normalizedPhoneE164: string | null;
  checkinIso: string | null;
  checkoutIso: string | null;
}

const DEFAULT_ERR_MESSAGES: Record<SelfCheckinErrorCode, string> = {
  errRoom: "Select a room first.",
  errName: "Enter full guest name.",
  errFather: "Enter father's / guardian's name.",
  errPhone: "Enter a valid 10-digit Indian WhatsApp number.",
  errNationality: "Enter nationality.",
  errGuestCount: "At least 1 guest (Man, Woman, Boy, or Girl) is required (max 20).",
  errAddress: "Enter full home address.",
  errCheckin: "Enter valid check-in date and time.",
  errCheckout: "Enter valid check-out date and time.",
  errCheckoutOrder: "Check-out date and time must be after check-in date and time.",
  errComingFrom: "Enter where you are coming from.",
  errGoingTo: "Enter where you are going next.",
  errVehicle: "Enter vehicle number or check 'No Vehicle / Taxi / Bus'.",
  errIdFront: "Upload front photo of your selected ID.",
  errIdBack: "Upload back photo of your ID (optional only for Passport).",
  errSignature: "Please sign in the signature box.",
};

export function isIdBackRequired(idType: KycIdType): boolean {
  return idType !== "passport";
}

export function localDatetimeToIso(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toISOString();
}

export function toLocalDatetimeInputValue(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function getDefaultCheckinWindow(): {
  checkinLocal: string;
  checkoutLocal: string;
} {
  const now = new Date();
  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);
  tomorrow.setHours(11, 0, 0, 0);
  return {
    checkinLocal: toLocalDatetimeInputValue(now),
    checkoutLocal: toLocalDatetimeInputValue(tomorrow),
  };
}

export function validateSelfCheckinDraft(
  draft: SelfCheckinDraft,
  resolveMessage?: (code: SelfCheckinErrorCode) => string,
): SelfCheckinValidationResult {
  const msg = (code: SelfCheckinErrorCode) =>
    resolveMessage ? resolveMessage(code) : DEFAULT_ERR_MESSAGES[code];
  const fieldErrors: Partial<Record<SelfCheckinFieldKey, string>> = {};
  const fieldErrorCodes: Partial<Record<SelfCheckinFieldKey, SelfCheckinErrorCode>> = {};

  const setErr = (field: SelfCheckinFieldKey, code: SelfCheckinErrorCode) => {
    if (!fieldErrors[field]) {
      fieldErrorCodes[field] = code;
      fieldErrors[field] = msg(code);
    }
  };

  if (!draft.roomId) setErr("roomId", "errRoom");
  if (draft.guestName.trim().length < 2) setErr("guestName", "errName");
  if (draft.fatherName.trim().length < 2) setErr("fatherName", "errFather");

  const normalizedPhone = normalizeGuestPhoneClient(draft.guestPhone);
  if (!normalizedPhone) setErr("guestPhone", "errPhone");

  if (draft.nationality.trim().length < 2) setErr("nationality", "errNationality");

  const men = Math.max(0, Math.floor(Number(draft.menCount) || 0));
  const women = Math.max(0, Math.floor(Number(draft.womenCount) || 0));
  const boys = Math.max(0, Math.floor(Number(draft.boysCount) || 0));
  const girls = Math.max(0, Math.floor(Number(draft.girlsCount) || 0));
  const totalGuests = men + women + boys + girls;
  if (
    men > 20 ||
    women > 20 ||
    boys > 20 ||
    girls > 20 ||
    totalGuests < 1 ||
    totalGuests > 20
  ) {
    setErr("guestDemographics", "errGuestCount");
  }

  if (draft.guestAddress.trim().length < 5) setErr("guestAddress", "errAddress");

  const checkinIso = localDatetimeToIso(draft.checkinDatetimeLocal);
  const checkoutIso = localDatetimeToIso(draft.checkoutDatetimeLocal);
  if (!checkinIso) setErr("checkinDatetimeLocal", "errCheckin");
  if (!checkoutIso) {
    setErr("checkoutDatetimeLocal", "errCheckout");
  } else if (checkinIso && Date.parse(checkoutIso) <= Date.parse(checkinIso)) {
    setErr("checkoutDatetimeLocal", "errCheckoutOrder");
  }

  if (draft.comingFrom.trim().length < 2) setErr("comingFrom", "errComingFrom");
  if (draft.goingTo.trim().length < 2) setErr("goingTo", "errGoingTo");

  if (!draft.noVehicle && draft.vehicleNumber.trim().length < 4) {
    setErr("vehicleNumber", "errVehicle");
  }

  if (!draft.idFrontPath) setErr("idFrontPath", "errIdFront");
  if (isIdBackRequired(draft.idType) && !draft.idBackPath) {
    setErr("idBackPath", "errIdBack");
  }
  if (!draft.hasSignatureStroke) setErr("signature", "errSignature");

  const ORDERED: SelfCheckinFieldKey[] = [
    "roomId",
    "guestName",
    "fatherName",
    "guestPhone",
    "nationality",
    "guestDemographics",
    "guestAddress",
    "checkinDatetimeLocal",
    "checkoutDatetimeLocal",
    "comingFrom",
    "goingTo",
    "vehicleNumber",
    "idFrontPath",
    "idBackPath",
    "signature",
  ];
  const firstErrorField = ORDERED.find((k) => Boolean(fieldErrors[k])) ?? null;

  return {
    ok: firstErrorField === null,
    error: firstErrorField ? (fieldErrors[firstErrorField] ?? null) : null,
    fieldErrors,
    fieldErrorCodes,
    firstErrorField,
    normalizedPhoneE164: normalizedPhone,
    checkinIso,
    checkoutIso,
  };
}

/**
 * Downscales camera images client-side on HTML5 canvas so hill-station 4G uploads
 * finish fast (~100-250 KB JPEG) while keeping ID text legible.
 */
export async function compressImageFileToJpeg(
  file: File,
  maxDim = 1200,
  quality = 0.72,
): Promise<Blob> {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return file;
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Could not read selected image."));
      el.src = objectUrl;
    });

    const scale = Math.min(1, maxDim / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
    const width = Math.max(1, Math.round(img.naturalWidth * scale));
    const height = Math.max(1, Math.round(img.naturalHeight * scale));

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return file;

    ctx.fillStyle = "#FFFFFF";
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/jpeg", quality),
    );
    return blob ?? file;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export const MAX_GUEST_KYC_BYTES = 25 * 1024 * 1024;

export function isPdfFileName(nameOrUrl?: string | null): boolean {
  if (!nameOrUrl) return false;
  const clean = nameOrUrl.split(/[?#]/)[0]?.trim().toLowerCase() ?? "";
  return clean.endsWith(".pdf") || clean === "application/pdf";
}

function getFileExt(name?: string | null): string {
  const clean = (name ?? "").split(/[?#]/)[0] ?? "";
  const dot = clean.lastIndexOf(".");
  if (dot === -1 || dot === clean.length - 1) return "jpg";
  return clean.slice(dot + 1).trim().toLowerCase();
}

export async function prepareGuestKycFile(
  file: File,
  kind: "id-front" | "id-back",
  slotPrefix?: string,
): Promise<{ blob: Blob; filename: string; isPdf: boolean }> {
  if (file.size <= 0) {
    throw new Error("Selected file is empty. Please choose another file.");
  }
  if (file.size > MAX_GUEST_KYC_BYTES) {
    throw new Error("File is too large (max 25 MB). Please choose a smaller file.");
  }

  const mime = (file.type || "").split(";")[0]?.trim().toLowerCase() ?? "";
  const ext = getFileExt(file.name);
  const baseName = slotPrefix ? `${slotPrefix}-${kind}` : kind;

  if (mime === "application/pdf" || ext === "pdf") {
    return {
      blob: file,
      filename: `${baseName}.pdf`,
      isPdf: true,
    };
  }

  const canTryCanvas =
    mime === "image/jpeg" ||
    mime === "image/jpg" ||
    mime === "image/png" ||
    mime === "image/webp" ||
    mime === "image/bmp" ||
    mime === "image/avif" ||
    mime === "image/gif";

  if (canTryCanvas) {
    try {
      const compressed = await compressImageFileToJpeg(file, 1600, 0.8);
      if (compressed.size > 0 && compressed.size <= MAX_GUEST_KYC_BYTES) {
        return {
          blob: compressed,
          filename: `${baseName}.jpg`,
          isPdf: false,
        };
      }
    } catch {
      // Fallback to original file if browser cannot decode format on canvas
    }
  }

  const allowedFallbackExts = new Set([
    "jpg",
    "jpeg",
    "png",
    "webp",
    "heic",
    "heif",
    "avif",
    "gif",
    "bmp",
    "tif",
    "tiff",
  ]);
  const safeExt = allowedFallbackExts.has(ext) ? ext : "jpg";
  return {
    blob: file,
    filename: `${baseName}.${safeExt}`,
    isPdf: false,
  };
}
