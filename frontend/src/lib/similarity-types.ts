export type AnalysisVerdict = "strong match" | "possible match" | "no relevant images found";

export interface LikelyDisease {
  disease_id: number;
  disease_name: string;
  severity: string;
  category: string;
  match_count: number;
  best_score: number;
  best_similarity: number;
  confidence: number;
}

export interface SpeciesAgreement {
  dominant_species: string | null;
  agreed_count: number;
  total_with_species: number;
  agreement_percent: number | null;
  matches_query_species: boolean | null;
  summary: string;
}

export interface TreatmentOutcomeSummary {
  treatment_name: string;
  treatment_type: string;
  total: number;
  successful: number;
  partial: number;
  failed: number;
  success_rate_percent: number;
  avg_cost: number;
  avg_duration_days: number | null;
  source: "precedent_cases" | "city_ranking" | "historical_precedents";
}

export interface ActiveClusterSummary {
  alert_id: string;
  epicenter_tag: string;
  detected_disease: string;
  distance_meters: number | null;
  endangered_trees_count: number;
  highest_priority: string;
}

export interface AnalysisPatterns {
  same_ward_90d_count: number;
  ward_name: string | null;
  within_1km_90d_count: number | null;
  recent_90d_count: number;
  on_site_verified_photo_count: number;
  dominant_ward_name: string | null;
  dominant_ward_90d_count: number;
  active_cluster_nearby: boolean;
  active_cluster: ActiveClusterSummary | null;
  treatments_worked: TreatmentOutcomeSummary[];
  bullets: string[];
}

export interface VisionDiagnosis {
  shows_tree: boolean;
  symptomatic: boolean;
  affected_part: "leaf" | "bark" | "trunk" | "root" | "canopy" | "whole_tree" | "none";
  likely_disease: string;
  visual_findings: string;
  severity: "LOW" | "MODERATE" | "HIGH" | "CRITICAL";
  confidence: "LOW" | "MEDIUM" | "HIGH";
  recommended_action: string;
  model?: string;
}

export interface SimilarityAnalysis {
  verdict: AnalysisVerdict;
  best_score: number | null;
  best_similarity: number | null;
  relevant_match_count: number;
  likely_diseases: LikelyDisease[];
  species_agreement: SpeciesAgreement;
  patterns: AnalysisPatterns;
  recommended_next_step: string;
}
