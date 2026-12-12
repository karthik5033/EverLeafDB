"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { DashboardShell } from "@/components/DashboardShell";
import { formatInrFromUsd } from "@/lib/currency";
import { Search, Layers, TrendingUp } from "lucide-react";

type TabId = "diagnoses" | "treatments" | "audits" | "catalog_treatments" | "catalog_diseases";

interface DiagnosisRow {
  diagnosis_id: string;
  diagnosed_at: string | null;
  confidence_source: string;
  similarity_score: number | null;
  notes: string | null;
  disease_id: number;
  disease_name: string;
  disease_category: string;
  severity_level: string;
  tag_number: string;
  species_name: string;
  ward_name: string;
  confirmed_by: string | null;
  blob_id: string | null;
  photo_url: string | null;
  latest_treatment_name: string | null;
  latest_outcome_status: string | null;
}

interface TreatmentRecordRow {
  treatment_record_id: string;
  start_date: string | null;
  end_date: string | null;
  outcome_status: string;
  actual_cost: number;
  inspector_remarks: string | null;
  treatment_id: number;
  treatment_name: string;
  treatment_type: string;
  disease_name: string;
  severity_level: string;
  tag_number: string;
  species_name: string;
  ward_name: string;
  blob_id: string | null;
  photo_url: string | null;
}

interface AuditRow {
  log_id: number;
  action: string;
  table_name: string;
  record_id: string;
  performed_at: string | null;
  actor_name: string | null;
  tag_number: string | null;
  species_name: string | null;
  ward_name: string | null;
  status_label: string | null;
  detail_label: string | null;
}

interface TreatmentCatalogRow {
  treatment_id: number;
  name: string;
  treatment_type: string;
  standard_cost: number;
  typical_duration_days: number;
  usage_count: number;
  successful_count: number;
}

interface DiseaseCatalogRow {
  disease_id: number;
  name: string;
  category: string;
  severity_level: string;
  symptoms_description: string | null;
  diagnosis_count: number;
}

function matchesFilter(q: string, ...fields: Array<string | number | null | undefined>): boolean {
  if (!q) return true;
  return fields.some((v) => String(v ?? "").toLowerCase().includes(q));
}

function fmtDate(val: string | null | undefined): string {
  if (!val) return "—";
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return val;
  return d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
}

export default function TreatmentsAndDiagnosesPage() {
  const [tab, setTab] = useState<TabId>("diagnoses");
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);

  const [diagnoses, setDiagnoses] = useState<DiagnosisRow[]>([]);
  const [treatmentRecords, setTreatmentRecords] = useState<TreatmentRecordRow[]>([]);
  const [audits, setAudits] = useState<AuditRow[]>([]);
  const [treatmentCatalog, setTreatmentCatalog] = useState<TreatmentCatalogRow[]>([]);
  const [diseaseCatalog, setDiseaseCatalog] = useState<DiseaseCatalogRow[]>([]);

  useEffect(() => {
    fetch("/api/auth/session")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => setIsAdmin(d?.session?.user?.role === "admin"))
      .catch(() => {});

    setLoading(true);
    fetch("/api/treatments")
      .then((r) => r.json())
      .then((data) => {
        if (!data.success) {
          setError(data.error || "Could not load clinical records.");
          return;
        }
        setDiagnoses(data.recent_diagnoses || []);
        setTreatmentRecords(data.recent_treatments || []);
        setAudits(data.recent_audits || []);
        setTreatmentCatalog(data.treatments || []);
        setDiseaseCatalog(data.diseases || []);
      })
      .catch(() => setError("Failed to fetch treatments and diagnoses."))
      .finally(() => setLoading(false));
  }, []);

  const q = search.trim().toLowerCase();

  const filteredDiagnoses = useMemo(
    () =>
      diagnoses.filter((r) =>
        matchesFilter(
          q,
          r.tag_number,
          r.species_name,
          r.ward_name,
          r.disease_name,
          r.severity_level,
          r.confirmed_by,
          r.latest_treatment_name,
          r.latest_outcome_status,
          r.notes
        )
      ),
    [diagnoses, q]
  );

  const filteredTreatments = useMemo(
    () =>
      treatmentRecords.filter((r) =>
        matchesFilter(
          q,
          r.tag_number,
          r.species_name,
          r.ward_name,
          r.disease_name,
          r.treatment_name,
          r.treatment_type,
          r.outcome_status,
          r.inspector_remarks
        )
      ),
    [treatmentRecords, q]
  );

  const filteredAudits = useMemo(
    () =>
      audits.filter((r) =>
        matchesFilter(
          q,
          r.tag_number,
          r.species_name,
          r.ward_name,
          r.table_name,
          r.action,
          r.status_label,
          r.detail_label,
          r.actor_name
        )
      ),
    [audits, q]
  );

  const filteredCatalogTreatments = useMemo(
    () => treatmentCatalog.filter((r) => matchesFilter(q, r.name, r.treatment_type)),
    [treatmentCatalog, q]
  );

  const filteredCatalogDiseases = useMemo(
    () =>
      diseaseCatalog.filter((r) =>
        matchesFilter(q, r.name, r.category, r.severity_level, r.symptoms_description)
      ),
    [diseaseCatalog, q]
  );

  const tabs: Array<{ id: TabId; label: string; count: number }> = [
    { id: "diagnoses", label: "Recent Diagnoses", count: diagnoses.length },
    { id: "treatments", label: "Treatment Records", count: treatmentRecords.length },
    { id: "audits", label: "Recent Audits", count: audits.length },
    { id: "catalog_treatments", label: "Treatments", count: treatmentCatalog.length },
    { id: "catalog_diseases", label: "Diseases", count: diseaseCatalog.length },
  ];

  return (
    <DashboardShell>
      <div className="p-4 sm:p-6 md:p-8 max-w-[1400px] w-full mx-auto space-y-5 pb-20">
        <div className="pb-5 border-b border-slate-200/80 flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            <h1 className="font-serif text-3xl sm:text-4xl tracking-tight text-slate-950">
              Treatments &amp; Diagnoses
            </h1>
            <p className="text-sm text-slate-500 mt-1">
              Confirmed tree disease diagnoses, applied treatments, recent audits, and clinical reference tables.
            </p>
          </div>
          {isAdmin && (
            <Link
              href="/analytics/treatment-efficacy"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <TrendingUp className="w-3.5 h-3.5" />
              Treatment Efficacy Matrix
            </Link>
          )}
        </div>

        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex flex-wrap gap-1 p-1 rounded-xl bg-slate-100/90 border border-slate-200/70">
            {tabs.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                  tab === t.id ? "bg-white text-slate-950 shadow-xs" : "text-slate-600 hover:text-slate-900"
                }`}
              >
                {t.label} ({t.count})
              </button>
            ))}
          </div>

          <div className="relative w-full lg:w-80">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter by tree tag, ward, disease, treatment..."
              className="w-full rounded-xl border border-slate-200 bg-white pl-9 pr-3 py-2 text-base sm:text-xs text-slate-900 placeholder:text-slate-400 outline-none focus:border-slate-400"
            />
          </div>
        </div>

        {error && (
          <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700">
            {error}
          </div>
        )}

        <div className="rounded-2xl bg-white border border-slate-200/80 overflow-hidden">
          {loading ? (
            <div className="p-8 text-center text-xs text-slate-500">Loading records...</div>
          ) : tab === "diagnoses" ? (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-slate-500 font-medium">
                    <th className="py-2.5 px-3">Date</th>
                    <th className="py-2.5 px-3">Tree</th>
                    <th className="py-2.5 px-3">Disease</th>
                    <th className="py-2.5 px-3">Confirmed By</th>
                    <th className="py-2.5 px-3">Latest Treatment &amp; Outcome</th>
                    <th className="py-2.5 px-3">Notes / Photo</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredDiagnoses.map((r) => (
                    <tr key={r.diagnosis_id} className="hover:bg-slate-50/70">
                      <td className="py-2.5 px-3 whitespace-nowrap font-mono text-slate-600">
                        {fmtDate(r.diagnosed_at)}
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="font-mono font-medium text-slate-900">{r.tag_number}</div>
                        <div className="text-[11px] text-slate-500">
                          {r.species_name} · {r.ward_name}
                        </div>
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="font-medium text-slate-900">{r.disease_name}</div>
                        <div className="text-[11px] text-slate-500 capitalize">
                          {r.disease_category} · {r.severity_level}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-slate-600">
                        <div>{r.confirmed_by || "—"}</div>
                        <div className="text-[11px] text-slate-400">
                          {r.confidence_source}
                          {r.similarity_score != null ? ` (${Math.round(r.similarity_score * 100)}%)` : ""}
                        </div>
                      </td>
                      <td className="py-2.5 px-3">
                        {r.latest_treatment_name ? (
                          <>
                            <div className="text-slate-900">{r.latest_treatment_name}</div>
                            <div className="text-[11px] font-mono text-slate-500">
                              {r.latest_outcome_status}
                            </div>
                          </>
                        ) : (
                          <span className="text-slate-400">No treatment recorded</span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 max-w-xs">
                        <div className="text-slate-600 line-clamp-2">{r.notes || "—"}</div>
                        {r.blob_id && (
                          <Link
                            href={`/similarity?blob_id=${r.blob_id}`}
                            className="inline-flex items-center gap-1 text-[11px] font-medium text-[#1e3a42] hover:underline mt-1"
                          >
                            <Layers className="w-3 h-3" />
                            Inspect in Similarity Lab
                          </Link>
                        )}
                      </td>
                    </tr>
                  ))}
                  {filteredDiagnoses.length === 0 && (
                    <tr>
                      <td colSpan={6} className="py-8 text-center text-slate-400">
                        No diagnoses match the filter.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          ) : tab === "treatments" ? (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-slate-500 font-medium">
                    <th className="py-2.5 px-3">Window</th>
                    <th className="py-2.5 px-3">Tree</th>
                    <th className="py-2.5 px-3">Diagnosed Disease</th>
                    <th className="py-2.5 px-3">Treatment Protocol</th>
                    <th className="py-2.5 px-3">Outcome</th>
                    <th className="py-2.5 px-3 text-right">Cost</th>
                    <th className="py-2.5 px-3">Remarks</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredTreatments.map((r) => (
                    <tr key={r.treatment_record_id} className="hover:bg-slate-50/70">
                      <td className="py-2.5 px-3 whitespace-nowrap font-mono text-slate-600">
                        <div>{fmtDate(r.start_date)}</div>
                        <div className="text-[11px] text-slate-400">to {fmtDate(r.end_date)}</div>
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="font-mono font-medium text-slate-900">{r.tag_number}</div>
                        <div className="text-[11px] text-slate-500">
                          {r.species_name} · {r.ward_name}
                        </div>
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="font-medium text-slate-900">{r.disease_name}</div>
                        <div className="text-[11px] text-slate-500">{r.severity_level}</div>
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="text-slate-900">{r.treatment_name}</div>
                        <div className="text-[11px] text-slate-500 capitalize">
                          {r.treatment_type.replace("_", " ")}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 font-mono text-slate-800">{r.outcome_status}</td>
                      <td className="py-2.5 px-3 text-right font-mono text-slate-800">
                        {formatInrFromUsd(r.actual_cost)}
                      </td>
                      <td className="py-2.5 px-3 max-w-xs text-slate-600">
                        {r.inspector_remarks || "—"}
                      </td>
                    </tr>
                  ))}
                  {filteredTreatments.length === 0 && (
                    <tr>
                      <td colSpan={7} className="py-8 text-center text-slate-400">
                        No treatment records match the filter.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          ) : tab === "audits" ? (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-slate-500 font-medium">
                    <th className="py-2.5 px-3">Audited At</th>
                    <th className="py-2.5 px-3">Tree</th>
                    <th className="py-2.5 px-3">Table &amp; Action</th>
                    <th className="py-2.5 px-3">Status / Detail</th>
                    <th className="py-2.5 px-3">Actor</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredAudits.map((r) => (
                    <tr key={r.log_id} className="hover:bg-slate-50/70">
                      <td className="py-2.5 px-3 whitespace-nowrap font-mono text-slate-600">
                        {fmtDate(r.performed_at)}
                      </td>
                      <td className="py-2.5 px-3">
                        {r.tag_number ? (
                          <>
                            <div className="font-mono font-medium text-slate-900">{r.tag_number}</div>
                            <div className="text-[11px] text-slate-500">
                              {[r.species_name, r.ward_name].filter(Boolean).join(" · ") || "—"}
                            </div>
                          </>
                        ) : (
                          <span className="font-mono text-[11px] text-slate-400">{r.record_id}</span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 font-mono text-slate-800">
                        {r.table_name} · {r.action}
                      </td>
                      <td className="py-2.5 px-3 text-slate-700">
                        {[r.status_label, r.detail_label].filter(Boolean).join(" — ") || "—"}
                      </td>
                      <td className="py-2.5 px-3 text-slate-600">{r.actor_name || "system"}</td>
                    </tr>
                  ))}
                  {filteredAudits.length === 0 && (
                    <tr>
                      <td colSpan={5} className="py-8 text-center text-slate-400">
                        No audit records match the filter.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          ) : tab === "catalog_treatments" ? (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-slate-500 font-medium">
                    <th className="py-2.5 px-3">Protocol</th>
                    <th className="py-2.5 px-3">Type</th>
                    <th className="py-2.5 px-3 text-right">Standard Cost</th>
                    <th className="py-2.5 px-3 text-right">Duration</th>
                    <th className="py-2.5 px-3 text-right">Administered</th>
                    <th className="py-2.5 px-3 text-right">Successful</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredCatalogTreatments.map((t) => (
                    <tr key={t.treatment_id} className="hover:bg-slate-50/70">
                      <td className="py-2.5 px-3 font-medium text-slate-900">{t.name}</td>
                      <td className="py-2.5 px-3 capitalize text-slate-600">
                        {t.treatment_type.replace("_", " ")}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono">{formatInrFromUsd(t.standard_cost)}</td>
                      <td className="py-2.5 px-3 text-right font-mono">{t.typical_duration_days} days</td>
                      <td className="py-2.5 px-3 text-right font-mono">{t.usage_count}</td>
                      <td className="py-2.5 px-3 text-right font-mono">{t.successful_count}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-slate-500 font-medium">
                    <th className="py-2.5 px-3">Disease</th>
                    <th className="py-2.5 px-3">Category</th>
                    <th className="py-2.5 px-3">Severity</th>
                    <th className="py-2.5 px-3 text-right">Diagnoses</th>
                    <th className="py-2.5 px-3">Symptoms Description</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredCatalogDiseases.map((d) => (
                    <tr key={d.disease_id} className="hover:bg-slate-50/70">
                      <td className="py-2.5 px-3 font-medium text-slate-900">{d.name}</td>
                      <td className="py-2.5 px-3 capitalize text-slate-600">{d.category}</td>
                      <td className="py-2.5 px-3 font-mono text-slate-700">{d.severity_level}</td>
                      <td className="py-2.5 px-3 text-right font-mono">{d.diagnosis_count}</td>
                      <td className="py-2.5 px-3 text-slate-600 max-w-md">
                        {d.symptoms_description || "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </DashboardShell>
  );
}
