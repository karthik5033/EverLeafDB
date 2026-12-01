/**
 * EverLeafDB Multimodal Vision Pipeline & Embedding Client Helper
 * Target Model: CLIP ViT-B/32 (512-dimensional float32 vector)
 * Phase 10: Multimodal Vision Pipeline & Embedding Worker
 */

import { l2Norm, type Vector512 } from "./vector";

const EMBEDDING_API_URL = process.env.EMBEDDING_API_URL || "http://localhost:8000/embed";
const EMBEDDING_DIMENSION = 512;

export interface VisualEmbeddingResult {
  available: boolean;
  embedding: Vector512 | null;
  dimension: number;
  l2_norm: number;
  source: "fastapi_worker" | "unavailable";
  reason?: string;
}

export interface TextEmbeddingResult {
  available: boolean;
  embedding: Vector512 | null;
  dimension: number;
  l2_norm: number;
  source: "unavailable";
  reason: string;
}

/**
 * Extracts 512-dimensional CLIP embedding from image buffer via an external aligned CLIP worker.
 * Never fabricates hash-based or color-statistic fallback vectors as CLIP embeddings.
 */
export async function extractVisualEmbedding(
  imageBuffer: Buffer | ArrayBuffer | Uint8Array,
  fileName = "specimen.jpg"
): Promise<VisualEmbeddingResult> {
  const uint8 =
    imageBuffer instanceof Uint8Array
      ? imageBuffer
      : new Uint8Array(imageBuffer);

  try {
    const formData = new FormData();
    const blob = new Blob([uint8 as unknown as BlobPart], { type: "image/jpeg" });
    formData.append("file", blob, fileName);

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 2000);

    const response = await fetch(EMBEDDING_API_URL, {
      method: "POST",
      body: formData,
      signal: controller.signal
    });

    clearTimeout(timeoutId);

    if (response.ok) {
      const data = await response.json();
      if (
        data.clip_aligned === true &&
        Array.isArray(data.embedding) &&
        data.embedding.length === EMBEDDING_DIMENSION
      ) {
        return {
          available: true,
          embedding: data.embedding,
          dimension: EMBEDDING_DIMENSION,
          l2_norm: data.l2_norm || Math.round(l2Norm(data.embedding) * 10000) / 10000,
          source: "fastapi_worker"
        };
      }
    }
  } catch {
    // External aligned CLIP worker offline or unreachable
  }

  return {
    available: false,
    embedding: null,
    dimension: EMBEDDING_DIMENSION,
    l2_norm: 0,
    source: "unavailable",
    reason:
      "No real aligned CLIP ViT-B/32 model is configured or reachable; hash/color-statistic fallback vectors are disabled."
  };
}

/**
 * Text notes embedding is unavailable until a real aligned CLIP text encoder is configured.
 */
export function extractTextNotesEmbedding(_notes: string): TextEmbeddingResult {
  return {
    available: false,
    embedding: null,
    dimension: EMBEDDING_DIMENSION,
    l2_norm: 0,
    source: "unavailable",
    reason:
      "Real aligned CLIP text encoder is unavailable; hash-based text vectors are disabled."
  };
}
