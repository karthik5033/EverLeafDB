import { NextRequest, NextResponse } from "next/server";
import { requireStaffAuth } from "@/lib/request-auth";
import { isPostgresEnabled, query, withAppSession } from "@/lib/pg/pool";
import { SYSTEM_USERS } from "@/lib/auth-rbac";
import { recordAuditTrail } from "@/lib/audit";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(request: NextRequest) {
  const auth = requireStaffAuth(request, ["admin"]);
  if (!auth.ok) return auth.response;

  if (!isPostgresEnabled()) {
    const adminUser = SYSTEM_USERS.find((u) => u.role === "admin") ?? null;
    const staff = SYSTEM_USERS.filter((u) => u.role === "supervisor" || u.role === "field_inspector").map((u) => ({
      user_id: u.user_id,
      username: u.username,
      full_name: u.name,
      email: u.email,
      role: u.role,
      zone: u.zone ?? null,
      assigned_ward_id: u.assigned_ward_id ? Number(u.assigned_ward_id.replace(/\D/g, "")) || null : null,
      assigned_ward_name: u.assigned_ward_name,
      assigned_wards: [] as { ward_id: number; ward_number: string; name: string; zone?: string | null }[],
      open_work_orders: 0,
      overdue_work_orders: 0,
    }));
    return NextResponse.json({
      success: true,
      data_source: "in_memory",
      admin: adminUser ? { user_id: adminUser.user_id, username: adminUser.username, full_name: adminUser.name, email: adminUser.email } : null,
      staff,
      wards: [],
      rollup: [],
      escalated_reports: [],
    });
  }

  try {
    const [adminRes, staffRes, wardsRes, supWardsRes, rollupRes, escalatedRes] = await Promise.all([
      query<{ user_id: string; username: string; full_name: string; email: string }>(
        `SELECT user_id, username, COALESCE(full_name, username) AS full_name, email
         FROM users WHERE role = 'admin' AND is_active = TRUE ORDER BY created_at ASC LIMIT 1`
      ),
      query<{
        user_id: string;
        username: string;
        full_name: string;
        email: string;
        role: string;
        zone: string | null;
        assigned_ward_id: number | null;
        assigned_ward_name: string | null;
        open_work_orders: number;
        overdue_work_orders: number;
      }>(`
        SELECT u.user_id,
               u.username,
               COALESCE(u.full_name, u.username) AS full_name,
               u.email,
               u.role::text AS role,
               u.zone,
               u.assigned_ward_id,
               w.name AS assigned_ward_name,
               COUNT(wo.order_id) FILTER (WHERE wo.status NOT IN ('COMPLETED', 'CANCELLED'))::int AS open_work_orders,
               COUNT(wo.order_id) FILTER (WHERE wo.status NOT IN ('COMPLETED', 'CANCELLED') AND CURRENT_DATE > wo.due_date)::int AS overdue_work_orders
        FROM users u
        LEFT JOIN wards w ON w.ward_id = u.assigned_ward_id
        LEFT JOIN work_orders wo ON wo.assigned_to_user_id = u.user_id
        WHERE u.role IN ('supervisor', 'field_inspector') AND u.is_active = TRUE
        GROUP BY u.user_id, u.username, u.full_name, u.email, u.role, u.zone, u.assigned_ward_id, w.name
        ORDER BY u.role, u.zone NULLS LAST, u.assigned_ward_id NULLS LAST, u.username
      `),
      query<{ ward_id: number; ward_number: string; name: string; zone: string | null }>(
        "SELECT ward_id, ward_number, name, zone FROM wards ORDER BY zone NULLS LAST, ward_id"
      ),
      query<{ user_id: string; ward_id: number; ward_number: string; name: string; zone: string | null }>(
        `SELECT sw.user_id, w.ward_id, w.ward_number, w.name, w.zone
         FROM supervisor_wards sw
         JOIN wards w ON w.ward_id = sw.ward_id
         ORDER BY w.ward_id`
      ),
      query<{
        rollup_level: string;
        ward_id: number | null;
        ward_number: string | null;
        ward_name: string | null;
        zone: string;
        total_reports: number;
        open_count: number;
        resolved_count: number;
        escalated_count: number;
        avg_resolution_hours: number | null;
        sla_breach_count: number;
      }>("SELECT * FROM vw_resolution_rollup ORDER BY rollup_level, zone, ward_id NULLS FIRST"),
      query<{
        report_id: string;
        tracking_code: string;
        ward_id: number | null;
        ward_name: string | null;
        ward_zone: string | null;
        hazard_category: string;
        urgency_level: string;
        description: string;
        status: string;
        sla_due_at: string | null;
        escalated_at: string | null;
        routed_supervisor_id: string | null;
        supervisor_name: string | null;
        routed_inspector_id: string | null;
        inspector_name: string | null;
      }>(`
        SELECT cr.report_id, cr.tracking_code, cr.ward_id, w.name AS ward_name, w.zone AS ward_zone,
               cr.hazard_category, cr.urgency_level, cr.description, cr.status,
               cr.sla_due_at, cr.escalated_at,
               cr.routed_supervisor_id, COALESCE(sup.full_name, sup.username) AS supervisor_name,
               cr.routed_inspector_id, COALESCE(insp.full_name, insp.username) AS inspector_name
        FROM citizen_reports cr
        LEFT JOIN wards w ON w.ward_id = cr.ward_id
        LEFT JOIN users sup ON sup.user_id = cr.routed_supervisor_id
        LEFT JOIN users insp ON insp.user_id = cr.routed_inspector_id
        WHERE (cr.escalation_level > 0 OR cr.status = 'ESCALATED')
          AND cr.status NOT IN ('RESOLVED', 'REJECTED')
        ORDER BY cr.escalated_at DESC NULLS LAST, cr.created_at ASC
      `),
    ]);

    const wardsBySup = new Map<string, { ward_id: number; ward_number: string; name: string; zone: string | null }[]>();
    for (const row of supWardsRes.rows) {
      const list = wardsBySup.get(row.user_id) ?? [];
      list.push({ ward_id: row.ward_id, ward_number: row.ward_number, name: row.name, zone: row.zone });
      wardsBySup.set(row.user_id, list);
    }

    const staff = staffRes.rows.map((u) => ({
      ...u,
      assigned_wards: wardsBySup.get(u.user_id) ?? [],
    }));

    return NextResponse.json({
      success: true,
      data_source: "postgres",
      admin: adminRes.rows[0] ?? null,
      staff,
      wards: wardsRes.rows,
      rollup: rollupRes.rows,
      escalated_reports: escalatedRes.rows,
    });
  } catch (error) {
    console.error("[admin/staff GET]", error);
    return NextResponse.json({ success: false, error: "Failed to load staff assignments." }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest) {
  const auth = requireStaffAuth(request, ["admin"]);
  if (!auth.ok) return auth.response;

  const body = await request.json().catch(() => ({}));

  if (body.action === "reassign_report") {
    const reportId = typeof body.report_id === "string" ? body.report_id.trim() : "";
    const assignedToUserId = typeof body.assigned_to_user_id === "string" ? body.assigned_to_user_id.trim() : "";
    const notes = typeof body.notes === "string" ? body.notes.trim() : null;
    if (!UUID_RE.test(reportId) || !UUID_RE.test(assignedToUserId)) {
      return NextResponse.json({ success: false, error: "Valid report_id and assigned_to_user_id are required." }, { status: 400 });
    }
    if (!isPostgresEnabled()) {
      recordAuditTrail({
        user_id: auth.userId,
        action: "UPDATE",
        table_name: "citizen_reports",
        record_id: reportId,
        new_values: { routed_inspector_id: assignedToUserId, status: "ASSIGNED" },
      });
      return NextResponse.json({ success: true, data_source: "in_memory" });
    }

    try {
      const session = { userId: auth.userId, role: auth.role, wardId: auth.wardId };
      const res = await withAppSession(session, async (client) => {
        const inspRes = await client.query<{ role: string; assigned_ward_id: number | null }>(
          "SELECT role::text, assigned_ward_id FROM users WHERE user_id = $1 AND is_active = TRUE",
          [assignedToUserId]
        );
        if (!inspRes.rows[0] || inspRes.rows[0].role !== "field_inspector") {
          return { error: "Target user must be an active field_inspector.", status: 400 as const };
        }

        const repRes = await client.query<{ report_id: string; ward_id: number | null; urgency_level: string; description: string }>(
          "SELECT report_id, ward_id, urgency_level, description FROM citizen_reports WHERE report_id = $1 AND (escalation_level > 0 OR status = 'ESCALATED') FOR UPDATE",
          [reportId]
        );
        if (!repRes.rows[0]) return { error: "Escalated report not found.", status: 404 as const };
        const rep = repRes.rows[0];

        const openWo = await client.query<{ order_id: string }>(
          "SELECT order_id FROM work_orders WHERE citizen_report_id = $1 AND status NOT IN ('COMPLETED', 'CANCELLED') ORDER BY created_at DESC LIMIT 1",
          [reportId]
        );

        if (openWo.rows[0]) {
          await client.query(
            `UPDATE work_orders
             SET assigned_to_user_id = $2,
                 assigned_by_user_id = $3,
                 assignment_notes = COALESCE($4, assignment_notes),
                 status = CASE WHEN status = 'PENDING' THEN 'DISPATCHED' ELSE status END
             WHERE order_id = $1`,
            [openWo.rows[0].order_id, assignedToUserId, auth.userId, notes]
          );
        } else {
          const targetWardId = rep.ward_id ?? inspRes.rows[0].assigned_ward_id;
          const treeRes = await client.query<{ tree_id: string }>(
            `SELECT tree_id FROM trees
             WHERE ($1::int IS NULL OR ward_id = $1)
             ORDER BY tag_number LIMIT 1`,
            [targetWardId]
          );
          const fallbackTree = treeRes.rows[0] ?? (await client.query<{ tree_id: string }>("SELECT tree_id FROM trees LIMIT 1")).rows[0];
          if (!fallbackTree) {
            return { error: "No tree available in ward to attach work order.", status: 400 as const };
          }
          const woPriority = rep.urgency_level === "EMERGENCY" ? "EMERGENCY" : rep.urgency_level === "HIGH" ? "HIGH" : "MEDIUM";
          await client.query(
            `INSERT INTO work_orders (
               tree_id, assigned_to_user_id, assigned_by_user_id, priority, status, due_date, assignment_notes, citizen_report_id
             ) VALUES ($1, $2, $3, $4::work_order_priority, 'DISPATCHED', CURRENT_DATE + 2, $5, $6)`,
            [fallbackTree.tree_id, assignedToUserId, auth.userId, woPriority, notes || rep.description, reportId]
          );
        }

        await client.query(
          `UPDATE citizen_reports
           SET routed_inspector_id = $2,
               status = 'ASSIGNED',
               escalation_level = 0,
               escalated_at = NULL,
               supervisor_notes = COALESCE($3, supervisor_notes)
           WHERE report_id = $1`,
          [reportId, assignedToUserId, notes]
        );

        return { ok: true as const };
      });
      if ("error" in res) {
        return NextResponse.json({ success: false, error: res.error }, { status: res.status });
      }
      return NextResponse.json({ success: true, data_source: "postgres" });
    } catch (error) {
      console.error("[admin/staff PATCH reassign_report]", error);
      return NextResponse.json({ success: false, error: "Failed to reassign report." }, { status: 500 });
    }
  }

  if (body.action === "close_report") {
    const reportId = typeof body.report_id === "string" ? body.report_id.trim() : "";
    const status = body.status === "REJECTED" ? "REJECTED" : "RESOLVED";
    const summary = typeof body.resolution_summary === "string" ? body.resolution_summary.trim() : "";
    if (!UUID_RE.test(reportId)) {
      return NextResponse.json({ success: false, error: "Valid report_id is required." }, { status: 400 });
    }
    if (!isPostgresEnabled()) {
      recordAuditTrail({
        user_id: auth.userId,
        action: "UPDATE",
        table_name: "citizen_reports",
        record_id: reportId,
        new_values: { status, resolution_summary: summary || "Closed by City Admin" },
      });
      return NextResponse.json({ success: true, data_source: "in_memory" });
    }

    try {
      const session = { userId: auth.userId, role: auth.role, wardId: auth.wardId };
      const res = await withAppSession(session, async (client) => {
        const repRes = await client.query<{ report_id: string }>(
          "SELECT report_id FROM citizen_reports WHERE report_id = $1 AND (escalation_level > 0 OR status = 'ESCALATED') FOR UPDATE",
          [reportId]
        );
        if (!repRes.rows[0]) return { error: "Escalated report not found.", status: 404 as const };

        const finalSummary = summary || (status === "REJECTED" ? "Closed as rejected by City Admin." : "Closed and resolved by City Admin.");
        await client.query(
          `UPDATE citizen_reports
           SET status = $2,
               resolved_at = CURRENT_TIMESTAMP,
               resolved_by_user_id = $3,
               resolution_summary = $4,
               supervisor_notes = COALESCE($4, supervisor_notes)
           WHERE report_id = $1`,
          [reportId, status, auth.userId, finalSummary]
        );

        await client.query(
          `UPDATE work_orders
           SET status = $2::work_order_status,
               review_status = CASE WHEN $2 = 'COMPLETED' THEN 'APPROVED' ELSE review_status END,
               reviewed_by_user_id = CASE WHEN $2 = 'COMPLETED' THEN $3 ELSE reviewed_by_user_id END,
               reviewed_at = CASE WHEN $2 = 'COMPLETED' THEN CURRENT_TIMESTAMP ELSE reviewed_at END,
               closed_at = COALESCE(closed_at, CURRENT_TIMESTAMP),
               completion_notes = COALESCE(completion_notes, $4)
           WHERE citizen_report_id = $1
             AND status NOT IN ('COMPLETED', 'CANCELLED')`,
          [reportId, status === "RESOLVED" ? "COMPLETED" : "CANCELLED", auth.userId, finalSummary]
        );

        return { ok: true as const };
      });
      if ("error" in res) {
        return NextResponse.json({ success: false, error: res.error }, { status: res.status });
      }
      return NextResponse.json({ success: true, data_source: "postgres" });
    } catch (error) {
      console.error("[admin/staff PATCH close_report]", error);
      return NextResponse.json({ success: false, error: "Failed to close escalated report." }, { status: 500 });
    }
  }

  const userId = typeof body.user_id === "string" ? body.user_id.trim() : "";
  const wardIds: number[] = Array.isArray(body.ward_ids)
    ? Array.from(new Set(body.ward_ids.map((n: unknown) => Number(n)).filter((n: number) => Number.isInteger(n) && n > 0)))
    : [];

  if (!UUID_RE.test(userId)) {
    return NextResponse.json({ success: false, error: "Valid supervisor user_id is required." }, { status: 400 });
  }

  if (!isPostgresEnabled()) {
    recordAuditTrail({
      user_id: auth.userId,
      action: "UPDATE",
      table_name: "supervisor_wards",
      record_id: userId,
      new_values: { ward_ids: wardIds },
    });
    return NextResponse.json({ success: true, data_source: "in_memory", user_id: userId, ward_ids: wardIds });
  }

  try {
    const session = { userId: auth.userId, role: auth.role, wardId: auth.wardId };
    const result = await withAppSession(session, async (client) => {
      const userRes = await client.query<{ role: string }>(
        "SELECT role::text FROM users WHERE user_id = $1 AND is_active = TRUE",
        [userId]
      );
      if (!userRes.rows[0] || userRes.rows[0].role !== "supervisor") {
        return { error: "Target user must be an active supervisor.", status: 400 as const };
      }

      const prevRes = await client.query<{ ward_id: number }>(
        "SELECT ward_id FROM supervisor_wards WHERE user_id = $1 ORDER BY ward_id",
        [userId]
      );
      const oldWards = prevRes.rows.map((r) => r.ward_id);

      await client.query("DELETE FROM supervisor_wards WHERE user_id = $1", [userId]);
      if (wardIds.length > 0) {
        await client.query(
          "INSERT INTO supervisor_wards (user_id, ward_id) SELECT $1, UNNEST($2::int[]) ON CONFLICT DO NOTHING",
          [userId, wardIds]
        );
      }
      await client.query("UPDATE users SET assigned_ward_id = $2 WHERE user_id = $1", [
        userId,
        wardIds[0] ?? null,
      ]);

      await client.query(
        `INSERT INTO audit_log (user_id, action, table_name, record_id, old_values, new_values)
         VALUES ($1, 'UPDATE', 'supervisor_wards', $2, $3::jsonb, $4::jsonb)`,
        [auth.userId, userId, JSON.stringify({ ward_ids: oldWards }), JSON.stringify({ ward_ids: wardIds })]
      );

      return { ok: true as const };
    });

    if ("error" in result) {
      return NextResponse.json({ success: false, error: result.error }, { status: result.status });
    }

    return NextResponse.json({ success: true, data_source: "postgres", user_id: userId, ward_ids: wardIds });
  } catch (error) {
    console.error("[admin/staff PATCH]", error);
    return NextResponse.json({ success: false, error: "Failed to update supervisor wards." }, { status: 500 });
  }
}
