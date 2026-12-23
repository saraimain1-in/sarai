"use client";

import { useEffect, useMemo, useState } from "react";
import { tGuest, type GuestLang } from "@/lib/guest-i18n";

const WEEKDAYS = ["M", "T", "W", "T", "F", "S", "S"] as const;
const QUICK_TIMES = ["11:00", "12:00", "14:00"] as const;

interface GuestDateTimePickerModalProps {
  open: boolean;
  title: string;
  value: string;
  minDate?: string;
  lang: GuestLang;
  onSelect: (nextValue: string) => void;
  onClose: () => void;
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function getTodayIso(): string {
  const now = new Date();
  return `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`;
}

function parseDt(val: string): { date: string; hour: number; minute: number } {
  const now = new Date();
  const dateMatch = /^(\d{4}-\d{2}-\d{2})/.exec(val.trim());
  const date = dateMatch ? dateMatch[1]! : getTodayIso();
  const timeMatch = /T(\d{2}):(\d{2})/.exec(val.trim());
  if (timeMatch) {
    const h = Math.min(23, Math.max(0, Number.parseInt(timeMatch[1]!, 10)));
    const m = Math.min(59, Math.max(0, Number.parseInt(timeMatch[2]!, 10)));
    return { date, hour: Number.isFinite(h) ? h : 11, minute: Number.isFinite(m) ? m : 0 };
  }
  return { date, hour: now.getHours(), minute: now.getMinutes() };
}

function shiftMonth(monthStart: string, delta: number): string {
  const [yStr, mStr] = monthStart.split("-");
  const y = Number.parseInt(yStr ?? "2026", 10);
  const m = Number.parseInt(mStr ?? "1", 10) - 1;
  const dt = new Date(Date.UTC(y, m + delta, 1));
  return `${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}-01`;
}

function formatMonth(monthStart: string): string {
  const [yStr, mStr] = monthStart.split("-");
  const y = Number.parseInt(yStr ?? "2026", 10);
  const m = Number.parseInt(mStr ?? "1", 10) - 1;
  const dt = new Date(Date.UTC(y, m, 1));
  return dt.toLocaleDateString("en-IN", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

function buildGrid(monthStart: string): Array<{ date: string | null; dayNum: number | null }> {
  const [yStr, mStr] = monthStart.split("-");
  const y = Number.parseInt(yStr ?? "2026", 10);
  const m = Number.parseInt(mStr ?? "1", 10) - 1;
  const first = new Date(Date.UTC(y, m, 1));
  const days = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  const leading = (first.getUTCDay() + 6) % 7;
  const cells: Array<{ date: string | null; dayNum: number | null }> = [];
  for (let i = 0; i < leading; i += 1) cells.push({ date: null, dayNum: null });
  for (let d = 1; d <= days; d += 1) {
    cells.push({ date: `${y}-${pad2(m + 1)}-${pad2(d)}`, dayNum: d });
  }
  const trailing = (7 - (cells.length % 7)) % 7;
  for (let i = 0; i < trailing; i += 1) cells.push({ date: null, dayNum: null });
  return cells;
}

export function GuestDateTimePickerModal({
  open,
  title,
  value,
  minDate,
  lang,
  onSelect,
  onClose,
}: GuestDateTimePickerModalProps) {
  const todayIso = getTodayIso();
  const [draftDate, setDraftDate] = useState(() => parseDt(value).date);
  const [draftHour, setDraftHour] = useState(() => parseDt(value).hour);
  const [draftMinute, setDraftMinute] = useState(() => parseDt(value).minute);
  const [monthIso, setMonthIso] = useState(() => `${parseDt(value).date.slice(0, 7)}-01`);

  useEffect(() => {
    if (!open) return;
    const p = parseDt(value);
    setDraftDate(p.date);
    setDraftHour(p.hour);
    setDraftMinute(p.minute);
    setMonthIso(`${p.date.slice(0, 7)}-01`);
  }, [open, value]);

  const cells = useMemo(() => buildGrid(monthIso), [monthIso]);

  if (!open) return null;

  const handleToday = () => {
    const now = new Date();
    const target = minDate && todayIso < minDate ? minDate : todayIso;
    setDraftDate(target);
    setMonthIso(`${target.slice(0, 7)}-01`);
    setDraftHour(now.getHours());
    setDraftMinute(now.getMinutes());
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
            onClick={onClose}
            aria-label="Close"
            className="w-7 h-7 border border-[#3F3F46] flex items-center justify-center font-mono-tabular text-[12px] hover:bg-[#18181B]"
          >
            ✕
          </button>
        </div>

        <div className="flex items-center justify-between px-2.5 py-2.5 border-b border-[#0A0A0A] bg-[#FAFAFA]">
          <button
            type="button"
            onClick={() => setMonthIso((m) => shiftMonth(m, -1))}
            className="w-8 h-8 border border-[#0A0A0A] bg-white font-mono-tabular text-[14px] font-bold"
            aria-label="Previous month"
          >
            ‹
          </button>
          <span className="font-mono-tabular text-[12px] font-bold uppercase tracking-[0.08em] text-[#0A0A0A]">
            {formatMonth(monthIso)}
          </span>
          <button
            type="button"
            onClick={() => setMonthIso((m) => shiftMonth(m, 1))}
            className="w-8 h-8 border border-[#0A0A0A] bg-white font-mono-tabular text-[14px] font-bold"
            aria-label="Next month"
          >
            ›
          </button>
        </div>

        <div className="grid grid-cols-7 px-2.5 pt-2.5 pb-1">
          {WEEKDAYS.map((w, i) => (
            <span
              key={`${w}-${i}`}
              className="text-center font-mono-tabular text-[10px] font-bold text-[#52525B]"
            >
              {w}
            </span>
          ))}
        </div>

        <div className="grid grid-cols-7 px-2.5 pb-2.5">
          {cells.map((cell, idx) => {
            if (!cell.date) {
              return <div key={`e-${idx}`} className="h-9 border border-[#F4F4F5]" />;
            }
            const disabled = Boolean(minDate && cell.date < minDate);
            const selected = cell.date === draftDate;
            const isToday = cell.date === todayIso;
            return (
              <button
                key={cell.date}
                type="button"
                disabled={disabled}
                onClick={() => setDraftDate(cell.date!)}
                className={`h-9 font-mono-tabular text-[12px] border ${
                  selected
                    ? "bg-[#0A0A0A] text-white border-[#0A0A0A] font-bold"
                    : disabled
                      ? "bg-[#F4F4F5] text-[#A1A1AA] border-[#E4E4E7] cursor-not-allowed"
                      : isToday
                        ? "bg-white text-[#0A0A0A] border-[#0A0A0A] font-bold"
                        : "bg-white text-[#0A0A0A] border-[#E4E4E7] hover:bg-[#F4F4F5]"
                }`}
              >
                {cell.dayNum}
              </button>
            );
          })}
        </div>

        <div className="border-t-2 border-[#0A0A0A] bg-[#FAFAFA] p-3 space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="font-mono-tabular text-[9.5px] font-bold uppercase tracking-[0.1em] text-[#52525B]">
              {tGuest(lang, "cal.timeLabel")}
            </span>
            <span className="font-mono-tabular text-[11px] font-bold text-[#0A0A0A]">
              {draftDate} · {pad2(draftHour)}:{pad2(draftMinute)}
            </span>
          </div>

          <div className="flex items-end gap-2">
            <div className="flex-1">
              <span className="block font-mono-tabular text-[9px] font-bold uppercase tracking-[0.08em] text-[#52525B] mb-1">
                {tGuest(lang, "cal.hour")}
              </span>
              <div className="flex items-center border border-[#0A0A0A] bg-white h-10">
                <button
                  type="button"
                  onClick={() => setDraftHour((h) => (h + 23) % 24)}
                  className="w-9 h-full bg-[#F4F4F5] font-mono-tabular text-[15px] font-bold"
                >
                  −
                </button>
                <span className="flex-1 text-center font-mono-tabular text-[14px] font-bold text-[#0A0A0A]">
                  {pad2(draftHour)}
                </span>
                <button
                  type="button"
                  onClick={() => setDraftHour((h) => (h + 1) % 24)}
                  className="w-9 h-full bg-[#F4F4F5] font-mono-tabular text-[15px] font-bold"
                >
                  +
                </button>
              </div>
            </div>
            <span className="font-mono-tabular text-[18px] font-bold pb-1.5 text-[#0A0A0A]">:</span>
            <div className="flex-1">
              <span className="block font-mono-tabular text-[9px] font-bold uppercase tracking-[0.08em] text-[#52525B] mb-1">
                {tGuest(lang, "cal.min")}
              </span>
              <div className="flex items-center border border-[#0A0A0A] bg-white h-10">
                <button
                  type="button"
                  onClick={() => setDraftMinute((m) => (m + 55) % 60)}
                  className="w-9 h-full bg-[#F4F4F5] font-mono-tabular text-[15px] font-bold"
                >
                  −
                </button>
                <span className="flex-1 text-center font-mono-tabular text-[14px] font-bold text-[#0A0A0A]">
                  {pad2(draftMinute)}
                </span>
                <button
                  type="button"
                  onClick={() => setDraftMinute((m) => (m + 5) % 60)}
                  className="w-9 h-full bg-[#F4F4F5] font-mono-tabular text-[15px] font-bold"
                >
                  +
                </button>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-4 gap-1.5">
            {QUICK_TIMES.map((qt) => {
              const [hStr, mStr] = qt.split(":");
              const qh = Number.parseInt(hStr!, 10);
              const qm = Number.parseInt(mStr!, 10);
              const active = draftHour === qh && draftMinute === qm;
              return (
                <button
                  key={qt}
                  type="button"
                  onClick={() => {
                    setDraftHour(qh);
                    setDraftMinute(qm);
                  }}
                  className={`py-1.5 border border-[#0A0A0A] font-mono-tabular text-[10px] font-bold ${
                    active ? "bg-[#0A0A0A] text-white" : "bg-white text-[#0A0A0A]"
                  }`}
                >
                  {qt}
                </button>
              );
            })}
            <button
              type="button"
              onClick={() => {
                const now = new Date();
                setDraftHour(now.getHours());
                setDraftMinute(now.getMinutes());
              }}
              className="py-1.5 border border-[#0A0A0A] bg-white font-mono-tabular text-[10px] font-bold text-[#0A0A0A]"
            >
              {tGuest(lang, "cal.now")}
            </button>
          </div>
        </div>

        <div className="flex gap-2 p-2.5 border-t border-[#0A0A0A] bg-white">
          <button
            type="button"
            onClick={handleToday}
            className="flex-1 h-10 border border-[#0A0A0A] bg-white font-mono-tabular text-[10.5px] font-bold uppercase tracking-[0.08em] text-[#0A0A0A]"
          >
            {tGuest(lang, "cal.today")}
          </button>
          <button
            type="button"
            onClick={() => {
              onSelect(`${draftDate}T${pad2(draftHour)}:${pad2(draftMinute)}`);
              onClose();
            }}
            className="flex-[1.3] h-10 bg-[#0A0A0A] text-white font-mono-tabular text-[10.5px] font-bold uppercase tracking-[0.08em]"
          >
            {tGuest(lang, "cal.done")}
          </button>
        </div>
      </div>
    </div>
  );
}
