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
// gemini-embedding-2 photo-to-photo cosine never goes near 0: two unrelated tree photos already
// score ~0.75. Measured over every pair of distinct stored photos (field + reference gallery):
const PHOTO_CAL = {
  unrelated: 0.77, // median score of photos showing different conditions
  sameDisease: 0.94, // 90th percentile of photos showing the same disease
};
// Bands: "strong" is where same-disease pairs dominate (sql/27 alerts use the same 0.88),
// "moderate" is above ~90% of different-condition pairs. Text-to-photo scores run lower (~0.2-0.5).
const BANDS: Record<QueryKind, [number, number]> = { stored_photo: [0.88, 0.82], uploaded_photo: [0.88, 0.82], text: [0.45, 0.35] };
const strengthOf = (sim: number, kind: QueryKind): MatchStrength =>
  sim >= BANDS[kind][0] ? "strong" : sim >= BANDS[kind][1] ? "moderate" : "weak";
/** 0 = as similar as a typical unrelated photo, 100 = as similar as a typical same-disease pair. Photo queries only. */
const matchScore = (sim: number, kind: QueryKind): number | null =>
  kind === "text" ? null
    : Math.round(Math.min(Math.max((sim - PHOTO_CAL.unrelated) / (PHOTO_CAL.sameDisease - PHOTO_CAL.unrelated), 0), 1) * 100);

export interface PrecedentMatch {
  blob_id: string;
  photo_url: string;
  body_part: string;
  similarity: number;
  score: number | null;
  strength: MatchStrength;
  /** field = an inspection photo of a city tree; reference = a labelled Wikimedia Commons photo. */
  source: "field" | "reference";
  reference: { shows: string; title: string; author: string | null; license: string; source_url: string } | null;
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
  /** "diseased": only photos of diagnosed inspections or of a disease (reference gallery). */
  health?: "diseased" | null;
}): Promise<{ matches: PrecedentMatch[]; recommendation: Recommendation | null; healthy_support: number | null; query_case: PrecedentMatch["diagnoses"]; sql: string }> {
  const limit = Math.min(Math.max(params.limit ?? 6, 1), 12);
  const v = toVectorLiteral(params.vector);

  const topSql = `
WITH q AS (SELECT $1::vector AS v),
field AS (                                   -- inspection photos of city trees
  SELECT DISTINCT ON (ii.blob_id) ii.blob_id, ii.body_part::text AS body_part, 'field' AS source, ii.image_embedding <=> q.v AS dist
  FROM inspection_images ii, q
  WHERE ii.embedding_model = $2 AND ii.image_embedding IS NOT NULL
    AND ii.blob_id IS DISTINCT FROM $3::uuid
    AND ($4::organ_body_part IS NULL OR ii.body_part = $4::organ_body_part)
    AND ($6::text IS NULL OR EXISTS (SELECT 1 FROM diagnoses d WHERE d.inspection_id = ii.inspection_id))
  ORDER BY ii.blob_id, dist
),
ref AS (                                     -- labelled reference gallery (no organ label, so skipped by the organ filter)
  SELECT r.blob_id, NULL::text AS body_part, 'reference' AS source, r.image_embedding <=> q.v AS dist
  FROM reference_images r, q
  WHERE r.embedding_model = $2 AND r.image_embedding IS NOT NULL
    AND r.blob_id IS DISTINCT FROM $3::uuid
    AND $4::organ_body_part IS NULL
    AND ($6::text IS NULL OR r.disease_id IS NOT NULL)
    AND NOT EXISTS (SELECT 1 FROM inspection_images ii WHERE ii.blob_id = r.blob_id)
  ORDER BY dist
  LIMIT $5
)
SELECT p.blob_id, p.body_part, p.source, 1 - p.dist AS similarity
FROM (SELECT * FROM field UNION ALL SELECT * FROM ref) p
ORDER BY p.dist
LIMIT $5`;
  const top = await query<{ blob_id: string; body_part: string | null; source: "field" | "reference"; similarity: number }>(topSql, [
    v, GEMINI_EMBEDDING_MODEL, params.excludeBlobId ?? null, params.organ ?? null, limit, params.health ?? null,
  ]);
  if (top.rows.length === 0) return { matches: [], recommendation: null, healthy_support: null, query_case: [], sql: topSql.trim() };
  const blobIds = top.rows.map((r) => r.blob_id);
  // A stored query photo has its own confirmed diagnoses: load them alongside, as ground truth.
  const diagBlobIds = params.excludeBlobId ? [...blobIds, params.excludeBlobId] : blobIds;

  const [diag, treat, trees, refs] = await Promise.all([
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
    query<{ blob_id: string; disease_id: number | null; disease_name: string | null; severity: string | null; category: string | null;
            species: string | null; title: string; author: string | null; license: string; source_url: string }>(
      `SELECT r.blob_id, dz.disease_id, dz.name AS disease_name, dz.severity_level::text AS severity, dz.category,
              s.common_name AS species, r.title, r.author, r.license, r.source_url
       FROM reference_images r
       LEFT JOIN diseases dz ON dz.disease_id = r.disease_id
       LEFT JOIN species s ON s.species_id = r.species_id
       WHERE r.blob_id = ANY($1::uuid[])`,
      [blobIds]
    ),
  ]);

  const matches: PrecedentMatch[] = top.rows.map((r) => {
    const similarity = Math.round(Number(r.similarity) * 1000) / 1000;
    const ref = r.source === "reference" ? refs.rows.find((x) => x.blob_id === r.blob_id) : undefined;
    // A disease reference photo counts as one labelled example of that disease when voting.
    const diagnoses = ref
      ? ref.disease_id ? [{ disease_id: ref.disease_id, disease_name: ref.disease_name!, severity: ref.severity!, category: ref.category!, cases: 1 }] : []
      : diag.rows.filter((d) => d.blob_id === r.blob_id).map(({ blob_id: _b, ...d }) => d);
    return {
      blob_id: r.blob_id,
      photo_url: `/api/images/${r.blob_id}`,
      body_part: r.body_part ?? "reference",
      similarity,
      score: matchScore(similarity, params.kind),
      strength: strengthOf(similarity, params.kind),
      source: r.source,
      reference: ref
        ? { shows: ref.disease_name ?? `Healthy ${ref.species}`, title: ref.title, author: ref.author, license: ref.license, source_url: ref.source_url }
        : null,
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
  const { recommendation, healthy_support } = await recommend(matches, query_case);
  return { matches, recommendation, healthy_support, query_case, sql: topSql.trim() };
}

// Likely diagnosis. A photo already on file answers with its own confirmed diagnoses (its
// neighbours are then look-alikes to rule out). Otherwise each of the top 3 matching photos votes
// for its diseases in proportion to how often they were confirmed on it, weighted by similarity.
// Weak matches don't vote; if only healthy inspections match, the answer is "looks healthy"
// instead of forcing a disease.
// Treatment comes from the city-wide efficacy ranking for that disease (fn_query4, sql/12).
async function recommend(
  matches: PrecedentMatch[],
  queryCase: PrecedentMatch["diagnoses"]
): Promise<{ recommendation: Recommendation | null; healthy_support: number | null }> {
  const none = { recommendation: null, healthy_support: null };
  const votes = new Map<number, { score: number; d: PrecedentMatch["diagnoses"][number] }>();
  let total = 0;
  let healthy = 0;
  const basis: Recommendation["basis"] = queryCase.length ? "confirmed_on_file" : "similar_cases";
  if (queryCase.length) {
    for (const d of queryCase) {
      total += d.cases;
      votes.set(d.disease_id, { score: d.cases, d });
    }
  }
  for (const m of queryCase.length ? [] : matches.slice(0, 3)) {
    if (m.strength === "weak") continue;
    if (m.cases === 0) {
      healthy += m.similarity;
      continue;
    }
    for (const d of m.diagnoses) {
      const score = m.similarity * (d.cases / m.cases);
      total += score;
      const cur = votes.get(d.disease_id);
      votes.set(d.disease_id, { score: (cur?.score ?? 0) + score, d });
    }
  }
  const best = [...votes.values()].sort((a, b) => b.score - a.score)[0];
  // "Looks healthy" only when every voting match was a healthy inspection: text-to-photo scores
  // are noisy and healthy photos are common, so any diseased look-alike takes precedence.
  if (!best) return healthy > 0 ? { recommendation: null, healthy_support: 1 } : none;

  const [eff, dz] = await Promise.all([
    query<{ treatment_name: string; treatment_type: string; success_rate_percent: string; total_administered: number; avg_actual_cost: string; avg_duration_days: string }>(
      "SELECT * FROM fn_query4_treatment_efficacy_ranking($1) ORDER BY roi_rank, success_rate_percent DESC LIMIT 1",
      [best.d.disease_id]
    ),
    query<{ symptoms_description: string | null }>("SELECT symptoms_description FROM diseases WHERE disease_id = $1", [best.d.disease_id]),
  ]);
  const e = eff.rows[0];
  return { healthy_support: null, recommendation: {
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
  } };
}
