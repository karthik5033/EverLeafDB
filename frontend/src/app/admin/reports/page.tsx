"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { DashboardShell } from "@/components/DashboardShell";
import type { CitizenReport, CitizenReportStatus } from "@/lib/citizen-reporting";

const STATUS_OPTIONS: Array<"ALL" | CitizenReportStatus> = [
  "ALL",
  "PENDING_TRIAGE",
  "INVESTIGATING",
  "ACTIONED",
  "RESOLVED",
  "DISMISSED"
];

export default function AdminReportsHistoryPage() {
  const [reports, setReports] = useState<CitizenReport[]>([]);
  const [statusFilter, setStatusFilter] = useState<"ALL" | CitizenReportStatus>("ALL");
  const [search, setSearch] = useState("");
  const [submittedSearch, setSubmittedSearch] = useState("");
  const [refreshTick, setRefreshTick] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [updatingId, setUpdatingId] = useState<string | null>(null);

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

  return (
    <DashboardShell>
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-3">
          <div>
            <h1 className="text-lg font-semibold text-slate-900">Citizen Report History</h1>
            <p className="text-xs text-slate-600">
              Submitted community hazard reports and triage status.
            </p>
          </div>
          <Link
            href="/report"
            className="text-xs text-slate-700 underline underline-offset-4 hover:text-slate-950"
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
            className="w-full sm:w-80 rounded border border-border bg-white px-3 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-1 focus:ring-slate-900"
          />
          <select
            value={statusFilter}
            onChange={(e) => {
              setLoading(true);
              setStatusFilter(e.target.value as "ALL" | CitizenReportStatus);
            }}
            className="rounded border border-border bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:outline-none focus:ring-1 focus:ring-slate-900"
          >
            {STATUS_OPTIONS.map((opt) => (
              <option key={opt} value={opt}>
                {opt === "ALL" ? "All Statuses" : opt}
              </option>
            ))}
          </select>
          <button
            type="submit"
            className="rounded border border-border bg-white px-3 py-1.5 text-xs font-medium text-slate-900 hover:bg-slate-50"
          >
            Filter
          </button>
          <button
            type="button"
            onClick={() => {
              setLoading(true);
              setRefreshTick((t) => t + 1);
            }}
            className="rounded border border-border bg-white px-3 py-1.5 text-xs text-slate-700 hover:bg-slate-50"
          >
            Refresh
          </button>
        </form>

        {error && (
          <div className="rounded border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
            {error}
          </div>
        )}

        <div className="overflow-x-auto rounded border border-border bg-white">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-border bg-slate-50 text-slate-600">
                <th className="px-3 py-2 font-medium">Tracking Code</th>
                <th className="px-3 py-2 font-medium">Submitted</th>
                <th className="px-3 py-2 font-medium">Ward</th>
                <th className="px-3 py-2 font-medium">Landmark &amp; Description</th>
                <th className="px-3 py-2 font-medium">Category</th>
                <th className="px-3 py-2 font-medium">Urgency</th>
                <th className="px-3 py-2 font-medium">Reporter</th>
                <th className="px-3 py-2 font-medium">Status</th>
                <th className="px-3 py-2 font-medium">Update</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {loading ? (
                <tr>
                  <td colSpan={9} className="px-3 py-6 text-center text-slate-500">
                    Loading citizen reports...
                  </td>
                </tr>
              ) : reports.length === 0 ? (
                <tr>
                  <td colSpan={9} className="px-3 py-6 text-center text-slate-500">
                    No citizen reports found.
                  </td>
                </tr>
              ) : (
                reports.map((report) => (
                  <tr key={report.report_id} className="align-top">
                    <td className="px-3 py-2.5 font-mono text-slate-900 whitespace-nowrap">
                      <Link
                        href={`/report/track?code=${encodeURIComponent(report.tracking_code)}`}
                        className="underline underline-offset-2 hover:text-slate-700"
                      >
                        {report.tracking_code}
                      </Link>
                    </td>
                    <td className="px-3 py-2.5 text-slate-600 whitespace-nowrap">
                      {new Date(report.created_at).toLocaleString()}
                    </td>
                    <td className="px-3 py-2.5 text-slate-700 whitespace-nowrap">
                      Ward {report.ward_id} ({report.ward_name})
                    </td>
                    <td className="px-3 py-2.5 text-slate-800 max-w-xs">
                      <div className="font-medium">{report.address_landmark}</div>
                      <div className="text-slate-600 mt-0.5">{report.description}</div>
                    </td>
                    <td className="px-3 py-2.5 text-slate-700 whitespace-nowrap">
                      {report.hazard_category}
                    </td>
                    <td className="px-3 py-2.5 text-slate-700 whitespace-nowrap">
                      {report.urgency_level}
                    </td>
                    <td className="px-3 py-2.5 text-slate-700 whitespace-nowrap">
                      <div>{report.reporter_name}</div>
                      {report.reporter_email && (
                        <div className="text-slate-500">{report.reporter_email}</div>
                      )}
                      {report.reporter_phone && (
                        <div className="text-slate-500">{report.reporter_phone}</div>
                      )}
                    </td>
                    <td className="px-3 py-2.5 font-mono text-slate-900 whitespace-nowrap">
                      {report.status}
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <select
                        value={report.status}
                        disabled={updatingId === report.report_id}
                        onChange={(e) =>
                          handleStatusChange(report.report_id, e.target.value as CitizenReportStatus)
                        }
                        className="rounded border border-border bg-white px-2 py-1 text-xs text-slate-900 disabled:opacity-50"
                      >
                        {STATUS_OPTIONS.filter((s) => s !== "ALL").map((statusOpt) => (
                          <option key={statusOpt} value={statusOpt}>
                            {statusOpt}
                          </option>
                        ))}
                      </select>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </DashboardShell>
  );
}
