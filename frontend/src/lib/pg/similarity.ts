// Similarity Lab backend: case-based reasoning over confirmed field diagnoses.
// A query (stored photo, uploaded photo or symptom text) is embedded with gemini-embedding-2,
// compared by pgvector cosine distance (<=>) to inspection photos embedded with the same model,
// and each matching photo is returned with what it was diagnosed as and how treatment went.
import { query, toVectorLiteral } from "./pool";
import { GEMINI_EMBEDDING_MODEL } from "../embedding";

const ORGANS = new Set(["leaf", "bark", "trunk", "root", "canopy"]);
export const isOrgan = (v: unknown): v is string => typeof v === "string" && ORGANS.has(v);

export interface SpecimenPhoto {
  blob_id: string;
  photo_url: string;
  body_part: string;
  cases: number;
  diseases: string[];
}

/** Every distinct field photo that has a model embedding, with what it was diagnosed as. */
export async function listSpecimenPhotos(): Promise<SpecimenPhoto[]> {
  const { rows } = await query<{ blob_id: string; body_part: string; cases: number; diseases: string[] }>(
    `SELECT ii.blob_id, MODE() WITHIN GROUP (ORDER BY ii.body_part::text) AS body_part,
            COUNT(DISTINCT ii.inspection_id)::int AS cases,
            ARRAY_REMOVE(ARRAY_AGG(DISTINCT dz.name), NULL) AS diseases
     FROM inspection_images ii
     LEFT JOIN diagnoses d ON d.inspection_id = ii.inspection_id
     LEFT JOIN diseases dz ON dz.disease_id = d.disease_id
     WHERE ii.blob_id IS NOT NULL AND ii.embedding_model = $1
     GROUP BY ii.blob_id
     ORDER BY body_part, cases DESC`,
    [GEMINI_EMBEDDING_MODEL]
  );
  return rows.map((r) => ({ ...r, photo_url: `/api/images/${r.blob_id}` }));
}

/** Stored embedding of a photo already on file, if it has one from the current model. */
export async function storedEmbeddingForBlob(blobId: string): Promise<number[] | null> {
  const { rows } = await query<{ v: string }>(
    `SELECT image_embedding::text AS v FROM inspection_images
     WHERE blob_id = $1 AND embedding_model = $2 AND image_embedding IS NOT NULL LIMIT 1`,
    [blobId, GEMINI_EMBEDDING_MODEL]
  );
  return rows[0] ? (JSON.parse(rows[0].v) as number[]) : null;
}

export async function blobBytes(blobId: string): Promise<Buffer | null> {
  const { rows } = await query<{ content: Buffer }>("SELECT content FROM image_blobs WHERE blob_id = $1", [blobId]);
  return rows[0]?.content ?? null;
}

export type MatchStrength = "strong" | "moderate" | "weak";
export type QueryKind = "stored_photo" | "uploaded_photo" | "text";
// gemini-embedding-2 cosine scales differ by modality: photo-photo for unrelated tree photos sits
// around 0.6-0.75, while text-photo scores run lower overall (roughly 0.2-0.5).
const BANDS: Record<QueryKind, [number, number]> = { stored_photo: [0.85, 0.75], uploaded_photo: [0.85, 0.75], text: [0.45, 0.35] };
const strengthOf = (sim: number, kind: QueryKind): MatchStrength =>
  sim >= BANDS[kind][0] ? "strong" : sim >= BANDS[kind][1] ? "moderate" : "weak";

export interface PrecedentMatch {
  blob_id: string;
  photo_url: string;
  body_part: string;
  similarity: number;
  strength: MatchStrength;
  cases: number;
  diagnoses: { disease_id: number; disease_name: string; severity: string; category: string; cases: number }[];
  treatments: { treatment_name: string; treatment_type: string; total: number; successful: number; partial: number; failed: number; ongoing: number; avg_cost: number }[];
  trees: { tag_number: string; species: string; ward: string; inspected_at: string; notes: string | null }[];
}

export interface Recommendation {
  disease_id: number;
  disease_name: string;
  severity: string;
  symptoms: string | null;
  support: number; // share of the evidence behind this disease, 0..1
  basis: "confirmed_on_file" | "similar_cases";
  best_treatment: { name: string; type: string; success_rate_percent: number; total_administered: number; avg_cost: number; avg_duration_days: number } | null;
}

export async function findPrecedents(params: {
  vector: number[];
  kind: QueryKind;
  excludeBlobId?: string | null;
  organ?: string | null;
  limit?: number;
}): Promise<{ matches: PrecedentMatch[]; recommendation: Recommendation | null; query_case: PrecedentMatch["diagnoses"]; sql: string }> {
  const limit = Math.min(Math.max(params.limit ?? 6, 1), 12);
  const v = toVectorLiteral(params.vector);

  const topSql = `
WITH q AS (SELECT $1::vector AS v)
SELECT p.blob_id, p.body_part, 1 - p.dist AS similarity
FROM (
  SELECT DISTINCT ON (ii.blob_id) ii.blob_id, ii.body_part::text AS body_part, ii.image_embedding <=> q.v AS dist
  FROM inspection_images ii, q
  WHERE ii.embedding_model = $2 AND ii.image_embedding IS NOT NULL
    AND ii.blob_id IS DISTINCT FROM $3::uuid
    AND ($4::organ_body_part IS NULL OR ii.body_part = $4::organ_body_part)
  ORDER BY ii.blob_id, dist
) p
ORDER BY p.dist
LIMIT $5`;
  const top = await query<{ blob_id: string; body_part: string; similarity: number }>(topSql, [
    v, GEMINI_EMBEDDING_MODEL, params.excludeBlobId ?? null, params.organ ?? null, limit,
  ]);
  if (top.rows.length === 0) return { matches: [], recommendation: null, query_case: [], sql: topSql.trim() };
  const blobIds = top.rows.map((r) => r.blob_id);
  // A stored query photo has its own confirmed diagnoses: load them alongside, as ground truth.
  const diagBlobIds = params.excludeBlobId ? [...blobIds, params.excludeBlobId] : blobIds;

  const [diag, treat, trees] = await Promise.all([
    query<{ blob_id: string; disease_id: number; disease_name: string; severity: string; category: string; cases: number }>(
      `SELECT ii.blob_id, dz.disease_id, dz.name AS disease_name, dz.severity_level::text AS severity,
              dz.category, COUNT(DISTINCT d.diagnosis_id)::int AS cases
       FROM inspection_images ii
       JOIN diagnoses d ON d.inspection_id = ii.inspection_id
       JOIN diseases dz ON dz.disease_id = d.disease_id
       WHERE ii.blob_id = ANY($1::uuid[])
       GROUP BY ii.blob_id, dz.disease_id, dz.name, dz.severity_level, dz.category
       ORDER BY cases DESC`,
      [diagBlobIds]
    ),
    query<{ blob_id: string; treatment_name: string; treatment_type: string; total: number; successful: number; partial: number; failed: number; ongoing: number; avg_cost: string }>(
      `SELECT ii.blob_id, tm.name AS treatment_name, tm.treatment_type,
              COUNT(*)::int AS total,
              COUNT(*) FILTER (WHERE tr.outcome_status = 'SUCCESSFUL')::int AS successful,
              COUNT(*) FILTER (WHERE tr.outcome_status = 'PARTIAL')::int AS partial,
              COUNT(*) FILTER (WHERE tr.outcome_status = 'FAILED')::int AS failed,
              COUNT(*) FILTER (WHERE tr.outcome_status IN ('ONGOING', 'IN_PROGRESS'))::int AS ongoing,
              ROUND(AVG(COALESCE(tr.actual_cost, tm.standard_cost)), 2) AS avg_cost
       FROM inspection_images ii
       JOIN diagnoses d ON d.inspection_id = ii.inspection_id
       JOIN treatment_records tr ON tr.diagnosis_id = d.diagnosis_id
       JOIN treatments tm ON tm.treatment_id = tr.treatment_id
       WHERE ii.blob_id = ANY($1::uuid[])
       GROUP BY ii.blob_id, tm.name, tm.treatment_type
       ORDER BY successful DESC, total DESC`,
      [blobIds]
    ),
    query<{ blob_id: string; tag_number: string; species: string; ward: string; inspected_at: Date; notes: string | null }>(
      `SELECT * FROM (
         SELECT ii.blob_id, t.tag_number, s.common_name AS species, w.name AS ward, i.inspected_at, i.field_notes AS notes,
                ROW_NUMBER() OVER (PARTITION BY ii.blob_id ORDER BY i.inspected_at DESC) AS rn
         FROM inspection_images ii
         JOIN inspections i ON i.inspection_id = ii.inspection_id
         JOIN trees t ON t.tree_id = i.tree_id
         JOIN species s ON s.species_id = t.species_id
         JOIN wards w ON w.ward_id = t.ward_id
         WHERE ii.blob_id = ANY($1::uuid[])
       ) x WHERE rn <= 3`,
      [blobIds]
    ),
  ]);

  const matches: PrecedentMatch[] = top.rows.map((r) => {
    const similarity = Math.round(Number(r.similarity) * 1000) / 1000;
    const diagnoses = diag.rows.filter((d) => d.blob_id === r.blob_id).map(({ blob_id: _b, ...d }) => d);
    return {
      blob_id: r.blob_id,
      photo_url: `/api/images/${r.blob_id}`,
      body_part: r.body_part,
      similarity,
      strength: strengthOf(similarity, params.kind),
      cases: diagnoses.reduce((s, d) => s + d.cases, 0),
      diagnoses,
      treatments: treat.rows.filter((t) => t.blob_id === r.blob_id).map(({ blob_id: _b, avg_cost, ...t }) => ({ ...t, avg_cost: Number(avg_cost) })),
      trees: trees.rows.filter((t) => t.blob_id === r.blob_id).map((t) => ({
        tag_number: t.tag_number, species: t.species, ward: t.ward,
        inspected_at: new Date(t.inspected_at).toISOString(), notes: t.notes,
      })),
    };
  });

  const query_case = params.excludeBlobId
    ? diag.rows.filter((d) => d.blob_id === params.excludeBlobId).map(({ blob_id: _b, ...d }) => d)
    : [];
  return { matches, recommendation: await recommend(matches, query_case), query_case, sql: topSql.trim() };
}

// Likely diagnosis. A photo already on file answers with its own confirmed diagnoses (its
// neighbours are then look-alikes to rule out). Otherwise each of the top 3 matching photos votes
// for its diseases in proportion to how often they were confirmed on it, weighted by similarity.
// Treatment comes from the city-wide efficacy ranking for that disease (fn_query4, sql/12).
async function recommend(matches: PrecedentMatch[], queryCase: PrecedentMatch["diagnoses"]): Promise<Recommendation | null> {
  const votes = new Map<number, { score: number; d: PrecedentMatch["diagnoses"][number] }>();
  let total = 0;
  const basis: Recommendation["basis"] = queryCase.length ? "confirmed_on_file" : "similar_cases";
  if (queryCase.length) {
    for (const d of queryCase) {
      total += d.cases;
      votes.set(d.disease_id, { score: d.cases, d });
    }
  }
  for (const m of queryCase.length ? [] : matches.slice(0, 3)) {
    if (m.cases === 0) continue;
    for (const d of m.diagnoses) {
      const score = m.similarity * (d.cases / m.cases);
      total += score;
      const cur = votes.get(d.disease_id);
      votes.set(d.disease_id, { score: (cur?.score ?? 0) + score, d });
    }
  }
  const best = [...votes.values()].sort((a, b) => b.score - a.score)[0];
  if (!best || total === 0) return null;

  const [eff, dz] = await Promise.all([
    query<{ treatment_name: string; treatment_type: string; success_rate_percent: string; total_administered: number; avg_actual_cost: string; avg_duration_days: string }>(
      "SELECT * FROM fn_query4_treatment_efficacy_ranking($1) ORDER BY roi_rank, success_rate_percent DESC LIMIT 1",
      [best.d.disease_id]
    ),
    query<{ symptoms_description: string | null }>("SELECT symptoms_description FROM diseases WHERE disease_id = $1", [best.d.disease_id]),
  ]);
  const e = eff.rows[0];
  return {
    disease_id: best.d.disease_id,
    disease_name: best.d.disease_name,
    severity: best.d.severity,
    symptoms: dz.rows[0]?.symptoms_description ?? null,
    support: Math.round((best.score / total) * 100) / 100,
    basis,
    best_treatment: e
      ? {
          name: e.treatment_name,
          type: e.treatment_type,
          success_rate_percent: Number(e.success_rate_percent),
          total_administered: Number(e.total_administered),
          avg_cost: Number(e.avg_actual_cost),
          avg_duration_days: Number(e.avg_duration_days),
        }
      : null,
  };
}
