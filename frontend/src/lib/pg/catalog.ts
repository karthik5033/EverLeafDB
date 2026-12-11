// Tree registry and ward boundary queries against PostgreSQL + PostGIS.
// Results use the same shapes as the in-memory engine (src/lib/db.ts) so pages need no changes.
import type { Tree } from "@/lib/db";
import { query, scopedQuery, withAppSession, type AppSessionContext } from "./pool";
import { isUuid, tagFromTreeRef, treeCodeFromTag, wardCode, wardIdFromCode } from "./ids";

export interface PgTree extends Tree {
  tree_uuid: string;
  distance_meters?: number;
}

const TREE_SELECT = `
  SELECT t.tree_id                                  AS tree_uuid,
         t.tag_number,
         t.species_id,
         s.common_name                              AS species_common,
         s.scientific_name                          AS species_scientific,
         t.ward_id,
         w.name                                     AS ward_name,
         ST_Y(t.location_geom)                      AS latitude,
         ST_X(t.location_geom)                      AS longitude,
         t.height_meters                            AS height_m,
         ROUND((t.girth_cm / pi())::numeric, 1)     AS dbh_cm,
         UPPER(t.health_status::text)               AS health_status,
         COALESCE(t.condition_score, 3)             AS condition_score,
         t.planted_date                             AS planted_at,
         t.last_inspected_at,
         img.photo_url,
         img.photo_blob_id,
         (SELECT COUNT(*) FROM alerts a WHERE a.tree_id = t.tree_id AND a.status = 'PENDING') AS active_alerts_count
    FROM trees t
    JOIN species s ON s.species_id = t.species_id
    JOIN wards w   ON w.ward_id   = t.ward_id
    LEFT JOIN LATERAL (
      SELECT COALESCE('/api/images/' || ii.blob_id::text, ii.file_path) AS photo_url,
             ii.blob_id::text AS photo_blob_id
        FROM inspections i
        JOIN inspection_images ii ON ii.inspection_id = i.inspection_id
       WHERE i.tree_id = t.tree_id
       ORDER BY i.inspected_at DESC, ii.captured_at DESC
       LIMIT 1
    ) img ON TRUE`;

type TreeRow = Omit<PgTree, "tree_id" | "ward_id"> & { ward_id: number; last_inspected_at: Date | string | null };

function toTree(row: TreeRow): PgTree {
  return {
    ...row,
    tree_id: treeCodeFromTag(row.tag_number),
    ward_id: wardCode(row.ward_id),
    last_inspected_at: row.last_inspected_at ? new Date(row.last_inspected_at).toISOString() : "",
  } as PgTree;
}

export interface TreeFilters {
  wardId?: string | null;
  status?: string | null;
  species?: string | null;
  near?: { lat: number; lng: number; radiusMeters: number } | null;
}

export async function listTrees(filters: TreeFilters, ctx: AppSessionContext) {
  const where: string[] = [];
  const params: unknown[] = [];
  const add = (sql: string, value: unknown) => {
    params.push(value);
    where.push(sql.replace("?", `$${params.length}`));
  };

  if (filters.wardId) add("t.ward_id = ?", wardIdFromCode(filters.wardId));
  if (filters.status) add("t.health_status = LOWER(?)::tree_health_status", filters.status);
  if (filters.species) add("(s.common_name ILIKE ? OR s.scientific_name ILIKE $" + (params.length + 1) + ")", `%${filters.species}%`);

  let distance = "";
  let order = "ORDER BY t.tag_number";
  if (filters.near) {
    params.push(filters.near.lng, filters.near.lat, filters.near.radiusMeters);
    const [lng, lat, r] = [params.length - 2, params.length - 1, params.length];
    const point = `ST_SetSRID(ST_Point($${lng}, $${lat}), 4326)`;
    distance = `, ROUND(ST_Distance(t.location_geom::geography, ${point}::geography)::numeric, 2) AS distance_meters`;
    where.push(`ST_DWithin(t.location_geom::geography, ${point}::geography, $${r})`);
    order = `ORDER BY t.location_geom <-> ${point}`;
  }

  const sql = `${TREE_SELECT.replace("AS active_alerts_count", `AS active_alerts_count${distance}`)}
   ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
   ${order}`;
  const result = await scopedQuery<TreeRow>(ctx, sql, params);
  return { trees: result.rows.map(toTree), sql: normalize(sql), latencyMs: result.latencyMs };
}

export async function getTree(ref: string, ctx: AppSessionContext) {
  const byUuid = isUuid(ref);
  const sql = `${TREE_SELECT} WHERE ${byUuid ? "t.tree_id = $1" : "t.tag_number = $1"}`;
  const { rows } = await scopedQuery<TreeRow>(ctx, sql, [byUuid ? ref : tagFromTreeRef(ref)]);
  if (!rows.length) return null;
  const tree = toTree(rows[0]);

  const [species, ward] = await Promise.all([
    scopedQuery(
      ctx,
      `SELECT species_id, scientific_name, common_name, typical_lifespan_years, growth_rate, foliage_type
         FROM species WHERE species_id = $1`,
      [tree.species_id]
    ),
    scopedQuery(
      ctx,
      `SELECT ward_id, name, zone, area_sq_km, canopy_cover_percent FROM wards WHERE ward_id = $1 AND fn_ward_in_scope(ward_id)`,
      [wardIdFromCode(tree.ward_id)]
    ),
  ]);
  const w = ward.rows[0];
  return {
    tree,
    species: species.rows[0],
    ward: w && { ...w, ward_id: wardCode(w.ward_id as number) },
    sql: normalize(sql),
  };
}

export interface NewTreeInput {
  species_id?: number;
  species_common?: string;
  latitude: number;
  longitude: number;
  height_m?: number;
  dbh_cm?: number;
  condition_score?: number;
  ward_id?: string;
  planted_date?: string;
}

export class SpatialConstraintError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SpatialConstraintError";
  }
}

/**
 * Inserts a tree. The ward is the one requested, or auto-detected with fn_detect_ward_for_coordinate.
 * trg_verify_tree_within_ward (sql/02) rejects points outside that ward with SQLSTATE 23514.
 */
export async function createTree(input: NewTreeInput, session: AppSessionContext) {
  const score = Math.min(5, Math.max(1, Math.round(input.condition_score ?? 5)));
  const status = score <= 1 ? "critical" : score <= 2 ? "diseased" : score <= 3 ? "monitor" : "healthy";
  const sql = `
    INSERT INTO trees (tag_number, species_id, ward_id, location_geom, planted_date, height_meters, girth_cm, health_status, condition_score)
    VALUES (
      (SELECT 'TREE-' || (COALESCE(MAX(NULLIF(regexp_replace(tag_number, '\\D', '', 'g'), '')::int), 1000) + 1) FROM trees),
      COALESCE(
        (SELECT species_id FROM species WHERE species_id = $1),
        (SELECT species_id FROM species WHERE common_name ILIKE $2 ORDER BY species_id LIMIT 1),
        1),
      COALESCE($3, (SELECT ward_id FROM fn_detect_ward_for_coordinate($4, $5))),
      ST_SetSRID(ST_Point($4, $5), 4326),
      COALESCE($10::date, CURRENT_DATE), $6, $7, $8, $9)
    RETURNING tree_id`;

  try {
    const treeUuid = await withAppSession(session, async (client) => {
      // Serialize tag generation so concurrent registrations cannot pick the same number.
      await client.query("LOCK TABLE trees IN SHARE ROW EXCLUSIVE MODE");
      const { rows } = await client.query<{ tree_id: string }>(sql, [
        input.species_id ?? null,
        input.species_common ?? null,
        input.ward_id ? wardIdFromCode(input.ward_id) : null,
        input.longitude,
        input.latitude,
        input.height_m ?? 10,
        Math.round((input.dbh_cm ?? 40) * Math.PI * 100) / 100,
        status,
        score,
        input.planted_date ?? null,
      ]);
      return rows[0].tree_id;
    });
    const created = await getTree(treeUuid, session);
    return { tree: created!.tree, sql: normalize(sql) };
  } catch (err) {
    const pgErr = err as { code?: string; message: string };
    if (pgErr.code === "23514") throw new SpatialConstraintError(pgErr.message);
    throw err;
  }
}

export interface TreeUpdate {
  height_m?: number;
  dbh_cm?: number;
  health_status?: string;
  condition_score?: number;
  latitude?: number;
  longitude?: number;
  ward_id?: string;
}

/** Partial update; location/ward changes are re-checked by trg_verify_tree_within_ward. */
export async function updateTree(ref: string, changes: TreeUpdate, session: AppSessionContext) {
  const sql = `
    UPDATE trees SET
      height_meters   = COALESCE($2, height_meters),
      girth_cm        = COALESCE($3, girth_cm),
      health_status   = COALESCE(LOWER($4)::tree_health_status, health_status),
      condition_score = COALESCE($5, condition_score),
      location_geom   = CASE WHEN $6::float8 IS NOT NULL AND $7::float8 IS NOT NULL
                             THEN ST_SetSRID(ST_Point($7, $6), 4326) ELSE location_geom END,
      ward_id         = COALESCE($8, ward_id)
    WHERE ${isUuid(ref) ? "tree_id = $1" : "tag_number = $1"}
    RETURNING tree_id`;
  try {
    const treeUuid = await withAppSession(session, async (client) => {
      const { rows } = await client.query<{ tree_id: string }>(sql, [
        isUuid(ref) ? ref : tagFromTreeRef(ref),
        changes.height_m ?? null,
        changes.dbh_cm !== undefined ? Math.round(changes.dbh_cm * Math.PI * 100) / 100 : null,
        changes.health_status ?? null,
        changes.condition_score ?? null,
        changes.latitude ?? null,
        changes.longitude ?? null,
        changes.ward_id ? wardIdFromCode(changes.ward_id) : null,
      ]);
      return rows[0]?.tree_id ?? null;
    });
    if (!treeUuid) return null;
    return { tree: (await getTree(treeUuid, session))!.tree, sql: normalize(sql) };
  } catch (err) {
    const pgErr = err as { code?: string; message: string };
    if (pgErr.code === "23514") throw new SpatialConstraintError(pgErr.message);
    throw err;
  }
}

/** Soft delete: trees keep their history (inspections, treatments) and are marked 'removed'. */
export async function removeTree(ref: string, session: AppSessionContext) {
  const sql = `UPDATE trees SET health_status = 'removed' WHERE ${isUuid(ref) ? "tree_id = $1" : "tag_number = $1"}`;
  const rowCount = await withAppSession(session, async (client) => {
    const result = await client.query(sql, [isUuid(ref) ? ref : tagFromTreeRef(ref)]);
    return result.rowCount ?? 0;
  });
  return { removed: rowCount > 0, sql: normalize(sql) };
}

const WARD_SELECT = `
  SELECT w.ward_id, w.ward_number, w.name, w.zone, w.area_sq_km, w.canopy_cover_percent,
         ST_AsGeoJSON(w.boundary_geom)::json                        AS geometry,
         ARRAY[ST_X(ST_Centroid(w.boundary_geom)), ST_Y(ST_Centroid(w.boundary_geom))] AS centroid,
         ARRAY[ST_XMin(w.boundary_geom), ST_YMin(w.boundary_geom), ST_XMax(w.boundary_geom), ST_YMax(w.boundary_geom)] AS bbox,
         ST_AsText(w.boundary_geom)                                 AS wkt_boundary,
         (SELECT COUNT(*) FROM trees t WHERE t.ward_id = w.ward_id) AS tree_count,
         (SELECT u.username FROM users u WHERE u.assigned_ward_id = w.ward_id
           ORDER BY (u.role = 'field_inspector') DESC, u.username LIMIT 1) AS assigned_inspector
    FROM wards w`;

interface WardRow {
  ward_id: number;
  ward_number: string;
  name: string;
  zone: string | null;
  area_sq_km: number;
  canopy_cover_percent: number | null;
  geometry: { type: string; coordinates: number[][][] };
  centroid: [number, number];
  bbox: [number, number, number, number];
  wkt_boundary: string;
  tree_count: number;
  assigned_inspector: string | null;
}

function wardProperties(w: WardRow) {
  return {
    ward_id: wardCode(w.ward_id),
    ward_number: wardIdFromCode(w.ward_number) ?? w.ward_id,
    name: w.name,
    zone: w.zone,
    area_sq_km: w.area_sq_km,
    tree_count: w.tree_count,
    canopy_cover_percent: w.canopy_cover_percent,
    assigned_inspector: w.assigned_inspector,
    centroid: w.centroid,
    wkt_boundary: w.wkt_boundary,
  };
}

export async function listWardsGeoJson(ctx?: AppSessionContext) {
  const sql = ctx
    ? `${WARD_SELECT} WHERE fn_ward_in_scope(w.ward_id) ORDER BY w.ward_id`
    : `${WARD_SELECT} ORDER BY w.ward_id`;
  const { rows } = ctx ? await scopedQuery<WardRow>(ctx, sql) : await query<WardRow>(sql);
  return {
    count: rows.length,
    sql: normalize(sql),
    data: {
      type: "FeatureCollection",
      features: rows.map((w) => ({
        type: "Feature",
        id: wardCode(w.ward_id),
        geometry: w.geometry,
        bbox: w.bbox,
        properties: wardProperties(w),
      })),
    },
  };
}

/** Ward containing the point (ST_Contains), or the nearest ward when the point is on no polygon. */
export async function findWardForPoint(lat: number, lng: number) {
  const sql = `${WARD_SELECT}
   WHERE w.ward_id = (SELECT ward_id FROM fn_detect_ward_for_coordinate($1, $2))`;
  const { rows } = await query<WardRow & { distance_to_centroid_meters: number; distance_to_boundary_meters: number }>(
    sql.replace(
      "AS assigned_inspector",
      "AS assigned_inspector, ROUND(ST_Distance(ST_Centroid(w.boundary_geom)::geography, ST_SetSRID(ST_Point($1, $2), 4326)::geography)::numeric, 1) AS distance_to_centroid_meters, ROUND(ST_Distance(w.boundary_geom::geography, ST_SetSRID(ST_Point($1, $2), 4326)::geography)::numeric, 1) AS distance_to_boundary_meters"
    ),
    [lng, lat]
  );
  if (!rows.length) return null;
  const w = rows[0];
  const props = wardProperties(w);
  return {
    ward: {
      ward_id: props.ward_id,
      ward_number: props.ward_number,
      name: props.name,
      zone: props.zone,
      assigned_inspector: props.assigned_inspector,
      tree_count: props.tree_count,
      area_sq_km: props.area_sq_km,
      distance_to_centroid_meters: w.distance_to_centroid_meters,
      distance_to_boundary_meters: Number(w.distance_to_boundary_meters), // 0 = point lies inside the ward
    },
    sql: normalize(sql),
  };
}

/** Collapses indentation so the SQL shown in the UI reads as one statement. */
export function normalize(sql: string): string {
  return sql.replace(/\s+/g, " ").trim() + ";";
}
