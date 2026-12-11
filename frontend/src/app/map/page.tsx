"use client";

import React, { Suspense, useState, useEffect } from "react";
import dynamic from "next/dynamic";
import { useSearchParams } from "next/navigation";
import { DashboardShell } from "@/components/DashboardShell";
import type { Tree } from "@/lib/db";
import { useCatalog } from "@/lib/use-catalog";

const GisMapExplorer = dynamic(() => import("@/components/GisMapExplorer"), {
  ssr: false,
  loading: () => (
    <div className="w-full h-96 md:h-[580px] flex flex-col items-center justify-center bg-white/80 text-slate-600 rounded-2xl border border-white/90">
      <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-[#1e3a42] mb-3" />
      <p className="font-mono text-xs text-slate-700 font-medium">Loading Spatial Canopy Map...</p>
    </div>
  )
});

export default function MapPage() {
  return (
    <Suspense fallback={<DashboardShell><div className="p-8 text-sm text-slate-500">Loading Spatial Map…</div></DashboardShell>}>
      <MapPageContent />
    </Suspense>
  );
}

function MapPageContent() {
  const searchParams = useSearchParams();
  const initialSearch = searchParams.get("search") ?? "";
  const { wards, trees: catalogTrees } = useCatalog();
  const [apiTrees, setApiTrees] = useState<Tree[] | null>(null);
  const trees = apiTrees ?? catalogTrees;

  useEffect(() => {
    fetch("/api/trees")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (Array.isArray(data?.trees)) {
          setApiTrees(data.trees);
        }
      })
      .catch(() => {});
  }, []);

  const healthyCount = trees.filter((t) => t.health_status === "HEALTHY").length;
  const criticalCount = trees.filter((t) => t.health_status === "CRITICAL" || t.health_status === "DISEASED").length;

  return (
    <DashboardShell>
      <div className="p-4 sm:p-6 md:p-8 max-w-[1600px] w-full mx-auto space-y-4 sm:space-y-5">
        {/* Clean Editorial Header */}
        <div className="pb-4 border-b border-slate-200/80 flex flex-col md:flex-row md:items-end justify-between gap-3 sm:gap-4">
          <div>
            <h1 className="font-serif text-3xl sm:text-4xl tracking-tight text-slate-950">
              Spatial Map
            </h1>
            <p className="text-sm text-slate-500 mt-1">
              Geospatial distribution of {trees.length} cataloged {trees.length === 1 ? "tree" : "trees"} across {wards.length} municipal {wards.length === 1 ? "ward" : "wards"} (SRID 4326).
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-mono text-slate-600 bg-white/80 px-3.5 sm:px-4 py-2 rounded-2xl sm:rounded-full border border-white/90 w-full md:w-auto">
            <span>Trees: <strong className="text-slate-900">{trees.length}</strong></span>
            <span className="text-slate-300">|</span>
            <span>Healthy: <strong className="text-slate-900">{healthyCount}</strong></span>
            <span className="text-slate-300">|</span>
            <span>At Risk: <strong className="text-slate-900">{criticalCount}</strong></span>
          </div>
        </div>

        {/* Map Explorer Container */}
        <div className="w-full h-[calc(100vh-225px)] min-h-80 md:min-h-[540px] rounded-2xl border border-white/90 overflow-hidden bg-white/80 relative">
          <GisMapExplorer initialSearch={initialSearch} />
        </div>
      </div>
    </DashboardShell>
  );
}
