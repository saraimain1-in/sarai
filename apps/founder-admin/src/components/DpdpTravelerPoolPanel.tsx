"use client";

import type { FounderDpdpTravelerPool } from "@sarai/shared";
import { buildOptedInTravelersCsv, formatIstTimestamp } from "@/lib/founder-helpers";

export function DpdpTravelerPoolPanel({
  data,
}: {
  data: FounderDpdpTravelerPool;
}) {
  const handleExportCsv = () => {
    if (data.opted_in_travelers.length === 0) return;
    const csv = buildOptedInTravelersCsv(data.opted_in_travelers);
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "sarai-dpdp-opted-in-travelers.csv";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  return (
    <section className="space-y-6">
      <div className="border-b border-[#EBEBEB] pb-4">
        <p className="font-mono-tabular text-[10px] font-bold uppercase tracking-[0.16em] text-[#71717A]">
          DPDP-COMPLIANT CORRIDOR VAULT (PHASE 2 FEED)
        </p>
        <h2 className="text-[22px] font-extrabold tracking-[-0.025em] text-[#0D0D0D]">
          DPDP Traveler Pool &amp; Return Codes
        </h2>
      </div>

      {/* Privacy Compliance Banner */}
      <div className="border border-[#15803D] bg-[#F0FDF4] p-4">
        <p className="font-mono-tabular text-[10px] font-bold uppercase tracking-[0.14em] text-[#15803D]">
          DPDP ACT 2023 ENFORCED AT DATABASE LAYER
        </p>
        <p className="text-[13px] text-[#0D0D0D] mt-1">
          Un-consented guests ({data.unconsented_hashed_count}) are stored strictly as salted
          SHA-256 hashes with <span className="font-mono-tabular font-bold">raw_phone_e164 = NULL</span>{" "}
          enforced by PostgreSQL <span className="font-mono-tabular">CHECK</span> constraint. Only
          explicitly opted-in travelers appear in the table below.
        </p>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="border border-[#0D0D0D] p-4 bg-white">
          <p className="font-mono-tabular text-[10px] uppercase tracking-[0.14em] text-[#71717A]">
            UNIQUE TRAVELERS (HASHED)
          </p>
          <p className="font-mono-tabular text-[26px] font-bold text-[#0D0D0D] mt-1">
            {data.total_unique_travelers}
          </p>
          <p className="font-mono-tabular text-[10px] text-[#71717A] mt-1">
            {data.unconsented_hashed_count} hash-only
          </p>
        </div>
        <div className="border border-[#E4E4E7] p-4 bg-[#FAFAFA]">
          <p className="font-mono-tabular text-[10px] uppercase tracking-[0.14em] text-[#71717A]">
            DPDP OPT-INS
          </p>
          <p className="font-mono-tabular text-[26px] font-bold text-[#15803D] mt-1">
            {data.dpdp_opt_in_count}
          </p>
          <p className="font-mono-tabular text-[10px] text-[#71717A] mt-1">
            {data.dpdp_opt_in_rate_pct.toFixed(1)}% opt-in rate
          </p>
        </div>
        <div className="border border-[#E4E4E7] p-4 bg-[#FAFAFA]">
          <p className="font-mono-tabular text-[10px] uppercase tracking-[0.14em] text-[#71717A]">
            REPEAT CORRIDOR VISITORS
          </p>
          <p className="font-mono-tabular text-[26px] font-bold text-[#0D0D0D] mt-1">
            {data.repeat_corridor_travelers}
          </p>
          <p className="font-mono-tabular text-[10px] text-[#71717A] mt-1">
            2+ stays across network
          </p>
        </div>
        <div className="border border-[#E4E4E7] p-4 bg-[#FAFAFA]">
          <p className="font-mono-tabular text-[10px] uppercase tracking-[0.14em] text-[#71717A]">
            RETURN CODES (ISS / RED)
          </p>
          <p className="font-mono-tabular text-[26px] font-bold text-[#0D0D0D] mt-1">
            {data.return_codes_issued} / {data.return_codes_redeemed}
          </p>
          <p className="font-mono-tabular text-[10px] text-[#71717A] mt-1">
            {data.return_code_redemption_rate_pct.toFixed(1)}% redeemed
          </p>
        </div>
      </div>

      {/* Strictly Opted-In Travelers Preview */}
      <div>
        <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
          <h3 className="text-[16px] font-extrabold text-[#0D0D0D]">
            Explicitly Opted-In Travelers ({data.opted_in_travelers.length} shown · max 50)
          </h3>
          <button
            type="button"
            disabled={data.opted_in_travelers.length === 0}
            onClick={handleExportCsv}
            className="h-9 px-4 bg-[#0A0A0A] text-white font-mono-tabular text-[10px] font-bold uppercase tracking-[0.12em] hover:bg-[#27272A] disabled:opacity-40"
          >
            EXPORT OPTED-IN CSV →
          </button>
        </div>
        <div className="overflow-x-auto border border-[#EBEBEB]">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#0D0D0D] bg-[#FAFAFA] font-mono-tabular text-[10px] uppercase tracking-[0.12em] text-[#52525B]">
                <th className="p-3">Traveler</th>
                <th className="p-3">WhatsApp (Opted-In)</th>
                <th className="p-3 text-right">Corridor Stays</th>
                <th className="p-3">Opt-In Property</th>
                <th className="p-3">Opt-In Recorded (IST)</th>
                <th className="p-3">Last Seen (IST)</th>
              </tr>
            </thead>
            <tbody>
              {data.opted_in_travelers.length === 0 ? (
                <tr>
                  <td colSpan={6} className="p-6 text-center text-[13px] text-[#71717A]">
                    No guests have checked the DPDP marketing opt-in box yet.
                  </td>
                </tr>
              ) : (
                data.opted_in_travelers.map((t) => (
                  <tr key={t.id} className="border-b border-[#EBEBEB]">
                    <td className="p-3 font-bold text-[13px] text-[#0D0D0D]">
                      {t.guest_name ?? "Guest"}
                    </td>
                    <td className="p-3 font-mono-tabular text-[12px] font-bold text-[#15803D]">
                      {t.raw_phone_e164}
                    </td>
                    <td className="p-3 text-right font-mono-tabular text-[13px] font-bold text-[#0D0D0D]">
                      {t.corridor_stay_count}
                    </td>
                    <td className="p-3 text-[12px] text-[#52525B]">
                      {t.opt_in_hotel_name ?? "Corridor Property"}
                    </td>
                    <td className="p-3 font-mono-tabular text-[11px] text-[#52525B]">
                      {formatIstTimestamp(t.opt_in_recorded_at)}
                    </td>
                    <td className="p-3 font-mono-tabular text-[11px] text-[#52525B]">
                      {formatIstTimestamp(t.last_seen_at)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}
