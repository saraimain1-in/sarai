"use client";

import { useEffect, useRef, useState } from "react";
import {
  ID_TYPE_OPTIONS,
  compressImageFileToJpeg,
  getDefaultCheckinWindow,
  isIdBackRequired,
  validateSelfCheckinDraft,
  type CheckinRoomOptionDto,
  type HotelCheckinQrDto,
  type KycIdType,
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
import { SignaturePad, type SignaturePadHandle } from "./SignaturePad";

type CheckinStep = "select_room" | "fork_booking" | "form" | "waiting" | "rejected";

interface GuestSelfCheckinShellProps {
  hotel: HotelCheckinQrDto;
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

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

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
    setError(null);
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
    setError(null);
    setStep("form");
  };

  const handleChooseWalkInMode = () => {
    setCheckinMode("walk_in");
    setBookingId(null);
    setGuestName("");
    setGuestPhone("");
    setError(null);
    setStep("form");
  };

  const uploadKycBlob = async (
    kind: "id-front" | "id-back" | "signature",
    blob: Blob,
    filename: string,
  ): Promise<string> => {
    const fd = new FormData();
    fd.append("hotel_code", hotel.checkin_short_code);
    fd.append("submission_id", submissionId);
    fd.append("kind", kind);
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
    setError(null);
    if (kind === "id-front") setUploadingFront(true);
    else setUploadingBack(true);

    try {
      const compressed = await compressImageFileToJpeg(file, 1200, 0.72);
      const previewUrl = URL.createObjectURL(compressed);
      const path = await uploadKycBlob(kind, compressed, `${kind}.jpg`);
      if (kind === "id-front") {
        setIdFrontPath(path);
        setIdFrontPreview(previewUrl);
      } else {
        setIdBackPath(path);
        setIdBackPreview(previewUrl);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not upload ID photo.");
    } finally {
      if (kind === "id-front") setUploadingFront(false);
      else setUploadingBack(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedRoom) return;
    setError(null);

    const validation = validateSelfCheckinDraft({
      roomId: selectedRoom.id,
      checkinMode,
      guestName,
      fatherName,
      nationality,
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
    });

    if (!validation.ok || !validation.normalizedPhoneE164 || !validation.checkinIso || !validation.checkoutIso) {
      setError(validation.error ?? "Please complete all required fields.");
      return;
    }

    setSubmitting(true);
    try {
      const sigBlob = await sigRef.current?.exportPngBlob();
      if (!sigBlob) {
        throw new Error("Please sign inside the signature box.");
      }
      const signaturePath = await uploadKycBlob("signature", sigBlob, "signature.png");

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
      setError(err instanceof Error ? err.message : "Could not submit check-in.");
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

        if (data.status === "approved" && data.room_short_code) {
          const normalized = normalizeGuestPhoneClient(guestPhone);
          if (normalized && data.room_qr_session_version) {
            writeCachedGuestSession(data.room_short_code, {
              qrSessionVersion: data.room_qr_session_version,
              guestName: guestName.trim(),
              guestPhoneE164: normalized,
              marketingOptIn: false,
              trackedOrderIds: [],
            });
          }
          window.location.replace(`/c/${encodeURIComponent(data.room_short_code)}`);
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
      <main className="min-h-screen bg-[#0A0A0A] text-white flex items-center justify-center p-5">
        <section className="w-full max-w-[420px] bg-[#121214] border border-[#222226] p-7">
          <p className="font-mono-tabular text-[10px] font-bold uppercase tracking-[0.16em] text-[#D97706] mb-3">
            {tGuest(lang, "sc.waitingEyebrow")}
          </p>
          <h1 className="text-[26px] font-extrabold tracking-[-0.025em] leading-[1.15] mb-3">
            {tGuest(lang, "sc.waitingTitle", { room: selectedRoom?.label ?? "" })}
          </h1>
          <p className="text-[14px] leading-[1.55] text-[#A1A1AA] mb-5">
            {statusMsg ?? "Front Desk is reviewing your ID & register details."} This page will automatically open your room menu &amp; Wi-Fi the moment reception approves.
          </p>
          <div className="border border-[#222226] bg-[#0A0A0A] p-4 mb-5">
            <p className="font-mono-tabular text-[11px] font-bold text-[#10B981]">
              {tGuest(lang, "sc.waitingPoll")}
            </p>
          </div>
          {hotel.reception_phone ? (
            <a
              href={`tel:${hotel.reception_phone}`}
              className="inline-flex items-center justify-center w-full h-11 border border-white text-white font-mono-tabular text-[11px] font-bold uppercase tracking-[0.12em]"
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
      <main className="min-h-screen bg-[#0A0A0A] text-white flex items-center justify-center p-5">
        <section className="w-full max-w-[420px] bg-[#121214] border border-[#DC2626] p-7">
          <p className="font-mono-tabular text-[10px] font-bold uppercase tracking-[0.16em] text-[#DC2626] mb-3">
            {tGuest(lang, "sc.rejectedEyebrow")}
          </p>
          <h1 className="text-[24px] font-extrabold tracking-[-0.025em] leading-[1.15] mb-3">
            {tGuest(lang, "sc.rejectedTitle")}
          </h1>
          <p className="text-[14px] leading-[1.55] text-[#E4E4E7] mb-5">
            {rejectionReason || "Reception asked you to check your details or speak at the front desk."}
          </p>
          <button
            type="button"
            onClick={() => {
              setRequestId(null);
              setError(null);
              setStep("form");
            }}
            className="w-full h-12 bg-white text-[#0A0A0A] font-mono-tabular text-[11px] font-bold uppercase tracking-[0.12em] mb-3"
          >
            {tGuest(lang, "sc.resubmitBtn")}
          </button>
          {hotel.reception_phone ? (
            <a
              href={`tel:${hotel.reception_phone}`}
              className="inline-flex items-center justify-center w-full h-11 border border-[#3F3F46] text-white font-mono-tabular text-[11px] font-bold uppercase tracking-[0.12em]"
            >
              {tGuest(lang, "room.callReception")}
            </a>
          ) : null}
        </section>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-[#0A0A0A] flex justify-center">
      <div className="w-full max-w-[440px] min-h-screen flex flex-col bg-white text-[#0D0D0D]">
        {/* Dark Stage Header */}
        <header className="bg-[#0A0A0A] text-white px-5 pt-6 pb-5 border-b border-[#222226]">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0 flex items-center gap-2.5">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="/sarai-logo.png"
                alt="Sarai Desk"
                className="w-7 h-7 shrink-0"
              />
              <div className="min-w-0">
                <p className="font-mono-tabular text-[10px] font-bold uppercase tracking-[0.16em] text-[#A1A1AA] mb-1.5">
                  {hotel.hotel_name.toUpperCase()} · {hotel.city.toUpperCase()}
                </p>
                <h1 className="text-[24px] font-extrabold tracking-[-0.025em] leading-[1.15]">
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
              className="shrink-0 px-2.5 py-1.5 border border-[#3F3F46] bg-[#18181B] text-white font-mono-tabular text-[10px] font-bold"
            >
              {tGuest(lang, "lang.toggle")}
            </button>
          </div>
          <p className="font-mono-tabular text-[10px] tracking-[0.12em] uppercase text-[#71717A] mt-2">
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
        <div className="flex-1 px-5 py-5">
          {error ? (
            <div className="border border-[#DC2626] bg-[#FEF2F2] px-3.5 py-2.5 mb-4">
              <p className="text-[12px] font-semibold text-[#991B1B]">{error}</p>
            </div>
          ) : null}

          {step === "select_room" ? (
            <div>
              <p className="text-[13px] text-[#52525B] mb-4">
                {tGuest(lang, "sc.pickRoomSub")}
              </p>
              {hotel.rooms.length === 0 ? (
                <div className="border border-[#EBEBEB] p-5 text-center">
                  <p className="text-[14px] font-bold text-[#0D0D0D] mb-2">
                    {tGuest(lang, "sc.noRoomsTitle")}
                  </p>
                  <p className="text-[13px] text-[#52525B] mb-4">
                    {tGuest(lang, "sc.noRoomsBody")}
                  </p>
                  {hotel.reception_phone ? (
                    <a
                      href={`tel:${hotel.reception_phone}`}
                      className="inline-flex items-center justify-center px-5 h-10 bg-[#0A0A0A] text-white font-mono-tabular text-[11px] font-bold uppercase tracking-[0.1em]"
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
                      className="text-left border border-[#0A0A0A] p-3.5 hover:bg-[#F4F4F5] transition-colors flex flex-col justify-between min-h-[78px]"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span className="font-mono-tabular text-[18px] font-bold text-[#0A0A0A]">
                          {room.label}
                        </span>
                        {room.has_confirmed_booking ? (
                          <span className="font-mono-tabular text-[9px] font-bold uppercase tracking-[0.08em] bg-[#FEF3C7] text-[#92400E] border border-[#D97706] px-1.5 py-0.5">
                            {tGuest(lang, "sc.bookedBadge")}
                          </span>
                        ) : null}
                      </div>
                      <span className="font-mono-tabular text-[10px] uppercase tracking-[0.08em] text-[#52525B] mt-2">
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
                className="font-mono-tabular text-[10px] font-bold uppercase tracking-[0.12em] text-[#52525B] mb-2"
              >
                {tGuest(lang, "sc.changeRoom")}
              </button>

              <p className="text-[13px] text-[#52525B] mb-2">
                {tGuest(lang, "sc.forkSub")}
              </p>

              <button
                type="button"
                onClick={handleChooseBookingMode}
                className="w-full text-left border-2 border-[#0A0A0A] bg-[#FAFAFA] p-4 hover:bg-[#F4F4F5]"
              >
                <p className="font-mono-tabular text-[10px] font-bold uppercase tracking-[0.14em] text-[#059669] mb-1">
                  {tGuest(lang, "sc.viaBookingTag")}
                </p>
                <p className="text-[16px] font-extrabold text-[#0A0A0A]">
                  {tGuest(lang, "sc.viaBookingTitle")}
                </p>
                <p className="font-mono-tabular text-[12px] text-[#52525B] mt-1">
                  {selectedRoom.booking_preview.guest_name} · {selectedRoom.booking_preview.masked_phone}
                </p>
                <p className="text-[11px] text-[#71717A] mt-1.5">
                  {tGuest(lang, "sc.viaBookingHint")}
                </p>
              </button>

              <button
                type="button"
                onClick={handleChooseWalkInMode}
                className="w-full text-left border border-[#D4D4D8] bg-white p-4 hover:border-[#0A0A0A]"
              >
                <p className="font-mono-tabular text-[10px] font-bold uppercase tracking-[0.14em] text-[#52525B] mb-1">
                  {tGuest(lang, "sc.walkinTag")}
                </p>
                <p className="text-[16px] font-extrabold text-[#0A0A0A]">
                  {tGuest(lang, "sc.walkinTitle")}
                </p>
                <p className="text-[12px] text-[#52525B] mt-1">
                  {tGuest(lang, "sc.walkinHint")}
                </p>
              </button>
            </div>
          ) : null}

          {step === "form" && selectedRoom ? (
            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="flex items-center justify-between border-b border-[#EBEBEB] pb-2.5">
                <button
                  type="button"
                  onClick={() => setStep("select_room")}
                  className="font-mono-tabular text-[10px] font-bold uppercase tracking-[0.12em] text-[#52525B]"
                >
                  ← ROOM {selectedRoom.label}
                </button>
                <span className="font-mono-tabular text-[10px] font-bold uppercase tracking-[0.1em] text-[#0A0A0A]">
                  {checkinMode === "booking" ? "VIA BOOKING" : "WALK-IN"}
                </span>
              </div>

              <FieldLabel label={tGuest(lang, "sc.fullName")}>
                <input
                  value={guestName}
                  onChange={(e) => setGuestName(e.target.value)}
                  placeholder="As per Government ID"
                  className={inputClass}
                  required
                />
              </FieldLabel>

              <FieldLabel label={tGuest(lang, "sc.fatherName")}>
                <input
                  value={fatherName}
                  onChange={(e) => setFatherName(e.target.value)}
                  placeholder="Full name"
                  className={inputClass}
                  required
                />
              </FieldLabel>

              <FieldLabel label={tGuest(lang, "sc.phone")}>
                <input
                  value={guestPhone}
                  onChange={(e) => setGuestPhone(e.target.value.replace(/[^\d+]/g, ""))}
                  placeholder="98XXXXXXXX"
                  inputMode="tel"
                  className={`${inputClass} font-mono-tabular`}
                  required
                />
              </FieldLabel>

              <FieldLabel label={tGuest(lang, "sc.nationality")}>
                <input
                  value={nationality}
                  onChange={(e) => setNationality(e.target.value)}
                  placeholder="Indian"
                  className={inputClass}
                  required
                />
              </FieldLabel>

              <FieldLabel label={tGuest(lang, "sc.address")}>
                <textarea
                  value={guestAddress}
                  onChange={(e) => setGuestAddress(e.target.value)}
                  placeholder="House/Street, City, State, PIN"
                  rows={2}
                  className={`${inputClass} h-auto py-2.5`}
                  required
                />
              </FieldLabel>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <FieldLabel label={tGuest(lang, "sc.checkinDt")}>
                  <input
                    type="datetime-local"
                    value={checkinLocal}
                    onChange={(e) => setCheckinLocal(e.target.value)}
                    className={`${inputClass} font-mono-tabular text-[12px]`}
                    required
                  />
                </FieldLabel>
                <FieldLabel label={tGuest(lang, "sc.checkoutDt")}>
                  <input
                    type="datetime-local"
                    value={checkoutLocal}
                    onChange={(e) => setCheckoutLocal(e.target.value)}
                    className={`${inputClass} font-mono-tabular text-[12px]`}
                    required
                  />
                </FieldLabel>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <FieldLabel label={tGuest(lang, "sc.comingFrom")}>
                  <input
                    value={comingFrom}
                    onChange={(e) => setComingFrom(e.target.value)}
                    placeholder="City / Town"
                    className={inputClass}
                    required
                  />
                </FieldLabel>
                <FieldLabel label={tGuest(lang, "sc.goingTo")}>
                  <input
                    value={goingTo}
                    onChange={(e) => setGoingTo(e.target.value)}
                    placeholder="Next destination"
                    className={inputClass}
                    required
                  />
                </FieldLabel>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="font-mono-tabular text-[10px] font-bold uppercase tracking-[0.12em] text-[#52525B]">
                    {noVehicle ? tGuest(lang, "sc.vehicleExempt") : tGuest(lang, "sc.vehicle")}
                  </label>
                  <label className="flex items-center gap-1.5 text-[11px] font-semibold text-[#0D0D0D] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={noVehicle}
                      onChange={(e) => {
                        setNoVehicle(e.target.checked);
                        if (e.target.checked) setVehicleNumber("");
                      }}
                      className="accent-[#0A0A0A] w-3.5 h-3.5"
                    />
                    {tGuest(lang, "sc.noVehicle")}
                  </label>
                </div>
                <input
                  value={vehicleNumber}
                  disabled={noVehicle}
                  onChange={(e) => setVehicleNumber(e.target.value.toUpperCase())}
                  placeholder={noVehicle ? "No private vehicle" : "UK07AB1234"}
                  className={`${inputClass} font-mono-tabular ${noVehicle ? "bg-[#F4F4F5] text-[#71717A]" : ""}`}
                />
              </div>

              <div>
                <label className="block font-mono-tabular text-[10px] font-bold uppercase tracking-[0.12em] text-[#52525B] mb-1.5">
                  {tGuest(lang, "sc.idType")}
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {ID_TYPE_OPTIONS.map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => setIdType(opt.value)}
                      className={`px-2.5 py-2 font-mono-tabular text-[10px] font-bold uppercase tracking-[0.06em] border ${
                        idType === opt.value
                          ? "bg-[#0A0A0A] text-white border-[#0A0A0A]"
                          : "bg-white text-[#52525B] border-[#D4D4D8]"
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
                  uploading={uploadingFront}
                  previewUrl={idFrontPreview}
                  uploaded={Boolean(idFrontPath)}
                  onSelect={(file) => void handlePickIdFile("id-front", file)}
                />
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
                  onSelect={(file) => void handlePickIdFile("id-back", file)}
                />
              </div>

              <SignaturePad
                ref={sigRef}
                onChangeStroke={setHasSignatureStroke}
                label={tGuest(lang, "sc.signatureLabel")}
                clearLabel={tGuest(lang, "sc.signatureClear")}
                hint={tGuest(lang, "sc.signatureHint")}
              />

              <button
                type="submit"
                disabled={submitting || uploadingFront || uploadingBack}
                className="w-full h-13 bg-[#0A0A0A] text-white font-mono-tabular text-[12px] font-bold uppercase tracking-[0.14em] disabled:opacity-50"
              >
                {submitting ? tGuest(lang, "sc.submittingBtn") : tGuest(lang, "sc.submitBtn")}
              </button>
            </form>
          ) : null}
        </div>
      </div>
    </main>
  );
}

const inputClass =
  "w-full h-11 px-3 border border-[#D4D4D8] bg-white text-[14px] text-[#0D0D0D] focus:border-[#0A0A0A] focus:outline-none";

function FieldLabel({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <label className="block">
      <span className="block font-mono-tabular text-[10px] font-bold uppercase tracking-[0.12em] text-[#52525B] mb-1">
        {label}
      </span>
      {children}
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
  onSelect,
}: {
  label: string;
  uploadingLabel: string;
  tapCameraLabel: string;
  uploadedLabel: string;
  chooseLabel: string;
  uploading: boolean;
  previewUrl: string | null;
  uploaded: boolean;
  onSelect: (file: File | null) => void;
}) {
  return (
    <label className="block border border-[#0A0A0A] p-2.5 cursor-pointer bg-[#FAFAFA] hover:bg-[#F4F4F5]">
      <span className="block font-mono-tabular text-[9px] font-bold uppercase tracking-[0.1em] text-[#0A0A0A] mb-1.5">
        {label}
      </span>
      {previewUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={previewUrl}
          alt={label}
          className="w-full h-20 object-cover border border-[#D4D4D8] mb-1.5"
        />
      ) : (
        <div className="w-full h-20 border border-dashed border-[#A1A1AA] flex items-center justify-center mb-1.5 bg-white">
          <span className="font-mono-tabular text-[10px] text-[#71717A]">
            {uploading ? uploadingLabel : tapCameraLabel}
          </span>
        </div>
      )}
      <span className="font-mono-tabular text-[9px] font-bold uppercase text-[#059669]">
        {uploading ? uploadingLabel : uploaded ? uploadedLabel : chooseLabel}
      </span>
      <input
        type="file"
        accept="image/jpeg,image/png,image/webp"
        capture="environment"
        className="sr-only"
        onChange={(e) => onSelect(e.target.files?.[0] ?? null)}
      />
    </label>
  );
}
