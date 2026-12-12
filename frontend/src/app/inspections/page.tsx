"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import { DashboardShell } from "@/components/DashboardShell";
import type { Inspection } from "@/lib/db";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { PhotoProvenanceBadge, type PhotoLocationSource } from "@/components/PhotoProvenanceBadge";
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from "@/components/ui/card";
import { Table, TableHeader, TableBody, TableHead, TableRow, TableCell } from "@/components/ui/table";
import {
  Stethoscope,
  Plus,
  Search,
  Trees,
  ShieldAlert,
  Sparkles,
  ArrowRight,
  Calendar,
  Layers,
  Leaf
} from "lucide-react";

type InspectionWithProvenance = Inspection & {
  location_source?: PhotoLocationSource | null;
  capture_lat?: number | null;
  capture_lng?: number | null;
  metres_from_tree?: number | null;
  on_site_verified?: boolean | null;
  tree_lat?: number | null;
  tree_lng?: number | null;
};

export default function InspectionsDirectoryPage() {
  const [inspections, setInspections] = useState<InspectionWithProvenance[]>([]);
  const [loading, setLoading] = useState(true);
  const [filterScore, setFilterScore] = useState<string>("all");

  useEffect(() => {
    fetch("/api/inspections")
      .then((res) => res.json())
      .then((data) => {
        if (data.inspections) setInspections(data.inspections);
      })
      .catch(console.error)
      .finally(() => setLoading(false));
  }, []);

  const filtered = inspections.filter((i) => {
    if (filterScore !== "all" && String(i.condition_score) !== filterScore) return false;
    return true;
  });

  const totalCriticalAlerts = inspections.filter((i) => i.escalation_triggered).length;

  return (
    <DashboardShell>
      <div className="p-4 sm:p-6 md:p-8 max-w-7xl mx-auto space-y-6 pb-20">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-slate-200/80">
          <div>
            <h1 className="font-serif text-3xl sm:text-4xl text-slate-950 tracking-tight">
              Field Inspections
            </h1>
            <p className="text-sm text-slate-500 mt-1 max-w-2xl">
              Photographic symptom inventory, CLIP vectorization logs, and risk alert history.
            </p>
          </div>

          <Link href="/inspections/new" className="w-full sm:w-auto">
            <Button className="w-full sm:w-auto bg-[#1e3a42] hover:bg-[#162d33] text-white font-medium h-10 sm:h-9 text-xs rounded-full px-5">
              <Plus className="w-3.5 h-3.5 mr-1.5" />
              Log Field Inspection
            </Button>
          </Link>
        </div>

        {/* Flat Overview Strip */}
        <div className="rounded-2xl border border-slate-200/80 bg-[#fafafa] p-4 grid grid-cols-2 md:grid-cols-4 gap-4 md:gap-0 md:divide-x md:divide-slate-200/80">
          <div className="md:pr-4">
            <div className="text-xs text-slate-500">Total Inspections</div>
            <div className="text-xl font-semibold text-slate-900 mt-1 tabular-nums">{inspections.length}</div>
            <div className="text-xs text-slate-400 mt-0.5">3NF ingestion</div>
          </div>

          <div className="md:px-4">
            <div className="text-xs text-slate-500">Outbreak Escalations</div>
            <div className="text-xl font-semibold text-slate-900 mt-1 tabular-nums">{totalCriticalAlerts}</div>
            <div className="text-xs text-slate-400 mt-0.5">Similarity &gt;= 0.93</div>
          </div>

          <div className="md:px-4">
            <div className="text-xs text-slate-500">Vector Dimension</div>
            <div className="text-xl font-semibold text-slate-900 mt-1 tabular-nums">512-d</div>
            <div className="text-xs text-slate-400 mt-0.5">CLIP ViT-B/32</div>
          </div>

          <div className="md:pl-4">
            <div className="text-xs text-slate-500">Indexing Method</div>
            <div className="text-xl font-semibold text-slate-900 mt-1 tabular-nums">HNSW</div>
            <div className="text-xs text-slate-400 mt-0.5">m=16, ef=64</div>
          </div>
        </div>

        {/* Filter Toolbar */}
        <Card className="p-3.5 bg-white/80 backdrop-blur-sm border-white/90 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-medium text-slate-500">Filter Condition Score:</span>
            <div className="flex flex-wrap items-center gap-1.5">
              {["all", "1", "2", "3", "4", "5"].map((score) => (
                <button
                  key={score}
                  onClick={() => setFilterScore(score)}
                  className={`min-h-10 sm:min-h-0 px-3 py-1.5 sm:py-1 rounded-full text-xs font-medium transition-colors ${
                    filterScore === score
                      ? "bg-[#1e3a42] text-white"
                      : "bg-[#f4f8f9] text-slate-600 hover:text-slate-950 border border-[#dce8eb]"
                  }`}
                >
                  {score === "all" ? "All Scores" : `Score ${score}`}
                </button>
              ))}
            </div>
          </div>
        </Card>

        {/* Inspections Table */}
        <Card className="bg-white/85 backdrop-blur-sm border-white/90 rounded-2xl overflow-hidden">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Inspection ID</TableHead>
                <TableHead>Target Specimen</TableHead>
                <TableHead>Organ &amp; Photo</TableHead>
                <TableHead>Condition Score</TableHead>
                <TableHead>CLIP Similarity Match</TableHead>
                <TableHead>Trigger Status</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading ? (
                <TableRow>
                  <TableCell colSpan={7} className="text-center py-8 text-muted-foreground">
                    Loading field inspections...
                  </TableCell>
                </TableRow>
              ) : filtered.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={7} className="text-center py-8 text-muted-foreground">
                    No inspections match the filter.
                  </TableCell>
                </TableRow>
              ) : (
                filtered.map((insp) => (
                  <TableRow key={insp.inspection_id}>
                    <TableCell className="font-mono text-xs font-bold text-foreground">
                      {insp.inspection_id}
                    </TableCell>
                    <TableCell>
                      <Link
                        href={`/trees/${insp.tree_id}`}
                        className="font-mono text-xs font-bold text-slate-900 hover:underline"
                      >
                        {insp.tree_id}
                      </Link>
                      <div className="text-[11px] text-muted-foreground">
                        {new Date(insp.inspected_at).toLocaleDateString()}
                      </div>
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center gap-2.5">
                        {insp.photo_url ? (
                          <img
                            src={insp.photo_url}
                            alt="Symptom preview"
                            className="w-10 h-10 rounded-lg object-cover border border-border shrink-0"
                          />
                        ) : (
                          <div
                            className="w-10 h-10 rounded-lg border border-dashed border-border shrink-0 flex items-center justify-center text-[9px] text-muted-foreground"
                            title="No photo attached"
                          >
                            No photo
                          </div>
                        )}
                        <div>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <Badge variant="outline" className="text-[10px] font-mono capitalize">
                              {insp.organ}
                            </Badge>
                            {insp.photo_url && (
                              <PhotoProvenanceBadge
                                location_source={insp.location_source}
                                capture_lat={insp.capture_lat}
                                capture_lng={insp.capture_lng}
                                metres_from_tree={insp.metres_from_tree}
                                on_site_verified={insp.on_site_verified}
                                tree_lat={insp.tree_lat}
                                tree_lng={insp.tree_lng}
                              />
                            )}
                          </div>
                          <div className="text-[11px] text-muted-foreground truncate max-w-[180px] mt-0.5">
                            {insp.symptom_notes}
                          </div>
                        </div>
                      </div>
                    </TableCell>
                    <TableCell>
                      <span className="font-mono text-xs text-slate-700 whitespace-nowrap">
                        {insp.condition_score} / 5
                      </span>
                    </TableCell>
                    <TableCell>
                      <div className="text-xs font-medium text-slate-900">
                        {insp.matched_disease}
                      </div>
                      <div className="text-[11px] font-mono text-slate-500">
                        {insp.cosine_similarity != null
                          ? `${(insp.cosine_similarity * 100).toFixed(1)}% match`
                          : "N/A"}
                      </div>
                    </TableCell>
                    <TableCell>
                      <span className="text-xs font-mono text-slate-700 whitespace-nowrap">
                        {insp.escalation_triggered ? "Escalated" : "Normal"}
                      </span>
                    </TableCell>
                    <TableCell className="text-right">
                      <Link href={`/trees/${insp.tree_id}`}>
                        <Button variant="outline" size="sm" className="h-8 text-xs font-medium rounded-full px-3.5">
                          View Tree
                          <ArrowRight className="w-3.5 h-3.5 ml-1 text-slate-600" />
                        </Button>
                      </Link>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </Card>
      </div>
    </DashboardShell>
  );
}
