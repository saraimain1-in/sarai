"use client";

import { useMemo, useState } from "react";
import dynamic from "next/dynamic";
import type {
  DuplicateReason,
  FounderHotelMap,
  FounderMapHotelRow,
} from "@sarai/shared";
import { buildGoogleMapsPinUrl, buildVendorWhatsAppUrl } from "@/lib/founder-helpers";

const DynamicLeafletHotelMap = dynamic(
  () => import("./LeafletHotelMap").then((m) => m.LeafletHotelMap),
  {
    ssr: false,
    loading: () => (
      <div className="w-full h-[460px] border-2 border-[#0A0A0A] bg-[#F4F4F5] flex items-center justify-center font-mono-tabular text-[11px] font-bold uppercase tracking-[0.12em] text-[#52525B]">
        LOADING CORRIDOR MAP...
      </div>
    ),
  },
);

type FilterMode = "all" | "duplicates" | "healthy" | "at_risk";

const REASON_LABEL: Record<DuplicateReason, string> = {
  same_place_id: "SAME PLACE ID",
  within_100m: "WITHIN 100M",
  same_name_and_city: "SAME NAME + CITY",
};

export function HotelMapPanel({ data }: { data: FounderHotelMap }) {
  const [filter, setFilter] = useState<FilterMode>("all");
  const [selectedId, setSelectedId] = useState<string | null>(
    () => data.hotels.find((h) => h.latitude !== null)?.hotel_id ?? data.hotels[0]?.hotel_id ?? null,
  );

  const filteredHotels = useMemo(() => {
    if (filter === "duplicates") {
      return data.hotels.filter((h) => Boolean(h.duplicate_cluster_key));
    }
    if (filter === "healthy") {
      return data.hotels.filter((h) => !h.is_at_risk_3d);
    }
    if (filter === "at_risk") {
      return data.hotels.filter((h) => h.is_at_risk_3d);
    }
    return data.hotels;
  }, [data.hotels, filter]);

  const selectedHotel: FounderMapHotelRow | null = useMemo(
    () => data.hotels.find((h) => h.hotel_id === selectedId) ?? null,
    [data.hotels, selectedId],
  );

  const unmappedHotels = useMemo(
    () => data.hotels.filter((h) => h.latitude === null || h.longitude === null),
    [data.hotels],
  );

  return (
    <div className="space-y-8">
      {/* 4-Card Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="border border-[#0A0A0A] p-4 bg-white">
          <p className="font-mono-tabular text-[10px] font-bold uppercase tracking-[0.12em] text-[#52525B]">
            MAPPED HOTELS
          </p>
          <p className="font-mono-tabular text-[26px] font-bold text-[#0A0A0A] mt-1">
            {data.summary.mapped_hotels}
          </p>
          <p className="font-mono-tabular text-[10px] text-[#71717A] mt-0.5">
            of {data.summary.total_hotels} total
          </p>
        </div>

        <div className="border border-[#0A0A0A] p-4 bg-white">
          <p className="font-mono-tabular text-[10px] font-bold uppercase tracking-[0.12em] text-[#52525B]">
            UNMAPPED HOTELS
          </p>
          <p className="font-mono-tabular text-[26px] font-bold text-[#D97706] mt-1">
            {data.summary.unmapped_hotels}
          </p>
          <p className="font-mono-tabular text-[10px] text-[#71717A] mt-0.5">
            missing lat / lng pin
          </p>
        </div>

        <div
          className={`border p-4 ${
            data.summary.duplicate_clusters_count > 0
              ? "border-[#DC2626] border-2 bg-[#FEF2F2]"
              : "border-[#0A0A0A] bg-white"
          }`}
        >
          <p className="font-mono-tabular text-[10px] font-bold uppercase tracking-[0.12em] text-[#52525B]">
            DUPLICATE CLUSTERS
          </p>
          <p
            className={`font-mono-tabular text-[26px] font-bold mt-1 ${
              data.summary.duplicate_clusters_count > 0 ? "text-[#DC2626]" : "text-[#15803D]"
            }`}
          >
            {data.summary.duplicate_clusters_count}
          </p>
          <p className="font-mono-tabular text-[10px] text-[#71717A] mt-0.5">
            non-blocking detection
          </p>
        </div>

        <div className="border border-[#0A0A0A] p-4 bg-white">
          <p className="font-mono-tabular text-[10px] font-bold uppercase tracking-[0.12em] text-[#52525B]">
            OVERLAPPING CLAIMS
          </p>
          <p className="font-mono-tabular text-[26px] font-bold text-[#0A0A0A] mt-1">
            {data.summary.hotels_in_duplicates_count}
          </p>
          <p className="font-mono-tabular text-[10px] text-[#71717A] mt-0.5">
            properties flagged for review
          </p>
        </div>
      </div>

      {/* Filter Row */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2">
          {(
            [
              { id: "all", label: `ALL (${data.hotels.length})` },
              { id: "duplicates", label: `DUPLICATES (${data.summary.hotels_in_duplicates_count})` },
              {
                id: "healthy",
                label: `HEALTHY (${data.hotels.filter((h) => !h.is_at_risk_3d).length})`,
              },
              {
                id: "at_risk",
                label: `AT RISK 3D+ (${data.hotels.filter((h) => h.is_at_risk_3d).length})`,
              },
            ] as const
          ).map((pill) => (
            <button
              key={pill.id}
              type="button"
              onClick={() => setFilter(pill.id)}
              className={`h-9 px-3.5 border font-mono-tabular text-[10px] font-bold uppercase tracking-[0.1em] ${
                filter === pill.id
                  ? "bg-[#0A0A0A] text-white border-[#0A0A0A]"
                  : "bg-white text-[#0A0A0A] border-[#D4D4D8] hover:border-[#0A0A0A]"
              }`}
            >
              {pill.label}
            </button>
          ))}
        </div>
        <p className="font-mono-tabular text-[10px] text-[#52525B] uppercase tracking-[0.08em]">
          FREE CARTO MONOCHROME TILES · ZERO GOOGLE MAPS TILE COST
        </p>
      </div>

      {/* Map + Selected Hotel Inspector */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <div className="lg:col-span-2">
          <DynamicLeafletHotelMap
            hotels={filteredHotels}
            selectedHotelId={selectedId}
            onSelectHotel={(hotel) => setSelectedId(hotel.hotel_id)}
          />
        </div>

        <aside className="border-2 border-[#0A0A0A] bg-[#FAFAFA] flex flex-col">
          <div className="bg-[#0A0A0A] text-white px-4 py-3">
            <p className="font-mono-tabular text-[9.5px] font-bold uppercase tracking-[0.14em] text-[#A1A1AA]">
              PROPERTY INSPECTOR
            </p>
            <h2 className="text-[18px] font-extrabold tracking-[-0.02em] mt-0.5 truncate">
              {selectedHotel ? selectedHotel.name : "Select a pin"}
            </h2>
          </div>

          {selectedHotel ? (
            <div className="p-4 space-y-3 text-[12px]">
              <div className="flex flex-wrap gap-1.5">
                <span
                  className={`px-2 py-0.5 font-mono-tabular text-[9.5px] font-bold uppercase text-white ${
                    selectedHotel.is_at_risk_3d ? "bg-[#D97706]" : "bg-[#15803D]"
                  }`}
                >
                  {selectedHotel.is_at_risk_3d ? "AT RISK 3D+" : "HEALTHY"}
                </span>
                {selectedHotel.duplicate_reason ? (
                  <span className="px-2 py-0.5 font-mono-tabular text-[9.5px] font-bold uppercase bg-[#DC2626] text-white">
                    {REASON_LABEL[selectedHotel.duplicate_reason]}
                  </span>
                ) : null}
                {selectedHotel.place_provider ? (
                  <span className="px-2 py-0.5 font-mono-tabular text-[9.5px] font-bold uppercase border border-[#0A0A0A] bg-white text-[#0A0A0A]">
                    {selectedHotel.place_provider}
                  </span>
                ) : null}
              </div>

              <dl className="grid grid-cols-2 gap-x-3 gap-y-2.5 pt-1">
                <div>
                  <dt className="font-mono-tabular text-[9px] font-bold uppercase text-[#52525B]">CITY / CORRIDOR</dt>
                  <dd className="font-semibold text-[#0A0A0A]">{selectedHotel.city}</dd>
                </div>
                <div>
                  <dt className="font-mono-tabular text-[9px] font-bold uppercase text-[#52525B]">ROOMS / STAFF</dt>
                  <dd className="font-mono-tabular font-bold text-[#0A0A0A]">
                    {selectedHotel.total_rooms} rm · {selectedHotel.active_staff_count} staff
                  </dd>
                </div>
                <div>
                  <dt className="font-mono-tabular text-[9px] font-bold uppercase text-[#52525B]">7D CHECK-INS</dt>
                  <dd className="font-mono-tabular font-bold text-[#0A0A0A]">{selectedHotel.checkins_7d}</dd>
                </div>
                <div>
                  <dt className="font-mono-tabular text-[9px] font-bold uppercase text-[#52525B]">7D QR SCANS</dt>
                  <dd className="font-mono-tabular font-bold text-[#0A0A0A]">{selectedHotel.qr_scans_7d}</dd>
                </div>
                <div className="col-span-2">
                  <dt className="font-mono-tabular text-[9px] font-bold uppercase text-[#52525B]">OWNERS</dt>
                  <dd className="font-semibold text-[#0A0A0A]">
                    {selectedHotel.owner_names.join(", ") || "—"}
                  </dd>
                  {selectedHotel.owner_phones.length > 0 ? (
                    <dd className="font-mono-tabular text-[11px] text-[#52525B]">
                      {selectedHotel.owner_phones.join(" · ")}
                    </dd>
                  ) : null}
                </div>
                {selectedHotel.address ? (
                  <div className="col-span-2">
                    <dt className="font-mono-tabular text-[9px] font-bold uppercase text-[#52525B]">ADDRESS</dt>
                    <dd className="text-[#27272A]">{selectedHotel.address}</dd>
                  </div>
                ) : null}
                <div className="col-span-2">
                  <dt className="font-mono-tabular text-[9px] font-bold uppercase text-[#52525B]">COORDINATES</dt>
                  <dd className="font-mono-tabular text-[11px] text-[#0A0A0A]">
                    {selectedHotel.latitude !== null && selectedHotel.longitude !== null
                      ? `${selectedHotel.latitude.toFixed(6)}, ${selectedHotel.longitude.toFixed(6)}`
                      : "Not pinned yet"}
                  </dd>
                </div>
                {selectedHotel.external_place_id ? (
                  <div className="col-span-2">
                    <dt className="font-mono-tabular text-[9px] font-bold uppercase text-[#52525B]">PLACE ID</dt>
                    <dd className="font-mono-tabular text-[10px] text-[#52525B] break-all">
                      {selectedHotel.external_place_id}
                    </dd>
                  </div>
                ) : null}
              </dl>

              <div className="pt-2 border-t border-[#E4E4E7] flex flex-col gap-2">
                {selectedHotel.latitude !== null && selectedHotel.longitude !== null ? (
                  <a
                    href={buildGoogleMapsPinUrl(selectedHotel.latitude, selectedHotel.longitude)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="h-9 px-3 border border-[#0A0A0A] bg-white text-[#0A0A0A] font-mono-tabular text-[10px] font-bold uppercase tracking-[0.1em] inline-flex items-center justify-center hover:bg-[#0A0A0A] hover:text-white"
                  >
                    OPEN GOOGLE MAPS →
                  </a>
                ) : null}
                {selectedHotel.owner_phones.length > 0 ? (() => {
                  try {
                    const waUrl = buildVendorWhatsAppUrl(
                      selectedHotel.owner_phones[0]!,
                      `Hi ${selectedHotel.owner_names[0] ?? ""}, reaching out from Sarai Desk regarding ${selectedHotel.name}.`,
                    );
                    return (
                      <a
                        href={waUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="h-9 px-3 bg-[#15803D] text-white font-mono-tabular text-[10px] font-bold uppercase tracking-[0.1em] inline-flex items-center justify-center hover:bg-[#166534]"
                      >
                        WHATSAPP OWNER →
                      </a>
                    );
                  } catch {
                    return null;
                  }
                })() : null}
              </div>
            </div>
          ) : (
            <div className="p-4 text-[12px] text-[#52525B]">
              Click any marker on the map or a hotel below to inspect owner and usage details.
            </div>
          )}
        </aside>
      </div>

      {/* Duplicate / Overlapping Property Clusters */}
      <section className="space-y-3">
        <div className="border-b-2 border-[#0A0A0A] pb-2 flex items-center justify-between">
          <h3 className="font-mono-tabular text-[12px] font-bold uppercase tracking-[0.12em] text-[#0A0A0A]">
            DUPLICATE / OVERLAPPING PROPERTY CLUSTERS ({data.duplicate_clusters.length})
          </h3>
          <span className="font-mono-tabular text-[10px] text-[#52525B] uppercase">
            3 SIGNALS: PLACE ID · ≤100M GPS · NAME + CITY
          </span>
        </div>

        {data.duplicate_clusters.length === 0 ? (
          <div className="border border-[#D4D4D8] bg-[#FAFAFA] p-5 font-mono-tabular text-[11px] text-[#52525B]">
            No overlapping property claims detected across onboarded hotels.
          </div>
        ) : (
          <div className="space-y-4">
            {data.duplicate_clusters.map((cluster) => (
              <div
                key={cluster.cluster_key}
                className="border-2 border-[#DC2626] bg-[#FEF2F2] p-4 space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="px-2 py-0.5 bg-[#DC2626] text-white font-mono-tabular text-[10px] font-bold uppercase">
                      {REASON_LABEL[cluster.reason]}
                    </span>
                    <span className="px-2 py-0.5 border border-[#991B1B] text-[#991B1B] font-mono-tabular text-[10px] font-bold uppercase">
                      {cluster.confidence} CONFIDENCE
                    </span>
                  </div>
                  {cluster.distance_meters !== null ? (
                    <span className="font-mono-tabular text-[11px] font-bold text-[#991B1B]">
                      DISTANCE: {cluster.distance_meters}m
                    </span>
                  ) : null}
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {cluster.hotels.map((member) => (
                    <button
                      key={member.hotel_id}
                      type="button"
                      onClick={() => setSelectedId(member.hotel_id)}
                      className="text-left border border-[#0A0A0A] bg-white p-3 hover:bg-[#FAFAFA]"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <p className="font-bold text-[14px] text-[#0A0A0A]">{member.name}</p>
                        <span className="font-mono-tabular text-[10px] text-[#52525B]">
                          {member.total_rooms} rm
                        </span>
                      </div>
                      <p className="text-[11px] text-[#52525B] mt-0.5">
                        {member.city}
                        {member.address ? ` · ${member.address}` : ""}
                      </p>
                      <p className="font-mono-tabular text-[10px] text-[#0A0A0A] mt-2">
                        OWNERS: {member.owner_names.join(", ") || "—"} (
                        {member.owner_phones.join(", ") || "no phone"})
                      </p>
                      <p className="font-mono-tabular text-[10px] text-[#52525B] mt-1">
                        7D: {member.checkins_7d} check-ins · {member.qr_scans_7d} QR scans ·{" "}
                        {member.active_staff_count} staff
                      </p>
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Unmapped Hotels Roster */}
      {unmappedHotels.length > 0 ? (
        <section className="space-y-3">
          <div className="border-b-2 border-[#0A0A0A] pb-2">
            <h3 className="font-mono-tabular text-[12px] font-bold uppercase tracking-[0.12em] text-[#0A0A0A]">
              UNMAPPED HOTELS — NO PIN YET ({unmappedHotels.length})
            </h3>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {unmappedHotels.map((h) => (
              <button
                key={h.hotel_id}
                type="button"
                onClick={() => setSelectedId(h.hotel_id)}
                className="text-left border border-[#0A0A0A] bg-white p-3.5 hover:bg-[#FAFAFA]"
              >
                <p className="font-bold text-[14px] text-[#0A0A0A]">{h.name}</p>
                <p className="font-mono-tabular text-[10px] text-[#52525B] mt-0.5 uppercase">
                  {h.city} · {h.total_rooms} RM · {h.checkins_7d} CHECK-INS (7D)
                </p>
                {h.duplicate_reason ? (
                  <span className="inline-block mt-2 px-1.5 py-0.5 bg-[#DC2626] text-white font-mono-tabular text-[9px] font-bold uppercase">
                    {REASON_LABEL[h.duplicate_reason]}
                  </span>
                ) : null}
              </button>
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}
