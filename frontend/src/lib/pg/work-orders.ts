// Work order Kanban backed by PostgreSQL (vw_work_orders_kanban + work_orders, fn_transition_work_order_status).
// Shapes match src/lib/work-order-engine.ts so the work-orders page works unchanged.
import { query, withAppSession, type AppSessionContext } from "./pool";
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
       COALESCE(tx.name, k.disease_name, 'Unassigned protocol') AS protocol
FROM vw_work_orders_kanban k
JOIN work_orders wo ON wo.order_id = k.order_id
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
    assigned_crew: String(r.assigned_crew ?? "Unassigned"),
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
    disease_name: String(r.disease_name ?? "Undiagnosed"),
    sla_remaining_hours: closed ? 0 : Math.max(0, num(r.sla_hours_remaining)),
    is_overdue: !closed && Boolean(r.is_overdue),
    column_id,
  };
}

export async function pgKanbanBoard(filters: WorkOrderFilterParams): Promise<KanbanBoardData> {
  const where: string[] = [];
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
    query(`${ORDER_SQL} ${where.length ? "WHERE " + where.join(" AND ") : ""}
           ORDER BY CASE k.priority WHEN 'EMERGENCY' THEN 1 WHEN 'HIGH' THEN 2 WHEN 'STANDARD' THEN 3 WHEN 'MEDIUM' THEN 4 ELSE 5 END,
                    k.created_at DESC`, params),
    query(`SELECT COUNT(*)::int AS total,
                  COUNT(*) FILTER (WHERE status IN ('PENDING', 'DISPATCHED'))::int AS pending,
                  COUNT(*) FILTER (WHERE status = 'IN_PROGRESS')::int AS in_progress,
                  COUNT(*) FILTER (WHERE status = 'COMPLETED')::int AS completed,
                  COUNT(*) FILTER (WHERE status = 'CANCELLED')::int AS cancelled,
                  COUNT(*) FILTER (WHERE priority = 'EMERGENCY' AND status NOT IN ('COMPLETED', 'CANCELLED'))::int AS emergency,
                  COALESCE(SUM(cost_estimate_usd), 0) AS cost
           FROM work_orders`),
    query("SELECT DISTINCT assigned_crew FROM work_orders WHERE assigned_crew IS NOT NULL ORDER BY 1"),
    query("SELECT DISTINCT w.ward_id, w.name FROM wards w JOIN trees t ON t.ward_id = w.ward_id JOIN work_orders wo ON wo.tree_id = t.tree_id ORDER BY w.name"),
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

async function loadOrder(orderId: string): Promise<WorkOrder> {
  const { rows } = await query(`${ORDER_SQL} WHERE k.order_id = $1`, [orderId]);
  if (!rows[0]) throw new WorkOrderError(`Work Order "${orderId}" not found in registry.`, 404);
  const { order_id, tree_id, priority, status, protocol, assigned_crew, dispatched_at, closed_at, sla_hours, cost_estimate_usd } = toItem(rows[0]);
  return { order_id, tree_id, priority, status, protocol, assigned_crew, dispatched_at, closed_at, sla_hours, cost_estimate_usd };
}

const STATUSES = new Set(["PENDING", "DISPATCHED", "IN_PROGRESS", "COMPLETED", "CANCELLED"]);

export async function pgTransitionWorkOrder(orderId: string, newStatus: string, notes: string | undefined, session: AppSessionContext) {
  if (!UUID_RE.test(orderId)) throw new WorkOrderError(`Work Order "${orderId}" not found in registry.`, 404);
  if (!STATUSES.has(newStatus)) throw new WorkOrderError(`Invalid status '${newStatus}'.`, 400);
  const exists = await query("SELECT 1 FROM work_orders WHERE order_id = $1", [orderId]);
  if (exists.rowCount === 0) throw new WorkOrderError(`Work Order "${orderId}" not found in registry.`, 404);

  const r = await withAppSession(session, async (client) => {
    const { rows } = await client.query(
      "SELECT * FROM fn_transition_work_order_status($1, $2::work_order_status, $3, $4)",
      [orderId, newStatus, session.userId ?? null, notes ?? null]
    );
    return rows[0];
  });
  return {
    success: true,
    data_source: "postgres" as const,
    work_order: await loadOrder(orderId),
    old_status: String(r.old_status),
    new_status: String(r.new_status),
    closed_at: r.closed_at ? iso(r.closed_at) : null,
    message: `Work order ${orderId.slice(0, 8)} transitioned from ${r.old_status} to ${r.new_status}.`,
  };
}

export async function pgReassignCrew(orderId: string, newCrew: string, session: AppSessionContext) {
  if (!UUID_RE.test(orderId)) throw new WorkOrderError(`Work Order "${orderId}" not found in registry.`, 404);
  const crew = newCrew.trim();
  if (!crew || crew.length > 100) throw new WorkOrderError("Crew name must be 1-100 characters.", 400);

  const old = await withAppSession(session, async (client) => {
    const { rows } = await client.query(
      `UPDATE work_orders wo SET assigned_crew = $2
       FROM (SELECT assigned_crew FROM work_orders WHERE order_id = $1 FOR UPDATE) prev
       WHERE wo.order_id = $1 RETURNING prev.assigned_crew AS old_crew`,
      [orderId, crew]
    );
    if (!rows[0]) throw new WorkOrderError(`Work Order "${orderId}" not found in registry.`, 404);
    return String(rows[0].old_crew ?? "Unassigned");
  });
  return {
    success: true,
    data_source: "postgres" as const,
    work_order: await loadOrder(orderId),
    old_crew: old,
    new_crew: crew,
    message: `Work order ${orderId.slice(0, 8)} reassigned from ${old} to ${crew}.`,
  };
}
