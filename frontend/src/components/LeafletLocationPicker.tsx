"use client";

import React, { useEffect, useRef } from "react";
import L from "leaflet";
import { useCatalog } from "@/lib/use-catalog";
import type { Ward } from "@/lib/db";
import { stContains } from "@/lib/gis";

interface LeafletLocationPickerProps {
  latitude: number | null;
  longitude: number | null;
  onSelect: (coords: { latitude: number; longitude: number; detectedWard: Ward | null }) => void;
}

const round6 = (n: number) => Math.round(n * 1_000_000) / 1_000_000;

export default function LeafletLocationPicker({
  latitude,
  longitude,
  onSelect,
}: LeafletLocationPickerProps) {
  const { wards } = useCatalog();
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const markerRef = useRef<L.Marker | null>(null);
  const wardsLayerRef = useRef<L.LayerGroup | null>(null);
  const wardsRef = useRef<Ward[]>(wards);
  const onSelectRef = useRef(onSelect);
  wardsRef.current = wards;
  onSelectRef.current = onSelect;

  const pinIcon = useRef<L.DivIcon | null>(null);
  if (!pinIcon.current && typeof window !== "undefined") {
    pinIcon.current = L.divIcon({
      className: "",
      html: `<div style="width:22px;height:22px;border-radius:9999px;background:#1e3a42;border:3px solid #ffffff;box-shadow:0 2px 8px rgba(0,0,0,0.4);"></div>`,
      iconSize: [22, 22],
      iconAnchor: [11, 11],
    });
  }

  const placePin = (lat: number, lng: number, emit: boolean) => {
    const map = mapRef.current;
    if (!map || !pinIcon.current) return;
    const rLat = round6(lat);
    const rLng = round6(lng);
    if (!markerRef.current) {
      const m = L.marker([rLat, rLng], { icon: pinIcon.current, draggable: true }).addTo(map);
      m.on("dragend", () => {
        const pos = m.getLatLng();
        const detectedWard = wardsRef.current.find((w) => stContains(w.polygon, [pos.lng, pos.lat])) ?? null;
        onSelectRef.current({ latitude: round6(pos.lat), longitude: round6(pos.lng), detectedWard });
      });
      markerRef.current = m;
    } else {
      markerRef.current.setLatLng([rLat, rLng]);
    }
    if (emit) {
      const detectedWard = wardsRef.current.find((w) => stContains(w.polygon, [rLng, rLat])) ?? null;
      onSelectRef.current({ latitude: rLat, longitude: rLng, detectedWard });
    }
  };

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    const startLat = latitude ?? 12.9716;
    const startLng = longitude ?? 77.5946;
    const map = L.map(containerRef.current, {
      center: [startLat, startLng],
      zoom: latitude !== null && longitude !== null ? 16 : 12,
      minZoom: 10,
      maxZoom: 19,
    });

    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      attribution: "&copy; OpenStreetMap contributors",
      maxZoom: 19,
    }).addTo(map);

    wardsLayerRef.current = L.layerGroup().addTo(map);

    map.on("click", (e: L.LeafletMouseEvent) => {
      placePin(e.latlng.lat, e.latlng.lng, true);
    });

    mapRef.current = map;
    if (latitude !== null && longitude !== null) {
      placePin(latitude, longitude, false);
    }

    setTimeout(() => map.invalidateSize(), 150);

    return () => {
      map.remove();
      mapRef.current = null;
      markerRef.current = null;
      wardsLayerRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Draw subtle ward outlines so roads underneath stay completely legible
  useEffect(() => {
    const group = wardsLayerRef.current;
    if (!group) return;
    group.clearLayers();
    for (const w of wards) {
      const latLngs = w.polygon.map(([lng, lat]) => [lat, lng] as [number, number]);
      L.polygon(latLngs, {
        color: "#1e3a42",
        weight: 1.5,
        dashArray: "4, 4",
        fillColor: "#1e3a42",
        fillOpacity: 0.05,
        interactive: false,
      }).addTo(group);
    }
  }, [wards]);

  // Keep pin synced when coordinates change externally (EXIF, GPS, or address lookup)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || latitude === null || longitude === null || !Number.isFinite(latitude) || !Number.isFinite(longitude)) return;
    placePin(latitude, longitude, false);
    const cur = map.getCenter();
    if (Math.abs(cur.lat - latitude) > 0.0005 || Math.abs(cur.lng - longitude) > 0.0005) {
      map.setView([latitude, longitude], Math.max(map.getZoom(), 15));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [latitude, longitude]);

  const jumpToWard = (w: Ward) => {
    const map = mapRef.current;
    if (!map) return;
    const latLngs = w.polygon.map(([lng, lat]) => [lat, lng] as [number, number]);
    map.fitBounds(L.latLngBounds(latLngs), { padding: [24, 24], maxZoom: 15 });
  };

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-xs font-medium text-slate-600 mr-1">Jump to area:</span>
        {wards.slice(0, 10).map((w) => (
          <button
            key={w.ward_id}
            type="button"
            onClick={() => jumpToWard(w)}
            className="text-xs px-2.5 py-1 rounded-full border border-slate-200 bg-white hover:bg-slate-100 text-slate-700"
          >
            {w.name}
          </button>
        ))}
      </div>
      <div
        ref={containerRef}
        className="w-full h-72 rounded-xl border border-slate-300 overflow-hidden bg-slate-100"
      />
      <p className="text-xs text-slate-500">
        Zoom/pan to your street and click anywhere on the map (or drag the pin) to set the exact tree location.
      </p>
    </div>
  );
}
