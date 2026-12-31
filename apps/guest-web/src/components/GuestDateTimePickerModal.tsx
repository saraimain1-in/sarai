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
            onClick={onClose}
            aria-label="Close"
            className="w-8 h-8 rounded-lg bg-[#F1F5F9] text-[#0F172A] flex items-center justify-center text-[13px] font-bold hover:bg-[#E2E8F0]"
          >
            ✕
          </button>
        </div>

        <div className="flex items-center justify-between px-3 py-2.5 border-b border-[#E2E8F0] bg-[#F8FAFC]">
          <button
            type="button"
            onClick={() => setMonthIso((m) => shiftMonth(m, -1))}
            className="w-8 h-8 rounded-lg border border-[#E2E8F0] bg-white text-[#0F172A] text-[15px] font-bold hover:bg-[#F1F5F9]"
            aria-label="Previous month"
          >
            ‹
          </button>
          <span className="text-[13px] font-bold text-[#0F172A]">
            {formatMonth(monthIso)}
          </span>
          <button
            type="button"
            onClick={() => setMonthIso((m) => shiftMonth(m, 1))}
            className="w-8 h-8 rounded-lg border border-[#E2E8F0] bg-white text-[#0F172A] text-[15px] font-bold hover:bg-[#F1F5F9]"
            aria-label="Next month"
          >
            ›
          </button>
        </div>

        <div className="grid grid-cols-7 px-3 pt-2.5 pb-1">
          {WEEKDAYS.map((w, i) => (
            <span
              key={`${w}-${i}`}
              className="text-center text-[11px] font-bold text-[#64748B]"
            >
              {w}
            </span>
          ))}
        </div>

        <div className="grid grid-cols-7 gap-1 px-3 pb-3">
          {cells.map((cell, idx) => {
            if (!cell.date) {
              return <div key={`e-${idx}`} className="h-9" />;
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
                className={`h-9 rounded-lg font-mono-tabular text-[12px] border transition-colors ${
                  selected
                    ? "bg-[#007BFF] text-white border-[#007BFF] font-bold"
                    : disabled
                      ? "bg-[#F8FAFC] text-[#CBD5E1] border-transparent cursor-not-allowed"
                      : isToday
                        ? "bg-[#E0F2FE] text-[#007BFF] border-[#007BFF] font-bold"
                        : "bg-white text-[#0F172A] border-[#E2E8F0] hover:bg-[#F1F5F9]"
                }`}
              >
                {cell.dayNum}
              </button>
            );
          })}
        </div>

        <div className="border-t border-[#E2E8F0] bg-[#F8FAFC] p-3.5 space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold text-[#64748B]">
              {tGuest(lang, "cal.timeLabel")}
            </span>
            <span className="font-mono-tabular text-[12px] font-bold text-[#007BFF]">
              {draftDate} · {pad2(draftHour)}:{pad2(draftMinute)}
            </span>
          </div>

          <div className="flex items-end gap-2">
            <div className="flex-1">
              <span className="block text-[10px] font-bold text-[#64748B] mb-1">
                {tGuest(lang, "cal.hour")}
              </span>
              <div className="flex items-center border border-[#E2E8F0] rounded-lg bg-white h-10 overflow-hidden">
                <button
                  type="button"
                  onClick={() => setDraftHour((h) => (h + 23) % 24)}
                  className="w-9 h-full bg-[#F1F5F9] text-[#0F172A] text-[16px] font-bold hover:bg-[#E2E8F0]"
                >
                  −
                </button>
                <span className="flex-1 text-center font-mono-tabular text-[14px] font-bold text-[#0F172A]">
                  {pad2(draftHour)}
                </span>
                <button
                  type="button"
                  onClick={() => setDraftHour((h) => (h + 1) % 24)}
                  className="w-9 h-full bg-[#F1F5F9] text-[#0F172A] text-[16px] font-bold hover:bg-[#E2E8F0]"
                >
                  +
                </button>
              </div>
            </div>
            <span className="font-mono-tabular text-[18px] font-bold pb-1.5 text-[#0F172A]">:</span>
            <div className="flex-1">
              <span className="block text-[10px] font-bold text-[#64748B] mb-1">
                {tGuest(lang, "cal.min")}
              </span>
              <div className="flex items-center border border-[#E2E8F0] rounded-lg bg-white h-10 overflow-hidden">
                <button
                  type="button"
                  onClick={() => setDraftMinute((m) => (m + 55) % 60)}
                  className="w-9 h-full bg-[#F1F5F9] text-[#0F172A] text-[16px] font-bold hover:bg-[#E2E8F0]"
                >
                  −
                </button>
                <span className="flex-1 text-center font-mono-tabular text-[14px] font-bold text-[#0F172A]">
                  {pad2(draftMinute)}
                </span>
                <button
                  type="button"
                  onClick={() => setDraftMinute((m) => (m + 5) % 60)}
                  className="w-9 h-full bg-[#F1F5F9] text-[#0F172A] text-[16px] font-bold hover:bg-[#E2E8F0]"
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
                  className={`py-1.5 rounded-lg border font-mono-tabular text-[11px] font-bold ${
                    active
                      ? "bg-[#007BFF] text-white border-[#007BFF]"
                      : "bg-white text-[#0F172A] border-[#E2E8F0]"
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
              className="py-1.5 rounded-lg border border-[#E2E8F0] bg-white text-[11px] font-bold text-[#0F172A]"
            >
              {tGuest(lang, "cal.now")}
            </button>
          </div>
        </div>

        <div className="flex gap-2 p-3 border-t border-[#E2E8F0] bg-white">
          <button
            type="button"
            onClick={handleToday}
            className="flex-1 h-10 rounded-xl border border-[#E2E8F0] bg-[#F1F5F9] text-[12px] font-bold text-[#0F172A]"
          >
            {tGuest(lang, "cal.today")}
          </button>
          <button
            type="button"
            onClick={() => {
              onSelect(`${draftDate}T${pad2(draftHour)}:${pad2(draftMinute)}`);
              onClose();
            }}
            className="flex-[1.3] h-10 rounded-xl bg-[#007BFF] text-white text-[12px] font-bold"
          >
            {tGuest(lang, "cal.done")}
          </button>
        </div>
      </div>
    </div>
  );
}
