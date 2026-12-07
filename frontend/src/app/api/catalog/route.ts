import { NextRequest, NextResponse } from "next/server";
import { requireStaffAuth } from "@/lib/request-auth";
import { isPostgresEnabled, scopedQuery } from "@/lib/pg/pool";
import { listTrees, listWardsGeoJson } from "@/lib/pg/catalog";
import type { Disease, SpeciesSeed, TreatmentSeed, Ward } from "@/lib/db";

// Reference data the UI used to import from the in-memory seed in lib/db.ts, read from PostgreSQL instead.
export async function GET(request: NextRequest) {
  const auth = requireStaffAuth(request, ["admin", "supervisor", "field_inspector"]);
  if (!auth.ok) return auth.response;

  if (!isPostgresEnabled()) {
    return NextResponse.json({ success: false, error: "Catalog requires PostgreSQL." }, { status: 503 });
  }
  const ctx = { userId: auth.userId, role: auth.role, wardId: auth.wardId };
  try {
    const [wardsGeo, { trees }, species, diseases, treatments] = await Promise.all([
      listWardsGeoJson(ctx),
      listTrees({}, ctx),
      scopedQuery<SpeciesSeed>(
        ctx,
        `SELECT species_id, scientific_name, common_name, typical_lifespan_years, growth_rate, foliage_type
         FROM species ORDER BY common_name`
      ),
      // Disease fields not stored as columns (usual treatment, cost, cure rate) come from treatment history.
      scopedQuery<Disease>(
        ctx,
        `SELECT dz.disease_id, dz.name AS common_name, COALESCE(dz.symptoms_description, '') AS pathogen_name,
                INITCAP(dz.category) AS category,
                CASE dz.severity_level::text WHEN 'MEDIUM' THEN 'MODERATE' ELSE dz.severity_level::text END AS severity,
                dz.severity_level::text = 'CRITICAL' AS lethal,
                COALESCE(top.name, 'No treatment on record') AS standard_treatment,
                COALESCE(ROUND(AVG(tm.standard_cost)), 0)::float AS estimated_cost_usd,
                COALESCE(ROUND(AVG((tr.outcome_status = 'SUCCESSFUL')::int) * 100), 0)::float AS typical_cure_rate
         FROM diseases dz
         LEFT JOIN diagnoses d ON d.disease_id = dz.disease_id
         LEFT JOIN treatment_records tr ON tr.diagnosis_id = d.diagnosis_id
         LEFT JOIN treatments tm ON tm.treatment_id = tr.treatment_id
         LEFT JOIN LATERAL (
           SELECT t2.name FROM diagnoses d2
           JOIN treatment_records r2 ON r2.diagnosis_id = d2.diagnosis_id
           JOIN treatments t2 ON t2.treatment_id = r2.treatment_id
           WHERE d2.disease_id = dz.disease_id
           GROUP BY t2.name ORDER BY COUNT(*) DESC, t2.name LIMIT 1
         ) top ON true
         GROUP BY dz.disease_id, top.name
         ORDER BY dz.name`
      ),
      scopedQuery<TreatmentSeed>(
        ctx,
        `SELECT treatment_id, name, treatment_type, standard_cost::float AS standard_cost, typical_duration_days
         FROM treatments ORDER BY name`
      ),
    ]);

    const wards: Ward[] = wardsGeo.data.features.map((f) => {
      const p = f.properties;
      return {
        ward_id: p.ward_id,
        ward_number: Number(p.ward_number),
        name: p.name,
        zone: p.zone ?? "",
        area_sq_km: Number(p.area_sq_km),
        tree_count: Number(p.tree_count),
        canopy_cover_percent: Number(p.canopy_cover_percent ?? 0),
        assigned_inspector: p.assigned_inspector ?? "Unassigned",
        polygon: f.geometry.coordinates[0] as [number, number][],
        centroid: p.centroid,
      };
    });

    return NextResponse.json({
      success: true,
      data_source: "postgres",
      wards,
      trees,
      species: species.rows,
      diseases: diseases.rows,
      treatments: treatments.rows,
    });
  } catch (error) {
    console.error("GET /api/catalog failed", error);
    return NextResponse.json({ success: false, error: "Database query failed" }, { status: 500 });
  }
}
