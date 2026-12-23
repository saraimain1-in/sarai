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
    <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="w-full max-w-[360px] bg-white border-2 border-[#0A0A0A]"
      >
        <div className="bg-[#0A0A0A] text-white px-3.5 py-2.5 flex items-center justify-between gap-2">
          <span className="font-mono-tabular text-[11px] font-bold uppercase tracking-[0.12em] truncate">
            {title}
          </span>
          <button
            type="button"
            onClick={handleClose}
            aria-label="Close"
            className="w-7 h-7 border border-[#3F3F46] flex items-center justify-center font-mono-tabular text-[12px] hover:bg-[#18181B]"
          >
            ✕
          </button>
        </div>

        <div className="p-3.5 space-y-2.5">
          {camActive ? (
            <>
              <div className="border-2 border-[#0A0A0A] bg-[#0A0A0A] overflow-hidden">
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
                  className="flex-1 h-11 border border-[#0A0A0A] bg-white font-mono-tabular text-[10.5px] font-bold uppercase tracking-[0.08em]"
                >
                  {tGuest(lang, "room.cancel")}
                </button>
                <button
                  type="button"
                  onClick={handleCapture}
                  className="flex-[1.5] h-11 bg-[#0A0A0A] text-white font-mono-tabular text-[10.5px] font-bold uppercase tracking-[0.08em]"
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
                className="w-full text-left bg-[#0A0A0A] text-white border border-[#0A0A0A] p-3.5 flex items-center gap-3 hover:bg-[#18181B]"
              >
                <span className="w-9 h-9 border border-[#3F3F46] bg-[#18181B] flex items-center justify-center font-mono-tabular text-[14px] shrink-0">
                  CAM
                </span>
                <span className="min-w-0">
                  <span className="block font-mono-tabular text-[11.5px] font-bold uppercase tracking-[0.08em]">
                    {tGuest(lang, "photo.useCamera")}
                  </span>
                  <span className="block text-[11px] text-[#D4D4D8] mt-0.5">
                    {tGuest(lang, "photo.useCameraSub")}
                  </span>
                </span>
              </button>

              <button
                type="button"
                onClick={() => uploadInputRef.current?.click()}
                className="w-full text-left bg-white text-[#0A0A0A] border-2 border-[#0A0A0A] p-3.5 flex items-center gap-3 hover:bg-[#F4F4F5]"
              >
                <span className="w-9 h-9 border border-[#0A0A0A] bg-[#F4F4F5] flex items-center justify-center font-mono-tabular text-[11px] font-bold shrink-0">
                  IMG
                </span>
                <span className="min-w-0">
                  <span className="block font-mono-tabular text-[11.5px] font-bold uppercase tracking-[0.08em]">
                    {tGuest(lang, "photo.uploadPhoto")}
                  </span>
                  <span className="block text-[11px] text-[#52525B] mt-0.5">
                    {tGuest(lang, "photo.uploadPhotoSub")}
                  </span>
                </span>
              </button>

              {camErr ? (
                <div className="border border-[#D97706] bg-[#FFFBEB] p-2.5">
                  <p className="text-[11px] font-medium text-[#92400E]">{camErr}</p>
                </div>
              ) : null}
            </>
          )}

          {/* Hidden inputs: one without capture (gallery/files), one with capture (fallback) */}
          <input
            ref={uploadInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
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
