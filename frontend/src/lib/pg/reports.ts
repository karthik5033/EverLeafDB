// Citizen reports served from PostgreSQL (the source of truth when the database is configured).
// Ward, zone, routing chain and SLA are derived in SQL, so they always match the real ward boundaries.
import type { CitizenReport, CitizenReportStatus } from "@/lib/citizen-reporting";
import { query, withAppSession } from "./pool";
import { wardIdFromCode } from "./ids";

const LEGACY_STATUS_MAP: Record<string, CitizenReportStatus> = {
  PENDING_TRIAGE: "ROUTED",
  INVESTIGATING: "ASSIGNED",
  ACTIONED: "IN_PROGRESS",
  DISMISSED: "REJECTED",
};

const VALID_STATUSES = new Set<CitizenReportStatus>([
  "SUBMITTED",
  "ROUTED",
  "ASSIGNED",
  "IN_PROGRESS",
  "RESOLVED_PENDING_REVIEW",
  "RESOLVED",
  "REJECTED",
  "ESCALATED",
]);

const SELECT = `
  SELECT r.report_id, r.tracking_code, r.reporter_name, r.reporter_phone, r.reporter_email,
         ST_Y(r.location) AS latitude, ST_X(r.location) AS longitude,
         r.ward_id, w.name AS ward_name, w.zone AS ward_zone,
         r.address_landmark, r.hazard_category, r.urgency_level, r.description, r.photo_url,
         r.photo_blob_id, r.location_source, r.location_accuracy_m, r.photo_distance_m, r.location_flag,
         r.status, r.supervisor_notes, r.created_at, r.resolved_at,
         r.routed_at, r.sla_due_at, r.escalation_level, r.escalated_at, r.resolution_summary,
         COALESCE(sup.full_name, sup.username) AS routed_supervisor_name,
         COALESCE(insp.full_name, insp.username) AS routed_inspector_name,
         COALESCE(wo_rev.reviewer_name, res.full_name, res.username) AS reviewed_by_name,
         wo_rev.reviewed_at,
         (SELECT COALESCE(u.full_name, u.username) FROM users u WHERE u.role = 'admin' AND u.is_active = TRUE ORDER BY u.created_at ASC LIMIT 1) AS admin_city_name,
         ROUND((EXTRACT(EPOCH FROM (COALESCE(r.resolved_at, now()) - r.created_at)) / 3600)::numeric, 1)::float AS elapsed_hours
  FROM citizen_reports r
  LEFT JOIN wards w ON w.ward_id = r.ward_id
  LEFT JOIN users sup ON sup.user_id = r.routed_supervisor_id
  LEFT JOIN users insp ON insp.user_id = r.routed_inspector_id
  LEFT JOIN users res ON res.user_id = r.resolved_by_user_id
  LEFT JOIN LATERAL (
    SELECT COALESCE(rev.full_name, rev.username) AS reviewer_name, wo.reviewed_at
    FROM work_orders wo
    LEFT JOIN users rev ON rev.user_id = wo.reviewed_by_user_id
    WHERE wo.citizen_report_id = r.report_id
    ORDER BY wo.created_at DESC
    LIMIT 1
  ) wo_rev ON TRUE`;

type Row = Omit<
  CitizenReport,
  "created_at" | "resolved_at" | "routed_at" | "sla_due_at" | "escalated_at" | "reviewed_at" | "ward_id" | "ward_name" | "ward_zone" | "is_sla_breached"
> & {
  ward_id: number | null;
  ward_name: string | null;
  ward_zone: string | null;
  created_at: Date;
  resolved_at: Date | null;
  routed_at: Date | null;
  sla_due_at: Date | null;
  escalated_at: Date | null;
  reviewed_at: Date | null;
};

const toIso = (d: Date | string | null | undefined) => (d ? new Date(d).toISOString() : null);

const toReport = (r: Row): CitizenReport => {
  const slaDue = toIso(r.sla_due_at);
  const closed = r.status === "RESOLVED" || r.status === "REJECTED";
  const breached =
    !closed &&
    (r.status === "ESCALATED" ||
      (r.escalation_level ?? 0) > 0 ||
      (slaDue ? Date.now() > new Date(slaDue).getTime() : r.elapsed_hours > 24));

  return {
    ...r,
    reporter_phone: r.reporter_phone ?? undefined,
    reporter_email: r.reporter_email ?? undefined,
    photo_url: r.photo_url ?? undefined,
    photo_blob_id: r.photo_blob_id ?? null,
    location_source: r.location_source ?? null,
    location_accuracy_m: r.location_accuracy_m ?? null,
    photo_distance_m: r.photo_distance_m ?? null,
    location_flag: r.location_flag ?? null,
    supervisor_notes: r.supervisor_notes ?? undefined,
    ward_id: r.ward_id ?? 0,
    ward_name: r.ward_name ?? "Outside mapped wards",
    ward_zone: r.ward_zone ?? "",
    created_at: new Date(r.created_at).toISOString(),
    resolved_at: toIso(r.resolved_at),
    routed_at: toIso(r.routed_at),
    sla_due_at: slaDue,
    escalated_at: toIso(r.escalated_at),
    reviewed_at: toIso(r.reviewed_at),
    escalation_level: r.escalation_level ?? 0,
    resolution_summary: r.resolution_summary ?? null,
    routed_supervisor_name: r.routed_supervisor_name ?? null,
    routed_inspector_name: r.routed_inspector_name ?? null,
    reviewed_by_name: r.reviewed_by_name ?? null,
    admin_city_name: r.admin_city_name ?? "Dr. S. Ramanathan",
    is_sla_breached: breached,
  };
};

export async function listReportsPg(
  filters: { ward_id?: string; status?: string; urgency?: string; search?: string },
  actor?: { userId: string; role: string; wardId?: string | null }
) {
  const where: string[] = [];
  const params: unknown[] = [];
  const add = (sql: string, value: unknown) => {
    params.push(value);
    where.push(sql.replace("?", `$${params.length}`));
  };

  if (actor?.role === "supervisor") {
    add("EXISTS (SELECT 1 FROM supervisor_wards sw WHERE sw.user_id = ? AND sw.ward_id = r.ward_id)", actor.userId);
  } else if (actor?.role === "field_inspector") {
    add("r.ward_id = ?", wardIdFromCode(actor.wardId) ?? -1);
  }

  if (filters.ward_id && Number.isFinite(Number(filters.ward_id))) add("r.ward_id = ?", Number(filters.ward_id));
  if (filters.status && filters.status !== "ALL") {
    const mapped = LEGACY_STATUS_MAP[filters.status] ?? filters.status;
    add("r.status = ?", mapped);
  }
  if (filters.urgency && filters.urgency !== "ALL") add("r.urgency_level = ?", filters.urgency);
  if (filters.search?.trim()) {
    add(
      `(r.tracking_code ILIKE ? OR r.address_landmark ILIKE $${params.length + 1} OR r.description ILIKE $${params.length + 1} OR r.reporter_name ILIKE $${params.length + 1})`,
      `%${filters.search.trim()}%`
    );
  }
  const { rows } = await query<Row>(
    `${SELECT} ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
     ORDER BY r.created_at DESC,
              CASE r.urgency_level WHEN 'EMERGENCY' THEN 1 WHEN 'HIGH' THEN 2 WHEN 'MODERATE' THEN 3 ELSE 4 END`,
    params
  );
  return rows.map(toReport);
}

export interface InsertCitizenReportParams {
  tracking_code: string;
  reporter_name: string;
  reporter_phone: string | null;
  reporter_email: string | null;
  longitude: number;
  latitude: number;
  address_landmark: string;
  hazard_category: string;
  urgency_level: string;
  description: string;
  photo_url: string | null;
  photo_blob_id: string | null;
  location_source: "exif" | "device" | "manual";
  location_accuracy_m: number | null;
}

/**
 * Inserts a citizen report and computes photo_distance_m + location_flag in SQL
 * from the linked image_blobs.capture_geom (ST_Distance on geography).
 */
export async function insertReportPg(p: InsertCitizenReportParams): Promise<void> {
  await query(
    `WITH input AS (
       SELECT ST_SetSRID(ST_MakePoint($5::float8, $6::float8), 4326) AS report_geom,
              $12::uuid AS photo_blob_id
     ),
     photo AS (
       SELECT i.photo_blob_id,
              b.capture_geom,
              b.location_source AS photo_location_source,
              CASE
                WHEN i.photo_blob_id IS NOT NULL AND b.capture_geom IS NOT NULL AND b.location_source <> 'none'
                THEN ST_Distance(b.capture_geom::geography, i.report_geom::geography)
                ELSE NULL
              END AS dist_m
       FROM input i
       LEFT JOIN image_blobs b ON b.blob_id = i.photo_blob_id
     )
     INSERT INTO citizen_reports
       (tracking_code, reporter_name, reporter_phone, reporter_email, location,
        address_landmark, hazard_category, urgency_level, description, photo_url, status,
        photo_blob_id, location_source, location_accuracy_m, photo_distance_m, location_flag)
     SELECT
       $1, $2, $3, $4, input.report_geom,
       $7, $8, $9, $10, $11, 'SUBMITTED',
       photo.photo_blob_id,
       $13,
       $14::real,
       photo.dist_m::real,
       CASE
         WHEN photo.photo_blob_id IS NULL THEN NULL
         WHEN photo.capture_geom IS NULL OR photo.photo_location_source = 'none' THEN 'NO_PHOTO_LOCATION'
         WHEN photo.dist_m > 250 THEN 'PHOTO_FAR_FROM_REPORT'
         ELSE NULL
       END
     FROM input, photo`,
    [
      p.tracking_code,
      p.reporter_name,
      p.reporter_phone,
      p.reporter_email,
      p.longitude,
      p.latitude,
      p.address_landmark,
      p.hazard_category,
      p.urgency_level,
      p.description,
      p.photo_url,
      p.photo_blob_id,
      p.location_source,
      p.location_accuracy_m,
    ]
  );
}

export async function lookupReportPg(trackingCode: string): Promise<CitizenReport | null> {
  const { rows } = await query<Row>(`${SELECT} WHERE upper(r.tracking_code) = upper($1)`, [trackingCode.trim()]);
  return rows[0] ? toReport(rows[0]) : null;
}

export class ReportScopeError extends Error {
  constructor(message: string, public status: number) {
    super(message);
  }
}

/** Triage update by report_id (UUID) or tracking code; the audit trigger records the acting user. */
export async function updateReportStatusPg(
  id: string,
  rawStatus: string,
  notes: string | undefined,
  actor: { userId: string; role: string; wardId?: string | null }
): Promise<CitizenReport> {
  const status = (LEGACY_STATUS_MAP[rawStatus] ?? rawStatus) as CitizenReportStatus;
  if (!VALID_STATUSES.has(status)) throw new Error(`Invalid status '${rawStatus}'.`);

  const code = await withAppSession({ userId: actor.userId, role: actor.role, wardId: actor.wardId ?? null }, async (client) => {
    const existing = await client.query<{ report_id: string; ward_id: number | null; in_scope: boolean; escalated: boolean }>(
      `SELECT cr.report_id, cr.ward_id,
              (cr.escalation_level > 0 OR cr.status = 'ESCALATED') AS escalated,
              EXISTS (SELECT 1 FROM supervisor_wards sw WHERE sw.user_id = $2 AND sw.ward_id = cr.ward_id) AS in_scope
         FROM citizen_reports cr
        WHERE cr.report_id::text = $1 OR upper(cr.tracking_code) = upper($1)
        FOR UPDATE`,
      [id, actor.userId]
    );
    if (!existing.rows[0]) throw new ReportScopeError(`Citizen report not found: ${id}`, 404);
    if (actor.role === "supervisor" && !existing.rows[0].in_scope) {
      throw new ReportScopeError("Forbidden: this report is outside your assigned zone wards.", 403);
    }
    // The city admin only steps in once the zone supervisor has missed the SLA.
    if (actor.role === "admin" && !existing.rows[0].escalated) {
      throw new ReportScopeError("This report is with the zone supervisor; the admin can act only after it is escalated.", 403);
    }

    const { rows } = await client.query<{ tracking_code: string }>(
      `UPDATE citizen_reports
          SET status = $2::text,
              supervisor_notes = COALESCE($3, supervisor_notes),
              resolved_at = CASE WHEN $2::text IN ('RESOLVED', 'REJECTED') THEN COALESCE(resolved_at, now()) ELSE NULL END,
              resolved_by_user_id = CASE WHEN $2::text IN ('RESOLVED', 'REJECTED') THEN $4::uuid ELSE resolved_by_user_id END,
              resolution_summary = CASE WHEN $2::text IN ('RESOLVED', 'REJECTED') THEN COALESCE($3, resolution_summary) ELSE resolution_summary END
        WHERE report_id = $1
        RETURNING tracking_code`,
      [existing.rows[0].report_id, status, notes ?? null, actor.userId]
    );
    return rows[0]?.tracking_code ?? null;
  });
  if (!code) throw new Error(`Citizen report not found: ${id}`);
  return (await lookupReportPg(code))!;
}
