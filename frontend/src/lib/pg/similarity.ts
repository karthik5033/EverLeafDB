// Similarity Lab backend: case-based reasoning over confirmed field diagnoses.
// A query (stored photo, uploaded photo or symptom text) is embedded with gemini-embedding-2,
// compared by pgvector cosine distance (<=>) to inspection photos embedded with the same model,
// and each matching photo is returned with what it was diagnosed as and how treatment went.
import type { PoolClient, QueryResultRow } from "pg";
import { query, scopedQuery, toVectorLiteral, withAppSession, withTransaction, type AppSessionContext } from "./pool";
import { GEMINI_EMBEDDING_MODEL } from "../embedding";
import { wardIdFromCode } from "./ids";
import { contagionClusters } from "./hybrid";
import { HISTORICAL_PRECEDENTS } from "../precedent-engine";
import type {
  ActiveClusterSummary,
  AnalysisPatterns,
  AnalysisVerdict,
  LikelyDisease,
  SimilarityAnalysis,
  SpeciesAgreement,
  TreatmentOutcomeSummary,
  VisionDiagnosis,
} from "../similarity-types";

export type {
  ActiveClusterSummary,
  AnalysisPatterns,
  AnalysisVerdict,
  LikelyDisease,
  SimilarityAnalysis,
  SpeciesAgreement,
  TreatmentOutcomeSummary,
};

const ORGANS = new Set(["leaf", "bark", "trunk", "root", "canopy"]);
export const isOrgan = (v: unknown): v is string => typeof v === "string" && ORGANS.has(v);

export interface SpecimenPhoto {
  blob_id: string;
  photo_url: string;
  body_part: string;
  cases: number;
  diseases: string[];
  source?: "field" | "reference";
  label?: string | null;
}

/** Every distinct field & reference photo that has a model embedding, with what it shows / was diagnosed as. */
export async function listSpecimenPhotos(ctx: AppSessionContext): Promise<SpecimenPhoto[]> {
  const { rows } = await scopedQuery<{
    blob_id: string;
    body_part: string;
    cases: number;
    diseases: string[];
    source: "field" | "reference";
    label: string | null;
  }>(
    ctx,
    `WITH field AS (
       SELECT ii.blob_id,
              MODE() WITHIN GROUP (ORDER BY ii.body_part::text) AS body_part,
              COUNT(DISTINCT ii.inspection_id)::int AS cases,
              ARRAY_REMOVE(ARRAY_AGG(DISTINCT dz.name), NULL) AS diseases,
              'field'::text AS source,
              MAX(b.depicts) AS label,
              1 AS ord
       FROM inspection_images ii
       LEFT JOIN image_blobs b ON b.blob_id = ii.blob_id
       LEFT JOIN diagnoses d ON d.inspection_id = ii.inspection_id
       LEFT JOIN diseases dz ON dz.disease_id = d.disease_id
       WHERE ii.blob_id IS NOT NULL AND ii.embedding_model = $1 AND ii.image_embedding IS NOT NULL
         AND COALESCE(b.shows_tree, TRUE)
       GROUP BY ii.blob_id
     ),
     refs AS (
       SELECT r.blob_id,
              'reference'::text AS body_part,
              CASE WHEN r.disease_id IS NOT NULL THEN 1 ELSE 0 END AS cases,
              CASE WHEN dz.name IS NOT NULL THEN ARRAY[dz.name] ELSE ARRAY[]::text[] END AS diseases,
              'reference'::text AS source,
              COALESCE(dz.name, b.depicts, s.common_name, r.title) AS label,
              CASE WHEN r.disease_id IS NOT NULL THEN 2 ELSE 3 END AS ord
       FROM reference_images r
       JOIN image_blobs b ON b.blob_id = r.blob_id
       LEFT JOIN diseases dz ON dz.disease_id = r.disease_id
       LEFT JOIN species s ON s.species_id = r.species_id
       WHERE r.embedding_model = $1 AND r.image_embedding IS NOT NULL
         AND COALESCE(b.shows_tree, TRUE)
         AND NOT EXISTS (SELECT 1 FROM field f WHERE f.blob_id = r.blob_id)
     )
     SELECT blob_id, body_part, cases, diseases, source, label
     FROM (SELECT * FROM field UNION ALL SELECT * FROM refs) all_photos
     ORDER BY ord ASC, cases DESC, label ASC NULLS LAST`,
    [GEMINI_EMBEDDING_MODEL]
  );
  return rows.map((r) => ({ ...r, photo_url: `/api/images/${r.blob_id}` }));
}

/** Stored embedding of a photo already on file (inspection or reference gallery), if it has one from the current model. */
export async function storedEmbeddingForBlob(blobId: string, ctx: AppSessionContext): Promise<number[] | null> {
  const { rows } = await scopedQuery<{ v: string }>(
    ctx,
    `SELECT v FROM (
       SELECT image_embedding::text AS v FROM inspection_images
       WHERE blob_id = $1 AND embedding_model = $2 AND image_embedding IS NOT NULL
       UNION ALL
       SELECT image_embedding::text AS v FROM reference_images
       WHERE blob_id = $1 AND embedding_model = $2 AND image_embedding IS NOT NULL
     ) q LIMIT 1`,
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
// score ~0.75. Measured 2026-12-11 over every pair of distinct stored photos (384 field + 239 disease
// + species gallery; 370 diseased photos, nearest neighbour shows the same disease 83% of the time):
const PHOTO_CAL = {
  unrelated: 0.76, // median score of photos showing different conditions (0.759)
  sameDisease: 0.94, // 90th percentile of photos showing the same disease (0.943)
};
// Bands: "strong" (0.88) is the same-disease median and above 99% of different-condition pairs
// (sql/27 alerts use the same 0.88); "moderate" (0.82) is above ~90% of different-condition pairs (0.815). Text-to-photo scores run lower (~0.2-0.5).
const BANDS: Record<QueryKind, [number, number]> = { stored_photo: [0.88, 0.82], uploaded_photo: [0.88, 0.82], text: [0.45, 0.35] };
const strengthOf = (sim: number, kind: QueryKind): MatchStrength =>
  sim >= BANDS[kind][0] ? "strong" : sim >= BANDS[kind][1] ? "moderate" : "weak";
/** 0 = as similar as a typical unrelated photo, 100 = as similar as a typical same-disease pair. Photo queries only. */
const matchScore = (sim: number, kind: QueryKind): number | null =>
  kind === "text" ? null
    : Math.round(Math.min(Math.max((sim - PHOTO_CAL.unrelated) / (PHOTO_CAL.sameDisease - PHOTO_CAL.unrelated), 0), 1) * 100);

/** Candidates fetched per HNSW scan before re-ranking; also the ef_search used for the scan. */
const HNSW_POOL = 100;

/** The SQL as executed, with each $n replaced by its bound value (the query vector abbreviated unless full). */
function inlineParams(sql: string, values: unknown[], dims: number, full = false): string {
  return sql.replace(/\$(\d+)/g, (_, n: string) => {
    const val = values[Number(n) - 1];
    if (val === null || val === undefined) return "NULL";
    if (typeof val === "number") return String(val);
    const str = String(val);
    if (Number(n) === 1 && !full) return `'${str.slice(0, 40)}… (${dims} dims)'`;
    return `'${str.replace(/'/g, "''")}'`;
  });
}

export interface PrecedentMatch {
  blob_id: string;
  photo_url: string;
  body_part: string;
  similarity: number;
  score: number | null;
  strength: MatchStrength;
  /** field = an inspection photo of a city tree; reference = a labelled Wikimedia Commons photo. */
  source: "field" | "reference";
  location_source: "exif" | "device" | "commons" | "none";
  capture_lat: number | null;
  capture_lng: number | null;
  metres_from_tree: number | null;
  on_site_verified: boolean;
  /** Metres from the query location (map report) to this photo's tree; null without a location. */
  distance_m: number | null;
  reference: { shows: string; title: string; author: string | null; license: string; source_url: string } | null;
  /** Photo licence credit (CC licences require attribution wherever the photo is shown). */
  credit: { author: string | null; license: string; source_url: string } | null;
  cases: number;
  diagnoses: { disease_id: number; disease_name: string; severity: string; category: string; cases: number }[];
  treatments: { treatment_name: string; treatment_type: string; total: number; successful: number; partial: number; failed: number; ongoing: number; avg_cost: number }[];
  trees: { tag_number: string; species: string; ward: string; inspected_at: string; notes: string | null; lat: number | null; lng: number | null }[];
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

export interface AnalysisContext {
  lat?: number | null;
  lng?: number | null;
  wardId?: string | number | null;
  species?: string | null;
  symptomatic?: boolean | null;
}

export async function findPrecedents(
  params: {
    vector: number[];
    kind: QueryKind;
    excludeBlobId?: string | null;
    organ?: string | null;
    limit?: number;
    /** "diseased": only photos of diagnosed inspections or of a disease (reference gallery). */
    health?: "diseased" | null;
    context?: AnalysisContext;
  },
  ctx?: AppSessionContext
): Promise<{ matches: PrecedentMatch[]; recommendation: Recommendation | null; healthy_support: number | null; query_case: PrecedentMatch["diagnoses"]; analysis: SimilarityAnalysis; sql: string; sql_runnable: string | null; plan: string | null; knn_ms: number | null }> {
  const run = async <T extends QueryResultRow = QueryResultRow>(text: string, values: unknown[] = []): Promise<{ rows: T[]; latencyMs: number }> => {
    const res = ctx ? await scopedQuery<T>(ctx, text, values) : await query<T>(text, values);
    return { rows: res.rows, latencyMs: res.latencyMs };
  };
  const limit = Math.min(Math.max(params.limit ?? 6, 1), 12);
  const v = toVectorLiteral(params.vector);
  const lat = params.context?.lat, lng = params.context?.lng;
  const hasPoint = typeof lat === "number" && Number.isFinite(lat) && typeof lng === "number" && Number.isFinite(lng);
  // With a location (e.g. a report opened from the map), strong then moderate look-alikes each come nearest
  // first, so a nearby case wins within its strength band but never beats a clearly better match.

  const topSql = `
WITH field_knn AS MATERIALIZED (             -- HNSW k-NN over inspection photos (idx_inspection_images_vector_hnsw)
  SELECT ii.blob_id, ii.inspection_id, ii.body_part::text AS body_part, ii.image_embedding <=> $1::vector AS dist
  FROM inspection_images ii
  WHERE ii.embedding_model = $2
    AND ii.blob_id IS DISTINCT FROM $3::uuid
    AND ($4::organ_body_part IS NULL OR ii.body_part = $4::organ_body_part)
    AND ($6::text IS NULL OR EXISTS (SELECT 1 FROM diagnoses d WHERE d.inspection_id = ii.inspection_id))
    AND NOT EXISTS (SELECT 1 FROM image_blobs b WHERE b.blob_id = ii.blob_id AND b.shows_tree = FALSE)  -- sql/35
  ORDER BY ii.image_embedding <=> $1::vector
  LIMIT $11
),
field AS (                                   -- one row per photo, with its tree's distance from the query point
  SELECT DISTINCT ON (k.blob_id) k.blob_id, k.body_part, 'field' AS source, k.dist,
         CASE WHEN $7::float8 IS NOT NULL
              THEN ST_Distance(t.location_geom::geography, ST_SetSRID(ST_MakePoint($7::float8, $8::float8), 4326)::geography) END AS near_m
  FROM field_knn k
  JOIN inspections i ON i.inspection_id = k.inspection_id
  JOIN trees t ON t.tree_id = i.tree_id
  ORDER BY k.blob_id, k.dist
),
ref AS (                                     -- HNSW k-NN over the reference gallery (idx_reference_images_embedding_hnsw)
  SELECT r.blob_id, NULL::text AS body_part, 'reference' AS source, r.image_embedding <=> $1::vector AS dist, NULL::float8 AS near_m
  FROM reference_images r
  WHERE r.embedding_model = $2
    AND r.blob_id IS DISTINCT FROM $3::uuid
    AND $4::organ_body_part IS NULL
    AND ($6::text IS NULL OR r.disease_id IS NOT NULL)
    AND NOT EXISTS (SELECT 1 FROM inspection_images ii WHERE ii.blob_id = r.blob_id)
    AND NOT EXISTS (SELECT 1 FROM image_blobs b WHERE b.blob_id = r.blob_id AND b.shows_tree = FALSE)
  ORDER BY r.image_embedding <=> $1::vector
  LIMIT $5
)
SELECT p.blob_id, p.body_part, p.source, 1 - p.dist AS similarity, p.near_m
FROM (SELECT * FROM field UNION ALL SELECT * FROM ref) p
ORDER BY CASE WHEN 1 - p.dist >= $9 THEN 0 WHEN 1 - p.dist >= $10 THEN 1 ELSE 2 END, CASE WHEN 1 - p.dist >= $10 THEN p.near_m END, p.dist
LIMIT $5`;
  const topParams = [
    v, GEMINI_EMBEDDING_MODEL, params.excludeBlobId ?? null, params.organ ?? null, limit, params.health ?? null,
    hasPoint ? lng : null, hasPoint ? lat : null, ...BANDS[params.kind], HNSW_POOL,
  ];
  const knn = async (c: PoolClient) => {
    // relaxed_order (pgvector 0.8): keep walking the graph until LIMIT rows pass the WHERE filters.
    await c.query("SELECT set_config('hnsw.ef_search', $1, true), set_config('hnsw.iterative_scan', 'relaxed_order', true)", [String(HNSW_POOL)]);
    const started = performance.now();
    const res = await c.query<{ blob_id: string; body_part: string | null; source: "field" | "reference"; similarity: number; near_m: number | null }>(topSql, topParams);
    const ms = Math.round((performance.now() - started) * 10) / 10;
    // Plan of this exact statement and parameters, so the page shows whether Postgres really used the HNSW index.
    const plan = (await c.query<{ "QUERY PLAN": string }>(`EXPLAIN ${topSql}`, topParams)).rows.map((r) => r["QUERY PLAN"]).join("\n")
      .replace(/'\[[^\]]{80,}\]'/g, (m) => `${m.slice(0, 40)}… (${params.vector.length} dims)'`);
    return { rows: res.rows, ms, plan };
  };
  const top = ctx ? await withAppSession(ctx, knn) : await withTransaction(knn);
  const settings = `SET LOCAL hnsw.ef_search = ${HNSW_POOL};\nSET LOCAL hnsw.iterative_scan = relaxed_order;\n`;
  const shownSql = settings + inlineParams(topSql.trim(), topParams, params.vector.length);
  // Same statement with the whole vector, wrapped in a transaction so SET LOCAL holds when pasted into pgAdmin.
  // As table owner in pgAdmin (no row-level security), a ~2k-row table is cheaper to scan and sort, so the
  // planner skips HNSW there; the two planner switches make it take the index path the app's query used.
  const runnableSql = `BEGIN;\n${settings}SET LOCAL enable_seqscan = off;  -- small table: show the HNSW path (remove to see the planner's own choice)\nSET LOCAL enable_sort = off;\n${inlineParams(topSql.trim(), topParams, params.vector.length, true)};\nCOMMIT;`;
  if (top.rows.length === 0) {
    return {
      matches: [],
      recommendation: null,
      healthy_support: null,
      query_case: [],
      analysis: emptyAnalysis(params.context?.symptomatic ?? null),
      sql: shownSql,
      sql_runnable: runnableSql,
      plan: top.plan,
      knn_ms: top.ms,
    };
  }
  const blobIds = top.rows.map((r) => r.blob_id);
  // A stored query photo has its own confirmed diagnoses: load them alongside, as ground truth.
  const diagBlobIds = params.excludeBlobId ? [...blobIds, params.excludeBlobId] : blobIds;

  const [diag, treat, trees, refs, provenance] = await Promise.all([
    run<{ blob_id: string; disease_id: number; disease_name: string; severity: string; category: string; cases: number }>(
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
    run<{ blob_id: string; treatment_name: string; treatment_type: string; total: number; successful: number; partial: number; failed: number; ongoing: number; avg_cost: string }>(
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
    run<{ blob_id: string; tag_number: string; species: string; ward: string; inspected_at: Date; notes: string | null; lat: number | null; lng: number | null }>(
      `SELECT * FROM (
         SELECT ii.blob_id, t.tag_number, s.common_name AS species, w.name AS ward, i.inspected_at, i.field_notes AS notes,
                ST_Y(t.location_geom) AS lat, ST_X(t.location_geom) AS lng,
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
    run<{ blob_id: string; disease_id: number | null; disease_name: string | null; severity: string | null; category: string | null;
            species: string | null; title: string; author: string | null; license: string; source_url: string }>(
      `SELECT r.blob_id, dz.disease_id, dz.name AS disease_name, dz.severity_level::text AS severity, dz.category,
              s.common_name AS species, r.title, r.author, r.license, r.source_url
       FROM reference_images r
       LEFT JOIN diseases dz ON dz.disease_id = r.disease_id
       LEFT JOIN species s ON s.species_id = r.species_id
       WHERE r.blob_id = ANY($1::uuid[])`,
      [diagBlobIds]
    ),
    run<{
      blob_id: string;
      location_source: "exif" | "device" | "commons" | "none";
      capture_lat: number | null;
      capture_lng: number | null;
      metres_from_tree: number | null;
      on_site_verified: boolean;
      author: string | null;
      license: string | null;
      source_url: string | null;
    }>(
      `SELECT b.blob_id,
              b.location_source, b.author, b.license, b.source_url,
              ST_Y(b.capture_geom) AS capture_lat,
              ST_X(b.capture_geom) AS capture_lng,
              p.metres_from_tree,
              COALESCE(p.on_site_verified, FALSE) AS on_site_verified
       FROM image_blobs b
       LEFT JOIN LATERAL (
         SELECT vp.metres_from_tree, vp.on_site_verified
         FROM vw_inspection_photo_provenance vp
         JOIN inspections i ON i.inspection_id = vp.inspection_id
         WHERE vp.blob_id = b.blob_id
         ORDER BY vp.on_site_verified DESC, i.inspected_at DESC
         LIMIT 1
       ) p ON TRUE
       WHERE b.blob_id = ANY($1::uuid[])`,
      [blobIds]
    ),
  ]);

  const provenanceByBlob = new Map(provenance.rows.map((p) => [p.blob_id, p]));

  const matches: PrecedentMatch[] = top.rows.map((r) => {
    const similarity = Math.round(Number(r.similarity) * 1000) / 1000;
    const ref = r.source === "reference" ? refs.rows.find((x) => x.blob_id === r.blob_id) : undefined;
    const prov = provenanceByBlob.get(r.blob_id);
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
      location_source: prov?.location_source ?? "none",
      capture_lat: prov?.capture_lat !== null && prov?.capture_lat !== undefined ? Number(prov.capture_lat) : null,
      capture_lng: prov?.capture_lng !== null && prov?.capture_lng !== undefined ? Number(prov.capture_lng) : null,
      metres_from_tree: prov?.metres_from_tree !== null && prov?.metres_from_tree !== undefined ? Number(prov.metres_from_tree) : null,
      on_site_verified: Boolean(prov?.on_site_verified),
      distance_m: r.near_m == null ? null : Math.round(Number(r.near_m)),
      reference: ref
        ? { shows: ref.disease_name ?? `Healthy ${ref.species}`, title: ref.title, author: ref.author, license: ref.license, source_url: ref.source_url }
        : null,
      credit: prov?.license && prov.source_url ? { author: prov.author, license: prov.license, source_url: prov.source_url } : null,
      cases: diagnoses.reduce((s, d) => s + d.cases, 0),
      diagnoses,
      treatments: treat.rows.filter((t) => t.blob_id === r.blob_id).map(({ blob_id: _b, avg_cost, ...t }) => ({ ...t, avg_cost: Number(avg_cost) })),
      trees: trees.rows.filter((t) => t.blob_id === r.blob_id).map((t) => ({
        tag_number: t.tag_number, species: t.species, ward: t.ward,
        inspected_at: new Date(t.inspected_at).toISOString(), notes: t.notes,
        lat: t.lat == null ? null : Number(t.lat), lng: t.lng == null ? null : Number(t.lng),
      })),
    };
  });

  const refSpeciesByBlobId = new Map<string, string | null>(refs.rows.map((r) => [r.blob_id, r.species]));
  const fieldQueryCase = params.excludeBlobId
    ? diag.rows.filter((d) => d.blob_id === params.excludeBlobId).map(({ blob_id: _b, ...d }) => d)
    : [];
  const refQueryRow = params.excludeBlobId && fieldQueryCase.length === 0
    ? refs.rows.find((r) => r.blob_id === params.excludeBlobId && r.disease_id)
    : undefined;
  const query_case =
    fieldQueryCase.length > 0
      ? fieldQueryCase
      : refQueryRow?.disease_id
        ? [{ disease_id: refQueryRow.disease_id, disease_name: refQueryRow.disease_name!, severity: refQueryRow.severity!, category: refQueryRow.category!, cases: 1 }]
        : [];
  const { recommendation, healthy_support } = await recommend(matches, query_case, ctx);
  const analysis = await buildAnalysis({
    matches,
    recommendation,
    refSpeciesByBlobId,
    vectorLiteral: v,
    kind: params.kind,
    excludeBlobId: params.excludeBlobId ?? null,
    organ: params.organ ?? null,
    health: params.health ?? null,
    context: params.context,
    sessionCtx: ctx,
  });
  return { matches, recommendation, healthy_support, query_case, analysis, sql: shownSql, sql_runnable: runnableSql, plan: top.plan, knn_ms: top.ms };
}

// Likely diagnosis. A photo already on file answers with its own confirmed diagnoses (its
// neighbours are then look-alikes to rule out). Otherwise each of the top 3 matching photos votes
// for its diseases in proportion to how often they were confirmed on it, weighted by similarity.
// Weak matches don't vote; if only healthy inspections match, the answer is "looks healthy"
// instead of forcing a disease.
// Treatment comes from the efficacy ranking for that disease (fn_query4, sql/12).
async function recommend(
  matches: PrecedentMatch[],
  queryCase: PrecedentMatch["diagnoses"],
  ctx?: AppSessionContext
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

  const run = async <T extends QueryResultRow = QueryResultRow>(text: string, values: unknown[] = []): Promise<{ rows: T[]; latencyMs: number }> => {
    const res = ctx ? await scopedQuery<T>(ctx, text, values) : await query<T>(text, values);
    return { rows: res.rows, latencyMs: res.latencyMs };
  };
  const [eff, dz] = await Promise.all([
    run<{ treatment_name: string; treatment_type: string; success_rate_percent: string; total_administered: number; avg_actual_cost: string; avg_duration_days: string }>(
      "SELECT * FROM fn_query4_treatment_efficacy_ranking($1) ORDER BY roi_rank, success_rate_percent DESC LIMIT 1",
      [best.d.disease_id]
    ),
    run<{ symptoms_description: string | null }>("SELECT symptoms_description FROM diseases WHERE disease_id = $1", [best.d.disease_id]),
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

export function emptyAnalysis(symptomatic: boolean | null, recommendedAction?: string | null): SimilarityAnalysis {
  return {
    verdict: "no relevant images found",
    best_score: null,
    best_similarity: null,
    relevant_match_count: 0,
    likely_diseases: [],
    species_agreement: {
      dominant_species: null,
      agreed_count: 0,
      total_with_species: 0,
      agreement_percent: null,
      matches_query_species: null,
      summary: "No relevant matches to compare species.",
    },
    patterns: {
      same_ward_90d_count: 0,
      ward_name: null,
      within_1km_90d_count: null,
      recent_90d_count: 0,
      on_site_verified_photo_count: 0,
      dominant_ward_name: null,
      dominant_ward_90d_count: 0,
      active_cluster_nearby: false,
      active_cluster: null,
      treatments_worked: [],
      bullets: [],
    },
    recommended_next_step:
      recommendedAction ||
      (symptomatic
        ? "No visual match in confirmed cases. Log a field inspection with close-up symptom photos for supervisor review."
        : "No relevant precedents found. Verify photo clarity or have a field inspector confirm on site."),
  };
}

function haversineMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function speciesMatch(a: string, b: string): boolean {
  const x = a.trim().toLowerCase();
  const y = b.trim().toLowerCase();
  return x === y || x.includes(y) || y.includes(x);
}

async function resolveQueryContext(excludeBlobId: string | null, context?: AnalysisContext, sessionCtx?: AppSessionContext) {
  const run = async <T extends QueryResultRow = QueryResultRow>(text: string, values: unknown[] = []): Promise<{ rows: T[]; latencyMs: number }> => {
    const res = sessionCtx ? await scopedQuery<T>(sessionCtx, text, values) : await query<T>(text, values);
    return { rows: res.rows, latencyMs: res.latencyMs };
  };
  let lat = typeof context?.lat === "number" && Number.isFinite(context.lat) ? context.lat : null;
  let lng = typeof context?.lng === "number" && Number.isFinite(context.lng) ? context.lng : null;
  let wardId = wardIdFromCode(context?.wardId);
  let wardName: string | null = null;
  let species = context?.species?.trim() || null;

  if (excludeBlobId && (lat === null || lng === null || wardId === null || !species)) {
    const { rows } = await run<{ ward_id: number; ward_name: string; lat: number; lng: number; species: string }>(
      `SELECT t.ward_id, w.name AS ward_name, ST_Y(t.location_geom) AS lat, ST_X(t.location_geom) AS lng, s.common_name AS species
       FROM inspection_images ii
       JOIN inspections i ON i.inspection_id = ii.inspection_id
       JOIN trees t ON t.tree_id = i.tree_id
       JOIN wards w ON w.ward_id = t.ward_id
       JOIN species s ON s.species_id = t.species_id
       WHERE ii.blob_id = $1::uuid
       ORDER BY i.inspected_at DESC
       LIMIT 1`,
      [excludeBlobId]
    ).catch(() => ({ rows: [] }));
    const row = rows[0];
    if (row) {
      if (wardId === null) wardId = row.ward_id;
      if (!wardName) wardName = row.ward_name;
      if (lat === null) lat = Number(row.lat);
      if (lng === null) lng = Number(row.lng);
      if (!species) species = row.species;
    }
  }

  if (wardId === null && lat !== null && lng !== null) {
    const { rows } = await run<{ ward_id: number; name: string }>(
      `SELECT w.ward_id, w.name FROM wards w WHERE w.ward_id = (SELECT ward_id FROM fn_detect_ward_for_coordinate($1::float8, $2::float8)) AND fn_ward_in_scope(w.ward_id)`,
      [lng, lat]
    ).catch(() => ({ rows: [] }));
    if (rows[0]) {
      wardId = rows[0].ward_id;
      wardName = rows[0].name;
    }
  } else if (wardId !== null && !wardName) {
    const { rows } = await run<{ name: string }>("SELECT name FROM wards WHERE ward_id = $1 AND fn_ward_in_scope(ward_id)", [wardId]).catch(() => ({ rows: [] }));
    wardName = rows[0]?.name ?? null;
  }

  return { lat, lng, wardId, wardName, species };
}

function summarizeTreatments(
  relevantMatches: PrecedentMatch[],
  recommendation: Recommendation | null,
  likelyDiseases: LikelyDisease[]
): TreatmentOutcomeSummary[] {
  const byName = new Map<
    string,
    { treatment_name: string; treatment_type: string; total: number; successful: number; partial: number; failed: number; costSum: number }
  >();
  for (const m of relevantMatches) {
    for (const t of m.treatments) {
      const cur = byName.get(t.treatment_name) ?? {
        treatment_name: t.treatment_name,
        treatment_type: t.treatment_type,
        total: 0,
        successful: 0,
        partial: 0,
        failed: 0,
        costSum: 0,
      };
      cur.total += t.total;
      cur.successful += t.successful;
      cur.partial += t.partial;
      cur.failed += t.failed;
      cur.costSum += t.avg_cost * t.total;
      byName.set(t.treatment_name, cur);
    }
  }

  const summaries: TreatmentOutcomeSummary[] = [...byName.values()]
    .filter((t) => t.total > 0 && (t.successful > 0 || t.partial > 0))
    .map((t) => ({
      treatment_name: t.treatment_name,
      treatment_type: t.treatment_type,
      total: t.total,
      successful: t.successful,
      partial: t.partial,
      failed: t.failed,
      success_rate_percent: Math.round((t.successful / t.total) * 100),
      avg_cost: Math.round((t.costSum / t.total) * 100) / 100,
      avg_duration_days: null,
      source: "precedent_cases" as const,
    }))
    .sort((a, b) => b.success_rate_percent - a.success_rate_percent || b.successful - a.successful);

  const best = recommendation?.best_treatment;
  if (best && !summaries.some((s) => s.treatment_name.toLowerCase() === best.name.toLowerCase())) {
    summaries.push({
      treatment_name: best.name,
      treatment_type: best.type,
      total: best.total_administered,
      successful: Math.round((best.success_rate_percent / 100) * best.total_administered),
      partial: 0,
      failed: 0,
      success_rate_percent: best.success_rate_percent,
      avg_cost: best.avg_cost,
      avg_duration_days: best.avg_duration_days,
      source: "city_ranking" as const,
    });
  }

  if (summaries.length === 0 && likelyDiseases.length > 0) {
    const words = likelyDiseases[0].disease_name.toLowerCase().split(/\s+/).filter((w) => w.length > 3);
    const match = HISTORICAL_PRECEDENTS.find(
      (p) => p.outcome_status === "SUCCESSFUL" && words.some((w) => p.disease_name.toLowerCase().includes(w))
    );
    if (match) {
      summaries.push({
        treatment_name: match.treatment_name,
        treatment_type: match.treatment_type,
        total: 1,
        successful: 1,
        partial: 0,
        failed: 0,
        success_rate_percent: 100,
        avg_cost: match.typical_cost,
        avg_duration_days: match.cure_duration_days,
        source: "historical_precedents" as const,
      });
    }
  }

  return summaries.slice(0, 3);
}

async function buildAnalysis(args: {
  matches: PrecedentMatch[];
  recommendation: Recommendation | null;
  refSpeciesByBlobId: Map<string, string | null>;
  vectorLiteral: string;
  kind: QueryKind;
  excludeBlobId: string | null;
  organ: string | null;
  health: "diseased" | null;
  context?: AnalysisContext;
  sessionCtx?: AppSessionContext;
}): Promise<SimilarityAnalysis> {
  const { matches, recommendation, refSpeciesByBlobId, vectorLiteral, kind, excludeBlobId, organ, health, context, sessionCtx } = args;
  const run = async <T extends QueryResultRow = QueryResultRow>(text: string, values: unknown[] = []): Promise<{ rows: T[]; latencyMs: number }> => {
    const res = sessionCtx ? await scopedQuery<T>(sessionCtx, text, values) : await query<T>(text, values);
    return { rows: res.rows, latencyMs: res.latencyMs };
  };
  const relevantMatches = matches.filter((m) => m.strength !== "weak");
  const verdict: AnalysisVerdict = relevantMatches.some((m) => m.strength === "strong")
    ? "strong match"
    : relevantMatches.length > 0
      ? "possible match"
      : "no relevant images found";

  const best_score = matches[0]?.score ?? null;
  const best_similarity = matches[0]?.similarity ?? null;

  if (verdict === "no relevant images found") {
    const base = emptyAnalysis(context?.symptomatic ?? null);
    return { ...base, best_score, best_similarity };
  }

  // 1. Top-3 likely diseases ranked by score-weighted vote
  const voteMap = new Map<
    number,
    { d: PrecedentMatch["diagnoses"][number]; voteScore: number; blobs: Set<string>; bestScore: number; bestSimilarity: number }
  >();
  let totalVoteScore = 0;
  for (const m of relevantMatches) {
    if (m.cases === 0 || m.diagnoses.length === 0) continue;
    const numericScore = m.score ?? Math.round(m.similarity * 100);
    for (const d of m.diagnoses) {
      const weight = numericScore * (d.cases / m.cases);
      totalVoteScore += weight;
      const cur = voteMap.get(d.disease_id);
      if (cur) {
        cur.voteScore += weight;
        cur.blobs.add(m.blob_id);
        cur.bestScore = Math.max(cur.bestScore, numericScore);
        cur.bestSimilarity = Math.max(cur.bestSimilarity, m.similarity);
      } else {
        voteMap.set(d.disease_id, {
          d,
          voteScore: weight,
          blobs: new Set([m.blob_id]),
          bestScore: numericScore,
          bestSimilarity: m.similarity,
        });
      }
    }
  }
  const likely_diseases: LikelyDisease[] = [...voteMap.values()]
    .sort((a, b) => b.voteScore - a.voteScore || b.bestScore - a.bestScore || b.blobs.size - a.blobs.size)
    .slice(0, 3)
    .map((entry) => ({
      disease_id: entry.d.disease_id,
      disease_name: entry.d.disease_name,
      severity: entry.d.severity,
      category: entry.d.category,
      match_count: entry.blobs.size,
      best_score: entry.bestScore,
      best_similarity: entry.bestSimilarity,
      confidence: totalVoteScore > 0 ? Math.round((entry.voteScore / totalVoteScore) * 100) : 0,
    }));

  // 2. Species agreement
  const ctx = await resolveQueryContext(excludeBlobId, context, sessionCtx);
  const speciesCounts = new Map<string, { label: string; count: number }>();
  let totalWithSpecies = 0;
  for (const m of relevantMatches) {
    const sp = m.source === "reference" ? refSpeciesByBlobId.get(m.blob_id) ?? null : m.trees[0]?.species ?? null;
    if (!sp) continue;
    totalWithSpecies++;
    const key = sp.trim().toLowerCase();
    const cur = speciesCounts.get(key);
    speciesCounts.set(key, { label: cur?.label ?? sp, count: (cur?.count ?? 0) + 1 });
  }
  const topSpecies = [...speciesCounts.values()].sort((a, b) => b.count - a.count)[0] ?? null;
  const agreementPercent = topSpecies && totalWithSpecies > 0 ? Math.round((topSpecies.count / totalWithSpecies) * 100) : null;
  const matchesQuerySpecies = ctx.species && topSpecies ? speciesMatch(topSpecies.label, ctx.species) : null;
  const species_agreement: SpeciesAgreement = {
    dominant_species: topSpecies?.label ?? null,
    agreed_count: topSpecies?.count ?? 0,
    total_with_species: totalWithSpecies,
    agreement_percent: agreementPercent,
    matches_query_species: matchesQuerySpecies,
    summary:
      totalWithSpecies === 0
        ? "No species metadata on matched photos."
        : matchesQuerySpecies === true
          ? `${topSpecies!.count}/${totalWithSpecies} matched cases are ${topSpecies!.label} (${agreementPercent}%), matching query species.`
          : matchesQuerySpecies === false
            ? `${topSpecies!.count}/${totalWithSpecies} matched cases are ${topSpecies!.label} (${agreementPercent}%), vs query ${ctx.species}.`
            : `${topSpecies!.count}/${totalWithSpecies} matched cases are ${topSpecies!.label} (${agreementPercent}%).`,
  };

  // 3. Spatial & temporal patterns (last 90 days, same ward, within 1 km, active contagion cluster)
  const minSim = BANDS[kind][1];
  const [countsRes, topWardRes, clusterRes, nearbyAlertRes] = await Promise.all([
    run<{
      recent_90d_count: number;
      same_ward_90d_count: number;
      within_1km_90d_count: number;
      on_site_verified_photo_count: number;
    }>(
      `SELECT COUNT(DISTINCT t.tree_id) FILTER (WHERE i.inspected_at >= NOW() - INTERVAL '90 days')::int AS recent_90d_count,
              COUNT(DISTINCT t.tree_id) FILTER (WHERE $7::int IS NOT NULL AND t.ward_id = $7::int AND i.inspected_at >= NOW() - INTERVAL '90 days')::int AS same_ward_90d_count,
              COUNT(DISTINCT t.tree_id) FILTER (
                WHERE $8::float8 IS NOT NULL AND $9::float8 IS NOT NULL
                  AND i.inspected_at >= NOW() - INTERVAL '90 days'
                  AND ST_DWithin(t.location_geom::geography, ST_SetSRID(ST_Point($9::float8, $8::float8), 4326)::geography, 1000)
              )::int AS within_1km_90d_count,
              COUNT(DISTINCT ii.image_id) FILTER (WHERE COALESCE(vp.on_site_verified, FALSE))::int AS on_site_verified_photo_count
       FROM inspection_images ii
       JOIN inspections i ON i.inspection_id = ii.inspection_id
       JOIN trees t ON t.tree_id = i.tree_id
       LEFT JOIN vw_inspection_photo_provenance vp ON vp.image_id = ii.image_id
       WHERE ii.embedding_model = $2
         AND ii.image_embedding IS NOT NULL
         AND ii.blob_id IS DISTINCT FROM $3::uuid
         AND (1 - (ii.image_embedding <=> $1::vector)) >= $4
         AND ($5::organ_body_part IS NULL OR ii.body_part = $5::organ_body_part)
         AND ($6::text IS NULL OR EXISTS (SELECT 1 FROM diagnoses d WHERE d.inspection_id = ii.inspection_id))`,
      [vectorLiteral, GEMINI_EMBEDDING_MODEL, excludeBlobId, minSim, organ, health, ctx.wardId, ctx.lat, ctx.lng]
    ).catch(() => ({ rows: [] })),
    run<{ ward_id: number; ward_name: string; cases_90d: number; span_days: number }>(
      `SELECT w.ward_id, w.name AS ward_name,
              COUNT(DISTINCT t.tree_id)::int AS cases_90d,
              GREATEST(1, EXTRACT(DAY FROM (NOW() - MIN(i.inspected_at)))::int) AS span_days
       FROM inspection_images ii
       JOIN inspections i ON i.inspection_id = ii.inspection_id
       JOIN trees t ON t.tree_id = i.tree_id
       JOIN wards w ON w.ward_id = t.ward_id
       WHERE ii.embedding_model = $2
         AND ii.image_embedding IS NOT NULL
         AND ii.blob_id IS DISTINCT FROM $3::uuid
         AND (1 - (ii.image_embedding <=> $1::vector)) >= $4
         AND i.inspected_at >= NOW() - INTERVAL '90 days'
         AND ($5::organ_body_part IS NULL OR ii.body_part = $5::organ_body_part)
         AND ($6::text IS NULL OR EXISTS (SELECT 1 FROM diagnoses d WHERE d.inspection_id = ii.inspection_id))
       GROUP BY w.ward_id, w.name
       ORDER BY cases_90d DESC, span_days ASC
       LIMIT 1`,
      [vectorLiteral, GEMINI_EMBEDDING_MODEL, excludeBlobId, minSim, organ, health]
    ).catch(() => ({ rows: [] })),
    contagionClusters({ dangerRadiusMeters: 1000, similarityThreshold: BANDS.uploaded_photo[1], untreatedDays: 365 }, sessionCtx).catch(() => null),
    ctx.lat !== null || ctx.wardId !== null
      ? run<{ alert_id: string; epicenter_tag: string; detected_disease: string; severity: string; distance_meters: number | null }>(
          `SELECT a.alert_id, t.tag_number AS epicenter_tag, a.reason AS detected_disease, a.severity::text AS severity,
                  CASE WHEN $1::float8 IS NOT NULL AND $2::float8 IS NOT NULL
                       THEN ROUND(ST_Distance(t.location_geom::geography, ST_SetSRID(ST_Point($2::float8, $1::float8), 4326)::geography)::numeric, 0)::float
                       ELSE NULL END AS distance_meters
           FROM alerts a
           JOIN trees t ON t.tree_id = a.tree_id
           WHERE a.status = 'PENDING'
             AND a.severity IN ('CRITICAL', 'HIGH')
             AND (
               ($1::float8 IS NOT NULL AND $2::float8 IS NOT NULL AND ST_DWithin(t.location_geom::geography, ST_SetSRID(ST_Point($2::float8, $1::float8), 4326)::geography, 1000))
               OR ($3::int IS NOT NULL AND t.ward_id = $3::int)
             )
           ORDER BY (a.severity = 'CRITICAL') DESC, distance_meters ASC NULLS LAST, a.created_at DESC
           LIMIT 1`,
          [ctx.lat, ctx.lng, ctx.wardId]
        ).catch(() => ({ rows: [] }))
      : Promise.resolve({ rows: [] }),
  ]);

  const counts = countsRes.rows[0] ?? {
    recent_90d_count: 0,
    same_ward_90d_count: 0,
    within_1km_90d_count: 0,
    on_site_verified_photo_count: 0,
  };
  const topWard = topWardRes.rows[0] ?? null;
  const within1kmCount = ctx.lat !== null && ctx.lng !== null ? counts.within_1km_90d_count : null;

  let active_cluster: ActiveClusterSummary | null = null;
  if (clusterRes && clusterRes.hazard_zones.length > 0) {
    if (ctx.lat !== null && ctx.lng !== null) {
      const nearby = clusterRes.hazard_zones
        .map((z) => ({ z, dist: haversineMeters(ctx.lat!, ctx.lng!, z.epicenter_lat, z.epicenter_lng) }))
        .filter((x) => x.dist <= Math.max(1000, x.z.radius_meters))
        .sort((a, b) => a.dist - b.dist)[0];
      if (nearby) {
        active_cluster = {
          alert_id: nearby.z.alert_id,
          epicenter_tag: nearby.z.epicenter_tag,
          detected_disease: nearby.z.detected_disease.replace(/^Vector match:\s*/i, ""),
          distance_meters: Math.round(nearby.dist),
          endangered_trees_count: nearby.z.endangered_trees_count,
          highest_priority: nearby.z.highest_priority,
        };
      }
    } else {
      const matchedTags = new Set(relevantMatches.flatMap((m) => m.trees.map((t) => t.tag_number)));
      const matchedDiseaseNames = new Set(likely_diseases.map((d) => d.disease_name.toLowerCase()));
      const matchingZone = clusterRes.hazard_zones.find(
        (z) =>
          matchedTags.has(z.epicenter_tag) ||
          matchedDiseaseNames.has(z.detected_disease.replace(/^Vector match:\s*/i, "").toLowerCase())
      );
      if (matchingZone) {
        active_cluster = {
          alert_id: matchingZone.alert_id,
          epicenter_tag: matchingZone.epicenter_tag,
          detected_disease: matchingZone.detected_disease.replace(/^Vector match:\s*/i, ""),
          distance_meters: null,
          endangered_trees_count: matchingZone.endangered_trees_count,
          highest_priority: matchingZone.highest_priority,
        };
      }
    }
  }
  if (!active_cluster && nearbyAlertRes.rows[0]) {
    const a = nearbyAlertRes.rows[0];
    active_cluster = {
      alert_id: a.alert_id,
      epicenter_tag: a.epicenter_tag,
      detected_disease: a.detected_disease.replace(/^Vector match:\s*/i, ""),
      distance_meters: a.distance_meters,
      endangered_trees_count: 0,
      highest_priority: a.severity === "CRITICAL" ? "EMERGENCY_ISOLATE" : "HIGH_QUARANTINE",
    };
  }

  const treatments_worked = summarizeTreatments(relevantMatches, recommendation, likely_diseases);

  const bullets: string[] = [];
  if (ctx.wardId !== null && counts.same_ward_90d_count > 0) {
    const label = ctx.wardName ?? `Ward ${ctx.wardId}`;
    bullets.push(
      `${counts.same_ward_90d_count} inspection ${counts.same_ward_90d_count === 1 ? "record" : "records"} near this location (${label}, last 90 days)${counts.same_ward_90d_count >= 3 ? " — possible spread" : ""}`
    );
  } else if (topWard && topWard.cases_90d >= 2) {
    bullets.push(
      `${topWard.cases_90d} inspection records in ${topWard.ward_name} in the last ${Math.min(90, topWard.span_days)} days${topWard.cases_90d >= 3 ? " — possible spread" : ""}`
    );
  } else if (counts.recent_90d_count > 0) {
    bullets.push(
      `${counts.recent_90d_count} inspection ${counts.recent_90d_count === 1 ? "record" : "records"} in the last 90 days`
    );
  }

  if (within1kmCount !== null) {
    bullets.push(
      within1kmCount > 0
        ? `${within1kmCount} inspection ${within1kmCount === 1 ? "record" : "records"} near this location (within 1 km, last 90 days)`
        : "No inspection records near this location (within 1 km, last 90 days)"
    );
  }

  bullets.push(
    `${counts.on_site_verified_photo_count} ${counts.on_site_verified_photo_count === 1 ? "photo" : "photos"} verified on site`
  );

  bullets.push(
    active_cluster
      ? `Active contagion cluster nearby: ${active_cluster.detected_disease} (${active_cluster.epicenter_tag}${active_cluster.distance_meters !== null ? `, ${active_cluster.distance_meters} m away` : ""})`
      : "No active contagion cluster nearby"
  );

  if (totalWithSpecies > 0) {
    bullets.push(`Species agreement: ${species_agreement.summary}`);
  }

  if (treatments_worked.length > 0) {
    const topT = treatments_worked[0];
    bullets.push(
      `Closest precedent treatment: ${topT.treatment_name} (${topT.success_rate_percent}% success${topT.total > 0 ? `, ${topT.successful}/${topT.total} cured` : ""})`
    );
  }

  const patterns: AnalysisPatterns = {
    same_ward_90d_count: counts.same_ward_90d_count,
    ward_name: ctx.wardName,
    within_1km_90d_count: within1kmCount,
    recent_90d_count: counts.recent_90d_count,
    on_site_verified_photo_count: counts.on_site_verified_photo_count,
    dominant_ward_name: topWard?.ward_name ?? null,
    dominant_ward_90d_count: topWard?.cases_90d ?? 0,
    active_cluster_nearby: active_cluster !== null,
    active_cluster,
    treatments_worked,
    bullets,
  };

  const topDisease = likely_diseases[0] ?? null;
  const bestTreatmentName = treatments_worked[0]?.treatment_name ?? null;
  let recommended_next_step: string;
  if (verdict === "strong match" && topDisease) {
    if (active_cluster || counts.same_ward_90d_count >= 3 || (topWard?.cases_90d ?? 0) >= 3) {
      recommended_next_step = `Prioritize urgent field confirmation for ${topDisease.disease_name} and inspect neighboring trees within 1 km for spread${bestTreatmentName ? `; stage ${bestTreatmentName}` : ""}.`;
    } else if (topDisease.severity === "CRITICAL" || topDisease.severity === "HIGH") {
      recommended_next_step = `Escalate for priority field confirmation of ${topDisease.disease_name}${bestTreatmentName ? ` and prepare ${bestTreatmentName}` : ""}.`;
    } else {
      recommended_next_step = `Have a field inspector confirm ${topDisease.disease_name}${bestTreatmentName ? ` and evaluate ${bestTreatmentName}` : ""}.`;
    }
  } else if (topDisease) {
    recommended_next_step = `Possible match to ${topDisease.disease_name}. Have a field inspector verify symptoms on site before prescribing treatment.`;
  } else {
    recommended_next_step = "Matched cases have no confirmed disease diagnosis on file. Have a field inspector verify on site.";
  }

  return {
    verdict,
    best_score,
    best_similarity,
    relevant_match_count: relevantMatches.length,
    likely_diseases,
    species_agreement,
    patterns,
    recommended_next_step,
  };
}

const VISION_DISEASE_RULES: Array<{ re: RegExp; diseaseIds: number[] }> = [
  { re: /\b(scale|mealybug|aphid|coccid|cottony)\b/i, diseaseIds: [17] },
  { re: /\b(sooty\s*mold|sooty\s*mould|capnodium|black\s*coating)\b/i, diseaseIds: [6] },
  { re: /\b(powdery\s*mildew|mildew|oidium|white\s*powder)\b/i, diseaseIds: [4] },
  { re: /\b(whitefly|spiraling|leaf\s*curl)\b/i, diseaseIds: [18] },
  { re: /\b(chloros|iron\s*deficien|yellowing|interveinal)\b/i, diseaseIds: [20] },
  { re: /\b(anthracnose|colletotrichum)\b/i, diseaseIds: [5] },
  { re: /\b(cercospora|leaf\s*spot|sigatoka|septoria)\b/i, diseaseIds: [8] },
  { re: /\b(rust|puccinia|orange\s*pustule)\b/i, diseaseIds: [9] },
  { re: /\b(scorch|xylella|leaf\s*blight)\b/i, diseaseIds: [14, 5] },
  { re: /\b(wilt|verticillium|fusarium)\b/i, diseaseIds: [15, 7] },
  { re: /\b(canker|gummosis|wetwood|oozing|sap|bleeding)\b/i, diseaseIds: [19, 2] },
  { re: /\b(crown\s*gall|gall)\b/i, diseaseIds: [13] },
];

/** Fallback lookup using Gemini Vision's diagnosis & findings when vector embeddings hit daily quota. */
export async function findPrecedentsByVisionDiagnosis(
  diagnosis: VisionDiagnosis,
  opts: { excludeBlobId?: string | null; organ?: string | null; limit?: number; context?: AnalysisContext },
  ctx?: AppSessionContext
): Promise<{ matches: PrecedentMatch[]; recommendation: Recommendation | null; analysis: SimilarityAnalysis; sql: string }> {
  const run = async <T extends QueryResultRow = QueryResultRow>(text: string, values: unknown[] = []): Promise<{ rows: T[]; latencyMs: number }> => {
    const res = ctx ? await scopedQuery<T>(ctx, text, values) : await query<T>(text, values);
    return { rows: res.rows, latencyMs: res.latencyMs };
  };

  const combinedText = `${diagnosis.likely_disease} ${diagnosis.visual_findings} ${opts.context?.species ?? ""}`;
  const matchedDiseaseIds = new Set<number>();
  for (const rule of VISION_DISEASE_RULES) {
    if (rule.re.test(combinedText)) {
      for (const id of rule.diseaseIds) matchedDiseaseIds.add(id);
    }
  }

  const limit = Math.min(Math.max(opts.limit ?? 6, 1), 12);
  const diseaseArr = [...matchedDiseaseIds];
  const speciesHint = combinedText.match(/\b(banana|musa|palm|areca|dypsis|cocos|jackfruit|artocarpus|neem|azadirachta|mango|mangifera|banyan|peepal|ficus|gulmohar|rain\s*tree)\b/i)?.[1] ?? null;

  let candidateRows: Array<{ blob_id: string; body_part: string | null; source: "field" | "reference"; disease_id: number | null }> = [];
  const fallbackSql = `
    SELECT blob_id, body_part, source, disease_id FROM (
      SELECT DISTINCT ON (r.blob_id) r.blob_id, NULL::text AS body_part, 'reference'::text AS source, r.disease_id, r.is_primary
      FROM reference_images r
      JOIN image_blobs b USING (blob_id)
      WHERE r.blob_id IS DISTINCT FROM $1::uuid
        AND COALESCE(b.shows_tree, TRUE)
        AND ($5::boolean IS TRUE OR r.disease_id IS NULL)
        AND (
          ($5::boolean IS TRUE AND cardinality($2::int[]) > 0 AND r.disease_id = ANY($2::int[]))
          OR ($3::text IS NOT NULL AND (b.depicts ILIKE '%' || $3 || '%' OR r.title ILIKE '%' || $3 || '%'))
        )
      ORDER BY r.blob_id, (r.disease_id = ANY($2::int[])) DESC NULLS LAST, r.is_primary DESC
    ) s
    ORDER BY (s.disease_id = ANY($2::int[])) DESC NULLS LAST, s.is_primary DESC, s.blob_id
    LIMIT $4`;

  if ((diagnosis.symptomatic && diseaseArr.length > 0) || speciesHint) {
    const res = await run<{ blob_id: string; body_part: string | null; source: "field" | "reference"; disease_id: number | null }>(
      fallbackSql,
      [opts.excludeBlobId ?? null, diseaseArr, speciesHint, limit, diagnosis.symptomatic]
    );
    candidateRows = res.rows;
  }

  if (candidateRows.length === 0) {
    return {
      matches: [],
      recommendation: null,
      analysis: emptyAnalysis(diagnosis.symptomatic, diagnosis.recommended_action),
      sql: fallbackSql.trim(),
    };
  }

  const blobIds = candidateRows.map((r) => r.blob_id);
  const [refs, provenance] = await Promise.all([
    run<{ blob_id: string; disease_id: number | null; disease_name: string | null; severity: string | null; category: string | null;
            species: string | null; depicts: string | null; title: string; author: string | null; license: string; source_url: string }>(
      `SELECT r.blob_id, dz.disease_id, dz.name AS disease_name, dz.severity_level::text AS severity, dz.category,
              s.common_name AS species, b.depicts, r.title, r.author, r.license, r.source_url
       FROM reference_images r
       JOIN image_blobs b USING (blob_id)
       LEFT JOIN diseases dz ON dz.disease_id = r.disease_id
       LEFT JOIN species s ON s.species_id = r.species_id
       WHERE r.blob_id = ANY($1::uuid[])`,
      [blobIds]
    ),
    run<{ blob_id: string; location_source: "exif" | "device" | "commons" | "none" }>(
      `SELECT blob_id, location_source FROM image_blobs WHERE blob_id = ANY($1::uuid[])`,
      [blobIds]
    ),
  ]);

  const provMap = new Map(provenance.rows.map((p) => [p.blob_id, p.location_source]));
  const matches: PrecedentMatch[] = candidateRows.map((row) => {
    const ref = refs.rows.find((x) => x.blob_id === row.blob_id);
    const diagnoses = ref?.disease_id
      ? [{ disease_id: ref.disease_id, disease_name: ref.disease_name!, severity: ref.severity!, category: ref.category!, cases: 1 }]
      : [];
    return {
      blob_id: row.blob_id,
      photo_url: `/api/images/${row.blob_id}`,
      body_part: row.body_part ?? "reference",
      similarity: 0.85,
      score: 70,
      strength: "moderate",
      source: "reference",
      location_source: provMap.get(row.blob_id) ?? "commons",
      capture_lat: null,
      capture_lng: null,
      metres_from_tree: null,
      on_site_verified: false,
      distance_m: null,
      reference: ref
        ? { shows: ref.disease_name ?? ref.depicts ?? `Healthy ${ref.species ?? "Specimen"}`, title: ref.title, author: ref.author, license: ref.license, source_url: ref.source_url }
        : null,
      credit: null,
      cases: diagnoses.length,
      diagnoses,
      treatments: [],
      trees: [],
    };
  });

  const refSpeciesByBlobId = new Map<string, string | null>(refs.rows.map((r) => [r.blob_id, r.species]));
  const { recommendation } = await recommend(matches, [], ctx);
  const analysis = await buildAnalysis({
    matches,
    recommendation,
    refSpeciesByBlobId,
    vectorLiteral: `[${new Array(512).fill(0).join(",")}]`,
    kind: "uploaded_photo",
    excludeBlobId: opts.excludeBlobId ?? null,
    organ: opts.organ ?? null,
    health: diagnosis.symptomatic ? "diseased" : null,
    context: { ...opts.context, symptomatic: diagnosis.symptomatic },
    sessionCtx: ctx,
  });

  return {
    matches,
    recommendation,
    analysis: {
      ...analysis,
      recommended_next_step: diagnosis.recommended_action || analysis.recommended_next_step,
    },
    sql: fallbackSql.trim(),
  };
}
