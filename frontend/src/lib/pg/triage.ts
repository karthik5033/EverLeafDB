// Supervisor triage queue and actions backed by PostgreSQL
// (vw_supervisor_triage_queue, fn_get_triage_precedent_comparison, sp_confirm_diagnosis_and_dispatch_order).
// Shapes match src/lib/triage-engine.ts so the alerts page works unchanged.
import type { PoolClient } from "pg";
import { scopedQuery, withAppSession, type AppSessionContext } from "./pool";
import type { Alert, WorkOrder } from "../db";
import type { TriageAlertItem, TriageActionResult, SupervisorTriageActionParams } from "../triage-engine";
import type { PrecedentCase } from "../precedent-engine";

const num = (v: unknown) => (v === null || v === undefined ? 0 : Number(v));
const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : v == null ? "" : String(v));

const OUTCOME_MAP: Record<string, PrecedentCase["outcome_status"]> = {
  SUCCESSFUL: "SUCCESSFUL",
  FAILED: "FAILED",
};

const QUEUE_SQL = `
SELECT q.*,
       d.disease_id AS detected_disease_id,
       p.precedent_image_id, p.precedent_image_url, p.precedent_body_part, p.precedent_tree_tag,
       p.precedent_disease_id, p.precedent_disease_name, p.precedent_similarity_percent,
       p.precedent_inspector_notes, p.precedent_treatment_name, p.precedent_treatment_type,
       p.precedent_outcome, p.precedent_cost, p.precedent_duration_days,
       tr.treatment_id AS precedent_treatment_id
FROM vw_supervisor_triage_queue q
LEFT JOIN diseases d ON d.name = q.alert_reason
LEFT JOIN LATERAL fn_get_triage_precedent_comparison(q.alert_id) p ON true
LEFT JOIN treatments tr ON tr.name = p.precedent_treatment_name`;

function toTriageItem(r: Record<string, unknown>): TriageAlertItem {
  const simPct = num(r.similarity_percent);
  const precedent: PrecedentCase = {
    image_id: String(r.precedent_image_id ?? ""),
    photo_url: String(r.precedent_image_url ?? r.suspicious_image_url ?? ""),
    body_part: String(r.precedent_body_part ?? "leaf") as PrecedentCase["body_part"],
    tree_id: "",
    tree_tag: String(r.precedent_tree_tag ?? ""),
    species_id: 0,
    species_name: "",
    disease_id: num(r.precedent_disease_id),
    disease_name: String(r.precedent_disease_name ?? r.alert_reason ?? ""),
    severity_level: (String(r.severity) === "MEDIUM" ? "MODERATE" : String(r.severity)) as PrecedentCase["severity_level"],
    similarity_percent: num(r.precedent_similarity_percent),
    cosine_distance: Math.round((1 - num(r.precedent_similarity_percent) / 100) * 10000) / 10000,
    inspector_notes: String(r.precedent_inspector_notes ?? ""),
    treatment_id: num(r.precedent_treatment_id),
    treatment_name: String(r.precedent_treatment_name ?? "No recorded treatment"),
    treatment_type: String(r.precedent_treatment_type ?? "chemical") as PrecedentCase["treatment_type"],
    outcome_status: OUTCOME_MAP[String(r.precedent_outcome)] ?? "UNDER_MONITORING",
    typical_cost: num(r.precedent_cost),
    cure_duration_days: num(r.precedent_duration_days),
    embedding: [],
  };
  return {
    alert_id: String(r.alert_id),
    tree_id: String(r.tree_id),
    tree_tag: String(r.tree_tag),
    species_id: num(r.species_id),
    species_common: String(r.species_common ?? ""),
    species_scientific: String(r.species_scientific ?? ""),
    ward_id: String(r.ward_id),
    ward_name: String(r.ward_name ?? ""),
    ward_zone: String(r.ward_zone ?? ""),
    latitude: num(r.latitude),
    longitude: num(r.longitude),
    severity: String(r.severity) as TriageAlertItem["severity"],
    status: String(r.alert_status) as TriageAlertItem["status"],
    detected_disease: String(r.alert_reason ?? ""),
    detected_disease_id: num(r.detected_disease_id) || num(r.precedent_disease_id),
    similarity_score: num(r.similarity_score),
    similarity_percent: simPct,
    created_at: iso(r.alert_created_at),
    inspection_id: String(r.inspection_id ?? ""),
    inspected_at: iso(r.inspected_at),
    inspector_name: String(r.inspector_name ?? ""),
    inspector_notes: String(r.inspector_notes ?? ""),
    suspicious_image_url: String(r.suspicious_image_url ?? ""),
    suspicious_body_part: String(r.suspicious_body_part ?? "leaf") as TriageAlertItem["suspicious_body_part"],
    precedent_match: precedent,
  };
}

export async function pgTriageQueue(
  filters: { status?: string; severity?: string; ward_id?: string },
  ctx: AppSessionContext
) {
  const where: string[] = ["fn_ward_in_scope(q.ward_id)"];
  const params: unknown[] = [];
  if (filters.status && filters.status !== "ALL") {
    params.push(filters.status.toUpperCase());
    where.push(`q.alert_status::text = $${params.length}`);
  }
  if (filters.severity && filters.severity !== "ALL") {
    params.push(filters.severity.toUpperCase());
    where.push(`q.severity::text = $${params.length}`);
  }
  if (filters.ward_id && filters.ward_id !== "ALL" && /^\d+$/.test(filters.ward_id)) {
    params.push(Number(filters.ward_id));
    where.push(`q.ward_id = $${params.length}`);
  }
  const sql = `${QUEUE_SQL}
WHERE ${where.join(" AND ")}
ORDER BY CASE q.severity WHEN 'CRITICAL' THEN 1 WHEN 'HIGH' THEN 2 WHEN 'MODERATE' THEN 3 WHEN 'MEDIUM' THEN 4 ELSE 5 END,
         q.alert_created_at DESC`;

  const [rows, kpiRes, diseases, treatments] = await Promise.all([
    scopedQuery(ctx, sql, params),
    scopedQuery(
      ctx,
      `SELECT COUNT(*)::int AS total,
              COUNT(*) FILTER (WHERE status = 'PENDING')::int AS pending,
              COUNT(*) FILTER (WHERE status = 'ACTIONED')::int AS actioned,
              COUNT(*) FILTER (WHERE status = 'DISMISSED')::int AS dismissed,
              COUNT(*) FILTER (WHERE severity = 'CRITICAL')::int AS critical,
              COALESCE(ROUND(AVG(similarity_score) * 100, 1), 0) AS avg_similarity
       FROM alerts`
    ),
    scopedQuery(ctx, "SELECT disease_id, name FROM diseases ORDER BY name"),
    scopedQuery(ctx, "SELECT treatment_id, name, treatment_type, standard_cost FROM treatments ORDER BY name"),
  ]);
  const k = kpiRes.rows[0];
  return {
    alerts: rows.rows.map(toTriageItem),
    kpis: {
      total_alerts: num(k.total),
      pending_count: num(k.pending),
      actioned_count: num(k.actioned),
      dismissed_count: num(k.dismissed),
      critical_count: num(k.critical),
      avg_similarity: num(k.avg_similarity),
    },
    // DB catalog for the confirm form (the in-memory seed ids don't exist here)
    catalog: {
      diseases: diseases.rows.map((d) => ({ disease_id: num(d.disease_id), common_name: String(d.name) })),
      treatments: treatments.rows.map((t) => ({
        treatment_id: num(t.treatment_id),
        name: String(t.name),
        treatment_type: String(t.treatment_type),
        standard_cost: num(t.standard_cost),
      })),
    },
  };
}

export async function pgTriageAlertById(alertId: string, ctx: AppSessionContext): Promise<TriageAlertItem | null> {
  if (!/^[0-9a-f-]{36}$/i.test(alertId)) return null;
  const { rows } = await scopedQuery(ctx, `${QUEUE_SQL} WHERE q.alert_id = $1 AND fn_ward_in_scope(q.ward_id)`, [alertId]);
  return rows[0] ? toTriageItem(rows[0]) : null;
}

async function loadAlert(client: Pick<PoolClient, "query">, alertId: string): Promise<Alert> {
  const { rows } = await client.query(
    `SELECT a.alert_id, a.tree_id, t.ward_id, a.severity, a.status, a.reason, a.similarity_score, a.created_at
     FROM alerts a JOIN trees t ON t.tree_id = a.tree_id WHERE a.alert_id = $1`,
    [alertId]
  );
  const r = rows[0];
  return {
    alert_id: String(r.alert_id),
    tree_id: String(r.tree_id),
    ward_id: String(r.ward_id),
    severity: String(r.severity) as Alert["severity"],
    status: String(r.status) as Alert["status"],
    detected_disease: String(r.reason ?? ""),
    cosine_similarity: num(r.similarity_score),
    created_at: iso(r.created_at),
    assigned_inspector: "",
  };
}

export class TriageError extends Error {
  constructor(message: string, public status: number) {
    super(message);
  }
}

export async function pgExecuteTriageAction(
  params: SupervisorTriageActionParams,
  session: AppSessionContext
): Promise<TriageActionResult & { data_source: "postgres" }> {
  if (!/^[0-9a-f-]{36}$/i.test(params.alert_id)) throw new TriageError(`Alert with ID "${params.alert_id}" not found.`, 404);
  const now = new Date().toISOString();
  const lock = `SELECT FOR UPDATE ON alerts WHERE alert_id = '${params.alert_id}'`;

  return withAppSession(session, async (client) => {
    const exists = await client.query("SELECT status FROM alerts WHERE alert_id = $1 FOR UPDATE", [params.alert_id]);
    if (exists.rowCount === 0) throw new TriageError(`Alert with ID "${params.alert_id}" not found.`, 404);

    if (params.action === "DISMISS" || params.action === "ESCALATE_LAB") {
      if (exists.rows[0].status !== "PENDING") {
        throw new TriageError(`Alert ${params.alert_id} is already ${exists.rows[0].status}.`, 409);
      }
      const dismiss = params.action === "DISMISS";
      const old = await loadAlert(client, params.alert_id);
      await client.query(
        dismiss ? "UPDATE alerts SET status = 'DISMISSED' WHERE alert_id = $1" : "UPDATE alerts SET severity = 'CRITICAL' WHERE alert_id = $1",
        [params.alert_id]
      );
      await client.query(
        `INSERT INTO audit_log (user_id, action, table_name, record_id, old_values, new_values)
         VALUES ($1, $2, 'alerts', $3, $4, $5)`,
        [
          session.userId ?? null,
          dismiss ? "DISMISS" : "ESCALATE",
          params.alert_id,
          JSON.stringify({ status: old.status, severity: old.severity }),
          JSON.stringify(dismiss ? { status: "DISMISSED", remarks: params.supervisor_remarks ?? null } : { severity: "CRITICAL" }),
        ]
      );
      const alert = await loadAlert(client, params.alert_id);
      return {
        success: true,
        data_source: "postgres" as const,
        alert,
        acid_transaction: {
          procedure: dismiss ? "UPDATE alerts SET status = 'DISMISSED'" : "UPDATE alerts SET severity = 'CRITICAL'",
          row_lock: lock,
          isolation_level: "READ COMMITTED",
          timestamp: now,
          status: "COMMITTED" as const,
        },
        message: dismiss
          ? `Alert dismissed by Municipal Tree Supervisor${params.supervisor_remarks ? `: ${params.supervisor_remarks}` : "."}`
          : "Alert escalated to CRITICAL for laboratory culture & PCR testing.",
      };
    }

    // CONFIRM_AND_DISPATCH: the stored procedure validates, inserts diagnosis/treatment/work order and logs audit.
    const priority = params.priority ?? "EMERGENCY";
    const crew = params.assigned_crew ?? "Central Emergency Arbor Unit 1";
    const res = await client.query(
      "CALL sp_confirm_diagnosis_and_dispatch_order($1, $2, $3, $4, $5, $6::work_order_priority, CURRENT_DATE + 2, $7)",
      [params.alert_id, session.userId, params.confirmed_disease_id ?? null, params.treatment_id ?? null, crew, priority, params.supervisor_remarks ?? null]
    );
    const out = res.rows[0] as { p_work_order_id: string; p_diagnosis_id: string; p_execution_status: string };

    // The procedure leaves crew/cost unset and always records 'vector_suggested'; complete them here (same transaction).
    const confidence = params.confidence_source === "vector_suggested" || !params.confidence_source ? "vector_suggested" : "manual";
    await client.query("UPDATE diagnoses SET confidence_source = $2, notes = $3 WHERE diagnosis_id = $1", [
      out.p_diagnosis_id,
      confidence,
      params.supervisor_remarks ?? null,
    ]);
    const wo = await client.query(
      `UPDATE work_orders wo
       SET assigned_crew = $2, status = 'DISPATCHED',
           cost_estimate_usd = (SELECT standard_cost FROM treatments WHERE treatment_id = $3)
       WHERE wo.order_id = $1
       RETURNING wo.order_id, wo.tree_id, wo.priority, wo.status, wo.assigned_crew, wo.created_at, wo.due_date, wo.cost_estimate_usd`,
      [out.p_work_order_id, crew, params.treatment_id]
    );
    const info = await client.query(
      `SELECT d.disease_id, d.name AS disease_name, dg.similarity_score, dg.diagnosed_at, t.name AS treatment_name
       FROM diagnoses dg JOIN diseases d ON d.disease_id = dg.disease_id, treatments t
       WHERE dg.diagnosis_id = $1 AND t.treatment_id = $2`,
      [out.p_diagnosis_id, params.treatment_id]
    );
    const w = wo.rows[0];
    const i = info.rows[0];
    const alert = await loadAlert(client, params.alert_id);
    const work_order: WorkOrder = {
      order_id: String(w.order_id),
      tree_id: String(w.tree_id),
      alert_id: params.alert_id,
      priority: String(w.priority) as WorkOrder["priority"],
      status: String(w.status) as WorkOrder["status"],
      protocol: params.protocol || String(i.treatment_name),
      assigned_crew: String(w.assigned_crew),
      dispatched_at: iso(w.created_at),
      sla_hours: Math.max(0, Math.round((new Date(String(iso(w.due_date)).slice(0, 10) + "T23:59:59Z").getTime() - Date.now()) / 3600000)),
      cost_estimate_usd: num(w.cost_estimate_usd),
    };
    return {
      success: true,
      data_source: "postgres" as const,
      alert,
      diagnosis: {
        diagnosis_id: out.p_diagnosis_id,
        tree_id: alert.tree_id,
        disease_id: num(i.disease_id),
        disease_name: String(i.disease_name),
        confidence_source: confidence,
        similarity_score: num(i.similarity_score),
        diagnosed_at: iso(i.diagnosed_at),
        confirmed_by_supervisor: String(session.userId ?? ""),
        supervisor_remarks: params.supervisor_remarks ?? "",
      },
      work_order,
      acid_transaction: {
        procedure: "sp_confirm_diagnosis_and_dispatch_order()",
        row_lock: lock,
        isolation_level: "READ COMMITTED",
        timestamp: now,
        status: out.p_execution_status === "COMMITTED" ? ("COMMITTED" as const) : ("ROLLED_BACK" as const),
      },
      message: `Diagnosis confirmed (${i.disease_name}) and work order ${String(w.order_id).slice(0, 8)} dispatched to ${crew}.`,
    };
  });
}
