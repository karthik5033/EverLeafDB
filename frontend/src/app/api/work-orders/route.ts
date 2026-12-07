import { NextRequest, NextResponse } from "next/server";
import {
  getKanbanBoardData,
  transitionWorkOrderStatus,
  reassignWorkOrderCrew,
  WorkOrderFilterParams
} from "@/lib/work-order-engine";
import { requireStaffAuth } from "@/lib/request-auth";
import { isPostgresEnabled } from "@/lib/pg/pool";
import {
  pgKanbanBoard,
  pgTransitionWorkOrder,
  pgReassignCrew,
  pgAssignWorkOrder,
  pgInspectorAction,
  pgReviewWorkOrder,
  WorkOrderError
} from "@/lib/pg/work-orders";
import { recordAuditTrail } from "@/lib/audit";

export async function GET(request: NextRequest) {
  const auth = requireStaffAuth(request, ["admin", "supervisor", "field_inspector"]);
  if (!auth.ok) return auth.response;

  try {
    const { searchParams } = new URL(request.url);
    const assignedCrew = searchParams.get("assigned_crew") || undefined;
    const wardId = searchParams.get("ward_id") || undefined;
    const priority = searchParams.get("priority") || undefined;
    const searchQuery = searchParams.get("search_query") || undefined;

    const filters: WorkOrderFilterParams = {
      assigned_crew: assignedCrew,
      ward_id: wardId,
      priority: priority,
      search_query: searchQuery
    };

    const usePg = isPostgresEnabled();
    const boardData = usePg
      ? await pgKanbanBoard(filters, { userId: auth.userId, role: auth.role, wardId: auth.wardId })
      : getKanbanBoardData(filters);

    const sqlExecuted = `
SELECT * FROM vw_work_orders_kanban
WHERE 1=1
  ${assignedCrew && assignedCrew !== 'ALL' ? `AND assigned_crew = '${assignedCrew}'` : ''}
  ${wardId && wardId !== 'ALL' ? `AND ward_id = '${wardId}'` : ''}
  ${priority && priority !== 'ALL' ? `AND priority = '${priority}'` : ''}
ORDER BY
  CASE priority WHEN 'EMERGENCY' THEN 1 WHEN 'HIGH' THEN 2 WHEN 'STANDARD' THEN 3 ELSE 4 END ASC,
  due_date ASC;
    `.trim();

    return NextResponse.json({
      success: true,
      data_source: usePg ? "postgres" : "in_memory",
      columns: boardData.columns,
      kpis: boardData.kpis,
      all_crews: boardData.all_crews,
      all_wards: boardData.all_wards,
      sql_executed: sqlExecuted
    });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error.message || "Failed to retrieve work orders Kanban board" },
      { status: 500 }
    );
  }
}

export async function PATCH(request: NextRequest) {
  const auth = requireStaffAuth(request, ["admin", "supervisor", "field_inspector"]);
  if (!auth.ok) return auth.response;

  try {
    const body = await request.json().catch(() => ({}));
    const {
      order_id,
      new_status,
      new_crew,
      assigned_to_user_id,
      priority,
      due_date,
      action,
      inspection_id,
      review_action,
      review_comment,
      notes
    } = body;

    if (!order_id) {
      return NextResponse.json(
        { success: false, error: "Missing required parameter: order_id" },
        { status: 400 }
      );
    }

    if (isPostgresEnabled()) {
      const session = { userId: auth.userId, role: auth.role, wardId: auth.wardId };
      try {
        if (review_action === "approve" || review_action === "send_back") {
          const reviewed = await pgReviewWorkOrder(
            String(order_id),
            { review_action, review_comment: typeof review_comment === "string" ? review_comment : undefined },
            session
          );
          return NextResponse.json(reviewed);
        }
        if (action === "accept" || action === "start" || action === "complete") {
          const updated = await pgInspectorAction(
            String(order_id),
            {
              action,
              notes: typeof notes === "string" ? notes : undefined,
              inspection_id: typeof inspection_id === "string" ? inspection_id : undefined
            },
            session
          );
          return NextResponse.json(updated);
        }
        if (assigned_to_user_id) {
          const assigned = await pgAssignWorkOrder(
            String(order_id),
            {
              assigned_to_user_id: String(assigned_to_user_id),
              priority: typeof priority === "string" ? priority : undefined,
              due_date: typeof due_date === "string" ? due_date : undefined,
              notes: typeof notes === "string" ? notes : undefined
            },
            session
          );
          return NextResponse.json(assigned);
        }
        if (new_crew) {
          const reassigned = await pgReassignCrew(String(order_id), String(new_crew), session);
          return NextResponse.json({
            ...reassigned,
            sql_executed: `UPDATE work_orders SET assigned_crew = $2 WHERE order_id = $1; -- ('${order_id}', '${new_crew}')`
          });
        }
        if (new_status) {
          const result = await pgTransitionWorkOrder(String(order_id), String(new_status), notes, session);
          return NextResponse.json({
            ...result,
            sql_executed: `SELECT * FROM fn_transition_work_order_status('${order_id}', '${new_status}', '${auth.userId}', ${notes ? "$notes" : "NULL"});`
          });
        }
      } catch (error: any) {
        if (error instanceof WorkOrderError) {
          return NextResponse.json({ success: false, error: error.message }, { status: error.status });
        }
        throw error;
      }
    }

    // In-memory fallback with server-side RBAC enforcement
    if (auth.role === "field_inspector" && (new_crew || assigned_to_user_id || review_action)) {
      return NextResponse.json(
        { success: false, error: "Inspectors cannot assign or review work orders." },
        { status: 403 }
      );
    }

    if (new_crew) {
      const reassigned = reassignWorkOrderCrew(order_id, new_crew, auth.userId);
      recordAuditTrail({
        user_id: auth.userId,
        action: "UPDATE",
        table_name: "work_orders",
        record_id: String(order_id),
        new_values: { assigned_crew: new_crew }
      });
      return NextResponse.json({
        ...reassigned,
        sql_executed: `UPDATE work_orders SET assigned_crew = '${new_crew}' WHERE order_id = '${order_id}';`
      });
    }

    const targetStatus =
      action === "accept" ? "DISPATCHED" : action === "start" ? "IN_PROGRESS" : action === "complete" ? "COMPLETED" : new_status;
    if (targetStatus) {
      const result = transitionWorkOrderStatus(order_id, targetStatus, auth.userId, notes);
      recordAuditTrail({
        user_id: auth.userId,
        action: "UPDATE",
        table_name: "work_orders",
        record_id: String(order_id),
        new_values: { status: targetStatus, notes: notes ?? null }
      });
      return NextResponse.json({
        ...result,
        sql_executed: `SELECT * FROM fn_transition_work_order_status('${order_id}', '${targetStatus}', '${auth.userId}', ${notes ? `'${notes}'` : 'NULL'});`
      });
    }

    return NextResponse.json(
      { success: false, error: "Either new_status or new_crew must be specified." },
      { status: 400 }
    );
  } catch (error: any) {
    console.error("[work-orders PATCH]", error);
    return NextResponse.json(
      { success: false, error: error.message || "Failed to update work order" },
      { status: 500 }
    );
  }
}
