"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { DashboardShell } from "@/components/DashboardShell";
import type { CitizenReport, CitizenReportStatus } from "@/lib/citizen-reporting";

const STATUS_OPTIONS: Array<"ALL" | CitizenReportStatus> = [
  "ALL",
  "SUBMITTED",
  "ROUTED",
  "ASSIGNED",
  "IN_PROGRESS",
  "RESOLVED_PENDING_REVIEW",
  "RESOLVED",
  "REJECTED",
  "ESCALATED"
];

const extractBlobId = (url: string | null | undefined): string | null => {
  if (!url) return null;
  const m = url.match(/\/api\/images\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i);
  return m ? m[1] : null;
};

function similarityHrefForReport(report: CitizenReport): string | null {
  const blobId = report.photo_blob_id || extractBlobId(report.photo_url);
  const qs = new URLSearchParams();
  if (blobId) qs.set("blob_id", blobId);
  else if (report.photo_url) qs.set("photo_url", report.photo_url);
  else return null;
  if (Number.isFinite(report.latitude)) qs.set("lat", String(report.latitude));
  if (Number.isFinite(report.longitude)) qs.set("lng", String(report.longitude));
  if (report.ward_id) qs.set("ward_id", String(report.ward_id));
  return `/similarity?${qs.toString()}`;
}

export default function AdminReportsHistoryPage() {
  const [reports, setReports] = useState<CitizenReport[]>([]);
  const [statusFilter, setStatusFilter] = useState<"ALL" | CitizenReportStatus>("ALL");
  const [search, setSearch] = useState("");
  const [submittedSearch, setSubmittedSearch] = useState("");
  const [refreshTick, setRefreshTick] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [updatingId, setUpdatingId] = useState<string | null>(null);
  const [inspectors, setInspectors] = useState<Array<{ user_id: string; name: string; assigned_ward_id: number | null }>>([]);

  useEffect(() => {
    fetch("/api/admin/staff")
      .then((res) => res.json())
      .then((data) => {
        if (!data.success) return;
        setInspectors(
          (data.staff || [])
            .filter((u: { role: string }) => u.role === "field_inspector")
            .map((u: { user_id: string; full_name?: string; username: string; assigned_ward_id: number | null }) => ({
              user_id: u.user_id,
              name: u.full_name || u.username,
              assigned_ward_id: u.assigned_ward_id
            }))
        );
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    let cancelled = false;
    const params = new URLSearchParams();
    if (statusFilter !== "ALL") params.set("status", statusFilter);
    if (submittedSearch.trim()) params.set("search", submittedSearch.trim());
    const qs = params.toString();

    fetch(`/api/reports${qs ? `?${qs}` : ""}`)
      .then(async (res) => ({ ok: res.ok, data: await res.json() }))
      .then(({ ok, data }) => {
        if (cancelled) return;
        if (!ok || !data.success) {
          setReports([]);
          setError(data.error || "Unable to load citizen reports.");
        } else {
          setReports(data.reports || []);
          setError(null);
        }
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setReports([]);
        setError(err instanceof Error ? err.message : "Failed to load citizen reports.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [statusFilter, submittedSearch, refreshTick]);

  const handleStatusChange = async (reportId: string, nextStatus: CitizenReportStatus) => {
    setUpdatingId(reportId);
    setError(null);
    try {
      const res = await fetch(`/api/reports/${reportId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: nextStatus })
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        setError(data.error || "Failed to update report status.");
      } else {
        setRefreshTick((t) => t + 1);
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to update report status.");
    } finally {
      setUpdatingId(null);
    }
  };

  const handleAssign = async (reportId: string, inspectorId: string) => {
    if (!inspectorId) return;
    setUpdatingId(reportId);
    setError(null);
    try {
      const res = await fetch("/api/admin/staff", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "reassign_report", report_id: reportId, assigned_to_user_id: inspectorId })
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        setError(data.error || "Failed to assign report.");
      } else {
        setRefreshTick((t) => t + 1);
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to assign report.");
    } finally {
      setUpdatingId(null);
    }
  };

  return (
    <DashboardShell>
      <div className="p-4 sm:p-6 md:p-8 max-w-[1500px] w-full min-w-0 mx-auto space-y-5 pb-20">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200/80 pb-4">
          <div>
            <h1 className="font-serif text-3xl sm:text-4xl tracking-tight text-slate-950">
              Citizen Reports
            </h1>
            <p className="text-sm text-slate-500 mt-1">
              Submitted community hazard reports and triage status.
            </p>
          </div>
          <Link
            href="/report"
            className="text-xs font-medium text-slate-700 underline underline-offset-4 hover:text-slate-950"
          >
            Open Citizen Portal
          </Link>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            setLoading(true);
            setSubmittedSearch(search);
          }}
          className="flex flex-wrap items-center gap-2"
        >
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search tracking code, landmark, reporter, or description"
            className="w-full sm:w-80 min-h-10 sm:min-h-0 rounded border border-border bg-white px-3 py-1.5 text-base sm:text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-1 focus:ring-slate-900"
          />
          <select
            value={statusFilter}
            onChange={(e) => {
              setLoading(true);
              setStatusFilter(e.target.value as "ALL" | CitizenReportStatus);
            }}
            className="w-full sm:w-auto min-h-10 sm:min-h-0 rounded border border-border bg-white px-2.5 py-1.5 text-base sm:text-xs text-slate-900 focus:outline-none focus:ring-1 focus:ring-slate-900"
          >
            {STATUS_OPTIONS.map((opt) => (
              <option key={opt} value={opt}>
                {opt === "ALL" ? "All Statuses" : opt}
              </option>
            ))}
          </select>
          <button
            type="submit"
            className="min-h-10 sm:min-h-0 flex-1 sm:flex-initial rounded border border-border bg-white px-3 py-1.5 text-xs font-medium text-slate-900 hover:bg-slate-50"
          >
            Filter
          </button>
          <button
            type="button"
            onClick={() => {
              setLoading(true);
              setRefreshTick((t) => t + 1);
            }}
            className="min-h-10 sm:min-h-0 flex-1 sm:flex-initial rounded border border-border bg-white px-3 py-1.5 text-xs text-slate-700 hover:bg-slate-50"
          >
            Refresh
          </button>
        </form>

        {error && (
          <div className="rounded border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
            {error}
          </div>
        )}

        <div className="w-full overflow-x-auto rounded-2xl border border-white/90 bg-white/85">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-[#e5eef0] bg-[#f4f8f9] text-slate-600">
                <th className="px-3 py-2.5 font-medium whitespace-nowrap">Tracking &amp; Time</th>
                <th className="px-3 py-2.5 font-medium whitespace-nowrap">Ward</th>
                <th className="px-3 py-2.5 font-medium min-w-[220px]">Landmark &amp; Description</th>
                <th className="px-3 py-2.5 font-medium whitespace-nowrap">Category &amp; Urgency</th>
                <th className="px-3 py-2.5 font-medium whitespace-nowrap">Reporter</th>
                <th className="px-3 py-2.5 font-medium whitespace-nowrap">Assigned Inspector</th>
                <th className="px-3 py-2.5 font-medium whitespace-nowrap">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#eef5f7]">
              {loading ? (
                <tr>
                  <td colSpan={7} className="px-3 py-6 text-center text-slate-500">
                    Loading citizen reports...
                  </td>
                </tr>
              ) : reports.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-3 py-6 text-center text-slate-500">
                    No citizen reports found.
                  </td>
                </tr>
              ) : (
                reports.map((report) => {
                  const simHref = similarityHrefForReport(report);
                  const mapHref = `/map?search=${encodeURIComponent(report.tracking_code)}`;
                  // Zone supervisors own reports; the admin steps in only after escalation.
                  const adminLocked = report.status !== "ESCALATED" && !(report.escalation_level ?? 0);
                  const lockTitle = adminLocked ? "Handled by the zone supervisor until escalated" : undefined;
                  return (
                  <tr key={report.report_id} className="align-top hover:bg-[#f4f8f9]/60">
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <div className="font-mono font-medium text-slate-900">
                        {report.tracking_code}
                      </div>
                      <div className="text-[11px] text-slate-500 mt-0.5">
                        {new Date(report.created_at).toLocaleString()}
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
                        <Link
                          href={mapHref}
                          className="inline-flex items-center px-2 py-0.5 rounded border border-slate-200 bg-white text-[11px] font-medium text-slate-800 hover:bg-slate-50"
                        >
                          Open Map
                        </Link>
                        {simHref && (
                          <Link
                            href={simHref}
                            className="inline-flex items-center px-2 py-0.5 rounded bg-[#1e3a42] text-[11px] font-medium text-white hover:bg-[#162d33]"
                          >
                            Similarity Search
                          </Link>
                        )}
                      </div>
                    </td>
                    <td className="px-3 py-2.5 text-slate-700 max-w-[160px]">
                      <div className="font-medium text-slate-900">Ward {report.ward_id}</div>
                      <div className="text-[11px] text-slate-500">{report.ward_name}</div>
                    </td>
                    <td className="px-3 py-2.5 text-slate-800 max-w-sm">
                      <div className="font-medium text-slate-900">{report.address_landmark}</div>
                      <div className="text-slate-600 mt-0.5 leading-relaxed">{report.description}</div>
                    </td>
                    <td className="px-3 py-2.5 text-slate-700 whitespace-nowrap">
                      <div className="font-mono text-[11px] text-slate-900">{report.hazard_category}</div>
                      <div className="text-[11px] text-slate-500 mt-0.5">{report.urgency_level}</div>
                    </td>
                    <td className="px-3 py-2.5 text-slate-700 max-w-[180px]">
                      <div className="font-medium text-slate-900 truncate">{report.reporter_name}</div>
                      {report.reporter_email && (
                        <div className="text-[11px] text-slate-500 truncate" title={report.reporter_email}>
                          {report.reporter_email}
                        </div>
                      )}
                      {report.reporter_phone && (
                        <div className="text-[11px] text-slate-500 truncate">
                          {report.reporter_phone}
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <select
                        aria-label={`Assign inspector for ${report.tracking_code}`}
                        // reports only carry the inspector's display name, so match the option by name
                        value={inspectors.find((i) => i.name === report.routed_inspector_name)?.user_id ?? ""}
                        disabled={adminLocked || updatingId === report.report_id || inspectors.length === 0}
                        title={lockTitle}
                        onChange={(e) => handleAssign(report.report_id, e.target.value)}
                        className="min-h-10 sm:min-h-0 max-w-[200px] rounded-lg border border-[#dce8eb] bg-white px-2 py-1 text-base sm:text-[11px] text-slate-900 disabled:opacity-50"
                      >
                        <option value="">Unassigned</option>
                        {[...inspectors]
                          .sort((a, b) => Number(b.assigned_ward_id === report.ward_id) - Number(a.assigned_ward_id === report.ward_id))
                          .map((insp) => (
                            <option key={insp.user_id} value={insp.user_id}>
                              {insp.name}
                              {insp.assigned_ward_id === report.ward_id ? " (this ward)" : ""}
                            </option>
                          ))}
                      </select>
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <select
                        value={report.status}
                        disabled={adminLocked || updatingId === report.report_id}
                        title={lockTitle}
                        onChange={(e) =>
                          handleStatusChange(report.report_id, e.target.value as CitizenReportStatus)
                        }
                        className="min-h-10 sm:min-h-0 rounded-lg border border-[#dce8eb] bg-white px-2 py-1 font-mono text-base sm:text-[11px] text-slate-900 disabled:opacity-50"
                      >
                        {STATUS_OPTIONS.filter((s) => s !== "ALL").map((statusOpt) => (
                          <option key={statusOpt} value={statusOpt}>
                            {statusOpt}
                          </option>
                        ))}
                      </select>
                    </td>
                  </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </DashboardShell>
  );
}
