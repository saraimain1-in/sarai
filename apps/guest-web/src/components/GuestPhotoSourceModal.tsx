"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { tGuest, type GuestLang } from "@/lib/guest-i18n";

interface GuestPhotoSourceModalProps {
  open: boolean;
  title: string;
  lang: GuestLang;
  onFileSelected: (file: File) => void;
  onClose: () => void;
}

export function GuestPhotoSourceModal({
  open,
  title,
  lang,
  onFileSelected,
  onClose,
}: GuestPhotoSourceModalProps) {
  const [camActive, setCamActive] = useState(false);
  const [camErr, setCamErr] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const uploadInputRef = useRef<HTMLInputElement | null>(null);
  const captureInputRef = useRef<HTMLInputElement | null>(null);

  const stopStream = useCallback(() => {
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCamActive(false);
  }, []);

  useEffect(() => {
    if (!open) {
      stopStream();
      setCamErr(null);
    }
    return () => {
      stopStream();
    };
  }, [open, stopStream]);

  if (!open) return null;

  const handleClose = () => {
    stopStream();
    setCamErr(null);
    onClose();
  };

  const handleStartCamera = async () => {
    setCamErr(null);
    if (
      typeof navigator !== "undefined" &&
      navigator.mediaDevices &&
      typeof navigator.mediaDevices.getUserMedia === "function"
    ) {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: "environment" },
          audio: false,
        });
        streamRef.current = stream;
        setCamActive(true);
        setTimeout(() => {
          if (videoRef.current && streamRef.current) {
            videoRef.current.srcObject = streamRef.current;
            void videoRef.current.play().catch(() => {});
          }
        }, 40);
        return;
      } catch {
        setCamErr(tGuest(lang, "photo.cameraUnavailable"));
        captureInputRef.current?.click();
        return;
      }
    }
    setCamErr(tGuest(lang, "photo.cameraUnavailable"));
    captureInputRef.current?.click();
  };

  const handleCapture = () => {
    const video = videoRef.current;
    if (!video) return;
    const width = video.videoWidth || 1280;
    const height = video.videoHeight || 720;
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, width, height);
    canvas.toBlob(
      (blob) => {
        if (!blob) return;
        const file = new File([blob], "id-capture.jpg", { type: "image/jpeg" });
        stopStream();
        onFileSelected(file);
        handleClose();
      },
      "image/jpeg",
      0.82,
    );
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[2px] flex items-center justify-center p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="w-full max-w-[360px] bg-white border border-[#E2E8F0] rounded-2xl overflow-hidden shadow-xl"
      >
        <div className="bg-white border-b border-[#E2E8F0] px-4 py-3 flex items-center justify-between gap-2">
          <span className="text-[14px] font-bold text-[#0F172A] truncate">
            {title}
          </span>
          <button
            type="button"
            onClick={handleClose}
            aria-label="Close"
            className="w-8 h-8 rounded-lg bg-[#F1F5F9] text-[#0F172A] flex items-center justify-center text-[13px] font-bold hover:bg-[#E2E8F0]"
          >
            ✕
          </button>
        </div>

        <div className="p-4 space-y-2.5">
          {camActive ? (
            <>
              <div className="border border-[#E2E8F0] rounded-xl bg-slate-900 overflow-hidden">
                <video
                  ref={(el) => {
                    videoRef.current = el;
                    if (el && streamRef.current && el.srcObject !== streamRef.current) {
                      el.srcObject = streamRef.current;
                      void el.play().catch(() => {});
                    }
                  }}
                  playsInline
                  muted
                  autoPlay
                  className="w-full h-56 object-cover block"
                />
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={stopStream}
                  className="flex-1 h-11 rounded-xl border border-[#E2E8F0] bg-[#F1F5F9] text-[#0F172A] text-[12px] font-bold"
                >
                  {tGuest(lang, "room.cancel")}
                </button>
                <button
                  type="button"
                  onClick={handleCapture}
                  className="flex-[1.5] h-11 rounded-xl bg-[#007BFF] text-white text-[12px] font-bold"
                >
                  {tGuest(lang, "photo.capture")}
                </button>
              </div>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() => void handleStartCamera()}
                className="w-full text-left bg-[#007BFF] text-white border border-[#007BFF] rounded-xl p-3.5 flex items-center gap-3 hover:bg-[#0066D6]"
              >
                <span className="w-10 h-10 rounded-lg bg-white/20 flex items-center justify-center font-mono-tabular text-[11px] font-bold shrink-0">
                  CAM
                </span>
                <span className="min-w-0">
                  <span className="block text-[13px] font-bold">
                    {tGuest(lang, "photo.useCamera")}
                  </span>
                  <span className="block text-[11px] text-white/85 mt-0.5">
                    {tGuest(lang, "photo.useCameraSub")}
                  </span>
                </span>
              </button>

              <button
                type="button"
                onClick={() => uploadInputRef.current?.click()}
                className="w-full text-left bg-white text-[#0F172A] border border-[#E2E8F0] rounded-xl p-3.5 flex items-center gap-3 hover:bg-[#F1F5F9]"
              >
                <span className="w-10 h-10 rounded-lg bg-[#E0F2FE] text-[#007BFF] flex items-center justify-center font-mono-tabular text-[10px] font-bold shrink-0">
                  FILE
                </span>
                <span className="min-w-0">
                  <span className="block text-[13px] font-bold">
                    {tGuest(lang, "photo.uploadPhoto")}
                  </span>
                  <span className="block text-[11px] text-[#64748B] mt-0.5">
                    {lang === "hi"
                      ? "फोटो (JPG/PNG/HEIC) या PDF (25 MB तक)"
                      : "Photo (JPG/PNG/HEIC) or PDF (up to 25 MB)"}
                  </span>
                </span>
              </button>

              {camErr ? (
                <div className="border border-[#FDE68A] bg-[#FFFBEB] rounded-xl p-2.5">
                  <p className="text-[11px] font-medium text-[#92400E]">{camErr}</p>
                </div>
              ) : null}
            </>
          )}

          {/* Hidden inputs: one without capture (gallery/files), one with capture (fallback) */}
          <input
            ref={uploadInputRef}
            type="file"
            accept="image/*,application/pdf,.pdf,.jpg,.jpeg,.png,.webp,.heic,.heif,.avif,.bmp,.gif,.tif,.tiff"
            className="sr-only"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (!file) return;
              onFileSelected(file);
              handleClose();
            }}
          />
          <input
            ref={captureInputRef}
            type="file"
            accept="image/*"
            capture="environment"
            className="sr-only"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (!file) return;
              onFileSelected(file);
              handleClose();
            }}
          />
        </div>
      </div>
    </div>
  );
}
