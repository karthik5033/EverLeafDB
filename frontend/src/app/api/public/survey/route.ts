import { NextResponse } from "next/server";
import { isPostgresEnabled, query } from "@/lib/pg/pool";

// Public, read-only data for the landing page's survey plate: ward outlines, tree points with
// their health, and city-wide totals. Only municipal tree data, no people or reports.
export async function GET() {
  if (!isPostgresEnabled()) {
    return NextResponse.json({ success: false, error: "Database not configured." }, { status: 503 });
  }
  try {
    const [wards, trees, findings, totals] = await Promise.all([
      query<{ ward_id: number; name: string; zone: string; geojson: string }>(
        `SELECT ward_id, name, zone,
                ST_AsGeoJSON(ST_SimplifyPreserveTopology(boundary_geom, 0.0002), 5) AS geojson
           FROM wards ORDER BY ward_id`
      ),
      query<{ ward_id: number; lat: number; lng: number; health: string }>(
        `SELECT ward_id, ST_Y(location_geom)::float8 AS lat, ST_X(location_geom)::float8 AS lng,
                health_status::text AS health
           FROM trees WHERE location_geom IS NOT NULL ORDER BY ward_id, tree_id`
      ),
      query<{ name: string; severity: string; cases: number }>(
        `SELECT d.name, d.severity_level::text AS severity, count(*)::int AS cases
           FROM diagnoses g JOIN diseases d USING (disease_id)
          GROUP BY d.name, d.severity_level ORDER BY cases DESC LIMIT 5`
      ),
      query<{ trees: number; wards: number; zones: number; inspections: number; reference_photos: number; species: number; since: string | null }>(
        `SELECT (SELECT count(*) FROM trees)::int AS trees,
                (SELECT count(*) FROM wards)::int AS wards,
                (SELECT count(DISTINCT zone) FROM wards)::int AS zones,
                (SELECT count(*) FROM inspections)::int AS inspections,
                (SELECT count(*) FROM reference_images)::int AS reference_photos,
                (SELECT count(DISTINCT species_id) FROM trees)::int AS species,
                (SELECT to_char(min(inspected_at), 'FMMonth YYYY') FROM inspections) AS since`
      ),
    ]);
    return NextResponse.json(
      {
        success: true,
        wards: wards.rows.map((w) => ({ ward_id: w.ward_id, name: w.name, zone: w.zone, geometry: JSON.parse(w.geojson) })),
        trees: trees.rows,
        findings: findings.rows,
        totals: totals.rows[0],
      },
      { headers: { "Cache-Control": "public, s-maxage=600, stale-while-revalidate=3600" } }
    );
  } catch (error) {
    console.error("[public/survey]", error);
    return NextResponse.json({ success: false, error: "Survey data is unavailable right now." }, { status: 500 });
  }
}
