/**
 * EverLeafDB multimodal embeddings (512-dim, stored in inspection_images.image_embedding).
 *
 * Primary: Google gemini-embedding-2 (GEMINI_API_KEY). It embeds photos and text into one
 * space, so a symptom description can be matched against field photos. Output is truncated to
 * 512 dims (Matryoshka) to fit the existing vector(512) column and its cosine HNSW index.
 * Fallback: an external aligned CLIP worker at EMBEDDING_API_URL, if one is running.
 * Never fabricates hash/colour-statistic vectors.
 */

import { l2Norm, type Vector512 } from "./vector";

const EMBEDDING_API_URL = process.env.EMBEDDING_API_URL || "http://localhost:8000/embed";
const EMBEDDING_DIMENSION = 512;
export const GEMINI_EMBEDDING_MODEL = process.env.GEMINI_EMBEDDING_MODEL || "gemini-embedding-2";

type EmbeddingSource = "gemini" | "fastapi_worker" | "unavailable";

export interface VisualEmbeddingResult {
  available: boolean;
  embedding: Vector512 | null;
  dimension: number;
  l2_norm: number;
  source: EmbeddingSource;
  model?: string;
  reason?: string;
}

export type TextEmbeddingResult = VisualEmbeddingResult;

const unavailable = (reason: string): VisualEmbeddingResult => ({
  available: false, embedding: null, dimension: EMBEDDING_DIMENSION, l2_norm: 0, source: "unavailable", reason,
});

// Truncated Matryoshka vectors are not unit length; normalise so cosine and L2 agree.
function normalise(values: number[]): number[] {
  const n = l2Norm(values) || 1;
  return values.map((v) => v / n);
}

type GeminiPart = { text: string } | { inline_data: { mime_type: string; data: string } };

async function geminiEmbed(part: GeminiPart): Promise<VisualEmbeddingResult | null> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return null;
  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(GEMINI_EMBEDDING_MODEL)}:embedContent`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
      signal: AbortSignal.timeout(20000),
      body: JSON.stringify({ content: { parts: [part] }, outputDimensionality: EMBEDDING_DIMENSION }),
    }
  );
  const data = await res.json().catch(() => null);
  const values: number[] | undefined = data?.embedding?.values;
  if (!res.ok || !Array.isArray(values) || values.length !== EMBEDDING_DIMENSION) {
    throw new Error(`Gemini embedding failed (${res.status}): ${data?.error?.message ?? "unexpected response"}`);
  }
  const embedding = normalise(values);
  return { available: true, embedding, dimension: EMBEDDING_DIMENSION, l2_norm: 1, source: "gemini", model: GEMINI_EMBEDDING_MODEL };
}

function sniffMime(bytes: Uint8Array): string {
  if (bytes[0] === 0x89 && bytes[1] === 0x50) return "image/png";
  if (bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[8] === 0x57) return "image/webp";
  return "image/jpeg";
}

/** 512-dim embedding of a photo. */
export async function extractVisualEmbedding(
  imageBuffer: Buffer | ArrayBuffer | Uint8Array,
  fileName = "specimen.jpg"
): Promise<VisualEmbeddingResult> {
  const uint8 = imageBuffer instanceof Uint8Array ? imageBuffer : new Uint8Array(imageBuffer);

  try {
    const gemini = await geminiEmbed({
      inline_data: { mime_type: sniffMime(uint8), data: Buffer.from(uint8).toString("base64") },
    });
    if (gemini) return gemini;
  } catch (error) {
    return unavailable((error as Error).message);
  }

  try {
    const formData = new FormData();
    formData.append("file", new Blob([uint8 as unknown as BlobPart], { type: "image/jpeg" }), fileName);
    const response = await fetch(EMBEDDING_API_URL, { method: "POST", body: formData, signal: AbortSignal.timeout(2000) });
    if (response.ok) {
      const data = await response.json();
      if (data.clip_aligned === true && Array.isArray(data.embedding) && data.embedding.length === EMBEDDING_DIMENSION) {
        return {
          available: true,
          embedding: data.embedding,
          dimension: EMBEDDING_DIMENSION,
          l2_norm: data.l2_norm || Math.round(l2Norm(data.embedding) * 10000) / 10000,
          source: "fastapi_worker",
          model: data.model,
        };
      }
    }
  } catch {
    // CLIP worker offline or unreachable
  }

  return unavailable("No embedding model is configured: set GEMINI_API_KEY (or run an aligned CLIP worker).");
}

/** 512-dim embedding of a symptom description, in the same space as the photo embeddings. */
export async function extractTextNotesEmbedding(notes: string): Promise<TextEmbeddingResult> {
  const text = notes.trim();
  if (!text) return unavailable("Empty text.");
  try {
    const gemini = await geminiEmbed({ text });
    if (gemini) return gemini;
  } catch (error) {
    return unavailable((error as Error).message);
  }
  return unavailable("Text embeddings need GEMINI_API_KEY.");
}
