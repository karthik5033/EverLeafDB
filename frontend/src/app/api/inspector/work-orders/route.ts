import { NextRequest, NextResponse } from "next/server";
import { requireStaffAuth } from "@/lib/request-auth";
import { isPostgresEnabled, withAppSession } from "@/lib/pg/pool";

export async function GET(request: NextRequest) {
  const auth = requireStaffAuth(request, ["field_inspector"]);
  if (!auth.ok) return auth.response;

  if (!isPostgresEnabled()) {
    return NextResponse.json({ success: true, data_source: "in_memory", work_orders: [] });
  }

  try {
    const session = { userId: auth.userId, role: auth.role, wardId: auth.wardId };
    const rows = await withAppSession(session, async (client) => {
      const { rows } = await client.query(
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
      );
      return rows;
    });

    return NextResponse.json({ success: true, data_source: "postgres", work_orders: rows });
  } catch (error) {
    console.error("[inspector/work-orders GET]", error);
    return NextResponse.json({ success: false, error: "Failed to load inspector work orders." }, { status: 500 });
  }
}
