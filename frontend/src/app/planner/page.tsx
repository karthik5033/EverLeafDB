"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Activity,
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  Clock,
  Compass,
  Database,
  Layers,
  Loader2,
  RefreshCw,
  Search,
} from "lucide-react";
import { DashboardShell } from "@/components/DashboardShell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { UserRole } from "@/lib/auth-rbac";

interface BenchmarkRun {
  run_id: string;
  run_at: string;
  queries: number;
}

interface CorpusStats {
  rows: number;
  synthetic: number;
  real_photos: number;
  grid_cells: number;
}

interface CostModelRow {
  strategy: string;
  fixed_ms: number;
  per_unit_ms: number;
  ef_search?: number | null;
  measured_recall?: number | null;
  calibrated_at: string | null;
}

interface SummaryRow {
  selectivity_bucket: string;
  strategy: string;
  queries: number;
  avg_ms: number;
  p95_ms: number;
  avg_recall: number;
  avg_recall_eps: number;
  est_rel_error: number | null;
}

interface AutoChoiceRow {
  auto_choice: string;
  queries: number;
}

interface BenchmarkPoint {
  query_no: number;
  radius_m: number;
  window_days: number;
  true_rows: number;
  est_rows: number;
  strategy: string;
  auto_choice: string | null;
  elapsed_ms: number;
  recall: number;
  recall_eps: number | null;
}

interface BenchmarkPayload {
  success: boolean;
  error?: string;
  run: BenchmarkRun | null;
  runs: BenchmarkRun[];
  corpus?: CorpusStats;
  cost_model?: CostModelRow[];
  summary?: SummaryRow[];
  auto_choices?: AutoChoiceRow[];
  points?: BenchmarkPoint[];
}

interface SearchPlan {
  strategy: string;
  est_rows: number;
  selectivity: number;
  pool: number;
  cost_exact_ms: number | null;
  cost_tuned_post_ms: number | null;
  cost_iterative_ms: number | null;
}

interface SearchStrategyResult {
  strategy: string;
  strategy_used: string;
  elapsed_ms: number;
  returned: number;
  recall: number;
  recall_eps: number;
}

interface SearchResponse {
  success: boolean;
  error?: string;
  query_photo_id: number;
  params: { lat: number; lng: number; radius_m: number; days: number; k: number };
  true_filtered_rows: number;
  plan: SearchPlan;
  results: SearchStrategyResult[];
}

const STRATEGIES = ["exact", "naive_post", "tuned_post", "iterative", "auto"] as const;

const STRATEGY_META: Record<
  string,
  { label: string; color: string; isAuto?: boolean }
> = {
  exact: { label: "Exact scan", color: "#64748b" },
  naive_post: { label: "Naive index-then-filter", color: "#dc2626" },
  tuned_post: { label: "Tuned index-then-filter", color: "#d97706" },
  iterative: { label: "Iterative index scan", color: "#2563eb" },
  auto: { label: "Adaptive planner (ours)", color: "#0f766e", isAuto: true },
};

const DEFAULT_BUCKETS = ["1: <0.1%", "2: 0.1-1%", "3: 1-10%", "4: >10%"];
const RADIUS_OPTIONS = [150, 400, 1000, 3000, 8000, 30000];
const DAY_OPTIONS = [30, 180, 730];

function formatBucketLabel(bucket: string): string {
  return bucket.replace(/^\d+:\s*/, "");
}

function formatMs(val: number | null | undefined): string {
  if (val == null || !Number.isFinite(Number(val))) return "—";
  const n = Number(val);
  if (n >= 1000) return `${n.toFixed(0)} ms`;
  if (n >= 100) return `${n.toFixed(1)} ms`;
  return `${n.toFixed(2)} ms`;
}

function formatPct(val: number | null | undefined, digits = 1): string {
  if (val == null || !Number.isFinite(Number(val))) return "—";
  return `${(Number(val) * 100).toFixed(digits)}%`;
}

function formatCompactCount(val: number): string {
  if (val >= 1000) return `${val / 1000}k`;
  return String(val);
}

function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export default function HybridQueryPlannerPage() {
  const [userRole, setUserRole] = useState<UserRole | null>(null);
  const [data, setData] = useState<BenchmarkPayload | null>(null);
  const [selectedRunId, setSelectedRunId] = useState<string>("");
  const [loading, setLoading] = useState<boolean>(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [bucketFilter, setBucketFilter] = useState<string>("all");
  const [hoveredSeries, setHoveredSeries] = useState<{
    bucket: string;
    strategy: string;
    avg_ms: number;
    avg_recall: number;
  } | null>(null);

  // Admin benchmark run state
  const [benchQueries, setBenchQueries] = useState<string>("60");
  const [recalibrate, setRecalibrate] = useState<boolean>(false);
  const [runningBench, setRunningBench] = useState<boolean>(false);
  const [benchElapsedSec, setBenchElapsedSec] = useState<number>(0);
  const [benchNotice, setBenchNotice] = useState<{
    kind: "success" | "error";
    text: string;
  } | null>(null);

  // Live query panel state
  const [lat, setLat] = useState<string>("12.9716");
  const [lng, setLng] = useState<string>("77.5946");
  const [radiusM, setRadiusM] = useState<number>(1000);
  const [days, setDays] = useState<number>(180);
  const [kVal, setKVal] = useState<string>("10");
  const [searching, setSearching] = useState<boolean>(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [searchResult, setSearchResult] = useState<SearchResponse | null>(null);

  const loadBenchmark = useCallback(async (runId?: string) => {
    const qs = runId ? `?run_id=${encodeURIComponent(runId)}` : "";
    const res = await fetch(`/api/planner/benchmark${qs}`);
    const json = (await res.json()) as BenchmarkPayload;
    if (!res.ok || !json.success) {
      throw new Error(json.error || "Failed to load planner benchmark.");
    }
    setData(json);
    setSelectedRunId(json.run?.run_id ?? "");
    setLoadError(null);
  }, []);

  useEffect(() => {
    let active = true;
    Promise.all([
      fetch("/api/auth/session").then((r) => (r.ok ? r.json() : null)).catch(() => null),
      fetch("/api/planner/benchmark")
        .then(async (r) => {
          const json = (await r.json()) as BenchmarkPayload;
          if (!r.ok || !json.success) {
            throw new Error(json.error || "Failed to load planner benchmark.");
          }
          return json;
        }),
    ])
      .then(([sessionJson, benchJson]) => {
        if (!active) return;
        const role = sessionJson?.session?.user?.role as UserRole | undefined;
        setUserRole(role ?? null);
        setData(benchJson);
        setSelectedRunId(benchJson.run?.run_id ?? "");
        setLoadError(null);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setLoadError(err instanceof Error ? err.message : "Failed to load planner benchmark.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!runningBench) return;
    const timer = window.setInterval(() => {
      setBenchElapsedSec((prev) => prev + 1);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [runningBench]);

  const handleRefresh = async (runId?: string) => {
    setLoading(true);
    try {
      await loadBenchmark(runId);
    } catch (err: unknown) {
      setLoadError(err instanceof Error ? err.message : "Failed to load planner benchmark.");
    } finally {
      setLoading(false);
    }
  };

  const handleRunBenchmark = async () => {
    const qCount = Math.min(Math.max(Number(benchQueries) || 60, 10), 150);
    setRunningBench(true);
    setBenchElapsedSec(0);
    setBenchNotice(null);
    try {
      const res = await fetch("/api/planner/benchmark", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          queries: qCount,
          k: 10,
          recalibrate,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || "Benchmark run failed.");
      }
      await loadBenchmark(json.run_id);
      setBenchNotice({
        kind: "success",
        text: `Completed benchmark run ${String(json.run_id).slice(0, 8)} (${json.queries} queries${
          json.recalibrated ? ", recalibrated" : ""
        }${json.elapsed_ms ? ` in ${(Number(json.elapsed_ms) / 1000).toFixed(1)}s` : ""}).`,
      });
    } catch (err: unknown) {
      setBenchNotice({
        kind: "error",
        text: err instanceof Error ? err.message : "Benchmark run failed.",
      });
    } finally {
      setRunningBench(false);
    }
  };

  const handleLiveSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    setSearching(true);
    setSearchError(null);
    try {
      const res = await fetch("/api/planner/search", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          lat: Number(lat),
          lng: Number(lng),
          radius_m: radiusM,
          days,
          k: Math.min(Math.max(Number(kVal) || 10, 1), 50),
        }),
      });
      const json = (await res.json()) as SearchResponse;
      if (!res.ok || !json.success) {
        throw new Error(json.error || "Hybrid search failed.");
      }
      setSearchResult(json);
    } catch (err: unknown) {
      setSearchError(err instanceof Error ? err.message : "Hybrid search failed.");
    } finally {
      setSearching(false);
    }
  };

  const summary = useMemo(() => data?.summary ?? [], [data]);
  const autoChoices = useMemo(() => data?.auto_choices ?? [], [data]);
  const points = useMemo(() => data?.points ?? [], [data]);
  const costModel = useMemo(() => data?.cost_model ?? [], [data]);
  const corpus = data?.corpus ?? null;
  const currentRun = data?.run ?? null;
  const runs = data?.runs ?? [];

  const buckets = useMemo(() => {
    const seen = new Set(DEFAULT_BUCKETS);
    for (const row of summary) {
      if (row.selectivity_bucket) seen.add(row.selectivity_bucket);
    }
    return Array.from(seen).sort();
  }, [summary]);

  const calibratedInfo = useMemo(() => {
    const iter = costModel.find((m) => m.strategy === "iterative");
    const withEf = costModel.find((m) => m.ef_search != null);
    const withRecall = costModel.find((m) => m.measured_recall != null);
    const latestCal = costModel
      .map((m) => m.calibrated_at)
      .filter((v): v is string => Boolean(v))
      .sort()
      .pop();
    return {
      ef_search: iter?.ef_search ?? withEf?.ef_search ?? null,
      measured_recall: iter?.measured_recall ?? withRecall?.measured_recall ?? null,
      calibrated_at: latestCal ?? null,
    };
  }, [costModel]);

  const filteredSummary = useMemo(() => {
    const rows =
      bucketFilter === "all"
        ? summary
        : summary.filter((r) => r.selectivity_bucket === bucketFilter);
    return [...rows].sort((a, b) => {
      const bCmp = a.selectivity_bucket.localeCompare(b.selectivity_bucket);
      if (bCmp !== 0) return bCmp;
      return STRATEGIES.indexOf(a.strategy as (typeof STRATEGIES)[number]) -
        STRATEGIES.indexOf(b.strategy as (typeof STRATEGIES)[number]);
    });
  }, [summary, bucketFilter]);

  // Deduplicate points by query_no for the est_rows vs true_rows scatter plot
  const uniqueQueryPoints = useMemo(() => {
    const byQuery = new Map<number, BenchmarkPoint>();
    for (const pt of points) {
      if (!byQuery.has(pt.query_no) || pt.strategy === "auto") {
        byQuery.set(pt.query_no, pt);
      }
    }
    return Array.from(byQuery.values());
  }, [points]);

  // SVG Chart 1 & 2 geometry (Latency log-scale & Recall linear)
  const chartData = useMemo(() => {
    const W = 440;
    const H = 260;
    const pad = { top: 18, right: 20, bottom: 42, left: 54 };
    const plotW = W - pad.left - pad.right;
    const plotH = H - pad.top - pad.bottom;

    const validLatencies = summary
      .map((r) => Number(r.avg_ms))
      .filter((v) => Number.isFinite(v) && v > 0);
    const minVal = validLatencies.length ? Math.min(...validLatencies) : 0.5;
    const maxVal = validLatencies.length ? Math.max(...validLatencies) : 100;

    const logMin = Math.min(0, Math.floor(Math.log10(Math.max(minVal, 0.05))));
    const logMax = Math.max(logMin + 1, Math.ceil(Math.log10(Math.max(maxVal, 10))));

    const logTicks: number[] = [];
    for (let e = logMin; e <= logMax; e++) {
      logTicks.push(Math.pow(10, e));
    }

    const xForBucketIdx = (idx: number) => {
      if (buckets.length <= 1) return pad.left + plotW / 2;
      return pad.left + (idx / (buckets.length - 1)) * plotW;
    };

    const yForLatency = (ms: number) => {
      const clamped = Math.max(ms, Math.pow(10, logMin));
      const norm = (Math.log10(clamped) - logMin) / (logMax - logMin);
      return pad.top + plotH - Math.max(0, Math.min(1, norm)) * plotH;
    };

    const yForRecall = (rec: number) => {
      const clamped = Math.max(0, Math.min(1, rec));
      return pad.top + plotH - clamped * plotH;
    };

    const lookup = new Map<string, SummaryRow>();
    for (const r of summary) {
      lookup.set(`${r.strategy}::${r.selectivity_bucket}`, r);
    }

    const series = STRATEGIES.map((strategy) => {
      const pts = buckets
        .map((bucket, idx) => {
          const row = lookup.get(`${strategy}::${bucket}`);
          if (!row) return null;
          const avgMs = Number(row.avg_ms);
          const avgRec = Number(row.avg_recall);
          return {
            bucket,
            idx,
            x: xForBucketIdx(idx),
            yLat: yForLatency(avgMs),
            yRec: yForRecall(avgRec),
            avgMs,
            avgRec,
          };
        })
        .filter((p): p is NonNullable<typeof p> => p !== null);

      return {
        strategy,
        meta: STRATEGY_META[strategy],
        pts,
        latPath: pts
          .map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)},${p.yLat.toFixed(1)}`)
          .join(" "),
        recPath: pts
          .map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)},${p.yRec.toFixed(1)}`)
          .join(" "),
      };
    });

    return {
      W,
      H,
      pad,
      plotW,
      plotH,
      logTicks,
      xForBucketIdx,
      yForLatency,
      yForRecall,
      series,
    };
  }, [summary, buckets]);

  // SVG Scatter geometry (est_rows vs true_rows log-log)
  const scatterData = useMemo(() => {
    const W = 420;
    const H = 320;
    const pad = { top: 18, right: 20, bottom: 44, left: 56 };
    const plotW = W - pad.left - pad.right;
    const plotH = H - pad.top - pad.bottom;

    let maxCoord = 100;
    for (const pt of uniqueQueryPoints) {
      maxCoord = Math.max(maxCoord, Number(pt.true_rows) || 1, Number(pt.est_rows) || 1);
    }
    const logMin = 0; // 10^0 = 1
    const logMax = Math.max(2, Math.ceil(Math.log10(maxCoord)));

    const ticks: number[] = [];
    for (let e = logMin; e <= logMax; e++) {
      ticks.push(Math.pow(10, e));
    }

    const scaleX = (val: number) => {
      const lv = Math.log10(Math.max(1, val));
      const norm = (lv - logMin) / (logMax - logMin);
      return pad.left + Math.max(0, Math.min(1, norm)) * plotW;
    };

    const scaleY = (val: number) => {
      const lv = Math.log10(Math.max(1, val));
      const norm = (lv - logMin) / (logMax - logMin);
      return pad.top + plotH - Math.max(0, Math.min(1, norm)) * plotH;
    };

    const plotted = uniqueQueryPoints.map((pt) => {
      const trueR = Number(pt.true_rows) || 0;
      const estR = Number(pt.est_rows) || 0;
      const choice = pt.auto_choice || "exact";
      return {
        ...pt,
        trueR,
        estR,
        choice,
        cx: scaleX(trueR),
        cy: scaleY(estR),
        color: STRATEGY_META[choice]?.color ?? "#0f766e",
      };
    });

    return { W, H, pad, plotW, plotH, ticks, scaleX, scaleY, plotted, maxVal: Math.pow(10, logMax) };
  }, [uniqueQueryPoints]);

  const totalAutoQueries = useMemo(
    () => autoChoices.reduce((acc, c) => acc + Number(c.queries), 0),
    [autoChoices]
  );

  return (
    <DashboardShell>
      <div className="p-4 sm:p-6 md:p-8 max-w-7xl mx-auto space-y-6 pb-20">
        {/* 1. Header */}
        <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4 border-b border-slate-200/80 pb-5">
          <div className="max-w-4xl">
            <h1 className="font-serif text-3xl sm:text-4xl tracking-tight text-slate-950">
              Hybrid Query Planner
            </h1>
            <p className="text-sm text-slate-600 mt-2 leading-relaxed">
              This page benchmarks the query: &ldquo;photos that look like this one, within R metres, in the last D days.&rdquo;{" "}
              Standard PostgreSQL can either filter by location and time first and compare every remaining photo (exact, slow on wide areas) or search the HNSW vector index first and filter afterwards (fast, but silently drops results when the area is small).{" "}
              EverLeafDB estimates how many photos the area and time filter keeps from its own spatial grid and monthly histograms, predicts each plan&apos;s cost with a calibrated cost model, and runs the cheapest plan that keeps results correct.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0 w-full lg:w-auto">
            {runs.length > 1 && (
              <select
                aria-label="Select benchmark run"
                value={selectedRunId}
                onChange={(e) => handleRefresh(e.target.value)}
                disabled={loading || runningBench}
                className="h-10 sm:h-8 max-w-full rounded-full border border-input bg-white px-3 text-base sm:text-xs text-slate-700"
              >
                {runs.map((r) => (
                  <option key={r.run_id} value={r.run_id}>
                    {formatDateTime(r.run_at)} ({r.queries}q)
                  </option>
                ))}
              </select>
            )}
            <Button
              variant="outline"
              size="sm"
              onClick={() => handleRefresh(selectedRunId || undefined)}
              disabled={loading || runningBench}
              className="gap-1.5 text-xs rounded-full px-4"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
              Refresh
            </Button>
          </div>
        </div>

        {/* 7. Admin-only benchmark runner */}
        {userRole === "admin" && (
          <Card className="border-slate-200 bg-white">
            <CardContent className="p-4 flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div className="space-y-1">
                <div className="text-xs font-semibold text-slate-900">
                  Admin Benchmark Controls
                </div>
                <p className="text-xs text-slate-500">
                  Execute a fresh randomized query suite across all 5 strategies (typically takes 1–3 minutes).
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <label className="flex items-center gap-2 text-xs text-slate-700">
                  <span>Queries</span>
                  <Input
                    type="number"
                    min={10}
                    max={150}
                    value={benchQueries}
                    onChange={(e) => setBenchQueries(e.target.value)}
                    disabled={runningBench}
                    className="h-10 sm:h-8 text-base sm:text-xs font-mono bg-white"
                    style={{ width: "76px" }}
                  />
                </label>

                <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={recalibrate}
                    onChange={(e) => setRecalibrate(e.target.checked)}
                    disabled={runningBench}
                    className="rounded border-slate-300"
                  />
                  <span>Recalibrate cost model</span>
                </label>

                <Button
                  size="sm"
                  onClick={handleRunBenchmark}
                  disabled={runningBench}
                  className="gap-1.5 text-xs bg-[#1e3a42] hover:bg-[#162d33] text-white rounded-full px-4"
                >
                  {runningBench ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      Running benchmark ({benchElapsedSec}s)…
                    </>
                  ) : (
                    <>
                      <BarChart3 className="h-3.5 w-3.5" />
                      Run new benchmark
                    </>
                  )}
                </Button>
              </div>
            </CardContent>

            {runningBench && (
              <div className="px-4 pb-4">
                <div className="rounded-lg border border-slate-200 bg-[#f4f8f9] px-3 py-2 text-xs text-slate-700 flex items-center gap-2">
                  <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0 text-slate-700" />
                  <span>
                    Running {Math.min(Math.max(Number(benchQueries) || 60, 10), 150)} hybrid queries across exact, naive_post, tuned_post, iterative, and auto
                    {recalibrate ? " (after recalibrating cost weights and ef_search)" : ""}. Elapsed: {benchElapsedSec}s.
                  </span>
                </div>
              </div>
            )}

            {benchNotice && !runningBench && (
              <div className="px-4 pb-4">
                <div
                  className={`rounded-lg border px-3 py-2 text-xs flex items-center gap-2 ${
                    benchNotice.kind === "error"
                      ? "border-red-200 bg-red-50 text-red-800"
                      : "border-slate-200 bg-[#f4f8f9] text-slate-800"
                  }`}
                >
                  {benchNotice.kind === "error" ? (
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                  ) : (
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                  )}
                  <span>{benchNotice.text}</span>
                </div>
              </div>
            )}
          </Card>
        )}

        {loadError && (
          <Card className="border-red-200 bg-red-50/70">
            <CardContent className="p-4 text-xs text-red-800 flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>{loadError}</span>
            </CardContent>
          </Card>
        )}

        {/* 2. Stat Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <Card className="border-slate-200/80 bg-[#fafafa]">
            <CardContent className="p-4">
              <div className="flex items-center justify-between text-xs text-slate-500">
                <span>Benchmark Corpus</span>
                <Database className="h-3.5 w-3.5 text-slate-400" />
              </div>
              <div className="text-2xl font-semibold text-slate-950 mt-1 tabular-nums">
                {corpus ? Number(corpus.rows).toLocaleString() : "—"}
              </div>
              <div className="text-xs text-slate-500 mt-1 leading-snug">
                {corpus
                  ? `${Number(corpus.real_photos).toLocaleString()} real photos · ${Number(corpus.synthetic).toLocaleString()} synthetic benchmark variants of real photos`
                  : "Loading corpus counts…"}
              </div>
            </CardContent>
          </Card>

          <Card className="border-slate-200/80 bg-[#fafafa]">
            <CardContent className="p-4">
              <div className="flex items-center justify-between text-xs text-slate-500">
                <span>Spatial Grid Cells</span>
                <Compass className="h-3.5 w-3.5 text-slate-400" />
              </div>
              <div className="text-2xl font-semibold text-slate-950 mt-1 tabular-nums">
                {corpus ? Number(corpus.grid_cells).toLocaleString() : "—"}
              </div>
              <div className="text-xs text-slate-500 mt-1 leading-snug">
                2-D spatial grid (~275 m cells) paired with monthly time histograms
              </div>
            </CardContent>
          </Card>

          <Card className="border-slate-200/80 bg-[#fafafa]">
            <CardContent className="p-4">
              <div className="flex items-center justify-between text-xs text-slate-500">
                <span>Calibrated Search Depth</span>
                <Layers className="h-3.5 w-3.5 text-slate-400" />
              </div>
              <div className="text-2xl font-semibold text-slate-950 mt-1 tabular-nums font-mono">
                {calibratedInfo.ef_search != null ? `ef = ${calibratedInfo.ef_search}` : "—"}
              </div>
              <div className="text-xs text-slate-500 mt-1 leading-snug">
                Measured recall:{" "}
                {calibratedInfo.measured_recall != null
                  ? formatPct(calibratedInfo.measured_recall)
                  : calibratedInfo.calibrated_at
                  ? `calibrated ${formatDateTime(calibratedInfo.calibrated_at)}`
                  : "not calibrated yet"}
              </div>
            </CardContent>
          </Card>

          <Card className="border-slate-200/80 bg-[#fafafa]">
            <CardContent className="p-4">
              <div className="flex items-center justify-between text-xs text-slate-500">
                <span>Last Benchmark Run</span>
                <Clock className="h-3.5 w-3.5 text-slate-400" />
              </div>
              <div className="text-lg font-semibold text-slate-950 mt-1">
                {currentRun ? formatDateTime(currentRun.run_at) : "No runs yet"}
              </div>
              <div className="text-xs text-slate-500 mt-1 leading-snug font-mono">
                {currentRun
                  ? `${currentRun.queries} queries · #${currentRun.run_id.slice(0, 8)}`
                  : "Run a benchmark to collect measurements"}
              </div>
            </CardContent>
          </Card>
        </div>

        {/* 3. Main Result Chart (inline SVG: Latency log scale & Recall side-by-side) */}
        <Card className="border-slate-200 bg-white">
          <CardHeader className="pb-3 border-b border-slate-200/70">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-2">
              <div>
                <CardTitle className="text-base font-semibold text-slate-900 flex items-center gap-2">
                  <Activity className="h-4 w-4 text-slate-700" />
                  Latency &amp; Recall by Filter Selectivity
                </CardTitle>
                <CardDescription className="text-xs text-slate-500">
                  Average query time (log scale) and recall@k across selectivity buckets; Adaptive planner (ours) is highlighted.
                </CardDescription>
              </div>
              {hoveredSeries && (
                <div className="text-xs font-mono text-slate-700 bg-[#f4f8f9] border border-slate-200 rounded-md px-2.5 py-1">
                  {STRATEGY_META[hoveredSeries.strategy]?.label ?? hoveredSeries.strategy} ·{" "}
                  {formatBucketLabel(hoveredSeries.bucket)} · {formatMs(hoveredSeries.avg_ms)} ·{" "}
                  {formatPct(hoveredSeries.avg_recall)} recall
                </div>
              )}
            </div>

            {/* Legend */}
            <div className="flex flex-wrap items-center gap-x-5 gap-y-2 pt-3">
              {STRATEGIES.map((strategy) => {
                const meta = STRATEGY_META[strategy];
                return (
                  <div
                    key={strategy}
                    className={`flex items-center gap-2 text-xs ${
                      meta.isAuto ? "font-semibold text-slate-950" : "text-slate-600"
                    }`}
                  >
                    <span
                      className="inline-block rounded-full shrink-0"
                      style={{
                        width: meta.isAuto ? "20px" : "14px",
                        height: meta.isAuto ? "4px" : "2.5px",
                        backgroundColor: meta.color,
                      }}
                    />
                    <span>{meta.label}</span>
                  </div>
                );
              })}
            </div>
          </CardHeader>

          <CardContent className="p-5">
            {summary.length === 0 ? (
              <div className="py-12 text-center text-xs text-slate-500">
                {loading ? "Loading benchmark results…" : "No benchmark summary data available yet."}
              </div>
            ) : (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                {/* Panel A: Average Latency (log scale) */}
                <div>
                  <div className="text-xs font-medium text-slate-700 mb-2">
                    Average Latency (ms, log scale) — lower is faster
                  </div>
                  <svg
                    viewBox={`0 0 ${chartData.W} ${chartData.H}`}
                    className="w-full h-auto border border-slate-200/70 rounded-lg"
                    style={{ backgroundColor: "#fcfdfd" }}
                    role="img"
                    aria-label="Average latency by selectivity bucket"
                  >
                    {/* Horizontal log grid lines */}
                    {chartData.logTicks.map((tick) => {
                      const y = chartData.yForLatency(tick);
                      return (
                        <g key={`lat-tick-${tick}`}>
                          <line
                            x1={chartData.pad.left}
                            y1={y}
                            x2={chartData.W - chartData.pad.right}
                            y2={y}
                            stroke="#e2e8f0"
                            strokeDasharray="3,3"
                          />
                          <text
                            x={chartData.pad.left - 8}
                            y={y + 3}
                            textAnchor="end"
                            fontSize="10"
                            fill="#64748b"
                            fontFamily="monospace"
                          >
                            {tick >= 1 ? formatCompactCount(tick) : tick}
                          </text>
                        </g>
                      );
                    })}

                    {/* X axis bucket ticks */}
                    {buckets.map((bucket, idx) => {
                      const x = chartData.xForBucketIdx(idx);
                      return (
                        <g key={`lat-x-${bucket}`}>
                          <line
                            x1={x}
                            y1={chartData.pad.top}
                            x2={x}
                            y2={chartData.H - chartData.pad.bottom}
                            stroke="#f1f5f9"
                          />
                          <text
                            x={x}
                            y={chartData.H - chartData.pad.bottom + 18}
                            textAnchor="middle"
                            fontSize="10"
                            fill="#475569"
                          >
                            {formatBucketLabel(bucket)}
                          </text>
                        </g>
                      );
                    })}

                    {/* Axes border */}
                    <line
                      x1={chartData.pad.left}
                      y1={chartData.H - chartData.pad.bottom}
                      x2={chartData.W - chartData.pad.right}
                      y2={chartData.H - chartData.pad.bottom}
                      stroke="#cbd5e1"
                    />
                    <line
                      x1={chartData.pad.left}
                      y1={chartData.pad.top}
                      x2={chartData.pad.left}
                      y2={chartData.H - chartData.pad.bottom}
                      stroke="#cbd5e1"
                    />

                    {/* Series paths & points (auto drawn last to stay on top) */}
                    {chartData.series.map((s) => (
                      <g key={`lat-series-${s.strategy}`}>
                        {s.pts.length > 1 && (
                          <path
                            d={s.latPath}
                            fill="none"
                            stroke={s.meta.color}
                            strokeWidth={s.meta.isAuto ? 3.5 : 2}
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            opacity={s.meta.isAuto ? 1 : 0.85}
                          />
                        )}
                        {s.pts.map((p) => (
                          <circle
                            key={`lat-pt-${s.strategy}-${p.bucket}`}
                            cx={p.x}
                            cy={p.yLat}
                            r={s.meta.isAuto ? 5.5 : 3.5}
                            fill={s.meta.color}
                            stroke="#ffffff"
                            strokeWidth={s.meta.isAuto ? 1.75 : 1}
                            className="cursor-pointer"
                            onMouseEnter={() =>
                              setHoveredSeries({
                                bucket: p.bucket,
                                strategy: s.strategy,
                                avg_ms: p.avgMs,
                                avg_recall: p.avgRec,
                              })
                            }
                            onMouseLeave={() => setHoveredSeries(null)}
                          >
                            <title>
                              {s.meta.label} ({formatBucketLabel(p.bucket)}): {formatMs(p.avgMs)}
                            </title>
                          </circle>
                        ))}
                      </g>
                    ))}

                    <text
                      x={chartData.pad.left + chartData.plotW / 2}
                      y={chartData.H - 6}
                      textAnchor="middle"
                      fontSize="10"
                      fill="#64748b"
                    >
                      Selectivity (% of corpus matching filter)
                    </text>
                  </svg>
                </div>

                {/* Panel B: Average Recall */}
                <div>
                  <div className="text-xs font-medium text-slate-700 mb-2">
                    Average Recall@k — higher is more accurate (95% target dashed)
                  </div>
                  <svg
                    viewBox={`0 0 ${chartData.W} ${chartData.H}`}
                    className="w-full h-auto border border-slate-200/70 rounded-lg"
                    style={{ backgroundColor: "#fcfdfd" }}
                    role="img"
                    aria-label="Average recall by selectivity bucket"
                  >
                    {[0, 0.25, 0.5, 0.75, 1].map((tick) => {
                      const y = chartData.yForRecall(tick);
                      return (
                        <g key={`rec-tick-${tick}`}>
                          <line
                            x1={chartData.pad.left}
                            y1={y}
                            x2={chartData.W - chartData.pad.right}
                            y2={y}
                            stroke="#e2e8f0"
                            strokeDasharray="3,3"
                          />
                          <text
                            x={chartData.pad.left - 8}
                            y={y + 3}
                            textAnchor="end"
                            fontSize="10"
                            fill="#64748b"
                            fontFamily="monospace"
                          >
                            {Math.round(tick * 100)}%
                          </text>
                        </g>
                      );
                    })}

                    {/* 95% target reference line */}
                    <line
                      x1={chartData.pad.left}
                      y1={chartData.yForRecall(0.95)}
                      x2={chartData.W - chartData.pad.right}
                      y2={chartData.yForRecall(0.95)}
                      stroke="#94a3b8"
                      strokeDasharray="5,4"
                    />

                    {buckets.map((bucket, idx) => {
                      const x = chartData.xForBucketIdx(idx);
                      return (
                        <g key={`rec-x-${bucket}`}>
                          <line
                            x1={x}
                            y1={chartData.pad.top}
                            x2={x}
                            y2={chartData.H - chartData.pad.bottom}
                            stroke="#f1f5f9"
                          />
                          <text
                            x={x}
                            y={chartData.H - chartData.pad.bottom + 18}
                            textAnchor="middle"
                            fontSize="10"
                            fill="#475569"
                          >
                            {formatBucketLabel(bucket)}
                          </text>
                        </g>
                      );
                    })}

                    <line
                      x1={chartData.pad.left}
                      y1={chartData.H - chartData.pad.bottom}
                      x2={chartData.W - chartData.pad.right}
                      y2={chartData.H - chartData.pad.bottom}
                      stroke="#cbd5e1"
                    />
                    <line
                      x1={chartData.pad.left}
                      y1={chartData.pad.top}
                      x2={chartData.pad.left}
                      y2={chartData.H - chartData.pad.bottom}
                      stroke="#cbd5e1"
                    />

                    {chartData.series.map((s) => (
                      <g key={`rec-series-${s.strategy}`}>
                        {s.pts.length > 1 && (
                          <path
                            d={s.recPath}
                            fill="none"
                            stroke={s.meta.color}
                            strokeWidth={s.meta.isAuto ? 3.5 : 2}
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            opacity={s.meta.isAuto ? 1 : 0.85}
                          />
                        )}
                        {s.pts.map((p) => (
                          <circle
                            key={`rec-pt-${s.strategy}-${p.bucket}`}
                            cx={p.x}
                            cy={p.yRec}
                            r={s.meta.isAuto ? 5.5 : 3.5}
                            fill={s.meta.color}
                            stroke="#ffffff"
                            strokeWidth={s.meta.isAuto ? 1.75 : 1}
                            className="cursor-pointer"
                            onMouseEnter={() =>
                              setHoveredSeries({
                                bucket: p.bucket,
                                strategy: s.strategy,
                                avg_ms: p.avgMs,
                                avg_recall: p.avgRec,
                              })
                            }
                            onMouseLeave={() => setHoveredSeries(null)}
                          >
                            <title>
                              {s.meta.label} ({formatBucketLabel(p.bucket)}): {formatPct(p.avgRec)}
                            </title>
                          </circle>
                        ))}
                      </g>
                    ))}

                    <text
                      x={chartData.pad.left + chartData.plotW / 2}
                      y={chartData.H - 6}
                      textAnchor="middle"
                      fontSize="10"
                      fill="#64748b"
                    >
                      Selectivity (% of corpus matching filter)
                    </text>
                  </svg>
                </div>
              </div>
            )}
          </CardContent>
        </Card>

        {/* 4. Summary Table per Bucket and Strategy */}
        <Card className="border-slate-200 bg-white">
          <CardHeader className="border-b border-slate-200 py-3.5">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div>
                <CardTitle className="text-base font-semibold text-slate-900">
                  Bucket &amp; Strategy Summary
                </CardTitle>
                <CardDescription className="text-xs text-slate-500">
                  Latency percentiles, exact and 1%-tolerance recall, and selectivity estimation error from{" "}
                  <code className="font-mono text-slate-800">vw_hybrid_bench_summary</code>
                </CardDescription>
              </div>

              <Tabs value={bucketFilter} onValueChange={setBucketFilter} className="w-full md:w-auto">
                <TabsList className="h-auto min-h-10 md:min-h-8 w-full md:w-auto justify-start overflow-x-auto no-scrollbar max-w-full">
                  <TabsTrigger value="all" className="min-h-9 md:min-h-7 text-xs px-2.5 shrink-0">
                    All buckets
                  </TabsTrigger>
                  {buckets.map((b) => (
                    <TabsTrigger key={b} value={b} className="min-h-9 md:min-h-7 text-xs px-2.5 shrink-0">
                      {formatBucketLabel(b)}
                    </TabsTrigger>
                  ))}
                </TabsList>
              </Tabs>
            </div>
          </CardHeader>

          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow className="text-xs bg-muted/20">
                  <TableHead>Selectivity Bucket</TableHead>
                  <TableHead>Strategy</TableHead>
                  <TableHead className="text-right">Queries</TableHead>
                  <TableHead className="text-right">Avg (ms)</TableHead>
                  <TableHead className="text-right">P95 (ms)</TableHead>
                  <TableHead className="text-right">Avg Recall</TableHead>
                  <TableHead className="text-right">Recall (1% tol.)</TableHead>
                  <TableHead className="text-right">Estimate Error</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredSummary.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={8} className="text-center py-6 text-xs text-slate-500">
                      {loading ? "Loading summary…" : "No benchmark rows for this selection."}
                    </TableCell>
                  </TableRow>
                ) : (
                  filteredSummary.map((row) => {
                    const meta = STRATEGY_META[row.strategy];
                    const isAuto = row.strategy === "auto";
                    return (
                      <TableRow
                        key={`${row.selectivity_bucket}-${row.strategy}`}
                        className={`text-xs ${isAuto ? "bg-[#f4f8f9] font-medium" : ""}`}
                      >
                        <TableCell className="font-mono text-slate-700">
                          {formatBucketLabel(row.selectivity_bucket)}
                        </TableCell>
                        <TableCell>
                          <div className="flex items-center gap-2">
                            <span
                              className="inline-block w-2.5 h-2.5 rounded-full shrink-0"
                              style={{ backgroundColor: meta?.color ?? "#64748b" }}
                            />
                            <span className="text-slate-900">
                              {meta?.label ?? row.strategy}
                            </span>
                            {isAuto && (
                              <Badge variant="default" className="text-xs py-0">
                                auto
                              </Badge>
                            )}
                          </div>
                        </TableCell>
                        <TableCell className="text-right font-mono">{row.queries}</TableCell>
                        <TableCell className="text-right font-mono">{formatMs(row.avg_ms)}</TableCell>
                        <TableCell className="text-right font-mono">{formatMs(row.p95_ms)}</TableCell>
                        <TableCell className="text-right font-mono">{formatPct(row.avg_recall)}</TableCell>
                        <TableCell className="text-right font-mono">{formatPct(row.avg_recall_eps)}</TableCell>
                        <TableCell className="text-right font-mono text-slate-600">
                          {row.est_rel_error != null ? formatPct(row.est_rel_error) : "—"}
                        </TableCell>
                      </TableRow>
                    );
                  })
                )}
              </TableBody>
            </Table>
          </CardContent>
        </Card>

        {/* 5. Planner Decisions Panel */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Auto Choices Distribution */}
          <Card className="lg:col-span-5 border-slate-200 bg-white">
            <CardHeader className="pb-3 border-b border-slate-200/70">
              <CardTitle className="text-base font-semibold text-slate-900">
                Planner Decisions
              </CardTitle>
              <CardDescription className="text-xs text-slate-500">
                Breakdown of physical plans selected by <code className="font-mono text-slate-800">auto</code> across the benchmark run
              </CardDescription>
            </CardHeader>
            <CardContent className="p-5 space-y-4">
              {autoChoices.length === 0 ? (
                <div className="text-xs text-slate-500 py-6 text-center">
                  No planner choice records for this run.
                </div>
              ) : (
                <div className="space-y-3">
                  {autoChoices.map((c) => {
                    const meta = STRATEGY_META[c.auto_choice];
                    const share = totalAutoQueries > 0 ? (Number(c.queries) / totalAutoQueries) * 100 : 0;
                    return (
                      <div key={c.auto_choice} className="space-y-1.5">
                        <div className="flex flex-wrap items-center justify-between gap-1 text-xs">
                          <div className="flex flex-wrap items-center gap-2">
                            <span
                              className="inline-block w-2.5 h-2.5 rounded-full shrink-0"
                              style={{ backgroundColor: meta?.color ?? "#64748b" }}
                            />
                            <span className="font-medium text-slate-900">
                              {meta?.label ?? c.auto_choice}
                            </span>
                            <span className="font-mono text-slate-400">({c.auto_choice})</span>
                          </div>
                          <div className="font-mono text-slate-700">
                            {c.queries} queries ({share.toFixed(1)}%)
                          </div>
                        </div>
                        <div className="h-2 w-full rounded-full bg-slate-100 overflow-hidden">
                          <div
                            className="h-full rounded-full"
                            style={{
                              width: `${Math.max(2, share)}%`,
                              backgroundColor: meta?.color ?? "#64748b",
                            }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {costModel.length > 0 && (
                <div className="pt-3 border-t border-slate-200/70 space-y-2">
                  <div className="text-xs font-semibold text-slate-800">
                    Calibrated Cost Model Weights
                  </div>
                  <div className="space-y-1">
                    {costModel.map((m) => (
                      <div
                        key={m.strategy}
                        className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono text-slate-600"
                      >
                        <span>{STRATEGY_META[m.strategy]?.label ?? m.strategy}</span>
                        <span>
                          {Number(m.fixed_ms).toFixed(2)} + {Number(m.per_unit_ms).toFixed(5)}/u
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </CardContent>
          </Card>

          {/* Scatter Plot: est_rows vs true_rows (log-log) */}
          <Card className="lg:col-span-7 border-slate-200 bg-white">
            <CardHeader className="pb-3 border-b border-slate-200/70">
              <CardTitle className="text-base font-semibold text-slate-900">
                Selectivity Estimation Accuracy (est_rows vs true_rows)
              </CardTitle>
              <CardDescription className="text-xs text-slate-500">
                Log-log comparison of grid + histogram estimates against actual matching rows; dashed line is y = x.
              </CardDescription>
            </CardHeader>
            <CardContent className="p-5">
              {scatterData.plotted.length === 0 ? (
                <div className="text-xs text-slate-500 py-10 text-center">
                  No query point data available.
                </div>
              ) : (
                <svg
                  viewBox={`0 0 ${scatterData.W} ${scatterData.H}`}
                  className="w-full h-auto border border-slate-200/70 rounded-lg"
                  style={{ backgroundColor: "#fcfdfd" }}
                  role="img"
                  aria-label="Estimated rows versus true rows log-log scatter plot"
                >
                  {/* Grid lines */}
                  {scatterData.ticks.map((t) => {
                    const x = scatterData.scaleX(t);
                    const y = scatterData.scaleY(t);
                    return (
                      <g key={`sc-tick-${t}`}>
                        <line
                          x1={x}
                          y1={scatterData.pad.top}
                          x2={x}
                          y2={scatterData.H - scatterData.pad.bottom}
                          stroke="#e2e8f0"
                          strokeDasharray="3,3"
                        />
                        <line
                          x1={scatterData.pad.left}
                          y1={y}
                          x2={scatterData.W - scatterData.pad.right}
                          y2={y}
                          stroke="#e2e8f0"
                          strokeDasharray="3,3"
                        />
                        <text
                          x={x}
                          y={scatterData.H - scatterData.pad.bottom + 16}
                          textAnchor="middle"
                          fontSize="10"
                          fill="#64748b"
                          fontFamily="monospace"
                        >
                          {formatCompactCount(t)}
                        </text>
                        <text
                          x={scatterData.pad.left - 8}
                          y={y + 3}
                          textAnchor="end"
                          fontSize="10"
                          fill="#64748b"
                          fontFamily="monospace"
                        >
                          {formatCompactCount(t)}
                        </text>
                      </g>
                    );
                  })}

                  {/* Axes */}
                  <line
                    x1={scatterData.pad.left}
                    y1={scatterData.H - scatterData.pad.bottom}
                    x2={scatterData.W - scatterData.pad.right}
                    y2={scatterData.H - scatterData.pad.bottom}
                    stroke="#cbd5e1"
                  />
                  <line
                    x1={scatterData.pad.left}
                    y1={scatterData.pad.top}
                    x2={scatterData.pad.left}
                    y2={scatterData.H - scatterData.pad.bottom}
                    stroke="#cbd5e1"
                  />

                  {/* y = x line */}
                  <line
                    x1={scatterData.scaleX(1)}
                    y1={scatterData.scaleY(1)}
                    x2={scatterData.scaleX(scatterData.maxVal)}
                    y2={scatterData.scaleY(scatterData.maxVal)}
                    stroke="#475569"
                    strokeWidth={1.5}
                    strokeDasharray="5,4"
                  />
                  <text
                    x={scatterData.scaleX(scatterData.maxVal) - 4}
                    y={scatterData.scaleY(scatterData.maxVal) + 14}
                    textAnchor="end"
                    fontSize="10"
                    fill="#475569"
                    fontFamily="monospace"
                  >
                    y = x
                  </text>

                  {/* Scatter points */}
                  {scatterData.plotted.map((pt) => (
                    <circle
                      key={`sc-pt-${pt.query_no}`}
                      cx={pt.cx}
                      cy={pt.cy}
                      r={4}
                      fill={pt.color}
                      fillOpacity={0.8}
                      stroke="#ffffff"
                      strokeWidth={1}
                    >
                      <title>
                        Query #{pt.query_no}: true={pt.trueR}, est={pt.estR.toFixed(1)}, auto={pt.choice} (R={pt.radius_m}m, D={pt.window_days}d)
                      </title>
                    </circle>
                  ))}

                  <text
                    x={scatterData.pad.left + scatterData.plotW / 2}
                    y={scatterData.H - 6}
                    textAnchor="middle"
                    fontSize="10"
                    fill="#64748b"
                  >
                    True matching rows (log scale)
                  </text>
                  <text
                    x={14}
                    y={scatterData.pad.top + scatterData.plotH / 2}
                    textAnchor="middle"
                    fontSize="10"
                    fill="#64748b"
                    transform={`rotate(-90 14 ${scatterData.pad.top + scatterData.plotH / 2})`}
                  >
                    Estimated rows (log scale)
                  </text>
                </svg>
              )}
            </CardContent>
          </Card>
        </div>

        {/* 6. Live Query Panel */}
        <Card className="border-slate-200 bg-white">
          <CardHeader className="pb-3 border-b border-slate-200/70">
            <CardTitle className="text-base font-semibold text-slate-900 flex items-center gap-2">
              <Search className="h-4 w-4 text-slate-700" />
              Live Hybrid Query Inspector
            </CardTitle>
            <CardDescription className="text-xs text-slate-500">
              Test one spatial + temporal + vector query against all 5 execution strategies and compare actual latency and recall against the planner&apos;s cost prediction.
            </CardDescription>
          </CardHeader>

          <CardContent className="p-5 space-y-5">
            <form onSubmit={handleLiveSearch} className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 items-end">
              <label className="space-y-1 text-xs">
                <span className="text-slate-600 font-medium block">Latitude</span>
                <Input
                  type="number"
                  step="0.0001"
                  value={lat}
                  onChange={(e) => setLat(e.target.value)}
                  className="h-10 sm:h-9 text-base sm:text-xs font-mono"
                />
              </label>

              <label className="space-y-1 text-xs">
                <span className="text-slate-600 font-medium block">Longitude</span>
                <Input
                  type="number"
                  step="0.0001"
                  value={lng}
                  onChange={(e) => setLng(e.target.value)}
                  className="h-10 sm:h-9 text-base sm:text-xs font-mono"
                />
              </label>

              <label className="space-y-1 text-xs">
                <span className="text-slate-600 font-medium block">Radius (metres)</span>
                <select
                  value={radiusM}
                  onChange={(e) => setRadiusM(Number(e.target.value))}
                  className="flex h-10 sm:h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-base sm:text-xs font-mono shadow-xs focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                >
                  {RADIUS_OPTIONS.map((r) => (
                    <option key={r} value={r}>
                      {r.toLocaleString()} m
                    </option>
                  ))}
                </select>
              </label>

              <label className="space-y-1 text-xs">
                <span className="text-slate-600 font-medium block">Time Window</span>
                <select
                  value={days}
                  onChange={(e) => setDays(Number(e.target.value))}
                  className="flex h-10 sm:h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-base sm:text-xs font-mono shadow-xs focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                >
                  {DAY_OPTIONS.map((d) => (
                    <option key={d} value={d}>
                      {d} days
                    </option>
                  ))}
                </select>
              </label>

              <label className="space-y-1 text-xs">
                <span className="text-slate-600 font-medium block">Top-k</span>
                <Input
                  type="number"
                  min={1}
                  max={50}
                  value={kVal}
                  onChange={(e) => setKVal(e.target.value)}
                  className="h-10 sm:h-9 text-base sm:text-xs font-mono"
                />
              </label>

              <Button
                type="submit"
                disabled={searching}
                className="h-10 sm:h-9 col-span-2 sm:col-span-1 bg-[#1e3a42] hover:bg-[#162d33] text-white text-xs gap-1.5"
              >
                {searching ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    Running…
                  </>
                ) : (
                  <>
                    <Search className="h-3.5 w-3.5" />
                    Run query
                  </>
                )}
              </Button>
            </form>

            {searchError && (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800 flex items-center gap-2">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                <span>{searchError}</span>
              </div>
            )}

            {searchResult && (
              <div className="space-y-4">
                {/* Plan & Predicted Costs */}
                <div className="rounded-xl border border-slate-200 bg-[#fafafa] p-4 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
                  <div>
                    <div className="text-xs text-slate-500">Chosen Plan</div>
                    <div className="text-sm font-semibold text-slate-950 mt-1 flex items-center gap-2">
                      <span>{STRATEGY_META[searchResult.plan.strategy]?.label ?? searchResult.plan.strategy}</span>
                      <Badge variant="default" className="text-xs font-mono py-0">
                        {searchResult.plan.strategy}
                      </Badge>
                    </div>
                    <div className="text-xs text-slate-500 mt-1 font-mono">
                      Query photo #{searchResult.query_photo_id}
                    </div>
                  </div>

                  <div>
                    <div className="text-xs text-slate-500">Selectivity Estimate</div>
                    <div className="text-sm font-semibold text-slate-950 mt-1 font-mono">
                      est. {Number(searchResult.plan.est_rows).toFixed(1)} rows (true {searchResult.true_filtered_rows})
                    </div>
                    <div className="text-xs text-slate-500 mt-1 font-mono">
                      Selectivity {formatPct(searchResult.plan.selectivity, 3)} · HNSW pool {Number(searchResult.plan.pool).toLocaleString()}
                    </div>
                  </div>

                  <div>
                    <div className="text-xs text-slate-500">Predicted Cost (Exact / Tuned)</div>
                    <div className="text-xs font-mono text-slate-800 mt-1.5 space-y-0.5">
                      <div>Exact scan: {formatMs(searchResult.plan.cost_exact_ms)}</div>
                      <div>
                        Tuned post:{" "}
                        {searchResult.plan.cost_tuned_post_ms != null
                          ? formatMs(searchResult.plan.cost_tuned_post_ms)
                          : "Infeasible (pool > 1,000)"}
                      </div>
                    </div>
                  </div>

                  <div>
                    <div className="text-xs text-slate-500">Predicted Cost (Iterative)</div>
                    <div className="text-xs font-mono text-slate-800 mt-1.5">
                      Iterative scan:{" "}
                      {searchResult.plan.cost_iterative_ms != null
                        ? formatMs(searchResult.plan.cost_iterative_ms)
                        : "Infeasible (pool > 20,000)"}
                    </div>
                  </div>
                </div>

                {/* Per-strategy actual results */}
                <div className="border border-slate-200 rounded-lg overflow-hidden">
                  <Table>
                    <TableHeader>
                      <TableRow className="text-xs bg-muted/20">
                        <TableHead>Strategy</TableHead>
                        <TableHead>Executed Plan</TableHead>
                        <TableHead className="text-right">Latency</TableHead>
                        <TableHead className="text-right">Returned</TableHead>
                        <TableHead className="text-right">Recall</TableHead>
                        <TableHead className="text-right">Recall (1% tol.)</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {searchResult.results.map((r) => {
                        const meta = STRATEGY_META[r.strategy];
                        const isUsedByAuto = r.strategy === searchResult.plan.strategy;
                        const isAutoRow = r.strategy === "auto";
                        return (
                          <TableRow
                            key={r.strategy}
                            className={`text-xs ${
                              isUsedByAuto ? "bg-[#f4f8f9] font-medium" : ""
                            }`}
                          >
                            <TableCell>
                              <div className="flex items-center gap-2">
                                <span
                                  className="inline-block w-2.5 h-2.5 rounded-full shrink-0"
                                  style={{ backgroundColor: meta?.color ?? "#64748b" }}
                                />
                                <span className="text-slate-900">
                                  {meta?.label ?? r.strategy}
                                </span>
                                {isUsedByAuto && (
                                  <Badge variant="default" className="text-xs py-0">
                                    Used by auto
                                  </Badge>
                                )}
                                {isAutoRow && (
                                  <Badge variant="outline" className="text-xs py-0">
                                    auto
                                  </Badge>
                                )}
                              </div>
                            </TableCell>
                            <TableCell className="font-mono text-slate-600">
                              {r.strategy_used}
                            </TableCell>
                            <TableCell className="text-right font-mono">
                              {formatMs(r.elapsed_ms)}
                            </TableCell>
                            <TableCell className="text-right font-mono">{r.returned}</TableCell>
                            <TableCell className="text-right font-mono">
                              {formatPct(r.recall)}
                            </TableCell>
                            <TableCell className="text-right font-mono">
                              {formatPct(r.recall_eps)}
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </DashboardShell>
  );
}
