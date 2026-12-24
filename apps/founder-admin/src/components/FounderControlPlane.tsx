"use client";

import { useCallback, useState } from "react";
import type { FounderDashboardPayload } from "@sarai/shared";
import { formatCtr, formatIstTimestamp } from "@/lib/founder-helpers";
import { AdStudioPanel } from "./AdStudioPanel";
import { DpdpTravelerPoolPanel } from "./DpdpTravelerPoolPanel";
import { HabitPulsePanel } from "./HabitPulsePanel";
import { HotelMapPanel } from "./HotelMapPanel";
import { IntercomTripwirePanel } from "./IntercomTripwirePanel";

type TabId = "ad_studio" | "habit_pulse" | "hotel_map" | "proof" | "dpdp_pool";

export function FounderControlPlane({
  initialData,
}: {
  initialData: FounderDashboardPayload;
}) {
  const [data, setData] = useState<FounderDashboardPayload>(initialData);
  const [tab, setTab] = useState<TabId>("ad_studio");
  const [refreshing, setRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setRefreshing(true);
    setRefreshError(null);
    try {
      const res = await fetch("/api/founder/dashboard", { cache: "no-store" });
      const json = (await res.json()) as FounderDashboardPayload & {
        error?: { message?: string };
      };
      if (!res.ok) {
        throw new Error(json.error?.message ?? "Failed to refresh Founder data.");
      }
      setData(json);
    } catch (err) {
      setRefreshError(err instanceof Error ? err.message : "Refresh failed.");
    } finally {
      setRefreshing(false);
    }
  }, []);

  return (
    <div className="min-h-screen bg-[#0A0A0A] text-white flex flex-col">
      {/* PITCH-BLACK TOP STAGE */}
      <header className="max-w-[1280px] w-full mx-auto px-6 pt-6 pb-5">
        <div className="flex flex-wrap items-start justify-between gap-4 mb-6">
          <div className="flex items-center gap-3">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/sarai-logo.png"
              alt="Sarai Desk"
              className="w-9 h-9 border border-[#222226] shrink-0"
            />
            <div>
              <p className="font-mono-tabular text-[10px] font-bold uppercase tracking-[0.16em] text-[#A1A1AA]">
                SARAI DESK // FOUNDER CONTROL PLANE · LOCAL ONLY (127.0.0.1:3001)
              </p>
              <h1 className="text-[28px] font-extrabold tracking-[-0.025em] text-white mt-0.5">
                Corridor Operations &amp; Ad Studio
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <span className="font-mono-tabular text-[10px] uppercase tracking-[0.12em] text-[#A1A1AA]">
              SYNCED {formatIstTimestamp(data.fetched_at)}
            </span>
            <button
              type="button"
              onClick={() => void refresh()}
              disabled={refreshing}
              className="h-9 px-4 border border-white bg-[#121214] text-white font-mono-tabular text-[10px] font-bold uppercase tracking-[0.14em] hover:bg-white hover:text-[#0A0A0A] disabled:opacity-60"
            >
              {refreshing ? "SYNCING..." : "REFRESH"}
            </button>
          </div>
        </div>

        {refreshError ? (
          <div className="mb-4 border border-[#DC2626] bg-[#450A0A] px-4 py-2 font-mono-tabular text-[11px] text-[#FECACA]">
            {refreshError}
          </div>
        ) : null}

        {/* 4-Card Executive Strip */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-6">
          <div className="bg-[#121214] border border-[#222226] p-4">
            <p className="font-mono-tabular text-[10px] uppercase tracking-[0.14em] text-[#A1A1AA]">
              ONBOARDED HOTELS
            </p>
            <p className="font-mono-tabular text-[26px] font-bold text-white mt-1">
              {data.habit_pulse.summary.total_hotels}
            </p>
            <p
              className={`font-mono-tabular text-[10px] mt-1 ${
                data.habit_pulse.summary.at_risk_3d_count > 0
                  ? "text-[#F87171] font-bold"
                  : "text-[#4ADE80]"
              }`}
            >
              {data.habit_pulse.summary.at_risk_3d_count > 0
                ? `${data.habit_pulse.summary.at_risk_3d_count} AT RISK 3D+`
                : "ALL ACTIVE"}
            </p>
          </div>

          <div className="bg-[#121214] border border-[#222226] p-4">
            <p className="font-mono-tabular text-[10px] uppercase tracking-[0.14em] text-[#A1A1AA]">
              TRIPWIRES CAUGHT
            </p>
            <p className="font-mono-tabular text-[26px] font-bold text-white mt-1">
              {data.proof.tripwires.total_alerts}
            </p>
            <p className="font-mono-tabular text-[10px] text-[#F87171] mt-1">
              {data.proof.tripwires.crimson_alerts} crimson ·{" "}
              {data.proof.tripwires.open_or_grace_alerts} open
            </p>
          </div>

          <div className="bg-[#121214] border border-[#222226] p-4">
            <p className="font-mono-tabular text-[10px] uppercase tracking-[0.14em] text-[#A1A1AA]">
              ACTIVE CAMPAIGNS
            </p>
            <p className="font-mono-tabular text-[26px] font-bold text-white mt-1">
              {data.ad_studio.summary.active_campaigns}
            </p>
            <p className="font-mono-tabular text-[10px] text-[#A1A1AA] mt-1">
              {formatCtr(
                data.ad_studio.summary.total_impressions,
                data.ad_studio.summary.total_clicks,
              )}{" "}
              blended CTR
            </p>
          </div>

          <div className="bg-[#121214] border border-[#222226] p-4">
            <p className="font-mono-tabular text-[10px] uppercase tracking-[0.14em] text-[#A1A1AA]">
              CORRIDOR POOL
            </p>
            <p className="font-mono-tabular text-[26px] font-bold text-white mt-1">
              {data.dpdp_pool.total_unique_travelers}
            </p>
            <p className="font-mono-tabular text-[10px] text-[#4ADE80] mt-1">
              {data.dpdp_pool.dpdp_opt_in_count} opted in (
              {data.dpdp_pool.dpdp_opt_in_rate_pct.toFixed(1)}%)
            </p>
          </div>
        </div>

        {/* 5 Sharp 0px Tabs */}
        <nav className="flex flex-wrap gap-2">
          {(
            [
              { id: "ad_studio", label: "AD STUDIO", dot: false },
              { id: "habit_pulse", label: "HABIT PULSE", dot: false },
              {
                id: "hotel_map",
                label:
                  data.hotel_map.summary.duplicate_clusters_count > 0
                    ? `HOTEL MAP (${data.hotel_map.summary.duplicate_clusters_count} DUP)`
                    : "HOTEL MAP",
                dot: data.hotel_map.summary.duplicate_clusters_count > 0,
              },
              { id: "proof", label: "INTERCOM & TRIPWIRES", dot: false },
              { id: "dpdp_pool", label: "DPDP TRAVELER POOL", dot: false },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`h-10 px-4 border font-mono-tabular text-[11px] font-bold uppercase tracking-[0.14em] inline-flex items-center gap-2 ${
                tab === item.id
                  ? "bg-white text-[#0A0A0A] border-white"
                  : "bg-[#121214] text-[#D4D4D8] border-[#222226] hover:border-white"
              }`}
            >
              {item.dot ? (
                <span
                  aria-hidden="true"
                  className="inline-block w-2 h-2 bg-[#DC2626]"
                />
              ) : null}
              {item.label}
            </button>
          ))}
        </nav>
      </header>

      {/* STARK WHITE OPERATIONAL LOWER STAGE */}
      <main className="flex-1 bg-white text-[#0D0D0D]">
        <div className="max-w-[1280px] w-full mx-auto px-6 py-8">
          {tab === "ad_studio" ? (
            <AdStudioPanel data={data.ad_studio} onMutated={refresh} />
          ) : null}
          {tab === "habit_pulse" ? <HabitPulsePanel data={data.habit_pulse} /> : null}
          {tab === "hotel_map" ? <HotelMapPanel data={data.hotel_map} /> : null}
          {tab === "proof" ? <IntercomTripwirePanel data={data.proof} /> : null}
          {tab === "dpdp_pool" ? <DpdpTravelerPoolPanel data={data.dpdp_pool} /> : null}
        </div>
      </main>
    </div>
  );
}
