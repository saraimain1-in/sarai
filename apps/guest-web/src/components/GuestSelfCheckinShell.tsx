"use client";

import { useEffect, useRef, useState } from "react";
import {
  ID_TYPE_OPTIONS,
  getDefaultCheckinWindow,
  isIdBackRequired,
  isPdfFileName,
  prepareGuestKycFile,
  validateSelfCheckinDraft,
  type CheckinRoomOptionDto,
  type HotelCheckinQrDto,
  type KycIdType,
  type SelfCheckinErrorCode,
  type SelfCheckinFieldKey,
  type SelfCheckinStatusDto,
} from "@/lib/checkin-helpers";
import {
  normalizeGuestPhoneClient,
  safeUuid,
  writeCachedGuestSession,
} from "@/lib/guest-session";
import {
  readGuestLang,
  tGuest,
  writeGuestLang,
  type GuestLang,
} from "@/lib/guest-i18n";
import { GuestDateTimePickerModal } from "./GuestDateTimePickerModal";
import { GuestPhotoSourceModal } from "./GuestPhotoSourceModal";
import { SignaturePad, type SignaturePadHandle } from "./SignaturePad";

type CheckinStep = "select_room" | "fork_booking" | "form" | "waiting" | "rejected";

interface GuestSelfCheckinShellProps {
  hotel: HotelCheckinQrDto;
}

interface CoGuestDraft {
  localId: string;
  fullName: string;
  idType: KycIdType;
  idFrontPath: string | null;
  idBackPath: string | null;
  idFrontPreview: string | null;
  idBackPreview: string | null;
  uploadingFront: boolean;
  uploadingBack: boolean;
  hasSignatureStroke: boolean;
  error: string | null;
}

export function GuestSelfCheckinShell({ hotel }: GuestSelfCheckinShellProps) {
  const [lang, setLang] = useState<GuestLang>("en");
  const [step, setStep] = useState<CheckinStep>("select_room");
  const [selectedRoom, setSelectedRoom] = useState<CheckinRoomOptionDto | null>(null);
  const [checkinMode, setCheckinMode] = useState<"walk_in" | "booking">("walk_in");
  const [bookingId, setBookingId] = useState<string | null>(null);
  const [submissionId] = useState<string>(() => safeUuid());

  const defaultWindow = getDefaultCheckinWindow();
  const [guestName, setGuestName] = useState("");
  const [fatherName, setFatherName] = useState("");
  const [guestPhone, setGuestPhone] = useState("");
  const [nationality, setNationality] = useState("Indian");
  const [menCount, setMenCount] = useState(1);
  const [womenCount, setWomenCount] = useState(0);
  const [boysCount, setBoysCount] = useState(0);
  const [girlsCount, setGirlsCount] = useState(0);
  const totalGuests = menCount + womenCount + boysCount + girlsCount;
  const [dtPickerTarget, setDtPickerTarget] = useState<"checkin" | "checkout" | null>(null);
  const [photoPromptKind, setPhotoPromptKind] = useState<"id-front" | "id-back" | null>(null);
  const [guestAddress, setGuestAddress] = useState("");
  const [checkinLocal, setCheckinLocal] = useState(defaultWindow.checkinLocal);
  const [checkoutLocal, setCheckoutLocal] = useState(defaultWindow.checkoutLocal);
  const [comingFrom, setComingFrom] = useState("");
  const [goingTo, setGoingTo] = useState("");
  const [vehicleNumber, setVehicleNumber] = useState("");
  const [noVehicle, setNoVehicle] = useState(false);

  const [idType, setIdType] = useState<KycIdType>("aadhaar");
  const [idFrontPath, setIdFrontPath] = useState<string | null>(null);
  const [idBackPath, setIdBackPath] = useState<string | null>(null);
  const [idFrontPreview, setIdFrontPreview] = useState<string | null>(null);
  const [idBackPreview, setIdBackPreview] = useState<string | null>(null);
  const [uploadingFront, setUploadingFront] = useState(false);
  const [uploadingBack, setUploadingBack] = useState(false);

  const [hasSignatureStroke, setHasSignatureStroke] = useState(false);
  const sigRef = useRef<SignaturePadHandle | null>(null);

  const [coGuests, setCoGuests] = useState<CoGuestDraft[]>([]);
  const coSigRefs = useRef<Record<string, SignaturePadHandle | null>>({});
  const coGuestCounter = useRef(0);
  const [coPhotoPrompt, setCoPhotoPrompt] = useState<{
    localId: string;
    kind: "id-front" | "id-back";
  } | null>(null);

  const handleAddCoGuest = () => {
    if (coGuests.length >= 10) return;
    coGuestCounter.current += 1;
    const localId = `g${coGuestCounter.current}`;
    setCoGuests((prev) => [
      ...prev,
      {
        localId,
        fullName: "",
        idType: "aadhaar",
        idFrontPath: null,
        idBackPath: null,
        idFrontPreview: null,
        idBackPreview: null,
        uploadingFront: false,
        uploadingBack: false,
        hasSignatureStroke: false,
        error: null,
      },
    ]);
  };

  const handleRemoveCoGuest = (localId: string) => {
    setCoGuests((prev) => prev.filter((g) => g.localId !== localId));
    delete coSigRefs.current[localId];
  };

  const updateCoGuest = (localId: string, patch: Partial<CoGuestDraft>) => {
    setCoGuests((prev) =>
      prev.map((g) => (g.localId === localId ? { ...g, ...patch } : g)),
    );
  };

  const [submitting, setSubmitting] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<
    Partial<Record<SelfCheckinFieldKey, string>>
  >({});
  const fieldRefs = useRef<Partial<Record<SelfCheckinFieldKey, HTMLElement | null>>>({});

  const clearFieldError = (key: SelfCheckinFieldKey) => {
    setFieldErrors((prev) => {
      if (!prev[key]) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  };

  const scrollToField = (key: SelfCheckinFieldKey) => {
    const el = fieldRefs.current[key];
    if (!el) return;
    el.scrollIntoView({ behavior: "smooth", block: "center" });
    const focusable = el.querySelector<HTMLElement>("input, textarea, select, button");
    if (focusable && typeof focusable.focus === "function") {
      setTimeout(() => focusable.focus({ preventScroll: true }), 220);
    }
  };

  const resolveErrorText = (code: SelfCheckinErrorCode) =>
    tGuest(lang, `sc.${code}` as Parameters<typeof tGuest>[1]);

  const [requestId, setRequestId] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [rejectionReason, setRejectionReason] = useState<string | null>(null);

  useEffect(() => {
    setLang(readGuestLang());
  }, []);

  const toggleLang = () => {
    setLang((prev) => {
      const next: GuestLang = prev === "en" ? "hi" : "en";
      writeGuestLang(next);
      return next;
    });
  };

  const handleSelectRoom = (room: CheckinRoomOptionDto) => {
    setSelectedRoom(room);
    setServerError(null);
    setFieldErrors({});
    if (room.has_confirmed_booking && room.booking_preview) {
      setStep("fork_booking");
    } else {
      setCheckinMode("walk_in");
      setBookingId(null);
      setStep("form");
    }
  };

  const handleChooseBookingMode = () => {
    if (!selectedRoom?.booking_preview) return;
    setCheckinMode("booking");
    setBookingId(selectedRoom.booking_preview.booking_id);
    setGuestName(selectedRoom.booking_preview.guest_name);
    setGuestPhone("");
    setServerError(null);
    setFieldErrors({});
    setStep("form");
  };

  const handleChooseWalkInMode = () => {
    setCheckinMode("walk_in");
    setBookingId(null);
    setGuestName("");
    setGuestPhone("");
    setServerError(null);
    setFieldErrors({});
    setStep("form");
  };

  const uploadKycBlob = async (
    kind: "id-front" | "id-back" | "signature",
    blob: Blob,
    filename: string,
    slot?: string,
  ): Promise<string> => {
    const fd = new FormData();
    fd.append("hotel_code", hotel.checkin_short_code);
    fd.append("submission_id", submissionId);
    fd.append("kind", kind);
    if (slot) fd.append("slot", slot);
    fd.append("file", blob, filename);

    const res = await fetch("/api/checkin/upload-kyc", {
      method: "POST",
      body: fd,
    });
    const data = (await res.json()) as {
      path?: string;
      error?: { message?: string };
    };
    if (!res.ok || !data.path) {
      throw new Error(data.error?.message ?? "Upload failed. Please retry.");
    }
    return data.path;
  };

  const handlePickIdFile = async (
    kind: "id-front" | "id-back",
    file: File | null,
  ) => {
    if (!file) return;
    setServerError(null);
    if (kind === "id-front") setUploadingFront(true);
    else setUploadingBack(true);

    try {
      const prepared = await prepareGuestKycFile(file, kind);
      const previewUrl = prepared.isPdf ? "pdf:" + file.name : URL.createObjectURL(prepared.blob);
      const path = await uploadKycBlob(kind, prepared.blob, prepared.filename);
      if (kind === "id-front") {
        setIdFrontPath(path);
        setIdFrontPreview(previewUrl);
        clearFieldError("idFrontPath");
      } else {
        setIdBackPath(path);
        setIdBackPreview(previewUrl);
        clearFieldError("idBackPath");
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Could not upload ID photo.";
      setFieldErrors((prev) => ({
        ...prev,
        [kind === "id-front" ? "idFrontPath" : "idBackPath"]: msg,
      }));
    } finally {
      if (kind === "id-front") setUploadingFront(false);
      else setUploadingBack(false);
    }
  };

  const handlePickCoGuestIdFile = async (
    localId: string,
    kind: "id-front" | "id-back",
    file: File | null,
  ) => {
    if (!file) return;
    updateCoGuest(localId, {
      error: null,
      ...(kind === "id-front" ? { uploadingFront: true } : { uploadingBack: true }),
    });
    try {
      const prepared = await prepareGuestKycFile(file, kind, localId);
      const previewUrl = prepared.isPdf ? "pdf:" + file.name : URL.createObjectURL(prepared.blob);
      const path = await uploadKycBlob(kind, prepared.blob, prepared.filename, localId);
      updateCoGuest(
        localId,
        kind === "id-front"
          ? { idFrontPath: path, idFrontPreview: previewUrl, uploadingFront: false }
          : { idBackPath: path, idBackPreview: previewUrl, uploadingBack: false },
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Could not upload ID photo.";
      updateCoGuest(localId, {
        error: msg,
        ...(kind === "id-front" ? { uploadingFront: false } : { uploadingBack: false }),
      });
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedRoom) return;
    setServerError(null);

    const validation = validateSelfCheckinDraft(
      {
        roomId: selectedRoom.id,
        checkinMode,
        guestName,
        fatherName,
        nationality,
        menCount,
        womenCount,
        boysCount,
        girlsCount,
        guestAddress,
        guestPhone,
        checkinDatetimeLocal: checkinLocal,
        checkoutDatetimeLocal: checkoutLocal,
        comingFrom,
        goingTo,
        idType,
        idFrontPath,
        idBackPath,
        vehicleNumber,
        noVehicle,
        hasSignatureStroke,
      },
      resolveErrorText,
    );

    setFieldErrors(validation.fieldErrors);

    if (
      !validation.ok ||
      !validation.normalizedPhoneE164 ||
      !validation.checkinIso ||
      !validation.checkoutIso
    ) {
      if (validation.firstErrorField) {
        scrollToField(validation.firstErrorField);
      }
      return;
    }

    // Validate additional guests before uploading signatures
    for (let i = 0; i < coGuests.length; i += 1) {
      const g = coGuests[i];
      if (!g) continue;
      const num = i + 2;
      if (!g.fullName.trim()) {
        const msg = tGuest(lang, "sc.errCoGuestName", { num });
        updateCoGuest(g.localId, { error: msg });
        setServerError(msg);
        return;
      }
      if (!g.idFrontPath) {
        const msg = tGuest(lang, "sc.errCoGuestIdFront", { num });
        updateCoGuest(g.localId, { error: msg });
        setServerError(msg);
        return;
      }
      if (isIdBackRequired(g.idType) && !g.idBackPath) {
        const msg = tGuest(lang, "sc.errCoGuestIdBack", { num });
        updateCoGuest(g.localId, { error: msg });
        setServerError(msg);
        return;
      }
      if (!g.hasSignatureStroke) {
        const msg = tGuest(lang, "sc.errCoGuestSig", { num });
        updateCoGuest(g.localId, { error: msg });
        setServerError(msg);
        return;
      }
    }

    setSubmitting(true);
    try {
      const sigBlob = await sigRef.current?.exportPngBlob();
      if (!sigBlob) {
        setFieldErrors({ signature: resolveErrorText("errSignature") });
        scrollToField("signature");
        return;
      }
      const signaturePath = await uploadKycBlob("signature", sigBlob, "signature.png");

      const additionalGuestsPayload: Array<{
        full_name: string;
        id_type: KycIdType;
        id_front_path: string;
        id_back_path: string | null;
        signature_path: string;
      }> = [];
      for (let i = 0; i < coGuests.length; i += 1) {
        const g = coGuests[i];
        if (!g) continue;
        const coSigBlob = await coSigRefs.current[g.localId]?.exportPngBlob();
        if (!coSigBlob) {
          const msg = tGuest(lang, "sc.errCoGuestSig", { num: i + 2 });
          updateCoGuest(g.localId, { error: msg });
          setServerError(msg);
          return;
        }
        const coSigPath = await uploadKycBlob(
          "signature",
          coSigBlob,
          `${g.localId}-signature.png`,
          g.localId,
        );
        additionalGuestsPayload.push({
          full_name: g.fullName.trim(),
          id_type: g.idType,
          id_front_path: g.idFrontPath!,
          id_back_path: g.idBackPath,
          signature_path: coSigPath,
        });
      }

      const res = await fetch("/api/checkin/submit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          checkin_short_code: hotel.checkin_short_code,
          room_id: selectedRoom.id,
          checkin_mode: checkinMode,
          booking_id: checkinMode === "booking" ? bookingId : null,
          guest_name: guestName.trim(),
          father_name: fatherName.trim(),
          nationality: nationality.trim(),
          men_count: menCount,
          women_count: womenCount,
          boys_count: boysCount,
          girls_count: girlsCount,
          guest_address: guestAddress.trim(),
          guest_phone_e164: validation.normalizedPhoneE164,
          checkin_datetime: validation.checkinIso,
          checkout_datetime: validation.checkoutIso,
          coming_from: comingFrom.trim(),
          going_to: goingTo.trim(),
          id_type: idType,
          id_front_path: idFrontPath,
          id_back_path: idType === "passport" ? idBackPath : idBackPath,
          vehicle_number: noVehicle ? null : vehicleNumber.trim().toUpperCase(),
          no_vehicle: noVehicle,
          signature_path: signaturePath,
          additional_guests: additionalGuestsPayload,
        }),
      });

      const data = (await res.json()) as {
        request_id?: string;
        room_label?: string;
        error?: { message?: string };
      };
      if (!res.ok || !data.request_id) {
        throw new Error(data.error?.message ?? "Could not submit check-in request.");
      }

      setRequestId(data.request_id);
      setStatusMsg(`Sent to Reception for Room ${data.room_label ?? selectedRoom.label}.`);
      setStep("waiting");
    } catch (err) {
      setServerError(err instanceof Error ? err.message : "Could not submit check-in.");
    } finally {
      setSubmitting(false);
    }
  };

  // Poll reception approval every 4 seconds while waiting
  useEffect(() => {
    if (step !== "waiting" || !requestId) return;
    let active = true;

    const poll = async () => {
      try {
        const res = await fetch(
          `/api/checkin/status?hotel_code=${encodeURIComponent(hotel.checkin_short_code)}&request_id=${encodeURIComponent(requestId)}`,
          { cache: "no-store" },
        );
        if (!res.ok) return;
        const data = (await res.json()) as SelfCheckinStatusDto;
        if (!active) return;

        if (data.status === "approved" && (data.stay_session_token || data.room_short_code)) {
          const normalized = normalizeGuestPhoneClient(guestPhone);
          if (normalized && data.room_short_code && data.room_qr_session_version) {
            writeCachedGuestSession(data.room_short_code, {
              qrSessionVersion: data.room_qr_session_version,
              guestName: guestName.trim(),
              guestPhoneE164: normalized,
              marketingOptIn: false,
              trackedOrderIds: [],
            });
          }
          const target = data.stay_session_token
            ? `/s/${encodeURIComponent(data.stay_session_token)}`
            : `/c/${encodeURIComponent(data.room_short_code!)}`;
          window.location.replace(target);
        } else if (data.status === "rejected") {
          setRejectionReason(data.rejection_reason ?? null);
          setStep("rejected");
        }
      } catch {
        // Retry silently on flaky hill-station 4G
      }
    };

    void poll();
    const timer = setInterval(() => void poll(), 4000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [guestName, guestPhone, hotel.checkin_short_code, requestId, step]);

  if (step === "waiting") {
    return (
      <main className="min-h-screen bg-[#F4F6F9] text-[#0F172A] flex items-center justify-center p-5">
        <section className="w-full max-w-[420px] bg-white border border-[#E2E8F0] rounded-2xl p-6 shadow-sm">
          <span className="inline-block px-2.5 py-1 rounded-full bg-[#FEF3C7] text-[#92400E] text-[11px] font-bold mb-3">
            {tGuest(lang, "sc.waitingEyebrow")}
          </span>
          <h1 className="text-[24px] font-extrabold tracking-[-0.02em] leading-[1.2] mb-2">
            {tGuest(lang, "sc.waitingTitle", { room: selectedRoom?.label ?? "" })}
          </h1>
          <p className="text-[14px] leading-[1.55] text-[#64748B] mb-5">
            {statusMsg ?? "Front Desk is reviewing your ID & register details."} This page will automatically open your room menu &amp; Wi-Fi the moment reception approves.
          </p>
          <div className="border border-[#BBF7D0] bg-[#F0FDF4] rounded-xl p-3.5 mb-5">
            <p className="text-[12px] font-bold text-[#15803D]">
              {tGuest(lang, "sc.waitingPoll")}
            </p>
          </div>
          {hotel.reception_phone ? (
            <a
              href={`tel:${hotel.reception_phone}`}
              className="inline-flex items-center justify-center w-full h-11 rounded-xl border border-[#E2E8F0] bg-[#F1F5F9] text-[#0F172A] text-[13px] font-bold"
            >
              {tGuest(lang, "room.callReception")} ({hotel.reception_phone})
            </a>
          ) : null}
        </section>
      </main>
    );
  }

  if (step === "rejected") {
    return (
      <main className="min-h-screen bg-[#F4F6F9] text-[#0F172A] flex items-center justify-center p-5">
        <section className="w-full max-w-[420px] bg-white border border-[#FCA5A5] rounded-2xl p-6 shadow-sm">
          <span className="inline-block px-2.5 py-1 rounded-full bg-[#FEF2F2] text-[#DC2626] text-[11px] font-bold mb-3">
            {tGuest(lang, "sc.rejectedEyebrow")}
          </span>
          <h1 className="text-[22px] font-extrabold tracking-[-0.02em] leading-[1.2] mb-2">
            {tGuest(lang, "sc.rejectedTitle")}
          </h1>
          <p className="text-[14px] leading-[1.55] text-[#334155] mb-5">
            {rejectionReason || "Reception asked you to check your details or speak at the front desk."}
          </p>
          <button
            type="button"
            onClick={() => {
              setRequestId(null);
              setServerError(null);
              setFieldErrors({});
              setStep("form");
            }}
            className="w-full h-12 rounded-xl bg-[#007BFF] text-white text-[14px] font-bold mb-3"
          >
            {tGuest(lang, "sc.resubmitBtn")}
          </button>
          {hotel.reception_phone ? (
            <a
              href={`tel:${hotel.reception_phone}`}
              className="inline-flex items-center justify-center w-full h-11 rounded-xl border border-[#E2E8F0] bg-[#F1F5F9] text-[#0F172A] text-[13px] font-bold"
            >
              {tGuest(lang, "room.callReception")}
            </a>
          ) : null}
        </section>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-[#F4F6F9] flex justify-center">
      <div className="w-full max-w-[440px] min-h-screen flex flex-col bg-[#F4F6F9] text-[#0F172A]">
        {/* Daylight Blue Header */}
        <header className="bg-white text-[#0F172A] px-5 pt-5 pb-4 border-b border-[#E2E8F0] sticky top-0 z-20">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0 flex items-center gap-3">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="/sarai-logo.png"
                alt="Sarai Desk"
                className="w-8 h-8 rounded-lg shrink-0"
              />
              <div className="min-w-0">
                <p className="text-[11px] font-semibold text-[#64748B] truncate">
                  {hotel.hotel_name} · {hotel.city}
                </p>
                <h1 className="text-[20px] font-extrabold tracking-[-0.02em] leading-[1.2] text-[#0F172A]">
                  {step === "select_room"
                    ? tGuest(lang, "sc.title")
                    : step === "fork_booking"
                      ? `Room ${selectedRoom?.label}`
                      : tGuest(lang, "sc.registerTitle", { room: selectedRoom?.label ?? "" })}
                </h1>
              </div>
            </div>
            <button
              type="button"
              onClick={toggleLang}
              aria-label={tGuest(lang, "lang.a11y")}
              className="shrink-0 h-8 px-2.5 rounded-lg border border-[#E2E8F0] bg-[#F1F5F9] text-[#0F172A] text-[12px] font-bold"
            >
              {tGuest(lang, "lang.toggle")}
            </button>
          </div>
          <p className="text-[11px] font-medium text-[#64748B] mt-2">
            {step === "select_room"
              ? tGuest(lang, "sc.eyebrowSelect")
              : step === "fork_booking"
                ? tGuest(lang, "sc.eyebrowBooking")
                : checkinMode === "booking"
                  ? tGuest(lang, "sc.eyebrowModeBooking")
                  : tGuest(lang, "sc.eyebrowModeWalkin")}
          </p>
        </header>

        {/* Body */}
        <div className="flex-1 px-4 py-4">
          {step === "select_room" ? (
            <div>
              <p className="text-[13px] text-[#64748B] mb-3.5">
                {tGuest(lang, "sc.pickRoomSub")}
              </p>
              {hotel.rooms.length === 0 ? (
                <div className="bg-white border border-[#E2E8F0] rounded-2xl p-6 text-center shadow-sm">
                  <p className="text-[15px] font-bold text-[#0F172A] mb-1.5">
                    {tGuest(lang, "sc.noRoomsTitle")}
                  </p>
                  <p className="text-[13px] text-[#64748B] mb-4">
                    {tGuest(lang, "sc.noRoomsBody")}
                  </p>
                  {hotel.reception_phone ? (
                    <a
                      href={`tel:${hotel.reception_phone}`}
                      className="inline-flex items-center justify-center px-5 h-10 rounded-xl bg-[#007BFF] text-white text-[13px] font-bold"
                    >
                      {tGuest(lang, "room.callReception")}
                    </a>
                  ) : null}
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-2.5">
                  {hotel.rooms.map((room) => (
                    <button
                      key={room.id}
                      type="button"
                      onClick={() => handleSelectRoom(room)}
                      className="text-left bg-white border border-[#E2E8F0] rounded-2xl p-4 shadow-sm hover:border-[#007BFF] hover:bg-[#F8FAFC] transition-colors flex flex-col justify-between min-h-[84px]"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span className="font-mono-tabular text-[19px] font-extrabold text-[#0F172A]">
                          {room.label}
                        </span>
                        {room.has_confirmed_booking ? (
                          <span className="text-[10px] font-bold bg-[#F3E8FF] text-[#7E22CE] rounded-full px-2 py-0.5">
                            {tGuest(lang, "sc.bookedBadge")}
                          </span>
                        ) : (
                          <span className="text-[10px] font-bold bg-[#DCFCE7] text-[#15803D] rounded-full px-2 py-0.5">
                            Vacant
                          </span>
                        )}
                      </div>
                      <span className="text-[11px] font-medium text-[#64748B] mt-2">
                        {room.tier} · {room.status}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          ) : null}

          {step === "fork_booking" && selectedRoom?.booking_preview ? (
            <div className="space-y-3">
              <button
                type="button"
                onClick={() => setStep("select_room")}
                className="inline-flex items-center px-3 py-1.5 rounded-lg bg-white border border-[#E2E8F0] text-[12px] font-bold text-[#334155] mb-1"
              >
                {tGuest(lang, "sc.changeRoom")}
              </button>

              <p className="text-[13px] text-[#64748B]">
                {tGuest(lang, "sc.forkSub")}
              </p>

              <button
                type="button"
                onClick={handleChooseBookingMode}
                className="w-full text-left border-2 border-[#007BFF] bg-white rounded-2xl p-4 shadow-sm hover:bg-[#F0F9FF]"
              >
                <span className="inline-block px-2 py-0.5 rounded-full bg-[#DCFCE7] text-[#15803D] text-[10px] font-bold mb-1.5">
                  {tGuest(lang, "sc.viaBookingTag")}
                </span>
                <p className="text-[16px] font-extrabold text-[#0F172A]">
                  {tGuest(lang, "sc.viaBookingTitle")}
                </p>
                <p className="text-[12px] font-medium text-[#64748B] mt-1">
                  {selectedRoom.booking_preview.guest_name} · {selectedRoom.booking_preview.masked_phone}
                </p>
                <p className="text-[11px] text-[#64748B] mt-1.5">
                  {tGuest(lang, "sc.viaBookingHint")}
                </p>
              </button>

              <button
                type="button"
                onClick={handleChooseWalkInMode}
                className="w-full text-left border border-[#E2E8F0] bg-white rounded-2xl p-4 shadow-sm hover:border-[#007BFF]"
              >
                <span className="inline-block px-2 py-0.5 rounded-full bg-[#F1F5F9] text-[#334155] text-[10px] font-bold mb-1.5">
                  {tGuest(lang, "sc.walkinTag")}
                </span>
                <p className="text-[16px] font-extrabold text-[#0F172A]">
                  {tGuest(lang, "sc.walkinTitle")}
                </p>
                <p className="text-[12px] text-[#64748B] mt-1">
                  {tGuest(lang, "sc.walkinHint")}
                </p>
              </button>
            </div>
          ) : null}

          {step === "form" && selectedRoom ? (
            <form onSubmit={handleSubmit} noValidate className="bg-white border border-[#E2E8F0] rounded-2xl p-4 shadow-sm space-y-4">
              <div className="flex items-center justify-between border-b border-[#E2E8F0] pb-3">
                <button
                  type="button"
                  onClick={() => setStep("select_room")}
                  className="text-[12px] font-bold text-[#007BFF]"
                >
                  ← Room {selectedRoom.label}
                </button>
                <span className="px-2.5 py-0.5 rounded-full bg-[#E0F2FE] text-[#007BFF] text-[11px] font-bold">
                  {checkinMode === "booking" ? "Via Booking" : "Walk-in"}
                </span>
              </div>

              <div ref={(el) => { fieldRefs.current.guestName = el; }}>
                <FieldLabel label={tGuest(lang, "sc.fullName")} error={fieldErrors.guestName}>
                  <input
                    value={guestName}
                    onChange={(e) => {
                      setGuestName(e.target.value);
                      clearFieldError("guestName");
                    }}
                    placeholder="As per Government ID"
                    className={inputClassName(Boolean(fieldErrors.guestName))}
                  />
                </FieldLabel>
              </div>

              <div ref={(el) => { fieldRefs.current.fatherName = el; }}>
                <FieldLabel label={tGuest(lang, "sc.fatherName")} error={fieldErrors.fatherName}>
                  <input
                    value={fatherName}
                    onChange={(e) => {
                      setFatherName(e.target.value);
                      clearFieldError("fatherName");
                    }}
                    placeholder="Full name"
                    className={inputClassName(Boolean(fieldErrors.fatherName))}
                  />
                </FieldLabel>
              </div>

              <div ref={(el) => { fieldRefs.current.guestPhone = el; }}>
                <FieldLabel label={tGuest(lang, "sc.phone")} error={fieldErrors.guestPhone}>
                  <input
                    value={guestPhone}
                    onChange={(e) => {
                      setGuestPhone(e.target.value.replace(/[^\d+]/g, ""));
                      clearFieldError("guestPhone");
                    }}
                    placeholder="98XXXXXXXX"
                    inputMode="tel"
                    className={`${inputClassName(Boolean(fieldErrors.guestPhone))} font-mono-tabular`}
                  />
                </FieldLabel>
              </div>

              <div ref={(el) => { fieldRefs.current.nationality = el; }}>
                <FieldLabel label={tGuest(lang, "sc.nationality")} error={fieldErrors.nationality}>
                  <input
                    value={nationality}
                    onChange={(e) => {
                      setNationality(e.target.value);
                      clearFieldError("nationality");
                    }}
                    placeholder="Indian"
                    className={inputClassName(Boolean(fieldErrors.nationality))}
                  />
                </FieldLabel>
              </div>

              <div
                ref={(el) => { fieldRefs.current.guestDemographics = el; }}
                className={`border rounded-xl p-3.5 ${
                  fieldErrors.guestDemographics
                    ? "border-[#DC2626] border-2 bg-[#FEF2F2]"
                    : "border-[#E2E8F0] bg-[#F8FAFC]"
                }`}
              >
                <div className="flex items-center justify-between mb-2.5">
                  <span
                    className={`text-[12px] font-bold ${
                      fieldErrors.guestDemographics ? "text-[#DC2626]" : "text-[#334155]"
                    }`}
                  >
                    {tGuest(lang, "sc.guestCountTitle")}
                  </span>
                  <span
                    className={`px-2.5 py-0.5 rounded-full font-mono-tabular text-[11px] font-bold text-white ${
                      fieldErrors.guestDemographics ? "bg-[#DC2626]" : "bg-[#007BFF]"
                    }`}
                  >
                    {tGuest(lang, "sc.totalGuests", { count: totalGuests })}
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-2.5">
                  {(
                    [
                      { label: tGuest(lang, "sc.men"), val: menCount, set: setMenCount },
                      { label: tGuest(lang, "sc.women"), val: womenCount, set: setWomenCount },
                      { label: tGuest(lang, "sc.boys"), val: boysCount, set: setBoysCount },
                      { label: tGuest(lang, "sc.girls"), val: girlsCount, set: setGirlsCount },
                    ] as const
                  ).map((item) => (
                    <div key={item.label}>
                      <span className="block text-[11px] font-semibold text-[#64748B] mb-1">
                        {item.label}
                      </span>
                      <div className="flex items-center border border-[#E2E8F0] rounded-lg bg-white h-10 overflow-hidden">
                        <button
                          type="button"
                          onClick={() => {
                            item.set((c) => Math.max(0, c - 1));
                            clearFieldError("guestDemographics");
                          }}
                          className="w-9 h-full bg-[#F1F5F9] text-[#0F172A] text-[15px] font-bold hover:bg-[#E2E8F0]"
                        >
                          −
                        </button>
                        <span className="flex-1 text-center font-mono-tabular text-[13px] font-bold text-[#0F172A]">
                          {item.val}
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            item.set((c) => Math.min(20, c + 1));
                            clearFieldError("guestDemographics");
                          }}
                          className="w-9 h-full bg-[#F1F5F9] text-[#0F172A] text-[15px] font-bold hover:bg-[#E2E8F0]"
                        >
                          +
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
                {fieldErrors.guestDemographics ? (
                  <p className="mt-1.5 text-[11px] font-semibold text-[#DC2626]">
                    {fieldErrors.guestDemographics}
                  </p>
                ) : null}
              </div>

              <div ref={(el) => { fieldRefs.current.guestAddress = el; }}>
                <FieldLabel label={tGuest(lang, "sc.address")} error={fieldErrors.guestAddress}>
                  <textarea
                    value={guestAddress}
                    onChange={(e) => {
                      setGuestAddress(e.target.value);
                      clearFieldError("guestAddress");
                    }}
                    placeholder="House/Street, City, State, PIN"
                    rows={2}
                    className={`${inputClassName(Boolean(fieldErrors.guestAddress))} h-auto py-2.5`}
                  />
                </FieldLabel>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div ref={(el) => { fieldRefs.current.checkinDatetimeLocal = el; }}>
                  <span
                    className={`block text-[12px] font-bold mb-1 ${
                      fieldErrors.checkinDatetimeLocal ? "text-[#DC2626]" : "text-[#334155]"
                    }`}
                  >
                    {tGuest(lang, "sc.checkinDt")}
                  </span>
                  <button
                    type="button"
                    onClick={() => setDtPickerTarget("checkin")}
                    className={`w-full h-11 px-3 rounded-xl border flex items-center justify-between font-mono-tabular text-[12px] font-semibold ${
                      fieldErrors.checkinDatetimeLocal
                        ? "border-[#DC2626] border-2 bg-[#FEF2F2] text-[#DC2626]"
                        : "border-[#E2E8F0] bg-[#F1F5F9] text-[#0F172A]"
                    }`}
                  >
                    <span>{checkinLocal.replace("T", " · ")}</span>
                    <span className="text-[10px] font-bold text-[#007BFF]">Change</span>
                  </button>
                  {fieldErrors.checkinDatetimeLocal ? (
                    <span className="block mt-1 text-[11px] font-semibold text-[#DC2626]">
                      {fieldErrors.checkinDatetimeLocal}
                    </span>
                  ) : null}
                </div>
                <div ref={(el) => { fieldRefs.current.checkoutDatetimeLocal = el; }}>
                  <span
                    className={`block text-[12px] font-bold mb-1 ${
                      fieldErrors.checkoutDatetimeLocal ? "text-[#DC2626]" : "text-[#334155]"
                    }`}
                  >
                    {tGuest(lang, "sc.checkoutDt")}
                  </span>
                  <button
                    type="button"
                    onClick={() => setDtPickerTarget("checkout")}
                    className={`w-full h-11 px-3 rounded-xl border flex items-center justify-between font-mono-tabular text-[12px] font-semibold ${
                      fieldErrors.checkoutDatetimeLocal
                        ? "border-[#DC2626] border-2 bg-[#FEF2F2] text-[#DC2626]"
                        : "border-[#E2E8F0] bg-[#F1F5F9] text-[#0F172A]"
                    }`}
                  >
                    <span>{checkoutLocal.replace("T", " · ")}</span>
                    <span className="text-[10px] font-bold text-[#007BFF]">Change</span>
                  </button>
                  {fieldErrors.checkoutDatetimeLocal ? (
                    <span className="block mt-1 text-[11px] font-semibold text-[#DC2626]">
                      {fieldErrors.checkoutDatetimeLocal}
                    </span>
                  ) : null}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div ref={(el) => { fieldRefs.current.comingFrom = el; }}>
                  <FieldLabel label={tGuest(lang, "sc.comingFrom")} error={fieldErrors.comingFrom}>
                    <input
                      value={comingFrom}
                      onChange={(e) => {
                        setComingFrom(e.target.value);
                        clearFieldError("comingFrom");
                      }}
                      placeholder="City / Town"
                      className={inputClassName(Boolean(fieldErrors.comingFrom))}
                    />
                  </FieldLabel>
                </div>
                <div ref={(el) => { fieldRefs.current.goingTo = el; }}>
                  <FieldLabel label={tGuest(lang, "sc.goingTo")} error={fieldErrors.goingTo}>
                    <input
                      value={goingTo}
                      onChange={(e) => {
                        setGoingTo(e.target.value);
                        clearFieldError("goingTo");
                      }}
                      placeholder="Next destination"
                      className={inputClassName(Boolean(fieldErrors.goingTo))}
                    />
                  </FieldLabel>
                </div>
              </div>

              <div ref={(el) => { fieldRefs.current.vehicleNumber = el; }}>
                <div className="flex items-center justify-between mb-1.5">
                  <label
                    className={`text-[12px] font-bold ${
                      fieldErrors.vehicleNumber ? "text-[#DC2626]" : "text-[#334155]"
                    }`}
                  >
                    {noVehicle ? tGuest(lang, "sc.vehicleExempt") : tGuest(lang, "sc.vehicle")}
                  </label>
                  <label className="flex items-center gap-1.5 text-[12px] font-semibold text-[#0F172A] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={noVehicle}
                      onChange={(e) => {
                        setNoVehicle(e.target.checked);
                        if (e.target.checked) setVehicleNumber("");
                        clearFieldError("vehicleNumber");
                      }}
                      className="accent-[#007BFF] w-4 h-4 rounded"
                    />
                    {tGuest(lang, "sc.noVehicle")}
                  </label>
                </div>
                <input
                  value={vehicleNumber}
                  disabled={noVehicle}
                  onChange={(e) => {
                    setVehicleNumber(e.target.value.toUpperCase());
                    clearFieldError("vehicleNumber");
                  }}
                  placeholder={noVehicle ? "No private vehicle" : "UK07AB1234"}
                  className={`${inputClassName(Boolean(fieldErrors.vehicleNumber))} font-mono-tabular ${noVehicle ? "bg-[#F8FAFC] text-[#94A3B8]" : ""}`}
                />
                {fieldErrors.vehicleNumber ? (
                  <p className="mt-1 text-[11px] font-semibold text-[#DC2626]">
                    {fieldErrors.vehicleNumber}
                  </p>
                ) : null}
              </div>

              <div>
                <label className="block text-[12px] font-bold text-[#334155] mb-1.5">
                  {tGuest(lang, "sc.idType")}
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {ID_TYPE_OPTIONS.map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => {
                        setIdType(opt.value);
                        if (!isIdBackRequired(opt.value)) {
                          clearFieldError("idBackPath");
                        }
                      }}
                      className={`px-3 py-2 rounded-full text-[11px] font-bold border transition-colors ${
                        idType === opt.value
                          ? "bg-[#007BFF] text-white border-[#007BFF]"
                          : "bg-[#F1F5F9] text-[#334155] border-[#E2E8F0]"
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div ref={(el) => { fieldRefs.current.idFrontPath = el; }}>
                  <UploadBox
                    label={tGuest(lang, "sc.idFront")}
                    uploadingLabel={tGuest(lang, "sc.uploading")}
                    tapCameraLabel={tGuest(lang, "sc.tapCamera")}
                    uploadedLabel={tGuest(lang, "sc.uploaded")}
                    chooseLabel={tGuest(lang, "sc.choosePhoto")}
                    uploading={uploadingFront}
                    previewUrl={idFrontPreview}
                    uploaded={Boolean(idFrontPath)}
                    hasError={Boolean(fieldErrors.idFrontPath)}
                    onOpenPicker={() => setPhotoPromptKind("id-front")}
                  />
                  {fieldErrors.idFrontPath ? (
                    <p className="mt-1 text-[11px] font-semibold text-[#DC2626]">
                      {fieldErrors.idFrontPath}
                    </p>
                  ) : null}
                </div>
                <div ref={(el) => { fieldRefs.current.idBackPath = el; }}>
                  <UploadBox
                    label={
                      isIdBackRequired(idType)
                        ? tGuest(lang, "sc.idBackReq")
                        : tGuest(lang, "sc.idBackOpt")
                    }
                    uploadingLabel={tGuest(lang, "sc.uploading")}
                    tapCameraLabel={tGuest(lang, "sc.tapCamera")}
                    uploadedLabel={tGuest(lang, "sc.uploaded")}
                    chooseLabel={tGuest(lang, "sc.choosePhoto")}
                    uploading={uploadingBack}
                    previewUrl={idBackPreview}
                    uploaded={Boolean(idBackPath)}
                    hasError={Boolean(fieldErrors.idBackPath)}
                    onOpenPicker={() => setPhotoPromptKind("id-back")}
                  />
                  {fieldErrors.idBackPath ? (
                    <p className="mt-1 text-[11px] font-semibold text-[#DC2626]">
                      {fieldErrors.idBackPath}
                    </p>
                  ) : null}
                </div>
              </div>

              <div ref={(el) => { fieldRefs.current.signature = el; }}>
                <SignaturePad
                  ref={sigRef}
                  onChangeStroke={(has) => {
                    setHasSignatureStroke(has);
                    if (has) clearFieldError("signature");
                  }}
                  label={tGuest(lang, "sc.signatureLabel")}
                  clearLabel={tGuest(lang, "sc.signatureClear")}
                  hint={tGuest(lang, "sc.signatureHint")}
                  hasError={Boolean(fieldErrors.signature)}
                  errorText={fieldErrors.signature}
                />
              </div>

              {coGuests.length > 0 ? (
                <div className="space-y-3 pt-1">
                  {coGuests.map((g, idx) => {
                    const num = idx + 2;
                    return (
                      <div
                        key={g.localId}
                        className="border border-[#E2E8F0] rounded-2xl bg-[#F8FAFC] p-3.5 space-y-3"
                      >
                        <div className="flex items-center justify-between border-b border-[#E2E8F0] pb-2">
                          <span className="text-[12px] font-bold text-[#0F172A]">
                            {tGuest(lang, "sc.coGuestTitle", { num })}
                          </span>
                          <button
                            type="button"
                            onClick={() => handleRemoveCoGuest(g.localId)}
                            className="text-[11px] font-bold text-[#DC2626]"
                          >
                            {tGuest(lang, "sc.removeGuest")}
                          </button>
                        </div>

                        <FieldLabel label={tGuest(lang, "sc.fullName")}>
                          <input
                            type="text"
                            value={g.fullName}
                            onChange={(e) =>
                              updateCoGuest(g.localId, { fullName: e.target.value, error: null })
                            }
                            placeholder="Full Name"
                            className={inputClassName(false)}
                          />
                        </FieldLabel>

                        <div>
                          <span className="block text-[12px] font-bold mb-1.5 text-[#334155]">
                            {tGuest(lang, "sc.idType")}
                          </span>
                          <div className="flex flex-wrap gap-1.5">
                            {ID_TYPE_OPTIONS.map((opt) => (
                              <button
                                key={opt.value}
                                type="button"
                                onClick={() =>
                                  updateCoGuest(g.localId, { idType: opt.value, error: null })
                                }
                                className={`px-3 py-1.5 rounded-full border text-[11px] font-bold ${
                                  g.idType === opt.value
                                    ? "bg-[#007BFF] text-white border-[#007BFF]"
                                    : "bg-white text-[#334155] border-[#E2E8F0]"
                                }`}
                              >
                                {opt.label}
                              </button>
                            ))}
                          </div>
                        </div>

                        <div className="grid grid-cols-2 gap-2.5">
                          <UploadBox
                            label={tGuest(lang, "sc.idFront")}
                            uploadingLabel={tGuest(lang, "sc.uploading")}
                            tapCameraLabel={tGuest(lang, "sc.tapCamera")}
                            uploadedLabel={tGuest(lang, "sc.uploaded")}
                            chooseLabel={tGuest(lang, "sc.choosePhoto")}
                            uploading={g.uploadingFront}
                            previewUrl={g.idFrontPreview}
                            uploaded={Boolean(g.idFrontPath)}
                            onOpenPicker={() =>
                              setCoPhotoPrompt({ localId: g.localId, kind: "id-front" })
                            }
                          />
                          <UploadBox
                            label={
                              isIdBackRequired(g.idType)
                                ? tGuest(lang, "sc.idBackReq")
                                : tGuest(lang, "sc.idBackOpt")
                            }
                            uploadingLabel={tGuest(lang, "sc.uploading")}
                            tapCameraLabel={tGuest(lang, "sc.tapCamera")}
                            uploadedLabel={tGuest(lang, "sc.uploaded")}
                            chooseLabel={tGuest(lang, "sc.choosePhoto")}
                            uploading={g.uploadingBack}
                            previewUrl={g.idBackPreview}
                            uploaded={Boolean(g.idBackPath)}
                            onOpenPicker={() =>
                              setCoPhotoPrompt({ localId: g.localId, kind: "id-back" })
                            }
                          />
                        </div>

                        <SignaturePad
                          ref={(el) => {
                            coSigRefs.current[g.localId] = el;
                          }}
                          onChangeStroke={(has) =>
                            updateCoGuest(g.localId, {
                              hasSignatureStroke: has,
                              ...(has ? { error: null } : {}),
                            })
                          }
                          label={tGuest(lang, "sc.signatureLabel")}
                          clearLabel={tGuest(lang, "sc.signatureClear")}
                          hint={tGuest(lang, "sc.signatureHint")}
                        />

                        {g.error ? (
                          <p className="text-[11px] font-semibold text-[#DC2626]">{g.error}</p>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              ) : null}

              <div className="border-t border-[#E2E8F0] pt-3 space-y-2">
                <p className="text-[11px] text-[#64748B]">
                  {tGuest(lang, "sc.coGuestHint")}
                </p>
                <button
                  type="button"
                  onClick={handleAddCoGuest}
                  className="w-full h-11 rounded-xl border border-[#007BFF] bg-[#E0F2FE] text-[#007BFF] text-[13px] font-bold hover:bg-[#BAE6FD]"
                >
                  {tGuest(lang, "sc.addAnotherGuest")}
                </button>
              </div>

              {serverError ? (
                <div className="border border-[#FCA5A5] bg-[#FEF2F2] rounded-xl px-3.5 py-2.5">
                  <p className="text-[12px] font-semibold text-[#991B1B]">{serverError}</p>
                </div>
              ) : null}

              <button
                type="submit"
                disabled={
                  submitting ||
                  uploadingFront ||
                  uploadingBack ||
                  coGuests.some((g) => g.uploadingFront || g.uploadingBack)
                }
                className="w-full h-13 rounded-xl bg-[#007BFF] text-white text-[14px] font-bold disabled:opacity-50"
              >
                {submitting ? tGuest(lang, "sc.submittingBtn") : tGuest(lang, "sc.submitBtn")}
              </button>
            </form>
          ) : null}
        </div>
      </div>

      <GuestDateTimePickerModal
        open={dtPickerTarget !== null}
        title={
          dtPickerTarget === "checkout"
            ? tGuest(lang, "sc.checkoutDt").replace(/\s*\*$/, "")
            : tGuest(lang, "sc.checkinDt").replace(/\s*\*$/, "")
        }
        value={dtPickerTarget === "checkout" ? checkoutLocal : checkinLocal}
        minDate={dtPickerTarget === "checkout" ? checkinLocal.slice(0, 10) : undefined}
        lang={lang}
        onSelect={(nextVal) => {
          if (dtPickerTarget === "checkin") {
            setCheckinLocal(nextVal);
            clearFieldError("checkinDatetimeLocal");
          } else {
            setCheckoutLocal(nextVal);
            clearFieldError("checkoutDatetimeLocal");
          }
        }}
        onClose={() => setDtPickerTarget(null)}
      />

      <GuestPhotoSourceModal
        open={photoPromptKind !== null || coPhotoPrompt !== null}
        title={
          (coPhotoPrompt?.kind ?? photoPromptKind) === "id-back"
            ? tGuest(lang, "photo.titleBack")
            : tGuest(lang, "photo.titleFront")
        }
        lang={lang}
        onFileSelected={(file) => {
          if (coPhotoPrompt) {
            void handlePickCoGuestIdFile(coPhotoPrompt.localId, coPhotoPrompt.kind, file);
          } else if (photoPromptKind) {
            void handlePickIdFile(photoPromptKind, file);
          }
        }}
        onClose={() => {
          setPhotoPromptKind(null);
          setCoPhotoPrompt(null);
        }}
      />
    </main>
  );
}

function inputClassName(hasError: boolean): string {
  return `w-full h-11 px-3 rounded-xl border text-[14px] text-[#0F172A] placeholder:text-[#94A3B8] focus:outline-none ${
    hasError
      ? "border-[#DC2626] border-2 bg-[#FEF2F2] focus:border-[#FCA5A5] focus:ring-2 focus:ring-[#FCA5A5]/25"
      : "border-[#E2E8F0] bg-[#F1F5F9] focus:bg-white focus:border-[#93C5FD] focus:ring-2 focus:ring-[#93C5FD]/25"
  }`;
}

function FieldLabel({
  label,
  error,
  children,
}: {
  label: string;
  error?: string;
  children: React.ReactNode;
}) {
  return (
    <label className="block">
      <span
        className={`block text-[12px] font-bold mb-1 ${
          error ? "text-[#DC2626]" : "text-[#334155]"
        }`}
      >
        {label}
      </span>
      {children}
      {error ? (
        <span className="block mt-1 text-[11px] font-semibold text-[#DC2626]">
          {error}
        </span>
      ) : null}
    </label>
  );
}

function UploadBox({
  label,
  uploadingLabel,
  tapCameraLabel,
  uploadedLabel,
  chooseLabel,
  uploading,
  previewUrl,
  uploaded,
  hasError = false,
  onOpenPicker,
}: {
  label: string;
  uploadingLabel: string;
  tapCameraLabel: string;
  uploadedLabel: string;
  chooseLabel: string;
  uploading: boolean;
  previewUrl: string | null;
  uploaded: boolean;
  hasError?: boolean;
  onOpenPicker: () => void;
}) {
  return (
    <button
      type="button"
      disabled={uploading}
      onClick={onOpenPicker}
      className={`block w-full text-left border rounded-xl p-2.5 cursor-pointer disabled:opacity-60 ${
        hasError
          ? "border-[#DC2626] border-2 bg-[#FEF2F2]"
          : "border-[#E2E8F0] bg-[#F8FAFC] hover:border-[#007BFF]"
      }`}
    >
      <span
        className={`block text-[11px] font-bold mb-1.5 ${
          hasError ? "text-[#DC2626]" : "text-[#0F172A]"
        }`}
      >
        {label}
      </span>
      {previewUrl ? (
        previewUrl.startsWith("pdf:") || isPdfFileName(previewUrl) ? (
          <div className="w-full h-20 rounded-lg border border-[#86EFAC] bg-[#F0FDF4] flex flex-col items-center justify-center mb-1.5 px-2">
            <span className="text-[11px] font-extrabold text-[#15803D] tracking-wide">
              PDF
            </span>
            <span className="text-[10px] font-medium text-[#166534] truncate max-w-full">
              {previewUrl.startsWith("pdf:") ? previewUrl.slice(4) : "Document"}
            </span>
          </div>
        ) : (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={previewUrl}
            alt={label}
            className="w-full h-20 object-cover rounded-lg border border-[#E2E8F0] mb-1.5"
          />
        )
      ) : (
        <div className="w-full h-20 rounded-lg border border-dashed border-[#CBD5E1] flex items-center justify-center mb-1.5 bg-white">
          <span className="text-[11px] font-medium text-[#64748B]">
            {uploading ? uploadingLabel : tapCameraLabel}
          </span>
        </div>
      )}
      <span className={`text-[11px] font-bold ${uploaded ? "text-[#15803D]" : "text-[#007BFF]"}`}>
        {uploading ? uploadingLabel : uploaded ? uploadedLabel : chooseLabel}
      </span>
    </button>
  );
}
