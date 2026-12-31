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
      className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[2px] flex items-end justify-center"
      role="dialog"
      aria-modal="true"
      aria-labelledby="identity-gate-title"
    >
      <div className="w-full max-w-[440px] bg-white text-[#0F172A] border-t border-[#E2E8F0] rounded-t-2xl p-5 shadow-2xl">
        <div className="flex items-start justify-between gap-3 mb-3">
          <div>
            <p className="text-[11px] font-bold text-[#007BFF] mb-0.5">
              {tGuest(lang, "gate.eyebrow", { room: roomLabel })}
            </p>
            <h2
              id="identity-gate-title"
              className="text-[20px] font-extrabold tracking-[-0.02em] leading-[1.2]"
            >
              {actionTitle}
            </h2>
          </div>
          <button
            type="button"
            onClick={onCancel}
            disabled={submitting}
            className="h-9 px-3 rounded-lg bg-[#F1F5F9] text-[12px] font-bold text-[#334155] hover:bg-[#E2E8F0]"
          >
            {tGuest(lang, "room.close")}
          </button>
        </div>

        <p className="text-[13px] text-[#64748B] leading-[1.45] mb-4">
          {tGuest(lang, "gate.desc", { hotel: hotelName })}
        </p>

        <form onSubmit={handleSubmit} className="space-y-3">
          <div>
            <label
              htmlFor="guest-name-input"
              className="block text-[12px] font-bold text-[#334155] mb-1"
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
              className="w-full h-11 px-3 rounded-xl border border-[#E2E8F0] bg-[#F1F5F9] text-[#0F172A] text-[14px] focus:bg-white focus:border-[#93C5FD] focus:ring-2 focus:ring-[#93C5FD]/25 focus:outline-none"
            />
          </div>

          <div>
            <label
              htmlFor="guest-phone-input"
              className="block text-[12px] font-bold text-[#334155] mb-1"
            >
              {tGuest(lang, "gate.phoneLabel")}
            </label>
            <div className="flex rounded-xl border border-[#E2E8F0] bg-[#F1F5F9] overflow-hidden focus-within:bg-white focus-within:border-[#93C5FD] focus-within:ring-2 focus-within:ring-[#93C5FD]/25">
              <span className="h-11 px-3 bg-[#E2E8F0]/60 border-r border-[#E2E8F0] flex items-center font-mono-tabular text-[13px] font-bold text-[#0F172A]">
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
                className="w-full min-w-0 h-11 px-3 bg-transparent text-[#0F172A] font-mono-tabular text-[14px] focus:outline-none"
              />
            </div>
          </div>

          <label className="flex items-start gap-2.5 pt-1 cursor-pointer select-none">
            <input
              id="guest-dpdp-optin"
              type="checkbox"
              checked={marketingOptIn}
              onChange={(e) => setMarketingOptIn(e.target.checked)}
              className="mt-0.5 h-4 w-4 accent-[#007BFF] shrink-0"
            />
            <span className="text-[11px] leading-[1.4] text-[#64748B]">
              {tGuest(lang, "gate.dpdpText")}
            </span>
          </label>

          {displayedError ? (
            <p className="border border-[#FCA5A5] bg-[#FEF2F2] rounded-xl text-[#991B1B] px-3 py-2 text-[12px] font-medium">
              {displayedError}
            </p>
          ) : null}

          <button
            type="submit"
            disabled={submitting}
            className="w-full h-12 rounded-xl bg-[#007BFF] text-white text-[14px] font-bold disabled:opacity-60"
          >
            {submitting ? tGuest(lang, "gate.verifying") : tGuest(lang, "gate.continue")}
          </button>
        </form>
      </div>
    </div>
  );
}
