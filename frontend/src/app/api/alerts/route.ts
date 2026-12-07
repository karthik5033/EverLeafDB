import { NextRequest, NextResponse } from "next/server";
import {
  getSupervisorTriageQueue,
  executeSupervisorTriageAction,
  SupervisorTriageActionParams
} from "@/lib/triage-engine";
import { requireStaffAuth } from "@/lib/request-auth";
import { isPostgresEnabled } from "@/lib/pg/pool";
import { pgTriageQueue, pgExecuteTriageAction, TriageError } from "@/lib/pg/triage";

export async function GET(request: NextRequest) {
  const auth = requireStaffAuth(request, ["admin", "supervisor", "field_inspector"]);
  if (!auth.ok) return auth.response;

  try {
    const { searchParams } = new URL(request.url);
    const status = searchParams.get("status") || undefined;
    const severity = searchParams.get("severity") || undefined;
    const wardId = searchParams.get("ward_id") || undefined;

    const usePg = isPostgresEnabled();
    const data = usePg
      ? await pgTriageQueue(
          { status, severity, ward_id: wardId },
          { userId: auth.userId, role: auth.role, wardId: auth.wardId }
        )
      : { ...getSupervisorTriageQueue({ status, severity, ward_id: wardId }), catalog: undefined };

    const sqlExecuted = `
SELECT * FROM vw_supervisor_triage_queue
WHERE 1=1
  ${status && status !== 'ALL' ? `AND alert_status = '${status}'` : ''}
  ${severity && severity !== 'ALL' ? `AND severity = '${severity}'` : ''}
  ${wardId && wardId !== 'ALL' ? `AND ward_id = '${wardId}'` : ''}
ORDER BY
  CASE severity WHEN 'CRITICAL' THEN 1 WHEN 'HIGH' THEN 2 WHEN 'WARNING' THEN 3 ELSE 4 END ASC,
  alert_created_at DESC;
    `.trim();

    return NextResponse.json({
      success: true,
      data_source: usePg ? "postgres" : "in_memory",
      count: data.alerts.length,
      kpis: data.kpis,
      sql_executed: sqlExecuted,
      alerts: data.alerts,
      catalog: data.catalog
    });
  } catch (error) {
    console.error("[alerts GET]", error);
    return NextResponse.json(
      { success: false, error: "Failed to retrieve supervisor triage queue" },
      { status: 500 }
    );
  }
}

// Supervisor Clinical Triage & Stored Procedure Dispatch
export async function POST(request: NextRequest) {
  const auth = requireStaffAuth(request, ["admin", "supervisor"]);
  if (!auth.ok) return auth.response;

  try {
    const body = await request.json();
    const {
      alert_id,
      action = "CONFIRM_AND_DISPATCH",
      confirmed_disease_id,
      confidence_source,
      treatment_id,
      protocol,
      assigned_crew,
      priority,
      supervisor_remarks,
      supervisor_id
    } = body;

    if (!alert_id) {
      return NextResponse.json(
        { success: false, error: "Missing required parameter: alert_id" },
        { status: 400 }
      );
    }

    const actionParams: SupervisorTriageActionParams = {
      alert_id,
      action,
      confirmed_disease_id: confirmed_disease_id ? Number(confirmed_disease_id) : undefined,
      confidence_source,
      treatment_id: treatment_id ? Number(treatment_id) : undefined,
      protocol,
      assigned_crew,
      priority,
      supervisor_remarks,
      supervisor_id
    };

    if (isPostgresEnabled()) {
      if (action === "CONFIRM_AND_DISPATCH" && (!actionParams.confirmed_disease_id || !actionParams.treatment_id)) {
        const message = "Select a disease and a treatment before dispatching.";
        return NextResponse.json({ success: false, error: message, message }, { status: 400 });
      }
      try {
        // supervisor_id from the body is ignored: the signed-in staff user is the actor.
        const result = await pgExecuteTriageAction(actionParams, { userId: auth.userId, role: auth.role, wardId: auth.wardId });
        return NextResponse.json({
          ...result,
          sql_executed: action === "CONFIRM_AND_DISPATCH"
            ? `CALL sp_confirm_diagnosis_and_dispatch_order('${alert_id}', '${auth.userId}', ${actionParams.confirmed_disease_id}, ${actionParams.treatment_id}, '${assigned_crew || "Central Emergency Arbor Unit 1"}', '${priority || "EMERGENCY"}', CURRENT_DATE + 2);`
            : `${result.acid_transaction.procedure} WHERE alert_id = '${alert_id}';`
        });
      } catch (error: any) {
        const msg = String(error?.message || "Triage execution failed");
        const status = error instanceof TriageError ? error.status : msg.includes("ATOMIC_DISPATCH_CONFLICT") ? 409 : msg.includes("ATOMIC_DISPATCH_ERROR") ? 400 : 500;
        if (status === 500) console.error("[alerts POST]", error);
        const message = msg.replace(/^ATOMIC_DISPATCH_(ERROR|CONFLICT): /, "");
        return NextResponse.json({ success: false, error: message, message }, { status });
      }
    }

    const result = executeSupervisorTriageAction(actionParams);

    return NextResponse.json({
      ...result,
      sql_executed: `CALL sp_confirm_diagnosis_and_dispatch_order('${alert_id}', '${supervisor_id || "supervisor_01"}', ${confirmed_disease_id || 1}, ${treatment_id || 1}, '${assigned_crew || "Central Unit"}', '${priority || "EMERGENCY"}', CURRENT_DATE + 2);`
    });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error.message || "Triage execution failed" },
      { status: 500 }
    );
  }
}
