"use client";

import { useState, type FormEvent } from "react";
import { tGuest, type GuestLang } from "@/lib/guest-i18n";
import { normalizeGuestPhoneClient } from "@/lib/guest-session";

export interface IdentitySubmitValue {
  guestName: string;
  guestPhoneE164: string;
  marketingOptIn: boolean;
}

interface GuestIdentityGateModalProps {
  lang?: GuestLang;
  open: boolean;
  actionTitle: string;
  roomLabel: string;
  hotelName: string;
  submitting: boolean;
  error: string | null;
  onCancel: () => void;
  onSubmit: (value: IdentitySubmitValue) => void;
}

export function GuestIdentityGateModal({
  lang = "en",
  open,
  actionTitle,
  roomLabel,
  hotelName,
  submitting,
  error,
  onCancel,
  onSubmit,
}: GuestIdentityGateModalProps) {
  const [name, setName] = useState("");
  const [phoneDigits, setPhoneDigits] = useState("");
  // DPDP invariant: strictly unchecked by default.
  const [marketingOptIn, setMarketingOptIn] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  if (!open) return null;

  function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const cleanName = name.trim();
    if (!cleanName) {
      setLocalError(tGuest(lang, "gate.errName"));
      return;
    }
    const normalized = normalizeGuestPhoneClient(phoneDigits);
    if (!normalized) {
      setLocalError(tGuest(lang, "gate.errPhone"));
      return;
    }
    setLocalError(null);
    onSubmit({
      guestName: cleanName,
      guestPhoneE164: normalized,
      marketingOptIn,
    });
  }

  const displayedError = localError ?? error;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 flex items-end justify-center"
      role="dialog"
      aria-modal="true"
      aria-labelledby="identity-gate-title"
    >
      <div className="w-full max-w-[440px] bg-white text-[#0D0D0D] border-t-2 border-[#0A0A0A] p-5">
        <div className="flex items-start justify-between gap-3 mb-4">
          <div>
            <p className="font-mono-tabular text-[10px] font-bold uppercase tracking-[0.16em] text-[#52525B] mb-1">
              {tGuest(lang, "gate.eyebrow", { room: roomLabel })}
            </p>
            <h2
              id="identity-gate-title"
              className="text-[20px] font-extrabold tracking-[-0.025em] leading-[1.15]"
            >
              {actionTitle}
            </h2>
          </div>
          <button
            type="button"
            onClick={onCancel}
            disabled={submitting}
            className="h-9 px-3 border border-[#EBEBEB] font-mono-tabular text-[11px] font-bold uppercase text-[#52525B] hover:text-[#0D0D0D]"
          >
            {tGuest(lang, "room.close")}
          </button>
        </div>

        <p className="text-[13px] text-[#52525B] leading-[1.45] mb-4">
          {tGuest(lang, "gate.desc", { hotel: hotelName })}
        </p>

        <form onSubmit={handleSubmit} className="space-y-3">
          <div>
            <label
              htmlFor="guest-name-input"
              className="block font-mono-tabular text-[10px] font-bold uppercase tracking-[0.14em] text-[#52525B] mb-1"
            >
              {tGuest(lang, "gate.nameLabel")}
            </label>
            <input
              id="guest-name-input"
              type="text"
              autoComplete="name"
              placeholder={tGuest(lang, "gate.namePlaceholder")}
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={80}
              className="w-full h-11 px-3 border border-[#0D0D0D] bg-white text-[#0D0D0D] text-[14px] focus:outline-none focus:ring-2 focus:ring-[#0A0A0A]"
            />
          </div>

          <div>
            <label
              htmlFor="guest-phone-input"
              className="block font-mono-tabular text-[10px] font-bold uppercase tracking-[0.14em] text-[#52525B] mb-1"
            >
              {tGuest(lang, "gate.phoneLabel")}
            </label>
            <div className="flex border border-[#0D0D0D] focus-within:ring-2 focus-within:ring-[#0A0A0A]">
              <span className="h-11 px-3 bg-[#F4F4F5] border-r border-[#EBEBEB] flex items-center font-mono-tabular text-[13px] font-bold text-[#0D0D0D]">
                +91
              </span>
              <input
                id="guest-phone-input"
                type="tel"
                inputMode="numeric"
                autoComplete="tel-national"
                placeholder="9876543210"
                value={phoneDigits}
                onChange={(e) =>
                  setPhoneDigits(e.target.value.replace(/\D/g, "").slice(0, 10))
                }
                maxLength={10}
                className="w-full min-w-0 h-11 px-3 bg-white text-[#0D0D0D] font-mono-tabular text-[14px] focus:outline-none"
              />
            </div>
          </div>

          <label className="flex items-start gap-2.5 pt-1 cursor-pointer select-none">
            <input
              id="guest-dpdp-optin"
              type="checkbox"
              checked={marketingOptIn}
              onChange={(e) => setMarketingOptIn(e.target.checked)}
              className="mt-0.5 h-4 w-4 accent-[#0A0A0A] shrink-0"
            />
            <span className="text-[11px] leading-[1.4] text-[#52525B]">
              {tGuest(lang, "gate.dpdpText")}
            </span>
          </label>

          {displayedError ? (
            <p className="border border-[#B91C1C] bg-[#FEF2F2] text-[#991B1B] px-3 py-2 text-[12px] font-medium">
              {displayedError}
            </p>
          ) : null}

          <button
            type="submit"
            disabled={submitting}
            className="w-full h-12 bg-[#0A0A0A] text-white font-mono-tabular text-[12px] font-bold uppercase tracking-[0.14em] disabled:opacity-60"
          >
            {submitting ? tGuest(lang, "gate.verifying") : tGuest(lang, "gate.continue")}
          </button>
        </form>
      </div>
    </div>
  );
}
