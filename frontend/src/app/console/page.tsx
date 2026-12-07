"use client";

import React, { useState, useEffect } from "react";
import { DashboardShell } from "@/components/DashboardShell";
import {
  Database,
  Play,
  RotateCcw,
  Sparkles,
  Layers,
  Compass,
  Clock,
  CheckCircle2,
  FileCode,
  Terminal,
  Activity,
  Zap,
  Info,
  Copy,
  Check,
  AlertCircle
} from "lucide-react";

interface QueryPreset {
  id: string;
  title: string;
  category: "HYBRID" | "SPATIAL" | "VECTOR" | "RELATIONAL";
  query: string;
  description: string;
}

const PRESETS: QueryPreset[] = [
  {
    id: "q1",
    title: "Hybrid Query 1: Spatial GiST + pgvector Cosine Re-rank",
    category: "HYBRID",
    description: "Finds nearest visually similar diseased trees within a 1500m radius around Cubbon Park.",
    query: `SELECT 
  t.tag_number,
  s.common_name AS species,
  w.name AS ward,
  ROUND(ST_Distance(t.location_geom::geography, ST_SetSRID(ST_Point(77.5946, 12.9716), 4326)::geography)) AS distance_m,
  ROUND(((1 - (img.image_embedding <=> $query_vector)) * 100)::numeric, 1) || '% (' || d.name || ')' AS similarity,
  t.health_status
FROM trees t
JOIN species s ON t.species_id = s.species_id
JOIN wards w ON t.ward_id = w.ward_id
JOIN inspections i ON t.tree_id = i.tree_id
JOIN inspection_images img ON i.inspection_id = img.inspection_id
JOIN diagnoses diag ON i.inspection_id = diag.inspection_id
JOIN diseases d ON diag.disease_id = d.disease_id
WHERE ST_DWithin(t.location_geom::geography, ST_SetSRID(ST_Point(77.5946, 12.9716), 4326)::geography, 1500)
ORDER BY img.image_embedding <=> $query_vector ASC
LIMIT 5;`
  },
  {
    id: "q2",
    title: "Hybrid Query 2: Ward Boundaries + Vector Precedents",
    category: "HYBRID",
    description: "Identifies historically cured cases within a specific municipal ward boundary.",
    query: `SELECT 
  w.name AS ward_name,
  d.name AS matched_disease,
  trt.name AS protocol_name,
  tr.outcome_status,
  ROUND(((1 - (img.image_embedding <=> $specimen_vector)) * 100)::numeric, 1) AS cosine_match_pct
FROM wards w
JOIN trees t ON ST_Contains(w.boundary_geom, t.location_geom)
JOIN inspections i ON t.tree_id = i.tree_id
JOIN inspection_images img ON i.inspection_id = img.inspection_id
JOIN diagnoses diag ON i.inspection_id = diag.inspection_id
JOIN diseases d ON diag.disease_id = d.disease_id
JOIN treatment_records tr ON diag.diagnosis_id = tr.diagnosis_id
JOIN treatments trt ON tr.treatment_id = trt.treatment_id
WHERE w.ward_id = 3
  AND tr.outcome_status = 'SUCCESSFUL'
ORDER BY img.image_embedding <=> $specimen_vector ASC
LIMIT 5;`
  },
  {
    id: "q3",
    title: "PostGIS Spatial: Ward Tree Density & Canopy Breakdown",
    category: "SPATIAL",
    description: "Computes total tree count and canopy coverage per administrative polygon.",
    query: `SELECT 
  w.ward_id,
  w.name AS ward_name,
  COUNT(t.tree_id) AS total_trees,
  ROUND(w.canopy_cover_percent::numeric, 1) AS canopy_cover_pct,
  ROUND(w.area_sq_km::numeric, 2) AS area_sq_km
FROM wards w
LEFT JOIN trees t ON ST_Contains(w.boundary_geom, t.location_geom)
GROUP BY w.ward_id, w.name, w.canopy_cover_percent, w.area_sq_km
ORDER BY total_trees DESC;`
  },
  {
    id: "q4",
    title: "3NF Relational: High-Risk Overdue Inspections",
    category: "RELATIONAL",
    description: "Lists non-dead trees in critical condition that have not been inspected in > 90 days.",
    query: `SELECT 
  t.tag_number,
  s.common_name AS species,
  w.name AS ward,
  t.health_status,
  t.condition_score,
  t.last_inspected_at,
  CURRENT_DATE - t.last_inspected_at::date AS days_since_inspection
FROM trees t
JOIN species s ON t.species_id = s.species_id
JOIN wards w ON t.ward_id = w.ward_id
WHERE t.health_status IN ('critical', 'diseased')
  AND t.last_inspected_at < CURRENT_DATE - INTERVAL '30 days'
ORDER BY t.condition_score ASC, days_since_inspection DESC
LIMIT 10;`
  },
  {
    id: "q5",
    title: "Pathology Library: Active Pathogens & Cure Rates",
    category: "RELATIONAL",
    description: "Queries all botanical diseases, severity ratings, pathogen taxonomy, and typical cure rates.",
    query: `SELECT 
  disease_id,
  name,
  category,
  severity_level,
  symptoms_description
FROM diseases
ORDER BY severity_level DESC, name;`
  },
  {
    id: "q6",
    title: "Field Operations: Active Crew Work Orders",
    category: "RELATIONAL",
    description: "Inspects open municipal maintenance orders and SLA deadlines.",
    query: `SELECT 
  wo.order_id,
  t.tag_number,
  wo.priority,
  wo.status,
  wo.assigned_crew,
  wo.due_date,
  wo.cost_estimate_usd
FROM work_orders wo
JOIN trees t ON wo.tree_id = t.tree_id
WHERE wo.status NOT IN ('COMPLETED', 'CANCELLED')
ORDER BY wo.priority DESC, wo.due_date;`
  },
  {
    id: "q7",
    title: "Citizen Hazard Queue: Unassigned Reports",
    category: "SPATIAL",
    description: "Retrieves community hazard reports awaiting municipal triage.",
    query: `SELECT 
  tracking_code,
  hazard_category,
  urgency_level,
  address_landmark,
  status,
  created_at
FROM citizen_reports
WHERE status <> 'RESOLVED'
ORDER BY created_at DESC;`
  },
  {
    id: "q8",
    title: "Database Catalog: Installed Schema Tables",
    category: "RELATIONAL",
    description: "Lists all 14 physical tables and storage engines in the EverLeafDB schema.",
    query: `SELECT 
  table_name,
  table_type
FROM information_schema.tables
WHERE table_schema = 'public'
ORDER BY table_name;`
  }
];

export default function ConsolePage() {
  const [selectedPreset, setSelectedPreset] = useState<QueryPreset>(PRESETS[0]);
  const [queryText, setQueryText] = useState(PRESETS[0].query);
  const [isLoading, setIsLoading] = useState(false);
  const [results, setResults] = useState<any>(null);
  const [activeTab, setActiveTab] = useState<"RESULTS" | "EXPLAIN" | "BUFFERS">("RESULTS");
  const [categoryFilter, setCategoryFilter] = useState<"ALL" | "HYBRID" | "SPATIAL" | "RELATIONAL">("ALL");
  const [copied, setCopied] = useState(false);
  const [question, setQuestion] = useState("");
  const [isAsking, setIsAsking] = useState(false);
  const [askInfo, setAskInfo] = useState<{ explanation?: string; model?: string; error?: string } | null>(null);

  // Plain-English question -> Gemini-written read-only SQL, shown in the editor and run.
  const askQuestion = async (q: string = question) => {
    const text = q.trim();
    if (!text || isAsking) return;
    setQuestion(text);
    setIsAsking(true);
    setAskInfo(null);
    try {
      const res = await fetch("/api/console/ask", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question: text })
      });
      const data = await res.json();
      if (data.sql) setQueryText(data.sql);
      // Results panel only when the SQL actually ran (success or a database error).
      if (Array.isArray(data.columns)) {
        setResults(data);
        setActiveTab("RESULTS");
      }
      setAskInfo({ explanation: data.explanation, model: data.model, error: data.success ? undefined : data.error });
    } catch {
      setAskInfo({ error: "Could not reach the text search service." });
    } finally {
      setIsAsking(false);
    }
  };

  const runQuery = async (customQuery?: string) => {
    setIsLoading(true);
    try {
      const res = await fetch("/api/console/execute", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query: customQuery || queryText })
      });
      const data = await res.json();
      setResults(data);
    } catch (e) {
      console.error(e);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    runQuery(PRESETS[0].query);
  }, []);

  const handleSelectPreset = (p: QueryPreset) => {
    setSelectedPreset(p);
    setQueryText(p.query);
    runQuery(p.query);
  };

  const handleCopy = () => {
    navigator.clipboard.writeText(queryText);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
      e.preventDefault();
      runQuery();
    }
  };

  const filteredPresets = PRESETS.filter(
    (p) => categoryFilter === "ALL" || p.category === categoryFilter
  );

  return (
    <DashboardShell>
      <div className="p-4 sm:p-6 md:p-8 max-w-[1400px] w-full mx-auto flex flex-col gap-6">
        {/* Console Header */}
        <div className="pb-5 border-b border-slate-200/80 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h1 className="font-serif text-3xl sm:text-4xl tracking-tight text-slate-950">
              Query Console
            </h1>
            <p className="text-sm text-slate-500 mt-1">
              Interactive PostgreSQL 16 terminal for PostGIS spatial filtering, 3NF joins, and pgvector HNSW ranking.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={() => runQuery()}
              disabled={isLoading}
              className="min-h-10 sm:min-h-0 px-5 py-2 bg-[#1e3a42] hover:bg-[#162d33] text-white text-xs font-medium rounded-full flex items-center gap-2 transition-colors disabled:opacity-50"
            >
              <Play className="w-3.5 h-3.5 fill-current" />
              {isLoading ? "Executing..." : "Run Query (Ctrl+Enter)"}
            </button>
            <button
              onClick={() => {
                setQueryText(selectedPreset.query);
                runQuery(selectedPreset.query);
              }}
              className="min-h-10 min-w-10 sm:min-h-0 sm:min-w-0 inline-flex items-center justify-center p-2 text-slate-600 hover:text-slate-950 bg-white/80 border border-[#cfe0e4] rounded-full hover:bg-white transition-colors"
              title="Reset query"
            >
              <RotateCcw className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Console Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
          {/* Left Presets Sidebar (4 cols) */}
          <div className="lg:col-span-4 flex flex-col gap-4">
            <div className="bg-white/75 backdrop-blur-sm p-4 rounded-2xl border border-white/90">
              <div className="flex items-center justify-between mb-3">
                <span className="text-xs font-medium text-slate-600">
                  Query Presets
                </span>
                <span className="text-xs font-mono text-slate-400">
                  {filteredPresets.length} queries
                </span>
              </div>

              {/* Category Filter Pills */}
              <div className="flex items-center gap-1.5 mb-3 overflow-x-auto pb-1">
                {(["ALL", "HYBRID", "SPATIAL", "RELATIONAL"] as const).map((cat) => (
                  <button
                    key={cat}
                    onClick={() => setCategoryFilter(cat)}
                    className={`min-h-9 sm:min-h-0 shrink-0 px-3 py-1 rounded-full text-[11px] font-medium transition-colors ${
                      categoryFilter === cat
                        ? "bg-[#1e3a42] text-white"
                        : "bg-white/80 border border-[#dce8eb] text-slate-600 hover:text-slate-950 hover:bg-white"
                    }`}
                  >
                    {cat === "ALL" ? "All" : cat.charAt(0) + cat.slice(1).toLowerCase()}
                  </button>
                ))}
              </div>

              {/* Presets List */}
              <div className="space-y-2 max-h-[300px] overflow-y-auto custom-scrollbar pr-1">
                {filteredPresets.map((preset) => {
                  const isSelected = selectedPreset.id === preset.id;
                  return (
                    <button
                      type="button"
                      key={preset.id}
                      onClick={() => handleSelectPreset(preset)}
                      className={`w-full p-3 rounded-xl border text-left transition-colors ${
                        isSelected
                          ? "bg-white border-slate-400"
                          : "bg-white/70 border-[#dce8eb] hover:bg-white"
                      }`}
                    >
                      <div className="font-medium text-xs text-slate-900 leading-snug mb-1">
                        {preset.title}
                      </div>
                      <p className="text-[11px] text-slate-500 leading-relaxed line-clamp-2">
                        {preset.description}
                      </p>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Right Editor & Results (8 cols) */}
          <div className="lg:col-span-8 flex flex-col gap-4 min-h-0">
            {/* Ask in plain English (Gemini -> read-only SQL) */}
            <div className="bg-white/85 backdrop-blur-sm rounded-2xl border border-white/90 p-4 flex flex-col gap-3">
              <form
                className="flex flex-col sm:flex-row gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  askQuestion();
                }}
              >
                <div className="flex-1 flex items-center gap-2 bg-white border border-[#cfe0e4] rounded-full px-4">
                  <Sparkles className="w-4 h-4 text-[#1e3a42] shrink-0" />
                  <input
                    value={question}
                    onChange={(e) => setQuestion(e.target.value)}
                    maxLength={500}
                    aria-label="Ask a question in plain English"
                    placeholder="Ask in plain English, e.g. diseased trees in Cubbon Park not inspected in 90 days"
                    className="flex-1 min-w-0 bg-transparent py-2.5 text-base sm:text-sm text-slate-800 outline-none placeholder:text-slate-400"
                  />
                </div>
                <button
                  type="submit"
                  disabled={isAsking || !question.trim()}
                  className="min-h-10 sm:min-h-0 px-5 py-2 bg-[#1e3a42] hover:bg-[#162d33] text-white text-xs font-medium rounded-full transition-colors disabled:opacity-50"
                >
                  {isAsking ? "Thinking..." : "Ask"}
                </button>
              </form>
              <div className="flex flex-wrap gap-1.5">
                {[
                  "Top 5 species by tree count",
                  "Diseased or critical trees not inspected in the last 90 days",
                  "Pending citizen reports with photos",
                  "Wards with the most open work orders"
                ].map((example) => (
                  <button
                    key={example}
                    type="button"
                    disabled={isAsking}
                    onClick={() => askQuestion(example)}
                    className="px-3 py-1 rounded-full text-[11px] bg-white/80 border border-[#dce8eb] text-slate-600 hover:text-slate-950 hover:bg-white transition-colors disabled:opacity-50"
                  >
                    {example}
                  </button>
                ))}
              </div>
              {askInfo?.error && (
                <p className="text-xs text-red-600 flex items-start gap-1.5">
                  <AlertCircle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                  {askInfo.error}
                </p>
              )}
              {!askInfo?.error && askInfo?.explanation && (
                <p className="text-xs text-slate-600">
                  {askInfo.explanation}
                  {askInfo.model && <span className="ml-2 font-mono text-slate-400">· SQL written by {askInfo.model}, run read-only</span>}
                </p>
              )}
            </div>

            {/* SQL Textarea (Light Ice-Blue Editor) */}
            <div className="bg-white/85 backdrop-blur-sm text-slate-800 rounded-2xl border border-white/90 overflow-hidden flex flex-col flex-1">
              <div className="bg-[#eaf3f5]/80 px-4 py-2.5 border-b border-[#dce8eb] flex items-center justify-between text-xs font-mono">
                <span className="flex items-center gap-2 text-slate-700">
                  <Terminal className="w-3.5 h-3.5 text-[#1e3a42]" />
                  everleaf_db (PostgreSQL 16)
                </span>
                <button
                  onClick={handleCopy}
                  className="text-slate-600 hover:text-slate-950 text-[11px] transition-colors flex items-center gap-1 cursor-pointer"
                  title="Copy SQL Query"
                >
                  {copied ? <Check className="w-3 h-3 text-[#1e3a42]" /> : <Copy className="w-3 h-3" />}
                  <span>{copied ? "Copied" : "Copy SQL"}</span>
                </button>
              </div>
              <textarea
                value={queryText}
                onChange={(e) => setQueryText(e.target.value)}
                onKeyDown={handleKeyDown}
                rows={7}
                className="w-full bg-transparent p-4 font-mono text-base sm:text-xs text-slate-800 outline-none resize-none leading-relaxed selection:bg-[#d3e6e9] flex-1 min-h-[185px] custom-scrollbar"
                placeholder="Enter SQL, PostGIS, or pgvector query..."
              />
            </div>

          </div>
        </div>

        {/* Results Panel */}
        <div className="bg-white rounded-2xl border border-[#dce8eb] overflow-hidden flex flex-col">
          <div className="border-b border-[#e5eef0] bg-[#f4f8f9] px-4 py-2.5 flex items-center justify-between">
            <span className="text-xs font-medium text-slate-900">
              Query Results {results?.row_count !== undefined && `(${results.row_count})`}
            </span>
            {results?.elapsed_ms !== undefined && (
              <span className="text-[11px] font-mono text-slate-500">
                {results.elapsed_ms}ms
              </span>
            )}
          </div>

          <div className="p-4 flex-1">
            {!results ? (
              <div className="py-12 flex flex-col items-center justify-center text-slate-400 text-xs">
                <Terminal className="w-7 h-7 mb-2 opacity-30" />
                Click &ldquo;Run Query&rdquo; or choose a preset to view results.
              </div>
            ) : results.error ? (
              <div className="p-4 rounded-xl bg-red-50 border border-red-200 text-red-900 font-mono text-xs flex items-start gap-3">
                <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <div className="font-semibold text-red-950">Query Error</div>
                  <div className="text-red-800 text-[11px] leading-relaxed">{results.error}</div>
                </div>
              </div>
            ) : (
              <div className="overflow-x-auto max-h-[520px] overflow-y-auto custom-scrollbar rounded-xl border border-[#e5eef0]">
                <table className="w-full text-left border-collapse font-mono text-xs">
                  <thead className="sticky top-0 z-10 bg-[#f4f8f9] border-b border-[#e5eef0]">
                    <tr className="text-[11px] text-slate-600">
                      {results.columns?.map((col: string) => (
                        <th key={col} className="p-2.5 font-semibold uppercase tracking-wider">{col}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#eef5f7] text-[11px]">
                    {results.rows?.map((row: any, idx: number) => (
                      <tr key={idx} className="hover:bg-[#f4f8f9]/60 transition-colors">
                        {results.columns?.map((col: string) => (
                          <td key={col} className="p-2.5 text-slate-800">
                            {row[col]}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      </div>
    </DashboardShell>
  );
}

