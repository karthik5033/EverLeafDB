import { NextRequest, NextResponse } from "next/server";
import { requireStaffAuth } from "@/lib/request-auth";
import { isPostgresEnabled, withAppSession } from "@/lib/pg/pool";
import { wardIdFromCode } from "@/lib/pg/ids";

export async function GET(request: NextRequest) {
  const auth = requireStaffAuth(request, ["field_inspector"]);
  if (!auth.ok) return auth.response;

  if (!isPostgresEnabled()) {
    return NextResponse.json({ success: true, data_source: "in_memory", work_orders: [], incoming_reports: [] });
  }

  try {
    const session = { userId: auth.userId, role: auth.role, wardId: auth.wardId };
    const fallbackWardId = wardIdFromCode(auth.wardId);
    const data = await withAppSession(session, async (client) => {
      const wardRes = await client.query<{ assigned_ward_id: number | null }>(
        "SELECT assigned_ward_id FROM users WHERE user_id = $1",
        [auth.userId]
      );
      const wardId = wardRes.rows[0]?.assigned_ward_id ?? fallbackWardId ?? -1;

      const [ordersRes, reportsRes] = await Promise.all([
        client.query(
          `SELECT wo.order_id,
                  wo.tree_id,
                  t.tag_number AS tree_tag,
                  s.common_name AS species_common,
                  t.ward_id,
                  w.name AS ward_name,
                  ST_Y(t.location_geom) AS latitude,
                  ST_X(t.location_geom) AS longitude,
                  wo.priority::text AS priority,
                  wo.status::text AS status,
                  wo.due_date::text AS due_date,
                  (wo.status NOT IN ('COMPLETED', 'CANCELLED') AND CURRENT_DATE > wo.due_date) AS is_overdue,
                  wo.assignment_notes,
                  wo.accepted_at,
                  wo.started_at,
                  wo.closed_at,
                  wo.completion_notes,
                  wo.completion_inspection_id,
                  wo.review_status,
                  wo.review_comment,
                  wo.created_at
           FROM work_orders wo
           JOIN trees t ON t.tree_id = wo.tree_id
           JOIN species s ON s.species_id = t.species_id
           JOIN wards w ON w.ward_id = t.ward_id
           WHERE wo.assigned_to_user_id = $1
           ORDER BY
             CASE wo.status WHEN 'IN_PROGRESS' THEN 1 WHEN 'DISPATCHED' THEN 2 WHEN 'PENDING' THEN 3 WHEN 'COMPLETED' THEN 4 ELSE 5 END,
             wo.due_date ASC`,
          [auth.userId]
        ),
        client.query(
          `SELECT cr.report_id,
                  cr.tracking_code,
                  cr.hazard_category,
                  cr.urgency_level,
                  cr.description,
                  cr.address_landmark,
                  cr.ward_id,
                  w.name AS ward_name,
                  cr.status,
                  cr.sla_due_at,
                  cr.escalation_level,
                  cr.created_at
           FROM citizen_reports cr
           LEFT JOIN wards w ON w.ward_id = cr.ward_id
           WHERE (cr.ward_id = $2 OR cr.routed_inspector_id = $1)
             AND cr.status NOT IN ('RESOLVED', 'REJECTED')
           ORDER BY cr.created_at DESC`,
          [auth.userId, wardId]
        ),
      ]);
      return { work_orders: ordersRes.rows, incoming_reports: reportsRes.rows };
    });

    return NextResponse.json({
      success: true,
      data_source: "postgres",
      work_orders: data.work_orders,
      incoming_reports: data.incoming_reports,
    });
  } catch (error) {
    console.error("[inspector/work-orders GET]", error);
    return NextResponse.json({ success: false, error: "Failed to load inspector work orders." }, { status: 500 });
  }
}
