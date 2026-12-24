"use client";

import { useMemo, useState } from "react";
import type { FounderHabitPulse } from "@sarai/shared";
import { classifyHotelHealth, formatIstTimestamp } from "@/lib/founder-helpers";

type PulseFilter = "all" | "at_risk" | "healthy";

export function HabitPulsePanel({ data }: { data: FounderHabitPulse }) {
  const [filter, setFilter] = useState<PulseFilter>("all");
  const [search, setSearch] = useState("");

  const filteredHotels = useMemo(() => {
    const q = search.trim().toLowerCase();
    return data.hotels.filter((h) => {
      if (filter === "at_risk" && !h.is_at_risk_3d) return false;
      if (filter === "healthy" && h.is_at_risk_3d) return false;
      if (!q) return true;
      return (
        h.name.toLowerCase().includes(q) ||
        h.city.toLowerCase().includes(q) ||
        h.corridor_zone.toLowerCase().includes(q)
      );
    });
  }, [data.hotels, filter, search]);

  return (
    <section className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#EBEBEB] pb-4">
        <div>
          <p className="font-mono-tabular text-[10px] font-bold uppercase tracking-[0.16em] text-[#71717A]">
            HOTEL ADOPTION &amp; DAILY USAGE PULSE
          </p>
          <h2 className="text-[22px] font-extrabold tracking-[-0.025em] text-[#0D0D0D]">
            Hotel &amp; Habit Pulse Monitor
          </h2>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search hotel, city, corridor..."
            className="h-9 px-3 border border-[#0A0A0A] bg-white text-[12px] text-[#0D0D0D] w-[220px]"
          />
          <div className="flex gap-1.5">
            {(
              [
                { id: "all", label: `ALL (${data.summary.total_hotels})` },
                { id: "at_risk", label: `AT RISK 3D+ (${data.summary.at_risk_3d_count})` },
                { id: "healthy", label: `HEALTHY (${data.summary.healthy_count})` },
              ] as const
            ).map((pill) => (
              <button
                key={pill.id}
                type="button"
                onClick={() => setFilter(pill.id)}
                className={`h-9 px-3.5 border font-mono-tabular text-[10px] font-bold uppercase tracking-[0.12em] ${
                  filter === pill.id
                    ? "bg-[#0A0A0A] text-white border-[#0A0A0A]"
                    : "bg-white text-[#0D0D0D] border-[#D4D4D8]"
                }`}
              >
                {pill.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="overflow-x-auto border border-[#EBEBEB]">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-[#0D0D0D] bg-[#FAFAFA] font-mono-tabular text-[10px] uppercase tracking-[0.12em] text-[#52525B]">
              <th className="p-3">Property</th>
              <th className="p-3">Health Flag</th>
              <th className="p-3 text-right">Rooms</th>
              <th className="p-3 text-right">Staff (Own / Ops)</th>
              <th className="p-3">Last Check-In (IST)</th>
              <th className="p-3 text-right">Today (CI / QR)</th>
              <th className="p-3 text-right">7D (CI / QR)</th>
              <th className="p-3">Night Lock</th>
            </tr>
          </thead>
          <tbody>
            {filteredHotels.length === 0 ? (
              <tr>
                <td colSpan={8} className="p-8 text-center text-[13px] text-[#71717A]">
                  No properties match the selected filter.
                </td>
              </tr>
            ) : (
              filteredHotels.map((hotel) => {
                const status = classifyHotelHealth(hotel);
                return (
                  <tr
                    key={hotel.hotel_id}
                    className={`border-b border-[#EBEBEB] hover:bg-[#FAFAFA] ${
                      status === "AT_RISK_3D" ? "bg-[#FEF2F2]/40" : ""
                    }`}
                  >
                    <td className="p-3">
                      <p className="font-bold text-[14px] text-[#0D0D0D]">{hotel.name}</p>
                      <p className="font-mono-tabular text-[10px] uppercase text-[#71717A]">
                        {hotel.city} · {hotel.corridor_zone}
                      </p>
                    </td>
                    <td className="p-3">
                      {status === "AT_RISK_3D" ? (
                        <span className="inline-block px-2 py-1 bg-[#991B1B] text-white font-mono-tabular text-[10px] font-bold uppercase">
                          AT RISK · 0 CHECK-INS 3D+ ({hotel.days_since_last_checkin}D)
                        </span>
                      ) : status === "NEW_NO_CHECKIN" ? (
                        <span className="inline-block px-2 py-1 bg-[#FEF3C7] text-[#92400E] border border-[#D97706] font-mono-tabular text-[10px] font-bold uppercase">
                          NEW · NO CHECK-IN YET
                        </span>
                      ) : (
                        <span className="inline-block px-2 py-1 bg-[#DCFCE7] text-[#15803D] border border-[#15803D] font-mono-tabular text-[10px] font-bold uppercase">
                          HEALTHY
                        </span>
                      )}
                    </td>
                    <td className="p-3 text-right font-mono-tabular text-[13px] font-bold text-[#0D0D0D]">
                      {hotel.total_rooms}
                    </td>
                    <td className="p-3 text-right font-mono-tabular text-[13px] text-[#0D0D0D]">
                      {hotel.owner_count} / {hotel.active_staff_count}
                    </td>
                    <td className="p-3 font-mono-tabular text-[12px] text-[#0D0D0D]">
                      {formatIstTimestamp(hotel.last_checkin_at)}
                    </td>
                    <td className="p-3 text-right font-mono-tabular text-[13px] font-bold text-[#0D0D0D]">
                      {hotel.checkins_today} / {hotel.qr_scans_today}
                    </td>
                    <td className="p-3 text-right font-mono-tabular text-[13px] text-[#52525B]">
                      {hotel.checkins_7d} / {hotel.qr_scans_7d}
                    </td>
                    <td className="p-3 font-mono-tabular text-[10px] font-bold uppercase">
                      {hotel.accepting_live_orders ? (
                        <span className="text-[#15803D]">LIVE ON</span>
                      ) : (
                        <span className="text-[#92400E]">NIGHT LOCK</span>
                      )}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
