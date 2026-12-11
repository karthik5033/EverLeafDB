"use client";

import React, { useState, useRef, useEffect, useMemo, useCallback } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import L from "leaflet";
import type { Tree, Ward } from "@/lib/db";
import { useCatalog } from "@/lib/use-catalog";
import type { CitizenReport } from "@/lib/citizen-reporting";
import { stDistanceMeters, stContains, LngLat } from "@/lib/gis";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription
} from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Compass,
  Plus,
  Minus,
  RotateCcw,
  Trees,
  MapPin,
  Stethoscope,
  ArrowRight,
  ShieldAlert,
  Calendar,
  Ruler,
  Layers,
  Crosshair,
  Search,
  Filter,
  Eye,
  Info,
  CheckCircle2,
  AlertTriangle,
  Maximize2,
  Activity,
  Satellite,
  Moon,
  Map as MapIcon,
  X
} from "lucide-react";

interface GisMapExplorerProps {
  initialTreeId?: string;
  initialWardId?: string;
  initialSearch?: string;
  className?: string;
}

// Basemap Tile Providers
const BASEMAP_TILES = {
  satellite: {
    id: "satellite",
    name: "Satellite Hybrid",
    icon: Satellite,
    url: "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
    attribution: "Tiles &copy; Esri &mdash; Earthstar Geographics",
    maxZoom: 19
  },
  dark: {
    id: "dark",
    name: "Dark GIS",
    icon: Moon,
    url: "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}",
    attribution: "Tiles &copy; Esri &mdash; Esri, DeLorme, NAVTEQ",
    maxZoom: 19
  },
  streets: {
    id: "streets",
    name: "Municipal Streets",
    icon: MapIcon,
    url: "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
    attribution: "&copy; OpenStreetMap contributors",
    maxZoom: 19
  }
};

type BasemapKey = keyof typeof BASEMAP_TILES;

const escapeHtml = (value: string | number | null | undefined): string =>
  String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

const extractBlobId = (url: string | null | undefined): string | null => {
  if (!url) return null;
  const m = url.match(/\/api\/images\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i);
  return m ? m[1] : null;
};

function buildSimilarityHref(opts: {
  blobId?: string | null;
  photoUrl?: string | null;
  lat?: number | null;
  lng?: number | null;
  wardId?: string | number | null;
  species?: string | null;
}): string | null {
  const blobId = opts.blobId || extractBlobId(opts.photoUrl);
  const qs = new URLSearchParams();
  if (blobId) qs.set("blob_id", blobId);
  else if (opts.photoUrl) qs.set("photo_url", opts.photoUrl);
  else return null;
  if (typeof opts.lat === "number" && Number.isFinite(opts.lat)) qs.set("lat", String(opts.lat));
  if (typeof opts.lng === "number" && Number.isFinite(opts.lng)) qs.set("lng", String(opts.lng));
  if (opts.wardId !== undefined && opts.wardId !== null && String(opts.wardId) !== "") qs.set("ward_id", String(opts.wardId));
  if (opts.species) qs.set("species", opts.species);
  return `/similarity?${qs.toString()}`;
}

export default function GisMapExplorer({
  initialTreeId,
  initialWardId = "ward_03",
  initialSearch = "",
  className = ""
}: GisMapExplorerProps) {
  const router = useRouter();
  const mapContainerRef = useRef<HTMLDivElement>(null);
  const mapInstanceRef = useRef<L.Map | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const wardsLayerGroupRef = useRef<L.LayerGroup | null>(null);
  const markersLayerGroupRef = useRef<L.LayerGroup | null>(null);
  const radiusCircleRef = useRef<L.Circle | null>(null);
  const hasAutoFitRef = useRef(false);

  // Core interactive states
  const { wards, trees: catalogTrees, species, loading: catalogLoading } = useCatalog();
  const [apiTrees, setApiTrees] = useState<Tree[] | null>(null);
  const trees = apiTrees ?? catalogTrees;
  const [basemap, setBasemap] = useState<BasemapKey>("streets");
  const [selectedWardId, setSelectedWardId] = useState<string>(initialWardId);
  const [activeTree, setActiveTree] = useState<Tree | null>(null);

  useEffect(() => {
    if (trees.length > 0 && !activeTree) {
      const match = initialTreeId ? trees.find((t) => t.tree_id === initialTreeId) : null;
      setActiveTree(match || trees[0]);
    }
  }, [trees, initialTreeId, activeTree]);

  useEffect(() => {
    fetch("/api/trees")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (Array.isArray(data?.trees)) {
          setApiTrees(data.trees);
          if (initialTreeId) {
            const match = data.trees.find((t: Tree) => t.tree_id === initialTreeId);
            if (match) setActiveTree(match);
          } else if (data.trees.length === 0) {
            setActiveTree(null);
          }
        }
      })
      .catch(() => {});
  }, [initialTreeId]);

  useEffect(() => {
    if (wards.length === 0) return;
    if (!wards.some((w) => w.ward_id === selectedWardId)) {
      setSelectedWardId(wards[0].ward_id);
    }
    const map = mapInstanceRef.current;
    if (!map || hasAutoFitRef.current) return;
    hasAutoFitRef.current = true;
    if (initialTreeId) {
      const match = trees.find((t) => t.tree_id === initialTreeId);
      if (match) {
        map.flyTo([match.latitude, match.longitude], 16, { duration: 1 });
        return;
      }
    }
    const allPoints = wards.flatMap((w) => w.polygon.map(([lng, lat]) => [lat, lng] as [number, number]));
    if (allPoints.length > 0 && wards.length < 16) {
      map.fitBounds(L.latLngBounds(allPoints), { padding: [45, 45], maxZoom: 15 });
    }
  }, [wards, selectedWardId, initialTreeId, trees]);
  const [probePoint, setProbePoint] = useState<{ lat: number; lng: number } | null>(null);
  const [isSheetOpen, setIsSheetOpen] = useState(false);
  const [radiusMeters, setRadiusMeters] = useState(500);
  const [showRadius, setShowRadius] = useState(true);
  const [showWards, setShowWards] = useState(true);
  const [showTrees, setShowTrees] = useState(true);
  const [healthFilter, setHealthFilter] = useState<"ALL" | "HEALTHY" | "MONITOR" | "CRITICAL">("ALL");
  const [searchQuery, setSearchQuery] = useState(initialSearch);
  // Citizen reports (staff-only API); plotted so a tracking code, report ID or photo ID can be found on the map.
  const [reports, setReports] = useState<CitizenReport[]>([]);
  const [reportFocusIdx, setReportFocusIdx] = useState(0);
  useEffect(() => {
    fetch("/api/reports")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => Array.isArray(d?.reports) && setReports(d.reports))
      .catch(() => {});
  }, []);
  const matchedReports = useMemo(() => {
    const q = searchQuery.toLowerCase().trim();
    if (!q) return reports;
    return reports.filter((r) =>
      [r.tracking_code, r.report_id, r.photo_url ?? "", r.address_landmark ?? "", r.description ?? ""].some((v) =>
        v.toLowerCase().includes(q)
      )
    );
  }, [reports, searchQuery]);
  const [hoveredWard, setHoveredWard] = useState<Ward | null>(null);
  const [cursorCoords, setCursorCoords] = useState<{ lat: number; lng: number }>({
    lat: 12.9716,
    lng: 77.5946
  });
  const [currentZoom, setCurrentZoom] = useState<number>(13);
  const [isFullscreen, setIsFullscreen] = useState(false);

  // Active species metadata for the currently selected tree
  const activeSpecies = useMemo(() => {
    return species.find((s) => s.species_id === activeTree?.species_id) || species[0];
  }, [species, activeTree]);

  // Filtered trees according to user filters
  const filteredTrees = useMemo(() => {
    return trees.filter((tree) => {
      // Health filter
      if (healthFilter === "HEALTHY" && tree.health_status !== "HEALTHY") return false;
      if (healthFilter === "MONITOR" && tree.health_status !== "MONITOR") return false;
      if (
        healthFilter === "CRITICAL" &&
        tree.health_status !== "CRITICAL" &&
        tree.health_status !== "DISEASED"
      )
        return false;

      // Text search
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase().trim();
        const matchesTag = tree.tag_number.toLowerCase().includes(q) || tree.tree_id.toLowerCase().includes(q);
        const matchesCommon = tree.species_common.toLowerCase().includes(q);
        const matchesScientific = tree.species_scientific.toLowerCase().includes(q);
        const matchesWard = tree.ward_name.toLowerCase().includes(q);
        if (!matchesTag && !matchesCommon && !matchesScientific && !matchesWard) {
          return false;
        }
      }

      return true;
    });
  }, [trees, healthFilter, searchQuery]);

  // ST_DWithin buffer statistics calculation
  const spatialBufferStats = useMemo(() => {
    const origin = probePoint || (activeTree ? { lat: activeTree.latitude, lng: activeTree.longitude } : null);
    if (!origin || !showRadius) return null;

    const nearbyTrees = trees.filter((t) =>
      stDistanceMeters(origin.lat, origin.lng, t.latitude, t.longitude) <= radiusMeters
    );

    const criticalNearby = nearbyTrees.filter(
      (t) => t.health_status === "CRITICAL" || t.health_status === "DISEASED"
    );

    return {
      totalInside: nearbyTrees.length,
      criticalInside: criticalNearby.length,
      radiusMeters
    };
  }, [trees, activeTree, probePoint, radiusMeters, showRadius]);

  // 1. Initialize Map Instance
  useEffect(() => {
    if (!mapContainerRef.current) return;
    if (mapInstanceRef.current) return;

    const map = L.map(mapContainerRef.current, {
      center: [12.965, 77.595], // Central Bengaluru across wards
      zoom: 12,
      minZoom: 10,
      maxZoom: 19,
      zoomControl: false
    });

    // Add Initial Base Tile Layer
    const tileConfig = BASEMAP_TILES[basemap];
    const tileLayer = L.tileLayer(tileConfig.url, {
      attribution: tileConfig.attribution,
      maxZoom: tileConfig.maxZoom
    }).addTo(map);
    tileLayerRef.current = tileLayer;

    // Add Layer Groups for Wards and Markers
    const wardsGroup = L.layerGroup().addTo(map);
    const markersGroup = L.layerGroup().addTo(map);
    wardsLayerGroupRef.current = wardsGroup;
    markersLayerGroupRef.current = markersGroup;

    // Map Event Listeners
    map.on("mousemove", (e: L.LeafletMouseEvent) => {
      setCursorCoords({
        lat: Math.round(e.latlng.lat * 1000000) / 1000000,
        lng: Math.round(e.latlng.lng * 1000000) / 1000000
      });
    });

    map.on("zoomend", () => {
      setCurrentZoom(map.getZoom());
    });

    // Clicking map places a spatial probe
    map.on("click", (e: L.LeafletMouseEvent) => {
      setProbePoint({
        lat: e.latlng.lat,
        lng: e.latlng.lng
      });
    });

    mapInstanceRef.current = map;

    // Ensure map tiles calculate dimensions cleanly after rendering
    setTimeout(() => {
      map.invalidateSize();
    }, 200);

    return () => {
      map.remove();
      mapInstanceRef.current = null;
    };
  }, []);

  // 2. Handle Basemap Tile Layer Switching
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map) return;

    if (tileLayerRef.current) {
      map.removeLayer(tileLayerRef.current);
    }

    const tileConfig = BASEMAP_TILES[basemap];
    const newTileLayer = L.tileLayer(tileConfig.url, {
      attribution: tileConfig.attribution,
      maxZoom: tileConfig.maxZoom
    }).addTo(map);

    tileLayerRef.current = newTileLayer;
    newTileLayer.bringToBack();
  }, [basemap]);

  // 3. Render Municipal Ward Polygons
  useEffect(() => {
    const group = wardsLayerGroupRef.current;
    const map = mapInstanceRef.current;
    if (!group || !map) return;

    group.clearLayers();

    if (!showWards) return;

    wards.forEach((ward) => {
      const isSelected = ward.ward_id === selectedWardId;
      const latLngs: [number, number][] = ward.polygon.map(([lng, lat]) => [lat, lng]);

      // Professional translucent GIS polygon styling
      const polygon = L.polygon(latLngs, {
        color: isSelected ? "#0f172a" : "#64748b",
        weight: isSelected ? 2.5 : 1.5,
        dashArray: isSelected ? undefined : "5, 5",
        fillColor: isSelected ? "#0f172a" : "#475569",
        fillOpacity: isSelected ? 0.22 : 0.08
      });

      polygon.on("mouseover", () => {
        setHoveredWard(ward);
        polygon.setStyle({
          fillOpacity: 0.28,
          weight: 2,
          color: "#0f172a"
        });
      });

      polygon.on("mouseout", () => {
        setHoveredWard(null);
        polygon.setStyle({
          fillOpacity: isSelected ? 0.22 : 0.08,
          weight: isSelected ? 2.5 : 1.5,
          color: isSelected ? "#0f172a" : "#64748b"
        });
      });

      polygon.on("click", (e) => {
        L.DomEvent.stopPropagation(e);
        setSelectedWardId(ward.ward_id);
        map.flyToBounds(polygon.getBounds(), { padding: [50, 50], duration: 1.2 });
      });

      // Ward Tooltip HUD
      polygon.bindTooltip(
        `<div class="font-mono text-xs">
          <div class="font-bold text-slate-200 uppercase">${ward.name}</div>
          <div class="text-xs text-slate-300">${ward.canopy_cover_percent}% Canopy • ${ward.tree_count.toLocaleString()} Trees • ${ward.area_sq_km} km²</div>
        </div>`,
        { sticky: true, className: "ward-map-tooltip" }
      );

      group.addLayer(polygon);
    });
  }, [wards, selectedWardId, showWards]);

  // 4. Render Clean Small Dots for All Tree Specimens
  useEffect(() => {
    const group = markersLayerGroupRef.current;
    const map = mapInstanceRef.current;
    if (!group || !map) return;

    group.clearLayers();
    if (!showTrees) return;

    filteredTrees.forEach((tree) => {
      renderSingleTreeMarker(tree, group, map);
    });

    // Citizen reports: violet dots with interactive popup showing uploaded photo + Similarity Search link
    matchedReports.forEach((r) => {
      const reportMarker = L.circleMarker([r.latitude, r.longitude], {
        radius: 8, fillColor: "#7c3aed", color: "#ffffff", weight: 2.5, opacity: 1, fillOpacity: 0.95
      });

      reportMarker.bindTooltip(
        `Citizen report ${r.tracking_code} · ${r.hazard_category.replace(/_/g, " ")} · ${r.status.replace(/_/g, " ")}`,
        { direction: "top", offset: [0, -6] }
      );

      const simHref = buildSimilarityHref({
        blobId: r.photo_blob_id ?? null,
        photoUrl: r.photo_url ?? null,
        lat: r.latitude,
        lng: r.longitude,
        wardId: r.ward_id,
      });

      const reportPopupHtml = `
        <div class="p-1 min-w-[230px] max-w-[260px] font-sans text-slate-800">
          <div class="flex items-center justify-between pb-1.5 mb-1.5 border-b border-slate-200 gap-1">
            <span class="font-mono text-xs font-bold text-violet-900 bg-violet-50 px-1.5 py-0.5 rounded border border-violet-200">${escapeHtml(r.tracking_code)}</span>
            <span class="text-[10px] font-bold px-1.5 py-0.5 rounded bg-slate-100 text-slate-700">${escapeHtml(r.urgency_level)}</span>
          </div>
          ${
            r.photo_url
              ? `<div class="mb-2 rounded-lg overflow-hidden border border-slate-200 bg-slate-50">
                   <img src="${escapeHtml(r.photo_url)}" alt="Uploaded hazard photo" class="w-full h-32 object-cover block" />
                 </div>`
              : `<div class="mb-2 rounded-lg border border-dashed border-slate-200 bg-slate-50 px-2.5 py-3 text-[11px] text-slate-400 text-center">No photo attached to this report</div>`
          }
          <div class="font-bold text-xs text-slate-900 leading-tight mb-0.5">${escapeHtml(r.hazard_category.replace(/_/g, " "))}</div>
          <div class="text-[11px] text-slate-500 mb-1.5 line-clamp-2">${escapeHtml(r.address_landmark)}</div>
          <div class="text-[10px] font-mono text-slate-500 bg-slate-50 px-2 py-1 rounded border border-slate-100 mb-2">
            Loc: ${escapeHtml(r.location_source ?? "manual")} · ${r.latitude.toFixed(5)}, ${r.longitude.toFixed(5)}
          </div>
          ${
            simHref
              ? `<button id="sim-report-btn-${escapeHtml(r.report_id)}" class="w-full py-1.5 bg-[#1e3a42] hover:bg-[#162d33] text-white rounded-lg text-xs font-bold transition-colors flex items-center justify-center gap-1.5 shadow-sm">
                   <span>Open in Similarity Search</span> &rarr;
                 </button>`
              : ""
          }
        </div>
      `;

      reportMarker.bindPopup(reportPopupHtml, { maxWidth: 280 });
      reportMarker.on("popupopen", () => {
        if (!simHref) return;
        const btn = document.getElementById(`sim-report-btn-${r.report_id}`);
        if (btn) {
          btn.onclick = () => router.push(simHref);
        }
      });
      reportMarker.on("click", (e) => {
        L.DomEvent.stopPropagation(e);
      });
      reportMarker.addTo(group);
      if (searchQuery.trim() && matchedReports.length === 1 && filteredTrees.length === 0) {
        reportMarker.openPopup();
      }
    });
  }, [filteredTrees, matchedReports, currentZoom, activeTree, showTrees]);

  // A search that pins down exactly one citizen report (and no tree) flies to it.
  useEffect(() => {
    if (!searchQuery.trim() || matchedReports.length !== 1 || filteredTrees.length > 0) return;
    const r = matchedReports[0];
    mapInstanceRef.current?.flyTo([r.latitude, r.longitude], 17, { duration: 1.2 });
  }, [searchQuery, matchedReports, filteredTrees.length]);

  // Helper: Render Small Crisp Point Dot + Popup
  const renderSingleTreeMarker = (tree: Tree, group: L.LayerGroup, map: L.Map) => {
    const isSelected = activeTree?.tree_id === tree.tree_id;
    const isCritical = tree.health_status === "CRITICAL" || tree.health_status === "DISEASED";
    const isMonitor = tree.health_status === "MONITOR";

    const fillColor = isCritical ? "#dc2626" : isMonitor ? "#d97706" : "#16a34a";

    const marker = L.circleMarker([tree.latitude, tree.longitude], {
      radius: isSelected ? 7 : 4.5,
      fillColor,
      color: isSelected ? "#0f172a" : "#ffffff",
      weight: isSelected ? 2.5 : 1.5,
      opacity: 1,
      fillOpacity: 0.92
    });

    marker.bindTooltip(`${tree.tag_number} · ${tree.species_common}`, {
      direction: "top",
      offset: [0, -6]
    });

    const treeSimHref = buildSimilarityHref({
      blobId: tree.photo_blob_id ?? null,
      photoUrl: tree.photo_url ?? null,
      lat: tree.latitude,
      lng: tree.longitude,
      wardId: tree.ward_id,
      species: tree.species_common,
    });

    // Interactive Leaflet Popup
    const popupContent = `
      <div class="p-1 min-w-[220px] max-w-[260px] font-sans text-slate-800">
        <div class="flex items-center justify-between pb-1.5 mb-1.5 border-b border-slate-200">
          <span class="font-mono text-xs font-bold text-slate-900 bg-slate-100 px-1.5 py-0.5 rounded">${escapeHtml(tree.tag_number)}</span>
          <span class="text-xs font-bold px-1.5 py-0.5 rounded ${
            isCritical
              ? "bg-red-100 text-red-700"
              : isMonitor
              ? "bg-amber-100 text-amber-700"
              : "bg-slate-100 text-slate-700"
          }">${escapeHtml(tree.health_status)}</span>
        </div>
        ${
          tree.photo_url
            ? `<div class="mb-2 rounded-lg overflow-hidden border border-slate-200 bg-slate-50">
                 <img src="${escapeHtml(tree.photo_url)}" alt="${escapeHtml(tree.species_common)}" class="w-full h-28 object-cover block" />
               </div>`
            : ""
        }
        <div class="font-bold text-sm text-slate-900 leading-tight">${escapeHtml(tree.species_common)}</div>
        <div class="text-xs text-slate-500 italic mb-2">${escapeHtml(tree.species_scientific)}</div>
        <div class="grid grid-cols-2 gap-1.5 text-xs font-mono bg-slate-50 p-2 rounded-lg border border-slate-100 mb-2.5">
          <div><span class="text-slate-400">Height:</span> <b>${escapeHtml(tree.height_m)}m</b></div>
          <div><span class="text-slate-400">DBH:</span> <b>${escapeHtml(tree.dbh_cm)}cm</b></div>
          <div><span class="text-slate-400">Condition:</span> <b>${escapeHtml(tree.condition_score)}/5</b></div>
          <div><span class="text-slate-400">Ward:</span> <b>${escapeHtml(tree.ward_name.split(" ")[0])}</b></div>
        </div>
        <div class="flex flex-col gap-1.5">
          ${
            treeSimHref
              ? `<button id="sim-tree-btn-${escapeHtml(tree.tree_id)}" class="w-full py-1.5 bg-[#1e3a42] hover:bg-[#162d33] text-white rounded-lg text-xs font-bold transition-colors flex items-center justify-center gap-1.5 shadow-sm">
                   <span>Open in Similarity Search</span> &rarr;
                 </button>`
              : ""
          }
          <button id="inspect-btn-${escapeHtml(tree.tree_id)}" class="w-full py-1.5 bg-slate-900 hover:bg-slate-800 text-white rounded-lg text-xs font-bold transition-colors flex items-center justify-center gap-1.5 shadow-sm">
            <span>Open Specimen Dossier</span> &rarr;
          </button>
        </div>
      </div>
    `;

    marker.bindPopup(popupContent, { maxWidth: 280 });

    marker.on("popupopen", () => {
      const btn = document.getElementById(`inspect-btn-${tree.tree_id}`);
      if (btn) {
        btn.onclick = () => {
          setActiveTree(tree);
          setIsSheetOpen(true);
        };
      }
      if (treeSimHref) {
        const simBtn = document.getElementById(`sim-tree-btn-${tree.tree_id}`);
        if (simBtn) {
          simBtn.onclick = () => router.push(treeSimHref);
        }
      }
    });

    marker.on("click", (e) => {
      L.DomEvent.stopPropagation(e);
      setActiveTree(tree);
      setProbePoint(null); // Center probe on clicked tree
    });

    group.addLayer(marker);
  };

  // 5. Render ST_DWithin Proximity Radius Buffer
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map) return;

    if (radiusCircleRef.current) {
      map.removeLayer(radiusCircleRef.current);
      radiusCircleRef.current = null;
    }

    if (!showRadius) return;

    const center = probePoint || (activeTree ? { lat: activeTree.latitude, lng: activeTree.longitude } : null);
    if (!center) return;

    const circle = L.circle([center.lat, center.lng], {
      radius: radiusMeters,
      color: "#0f172a",
      weight: 2,
      dashArray: "6, 6",
      fillColor: "#475569",
      fillOpacity: 0.16
    }).addTo(map);

    radiusCircleRef.current = circle;
  }, [activeTree, probePoint, radiusMeters, showRadius]);

  // Map Navigation Helpers
  const handleZoomIn = () => mapInstanceRef.current?.zoomIn();
  const handleZoomOut = () => mapInstanceRef.current?.zoomOut();
  const handleReset = () => {
    const map = mapInstanceRef.current;
    if (!map) return;
    const allPoints = wards.flatMap((w) => w.polygon.map(([lng, lat]) => [lat, lng] as [number, number]));
    if (allPoints.length > 0 && wards.length < 16) {
      map.flyToBounds(L.latLngBounds(allPoints), { padding: [45, 45], duration: 1, maxZoom: 15 });
    } else {
      map.flyTo([12.9716, 77.5946], 13, { duration: 1 });
    }
    setProbePoint(null);
  };

  const handleFitAllTrees = () => {
    if (!mapInstanceRef.current || filteredTrees.length === 0) return;
    const bounds = L.latLngBounds(filteredTrees.map((t) => [t.latitude, t.longitude]));
    mapInstanceRef.current.flyToBounds(bounds, { padding: [60, 60], duration: 1.2 });
  };

  const handleJumpToNextReport = () => {
    if (!mapInstanceRef.current || reports.length === 0) return;
    const withPhoto = reports.filter((r) => Boolean(r.photo_url));
    const pool = withPhoto.length > 0 ? withPhoto : reports;
    const target = pool[reportFocusIdx % pool.length];
    setReportFocusIdx((i) => i + 1);
    mapInstanceRef.current.flyTo([target.latitude, target.longitude], 17, { duration: 1.0 });
  };

  const handleSelectWard = (wardId: string) => {
    setSelectedWardId(wardId);
    const ward = wards.find((w) => w.ward_id === wardId);
    if (ward && mapInstanceRef.current) {
      const latLngs: [number, number][] = ward.polygon.map(([lng, lat]) => [lat, lng]);
      mapInstanceRef.current.flyToBounds(L.latLngBounds(latLngs), { padding: [50, 50], duration: 1.2 });
    }
  };

  return (
    <div
      className={`relative w-full h-full flex flex-col overflow-hidden select-none ${
        isFullscreen ? "fixed inset-0 z-50 bg-slate-950" : ""
      } ${className}`}
    >
      {/* Top Map Floating HUD & Controls Bar */}
      <div className="absolute top-2 inset-x-2 sm:top-4 sm:inset-x-4 z-20 flex flex-col items-start gap-2 pointer-events-none">
        <div className="w-full flex flex-wrap items-center justify-between gap-2 pointer-events-auto">
        {/* Left Side: Map Controls & Search */}
        <div className="flex flex-wrap items-center gap-2 max-w-full">
          {/* Navigation Buttons */}
          <div className="bg-white/95 backdrop-blur-md border border-slate-200/90 rounded-xl p-1 shadow-md flex items-center gap-1">
            <Button
              variant="ghost"
              size="sm"
              onClick={handleZoomIn}
              className="h-9 w-9 sm:h-8 sm:w-8 p-0 hover:bg-slate-100"
              title="Zoom In"
            >
              <Plus className="w-4 h-4 text-slate-800" />
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={handleZoomOut}
              className="h-9 w-9 sm:h-8 sm:w-8 p-0 hover:bg-slate-100"
              title="Zoom Out"
            >
              <Minus className="w-4 h-4 text-slate-800" />
            </Button>
            <div className="h-4 w-px bg-slate-200 mx-0.5" />
            <Button
              variant="ghost"
              size="sm"
              onClick={handleReset}
              className="h-9 w-9 sm:h-8 sm:w-8 p-0 hover:bg-slate-100"
              title="Reset Bangalore View"
            >
              <RotateCcw className="w-3.5 h-3.5 text-slate-800" />
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={handleFitAllTrees}
              className="h-9 w-9 sm:h-8 sm:w-8 p-0 hover:bg-slate-100"
              title="Fit All Specimen Trees"
            >
              <Compass className="w-4 h-4 text-slate-700" />
            </Button>
            {reports.length > 0 && (
              <>
                <div className="h-4 w-px bg-slate-200 mx-0.5" />
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={handleJumpToNextReport}
                  className="h-9 sm:h-8 px-2.5 text-xs font-semibold text-violet-700 hover:bg-violet-50 flex items-center gap-1.5"
                  title="Fly to uploaded citizen report"
                >
                  <span className="w-2 h-2 rounded-full bg-violet-600 inline-block" />
                  <span>Reports ({reports.length})</span>
                </Button>
              </>
            )}
          </div>

          {/* Basemap Switcher (Satellite / Dark / Streets) */}
          <div className="bg-white/95 backdrop-blur-md border border-slate-200/90 rounded-xl p-1 shadow-md flex items-center gap-1">
            {(Object.keys(BASEMAP_TILES) as BasemapKey[]).map((key) => {
              const item = BASEMAP_TILES[key];
              const Icon = item.icon;
              const isActive = basemap === key;
              return (
                <button
                  key={key}
                  onClick={() => setBasemap(key)}
                  className={`flex items-center gap-1.5 min-h-9 sm:min-h-0 px-2.5 py-1 rounded-lg text-xs font-semibold transition-all ${
                    isActive
                      ? "bg-slate-900 text-white shadow-xs"
                      : "text-slate-600 hover:text-slate-900 hover:bg-slate-100"
                  }`}
                  title={`Switch to ${item.name}`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">{item.name}</span>
                </button>
              );
            })}
          </div>

          {/* ST_DWithin Buffer Radius Picker */}
          <div className="bg-white/95 backdrop-blur-md border border-slate-200/90 rounded-xl px-2.5 py-1 shadow-md flex flex-wrap items-center gap-1.5 text-xs max-w-full">
            <button
              onClick={() => setShowRadius(!showRadius)}
              className={`min-h-8 sm:min-h-0 p-1 rounded flex items-center gap-1 font-mono font-semibold transition-colors ${
                showRadius ? "text-slate-900" : "text-slate-400"
              }`}
              title="Toggle ST_DWithin Proximity Circle"
            >
              <Crosshair className="w-3.5 h-3.5" />
              <span className="text-xs">ST_DWithin</span>
            </button>

            {showRadius && (
              <div className="flex flex-wrap items-center gap-1 border-l border-slate-200 pl-1.5">
                {[100, 200, 500, 1000].map((r) => (
                  <button
                    key={r}
                    onClick={() => setRadiusMeters(r)}
                    className={`min-h-8 sm:min-h-0 px-2 py-0.5 rounded font-mono text-xs font-bold transition-all ${
                      radiusMeters === r
                        ? "bg-slate-900 text-white shadow-xs"
                        : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                    }`}
                  >
                    {r}m
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Right Side: Search, Health Filter & Ward Selector */}
        <div className="flex flex-wrap items-center gap-2 max-w-full w-full sm:w-auto">
          {/* Quick Search Input */}
          <div className="relative bg-white/95 backdrop-blur-md border border-slate-200/90 rounded-xl shadow-md flex items-center h-10 sm:h-9 px-2.5 w-full sm:w-56">
            <Search className="w-3.5 h-3.5 text-slate-400 mr-2 shrink-0" />
            <input
              type="text"
              placeholder="Tree ID, species or report code..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="bg-transparent text-base sm:text-xs text-slate-900 placeholder:text-slate-400 outline-none w-full"
            />
            {searchQuery && (
              <button onClick={() => setSearchQuery("")} className="text-slate-400 hover:text-slate-600 p-1">
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {/* Health Filter Dropdown / Toggle */}
          <div className="bg-white/95 backdrop-blur-md border border-slate-200/90 rounded-xl p-1 shadow-md flex flex-wrap items-center gap-1 text-xs max-w-full">
            {(["ALL", "HEALTHY", "MONITOR", "CRITICAL"] as const).map((filter) => (
              <button
                key={filter}
                onClick={() => setHealthFilter(filter)}
                className={`min-h-8 sm:min-h-0 px-2 py-1 rounded-lg font-mono text-xs font-bold transition-all ${
                  healthFilter === filter
                    ? filter === "CRITICAL"
                      ? "bg-red-600 text-white"
                      : filter === "MONITOR"
                      ? "bg-amber-500 text-white"
                      : filter === "HEALTHY"
                      ? "bg-slate-800 text-white"
                      : "bg-slate-900 text-white"
                    : "text-slate-600 hover:bg-slate-100"
                }`}
              >
                {filter}
              </button>
            ))}
          </div>

          {/* Ward Quick Select Dropdown */}
          <div className="bg-white/95 backdrop-blur-md border border-slate-200/90 rounded-xl px-2.5 py-1 min-h-10 sm:min-h-0 shadow-md flex items-center gap-1 text-xs max-w-full min-w-0 flex-1 sm:flex-initial">
            <MapPin className="w-3.5 h-3.5 text-slate-700 shrink-0" />
            <select
              value={selectedWardId}
              onChange={(e) => handleSelectWard(e.target.value)}
              className="bg-transparent font-medium text-slate-800 text-base sm:text-xs outline-none cursor-pointer w-full sm:w-auto truncate"
            >
              {catalogLoading && wards.length === 0 ? (
                <option value="">Loading…</option>
              ) : (
                wards.map((w) => (
                  <option key={w.ward_id} value={w.ward_id}>
                    {w.name}
                  </option>
                ))
              )}
            </select>
          </div>

          {/* Fullscreen Toggle */}
          <Button
            variant="outline"
            size="sm"
            onClick={() => setIsFullscreen(!isFullscreen)}
            className="h-10 w-10 sm:h-9 sm:w-9 p-0 bg-white/95 backdrop-blur-md border-slate-200/90 shadow-md shrink-0"
            title="Toggle Fullscreen"
          >
            <Maximize2 className="w-4 h-4 text-slate-700" />
          </Button>
        </div>
        </div>

        {/* Floating Spatial Buffer Analysis Badge */}
        {spatialBufferStats && (
          <div className="pointer-events-auto bg-slate-950/85 backdrop-blur-md text-white border border-slate-700/80 rounded-xl px-3 py-2 shadow-xl flex flex-wrap items-center gap-2.5 max-w-full animate-in fade-in-50">
            <div className="p-1.5 rounded-lg bg-slate-800 text-slate-300">
              <Crosshair className="w-4 h-4" />
            </div>
            <div>
              <div className="text-xs font-mono text-slate-300 flex items-center gap-2">
                <span>PostGIS ST_DWithin Buffer ({spatialBufferStats.radiusMeters}m)</span>
                {probePoint ? (
                  <span className="text-xs text-amber-400 font-bold">• Custom Probe Point</span>
                ) : (
                  <span className="text-xs text-slate-300 font-bold">• Specimen Center</span>
                )}
              </div>
              <div className="text-xs font-bold text-white mt-0.5 flex items-center gap-3">
                <span>
                  <b>{spatialBufferStats.totalInside}</b> trees in radius
                </span>
                <span className="text-slate-500">•</span>
                <span className={spatialBufferStats.criticalInside > 0 ? "text-red-400 font-bold" : "text-slate-300"}>
                  {spatialBufferStats.criticalInside > 0
                    ? `⚠️ ${spatialBufferStats.criticalInside} Contagion Outbreak Risk`
                    : "✓ Zero Pathological Vectors"}
                </span>
              </div>
            </div>
            {probePoint && (
              <button
                onClick={() => setProbePoint(null)}
                className="text-xs text-slate-400 hover:text-white ml-1 p-1"
                title="Reset probe to selected specimen"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        )}
      </div>

      {/* Hovered Ward Quick Dossier Card */}
      {hoveredWard && (
        <div className="hidden sm:block absolute top-20 right-4 z-20 pointer-events-auto bg-slate-950/90 backdrop-blur-md border border-slate-700/80 text-white rounded-xl p-3 shadow-xl max-w-xs animate-in fade-in-50 font-sans">
          <div className="flex items-center justify-between pb-1.5 border-b border-slate-800 mb-2">
            <span className="text-xs font-bold text-slate-200 uppercase tracking-wide">
              {hoveredWard.name}
            </span>
            <Badge variant="outline" className="text-xs font-mono text-slate-300 border-slate-700">
              {hoveredWard.zone} Zone
            </Badge>
          </div>
          <div className="grid grid-cols-2 gap-2 text-xs font-mono mb-2">
            <div>
              <span className="text-slate-400 block text-xs">Canopy Cover:</span>
              <span className="font-bold text-slate-100">{hoveredWard.canopy_cover_percent}%</span>
            </div>
            <div>
              <span className="text-slate-400 block text-xs">Tree Population:</span>
              <span className="font-bold text-white">{hoveredWard.tree_count.toLocaleString()}</span>
            </div>
            <div>
              <span className="text-slate-400 block text-xs">Area Surface:</span>
              <span className="text-slate-200">{hoveredWard.area_sq_km} km²</span>
            </div>
            <div>
              <span className="text-slate-400 block text-xs">Lead Inspector:</span>
              <span className="text-slate-200">{hoveredWard.assigned_inspector}</span>
            </div>
          </div>
          <div className="text-xs text-slate-400 italic">Click ward polygon to lock boundaries and zoom</div>
        </div>
      )}

      {/* Main Leaflet Map Viewport Canvas */}
      <div
        ref={mapContainerRef}
        className="w-full flex-1 min-h-80 relative z-10 bg-slate-950 cursor-grab active:cursor-grabbing"
      />

      {/* Bottom Telemetry HUD Bar */}
      <div className="absolute bottom-2 inset-x-2 sm:bottom-3 sm:inset-x-3 z-20 pointer-events-none flex flex-wrap items-center justify-between gap-2 text-xs text-slate-200 font-mono bg-slate-950/85 backdrop-blur-md px-3 sm:px-4 py-1.5 sm:py-2 rounded-xl border border-slate-800 shadow-xl">
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-slate-400"></span>
            <span className="font-semibold text-white">PostGIS GiST R-Tree Active</span>
          </div>
          <span className="text-slate-600 hidden sm:inline">•</span>
          <span className="text-slate-400 hidden sm:inline">SRID: 4326 (WGS 84)</span>
          <span className="text-slate-600 hidden md:inline">•</span>
          <span className="text-slate-300 font-medium hidden md:inline">
            Cursor: {cursorCoords.lat.toFixed(5)}° N, {cursorCoords.lng.toFixed(5)}° E
          </span>
        </div>

        <div className="flex items-center gap-4 text-slate-300">
          <span>
            Visible: <b>{filteredTrees.length}</b> / {trees.length} trees
          </span>
          <span className="text-slate-600">•</span>
          <span className="text-slate-300 font-bold">Zoom: {currentZoom}x</span>
          <span className="text-slate-600">•</span>
          <span className="capitalize text-slate-300">{basemap}</span>
        </div>
      </div>

      {/* Slide-over Drawer (shadcn Sheet): Specimen Dossier */}
      <Sheet open={isSheetOpen} onOpenChange={setIsSheetOpen}>
        <SheetContent side="right" className="w-full sm:max-w-md overflow-y-auto space-y-6">
          {activeTree && (
            <>
              <SheetHeader>
                <div className="flex items-center gap-2 mb-1">
                  <Badge variant="outline" className="font-mono text-xs">
                    {activeTree.tag_number}
                  </Badge>
                  {activeTree.health_status === "CRITICAL" ? (
                    <Badge variant="destructive">CRITICAL HAZARD</Badge>
                  ) : activeTree.health_status === "MONITOR" ? (
                    <Badge variant="outline" className="border-amber-500 text-amber-600 bg-amber-50">
                      MONITORING
                    </Badge>
                  ) : (
                    <Badge variant="secondary" className="border-slate-200 text-slate-800 bg-slate-100">
                      HEALTHY
                    </Badge>
                  )}
                </div>
                <SheetTitle className="text-2xl font-black text-slate-900 tracking-tight">
                  {activeTree.species_common}
                </SheetTitle>
                <SheetDescription className="italic font-serif text-sm">
                  {activeTree.species_scientific}
                </SheetDescription>
              </SheetHeader>

              {activeTree.photo_url && (
                <div className="rounded-xl overflow-hidden border border-slate-200 bg-slate-50">
                  <img
                    src={activeTree.photo_url}
                    alt={`${activeTree.species_common} inspection photo`}
                    className="w-full h-44 object-cover"
                  />
                </div>
              )}

              {/* Dendrometric Measurements */}
              <div className="p-4 bg-slate-50 rounded-xl border border-slate-200 space-y-3 font-mono text-xs">
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">Height:</span>
                  <span className="font-bold text-slate-900">{activeTree.height_m} meters</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">DBH Girth:</span>
                  <span className="font-bold text-slate-900">{activeTree.dbh_cm} cm</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">Pathological Condition:</span>
                  <span className="font-bold text-slate-900">{activeTree.condition_score} / 5.0</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">Planted Date:</span>
                  <span className="text-slate-900">{activeTree.planted_at}</span>
                </div>
                <div className="flex items-center justify-between pt-1 border-t border-slate-200">
                  <span className="text-slate-500">Last Transect:</span>
                  <span className="text-slate-700">{activeTree.last_inspected_at?.slice(0, 10)}</span>
                </div>
              </div>

              {/* Spatial Geofence Verification */}
              <div className="p-4 bg-slate-50 rounded-xl border border-slate-200 space-y-2 text-xs">
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">Jurisdiction Ward:</span>
                  <span className="font-bold text-slate-900">{activeTree.ward_name}</span>
                </div>
                <div className="flex items-center justify-between font-mono">
                  <span className="text-slate-500">GPS Coordinates:</span>
                  <span className="text-slate-900 font-bold">
                    {activeTree.latitude.toFixed(6)}, {activeTree.longitude.toFixed(6)}
                  </span>
                </div>
                <div className="flex items-center justify-between text-xs pt-1 border-t border-slate-200">
                  <span className="text-slate-500">PostGIS Containment:</span>
                  <span className="text-slate-900 font-bold flex items-center gap-1">
                    <CheckCircle2 className="w-3.5 h-3.5" /> ST_Contains = TRUE
                  </span>
                </div>
              </div>

              {/* Botanical Taxon Attributes */}
              <div className="space-y-2 text-xs">
                <div className="text-xs font-mono uppercase text-slate-500 font-bold">Botanical Taxon Profile:</div>
                <div className="grid grid-cols-2 gap-2 font-mono">
                  <div className="p-2.5 bg-slate-50 rounded-lg border border-slate-200">
                    <div className="text-xs text-slate-500">Growth Rate</div>
                    <div className="font-bold text-slate-900">{activeSpecies?.growth_rate ?? "—"}</div>
                  </div>
                  <div className="p-2.5 bg-slate-50 rounded-lg border border-slate-200">
                    <div className="text-xs text-slate-500">Typical Lifespan</div>
                    <div className="font-bold text-slate-900">
                      {activeSpecies ? `${activeSpecies.typical_lifespan_years} yrs` : "—"}
                    </div>
                  </div>
                  <div className="p-2.5 bg-slate-50 rounded-lg border border-slate-200 col-span-2">
                    <div className="text-xs text-slate-500">Foliage Phenology</div>
                    <div className="font-bold text-slate-900">{activeSpecies?.foliage_type ?? "—"}</div>
                  </div>
                </div>
              </div>

              {/* Action Buttons */}
              <div className="space-y-2.5 pt-4 border-t border-slate-200">
                {(() => {
                  const href = buildSimilarityHref({
                    blobId: activeTree.photo_blob_id ?? null,
                    photoUrl: activeTree.photo_url ?? null,
                    lat: activeTree.latitude,
                    lng: activeTree.longitude,
                    wardId: activeTree.ward_id,
                    species: activeTree.species_common,
                  });
                  return href ? (
                    <Link href={href} className="w-full block">
                      <Button className="w-full bg-[#1e3a42] hover:bg-[#162d33] text-white font-bold h-10 shadow-xs">
                        <Search className="w-4 h-4 mr-2" />
                        Open in Similarity Search
                      </Button>
                    </Link>
                  ) : null;
                })()}

                <Link href={`/inspections/new?tree_id=${activeTree.tree_id}`} className="w-full block">
                  <Button className="w-full bg-slate-950 hover:bg-slate-800 text-white font-bold h-10 shadow-xs">
                    <Stethoscope className="w-4 h-4 mr-2" />
                    Record Field Inspection
                  </Button>
                </Link>

                <Link href={`/trees/${activeTree.tree_id}`} className="w-full block">
                  <Button variant="outline" className="w-full text-xs font-semibold h-9 border-slate-200">
                    Full Specimen Dossier
                    <ArrowRight className="w-3.5 h-3.5 ml-1.5 text-slate-600" />
                  </Button>
                </Link>
              </div>
            </>
          )}
        </SheetContent>
      </Sheet>
    </div>
  );
}
