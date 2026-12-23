import { normalizeIndianPhoneE164, type KycIdType } from "@sarai/shared";

export type StaffCheckinFieldKey =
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
  | "idType"
  | "idFrontPath"
  | "idBackPath"
  | "signature"
  | "tariff"
  | "advancePaid"
  | "returnCode";

export type StaffBookingFieldKey =
  | "guestName"
  | "guestPhone"
  | "bookingArrivalDate"
  | "tariff"
  | "advancePaid";

export type StaffAmendFieldKey =
  | "amendCheckoutDate"
  | "amendTariff"
  | "amendAdvance"
  | "amendReason";

export type StaffValidationErrorCode =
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
  | "errIdType"
  | "errIdFront"
  | "errIdBack"
  | "errSignature"
  | "errTariff"
  | "errAdvance"
  | "errArrivalDate"
  | "errAmendCheckoutBefore"
  | "errAmendReason";

export interface StaffCheckinDraft {
  guestName: string;
  fatherName: string;
  guestPhone: string;
  nationality: string;
  menCount: number;
  womenCount: number;
  boysCount: number;
  girlsCount: number;
  guestAddress: string;
  checkinDatetimeLocal: string;
  checkoutDatetimeLocal: string;
  comingFrom: string;
  goingTo: string;
  vehicleNumber: string;
  noVehicle: boolean;
  idType: KycIdType;
  idFrontPath: string | null;
  idBackPath: string | null;
  hasSignature: boolean;
  tariff: string;
  advancePaid: string;
}

export interface StaffCheckinValidationResult {
  ok: boolean;
  fieldErrors: Partial<Record<StaffCheckinFieldKey, string>>;
  fieldErrorCodes: Partial<Record<StaffCheckinFieldKey, StaffValidationErrorCode>>;
  firstErrorField: StaffCheckinFieldKey | null;
  normalizedPhoneE164: string | null;
  checkinIso: string | null;
  checkoutIso: string | null;
  plannedCheckoutDate: string | null;
  parsedTariff: number;
  parsedAdvance: number;
  totalGuests: number;
}

const DEFAULT_MESSAGES: Record<StaffValidationErrorCode, string> = {
  errName: "Enter full guest name.",
  errFather: "Enter father's / guardian's name.",
  errPhone: "Enter a valid 10-digit Indian mobile number.",
  errNationality: "Enter nationality.",
  errGuestCount: "At least 1 guest (Man, Woman, Boy, or Girl) is required (max 20).",
  errAddress: "Enter full home address.",
  errCheckin: "Enter valid check-in date and time.",
  errCheckout: "Enter valid check-out date and time.",
  errCheckoutOrder: "Check-out date and time must be after check-in.",
  errComingFrom: "Enter where guest is coming from.",
  errGoingTo: "Enter next destination.",
  errVehicle: "Enter vehicle number or tick 'No Vehicle / Taxi / Bus'.",
  errIdType: "Select a government ID type.",
  errIdFront: "Upload front photo of ID.",
  errIdBack: "Upload back photo of ID (optional only for Passport).",
  errSignature: "Guest signature is required.",
  errTariff: "Enter a valid nightly rate (0 or more).",
  errAdvance: "Enter a valid advance amount (0 or more).",
  errArrivalDate: "Enter a valid arrival date (YYYY-MM-DD).",
  errAmendCheckoutBefore: "Checkout date cannot be before check-in date.",
  errAmendReason: "Enter a brief reason (minimum 3 characters).",
};

export function isStaffIdBackRequired(idType: KycIdType): boolean {
  return idType !== "passport";
}

export function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

export function toLocalDatetimeInputValue(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}T${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

export function getDefaultStaffCheckinWindow(plannedCheckoutDate?: string): {
  checkinLocal: string;
  checkoutLocal: string;
} {
  const now = new Date();
  let checkoutLocal: string;
  if (plannedCheckoutDate && /^\d{4}-\d{2}-\d{2}$/.test(plannedCheckoutDate)) {
    checkoutLocal = `${plannedCheckoutDate}T11:00`;
  } else {
    const tomorrow = new Date(now);
    tomorrow.setDate(tomorrow.getDate() + 1);
    tomorrow.setHours(11, 0, 0, 0);
    checkoutLocal = toLocalDatetimeInputValue(tomorrow);
  }
  return {
    checkinLocal: toLocalDatetimeInputValue(now),
    checkoutLocal,
  };
}

export function localDatetimeToIso(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toISOString();
}

export function extractLocalDatePart(localDatetime: string): string | null {
  const trimmed = localDatetime.trim();
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(trimmed);
  return match ? match[1]! : null;
}

export function validateStaffCheckinDraft(
  draft: StaffCheckinDraft,
  resolveMessage?: (code: StaffValidationErrorCode) => string,
): StaffCheckinValidationResult {
  const msg = (code: StaffValidationErrorCode) =>
    resolveMessage ? resolveMessage(code) : DEFAULT_MESSAGES[code];

  const fieldErrors: Partial<Record<StaffCheckinFieldKey, string>> = {};
  const fieldErrorCodes: Partial<Record<StaffCheckinFieldKey, StaffValidationErrorCode>> = {};

  const setErr = (field: StaffCheckinFieldKey, code: StaffValidationErrorCode) => {
    if (!fieldErrors[field]) {
      fieldErrorCodes[field] = code;
      fieldErrors[field] = msg(code);
    }
  };

  // Top-to-bottom order matches the exact form layout
  if (draft.guestName.trim().length < 2) setErr("guestName", "errName");
  if (draft.fatherName.trim().length < 2) setErr("fatherName", "errFather");

  let normalizedPhoneE164: string | null = null;
  try {
    normalizedPhoneE164 = normalizeIndianPhoneE164(draft.guestPhone);
  } catch {
    setErr("guestPhone", "errPhone");
  }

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

  if (!draft.idType) setErr("idType", "errIdType");
  if (!draft.idFrontPath) setErr("idFrontPath", "errIdFront");
  if (isStaffIdBackRequired(draft.idType) && !draft.idBackPath) {
    setErr("idBackPath", "errIdBack");
  }
  if (!draft.hasSignature) setErr("signature", "errSignature");

  const tariffRaw = draft.tariff.trim();
  const parsedTariff = tariffRaw === "" ? NaN : Number.parseFloat(tariffRaw);
  if (!Number.isFinite(parsedTariff) || parsedTariff < 0) {
    setErr("tariff", "errTariff");
  }

  const advRaw = draft.advancePaid.trim();
  const parsedAdvance = advRaw === "" ? 0 : Number.parseFloat(advRaw);
  if (!Number.isFinite(parsedAdvance) || parsedAdvance < 0) {
    setErr("advancePaid", "errAdvance");
  }

  const ORDERED_KEYS: StaffCheckinFieldKey[] = [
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
    "idType",
    "idFrontPath",
    "idBackPath",
    "signature",
    "tariff",
    "advancePaid",
  ];

  const firstErrorField = ORDERED_KEYS.find((k) => Boolean(fieldErrors[k])) ?? null;
  const plannedCheckoutDate =
    extractLocalDatePart(draft.checkoutDatetimeLocal) ?? null;

  return {
    ok: firstErrorField === null,
    fieldErrors,
    fieldErrorCodes,
    firstErrorField,
    normalizedPhoneE164,
    checkinIso,
    checkoutIso,
    plannedCheckoutDate,
    parsedTariff: Number.isFinite(parsedTariff) ? parsedTariff : 0,
    parsedAdvance: Number.isFinite(parsedAdvance) ? parsedAdvance : 0,
    totalGuests,
  };
}

export function validateStaffBookingDraft(
  draft: {
    guestName: string;
    guestPhone: string;
    bookingArrivalDate: string;
    tariff: string;
    advancePaid: string;
  },
  resolveMessage?: (code: StaffValidationErrorCode) => string,
) {
  const msg = (code: StaffValidationErrorCode) =>
    resolveMessage ? resolveMessage(code) : DEFAULT_MESSAGES[code];
  const fieldErrors: Partial<Record<StaffBookingFieldKey, string>> = {};

  if (draft.guestName.trim().length < 2) fieldErrors.guestName = msg("errName");

  let normalizedPhoneE164: string | null = null;
  try {
    normalizedPhoneE164 = normalizeIndianPhoneE164(draft.guestPhone);
  } catch {
    fieldErrors.guestPhone = msg("errPhone");
  }

  if (!/^\d{4}-\d{2}-\d{2}$/.test(draft.bookingArrivalDate.trim())) {
    fieldErrors.bookingArrivalDate = msg("errArrivalDate");
  }

  const parsedTariff = Number.parseFloat(draft.tariff.trim() || "0");
  if (!Number.isFinite(parsedTariff) || parsedTariff < 0) {
    fieldErrors.tariff = msg("errTariff");
  }

  const parsedAdvance = Number.parseFloat(draft.advancePaid.trim() || "0");
  if (!Number.isFinite(parsedAdvance) || parsedAdvance < 0) {
    fieldErrors.advancePaid = msg("errAdvance");
  }

  const ordered: StaffBookingFieldKey[] = [
    "guestName",
    "guestPhone",
    "bookingArrivalDate",
    "tariff",
    "advancePaid",
  ];
  const firstErrorField = ordered.find((k) => Boolean(fieldErrors[k])) ?? null;

  return {
    ok: firstErrorField === null,
    fieldErrors,
    firstErrorField,
    normalizedPhoneE164,
    parsedTariff: Number.isFinite(parsedTariff) ? parsedTariff : 0,
    parsedAdvance: Number.isFinite(parsedAdvance) ? parsedAdvance : 0,
  };
}

export function validateAmendStayDraft(
  draft: {
    checkinDate: string;
    amendCheckoutDate: string;
    amendTariff: string;
    amendAdvance: string;
    amendReason: string;
  },
  resolveMessage?: (code: StaffValidationErrorCode) => string,
) {
  const msg = (code: StaffValidationErrorCode) =>
    resolveMessage ? resolveMessage(code) : DEFAULT_MESSAGES[code];
  const fieldErrors: Partial<Record<StaffAmendFieldKey, string>> = {};

  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(draft.amendCheckoutDate.trim()) ||
    draft.amendCheckoutDate.trim() < draft.checkinDate
  ) {
    fieldErrors.amendCheckoutDate = msg("errAmendCheckoutBefore");
  }

  const parsedTariff = Number.parseFloat(draft.amendTariff.trim() || "0");
  if (!Number.isFinite(parsedTariff) || parsedTariff < 0) {
    fieldErrors.amendTariff = msg("errTariff");
  }

  const parsedAdvance = Number.parseFloat(draft.amendAdvance.trim() || "0");
  if (!Number.isFinite(parsedAdvance) || parsedAdvance < 0) {
    fieldErrors.amendAdvance = msg("errAdvance");
  }

  if (draft.amendReason.trim().length < 3) {
    fieldErrors.amendReason = msg("errAmendReason");
  }

  const ordered: StaffAmendFieldKey[] = [
    "amendCheckoutDate",
    "amendTariff",
    "amendAdvance",
    "amendReason",
  ];
  const firstErrorField = ordered.find((k) => Boolean(fieldErrors[k])) ?? null;

  return {
    ok: firstErrorField === null,
    fieldErrors,
    firstErrorField,
    parsedTariff: Number.isFinite(parsedTariff) ? parsedTariff : 0,
    parsedAdvance: Number.isFinite(parsedAdvance) ? parsedAdvance : 0,
  };
}
