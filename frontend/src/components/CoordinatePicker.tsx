"use client";

import React, { useState, useEffect, useMemo, useRef } from "react";
import type { Ward } from "@/lib/db";
import { useCatalog } from "@/lib/use-catalog";
import { stContains, LngLat } from "@/lib/gis";
import { CheckCircle2, AlertCircle, Crosshair } from "lucide-react";

interface CoordinatePickerProps {
  initialLat?: number;
  initialLng?: number;
  emitOnMount?: boolean;
  onCoordinatesChange: (coords: {
    latitude: number;
    longitude: number;
    detectedWard: Ward | null;
  }) => void;
}

const round6 = (n: number) => Math.round(n * 1_000_000) / 1_000_000;

export default function CoordinatePicker({
  initialLat = 12.9716,
  initialLng = 77.5946,
  emitOnMount = true,
  onCoordinatesChange
}: CoordinatePickerProps) {
  const { wards } = useCatalog();
  const [lat, setLat] = useState(initialLat);
  const [lng, setLng] = useState(initialLng);
  const initializedRef = useRef(false);
  const interactedRef = useRef(emitOnMount);

  const mapBbox = useMemo(() => {
    const fallback = { minLng: 77.56, maxLng: 77.66, minLat: 12.92, maxLat: 13.02 };
    if (wards.length === 0) return fallback;

    let minLng = Infinity;
    let maxLng = -Infinity;
    let minLat = Infinity;
    let maxLat = -Infinity;

    for (const w of wards) {
      for (const [pLng, pLat] of w.polygon) {
        if (pLng < minLng) minLng = pLng;
        if (pLng > maxLng) maxLng = pLng;
        if (pLat < minLat) minLat = pLat;
        if (pLat > maxLat) maxLat = pLat;
      }
    }

    if (!Number.isFinite(minLng) || !Number.isFinite(minLat)) return fallback;

    const lngPad = (maxLng - minLng || 0.01) * 0.05;
    const latPad = (maxLat - minLat || 0.01) * 0.05;
    return {
      minLng: minLng - lngPad,
      maxLng: maxLng + lngPad,
      minLat: minLat - latPad,
      maxLat: maxLat + latPad
    };
  }, [wards]);

  // When wards first loads and the current point is outside all of them, snap once to the first ward's centroid
  useEffect(() => {
    if (initializedRef.current || wards.length === 0) return;
    initializedRef.current = true;
    const point: LngLat = [lng, lat];
    if (!wards.some((w) => stContains(w.polygon, point)) && wards[0]?.centroid) {
      setLat(round6(wards[0].centroid[1]));
      setLng(round6(wards[0].centroid[0]));
    }
  }, [wards, lat, lng]);

  // Find containing ward via PostGIS ST_Contains
  const detectedWard = useMemo(() => {
    const point: LngLat = [lng, lat];
    return wards.find((w) => stContains(w.polygon, point)) ?? null;
  }, [wards, lat, lng]);
  const isContained = detectedWard !== null;

  useEffect(() => {
    if (!interactedRef.current) return;
    onCoordinatesChange({ latitude: lat, longitude: lng, detectedWard });
  }, [lat, lng, detectedWard]);

  const handleMapClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = (e.clientX - rect.left) / rect.width; // 0 to 1
    const y = (e.clientY - rect.top) / rect.height; // 0 to 1

    const newLng = mapBbox.minLng + x * (mapBbox.maxLng - mapBbox.minLng);
    // Y is inverted in SVG/pixels vs latitude
    const newLat = mapBbox.maxLat - y * (mapBbox.maxLat - mapBbox.minLat);

    interactedRef.current = true;
    setLat(round6(newLat));
    setLng(round6(newLng));
  };

  // Map coords to pixel percentages
  const markerX = ((lng - mapBbox.minLng) / (mapBbox.maxLng - mapBbox.minLng)) * 100;
  const markerY = ((mapBbox.maxLat - lat) / (mapBbox.maxLat - mapBbox.minLat)) * 100;

  return (
    <div className="space-y-4">
      {/* Preset Pills */}
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-xs font-semibold text-gray-500 mr-1 flex items-center gap-1">
          <Crosshair className="w-3.5 h-3.5 text-slate-700" />
          Quick Pick:
        </span>
        {wards.map((w) => {
          const cLng = round6(w.centroid[0]);
          const cLat = round6(w.centroid[1]);
          const isActive = lat === cLat && lng === cLng;
          return (
            <button
              key={w.ward_id}
              type="button"
              onClick={() => {
                interactedRef.current = true;
                setLat(cLat);
                setLng(cLng);
              }}
              className={`min-h-10 sm:min-h-0 text-xs px-3 sm:px-2.5 py-1.5 sm:py-1 rounded-full border transition-all ${
                isActive
                  ? "bg-slate-900 text-white border-slate-900 shadow-xs font-bold"
                  : "bg-gray-50 text-gray-700 border-gray-200 hover:bg-gray-100"
              }`}
            >
              {w.name}
            </button>
          );
        })}
      </div>

      {/* Interactive Mini-Map Canvas */}
      <div
        onClick={handleMapClick}
        className="relative w-full h-56 rounded-xl border border-gray-300 bg-slate-950 overflow-hidden cursor-crosshair select-none group shadow-inner"
      >
        {/* Radar & Grid Background */}
        <div className="absolute inset-0 opacity-20 bg-[radial-gradient(#94a3b8_1px,transparent_1px)] [background-size:16px_16px]" />
        
        {/* Render Ward Geofence Polygons */}
        <svg
          viewBox={`${mapBbox.minLng} ${mapBbox.minLat} ${mapBbox.maxLng - mapBbox.minLng} ${mapBbox.maxLat - mapBbox.minLat}`}
          className="absolute inset-0 w-full h-full transform scale-y-[-1] pointer-events-none"
        >
          {wards.map((w) => {
            const isMatch = w.ward_id === detectedWard?.ward_id;
            const pts = w.polygon.map(([x, y]) => `${x},${y}`).join(" ");
            return (
              <polygon
                key={w.ward_id}
                points={pts}
                fill={isMatch ? "#475569" : "#ffffff"}
                fillOpacity={isMatch ? 0.35 : 0.08}
                stroke={isMatch ? "#94a3b8" : "#cbd5e1"}
                strokeWidth={isMatch ? "0.0015" : "0.0008"}
                strokeDasharray={isMatch ? "none" : "0.002 0.002"}
              />
            );
          })}
        </svg>

        {/* Reticle Target Marker */}
        <div
          style={{ left: `${markerX}%`, top: `${markerY}%` }}
          className="absolute -translate-x-1/2 -translate-y-1/2 pointer-events-none z-20 flex flex-col items-center"
        >
          <div className="relative">
            <div className="w-5 h-5 rounded-full bg-slate-800 border-2 border-white shadow-lg flex items-center justify-center">
              <div className="w-1.5 h-1.5 rounded-full bg-white" />
            </div>
          </div>
          <span className="text-xs font-mono font-bold bg-black/90 text-white px-1.5 py-0.5 rounded shadow mt-1 whitespace-nowrap">
            ST_Point({lng.toFixed(4)}, {lat.toFixed(4)})
          </span>
        </div>

        {/* Top-Right HUD Badge */}
        <div className="absolute top-2.5 right-2.5 z-10 flex items-center gap-2">
          <span className="text-xs font-mono px-2 py-0.5 rounded-full bg-slate-900/90 text-slate-300 border border-slate-700 backdrop-blur-xs flex items-center gap-1.5">
            <span className="w-1.5 h-1.5 rounded-full bg-slate-400"></span>
            CRS: EPSG:4326
          </span>
        </div>

        {/* Bottom Helper Bar */}
        <div className="absolute bottom-2 inset-x-2 flex flex-wrap items-center justify-between gap-1 text-xs text-gray-300 bg-black/75 backdrop-blur-md px-3 py-1.5 rounded-lg border border-white/10 pointer-events-none font-mono">
          <span>Click anywhere to drop coordinates</span>
          <span className="text-slate-300 font-bold">PostGIS GiST Active</span>
        </div>
      </div>

      {/* Coordinate & Ward Status Telemetry Row */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="p-3 bg-gray-50 border border-gray-200 rounded-lg">
          <div className="text-xs font-mono text-gray-500 uppercase">Latitude</div>
          <input
            type="number"
            step="0.0001"
            value={lat}
            onChange={(e) => {
              interactedRef.current = true;
              setLat(parseFloat(e.target.value) || 0);
            }}
            className="w-full font-mono text-base sm:text-sm font-bold bg-transparent border-none p-0 focus:outline-hidden text-gray-900"
          />
        </div>

        <div className="p-3 bg-gray-50 border border-gray-200 rounded-lg">
          <div className="text-xs font-mono text-gray-500 uppercase">Longitude</div>
          <input
            type="number"
            step="0.0001"
            value={lng}
            onChange={(e) => {
              interactedRef.current = true;
              setLng(parseFloat(e.target.value) || 0);
            }}
            className="w-full font-mono text-base sm:text-sm font-bold bg-transparent border-none p-0 focus:outline-hidden text-gray-900"
          />
        </div>

        <div className={`p-3 rounded-lg border flex flex-col justify-center ${
          isContained ? "bg-slate-50 border-slate-200 text-slate-900" : "bg-amber-50 border-amber-200 text-amber-950"
        }`}>
          <div className="text-xs font-mono uppercase flex items-center gap-1">
            {isContained ? (
              <>
                <CheckCircle2 className="w-3 h-3 text-slate-700" />
                <span className="text-slate-800 font-bold">ST_Contains = TRUE</span>
              </>
            ) : (
              <>
                <AlertCircle className="w-3 h-3 text-amber-700" />
                <span className="text-amber-800 font-bold">ST_Contains = FALSE</span>
              </>
            )}
          </div>
          <div className="text-xs font-bold truncate mt-0.5">
            {detectedWard ? `${detectedWard.name} (${detectedWard.ward_id.toUpperCase()})` : "Outside every ward in your scope"}
          </div>
        </div>
      </div>
    </div>
  );
}

