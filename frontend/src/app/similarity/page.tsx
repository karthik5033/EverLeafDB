"use client";

import React, { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { DashboardShell } from "@/components/DashboardShell";
import { Badge } from "@/components/ui/badge";
import { PhotoProvenanceBadge, type PhotoLocationSource } from "@/components/PhotoProvenanceBadge";
import { SimilarityAnalysisCard } from "@/components/SimilarityAnalysisCard";
import type { SimilarityAnalysis, VisionDiagnosis } from "@/lib/similarity-types";
import { prepareImageForUpload, appendPreparedUpload } from "@/lib/client-image";
import {
  Camera,
  CheckCircle2,
  ChevronDown,
  Image as ImageIcon,
  Loader2,
  MapPin,
  Search,
  ShieldAlert,
  Type,
  Upload,
} from "lucide-react";

// ---- API shapes (src/app/api/similarity/route.ts, src/lib/pg/similarity.ts) ----
interface Specimen { blob_id: string; photo_url: string; body_part: string; cases: number; diseases: string[]; source?: "field" | "reference"; label?: string | null }
interface Diagnosis { disease_id: number; disease_name: string; severity: string; category: string; cases: number }
interface TreatmentStat { treatment_name: string; treatment_type: string; total: number; successful: number; partial: number; failed: number; ongoing: number; avg_cost: number }
interface Match {
  blob_id: string; photo_url: string; body_part: string; similarity: number; score: number | null;
  strength: "strong" | "moderate" | "weak"; cases: number; source: "field" | "reference";
  location_source?: PhotoLocationSource;
  capture_lat?: number | null;
  capture_lng?: number | null;
  metres_from_tree?: number | null;
  on_site_verified?: boolean;
  reference: { shows: string; title: string; author: string | null; license: string; source_url: string } | null;
  diagnoses: Diagnosis[]; treatments: TreatmentStat[];
  trees: { tag_number: string; species: string; ward: string; inspected_at: string; notes: string | null; lat: number | null; lng: number | null }[];
  distance_m?: number | null;
}
interface Recommendation {
  disease_name: string; severity: string; symptoms: string | null; support: number;
  basis: "confirmed_on_file" | "similar_cases";
  best_treatment: { name: string; type: string; success_rate_percent: number; total_administered: number; avg_cost: number; avg_duration_days: number } | null;
}
interface SearchResult {
  success: boolean; error?: string; query_kind: "stored_photo" | "uploaded_photo" | "text";
  model: string; elapsed_ms: number; query_case: Diagnosis[];
  recommendation: Recommendation | null; healthy_support?: number | null;
  symptom_check?: { symptomatic: boolean; symptoms: string } | null;
  vision_diagnosis?: VisionDiagnosis | null;
  symptom_error?: string | null;
  embedding_warning?: string | null;
  analysis?: SimilarityAnalysis | null;
  matches: Match[]; sql_executed: string; sql_runnable?: string | null; query_plan?: string | null; knn_ms?: number | null;
}

type Mode = "stored" | "upload" | "text";
const ORGANS = ["leaf", "bark", "trunk", "root", "canopy"];
const EXAMPLES = [
  "white powdery coating on leaves",
  "bracket fungus at the base of the trunk",
  "dark sap oozing from a crack in the bark",
  "orange rust spots on leaves",
  "crown wilting and browning in summer",
];

const STRENGTH_STYLE: Record<Match["strength"], string> = {
  strong: "bg-emerald-50 text-emerald-800 border-emerald-200",
  moderate: "bg-amber-50 text-amber-800 border-amber-200",
  weak: "bg-slate-50 text-slate-600 border-slate-200",
};

const money = (n: number) => `$${n.toFixed(2)}`;
const date = (iso: string) => new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });

export default function SimilarityPage() {
  return (
    <Suspense fallback={<DashboardShell><div className="p-8 text-sm text-slate-500">Loading Similarity Lab…</div></DashboardShell>}>
      <SimilarityContent />
    </Suspense>
  );
}

function SimilarityContent() {
  const searchParams = useSearchParams();
  const initialBlobId = searchParams.get("blob_id")?.trim() || null;
  const initialPhotoUrl = searchParams.get("photo_url")?.trim() || null;
  const contextLat = searchParams.get("lat");
  const contextLng = searchParams.get("lng");
  const contextWardId = searchParams.get("ward_id");
  const contextSpecies = searchParams.get("species");

  const [mode, setMode] = useState<Mode>(initialPhotoUrl && !initialBlobId ? "upload" : "stored");
  const [specimens, setSpecimens] = useState<Specimen[]>([]);
  const [specimensLoaded, setSpecimensLoaded] = useState(false);
  const [specimenFilter, setSpecimenFilter] = useState("");
  const [visibleSpecimens, setVisibleSpecimens] = useState(48);
  const [selected, setSelected] = useState<Specimen | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [filePreview, setFilePreview] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [organ, setOrgan] = useState("");
  const [result, setResult] = useState<SearchResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showSql, setShowSql] = useState(false);
  const [copiedSql, setCopiedSql] = useState(false);
  const requestSeq = useRef(0);

  const search = useCallback(async (init: RequestInit) => {
    const seq = ++requestSeq.current;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/similarity", { method: "POST", ...init });
      if (res.status === 413) {
        if (seq === requestSeq.current) {
          setError("Photo is too large to upload (4.5 MB limit). Please choose a smaller photo.");
          setResult(null);
        }
        return;
      }
      const data = (await res.json().catch(() => null)) as SearchResult | null;
      if (seq !== requestSeq.current) return; // a newer search started meanwhile
      if (!res.ok || !data?.success) {
        setError(data?.error || "Search failed.");
        setResult(null);
      } else {
        setResult(data);
      }
    } catch {
      if (seq === requestSeq.current) setError("Could not reach the similarity service.");
    } finally {
      if (seq === requestSeq.current) setLoading(false);
    }
  }, []);

  const json = (body: object): RequestInit => ({ headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

  const searchStored = useCallback(
    (s: Specimen, organFilter = organ, extraContext?: Record<string, string | null>) => {
      setSelected(s);
      search(
        json({
          blob_id: s.blob_id,
          organ: organFilter || undefined,
          lat: extraContext?.lat ?? undefined,
          lng: extraContext?.lng ?? undefined,
          ward_id: extraContext?.ward_id ?? undefined,
          species: extraContext?.species ?? undefined,
        })
      );
    },
    [organ, search]
  );

  const searchUploadFile = useCallback(
    async (targetFile: File, organFilter = organ) => {
      setLoading(true);
      setError(null);
      try {
        const prepared = await prepareImageForUpload(targetFile);
        const form = new FormData();
        appendPreparedUpload(form, prepared);
        if (organFilter) form.append("organ", organFilter);
        if (contextLat) form.append("lat", contextLat);
        if (contextLng) form.append("lng", contextLng);
        if (contextWardId) form.append("ward_id", contextWardId);
        if (contextSpecies) form.append("species", contextSpecies);
        await search({ body: form });
      } catch {
        setLoading(false);
        setError("Could not prepare photo for upload.");
      }
    },
    [contextLat, contextLng, contextSpecies, contextWardId, organ, search]
  );

  const searchUpload = async () => {
    if (!file) return;
    await searchUploadFile(file);
  };

  const searchText = (q = text) => {
    if (!q.trim()) return;
    setText(q);
    search(json({ text: q.trim(), organ: organ || undefined }));
  };

  // Load the field photos on file, or automatically inspect a specimen opened from the Spatial Map (?blob_id= / ?photo_url=).
  useEffect(() => {
    if (initialBlobId) {
      const targetSpecimen: Specimen = {
        blob_id: initialBlobId,
        photo_url: `/api/images/${initialBlobId}`,
        body_part: "uploaded",
        cases: 0,
        diseases: [],
      };
      setMode("stored");
      searchStored(targetSpecimen, "", {
        lat: contextLat,
        lng: contextLng,
        ward_id: contextWardId,
        species: contextSpecies,
      });
    } else if (initialPhotoUrl) {
      setMode("upload");
      setFilePreview(initialPhotoUrl);
      fetch(initialPhotoUrl)
        .then((r) => (r.ok ? r.blob() : Promise.reject(new Error("Could not load map photo"))))
        .then((blob) => {
          const loaded = new File([blob], "map-specimen.jpg", { type: blob.type || "image/jpeg" });
          setFile(loaded);
          void searchUploadFile(loaded, "");
        })
        .catch(() => setError("Could not load the selected photo from the map."));
    }

    fetch("/api/similarity")
      .then((r) => r.json())
      .then((data) => {
        if (!data.success) {
          if (!initialBlobId && !initialPhotoUrl) setError(data.error || "Could not load specimen photos.");
          return;
        }
        setSpecimens(data.specimens);
        setSpecimensLoaded(true);
        if (initialBlobId) {
          const match = (data.specimens as Specimen[]).find((s) => s.blob_id === initialBlobId);
          if (match) setSelected(match);
        } else if (!initialPhotoUrl && data.specimens[0]) {
          searchStored(data.specimens[0], "");
        }
      })
      .catch(() => {
        if (!initialBlobId && !initialPhotoUrl) setError("Could not load specimen photos.");
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => () => { if (filePreview && filePreview.startsWith("blob:")) URL.revokeObjectURL(filePreview); }, [filePreview]);

  const queryImage = mode === "stored" ? selected?.photo_url : mode === "upload" ? filePreview : null;
  const isOnFile = result?.query_kind === "stored_photo" && result.query_case.length > 0;

  return (
    <DashboardShell>
      <div className="p-4 sm:p-6 md:p-8 max-w-[1400px] w-full mx-auto flex flex-col gap-6">
        <div className="pb-5 border-b border-slate-200/80">
          <h1 className="font-serif text-3xl sm:text-4xl tracking-tight text-slate-950">Similarity Lab</h1>
          <p className="text-sm text-slate-500 mt-1 max-w-3xl">
            Show a symptom as a photo or a description and find the confirmed cases in the city that look most like it:
            what they were diagnosed as, and which treatments worked.
          </p>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* ---------- Query ---------- */}
          <div className="lg:col-span-5 lg:sticky lg:top-6 flex flex-col gap-4">
            <div className="bg-white/85 backdrop-blur-sm p-4 sm:p-5 rounded-2xl border border-white/90 space-y-4">
              <div role="tablist" aria-label="Search by" className="grid grid-cols-3 gap-1 p-1 bg-slate-100/80 rounded-xl">
                {([
                  ["stored", "Photo on file", ImageIcon],
                  ["upload", "Upload photo", Camera],
                  ["text", "Describe", Type],
                ] as const).map(([m, label, Icon]) => (
                  <button
                    key={m}
                    role="tab"
                    aria-selected={mode === m}
                    onClick={() => setMode(m)}
                    className={`min-h-10 flex flex-col sm:flex-row items-center justify-center gap-1 sm:gap-1.5 py-2 px-1.5 rounded-lg text-xs font-medium transition-colors text-center ${
                      mode === m ? "bg-white text-slate-950 shadow-sm" : "text-slate-500 hover:text-slate-800"
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5 shrink-0" /> <span>{label}</span>
                  </button>
                ))}
              </div>

              {mode === "stored" && (() => {
                const q = specimenFilter.trim().toLowerCase();
                const filteredSpecimens = q
                  ? specimens.filter((s) =>
                      [s.label ?? "", s.body_part, ...s.diseases].some((v) => v.toLowerCase().includes(q))
                    )
                  : specimens;
                const shown = filteredSpecimens.slice(0, visibleSpecimens);
                return (
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs text-slate-500">
                      {specimens.length} embedded photos (field &amp; disease reference). Pick one to find look-alikes.
                    </p>
                  </div>
                  <input
                    type="text"
                    value={specimenFilter}
                    onChange={(e) => {
                      setSpecimenFilter(e.target.value);
                      setVisibleSpecimens(48);
                    }}
                    placeholder="Filter by disease or plant (e.g. Scale, Mildew, Banana, Palm)..."
                    className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-base sm:text-xs text-slate-900 placeholder:text-slate-400 outline-none focus:border-slate-400"
                  />
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 max-h-[420px] overflow-y-auto pr-1">
                    {shown.map((s) => (
                      <button
                        key={s.blob_id}
                        onClick={() => searchStored(s)}
                        aria-pressed={selected?.blob_id === s.blob_id}
                        className={`text-left rounded-xl overflow-hidden border-2 transition-all ${
                          selected?.blob_id === s.blob_id ? "border-slate-900 ring-2 ring-slate-900/10" : "border-slate-200 hover:border-slate-400"
                        }`}
                      >
                        <img src={s.photo_url} alt={s.diseases.join(", ") || s.label || "Specimen photo"} className="w-full h-20 object-cover" loading="lazy" />
                        <div className="p-1.5 bg-white">
                          <div className="text-[11px] font-medium text-slate-900 leading-tight line-clamp-2">
                            {s.diseases.join(" / ") || s.label || "Undiagnosed"}
                          </div>
                          <div className="text-[10px] font-mono text-slate-500 mt-0.5 capitalize">
                            {s.source === "reference" ? "ref" : s.body_part}
                            {s.cases > 0 ? ` · ${s.cases} ${s.cases === 1 ? "case" : "cases"}` : ""}
                          </div>
                        </div>
                      </button>
                    ))}
                    {filteredSpecimens.length === 0 && !error && (
                      <p className="col-span-full text-xs text-slate-400">
                        {specimensLoaded ? "No matching embedded photos found." : "Loading photos…"}
                      </p>
                    )}
                  </div>
                  {filteredSpecimens.length > shown.length && (
                    <button
                      type="button"
                      onClick={() => setVisibleSpecimens((v) => v + 48)}
                      className="w-full py-1.5 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50"
                    >
                      Show more ({filteredSpecimens.length - shown.length} remaining)
                    </button>
                  )}
                </div>
                );
              })()}

              {mode === "upload" && (
                <div className="space-y-3">
                  <label className="flex flex-col items-center justify-center gap-2 border-2 border-dashed border-slate-300 rounded-xl p-4 cursor-pointer hover:bg-slate-50">
                    {filePreview ? (
                      <img src={filePreview} alt="Selected specimen" className="max-h-48 rounded-lg object-contain" />
                    ) : (
                      <>
                        <Upload className="w-5 h-5 text-slate-500" />
                        <span className="text-xs text-slate-600">Choose a field photo (JPEG, PNG or WebP, up to 10 MB)</span>
                      </>
                    )}
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      className="sr-only"
                      onChange={(e) => {
                        const f = e.target.files?.[0] ?? null;
                        setFile(f);
                        setFilePreview(f ? URL.createObjectURL(f) : null);
                      }}
                    />
                  </label>
                  <button
                    onClick={searchUpload}
                    disabled={!file || loading}
                    className="w-full min-h-10 py-2.5 bg-[#1e3a42] hover:bg-[#162d33] text-white text-xs font-medium rounded-full flex items-center justify-center gap-2 disabled:opacity-50"
                  >
                    <Search className="w-3.5 h-3.5" /> Find similar cases
                  </button>
                  <p className="text-[11px] text-slate-500">The photo is only compared, not saved.</p>
                </div>
              )}

              {mode === "text" && (
                <div className="space-y-3">
                  <textarea
                    value={text}
                    onChange={(e) => setText(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.shiftKey) {
                        e.preventDefault();
                        searchText();
                      }
                    }}
                    maxLength={300}
                    rows={3}
                    placeholder="e.g. yellow patches with dark centres on the leaves"
                    aria-label="Describe the symptoms"
                    className="w-full rounded-xl border border-slate-200 p-3 text-base sm:text-sm outline-none focus:border-slate-400 resize-none"
                  />
                  <div className="flex flex-wrap gap-1.5">
                    {EXAMPLES.map((ex) => (
                      <button key={ex} onClick={() => searchText(ex)} className="min-h-9 sm:min-h-0 px-2.5 py-1 rounded-full border border-slate-200 bg-white text-[11px] text-slate-600 hover:text-slate-950 hover:border-slate-400 text-left">
                        {ex}
                      </button>
                    ))}
                  </div>
                  <button
                    onClick={() => searchText()}
                    disabled={!text.trim() || loading}
                    className="w-full min-h-10 py-2.5 bg-[#1e3a42] hover:bg-[#162d33] text-white text-xs font-medium rounded-full flex items-center justify-center gap-2 disabled:opacity-50"
                  >
                    <Search className="w-3.5 h-3.5" /> Find matching cases
                  </button>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-100">
                <label htmlFor="organ" className="text-xs text-slate-600">Only compare with</label>
                <select
                  id="organ"
                  value={organ}
                  onChange={(e) => {
                    setOrgan(e.target.value);
                    if (mode === "stored" && selected) searchStored(selected, e.target.value);
                  }}
                  className="min-h-10 sm:min-h-0 text-base sm:text-xs border border-slate-200 rounded-lg px-2.5 py-1.5 bg-white capitalize"
                >
                  <option value="">any part of the tree</option>
                  {ORGANS.map((o) => <option key={o} value={o}>{o} photos</option>)}
                </select>
              </div>
            </div>

            <div className="text-[11px] text-slate-500 leading-relaxed px-1">
              Photos and descriptions are turned into 512-dimension vectors and ranked in PostgreSQL by pgvector cosine distance (<code>&lt;=&gt;</code>) against inspection photos
              of trees across the city's wards, each tied to its tree's location and diagnosis. For photos, the score out of 100 places the raw cosine between a typical
              unrelated photo (0) and a typical photo of the same disease (100); unrelated tree photos already have a cosine near 0.77.
            </div>
          </div>

          {/* ---------- Results ---------- */}
          <div className="lg:col-span-7 flex flex-col gap-4" aria-live="polite">
            {error && (
              <div className="flex items-start gap-2 p-4 rounded-2xl border border-red-200 bg-red-50 text-sm text-red-800">
                <ShieldAlert className="w-4 h-4 mt-0.5 shrink-0" /> {error}
              </div>
            )}

            {loading && (
              <div className="flex items-center gap-2 p-4 rounded-2xl bg-white/80 border border-white text-sm text-slate-600">
                <Loader2 className="w-4 h-4 animate-spin" /> Searching confirmed cases…
              </div>
            )}

            {result && !loading && (
              <>
                {isOnFile && (
                  <div className="bg-white rounded-2xl border border-[#dce8eb] px-4 py-3 flex items-center gap-2 text-xs text-slate-700">
                    <CheckCircle2 className="w-4 h-4 text-slate-700 shrink-0" />
                    <span>
                      Confirmed on file:{" "}
                      <strong className="text-slate-950">{result.query_case.map((d) => d.disease_name).join(", ")}</strong>
                    </span>
                  </div>
                )}

                {!result.recommendation && result.healthy_support != null && (
                  <div className="bg-white rounded-2xl border border-[#dce8eb] p-4 flex items-center gap-3 text-xs text-slate-700">
                    <CheckCircle2 className="w-4 h-4 text-slate-700 shrink-0" />
                    <div>
                      <span className="font-semibold text-slate-950">Looks healthy: </span>
                      {Math.round(result.healthy_support * 100)}% of the weighted evidence comes from trees inspected with no disease found. A field inspector should confirm.
                    </div>
                  </div>
                )}

                {result.embedding_warning && (
                  <div className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-800">
                    Vector matching note: {result.embedding_warning}
                  </div>
                )}

                {result.analysis && (
                  <SimilarityAnalysisCard
                    analysis={result.analysis}
                    symptomCheck={result.symptom_check}
                    visionDiagnosis={result.vision_diagnosis}
                    symptomError={result.symptom_error}
                    queryImage={queryImage}
                  />
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 px-1">
                  <h3 className="text-sm font-medium text-slate-900">
                    {isOnFile ? "Look-alikes to rule out" : "Most similar cases"}
                  </h3>
                  <span className="text-xs font-mono text-slate-500">{result.matches.length} photos · {result.elapsed_ms} ms</span>
                </div>

                {result.matches.length === 0 && (
                  <div className="p-4 rounded-2xl bg-white/80 border border-white text-sm text-slate-600">
                    No confirmed cases to compare with{organ ? ` among ${organ} photos` : ""}.
                  </div>
                )}

                {result.matches.map((m, i) => (
                  <article key={m.blob_id} className="bg-white rounded-2xl border border-[#dce8eb] overflow-hidden">
                    <div className="flex flex-col sm:flex-row">
                      <img src={m.photo_url} alt={m.diagnoses.map((d) => d.disease_name).join(", ") || "Matched field photo"} className="w-full sm:w-44 h-44 sm:h-auto object-cover" loading="lazy" />
                      <div className="p-4 flex-1 min-w-0 space-y-3">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-xs font-mono text-slate-400">#{i + 1}</span>
                          <span className={`px-2 py-0.5 rounded-full border text-[11px] font-medium ${STRENGTH_STYLE[m.strength]}`}>
                            {m.strength} match{m.score != null ? ` · ${m.score}/100` : ` · ${m.similarity.toFixed(3)}`}
                          </span>
                          {m.score != null && (
                            <span className="text-[11px] font-mono text-slate-400" title="Raw pgvector cosine similarity (1 - <=>)">cosine {m.similarity.toFixed(3)}</span>
                          )}
                          <Badge variant={m.source === "reference" ? "outline" : "secondary"} className="text-[10px]">
                            {m.source === "reference" ? "Reference" : "Field"}
                          </Badge>
                          <PhotoProvenanceBadge
                            location_source={m.location_source}
                            capture_lat={m.capture_lat}
                            capture_lng={m.capture_lng}
                            metres_from_tree={m.metres_from_tree}
                            on_site_verified={m.on_site_verified}
                            tree_tag={m.trees[0]?.tag_number}
                            tree_lat={m.trees[0]?.lat}
                            tree_lng={m.trees[0]?.lng}
                          />
                          <span className="text-[11px] font-mono text-slate-500 capitalize">
                            {m.reference ? "Reference photo" : `${m.body_part} photo · ${m.cases} confirmed cases`}
                            {m.distance_m != null && ` · ${m.distance_m < 1000 ? `${m.distance_m} m` : `${(m.distance_m / 1000).toFixed(1)} km`} away`}
                          </span>
                        </div>

                        {m.reference && (
                          <div className="space-y-1">
                            <div className="text-sm font-medium text-slate-950">{m.reference.shows}</div>
                          </div>
                        )}
                        <div className={`flex flex-wrap gap-1.5 ${m.reference ? "hidden" : ""}`}>
                          {m.diagnoses.map((d) => (
                            <span key={d.disease_id} className="text-sm font-medium text-slate-950">
                              {d.disease_name}
                              {m.diagnoses.length > 1 && <span className="text-xs text-slate-500 font-normal"> ({d.cases})</span>}
                            </span>
                          ))}
                        </div>

                        {m.treatments.length > 0 && (
                          <ul className="space-y-1">
                            {m.treatments.slice(0, 3).map((t) => (
                              <li key={t.treatment_name} className="text-xs text-slate-600 flex flex-wrap gap-x-2">
                                <span className="text-slate-800">{t.treatment_name}</span>
                                <span className="font-mono">
                                  {t.successful}/{t.total} cured{t.partial ? `, ${t.partial} partial` : ""}{t.failed ? `, ${t.failed} failed` : ""}{t.ongoing ? `, ${t.ongoing} ongoing` : ""} · {money(t.avg_cost)}
                                </span>
                              </li>
                            ))}
                          </ul>
                        )}

                        {m.trees.length > 0 && (
                          <div className="pt-2 border-t border-slate-100 space-y-1">
                            {m.trees.map((t) => (
                              <div key={t.tag_number + t.inspected_at} className="text-[11px] text-slate-500 flex flex-wrap items-center gap-x-2">
                                <MapPin className="w-3 h-3" />
                                <span className="font-mono text-slate-700">{t.tag_number}</span>
                                <span>{t.species} · {t.ward} · {date(t.inspected_at)}</span>
                                {t.notes && <span className="italic truncate max-w-full">“{t.notes}”</span>}
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  </article>
                ))}

                <div className="self-start flex items-center gap-3 px-1">
                  <button onClick={() => setShowSql((v) => !v)} className="flex items-center gap-1 text-xs text-slate-500 hover:text-slate-800">
                    <ChevronDown className={`w-3.5 h-3.5 transition-transform ${showSql ? "rotate-180" : ""}`} /> {result.query_plan ? "HNSW query executed" : "SQL executed"}
                  </button>
                  {result.sql_runnable && (
                    <button
                      onClick={() => navigator.clipboard.writeText(result.sql_runnable!).then(() => { setCopiedSql(true); setTimeout(() => setCopiedSql(false), 2000); })}
                      className="text-xs text-slate-500 hover:text-slate-800 underline underline-offset-2"
                      title="The exact statement with the full query vector, ready to run in pgAdmin's Query Tool"
                    >
                      {copiedSql ? "Copied" : "Copy for pgAdmin"}
                    </button>
                  )}
                </div>
                {showSql && (
                  <div className="space-y-2">
                    <pre className="text-[11px] font-mono bg-[#f4f8f9] border border-[#e5eef0] rounded-xl p-3 overflow-x-auto text-slate-700">{result.sql_executed}</pre>
                    {result.query_plan && (
                      <>
                        <div className="text-[11px] text-slate-500 px-1">
                          Query plan from PostgreSQL (EXPLAIN of the statement above){result.knn_ms != null && ` · ran in ${result.knn_ms} ms`}
                          {/hnsw/i.test(result.query_plan) ? " · uses the HNSW index" : " · HNSW index not used for this query"}
                        </div>
                        <pre className="text-[11px] font-mono bg-[#f4f8f9] border border-[#e5eef0] rounded-xl p-3 overflow-x-auto text-slate-700">{result.query_plan}</pre>
                      </>
                    )}
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </DashboardShell>
  );
}
