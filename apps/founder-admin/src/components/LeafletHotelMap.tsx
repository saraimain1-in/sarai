"use client";

import { useCallback, useEffect, useRef } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import type { FounderMapHotelRow } from "@sarai/shared";

interface LeafletHotelMapProps {
  hotels: FounderMapHotelRow[];
  selectedHotelId: string | null;
  onSelectHotel: (hotel: FounderMapHotelRow) => void;
}

const DEFAULT_CENTER: [number, number] = [30.4271, 78.2412]; // Dhanaulti, Uttarakhand

function createSharpMarkerIcon(hotel: FounderMapHotelRow, selected: boolean): L.DivIcon {
  const isDup = Boolean(hotel.duplicate_cluster_key);
  const bg = isDup ? "#DC2626" : hotel.is_at_risk_3d ? "#D97706" : "#15803D";
  const ring = selected ? "box-shadow:0 0 0 3px #0A0A0A;" : isDup ? "box-shadow:0 0 0 2px #FFFFFF, 0 0 0 4px #DC2626;" : "";
  const size = selected ? 18 : 14;
  return L.divIcon({
    className: "",
    html: `<div style="width:${size}px;height:${size}px;background:${bg};border:2px solid #FFFFFF;border-radius:0px;${ring}"></div>`,
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
  });
}

export function LeafletHotelMap({
  hotels,
  selectedHotelId,
  onSelectHotel,
}: LeafletHotelMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const markersLayerRef = useRef<L.LayerGroup | null>(null);
  const fittedIdsKeyRef = useRef<string>("");
  const lastPannedIdRef = useRef<string | null>(null);

  const fitVisibleHotels = useCallback((rows: FounderMapHotelRow[]) => {
    const map = mapRef.current;
    if (!map) return;
    const mapped = rows.filter(
      (h): h is FounderMapHotelRow & { latitude: number; longitude: number } =>
        h.latitude !== null && h.longitude !== null,
    );
    if (mapped.length === 1) {
      map.setView([mapped[0]!.latitude, mapped[0]!.longitude], 14);
    } else if (mapped.length > 1) {
      const bounds: Array<[number, number]> = mapped.map((h) => [h.latitude, h.longitude]);
      map.fitBounds(bounds, { padding: [36, 36], maxZoom: 15 });
    }
  }, []);

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = L.map(containerRef.current, {
      center: DEFAULT_CENTER,
      zoom: 11,
      zoomControl: true,
      scrollWheelZoom: true,
    });

    L.tileLayer("https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png", {
      attribution: "&copy; OpenStreetMap &copy; CARTO",
      subdomains: "abcd",
      maxZoom: 19,
    }).addTo(map);

    markersLayerRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;

    return () => {
      map.remove();
      mapRef.current = null;
      markersLayerRef.current = null;
      fittedIdsKeyRef.current = "";
      lastPannedIdRef.current = null;
    };
  }, []);

  // Render markers and auto-fit ONLY when the set of visible mapped hotel IDs changes
  useEffect(() => {
    const map = mapRef.current;
    const layer = markersLayerRef.current;
    if (!map || !layer) return;

    layer.clearLayers();
    const mapped = hotels.filter(
      (h): h is FounderMapHotelRow & { latitude: number; longitude: number } =>
        h.latitude !== null && h.longitude !== null,
    );

    for (const hotel of mapped) {
      const marker = L.marker([hotel.latitude, hotel.longitude], {
        icon: createSharpMarkerIcon(hotel, hotel.hotel_id === selectedHotelId),
      });
      marker.on("click", () => onSelectHotel(hotel));
      marker.bindTooltip(
        `<div style="font-family:monospace;font-size:11px;font-weight:700;padding:2px 4px;color:#0A0A0A;">${hotel.name.replace(/</g, "&lt;")}${hotel.duplicate_cluster_key ? " [DUP]" : ""}</div>`,
        { direction: "top", offset: [0, -8] },
      );
      marker.addTo(layer);
    }

    const idsKey = mapped
      .map((h) => h.hotel_id)
      .sort()
      .join(",");
    if (idsKey && idsKey !== fittedIdsKeyRef.current) {
      fitVisibleHotels(mapped);
      fittedIdsKeyRef.current = idsKey;
    }
  }, [fitVisibleHotels, hotels, onSelectHotel, selectedHotelId]);

  // Gently pan (without resetting zoom) when selectedHotelId changes
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !selectedHotelId || selectedHotelId === lastPannedIdRef.current) return;
    const selected = hotels.find((h) => h.hotel_id === selectedHotelId);
    if (selected && selected.latitude !== null && selected.longitude !== null) {
      map.panTo([selected.latitude, selected.longitude], { animate: true });
      lastPannedIdRef.current = selectedHotelId;
    }
  }, [hotels, selectedHotelId]);

  return (
    <div className="relative w-full h-[460px] border-2 border-[#0A0A0A] bg-[#F4F4F5]">
      <div ref={containerRef} className="w-full h-full z-0" />
      <button
        type="button"
        onClick={() => fitVisibleHotels(hotels)}
        className="absolute top-3 right-3 z-[400] h-8 px-3 bg-[#0A0A0A] text-white border border-[#0A0A0A] font-mono-tabular text-[10px] font-bold uppercase tracking-[0.12em] hover:bg-white hover:text-[#0A0A0A]"
      >
        FIT ALL
      </button>
      <div className="absolute bottom-3 left-3 z-[400] bg-white border border-[#0A0A0A] px-3 py-2 flex flex-wrap gap-3 font-mono-tabular text-[10px] font-bold uppercase tracking-[0.06em]">
        <span className="flex items-center gap-1.5">
          <span className="inline-block w-2.5 h-2.5 bg-[#15803D]" /> HEALTHY
        </span>
        <span className="flex items-center gap-1.5">
          <span className="inline-block w-2.5 h-2.5 bg-[#D97706]" /> AT RISK 3D+
        </span>
        <span className="flex items-center gap-1.5">
          <span className="inline-block w-2.5 h-2.5 bg-[#DC2626] ring-1 ring-[#DC2626] ring-offset-1" /> DUPLICATE CLUSTER
        </span>
      </div>
    </div>
  );
}
