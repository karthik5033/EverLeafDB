// Work order Kanban backed by PostgreSQL (vw_work_orders_kanban + work_orders, fn_transition_work_order_status).
// Shapes match src/lib/work-order-engine.ts so the work-orders page works unchanged.
import { scopedQuery, withAppSession, type AppSessionContext } from "./pool";
import type { WorkOrder } from "../db";
import {
  MUNICIPAL_CREWS,
  type KanbanBoardData,
  type KanbanColumnId,
  type KanbanWorkOrderItem,
  type WorkOrderFilterParams,
} from "../work-order-engine";

const num = (v: unknown) => (v === null || v === undefined ? 0 : Number(v));
const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : v == null ? "" : String(v));
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function columnFor(status: string): KanbanColumnId {
  if (status === "IN_PROGRESS" || status === "COMPLETED" || status === "CANCELLED") return status;
  return "PENDING"; // PENDING and DISPATCHED share the first column
}

const ORDER_SQL = `
SELECT k.*, wo.assigned_crew, wo.cost_estimate_usd, wo.status::text AS raw_status,
       wo.review_status::text AS review_status,
       CASE WHEN wo.citizen_report_id IS NOT NULL
            THEN COALESCE(NULLIF(wo.assignment_notes, ''), cr.description) END AS report_summary,
       COALESCE(ia.full_name, ia.username) AS assignee_name,
       COALESCE(ib.full_name, ib.username) AS assigned_by_name,
       COALESCE(tx.name, k.disease_name,
                'Citizen report ' || cr.tracking_code || ' · ' || REPLACE(cr.hazard_category::text, '_', ' '),
                NULLIF(wo.assignment_notes, ''), 'Unassigned protocol') AS protocol
FROM vw_work_orders_kanban k
JOIN work_orders wo ON wo.order_id = k.order_id
LEFT JOIN users ia ON ia.user_id = wo.assigned_to_user_id   -- inspector doing the work
LEFT JOIN users ib ON ib.user_id = wo.assigned_by_user_id   -- supervisor/admin who assigned it
LEFT JOIN citizen_reports cr ON cr.report_id = wo.citizen_report_id
LEFT JOIN LATERAL (
  SELECT t.name FROM treatment_records tr JOIN treatments t ON t.treatment_id = tr.treatment_id
  WHERE tr.diagnosis_id = wo.diagnosis_id ORDER BY tr.start_date DESC NULLS LAST LIMIT 1
) tx ON true`;

function toItem(r: Record<string, unknown>): KanbanWorkOrderItem {
  const status = String(r.raw_status);
  const column_id = columnFor(status);
  const closed = column_id === "COMPLETED" || column_id === "CANCELLED";
  const created = iso(r.created_at);
  const due = r.due_date ? new Date(iso(r.due_date).slice(0, 10) + "T23:59:59Z") : null;
  return {
    order_id: String(r.order_id),
    tree_id: String(r.tree_id),
    priority: String(r.priority) as WorkOrder["priority"],
    status: status as WorkOrder["status"],
    protocol: String(r.protocol),
    // Show the assigned inspector first; assigned_crew only exists on older crew-dispatched orders.
    assigned_crew: String(r.assignee_name ?? r.assigned_crew ?? "Unassigned"),
    assigned_by_name: r.assigned_by_name ? String(r.assigned_by_name) : null,
    review_status: r.review_status ? String(r.review_status) : null,
    report_summary: r.report_summary ? String(r.report_summary) : null,
    dispatched_at: created,
    closed_at: r.closed_at ? iso(r.closed_at) : null,
    sla_hours: due ? Math.max(0, Math.round((due.getTime() - new Date(created).getTime()) / 3600000)) : 0,
    cost_estimate_usd: num(r.cost_estimate_usd),
    tree_tag: String(r.tree_tag ?? ""),
    species_common: String(r.species_common ?? ""),
    species_scientific: String(r.species_scientific ?? ""),
    ward_id: String(r.ward_id ?? ""),
    ward_name: String(r.ward_name ?? ""),
    latitude: num(r.latitude),
    longitude: num(r.longitude),
    disease_name: r.disease_name ? String(r.disease_name) : "",
    sla_remaining_hours: closed ? 0 : Math.max(0, num(r.sla_hours_remaining)),
    is_overdue: !closed && Boolean(r.is_overdue),
    column_id,
  };
}

export async function pgKanbanBoard(filters: WorkOrderFilterParams, ctx: AppSessionContext): Promise<KanbanBoardData> {
  const where: string[] = ["fn_ward_in_scope(k.ward_id)"];
  const params: unknown[] = [];
  const add = (sql: string, v: unknown) => {
    params.push(v);
    where.push(sql.replace("?", `$${params.length}`));
  };
  if (filters.assigned_crew && filters.assigned_crew !== "ALL") add("wo.assigned_crew = ?", filters.assigned_crew);
  if (filters.ward_id && filters.ward_id !== "ALL" && /^\d+$/.test(filters.ward_id)) add("k.ward_id = ?", Number(filters.ward_id));
  if (filters.priority && filters.priority !== "ALL") add("k.priority::text = ?", filters.priority.toUpperCase());
  if (filters.search_query?.trim()) {
    add(
      `(k.order_id::text ILIKE ? OR k.tree_tag ILIKE $${params.length + 1} OR k.species_common ILIKE $${params.length + 1} OR tx.name ILIKE $${params.length + 1})`,
      `%${filters.search_query.trim()}%`
    );
  }

  const [rows, kpiRes, crews, wards] = await Promise.all([
    scopedQuery(
      ctx,
      `${ORDER_SQL} WHERE ${where.join(" AND ")}
       ORDER BY CASE k.priority WHEN 'EMERGENCY' THEN 1 WHEN 'HIGH' THEN 2 WHEN 'STANDARD' THEN 3 WHEN 'MEDIUM' THEN 4 ELSE 5 END,
                k.created_at DESC`,
      params
    ),
    scopedQuery(
      ctx,
      `SELECT COUNT(*)::int AS total,
              COUNT(*) FILTER (WHERE status IN ('PENDING', 'DISPATCHED'))::int AS pending,
              COUNT(*) FILTER (WHERE status = 'IN_PROGRESS')::int AS in_progress,
              COUNT(*) FILTER (WHERE status = 'COMPLETED')::int AS completed,
              COUNT(*) FILTER (WHERE status = 'CANCELLED')::int AS cancelled,
              COUNT(*) FILTER (WHERE priority = 'EMERGENCY' AND status NOT IN ('COMPLETED', 'CANCELLED'))::int AS emergency,
              COALESCE(SUM(cost_estimate_usd), 0) AS cost
       FROM work_orders`
    ),
    scopedQuery(ctx, "SELECT DISTINCT assigned_crew FROM work_orders WHERE assigned_crew IS NOT NULL ORDER BY 1"),
    scopedQuery(
      ctx,
      `SELECT DISTINCT w.ward_id, w.name
       FROM wards w
       JOIN trees t ON t.ward_id = w.ward_id
       JOIN work_orders wo ON wo.tree_id = t.tree_id
       WHERE fn_ward_in_scope(w.ward_id)
       ORDER BY w.name`
    ),
  ]);

  const items = rows.rows.map(toItem);
  const k = kpiRes.rows[0];
  return {
    columns: {
      PENDING: items.filter((i) => i.column_id === "PENDING"),
      IN_PROGRESS: items.filter((i) => i.column_id === "IN_PROGRESS"),
      COMPLETED: items.filter((i) => i.column_id === "COMPLETED"),
      CANCELLED: items.filter((i) => i.column_id === "CANCELLED"),
    },
    kpis: {
      total_orders: num(k.total),
      pending_count: num(k.pending),
      in_progress_count: num(k.in_progress),
      completed_count: num(k.completed),
      cancelled_count: num(k.cancelled),
      emergency_sla_count: num(k.emergency),
      total_cost_allocated: num(k.cost),
    },
    all_crews: Array.from(new Set([...crews.rows.map((c) => String(c.assigned_crew)), ...MUNICIPAL_CREWS])),
    all_wards: wards.rows.map((w) => ({ ward_id: String(w.ward_id), ward_name: String(w.name) })),
  };
}

export class WorkOrderError extends Error {
  constructor(message: string, public status: number) {
    super(message);
  }
}

async function loadOrder(orderId: string, ctx: AppSessionContext): Promise<WorkOrder> {
  const { rows } = await scopedQuery(ctx, `${ORDER_SQL} WHERE k.order_id = $1 AND fn_ward_in_scope(k.ward_id)`, [orderId]);
  if (!rows[0]) throw new WorkOrderError(`Work Order "${orderId}" not found in registry.`, 404);
  const { order_id, tree_id, priority, status, protocol, assigned_crew, dispatched_at, closed_at, sla_hours, cost_estimate_usd } = toItem(rows[0]);
  return { order_id, tree_id, priority, status, protocol, assigned_crew, dispatched_at, closed_at, sla_hours, cost_estimate_usd };
}

const STATUSES = new Set(["PENDING", "DISPATCHED", "IN_PROGRESS", "COMPLETED", "CANCELLED"]);

export async function pgTransitionWorkOrder(orderId: string, newStatus: string, notes: string | undefined, session: AppSessionContext) {
  if (!UUID_RE.test(orderId)) throw new WorkOrderError(`Work Order "${orderId}" not found in registry.`, 404);
  if (!STATUSES.has(newStatus)) throw new WorkOrderError(`Invalid status '${newStatus}'.`, 400);

  // Chain of command: the inspector does the work, the zone supervisor dispatches,
  // cancels and reviews, and the city admin only monitors. Completion goes through
  // the inspection form and reopening through the supervisor's Send Back.
  if (session.role === "admin") {
    throw new WorkOrderError("The city admin monitors work orders; the zone supervisor manages them.", 403);
  }
  const existing = await scopedQuery<{ assigned_to_user_id: string; status: string }>(
    session,
    "SELECT assigned_to_user_id, status::text AS status FROM work_orders WHERE order_id = $1",
    [orderId]
  );
  if (existing.rowCount === 0) throw new WorkOrderError(`Work Order "${orderId}" not found in registry.`, 404);
  const from = existing.rows[0].status;
  const open = from === "PENDING" || from === "DISPATCHED" || from === "IN_PROGRESS";

  if (session.role === "field_inspector") {
    if (existing.rows[0].assigned_to_user_id !== session.userId) {
      throw new WorkOrderError("Inspectors can only update work orders assigned to them.", 403);
    }
    if (newStatus !== "IN_PROGRESS" || (from !== "PENDING" && from !== "DISPATCHED")) {
      throw new WorkOrderError("Start the order here; complete it by submitting the inspection from your console.", 403);
    }
  } else if (session.role === "supervisor") {
    const allowed = (open && newStatus === "CANCELLED") || (from === "CANCELLED" && newStatus === "DISPATCHED");
    if (!allowed) {
      throw new WorkOrderError("Supervisors can cancel an open order or reactivate a cancelled one; review handles completed orders.", 403);
    }
  } else {
    throw new WorkOrderError("Not allowed.", 403);
  }

  const r = await withAppSession(session, async (client) => {
    if (session.role === "supervisor") await assertSupervisorWard(client, orderId, session);
    const { rows } = await client.query(
      "SELECT * FROM fn_transition_work_order_status($1, $2::work_order_status, $3, $4)",
      [orderId, newStatus, session.userId ?? null, notes ?? null]
    );
    return rows[0];
  });
  return {
    success: true,
    data_source: "postgres" as const,
    work_order: await loadOrder(orderId, session),
    old_status: String(r.old_status),
    new_status: String(r.new_status),
    closed_at: r.closed_at ? iso(r.closed_at) : null,
    message: `Work order ${orderId.slice(0, 8)} transitioned from ${r.old_status} to ${r.new_status}.`,
  };
}

export async function pgReassignCrew(orderId: string, newCrew: string, session: AppSessionContext) {
  if (session.role !== "admin" && session.role !== "supervisor") {
    throw new WorkOrderError("Only supervisors and admins can reassign work orders.", 403);
  }
  if (!UUID_RE.test(orderId)) throw new WorkOrderError(`Work Order "${orderId}" not found in registry.`, 404);
  const crew = newCrew.trim();
  if (!crew || crew.length > 100) throw new WorkOrderError("Crew name must be 1-100 characters.", 400);

  const old = await withAppSession(session, async (client) => {
    await assertSupervisorWard(client, orderId, session);
    const { rows } = await client.query(
      `UPDATE work_orders wo SET assigned_crew = $2
       FROM (SELECT assigned_crew FROM work_orders WHERE order_id = $1 FOR UPDATE) prev
       WHERE wo.order_id = $1 RETURNING prev.assigned_crew AS old_crew`,
      [orderId, crew]
    );
    if (!rows[0]) throw new WorkOrderError(`Work Order "${orderId}" not found in registry.`, 404);
    const oldCrew = String(rows[0].old_crew ?? "Unassigned");
    await client.query(
      `INSERT INTO audit_log (user_id, action, table_name, record_id, old_values, new_values)
       VALUES ($1, 'UPDATE', 'work_orders', $2, $3::jsonb, $4::jsonb)`,
      [session.userId ?? null, orderId, JSON.stringify({ assigned_crew: oldCrew }), JSON.stringify({ assigned_crew: crew })]
    );
    return oldCrew;
  });
  return {
    success: true,
    data_source: "postgres" as const,
    work_order: await loadOrder(orderId, session),
    old_crew: old,
    new_crew: crew,
    message: `Work order ${orderId.slice(0, 8)} reassigned from ${old} to ${crew}.`,
  };
}

const PRIORITIES = new Set(["LOW", "STANDARD", "MEDIUM", "HIGH", "EMERGENCY"]);

type Querier = { query: (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }> };

// Supervisors act only on orders whose tree lies in one of their supervisor_wards; admins are city-wide.
async function assertSupervisorWard(client: Querier, orderId: string, session: AppSessionContext): Promise<number | null> {
  const { rows } = await client.query(
    `SELECT t.ward_id,
            EXISTS (SELECT 1 FROM supervisor_wards sw WHERE sw.user_id = $2 AND sw.ward_id = t.ward_id) AS in_scope
       FROM work_orders wo JOIN trees t ON t.tree_id = wo.tree_id WHERE wo.order_id = $1`,
    [orderId, session.userId ?? null]
  );
  if (!rows[0]) throw new WorkOrderError(`Work Order "${orderId}" not found.`, 404);
  if (session.role === "supervisor" && !rows[0].in_scope) {
    throw new WorkOrderError("This work order is outside your assigned wards.", 403);
  }
  return rows[0].ward_id == null ? null : Number(rows[0].ward_id);
}

export async function pgAssignWorkOrder(
  orderId: string,
  input: { assigned_to_user_id: string; priority?: string; due_date?: string; notes?: string },
  session: AppSessionContext
) {
  if (session.role !== "admin" && session.role !== "supervisor") {
    throw new WorkOrderError("Only supervisors and admins can assign work orders.", 403);
  }
  if (!UUID_RE.test(orderId)) throw new WorkOrderError(`Work Order "${orderId}" not found.`, 404);
  if (!UUID_RE.test(input.assigned_to_user_id)) throw new WorkOrderError("Valid inspector user_id is required.", 400);
  if (input.priority && !PRIORITIES.has(input.priority.toUpperCase())) {
    throw new WorkOrderError(`Invalid priority '${input.priority}'.`, 400);
  }

  await withAppSession(session, async (client) => {
    const treeWard = await assertSupervisorWard(client, orderId, session);
    const inspRes = await client.query<{ user_id: string; username: string; role: string; assigned_ward_id: number | null }>(
      "SELECT user_id, username, role::text, assigned_ward_id FROM users WHERE user_id = $1 AND is_active = TRUE",
      [input.assigned_to_user_id]
    );
    if (!inspRes.rows[0] || inspRes.rows[0].role !== "field_inspector") {
      throw new WorkOrderError("Target user must be an active field_inspector.", 400);
    }
    if (treeWard !== null && inspRes.rows[0].assigned_ward_id !== null && Number(inspRes.rows[0].assigned_ward_id) !== treeWard) {
      throw new WorkOrderError("Inspector is not assigned to this tree's ward.", 400);
    }

    const prevRes = await client.query<{
      assigned_to_user_id: string;
      priority: string;
      due_date: string;
      status: string;
    }>(
      "SELECT assigned_to_user_id, priority::text, due_date::text, status::text FROM work_orders WHERE order_id = $1 FOR UPDATE",
      [orderId]
    );
    if (!prevRes.rows[0]) throw new WorkOrderError(`Work Order "${orderId}" not found.`, 404);
    const prev = prevRes.rows[0];

    const nextPriority = input.priority ? input.priority.toUpperCase() : prev.priority;
    const nextDueDate = input.due_date || prev.due_date;
    const nextStatus = prev.status === "PENDING" ? "DISPATCHED" : prev.status;

    await client.query(
      `UPDATE work_orders
       SET assigned_to_user_id = $2,
           assigned_by_user_id = $3,
           priority = $4::work_order_priority,
           due_date = $5::date,
           assignment_notes = COALESCE($6, assignment_notes),
           status = $7::work_order_status
       WHERE order_id = $1`,
      [orderId, input.assigned_to_user_id, session.userId ?? null, nextPriority, nextDueDate, input.notes ?? null, nextStatus]
    );

    await client.query(
      `INSERT INTO audit_log (user_id, action, table_name, record_id, old_values, new_values)
       VALUES ($1, 'UPDATE', 'work_orders', $2, $3::jsonb, $4::jsonb)`,
      [
        session.userId ?? null,
        orderId,
        JSON.stringify(prev),
        JSON.stringify({
          assigned_to_user_id: input.assigned_to_user_id,
          assigned_by_user_id: session.userId ?? null,
          priority: nextPriority,
          due_date: nextDueDate,
          status: nextStatus,
          assignment_notes: input.notes ?? null,
        }),
      ]
    );
  });

  return {
    success: true,
    data_source: "postgres" as const,
    work_order: await loadOrder(orderId, session),
    message: `Work order ${orderId.slice(0, 8)} assigned.`,
  };
}

export async function pgInspectorAction(
  orderId: string,
  input: { action: "accept" | "start" | "complete"; notes?: string; inspection_id?: string },
  session: AppSessionContext
) {
  if (!UUID_RE.test(orderId)) throw new WorkOrderError(`Work Order "${orderId}" not found.`, 404);
  if (session.role !== "field_inspector") {
    throw new WorkOrderError("Inspector lifecycle actions are restricted to field_inspector.", 403);
  }

  const result = await withAppSession(session, async (client) => {
    const prevRes = await client.query<{
      assigned_to_user_id: string;
      status: string;
      review_status: string;
    }>(
      "SELECT assigned_to_user_id, status::text, review_status FROM work_orders WHERE order_id = $1 FOR UPDATE",
      [orderId]
    );
    if (!prevRes.rows[0]) throw new WorkOrderError(`Work Order "${orderId}" not found.`, 404);
    const prev = prevRes.rows[0];
    if (prev.assigned_to_user_id !== session.userId) {
      throw new WorkOrderError("You can only update work orders assigned to you.", 403);
    }

    let nextStatus = prev.status;
    let nextReview = prev.review_status;

    if (input.action === "accept") {
      if (prev.status === "PENDING") nextStatus = "DISPATCHED";
      await client.query(
        "UPDATE work_orders SET accepted_at = COALESCE(accepted_at, CURRENT_TIMESTAMP), status = $2::work_order_status WHERE order_id = $1",
        [orderId, nextStatus]
      );
    } else if (input.action === "start") {
      nextStatus = "IN_PROGRESS";
      await client.query(
        "UPDATE work_orders SET started_at = COALESCE(started_at, CURRENT_TIMESTAMP), accepted_at = COALESCE(accepted_at, CURRENT_TIMESTAMP), status = 'IN_PROGRESS', closed_at = NULL WHERE order_id = $1",
        [orderId]
      );
    } else if (input.action === "complete") {
      if (!input.notes?.trim()) throw new WorkOrderError("Completion notes are required: describe what you found and did.", 400);
      nextStatus = "COMPLETED";
      nextReview = "PENDING_REVIEW";
      const inspId = input.inspection_id && UUID_RE.test(input.inspection_id) ? input.inspection_id : null;
      await client.query(
        `UPDATE work_orders
         SET status = 'COMPLETED',
             closed_at = CURRENT_TIMESTAMP,
             completion_notes = COALESCE($2, completion_notes),
             completion_inspection_id = COALESCE($3::uuid, completion_inspection_id),
             review_status = 'PENDING_REVIEW'
         WHERE order_id = $1`,
        [orderId, input.notes ?? null, inspId]
      );
    }

    await client.query(
      `INSERT INTO audit_log (user_id, action, table_name, record_id, old_values, new_values)
       VALUES ($1, 'UPDATE', 'work_orders', $2, $3::jsonb, $4::jsonb)`,
      [
        session.userId ?? null,
        orderId,
        JSON.stringify({ status: prev.status, review_status: prev.review_status }),
        JSON.stringify({
          action: input.action,
          status: nextStatus,
          review_status: nextReview,
          completion_notes: input.notes ?? null,
          completion_inspection_id: input.inspection_id ?? null,
        }),
      ]
    );

    return { old_status: prev.status, new_status: nextStatus, review_status: nextReview };
  });

  return {
    success: true,
    data_source: "postgres" as const,
    work_order: await loadOrder(orderId, session),
    ...result,
    message: `Work order ${orderId.slice(0, 8)} updated (${input.action}).`,
  };
}

export async function pgReviewWorkOrder(
  orderId: string,
  input: { review_action: "approve" | "send_back"; review_comment?: string },
  session: AppSessionContext
) {
  if (session.role !== "admin" && session.role !== "supervisor") {
    throw new WorkOrderError("Only supervisors and admins can review work orders.", 403);
  }
  if (!UUID_RE.test(orderId)) throw new WorkOrderError(`Work Order "${orderId}" not found.`, 404);
  if (input.review_action === "send_back" && !input.review_comment?.trim()) {
    throw new WorkOrderError("A comment is required when sending a work order back.", 400);
  }

  const res = await withAppSession(session, async (client) => {
    await assertSupervisorWard(client, orderId, session);
    const prevRes = await client.query<{ status: string; review_status: string }>(
      "SELECT status::text, review_status FROM work_orders WHERE order_id = $1 FOR UPDATE",
      [orderId]
    );
    if (!prevRes.rows[0]) throw new WorkOrderError(`Work Order "${orderId}" not found.`, 404);
    const prev = prevRes.rows[0];
    if (prev.status !== "COMPLETED") {
      throw new WorkOrderError("Only completed work orders can be reviewed.", 400);
    }

    const nextStatus = input.review_action === "approve" ? "COMPLETED" : "IN_PROGRESS";
    const nextReview = input.review_action === "approve" ? "APPROVED" : "CHANGES_REQUESTED";

    await client.query(
      `UPDATE work_orders
       SET status = $2::work_order_status,
           review_status = $3,
           reviewed_by_user_id = $4,
           review_comment = $5,
           reviewed_at = CURRENT_TIMESTAMP,
           closed_at = CASE WHEN $2 = 'COMPLETED' THEN COALESCE(closed_at, CURRENT_TIMESTAMP) ELSE NULL END
       WHERE order_id = $1`,
      [orderId, nextStatus, nextReview, session.userId ?? null, input.review_comment?.trim() || null]
    );

    await client.query(
      `INSERT INTO audit_log (user_id, action, table_name, record_id, old_values, new_values)
       VALUES ($1, 'UPDATE', 'work_orders', $2, $3::jsonb, $4::jsonb)`,
      [
        session.userId ?? null,
        orderId,
        JSON.stringify(prev),
        JSON.stringify({
          status: nextStatus,
          review_status: nextReview,
          review_comment: input.review_comment?.trim() || null,
        }),
      ]
    );

    return { status: nextStatus, review_status: nextReview };
  });

  return {
    success: true,
    data_source: "postgres" as const,
    work_order: await loadOrder(orderId, session),
    ...res,
    message: `Work order ${orderId.slice(0, 8)} ${input.review_action === "approve" ? "approved" : "sent back"}.`,
  };
}
