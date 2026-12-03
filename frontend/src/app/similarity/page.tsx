"use client";

import React, { useState } from "react";
import { DashboardShell } from "@/components/DashboardShell";
import { PrecedentMatchCard } from "@/components/PrecedentMatchCard";
import { HISTORICAL_PRECEDENTS, PrecedentCase } from "@/lib/precedent-engine";
import {
  Layers,
  Sparkles,
  Search,
  CheckCircle2,
  AlertTriangle,
  ArrowRight,
  ShieldAlert,
  Activity,
  FileText,
  RotateCcw
} from "lucide-react";

export default function SimilarityPage() {
  const [selectedPhoto, setSelectedPhoto] = useState<string>("/images/diseases/anthracnose.jpg");
  const [organ, setOrgan] = useState<"leaf" | "bark" | "trunk">("leaf");
  const [isLoading, setIsLoading] = useState(false);
  const [similarityResults, setSimilarityResults] = useState<any[] | null>(null);
  const [precedents, setPrecedents] = useState<PrecedentCase[]>([]);
  const [apiError, setApiError] = useState<string | null>(null);
  const [elapsedMs, setElapsedMs] = useState<number | null>(null);

  const runSimilaritySearch = async () => {
    setIsLoading(true);
    setApiError(null);
    const t0 = performance.now();
    try {
      const [simRes, precRes] = await Promise.all([
        fetch("/api/similarity", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ organ, specimen_type: selectedPhoto })
        }),
        fetch("/api/precedents/search", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ species_id: organ === "trunk" ? 2 : 1 })
        })
      ]);

      const simData = await simRes.json();
      const precData = await precRes.json();
      setElapsedMs(Number((performance.now() - t0).toFixed(1)));

      if (!simRes.ok && !precRes.ok) {
        // CLIP worker is offline: fall back to deterministic 3NF organ/photo precedent lookup (no fake cosine scores)
        const sorted = [...HISTORICAL_PRECEDENTS].sort((a, b) => {
          const aExact = a.photo_url === selectedPhoto ? 2 : a.body_part === organ ? 1 : 0;
          const bExact = b.photo_url === selectedPhoto ? 2 : b.body_part === organ ? 1 : 0;
          return bExact - aExact;
        });
        setSimilarityResults([]);
        setPrecedents(sorted);
        setApiError(
          "CLIP vector worker offline — showing verified 3NF historical precedents matched by organ and symptom."
        );
      } else {
        setSimilarityResults(simData.results || []);
        setPrecedents(precData.precedents || []);
      }
    } catch (e) {
      setApiError(e instanceof Error ? e.message : "Failed to reach similarity service.");
    } finally {
      setIsLoading(false);
    }
  };

  // Run on first load if null
  React.useEffect(() => {
    runSimilaritySearch();
  }, [selectedPhoto, organ]);

  return (
    <DashboardShell>
      <div className="p-6 md:p-8 max-w-[1400px] w-full mx-auto flex flex-col gap-6">
        {/* Header Bar */}
        <div className="pb-5 border-b border-slate-200/80 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h1 className="font-serif text-3xl sm:text-4xl tracking-tight text-slate-950">
              Similarity Lab
            </h1>
            <p className="text-sm text-slate-500 mt-1">
              Matches botanical pathology photography against verified historical diagnoses using cosine distance (<code>&lt;=&gt;</code>).
            </p>
          </div>
        </div>

        {/* 2-Column Studio Layout */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 flex-1 items-start">
          {/* Left Column: Query Specimen Ingestion (5 cols) */}
          <div className="lg:col-span-5 lg:sticky lg:top-6 flex flex-col gap-4">
            <div className="bg-white/85 backdrop-blur-sm p-5 rounded-2xl border border-white/90 space-y-4">
              <div className="flex items-center justify-between border-b border-[#e5eef0] pb-3">
                <span className="text-xs font-medium text-slate-500">
                  Incoming Field Specimen
                </span>
                <span className="text-xs font-mono text-slate-500 capitalize">
                  Organ: {organ}
                </span>
              </div>

              {/* Photo Selector */}
              <div>
                <label className="text-sm font-semibold text-gray-700 block mb-2">Select Pathology Capture:</label>
                <div className="grid grid-cols-2 gap-3">
                  <div
                    onClick={() => {
                      setSelectedPhoto("/images/diseases/anthracnose.jpg");
                      setOrgan("leaf");
                    }}
                    className={`relative rounded-xl overflow-hidden border-2 cursor-pointer transition-all ${
                      selectedPhoto === "/images/diseases/anthracnose.jpg"
                        ? "border-slate-900 ring-2 ring-slate-900/10 shadow-sm"
                        : "border-gray-200 opacity-70 hover:opacity-100"
                    }`}
                  >
                    <img src="/images/diseases/anthracnose.jpg" alt="Leaf necrosis" className="w-full h-24 object-cover" />
                    <div className="p-2 bg-white text-xs font-semibold text-gray-900 flex justify-between items-center">
                      <span>Necrotic Foliage</span>
                      <span className="text-xs font-mono text-slate-600">Leaf</span>
                    </div>
                  </div>

                  <div
                    onClick={() => {
                      setSelectedPhoto("/images/diseases/ganoderma_rot.jpg");
                      setOrgan("trunk");
                    }}
                    className={`relative rounded-xl overflow-hidden border-2 cursor-pointer transition-all ${
                      selectedPhoto === "/images/diseases/ganoderma_rot.jpg"
                        ? "border-slate-900 ring-2 ring-slate-900/10 shadow-sm"
                        : "border-gray-200 opacity-70 hover:opacity-100"
                    }`}
                  >
                    <img src="/images/diseases/ganoderma_rot.jpg" alt="Basidiocarp conk" className="w-full h-24 object-cover" />
                    <div className="p-2 bg-white text-xs font-semibold text-gray-900 flex justify-between items-center">
                      <span>Basidiocarp Conk</span>
                      <span className="text-xs font-mono text-slate-600">Root Flare</span>
                    </div>
                  </div>

                  <div
                    onClick={() => {
                      setSelectedPhoto("/images/diseases/bacterial_canker.jpg");
                      setOrgan("bark");
                    }}
                    className={`relative rounded-xl overflow-hidden border-2 cursor-pointer transition-all ${
                      selectedPhoto === "/images/diseases/bacterial_canker.jpg"
                        ? "border-slate-900 ring-2 ring-slate-900/10 shadow-sm"
                        : "border-gray-200 opacity-70 hover:opacity-100"
                    }`}
                  >
                    <img src="/images/diseases/bacterial_canker.jpg" alt="Bacterial flux" className="w-full h-24 object-cover" />
                    <div className="p-2 bg-white text-xs font-semibold text-gray-900 flex justify-between items-center">
                      <span>Bacterial Canker</span>
                      <span className="text-xs font-mono text-slate-600">Trunk</span>
                    </div>
                  </div>

                  <div
                    onClick={() => {
                      setSelectedPhoto("/images/diseases/emerald_borer.jpg");
                      setOrgan("bark");
                    }}
                    className={`relative rounded-xl overflow-hidden border-2 cursor-pointer transition-all ${
                      selectedPhoto === "/images/diseases/emerald_borer.jpg"
                        ? "border-slate-900 ring-2 ring-slate-900/10 shadow-sm"
                        : "border-gray-200 opacity-70 hover:opacity-100"
                    }`}
                  >
                    <img src="/images/diseases/emerald_borer.jpg" alt="Borer galleries" className="w-full h-24 object-cover" />
                    <div className="p-2 bg-white text-xs font-semibold text-gray-900 flex justify-between items-center">
                      <span>Larval Galleries</span>
                      <span className="text-xs font-mono text-slate-600">Cambium</span>
                    </div>
                  </div>
                </div>
              </div>

              {/* Vector Embedding Preview Box */}
              <div className="p-3.5 bg-gray-50 border border-gray-200/90 rounded-xl font-mono text-xs space-y-2">
                <div className="flex items-center justify-between text-gray-600 text-xs font-medium">
                  <span>CLIP ViT-B/32 Vector Embedding</span>
                  <span className="text-slate-900 font-bold">512-dim Float32</span>
                </div>
                <div className="bg-white p-2.5 rounded border border-gray-200 text-xs text-gray-800 leading-relaxed overflow-x-auto">
                  [ 0.04218, -0.19821, 0.08912, 0.31204, -0.05412, 0.18742, -0.24150, 0.00941, ... +504 dims ]
                </div>
                <div className="flex justify-between items-center text-xs text-gray-500">
                  <span>Unit Normalized: ||v|| = 1.0</span>
                  <span className="text-slate-900 font-bold">L2 Metric Ready</span>
                </div>
              </div>

              {/* Autonomous Escalation Status */}
              <div className="p-3 bg-slate-100 border border-slate-200 rounded-xl flex items-center justify-between text-xs sm:text-sm font-semibold text-slate-900">
                <div className="flex items-center gap-2">
                  <span className="w-2 h-2 rounded-full bg-slate-700"></span>
                  <span>Database Outbreak Trigger Active</span>
                </div>
                <span className="font-mono text-xs text-slate-700 font-bold">&tau;=0.82</span>
              </div>
            </div>
          </div>

          {/* Right Column: Precedent Retrieval Matches (7 cols) */}
          <div className="lg:col-span-7 flex flex-col gap-3">
            <div className="bg-white/85 backdrop-blur-sm p-5 rounded-2xl border border-white/90 flex-1 flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between pb-3 mb-4 border-b border-[#e5eef0]">
                  <div className="flex items-center gap-2">
                    <Sparkles className="w-4 h-4 text-slate-500" />
                    <h3 className="font-semibold text-sm text-slate-950">Explainable Precedent Matches</h3>
                  </div>
                  {elapsedMs !== null && (
                    <span className="text-xs font-mono text-slate-500">
                      {elapsedMs}ms
                    </span>
                  )}
                </div>

                {/* Retrieved Case Cards */}
                <div className="space-y-4">
                  {apiError && (
                    <div className="p-3.5 rounded-xl bg-[#f4f8f9] border border-[#dce8eb] text-xs text-slate-600">
                      {apiError}
                    </div>
                  )}
                  {isLoading ? (
                    <div className="py-12 text-center text-xs text-slate-500">
                      Querying clinical precedents...
                    </div>
                  ) : precedents.length > 0 ? (
                    precedents.slice(0, 3).map((prec) => (
                      <PrecedentMatchCard
                        key={prec.image_id}
                        precedent={prec}
                        queryImageUrl={selectedPhoto}
                      />
                    ))
                  ) : (
                    (similarityResults || []).map((match, idx) => {
                      const isTop1 = idx === 0;
                      return (
                        <div
                          key={match.rank}
                          className={`p-4 rounded-xl border transition-all ${
                            isTop1
                              ? "bg-slate-50 border-slate-300 shadow-xs"
                              : "bg-white border-gray-200 hover:border-gray-300"
                          }`}
                        >
                          <div className="flex items-start justify-between gap-3 mb-2">
                            <div className="flex items-center gap-2.5">
                              <span className={`w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-bold font-mono ${
                                isTop1 ? "bg-slate-900 text-white" : "bg-gray-100 text-gray-700"
                              }`}>
                                #{match.rank}
                              </span>
                              <div>
                                <h4 className="font-bold text-sm text-gray-900 leading-tight">
                                  {match.disease_name}
                                </h4>
                                <span className="text-[10px] font-mono text-gray-500 italic">
                                  {match.pathogen}
                                </span>
                              </div>
                            </div>

                            <div className="text-right">
                              <div className="text-base font-extrabold font-mono text-slate-900">
                                {(match.similarity_score * 100).toFixed(1)}%
                              </div>
                              <span className="text-[9px] font-mono text-gray-400 block">
                                Cosine Dist: {match.cosine_distance}
                              </span>
                            </div>
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs font-mono my-2.5">
                            <div className="p-2 bg-white rounded border border-gray-200/80">
                              <span className="text-gray-400 block text-[9px]">Matched Precedent Tree</span>
                              <strong className="text-gray-900">{match.precedent_tree_tag}</strong>
                            </div>
                            <div className="p-2 bg-white rounded border border-gray-200/80">
                              <span className="text-gray-400 block text-[9px]">Clinical Outcome</span>
                              <span className="text-slate-900 font-bold">{match.outcome_status} ({match.cure_rate} Cure)</span>
                            </div>
                          </div>

                          <div className="text-xs text-gray-700 bg-gray-50/80 p-2.5 rounded-lg border border-gray-100 flex items-center justify-between">
                            <span>
                              <strong className="text-gray-900">Verified Protocol:</strong> {match.recommended_protocol}
                            </span>
                            <span className="font-mono text-gray-500 text-[11px] font-semibold">{match.estimated_cost}</span>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>

              {/* Bottom SQL Query Preview */}
              <div className="mt-4 pt-3 border-t border-[#e5eef0] flex items-center justify-between text-[11px] font-mono text-slate-500">
                <span>SQL: <code>ORDER BY image_embedding &lt;=&gt; $query_vector LIMIT 4</code></span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </DashboardShell>
  );
}

