// Hybrid relational + spatial + vector queries, executed by the SQL functions in
// sql/09..11 and mapped to the response shapes in src/lib/hybrid-queries.ts.
import type {
  ContagionHazardCluster,
  EndangeredTree,
  HybridQuery1Response,
  HybridQuery2Response,
  HybridQuery3Response,
  NearbySimilarResult,
  WardDiseaseSearchResult,
} from "@/lib/hybrid-queries";
import type { QueryResultRow } from "pg";
import { query, scopedQuery, toVectorLiteral, type AppSessionContext } from "./pool";
import { isUuid, tagFromTreeRef, treeCodeFromTag, wardCode, wardIdFromCode } from "./ids";

async function runQuery<T extends QueryResultRow = QueryResultRow>(
  ctx: AppSessionContext | undefined,
  text: string,
  params: unknown[] = []
): Promise<{ rows: T[]; latencyMs: number }> {
  const res = ctx ? await scopedQuery<T>(ctx, text, params) : await query<T>(text, params);
  return { rows: res.rows, latencyMs: res.latencyMs };
}

/**
 * Query vector used when the caller does not send an embedding: the newest image of the given
 * tree if it has one, otherwise the newest image confirmed as a CRITICAL disease.
 */
async function defaultQueryVector(treeUuid?: string | null, ctx?: AppSessionContext): Promise<string | null> {
  const { rows } = await runQuery<{ v: string }>(
    ctx,
    `SELECT v FROM (
       SELECT img.image_embedding::text AS v, 0 AS pref, img.captured_at
         FROM inspection_images img JOIN inspections i USING (inspection_id)
        WHERE $1::uuid IS NOT NULL AND i.tree_id = $1::uuid AND img.image_embedding IS NOT NULL
       UNION ALL
       SELECT img.image_embedding::text, 1, img.captured_at
         FROM inspection_images img
         JOIN diagnoses d ON d.inspection_id = img.inspection_id
         JOIN diseases dis ON dis.disease_id = d.disease_id
        WHERE dis.severity_level = 'CRITICAL' AND img.image_embedding IS NOT NULL
     ) c ORDER BY pref, captured_at DESC LIMIT 1`,
    [treeUuid ?? null]
  );
  return rows[0]?.v ?? null;
}

async function resolveTree(ref: string, ctx: AppSessionContext) {
  const { rows } = await scopedQuery<{ tree_id: string; lat: number; lng: number; species_id: number }>(
    ctx,
    `SELECT tree_id, ST_Y(location_geom) AS lat, ST_X(location_geom) AS lng, species_id
       FROM trees WHERE ${isUuid(ref) ? "tree_id = $1" : "tag_number = $1"}`,
    [isUuid(ref) ? ref : tagFromTreeRef(ref)]
  );
  return rows[0] ?? null;
}

const vectorParam = (embedding?: number[] | null) =>
  Array.isArray(embedding) && embedding.length === 512 ? toVectorLiteral(embedding) : null;

// ---------------------------------------------------------------------------
// Query 1: nearby visually similar cases of the same species
// ---------------------------------------------------------------------------
export async function nearbySimilar(
  params: {
    treeRef?: string | null;
    lat: number;
    lng: number;
    speciesId: number;
    radiusMeters: number;
    limit: number;
    embedding?: number[] | null;
  },
  ctx: AppSessionContext
): Promise<HybridQuery1Response> {
  let { lat, lng, speciesId } = params;
  let treeUuid: string | null = null;
  if (params.treeRef) {
    const tree = await resolveTree(params.treeRef, ctx);
    if (tree) ({ lat, lng, species_id: speciesId, tree_id: treeUuid } = tree);
  }
  const vector = vectorParam(params.embedding) ?? (await defaultQueryVector(treeUuid, ctx));

  const sql = `SELECT * FROM fn_query1_nearby_visually_similar($1, $2, $3, $4::vector, $5, $6)`;
  const [result, candidates, species] = await Promise.all([
    scopedQuery<NearbySimilarResult & { tree_id: string; health_status: string }>(ctx, sql, [lat, lng, speciesId, vector, params.radiusMeters, params.limit]),
    scopedQuery<{ n: number }>(
      ctx,
      `SELECT COUNT(*) AS n FROM trees
        WHERE species_id = $1 AND ST_DWithin(location_geom::geography, ST_SetSRID(ST_Point($2, $3), 4326)::geography, $4)`,
      [speciesId, lng, lat, params.radiusMeters]
    ),
    scopedQuery<{ common_name: string }>(ctx, `SELECT common_name FROM species WHERE species_id = $1`, [speciesId]),
  ]);

  return {
    success: true,
    target: { latitude: lat, longitude: lng, species_id: speciesId, species_name: species.rows[0]?.common_name ?? "Unknown", radius_meters: params.radiusMeters },
    spatial_filter_count: candidates.rows[0]?.n ?? 0,
    results: result.rows.map((r) => ({
      ...r,
      tree_id: treeCodeFromTag(r.tag_number),
      health_status: String(r.health_status).toUpperCase(),
    })),
    execution_stats: {
      latency_ms: result.latencyMs,
      spatial_index: "idx_trees_location_geog_gist",
      vector_index: "idx_inspection_images_vector_hnsw",
      speedup_factor: "measured live in PostgreSQL",
    },
    sql_executed: `SELECT * FROM fn_query1_nearby_visually_similar(${lat}, ${lng}, ${speciesId}, $query_vector, ${params.radiusMeters}, ${params.limit});`,
  };
}

// ---------------------------------------------------------------------------
// Query 2: successful precedents for a species within one ward
// ---------------------------------------------------------------------------
export async function wardDiseaseSearch(
  params: {
    wardId: string;
    speciesId: number;
    limit: number;
    embedding?: number[] | null;
  },
  ctx: AppSessionContext
): Promise<HybridQuery2Response> {
  const wardId = wardIdFromCode(params.wardId);
  const vector = vectorParam(params.embedding) ?? (await defaultQueryVector(null, ctx));
  const sql = `SELECT * FROM fn_query2_ward_disease_search($1, $2, $3::vector, $4)`;

  const [result, ward, species] = await Promise.all([
    scopedQuery<WardDiseaseSearchResult & { ward_id: number }>(ctx, sql, [wardId, params.speciesId, vector, params.limit]),
    scopedQuery<{ name: string; total: number }>(
      ctx,
      `SELECT w.name, (SELECT COUNT(*) FROM trees t WHERE t.ward_id = w.ward_id) AS total FROM wards w WHERE w.ward_id = $1 AND fn_ward_in_scope(w.ward_id)`,
      [wardId]
    ),
    scopedQuery<{ common_name: string }>(ctx, `SELECT common_name FROM species WHERE species_id = $1`, [params.speciesId]),
  ]);

  const results = result.rows.map((r) => ({ ...r, tree_id: treeCodeFromTag(r.tag_number), ward_id: wardCode(r.ward_id) }));

  // Best treatment among the matches: most frequent, then cheapest.
  let top: HybridQuery2Response["top_effective_treatment"] = null;
  if (results.length) {
    const byName = new Map<string, WardDiseaseSearchResult[]>();
    for (const r of results) byName.set(r.treatment_name, [...(byName.get(r.treatment_name) ?? []), r]);
    const [name, rows] = [...byName.entries()].sort((a, b) => b[1].length - a[1].length || a[1][0].actual_cost - b[1][0].actual_cost)[0];
    const avg = (f: (r: WardDiseaseSearchResult) => number) => Math.round((rows.reduce((s, r) => s + f(r), 0) / rows.length) * 10) / 10;
    top = {
      name,
      type: rows[0].treatment_type,
      avg_cost: avg((r) => r.actual_cost),
      cure_days: avg((r) => r.cure_duration_days),
      success_rate: `${rows.length}/${results.length} matched cases`,
    };
  }

  return {
    success: true,
    ward: { ward_id: wardCode(wardId ?? 0), ward_name: ward.rows[0]?.name ?? "Unknown ward", total_trees: ward.rows[0]?.total ?? 0 },
    species: { species_id: params.speciesId, common_name: species.rows[0]?.common_name ?? "Unknown" },
    matched_count: results.length,
    results,
    top_effective_treatment: top,
    execution_stats: {
      latency_ms: result.latencyMs,
      btree_indexes: "idx_trees_ward_id, idx_trees_species_id",
      hnsw_index: "idx_inspection_images_vector_hnsw",
    },
    sql_executed: `SELECT * FROM fn_query2_ward_disease_search(${wardId}, ${params.speciesId}, $query_vector, ${params.limit});`,
  };
}

// ---------------------------------------------------------------------------
// Query 3: trees endangered by active CRITICAL outbreaks
// ---------------------------------------------------------------------------
export async function contagionClusters(
  params: {
    dangerRadiusMeters: number;
    similarityThreshold: number;
    untreatedDays: number;
  },
  ctx?: AppSessionContext
): Promise<HybridQuery3Response> {
  // fn_query3 returns one row per (epicenter image, target image) pair; keep the closest match
  // per epicenter/target tree and attach the target's location and newest photo.
  const sql = `
    SELECT DISTINCT ON (q.epicenter_alert_id, q.endangered_tree_id)
           q.*, ST_Y(t.location_geom) AS latitude, ST_X(t.location_geom) AS longitude, img.file_path AS photo_url
      FROM fn_query3_contagion_clusters($1, $2, $3) q
      JOIN trees t ON t.tree_id = q.endangered_tree_id
      LEFT JOIN LATERAL (
        SELECT ii.file_path FROM inspections i JOIN inspection_images ii USING (inspection_id)
         WHERE i.tree_id = t.tree_id ORDER BY ii.captured_at DESC LIMIT 1) img ON TRUE
     ORDER BY q.epicenter_alert_id, q.endangered_tree_id, q.cosine_distance ASC`;

  const result = await runQuery<EndangeredTree & { epicenter_tree_id: string; epicenter_lat: number; epicenter_lng: number; endangered_tree_id: string }>(
    ctx,
    sql,
    [params.dangerRadiusMeters, params.similarityThreshold, params.untreatedDays]
  );
  const endangered = result.rows.map((r) => ({
    ...r,
    endangered_tree_id: treeCodeFromTag(r.endangered_tag),
  }));

  const rank = { EMERGENCY_ISOLATE: 0, HIGH_QUARANTINE: 1, MONITOR_BUFFER: 2 } as const;
  const zones = new Map<string, ContagionHazardCluster>();
  for (const r of result.rows) {
    const zone = zones.get(r.epicenter_alert_id);
    if (zone) {
      zone.endangered_trees_count++;
      if (rank[r.quarantine_priority] < rank[zone.highest_priority]) zone.highest_priority = r.quarantine_priority;
      continue;
    }
    zones.set(r.epicenter_alert_id, {
      alert_id: r.epicenter_alert_id,
      epicenter_tree_id: treeCodeFromTag(r.epicenter_tag),
      epicenter_tag: r.epicenter_tag,
      epicenter_lat: r.epicenter_lat,
      epicenter_lng: r.epicenter_lng,
      detected_disease: r.pathogen_disease,
      radius_meters: params.dangerRadiusMeters,
      hazard_polygon_geojson: { type: "Polygon", coordinates: [] },
      endangered_trees_count: 1,
      highest_priority: r.quarantine_priority,
    });
  }

  // Geodesic buffer polygons for each epicenter, computed by PostGIS.
  if (zones.size) {
    const ids = [...zones.keys()];
    const { rows } = await runQuery<{ alert_id: string; geojson: { type: "Polygon"; coordinates: number[][][] } }>(
      ctx,
      `SELECT a.alert_id, ST_AsGeoJSON(ST_Buffer(t.location_geom::geography, $2)::geometry)::json AS geojson
         FROM alerts a JOIN trees t ON t.tree_id = a.tree_id WHERE a.alert_id = ANY($1::uuid[])`,
      [ids, params.dangerRadiusMeters]
    );
    for (const r of rows) zones.get(r.alert_id)!.hazard_polygon_geojson = r.geojson;
  }

  return {
    success: true,
    total_hazard_zones: zones.size,
    total_endangered_trees: new Set(endangered.map((e) => e.endangered_tree_id)).size,
    hazard_zones: [...zones.values()],
    endangered_trees: endangered,
    execution_stats: {
      latency_ms: result.latencyMs,
      spatial_index: "idx_trees_location_geog_gist",
      vector_index: "idx_inspection_images_vector_hnsw",
      btree_filter: "idx_alerts_status_severity (CRITICAL + PENDING)",
    },
    sql_executed: `SELECT * FROM fn_query3_contagion_clusters(${params.dangerRadiusMeters}, ${params.similarityThreshold}, ${params.untreatedDays});`,
  };
}
