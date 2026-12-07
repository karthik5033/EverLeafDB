import { NextRequest, NextResponse } from "next/server";
import { requireStaffAuth } from "@/lib/request-auth";
import { isPostgresEnabled, query, withAppSession } from "@/lib/pg/pool";
import { recordAuditTrail } from "@/lib/audit";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PRIORITIES = new Set(["LOW", "STANDARD", "MEDIUM", "HIGH", "EMERGENCY"]);

async function getSupervisorWardIds(userId: string, role: string): Promise<number[]> {
  if (role === "admin") {
    const { rows } = await query<{ ward_id: number }>("SELECT ward_id FROM wards ORDER BY ward_id");
    return rows.map((r) => r.ward_id);
  }
  const sw = await query<{ ward_id: number }>(
    "SELECT ward_id FROM supervisor_wards WHERE user_id = $1 ORDER BY ward_id",
    [userId]
  );
  if (sw.rows.length > 0) return sw.rows.map((r) => r.ward_id);
  const u = await query<{ assigned_ward_id: number | null }>(
    "SELECT assigned_ward_id FROM users WHERE user_id = $1",
    [userId]
  );
  if (u.rows[0]?.assigned_ward_id) return [u.rows[0].assigned_ward_id];
  return [];
}

export async function GET(request: NextRequest) {
  const auth = requireStaffAuth(request, ["supervisor", "admin"]);
  if (!auth.ok) return auth.response;

  if (!isPostgresEnabled()) {
    return NextResponse.json({
      success: true,
      data_source: "in_memory",
      wards: [],
      counts: {
        open_reports: 0,
        pending_triage: 0,
        overdue_inspections: 0,
        pending_review_orders: 0,
        escalations_overdue: 0,
        resolved_reports: 0,
      },
      citizen_reports: [],
      triaged_alerts: [],
      inspectors: [],
      review_orders: [],
      active_orders: [],
      ward_trees: [],
      escalated_reports: [],
      overdue_orders: [],
      resolved_reports: [],
    });
  }

  try {
    const wardIds = await getSupervisorWardIds(auth.userId, auth.role);
    const hasWards = wardIds.length > 0;
    const wardFilter = hasWards ? wardIds : [-1];

    const [
      wardsRes,
      reportsRes,
      alertsRes,
      overdueRes,
      inspectorsRes,
      reviewRes,
      activeOrdersRes,
      wardTreesRes,
      escalatedReportsRes,
      overdueOrdersRes,
      resolvedReportsRes,
    ] = await Promise.all([
      query<{ ward_id: number; ward_number: string; name: string }>(
        "SELECT ward_id, ward_number, name FROM wards WHERE ward_id = ANY($1::int[]) ORDER BY ward_id",
        [wardFilter]
      ),
      query<{
        report_id: string;
        tracking_code: string;
        hazard_category: string;
        urgency_level: string;
        description: string;
        address_landmark: string | null;
        ward_id: number | null;
        ward_name: string | null;
        status: string;
        routed_inspector_id: string | null;
        sla_due_at: string | null;
        escalation_level: number;
        created_at: string;
        nearest_tree_id: string | null;
        nearest_tree_tag: string | null;
      }>(
        `SELECT cr.report_id, cr.tracking_code, cr.hazard_category, cr.urgency_level, cr.description,
                cr.address_landmark, cr.ward_id, w.name AS ward_name, cr.status,
                cr.routed_inspector_id, cr.sla_due_at, cr.escalation_level, cr.created_at,
                nt.tree_id AS nearest_tree_id, nt.tag_number AS nearest_tree_tag
         FROM citizen_reports cr
         LEFT JOIN wards w ON w.ward_id = cr.ward_id
         LEFT JOIN LATERAL (
           SELECT t.tree_id, t.tag_number
           FROM trees t
           WHERE t.ward_id = cr.ward_id
           ORDER BY t.location_geom <-> cr.location
           LIMIT 1
         ) nt ON true
         WHERE cr.status IN ('SUBMITTED', 'ROUTED', 'PENDING_TRIAGE', 'INVESTIGATING')
           AND cr.ward_id = ANY($1::int[])
         ORDER BY cr.created_at DESC`,
        [wardFilter]
      ),
      query<{
        alert_id: string;
        tree_id: string;
        tree_tag: string;
        ward_id: number;
        ward_name: string;
        reason: string;
        similarity_score: number;
        severity: string;
        status: string;
        created_at: string;
      }>(
        `SELECT a.alert_id, a.tree_id, t.tag_number AS tree_tag, t.ward_id, w.name AS ward_name,
                a.reason, a.similarity_score, a.severity::text AS severity, a.status::text AS status, a.created_at
         FROM alerts a
         JOIN trees t ON t.tree_id = a.tree_id
         JOIN wards w ON w.ward_id = t.ward_id
         WHERE a.status IN ('PENDING', 'REVIEWED')
           AND t.ward_id = ANY($1::int[])
         ORDER BY a.created_at DESC
         LIMIT 50`,
        [wardFilter]
      ),
      query<{ n: number }>(
        `SELECT COUNT(*)::int AS n
         FROM trees t
         WHERE t.ward_id = ANY($1::int[])
           AND (t.last_inspected_at IS NULL OR t.last_inspected_at < CURRENT_TIMESTAMP - INTERVAL '180 days')`,
        [wardFilter]
      ),
      query<{
        user_id: string;
        username: string;
        full_name: string;
        email: string;
        assigned_ward_id: number | null;
        ward_name: string | null;
      }>(
        `SELECT u.user_id, u.username, COALESCE(u.full_name, u.username) AS full_name, u.email, u.assigned_ward_id, w.name AS ward_name
         FROM users u
         LEFT JOIN wards w ON w.ward_id = u.assigned_ward_id
         WHERE u.role = 'field_inspector' AND u.is_active = TRUE
         ORDER BY u.assigned_ward_id NULLS LAST, u.username`
      ),
      query<{
        order_id: string;
        tree_id: string;
        tree_tag: string;
        ward_id: number;
        ward_name: string;
        priority: string;
        status: string;
        due_date: string;
        assigned_to_user_id: string;
        inspector_username: string;
        completion_notes: string | null;
        completion_inspection_id: string | null;
        review_status: string;
        review_comment: string | null;
        closed_at: string | null;
      }>(
        `SELECT wo.order_id, wo.tree_id, t.tag_number AS tree_tag, t.ward_id, w.name AS ward_name,
                wo.priority::text AS priority, wo.status::text AS status, wo.due_date::text AS due_date,
                wo.assigned_to_user_id, COALESCE(u.full_name, u.username) AS inspector_username,
                wo.completion_notes, wo.completion_inspection_id, wo.review_status, wo.review_comment, wo.closed_at
         FROM work_orders wo
         JOIN trees t ON t.tree_id = wo.tree_id
         JOIN wards w ON w.ward_id = t.ward_id
         JOIN users u ON u.user_id = wo.assigned_to_user_id
         WHERE t.ward_id = ANY($1::int[])
           AND wo.status = 'COMPLETED'
           AND wo.review_status = 'PENDING_REVIEW'
         ORDER BY wo.closed_at DESC NULLS LAST`,
        [wardFilter]
      ),
      query<{
        order_id: string;
        tree_id: string;
        tree_tag: string;
        ward_id: number;
        ward_name: string;
        priority: string;
        status: string;
        due_date: string;
        assigned_to_user_id: string;
        inspector_username: string;
        assignment_notes: string | null;
        review_status: string;
      }>(
        `SELECT wo.order_id, wo.tree_id, t.tag_number AS tree_tag, t.ward_id, w.name AS ward_name,
                wo.priority::text AS priority, wo.status::text AS status, wo.due_date::text AS due_date,
                wo.assigned_to_user_id, COALESCE(u.full_name, u.username) AS inspector_username,
                wo.assignment_notes, wo.review_status
         FROM work_orders wo
         JOIN trees t ON t.tree_id = wo.tree_id
         JOIN wards w ON w.ward_id = t.ward_id
         JOIN users u ON u.user_id = wo.assigned_to_user_id
         WHERE t.ward_id = ANY($1::int[])
           AND wo.status IN ('PENDING', 'DISPATCHED', 'IN_PROGRESS')
         ORDER BY wo.due_date ASC`,
        [wardFilter]
      ),
      query<{ tree_id: string; tag_number: string; ward_id: number }>(
        "SELECT tree_id, tag_number, ward_id FROM trees WHERE ward_id = ANY($1::int[]) ORDER BY tag_number LIMIT 200",
        [wardFilter]
      ),
      query<{
        report_id: string;
        tracking_code: string;
        hazard_category: string;
        urgency_level: string;
        description: string;
        address_landmark: string | null;
        ward_id: number | null;
        ward_name: string | null;
        status: string;
        routed_inspector_id: string | null;
        sla_due_at: string | null;
        escalation_level: number;
        escalated_at: string | null;
        created_at: string;
        nearest_tree_id: string | null;
        nearest_tree_tag: string | null;
      }>(
        `SELECT cr.report_id, cr.tracking_code, cr.hazard_category, cr.urgency_level, cr.description,
                cr.address_landmark, cr.ward_id, w.name AS ward_name, cr.status,
                cr.routed_inspector_id, cr.sla_due_at, cr.escalation_level, cr.escalated_at, cr.created_at,
                nt.tree_id AS nearest_tree_id, nt.tag_number AS nearest_tree_tag
         FROM citizen_reports cr
         LEFT JOIN wards w ON w.ward_id = cr.ward_id
         LEFT JOIN LATERAL (
           SELECT t.tree_id, t.tag_number
           FROM trees t
           WHERE t.ward_id = cr.ward_id
           ORDER BY t.location_geom <-> cr.location
           LIMIT 1
         ) nt ON true
         WHERE cr.ward_id = ANY($1::int[])
           AND cr.status NOT IN ('RESOLVED', 'REJECTED')
           AND (
             cr.escalation_level > 0
             OR cr.status = 'ESCALATED'
             OR (cr.sla_due_at IS NOT NULL AND CURRENT_TIMESTAMP > cr.sla_due_at)
           )
         ORDER BY cr.sla_due_at ASC NULLS LAST, cr.created_at ASC`,
        [wardFilter]
      ),
      query<{
        order_id: string;
        tree_id: string;
        tree_tag: string;
        ward_id: number;
        ward_name: string;
        priority: string;
        status: string;
        due_date: string;
        overdue_flagged_at: string | null;
        assigned_to_user_id: string;
        inspector_username: string;
        assignment_notes: string | null;
      }>(
        `SELECT wo.order_id, wo.tree_id, t.tag_number AS tree_tag, t.ward_id, w.name AS ward_name,
                wo.priority::text AS priority, wo.status::text AS status, wo.due_date::text AS due_date,
                wo.overdue_flagged_at, wo.assigned_to_user_id,
                COALESCE(u.full_name, u.username) AS inspector_username, wo.assignment_notes
         FROM work_orders wo
         JOIN trees t ON t.tree_id = wo.tree_id
         JOIN wards w ON w.ward_id = t.ward_id
         JOIN users u ON u.user_id = wo.assigned_to_user_id
         WHERE t.ward_id = ANY($1::int[])
           AND wo.status NOT IN ('COMPLETED', 'CANCELLED')
           AND (CURRENT_DATE > wo.due_date OR wo.overdue_flagged_at IS NOT NULL)
         ORDER BY wo.due_date ASC`,
        [wardFilter]
      ),
      query<{
        report_id: string;
        tracking_code: string;
        ward_id: number | null;
        ward_name: string | null;
        hazard_category: string;
        urgency_level: string;
        resolved_at: string | null;
        resolved_by_name: string | null;
        resolution_summary: string | null;
      }>(
        `SELECT cr.report_id, cr.tracking_code, cr.ward_id, w.name AS ward_name,
                cr.hazard_category, cr.urgency_level, cr.resolved_at,
                COALESCE(ru.full_name, ru.username) AS resolved_by_name,
                cr.resolution_summary
         FROM citizen_reports cr
         LEFT JOIN wards w ON w.ward_id = cr.ward_id
         LEFT JOIN users ru ON ru.user_id = cr.resolved_by_user_id
         WHERE cr.ward_id = ANY($1::int[])
           AND cr.status = 'RESOLVED'
         ORDER BY cr.resolved_at DESC NULLS LAST
         LIMIT 50`,
        [wardFilter]
      ),
    ]);

    return NextResponse.json({
      success: true,
      data_source: "postgres",
      wards: wardsRes.rows,
      counts: {
        open_reports: reportsRes.rows.length,
        pending_triage: alertsRes.rows.length,
        overdue_inspections: overdueRes.rows[0]?.n ?? 0,
        pending_review_orders: reviewRes.rows.length,
        escalations_overdue: escalatedReportsRes.rows.length + overdueOrdersRes.rows.length,
        resolved_reports: resolvedReportsRes.rows.length,
      },
      citizen_reports: reportsRes.rows,
      triaged_alerts: alertsRes.rows,
      inspectors: inspectorsRes.rows,
      review_orders: reviewRes.rows,
      active_orders: activeOrdersRes.rows,
      ward_trees: wardTreesRes.rows,
      escalated_reports: escalatedReportsRes.rows,
      overdue_orders: overdueOrdersRes.rows,
      resolved_reports: resolvedReportsRes.rows,
    });
  } catch (error) {
    console.error("[supervisor/dashboard GET]", error);
    return NextResponse.json({ success: false, error: "Failed to load supervisor dashboard." }, { status: 500 });
  }
}

class OutOfWardError extends Error {}

export async function POST(request: NextRequest) {
  const auth = requireStaffAuth(request, ["supervisor", "admin"]);
  if (!auth.ok) return auth.response;

  const body = await request.json().catch(() => ({}));
  const sourceType = body.source_type === "citizen_report" || body.source_type === "alert" ? body.source_type : null;
  const sourceId = typeof body.source_id === "string" ? body.source_id.trim() : "";
  const treeId = typeof body.tree_id === "string" ? body.tree_id.trim() : "";
  const assignedToUserId = typeof body.assigned_to_user_id === "string" ? body.assigned_to_user_id.trim() : "";
  const priority = typeof body.priority === "string" ? body.priority.toUpperCase() : "HIGH";
  const dueDate = typeof body.due_date === "string" && body.due_date ? body.due_date : "";
  const notes = typeof body.notes === "string" ? body.notes.trim() : null;

  if (!sourceType || !UUID_RE.test(sourceId)) {
    return NextResponse.json({ success: false, error: "Valid source_type and source_id are required." }, { status: 400 });
  }
  if (!UUID_RE.test(assignedToUserId)) {
    return NextResponse.json({ success: false, error: "Valid assigned_to_user_id is required." }, { status: 400 });
  }
  if (!PRIORITIES.has(priority)) {
    return NextResponse.json({ success: false, error: "Invalid priority." }, { status: 400 });
  }
  if (!dueDate) {
    return NextResponse.json({ success: false, error: "due_date is required." }, { status: 400 });
  }

  if (!isPostgresEnabled()) {
    recordAuditTrail({
      user_id: auth.userId,
      action: "INSERT",
      table_name: "work_orders",
      record_id: sourceId,
      new_values: { assigned_to_user_id: assignedToUserId, priority, due_date: dueDate, notes },
    });
    return NextResponse.json({ success: true, data_source: "in_memory" });
  }

  try {
    const session = { userId: auth.userId, role: auth.role, wardId: auth.wardId };
    const created = await withAppSession(session, async (client) => {
      const insp = await client.query<{ role: string }>(
        "SELECT role::text FROM users WHERE user_id = $1 AND is_active = TRUE",
        [assignedToUserId]
      );
      if (!insp.rows[0] || insp.rows[0].role !== "field_inspector") {
        return { error: "Assigned user must be an active field_inspector.", status: 400 as const };
      }

      let resolvedTreeId = UUID_RE.test(treeId) ? treeId : null;
      let citizenReportId: string | null = null;

      if (sourceType === "citizen_report") {
        const rep = await client.query<{ report_id: string; ward_id: number | null; status: string }>(
          "SELECT report_id, ward_id, status FROM citizen_reports WHERE report_id = $1 FOR UPDATE",
          [sourceId]
        );
        if (!rep.rows[0]) return { error: "Citizen report not found.", status: 404 as const };
        citizenReportId = rep.rows[0].report_id;

        if (!resolvedTreeId && rep.rows[0].ward_id) {
          const tRes = await client.query<{ tree_id: string }>(
            "SELECT tree_id FROM trees WHERE ward_id = $1 LIMIT 1",
            [rep.rows[0].ward_id]
          );
          resolvedTreeId = tRes.rows[0]?.tree_id ?? null;
        }
        if (!resolvedTreeId) {
          return { error: "Select a tree in the report's ward to attach the work order.", status: 400 as const };
        }

        await client.query(
          `UPDATE citizen_reports
           SET status = 'ASSIGNED',
               routed_inspector_id = $2,
               routed_supervisor_id = COALESCE(routed_supervisor_id, $3),
               supervisor_notes = COALESCE($4, supervisor_notes)
           WHERE report_id = $1`,
          [sourceId, assignedToUserId, auth.userId, notes]
        );
      } else {
        const al = await client.query<{ alert_id: string; tree_id: string }>(
          "SELECT alert_id, tree_id FROM alerts WHERE alert_id = $1 FOR UPDATE",
          [sourceId]
        );
        if (!al.rows[0]) return { error: "Alert not found.", status: 404 as const };
        resolvedTreeId = al.rows[0].tree_id;
        await client.query("UPDATE alerts SET status = 'ACTIONED' WHERE alert_id = $1", [sourceId]);
      }

      if (auth.role === "supervisor") {
        const scope = await client.query<{ ok: boolean }>(
          `SELECT EXISTS (SELECT 1 FROM trees t JOIN supervisor_wards sw ON sw.ward_id = t.ward_id
                           WHERE t.tree_id = $1 AND sw.user_id = $2) AS ok`,
          [resolvedTreeId, auth.userId]
        );
        // Throw (not return) so the report/alert status updates above roll back.
        if (!scope.rows[0]?.ok) throw new OutOfWardError();
      }

      const woRes = await client.query<{ order_id: string }>(
        `INSERT INTO work_orders (
           tree_id, assigned_to_user_id, assigned_by_user_id, priority, status, due_date, assignment_notes, citizen_report_id
         ) VALUES ($1, $2, $3, $4::work_order_priority, 'DISPATCHED', $5::date, $6, $7)
         RETURNING order_id`,
        [resolvedTreeId, assignedToUserId, auth.userId, priority, dueDate, notes, citizenReportId]
      );

      const orderId = woRes.rows[0].order_id;
      await client.query(
        `INSERT INTO audit_log (user_id, action, table_name, record_id, new_values)
         VALUES ($1, 'INSERT', 'work_orders', $2, $3::jsonb)`,
        [
          auth.userId,
          orderId,
          JSON.stringify({
            source_type: sourceType,
            source_id: sourceId,
            tree_id: resolvedTreeId,
            assigned_to_user_id: assignedToUserId,
            priority,
            due_date: dueDate,
            assignment_notes: notes,
          }),
        ]
      );

      return { order_id: orderId };
    });

    if ("error" in created) {
      return NextResponse.json({ success: false, error: created.error }, { status: created.status });
    }
    return NextResponse.json({ success: true, data_source: "postgres", order_id: created.order_id }, { status: 201 });
  } catch (error) {
    if (error instanceof OutOfWardError) {
      return NextResponse.json({ success: false, error: "This tree is outside your assigned wards." }, { status: 403 });
    }
    console.error("[supervisor/dashboard POST]", error);
    return NextResponse.json({ success: false, error: "Failed to assign work order." }, { status: 500 });
  }
}
