import { NextRequest, NextResponse } from "next/server";
import { DISEASES, TREATMENTS_SEED } from "@/lib/db";
import { requireStaffAuth } from "@/lib/request-auth";
import { isPostgresEnabled, scopedQuery, type AppSessionContext } from "@/lib/pg/pool";
import { imageUrl } from "@/lib/pg/images";

const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : v == null ? null : String(v));

export async function GET(request: NextRequest) {
  const auth = requireStaffAuth(request, ["admin", "supervisor", "field_inspector"]);
  if (!auth.ok) return auth.response;

  const ctx: AppSessionContext = { userId: auth.userId, role: auth.role, wardId: auth.wardId };

  if (!isPostgresEnabled()) {
    return NextResponse.json({
      success: true,
      data_source: "fallback",
      recent_treatments: [],
      recent_diagnoses: [],
      recent_audits: [],
      treatments: TREATMENTS_SEED.map((t) => ({
        ...t,
        standard_cost: Number(t.standard_cost),
        usage_count: 0,
        successful_count: 0,
      })),
      diseases: DISEASES.map((d) => ({
        disease_id: d.disease_id,
        name: d.common_name,
        category: d.category,
        severity_level: d.severity,
        symptoms_description: `${d.pathogen_name} — ${d.standard_treatment}`,
        diagnosis_count: 0,
      })),
    });
  }

  try {
    const [trRes, diagRes, audRes, catTreatRes, catDisRes] = await Promise.all([
      scopedQuery(
        ctx,
        `SELECT tr.treatment_record_id,
                tr.start_date,
                tr.end_date,
                tr.outcome_status::text AS outcome_status,
                COALESCE(tr.actual_cost, trt.standard_cost)::float8 AS actual_cost,
                tr.inspector_remarks,
                tr.created_at,
                trt.treatment_id,
                trt.name AS treatment_name,
                trt.treatment_type,
                d.diagnosis_id,
                dz.disease_id,
                dz.name AS disease_name,
                dz.severity_level::text AS severity_level,
                t.tag_number,
                s.common_name AS species_name,
                w.name AS ward_name,
                img.blob_id
         FROM treatment_records tr
         JOIN treatments trt ON trt.treatment_id = tr.treatment_id
         JOIN diagnoses d ON d.diagnosis_id = tr.diagnosis_id
         JOIN diseases dz ON dz.disease_id = d.disease_id
         JOIN inspections i ON i.inspection_id = d.inspection_id
         JOIN trees t ON t.tree_id = i.tree_id
         JOIN species s ON s.species_id = t.species_id
         JOIN wards w ON w.ward_id = t.ward_id
         LEFT JOIN LATERAL (
           SELECT ii.blob_id
           FROM inspection_images ii
           WHERE ii.inspection_id = i.inspection_id AND ii.blob_id IS NOT NULL
           ORDER BY ii.captured_at DESC NULLS LAST
           LIMIT 1
         ) img ON TRUE
         ORDER BY COALESCE(tr.end_date, tr.start_date) DESC, tr.created_at DESC
         LIMIT 100`
      ),
      scopedQuery(
        ctx,
        `SELECT d.diagnosis_id,
                d.diagnosed_at,
                d.confidence_source,
                d.similarity_score::float8 AS similarity_score,
                d.notes,
                dz.disease_id,
                dz.name AS disease_name,
                dz.category AS disease_category,
                dz.severity_level::text AS severity_level,
                t.tag_number,
                s.common_name AS species_name,
                w.name AS ward_name,
                u.username AS confirmed_by,
                img.blob_id,
                latest_tr.treatment_name AS latest_treatment_name,
                latest_tr.outcome_status AS latest_outcome_status
         FROM diagnoses d
         JOIN diseases dz ON dz.disease_id = d.disease_id
         JOIN inspections i ON i.inspection_id = d.inspection_id
         JOIN trees t ON t.tree_id = i.tree_id
         JOIN species s ON s.species_id = t.species_id
         JOIN wards w ON w.ward_id = t.ward_id
         LEFT JOIN users u ON u.user_id = d.confirmed_by_id
         LEFT JOIN LATERAL (
           SELECT ii.blob_id
           FROM inspection_images ii
           WHERE ii.inspection_id = i.inspection_id AND ii.blob_id IS NOT NULL
           ORDER BY ii.captured_at DESC NULLS LAST
           LIMIT 1
         ) img ON TRUE
         LEFT JOIN LATERAL (
           SELECT trt.name AS treatment_name, tr.outcome_status::text AS outcome_status
           FROM treatment_records tr
           JOIN treatments trt ON trt.treatment_id = tr.treatment_id
           WHERE tr.diagnosis_id = d.diagnosis_id
           ORDER BY tr.start_date DESC, tr.created_at DESC
           LIMIT 1
         ) latest_tr ON TRUE
         ORDER BY d.diagnosed_at DESC
         LIMIT 100`
      ),
      scopedQuery(
        ctx,
        `SELECT a.log_id,
                a.action,
                a.table_name,
                a.record_id,
                a.performed_at,
                u.username AS actor_name,
                COALESCE(t.tag_number, a.new_values->>'tag_number', a.old_values->>'tag_number') AS tag_number,
                s.common_name AS species_name,
                w.name AS ward_name,
                COALESCE(
                  a.new_values->>'health_status',
                  a.new_values->>'status',
                  a.new_values->>'outcome_status',
                  a.old_values->>'status'
                ) AS status_label,
                COALESCE(
                  a.new_values->>'assigned_crew',
                  a.new_values->>'hazard_category',
                  a.old_values->>'assigned_crew'
                ) AS detail_label
         FROM audit_log a
         LEFT JOIN users u ON u.user_id = a.user_id
         LEFT JOIN trees t ON t.tree_id = CASE
           WHEN a.table_name = 'trees' THEN a.record_id
           WHEN COALESCE(a.new_values->>'tree_id', a.old_values->>'tree_id') ~* '^[0-9a-f-]{36}$'
             THEN COALESCE(a.new_values->>'tree_id', a.old_values->>'tree_id')::uuid
           ELSE NULL
         END
         LEFT JOIN species s ON s.species_id = t.species_id
         LEFT JOIN wards w ON w.ward_id = t.ward_id
         WHERE ($1::boolean OR t.tree_id IS NOT NULL)
         ORDER BY a.performed_at DESC, a.log_id DESC
         LIMIT 60`,
        [ctx.role === "admin"]
      ),
      scopedQuery(
        ctx,
        `SELECT trt.treatment_id,
                trt.name,
                trt.treatment_type,
                trt.standard_cost::float8 AS standard_cost,
                trt.typical_duration_days,
                COUNT(tr.treatment_record_id)::int AS usage_count,
                COUNT(*) FILTER (WHERE tr.outcome_status = 'SUCCESSFUL')::int AS successful_count
         FROM treatments trt
         LEFT JOIN treatment_records tr ON tr.treatment_id = trt.treatment_id
         GROUP BY trt.treatment_id, trt.name, trt.treatment_type, trt.standard_cost, trt.typical_duration_days
         ORDER BY usage_count DESC, trt.name ASC`
      ),
      scopedQuery(
        ctx,
        `SELECT dz.disease_id,
                dz.name,
                dz.category,
                dz.severity_level::text AS severity_level,
                dz.symptoms_description,
                COUNT(d.diagnosis_id)::int AS diagnosis_count
         FROM diseases dz
         LEFT JOIN diagnoses d ON d.disease_id = dz.disease_id
         GROUP BY dz.disease_id, dz.name, dz.category, dz.severity_level, dz.symptoms_description
         ORDER BY diagnosis_count DESC, dz.name ASC`
      ),
    ]);

    return NextResponse.json({
      success: true,
      data_source: "postgres",
      recent_treatments: trRes.rows.map((r) => ({
        ...r,
        start_date: iso(r.start_date),
        end_date: iso(r.end_date),
        created_at: iso(r.created_at),
        photo_url: r.blob_id ? imageUrl(String(r.blob_id)) : null,
      })),
      recent_diagnoses: diagRes.rows.map((r) => ({
        ...r,
        diagnosed_at: iso(r.diagnosed_at),
        photo_url: r.blob_id ? imageUrl(String(r.blob_id)) : null,
      })),
      recent_audits: audRes.rows.map((r) => ({
        ...r,
        log_id: Number(r.log_id),
        performed_at: iso(r.performed_at),
      })),
      treatments: catTreatRes.rows,
      diseases: catDisRes.rows,
    });
  } catch (error) {
    console.error("[api/treatments GET]", error);
    return NextResponse.json({ success: false, error: "Failed to load treatments and diagnoses." }, { status: 500 });
  }
}
