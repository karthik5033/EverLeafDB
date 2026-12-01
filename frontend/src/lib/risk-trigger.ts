/**
 * Real-Time Pathological Risk Detection Engine (Phase 14)
 * Mirrors PostgreSQL PL/pgSQL Trigger: trg_fn_detect_severe_disease_alert()
 *
 * Similarity-based clinical alerts require a real aligned CLIP model; hash/trig
 * synthetic vectors are disabled so clinical alerts are never fired from fake similarity.
 */

import type { Alert } from "./db";

export const SIMILARITY_THRESHOLD = 0.82;

export interface RiskTriggerResult {
  alertTriggered: boolean;
  similarityAvailable: false;
  status: "UNAVAILABLE";
  reason: string;
  cosineSimilarity: number | null;
  matchedDisease: string | null;
  matchedDiseaseId: number | null;
  alert: Alert | null;
  executionTimeMs: number;
}

/**
 * Similarity-based clinical alert evaluation is disabled until a real aligned CLIP model
 * and real precedent embeddings are configured.
 */
export function evaluateRiskTrigger(_params: {
  treeId: string;
  imageEmbedding?: number[] | null;
  inspectorId?: string;
  photoUrl?: string;
}): RiskTriggerResult {
  return {
    alertTriggered: false,
    similarityAvailable: false,
    status: "UNAVAILABLE",
    reason:
      "Similarity-based clinical alerts are unavailable: no real aligned CLIP model is configured.",
    cosineSimilarity: null,
    matchedDisease: null,
    matchedDiseaseId: null,
    alert: null,
    executionTimeMs: 0
  };
}
