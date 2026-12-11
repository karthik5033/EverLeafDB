"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { X } from "lucide-react";
import type { CitizenReport } from "@/lib/citizen-reporting";

const POLL_MS = 20_000;
const MAX_SEEN = 500;

const URGENCY_STYLE: Record<string, string> = {
  EMERGENCY: "bg-red-100 text-red-700",
  HIGH: "bg-amber-100 text-amber-700",
  MODERATE: "bg-sky-100 text-sky-700",
  LOW: "bg-slate-100 text-slate-600",
};

function timeAgo(iso: string) {
  const mins = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  if (mins < 48 * 60) return `${Math.round(mins / 60)} h ago`;
  return `${Math.round(mins / 1440)} days ago`;
}

/** Pops up a card for each citizen report a supervisor/admin has not seen yet. */
export function NewReportAlert({ role, userId }: { role: "supervisor" | "admin"; userId: string }) {
  const storageKey = `everleaf.seenReports.${userId}`;
  const [pending, setPending] = useState<CitizenReport[]>([]);

  const readSeen = (): string[] | null => {
    try {
      const raw = localStorage.getItem(storageKey);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  };
  const writeSeen = (ids: string[]) => {
    try {
      localStorage.setItem(storageKey, JSON.stringify(ids.slice(-MAX_SEEN)));
    } catch {}
  };

  useEffect(() => {
    let active = true;
    const poll = async () => {
      const data = await fetch("/api/reports", { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null);
      if (!active || !Array.isArray(data?.reports)) return;
      const reports: CitizenReport[] = data.reports;
      const seen = readSeen();
      // First visit on this browser: treat the existing backlog as seen so we don't flood the screen.
      if (seen === null) {
        writeSeen(reports.map((r) => r.report_id));
        return;
      }
      const seenSet = new Set(seen);
      const fresh = reports
        .filter((r) => !seenSet.has(r.report_id))
        .sort((a, b) => b.created_at.localeCompare(a.created_at));
      setPending(fresh);
    };
    poll();
    const timer = setInterval(() => document.visibilityState === "visible" && poll(), POLL_MS);
    const onVisible = () => document.visibilityState === "visible" && poll();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      active = false;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storageKey]);

  const dismiss = (ids: string[]) => {
    writeSeen([...(readSeen() ?? []), ...ids]);
    setPending((p) => p.filter((r) => !ids.includes(r.report_id)));
  };

  if (pending.length === 0) return null;
  const shown = pending.slice(0, 3);
  const extra = pending.length - shown.length;
  const reviewHref = role === "admin" ? "/admin/reports" : "/supervisor";

  return (
    <div
      role="region"
      aria-label="New citizen reports"
      aria-live="polite"
      className="fixed z-50 bottom-4 right-4 left-4 sm:left-auto sm:w-[360px] flex flex-col gap-2"
    >
      {shown.map((r) => (
        <div
          key={r.report_id}
          className="bg-white border border-border rounded-xl shadow-lg p-3.5"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="text-[11px] font-medium uppercase tracking-wide text-violet-700">New citizen report</div>
              <div className="text-sm font-semibold text-slate-900 truncate">
                {r.hazard_category.replace(/_/g, " ").toLowerCase().replace(/^\w/, (c) => c.toUpperCase())}
              </div>
            </div>
            <button
              type="button"
              aria-label={`Dismiss report ${r.tracking_code}`}
              onClick={() => dismiss([r.report_id])}
              className="shrink-0 p-1 -m-1 rounded text-slate-400 hover:text-slate-700 hover:bg-slate-100"
            >
              <X className="size-4" />
            </button>
          </div>
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs text-slate-600">
            <span className={`px-1.5 py-0.5 rounded font-semibold ${URGENCY_STYLE[r.urgency_level] ?? URGENCY_STYLE.LOW}`}>
              {r.urgency_level}
            </span>
            <span>{r.ward_name || "Unknown ward"}</span>
            <span className="text-slate-300">·</span>
            <span>{timeAgo(r.created_at)}</span>
          </div>
          {r.description && <p className="mt-1.5 text-xs text-slate-600 line-clamp-2">{r.description}</p>}
          <div className="mt-2.5 flex items-center justify-between gap-2">
            <span className="font-mono text-[11px] text-slate-500">{r.tracking_code}</span>
            <Link
              href={reviewHref}
              onClick={() => dismiss([r.report_id])}
              className="text-xs font-semibold text-white bg-[#1e3a42] hover:bg-[#162d33] rounded-full px-3 py-1.5"
            >
              Review
            </Link>
          </div>
        </div>
      ))}
      {extra > 0 && (
        <div className="flex items-center justify-between bg-white border border-border rounded-xl shadow px-3.5 py-2 text-xs text-slate-600">
          <span>+{extra} more new {extra === 1 ? "report" : "reports"}</span>
          <button
            type="button"
            onClick={() => dismiss(pending.map((r) => r.report_id))}
            className="font-semibold text-slate-700 hover:text-slate-950"
          >
            Dismiss all
          </button>
        </div>
      )}
    </div>
  );
}
