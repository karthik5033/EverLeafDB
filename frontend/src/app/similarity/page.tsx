"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { DashboardShell } from "@/components/DashboardShell";
import {
  Camera,
  CheckCircle2,
  ChevronDown,
  Image as ImageIcon,
  Loader2,
  MapPin,
  Search,
  ShieldAlert,
  Sparkles,
  Stethoscope,
  Type,
  Upload,
} from "lucide-react";

// ---- API shapes (src/app/api/similarity/route.ts, src/lib/pg/similarity.ts) ----
interface Specimen { blob_id: string; photo_url: string; body_part: string; cases: number; diseases: string[] }
interface Diagnosis { disease_id: number; disease_name: string; severity: string; category: string; cases: number }
interface TreatmentStat { treatment_name: string; treatment_type: string; total: number; successful: number; partial: number; failed: number; ongoing: number; avg_cost: number }
interface Match {
  blob_id: string; photo_url: string; body_part: string; similarity: number; score: number | null;
  strength: "strong" | "moderate" | "weak"; cases: number; source: "field" | "reference";
  reference: { shows: string; title: string; author: string | null; license: string; source_url: string } | null;
  diagnoses: Diagnosis[]; treatments: TreatmentStat[];
  trees: { tag_number: string; species: string; ward: string; inspected_at: string; notes: string | null }[];
}
interface Recommendation {
  disease_name: string; severity: string; symptoms: string | null; support: number;
  basis: "confirmed_on_file" | "similar_cases";
  best_treatment: { name: string; type: string; success_rate_percent: number; total_administered: number; avg_cost: number; avg_duration_days: number } | null;
}
interface SearchResult {
  success: boolean; error?: string; query_kind: "stored_photo" | "uploaded_photo" | "text";
  model: string; elapsed_ms: number; query_case: Diagnosis[];
  recommendation: Recommendation | null; healthy_support?: number | null; symptom_check?: { symptomatic: boolean; symptoms: string } | null; matches: Match[]; sql_executed: string;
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
const SEVERITY_STYLE: Record<string, string> = {
  CRITICAL: "bg-red-50 text-red-700 border-red-200",
  HIGH: "bg-orange-50 text-orange-700 border-orange-200",
  MODERATE: "bg-amber-50 text-amber-700 border-amber-200",
  MEDIUM: "bg-amber-50 text-amber-700 border-amber-200",
  LOW: "bg-slate-50 text-slate-600 border-slate-200",
};

const money = (n: number) => `$${n.toFixed(2)}`;
const date = (iso: string) => new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });

export default function SimilarityPage() {
  const [mode, setMode] = useState<Mode>("stored");
  const [specimens, setSpecimens] = useState<Specimen[]>([]);
  const [specimensLoaded, setSpecimensLoaded] = useState(false);
  const [selected, setSelected] = useState<Specimen | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [filePreview, setFilePreview] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [organ, setOrgan] = useState("");
  const [result, setResult] = useState<SearchResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showSql, setShowSql] = useState(false);
  const requestSeq = useRef(0);

  const search = useCallback(async (init: RequestInit) => {
    const seq = ++requestSeq.current;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/similarity", { method: "POST", ...init });
      const data = (await res.json()) as SearchResult;
      if (seq !== requestSeq.current) return; // a newer search started meanwhile
      if (!res.ok || !data.success) {
        setError(data.error || "Search failed.");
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
    (s: Specimen, organFilter = organ) => {
      setSelected(s);
      search(json({ blob_id: s.blob_id, organ: organFilter || undefined }));
    },
    [organ, search]
  );

  const searchUpload = () => {
    if (!file) return;
    const form = new FormData();
    form.append("file", file);
    if (organ) form.append("organ", organ);
    search({ body: form });
  };

  const searchText = (q = text) => {
    if (!q.trim()) return;
    setText(q);
    search(json({ text: q.trim(), organ: organ || undefined }));
  };

  // Load the field photos on file and open with the first one.
  useEffect(() => {
    fetch("/api/similarity")
      .then((r) => r.json())
      .then((data) => {
        if (!data.success) {
          setError(data.error || "Could not load specimen photos.");
          return;
        }
        setSpecimens(data.specimens);
        setSpecimensLoaded(true);
        if (data.specimens[0]) searchStored(data.specimens[0], "");
      })
      .catch(() => setError("Could not load specimen photos."));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => () => { if (filePreview) URL.revokeObjectURL(filePreview); }, [filePreview]);

  const queryImage = mode === "stored" ? selected?.photo_url : mode === "upload" ? filePreview : null;
  const isOnFile = result?.query_kind === "stored_photo" && result.query_case.length > 0;

  return (
    <DashboardShell>
      <div className="p-6 md:p-8 max-w-[1400px] w-full mx-auto flex flex-col gap-6">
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
            <div className="bg-white/85 backdrop-blur-sm p-5 rounded-2xl border border-white/90 space-y-4">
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
                    className={`flex items-center justify-center gap-1.5 py-2 rounded-lg text-xs font-medium transition-colors ${
                      mode === m ? "bg-white text-slate-950 shadow-sm" : "text-slate-500 hover:text-slate-800"
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" /> {label}
                  </button>
                ))}
              </div>

              {mode === "stored" && (
                <div>
                  <p className="text-xs text-slate-500 mb-2">Field photos from confirmed inspections. Pick one to see its look-alikes.</p>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 max-h-[420px] overflow-y-auto pr-1">
                    {specimens.map((s) => (
                      <button
                        key={s.blob_id}
                        onClick={() => searchStored(s)}
                        aria-pressed={selected?.blob_id === s.blob_id}
                        className={`text-left rounded-xl overflow-hidden border-2 transition-all ${
                          selected?.blob_id === s.blob_id ? "border-slate-900 ring-2 ring-slate-900/10" : "border-slate-200 hover:border-slate-400"
                        }`}
                      >
                        <img src={s.photo_url} alt={s.diseases.join(", ") || "Field photo"} className="w-full h-20 object-cover" loading="lazy" />
                        <div className="p-1.5 bg-white">
                          <div className="text-[11px] font-medium text-slate-900 leading-tight line-clamp-2">{s.diseases.join(" / ") || "Undiagnosed"}</div>
                          <div className="text-[10px] font-mono text-slate-500 mt-0.5 capitalize">{s.body_part} · {s.cases} cases</div>
                        </div>
                      </button>
                    ))}
                    {specimens.length === 0 && !error && (
                      <p className="col-span-full text-xs text-slate-400">
                        {specimensLoaded ? "No embedded field photos yet. Run scripts/embed-inspection-images.mjs." : "Loading photos…"}
                      </p>
                    )}
                  </div>
                </div>
              )}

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
                    className="w-full py-2.5 bg-[#1e3a42] hover:bg-[#162d33] text-white text-xs font-medium rounded-full flex items-center justify-center gap-2 disabled:opacity-50"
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
                    className="w-full rounded-xl border border-slate-200 p-3 text-sm outline-none focus:border-slate-400 resize-none"
                  />
                  <div className="flex flex-wrap gap-1.5">
                    {EXAMPLES.map((ex) => (
                      <button key={ex} onClick={() => searchText(ex)} className="px-2.5 py-1 rounded-full border border-slate-200 bg-white text-[11px] text-slate-600 hover:text-slate-950 hover:border-slate-400">
                        {ex}
                      </button>
                    ))}
                  </div>
                  <button
                    onClick={() => searchText()}
                    disabled={!text.trim() || loading}
                    className="w-full py-2.5 bg-[#1e3a42] hover:bg-[#162d33] text-white text-xs font-medium rounded-full flex items-center justify-center gap-2 disabled:opacity-50"
                  >
                    <Search className="w-3.5 h-3.5" /> Find matching cases
                  </button>
                </div>
              )}

              <div className="flex items-center justify-between gap-3 pt-3 border-t border-slate-100">
                <label htmlFor="organ" className="text-xs text-slate-600">Only compare with</label>
                <select
                  id="organ"
                  value={organ}
                  onChange={(e) => {
                    setOrgan(e.target.value);
                    if (mode === "stored" && selected) searchStored(selected, e.target.value);
                  }}
                  className="text-xs border border-slate-200 rounded-lg px-2 py-1.5 bg-white capitalize"
                >
                  <option value="">any part of the tree</option>
                  {ORGANS.map((o) => <option key={o} value={o}>{o} photos</option>)}
                </select>
              </div>
            </div>

            <div className="text-[11px] text-slate-500 leading-relaxed px-1">
              Photos and descriptions are embedded with <span className="font-mono">{result?.model ?? "gemini-embedding-2"}</span> (512 dimensions)
              and ranked in PostgreSQL by pgvector cosine distance (<code>&lt;=&gt;</code>) against inspection photos and a labelled
              Wikimedia Commons reference gallery. For photos, the score out of 100 places the raw cosine between a typical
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
                {!result.recommendation && result.healthy_support != null && (
                  <div className="bg-white rounded-2xl border border-[#dce8eb] p-5 flex items-start gap-4">
                    {queryImage && <img src={queryImage} alt="Your specimen" className="w-24 h-24 rounded-xl object-cover border border-slate-200 shrink-0" />}
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 text-xs text-slate-500">
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                        Most similar cases had no disease
                      </div>
                      <h2 className="text-xl font-semibold text-slate-950 mt-1">Looks healthy</h2>
                      <p className="text-xs text-slate-500 mt-1">
                        {Math.round(result.healthy_support * 100)}% of the weighted evidence comes from trees inspected with no disease found. A field inspector should confirm.
                      </p>
                    </div>
                  </div>
                )}
                {result.recommendation && (
                  <div className="bg-white rounded-2xl border border-[#dce8eb] p-5">
                    <div className="flex items-start gap-4">
                      {queryImage && <img src={queryImage} alt="Your specimen" className="w-24 h-24 rounded-xl object-cover border border-slate-200 shrink-0" />}
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 text-xs text-slate-500">
                          {isOnFile ? <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" /> : <Sparkles className="w-3.5 h-3.5 text-[#1e3a42]" />}
                          {isOnFile ? "Confirmed diagnosis on file for this photo" : "Most likely diagnosis from similar cases"}
                        </div>
                        <div className="flex flex-wrap items-center gap-2 mt-1">
                          <h2 className="text-xl font-semibold text-slate-950">{result.recommendation.disease_name}</h2>
                          <span className={`px-2 py-0.5 rounded-full border text-[10px] font-medium ${SEVERITY_STYLE[result.recommendation.severity] ?? SEVERITY_STYLE.LOW}`}>
                            {result.recommendation.severity}
                          </span>
                        </div>
                        {!isOnFile && (
                          <p className="text-xs text-slate-500 mt-1">
                            {Math.round(result.recommendation.support * 100)}% of the weighted evidence from the top matches. A field inspector should confirm.
                          </p>
                        )}
                        {result.recommendation.symptoms && <p className="text-xs text-slate-600 mt-2 leading-relaxed">{result.recommendation.symptoms}</p>}
                      </div>
                    </div>

                    {result.recommendation.best_treatment && (
                      <div className="mt-4 p-3 rounded-xl bg-[#f4f8f9] border border-[#e5eef0]">
                        <div className="flex items-center gap-1.5 text-xs font-medium text-slate-700">
                          <Stethoscope className="w-3.5 h-3.5" /> Best-performing treatment in the city
                        </div>
                        <div className="text-sm font-medium text-slate-950 mt-1">{result.recommendation.best_treatment.name}</div>
                        <div className="text-xs text-slate-600 mt-1 font-mono">
                          {result.recommendation.best_treatment.success_rate_percent}% success over {result.recommendation.best_treatment.total_administered} trees ·
                          avg {money(result.recommendation.best_treatment.avg_cost)} · ~{Math.round(result.recommendation.best_treatment.avg_duration_days)} days
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {result.symptom_check && (
                  <p className="px-1 text-xs text-slate-600">
                    Gemini sees: <span className="font-medium text-slate-800">{result.symptom_check.symptoms}</span>.{" "}
                    {result.symptom_check.symptomatic
                      ? "Compared only with photos of diagnosed trees."
                      : "Compared with all photos, healthy and diseased."}
                  </p>
                )}
                <div className="flex items-center justify-between px-1">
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
                      <img src={m.photo_url} alt={m.diagnoses.map((d) => d.disease_name).join(", ") || "Matched field photo"} className="sm:w-44 h-40 sm:h-auto object-cover" loading="lazy" />
                      <div className="p-4 flex-1 min-w-0 space-y-3">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-xs font-mono text-slate-400">#{i + 1}</span>
                          <span className={`px-2 py-0.5 rounded-full border text-[11px] font-medium ${STRENGTH_STYLE[m.strength]}`}>
                            {m.strength} match{m.score != null ? ` · ${m.score}/100` : ` · ${m.similarity.toFixed(3)}`}
                          </span>
                          {m.score != null && (
                            <span className="text-[11px] font-mono text-slate-400" title="Raw pgvector cosine similarity (1 - <=>)">cosine {m.similarity.toFixed(3)}</span>
                          )}
                          <span className="text-[11px] font-mono text-slate-500 capitalize">
                            {m.reference ? "Reference photo · Wikimedia Commons" : `${m.body_part} photo · ${m.cases} confirmed cases`}
                          </span>
                        </div>

                        {m.reference && (
                          <div className="space-y-1">
                            <div className="text-sm font-medium text-slate-950">{m.reference.shows}</div>
                            <a href={m.reference.source_url} target="_blank" rel="noreferrer" className="block text-[11px] text-slate-500 hover:text-slate-800 truncate">
                              {m.reference.title} · {m.reference.author ?? "unknown author"} · {m.reference.license}
                            </a>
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

                <button onClick={() => setShowSql((v) => !v)} className="self-start flex items-center gap-1 text-xs text-slate-500 hover:text-slate-800 px-1">
                  <ChevronDown className={`w-3.5 h-3.5 transition-transform ${showSql ? "rotate-180" : ""}`} /> SQL executed
                </button>
                {showSql && (
                  <pre className="text-[11px] font-mono bg-[#f4f8f9] border border-[#e5eef0] rounded-xl p-3 overflow-x-auto text-slate-700">{result.sql_executed}</pre>
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </DashboardShell>
  );
}
