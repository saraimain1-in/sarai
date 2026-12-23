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

export interface SelfCheckinValidationResult {
  ok: boolean;
  error: string | null;
  normalizedPhoneE164: string | null;
  checkinIso: string | null;
  checkoutIso: string | null;
}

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
): SelfCheckinValidationResult {
  const fail = (error: string): SelfCheckinValidationResult => ({
    ok: false,
    error,
    normalizedPhoneE164: null,
    checkinIso: null,
    checkoutIso: null,
  });

  if (!draft.roomId) return fail("Select a room first.");
  if (draft.guestName.trim().length < 2) return fail("Enter full guest name.");
  if (draft.fatherName.trim().length < 2) return fail("Enter father's / guardian's name.");
  const normalizedPhone = normalizeGuestPhoneClient(draft.guestPhone);
  if (!normalizedPhone) return fail("Enter a valid 10-digit Indian WhatsApp number.");
  if (draft.nationality.trim().length < 2) return fail("Enter nationality.");
  if (draft.guestAddress.trim().length < 5) return fail("Enter full home address.");
  if (draft.comingFrom.trim().length < 2) return fail("Enter where you are coming from.");
  if (draft.goingTo.trim().length < 2) return fail("Enter where you are going next.");

  const checkinIso = localDatetimeToIso(draft.checkinDatetimeLocal);
  const checkoutIso = localDatetimeToIso(draft.checkoutDatetimeLocal);
  if (!checkinIso || !checkoutIso) return fail("Enter valid check-in and check-out date/time.");
  if (Date.parse(checkoutIso) <= Date.parse(checkinIso)) {
    return fail("Check-out date and time must be after check-in date and time.");
  }

  if (!draft.noVehicle && draft.vehicleNumber.trim().length < 4) {
    return fail("Enter vehicle number or check 'No Vehicle / Taxi / Bus'.");
  }

  if (!draft.idFrontPath) return fail("Upload front photo of your selected ID.");
  if (isIdBackRequired(draft.idType) && !draft.idBackPath) {
    return fail("Upload back photo of your ID (optional only for Passport).");
  }
  if (!draft.hasSignatureStroke) return fail("Please sign in the signature box.");

  return {
    ok: true,
    error: null,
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
