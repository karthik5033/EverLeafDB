"use client";

import React, { useState, useEffect, Suspense } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  Search,
  CheckCircle2,
  Clock,
  AlertTriangle,
  MapPin,
  Camera,
  ArrowLeft,
  ShieldCheck,
  Wrench,
  Stethoscope,
  Info
} from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { CitizenReport } from "@/lib/citizen-reporting";
import { CitizenShell } from "@/components/CitizenShell";

const SAMPLE_TRACKING_CODES = [
  "CR-2025-7841",
  "CR-2025-9214",
  "CR-2025-4502",
  "CR-2025-1108"
];

function ReportTrackerContent() {
  const searchParams = useSearchParams();
  const initialCode = searchParams.get("code") || "";

  const [inputCode, setInputCode] = useState(initialCode);
  const [recentCodes, setRecentCodes] = useState<
    { tracking_code: string; hazard_category?: string; ward_name?: string }[]
  >([]);
  const [report, setReport] = useState<CitizenReport | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem("everleaf_recent_reports") || "[]");
      if (Array.isArray(saved) && saved.length > 0) {
        setRecentCodes(saved);
        if (!initialCode && saved[0]?.tracking_code) {
          setInputCode(saved[0].tracking_code);
          fetchReport(saved[0].tracking_code);
        }
      }
    } catch {
      // Ignore storage errors
    }
  }, [initialCode]);

  const fetchReport = async (code: string) => {
    if (!code.trim()) return;
    setIsLoading(true);
    setErrorMessage(null);

    try {
      const res = await fetch(`/api/reports?code=${encodeURIComponent(code.trim())}`);
      const data = await res.json();

      if (!res.ok || !data.success) {
        setReport(null);
        setErrorMessage(data.error || "Report not found. Please double-check your tracking code.");
      } else {
        setReport(data.report);
      }
    } catch (err: any) {
      setReport(null);
      setErrorMessage(err.message || "Failed to retrieve tracking data.");
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    if (initialCode) {
      setInputCode(initialCode);
      fetchReport(initialCode);
    }
  }, [initialCode]);

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    fetchReport(inputCode);
  };

  // Chain timeline step index:
  // 0 = Submitted, 1 = Routed to Zone Supervisor, 2 = Assigned to Ward Inspector,
  // 3 = In progress, 4 = Resolved / Reviewed, 5 = Visible to City Admin
  const getStepIndex = (status?: string): number => {
    switch (status) {
      case "SUBMITTED":
        return 0;
      case "ROUTED":
      case "PENDING_TRIAGE":
        return 1;
      case "ASSIGNED":
      case "INVESTIGATING":
        return 2;
      case "IN_PROGRESS":
      case "ACTIONED":
        return 3;
      case "RESOLVED_PENDING_REVIEW":
        return 4;
      case "RESOLVED":
      case "REJECTED":
      case "DISMISSED":
        return 5;
      case "ESCALATED":
        return 2;
      default:
        return 1;
    }
  };

  const steps = report
    ? [
        {
          title: "Submitted",
          desc: `Logged ${new Date(report.created_at).toLocaleDateString()}`,
          icon: Clock
        },
        {
          title: `Routed to ${report.routed_supervisor_name || "Zone Supervisor"}`,
          desc: `${report.ward_zone || "Municipal"} Zone`,
          icon: MapPin
        },
        {
          title: `Assigned to ${report.routed_inspector_name || "Ward Inspector"}`,
          desc: `Ward ${report.ward_id} · ${report.ward_name}`,
          icon: Stethoscope
        },
        {
          title: "In progress",
          desc: "Field inspection & remediation",
          icon: Wrench
        },
        {
          title:
            report.status === "RESOLVED"
              ? `Resolved, reviewed by ${report.reviewed_by_name || report.routed_supervisor_name || "Zone Supervisor"}`
              : report.status === "RESOLVED_PENDING_REVIEW"
              ? "Resolved, pending supervisor review"
              : report.status === "REJECTED" || report.status === "DISMISSED"
              ? "Closed"
              : "Supervisor review",
          desc: report.resolved_at
            ? `Completed ${new Date(report.resolved_at).toLocaleDateString()}`
            : "Awaiting completion",
          icon: CheckCircle2
        },
        {
          title: "Visible to city admin",
          desc: `${report.admin_city_name || "City Admin"} · Municipal oversight`,
          icon: ShieldCheck
        }
      ]
    : [];

  const currentStep = report ? getStepIndex(report.status) : -1;

  return (
    <CitizenShell>
      <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-6 border-b border-slate-200">
        <div>
          <div className="flex items-center gap-2 mb-2">
            <Link href="/report" className="text-xs text-slate-500 hover:text-slate-900 flex items-center gap-1">
              <ArrowLeft className="w-3.5 h-3.5" /> Back to Reporting Portal
            </Link>
          </div>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
            Hazard Report Status Tracker
          </h1>
          <p className="text-xs sm:text-sm text-slate-600 mt-1">
            Check the real-time operational status, inspector dispatch updates, and remediation timeline.
          </p>
        </div>
      </div>

      {/* Search Input Card */}
      <Card className="bg-white/85 backdrop-blur-sm border-white/90 rounded-2xl">
        <CardContent className="pt-6">
          <form onSubmit={handleSearch} className="flex flex-col sm:flex-row gap-3">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
              <Input
                placeholder="Enter municipal tracking code (e.g. CR-2025-7841)"
                value={inputCode}
                onChange={(e) => setInputCode(e.target.value)}
                className="pl-9 font-mono text-base sm:text-sm tracking-wider uppercase bg-white border-[#dce8eb]"
              />
            </div>
            <Button
              type="submit"
              disabled={isLoading}
              className="bg-[#1e3a42] hover:bg-[#162d33] text-white gap-2 font-medium rounded-full px-5 w-full sm:w-auto"
            >
              <Search className="w-4 h-4" />
              {isLoading ? "Looking up..." : "Track Hazard"}
            </Button>
          </form>

          {/* Recent Submissions + Sample Codes */}
          {recentCodes.length > 0 && (
            <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-slate-500">
              <span>Your recent submissions:</span>
              {recentCodes.map((item) => (
                <button
                  key={item.tracking_code}
                  type="button"
                  onClick={() => {
                    setInputCode(item.tracking_code);
                    fetchReport(item.tracking_code);
                  }}
                  className="min-h-10 sm:min-h-0 font-mono text-slate-800 hover:text-slate-950 bg-[#eef5f7] px-3 sm:px-2.5 py-1.5 sm:py-0.5 rounded-full border border-[#cfe0e4]"
                >
                  {item.tracking_code}
                </button>
              ))}
            </div>
          )}

          <div className="mt-2.5 flex flex-wrap items-center gap-2 text-xs text-slate-500">
            <span>Sample tracking codes:</span>
            {SAMPLE_TRACKING_CODES.map((code) => (
              <button
                key={code}
                type="button"
                onClick={() => {
                  setInputCode(code);
                  fetchReport(code);
                }}
                className="min-h-10 sm:min-h-0 font-mono text-slate-700 hover:text-slate-900 bg-[#f4f8f9] px-3 sm:px-2.5 py-1.5 sm:py-0.5 rounded-full border border-[#dce8eb]"
              >
                {code}
              </button>
            ))}
          </div>
        </CardContent>
      </Card>

      {/* Error display */}
      {errorMessage && (
        <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-sm flex items-center gap-3">
          <AlertTriangle className="w-5 h-5 shrink-0 text-amber-600" />
          <span>{errorMessage}</span>
        </div>
      )}

      {/* Report Details and Stepper */}
      {report && (
        <div className="space-y-6">
          {/* 4-Step Progress Stepper */}
          <Card className="border-slate-200 shadow-sm overflow-hidden">
            <CardHeader className="bg-slate-50/80 border-b border-slate-200 py-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs uppercase font-semibold text-slate-500">Tracking Code:</span>
                  <span className="font-mono font-bold text-base text-slate-900 break-all">{report.tracking_code}</span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant="outline" className="font-mono text-xs">
                    {report.urgency_level} Priority
                  </Badge>
                  <Badge variant="outline" className="text-xs">
                    Status: {report.status.replace("_", " ")}
                  </Badge>
                </div>
              </div>
            </CardHeader>

            <CardContent className="pt-8 pb-8 px-4 sm:px-8">
              {/* 6-Step Command Chain Timeline */}
              <div className="grid grid-cols-1 md:grid-cols-6 gap-4 relative">
                {steps.map((step, idx) => {
                  const Icon = step.icon;
                  const isTerminal =
                    report.status === "RESOLVED" || report.status === "REJECTED" || report.status === "DISMISSED";
                  const isCompleted = idx < currentStep || (idx <= currentStep && isTerminal);
                  const isCurrent = idx === currentStep && !isTerminal;

                  return (
                    <div key={step.title} className="flex md:flex-col items-center md:items-center text-left md:text-center gap-3 md:gap-2">
                      <div
                        className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 border-2 transition-all ${
                          isCompleted
                            ? "bg-slate-900 border-slate-900 text-white"
                            : isCurrent
                            ? "bg-slate-100 border-slate-900 text-slate-900 ring-4 ring-slate-200"
                            : "bg-slate-100 border-slate-300 text-slate-400"
                        }`}
                      >
                        {isCompleted ? <CheckCircle2 className="w-5 h-5" /> : <Icon className="w-5 h-5" />}
                      </div>
                      <div className="min-w-0">
                        <div
                          className={`text-xs font-semibold break-words ${
                            isCompleted || isCurrent ? "text-slate-900" : "text-slate-400"
                          }`}
                        >
                          {idx + 1}. {step.title}
                        </div>
                        <div className="text-[11px] text-slate-500 mt-0.5 leading-snug">
                          {step.desc}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              {(report.status === "ESCALATED" || (report.escalation_level ?? 0) > 0) && report.status !== "RESOLVED" && (
                <div className="mt-5 p-3 rounded-lg border border-slate-300 bg-slate-50 text-xs text-slate-700">
                  Escalated to City Admin ({report.admin_city_name || "City Admin"}) after SLA window
                  {report.escalated_at ? ` on ${new Date(report.escalated_at).toLocaleString()}` : ""}.
                </div>
              )}
            </CardContent>
          </Card>

          {/* Details Grid */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            {/* Left 2 cols: Incident Details */}
            <div className="md:col-span-2 space-y-4">
              <Card className="border-slate-200 shadow-sm">
                <CardHeader className="pb-3">
                  <CardTitle className="text-base text-slate-900">Incident Details & Observations</CardTitle>
                </CardHeader>
                <CardContent className="space-y-4 text-xs">
                  <div>
                    <span className="text-slate-500 block mb-1 font-medium">Report Description:</span>
                    <p className="text-slate-800 bg-slate-50 p-3 rounded-lg border border-slate-200 text-xs leading-relaxed">
                      {report.description}
                    </p>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="p-3 bg-white rounded-lg border border-slate-200">
                      <span className="text-slate-500 block">Hazard Category:</span>
                      <span className="font-semibold text-slate-900 mt-0.5 block">
                        {report.hazard_category.replace(/_/g, " ")}
                      </span>
                    </div>
                    <div className="p-3 bg-white rounded-lg border border-slate-200">
                      <span className="text-slate-500 block">Date Reported:</span>
                      <span className="font-semibold text-slate-900 mt-0.5 block">
                        {new Date(report.created_at).toLocaleString()}
                      </span>
                    </div>
                  </div>

                  {report.supervisor_notes && (
                    <div>
                      <span className="text-slate-500 block mb-1 font-medium">Supervisor Operational Notes:</span>
                      <div className="bg-slate-100 border border-slate-200 text-slate-900 p-3 rounded-lg">
                        {report.supervisor_notes}
                      </div>
                    </div>
                  )}

                  {report.resolution_summary && (
                    <div>
                      <span className="text-slate-500 block mb-1 font-medium">Resolution Summary:</span>
                      <div className="bg-slate-100 border border-slate-200 text-slate-900 p-3 rounded-lg">
                        {report.resolution_summary}
                      </div>
                    </div>
                  )}

                  {report.resolved_at && (
                    <div className="p-3 bg-slate-100 rounded-lg border border-slate-200 text-slate-900 flex items-center gap-2">
                      <CheckCircle2 className="w-4 h-4 text-slate-700" />
                      <span>
                        Remediation completed on <strong>{new Date(report.resolved_at).toLocaleString()}</strong>.
                      </span>
                    </div>
                  )}
                </CardContent>
              </Card>
            </div>

            {/* Right 1 col: Location & Photo */}
            <div className="space-y-4">
              <Card className="border-slate-200 shadow-sm">
                <CardHeader className="pb-3">
                  <CardTitle className="text-base text-slate-900 flex items-center gap-1.5">
                    <MapPin className="w-4 h-4 text-slate-700" />
                    Spatial Ward Routing
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-3 text-xs">
                  <div>
                    <span className="text-slate-500 block">Assigned Ward:</span>
                    <span className="font-bold text-slate-900 text-sm">
                      Ward {report.ward_id} • {report.ward_name}
                    </span>
                    <span className="text-slate-500 block text-[11px] mt-0.5">
                      Zone: {report.ward_zone}
                    </span>
                  </div>

                  <div>
                    <span className="text-slate-500 block">Landmark / Street:</span>
                    <span className="font-medium text-slate-800 block mt-0.5">
                      {report.address_landmark}
                    </span>
                  </div>

                  <div>
                    <span className="text-slate-500 block">Coordinates:</span>
                    <span className="font-mono text-slate-700 block mt-0.5">
                      {report.latitude.toFixed(6)}, {report.longitude.toFixed(6)}
                    </span>
                  </div>

                  {report.photo_url && (
                    <div className="pt-2">
                      <span className="text-slate-500 block mb-1.5">Submitted Photo:</span>
                      <div className="rounded-lg overflow-hidden border border-slate-200">
                        <img
                          src={report.photo_url}
                          alt="Citizen Hazard Photo"
                          className="w-full h-32 object-cover"
                        />
                      </div>
                    </div>
                  )}
                </CardContent>
              </Card>
            </div>
          </div>
        </div>
      )}
      </div>
    </CitizenShell>
  );
}

export default function CitizenReportTrackPage() {
  return (
    <Suspense fallback={<div className="container max-w-4xl mx-auto py-16 text-center text-slate-500 text-sm">Loading hazard status tracker...</div>}>
      <ReportTrackerContent />
    </Suspense>
  );
}

