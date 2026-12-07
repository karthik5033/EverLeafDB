// Citizen reports served from PostgreSQL (the source of truth when the database is configured).
// Ward, zone and SLA are derived in SQL, so they always match the real ward boundaries.
import type { CitizenReport, CitizenReportStatus } from "@/lib/citizen-reporting";
import { query, withAppSession } from "./pool";

const STATUSES = new Set<CitizenReportStatus>(["PENDING_TRIAGE", "INVESTIGATING", "ACTIONED", "RESOLVED", "DISMISSED"]);

const SELECT = `
  SELECT r.report_id, r.tracking_code, r.reporter_name, r.reporter_phone, r.reporter_email,
         ST_Y(r.location) AS latitude, ST_X(r.location) AS longitude,
         r.ward_id, w.name AS ward_name, w.zone AS ward_zone,
         r.address_landmark, r.hazard_category, r.urgency_level, r.description, r.photo_url,
         r.status, r.supervisor_notes, r.created_at, r.resolved_at,
         ROUND((EXTRACT(EPOCH FROM (COALESCE(r.resolved_at, now()) - r.created_at)) / 3600)::numeric, 1)::float AS elapsed_hours
  FROM citizen_reports r
  LEFT JOIN wards w ON w.ward_id = r.ward_id`;

type Row = Omit<CitizenReport, "created_at" | "resolved_at" | "ward_id" | "ward_name" | "ward_zone" | "is_sla_breached"> & {
  ward_id: number | null; ward_name: string | null; ward_zone: string | null; created_at: Date; resolved_at: Date | null;
};

const toReport = (r: Row): CitizenReport => ({
  ...r,
  reporter_phone: r.reporter_phone ?? undefined,
  reporter_email: r.reporter_email ?? undefined,
  photo_url: r.photo_url ?? undefined,
  supervisor_notes: r.supervisor_notes ?? undefined,
  ward_id: r.ward_id ?? 0,
  ward_name: r.ward_name ?? "Outside mapped wards",
  ward_zone: r.ward_zone ?? "",
  created_at: r.created_at.toISOString(),
  resolved_at: r.resolved_at ? r.resolved_at.toISOString() : null,
  is_sla_breached: r.status === "PENDING_TRIAGE" && r.elapsed_hours > 24,
});

export async function listReportsPg(filters: { ward_id?: string; status?: string; urgency?: string; search?: string }) {
  const where: string[] = [];
  const params: unknown[] = [];
  const add = (sql: string, value: unknown) => { params.push(value); where.push(sql.replace("?", `$${params.length}`)); };
  if (filters.ward_id && Number.isFinite(Number(filters.ward_id))) add("r.ward_id = ?", Number(filters.ward_id));
  if (filters.status && filters.status !== "ALL") add("r.status = ?", filters.status);
  if (filters.urgency && filters.urgency !== "ALL") add("r.urgency_level = ?", filters.urgency);
  if (filters.search?.trim()) {
    add(`(r.tracking_code ILIKE ? OR r.address_landmark ILIKE $${params.length + 1} OR r.description ILIKE $${params.length + 1} OR r.reporter_name ILIKE $${params.length + 1})`,
      `%${filters.search.trim()}%`);
  }
  const { rows } = await query<Row>(
    `${SELECT} ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
     ORDER BY r.created_at DESC,
              CASE r.urgency_level WHEN 'EMERGENCY' THEN 1 WHEN 'HIGH' THEN 2 WHEN 'MODERATE' THEN 3 ELSE 4 END`,
    params
  );
  return rows.map(toReport);
}

export async function lookupReportPg(trackingCode: string): Promise<CitizenReport | null> {
  const { rows } = await query<Row>(`${SELECT} WHERE upper(r.tracking_code) = upper($1)`, [trackingCode.trim()]);
  return rows[0] ? toReport(rows[0]) : null;
}

/** Triage update by report_id (UUID) or tracking code; the audit trigger records the acting user. */
export async function updateReportStatusPg(
  id: string,
  status: string,
  notes: string | undefined,
  actor: { userId: string; role: string; wardId?: string | null }
): Promise<CitizenReport> {
  if (!STATUSES.has(status as CitizenReportStatus)) throw new Error(`Invalid status '${status}'.`);
  const code = await withAppSession({ userId: actor.userId, role: actor.role, wardId: actor.wardId ?? null }, async (client) => {
    const { rows } = await client.query<{ tracking_code: string }>(
      `UPDATE citizen_reports
          SET status = $2,
              supervisor_notes = COALESCE($3, supervisor_notes),
              resolved_at = CASE WHEN $2 IN ('RESOLVED', 'DISMISSED') THEN now() END
        WHERE report_id::text = $1 OR upper(tracking_code) = upper($1)
        RETURNING tracking_code`,
      [id, status, notes ?? null]
    );
    return rows[0]?.tracking_code ?? null;
  });
  if (!code) throw new Error(`Citizen report not found: ${id}`);
  return (await lookupReportPg(code))!;
}
