"use client";

import React from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import type { AnalysisVerdict, SimilarityAnalysis, VisionDiagnosis } from "@/lib/similarity-types";

interface SimilarityAnalysisCardProps {
  analysis: SimilarityAnalysis;
  symptomCheck?: { symptomatic: boolean; symptoms: string } | null;
  visionDiagnosis?: VisionDiagnosis | null;
  symptomError?: string | null;
  fallbackDescription?: string | null;
  queryImage?: string | null;
  compact?: boolean;
}

const PART_LABEL: Record<VisionDiagnosis["affected_part"], string> = {
  leaf: "Leaf / Foliage",
  bark: "Bark / Cortex",
  trunk: "Trunk / Stem",
  root: "Root / Flare",
  canopy: "Crown Canopy",
  whole_tree: "Whole Tree",
  none: "No Visible Issue",
};

const VERDICT_LABEL: Record<AnalysisVerdict, string> = {
  "strong match": "Strong match",
  "possible match": "Possible match",
  "no relevant images found": "No relevant images found",
};

const VERDICT_VARIANT: Record<AnalysisVerdict, "default" | "secondary" | "outline"> = {
  "strong match": "default",
  "possible match": "secondary",
  "no relevant images found": "outline",
};

export function SimilarityAnalysisCard({
  analysis,
  symptomCheck,
  visionDiagnosis,
  symptomError,
  fallbackDescription,
  queryImage,
  compact = false,
}: SimilarityAnalysisCardProps) {
  const symptomText = visionDiagnosis?.visual_findings || symptomCheck?.symptoms || fallbackDescription || null;
  const noMatches = analysis.verdict === "no relevant images found";

  return (
    <Card className="bg-white rounded-2xl border-[#dce8eb]">
      <CardHeader className={compact ? "p-4 pb-3" : "p-5 pb-3"}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <CardTitle className={compact ? "text-sm text-slate-950" : "text-base text-slate-950"}>
              {compact ? "Image Similarity Analysis" : "Diagnostic Analysis"}
            </CardTitle>
            <Badge variant={VERDICT_VARIANT[analysis.verdict]}>
              {VERDICT_LABEL[analysis.verdict]}
            </Badge>
          </div>
          {analysis.best_score !== null ? (
            <span className="text-xs font-mono text-slate-500">
              Best match {analysis.best_score}/100
            </span>
          ) : analysis.best_similarity !== null ? (
            <span className="text-xs font-mono text-slate-500">
              Best cosine {analysis.best_similarity.toFixed(3)}
            </span>
          ) : null}
        </div>
      </CardHeader>

      <CardContent className={compact ? "p-4 pt-0 space-y-3" : "p-5 pt-0 space-y-4"}>
        {(queryImage && !compact) || symptomText || noMatches ? (
          <div className="flex items-start gap-3">
            {queryImage && !compact && (
              <img
                src={queryImage}
                alt="Query specimen"
                className="w-20 h-20 rounded-xl object-cover border border-[#dce8eb] shrink-0"
              />
            )}
            <div className="min-w-0 flex-1 space-y-1.5">
              {noMatches && (
                <p className="text-sm font-medium text-slate-900">
                  No relevant images found in database
                </p>
              )}
              {visionDiagnosis && (
                <div className="rounded-xl border border-[#dce8eb] bg-[#f4f8f9] p-3 space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-900">
                      Gemini Vision Diagnosis: {visionDiagnosis.likely_disease}
                    </span>
                    <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-mono text-slate-600">
                      <span className="px-1.5 py-0.5 rounded bg-white border border-[#dce8eb]">
                        {PART_LABEL[visionDiagnosis.affected_part]}
                      </span>
                      <span className="px-1.5 py-0.5 rounded bg-white border border-[#dce8eb]">
                        {visionDiagnosis.severity}
                      </span>
                      <span className="px-1.5 py-0.5 rounded bg-white border border-[#dce8eb]">
                        {visionDiagnosis.confidence} conf.
                      </span>
                    </div>
                  </div>
                  {symptomText && (
                    <p className="text-xs text-slate-700 leading-relaxed">
                      {symptomText}
                    </p>
                  )}
                </div>
              )}
              {!visionDiagnosis && symptomText && (
                <p className="text-xs text-slate-600 leading-relaxed">
                  <span className="font-medium text-slate-800">Visible symptoms: </span>
                  {symptomText}
                </p>
              )}
              {!noMatches && analysis.species_agreement.total_with_species > 0 && (
                <p className="text-xs text-slate-500">
                  {analysis.species_agreement.summary}
                </p>
              )}
            </div>
          </div>
        ) : null}

        {symptomError && !visionDiagnosis && (
          <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
            Gemini visual analysis unavailable: {symptomError}
          </div>
        )}

        {analysis.likely_diseases.length > 0 && (
          <div className="space-y-2">
            <div className="text-xs font-medium text-slate-700">Likely diseases</div>
            <div className="space-y-2">
              {analysis.likely_diseases.map((d) => (
                <div key={d.disease_id} className="space-y-1">
                  <div className="flex flex-wrap items-baseline justify-between gap-2 text-xs">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="font-medium text-slate-900 truncate">{d.disease_name}</span>
                      <span className="text-[11px] font-mono text-slate-500">{d.severity}</span>
                    </div>
                    <span className="text-[11px] font-mono text-slate-600 shrink-0">
                      {d.match_count} {d.match_count === 1 ? "match" : "matches"} · best {d.best_score}/100 · {d.confidence}%
                    </span>
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-[#1e3a42]"
                      style={{ width: `${Math.max(4, Math.min(100, d.confidence))}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {(!noMatches || analysis.patterns.bullets.length > 0) && (
          <div className="space-y-1.5">
            <div className="text-xs font-medium text-slate-700">Patterns &amp; precedents</div>
            <div className="text-xs text-slate-600">
              <span className="font-medium text-slate-700">Inspection records near this location: </span>
              {analysis.patterns.within_1km_90d_count !== null
                ? `${analysis.patterns.within_1km_90d_count} within 1 km (90d) · `
                : ""}
              {analysis.patterns.ward_name
                ? `${analysis.patterns.same_ward_90d_count} in ${analysis.patterns.ward_name} (90d) · `
                : ""}
              {analysis.patterns.recent_90d_count} in last 90 days
              {" · "}
              <span className="font-medium text-slate-700">Photos verified on site: </span>
              {analysis.patterns.on_site_verified_photo_count ?? 0}
            </div>
            {analysis.patterns.bullets.length > 0 && (
              <ul className="list-disc pl-4 space-y-1 text-xs text-slate-600">
                {analysis.patterns.bullets.map((bullet, idx) => (
                  <li key={idx}>{bullet}</li>
                ))}
              </ul>
            )}
          </div>
        )}

        <div className="rounded-xl bg-[#f4f8f9] border border-[#e5eef0] p-3 text-xs text-slate-800">
          <span className="font-medium text-slate-900">Recommended next step: </span>
          {analysis.recommended_next_step}
        </div>
      </CardContent>
    </Card>
  );
}
