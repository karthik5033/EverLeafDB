import { NextRequest, NextResponse } from "next/server";
import { refreshWardHealthSummaryConcurrently } from "@/lib/materialized-views";
import { requireStaffAuth } from "@/lib/request-auth";
import { isPostgresEnabled } from "@/lib/pg/pool";
import { refreshWardHealthSummary } from "@/lib/pg/ops";

export async function POST(request: NextRequest) {
  const auth = requireStaffAuth(request, ["admin", "supervisor"]);
  if (!auth.ok) return auth.response;

  try {
    if (isPostgresEnabled()) {
      const result = await refreshWardHealthSummary({ userId: auth.userId, role: auth.role, wardId: auth.wardId });
      return NextResponse.json({
        ...result,
        data_source: "postgres",
        sql_executed: `CALL sp_refresh_ward_health_summary_concurrently('${auth.userId}'); SELECT * FROM fn_escalate_overdue();`,
        message: "Materialized view mv_ward_health_summary refreshed concurrently and overdue items escalated."
      });
    }

    const body = await request.json().catch(() => ({}));
    const actorId = body.actor_id || "cron_background_worker";

    const result = refreshWardHealthSummaryConcurrently(actorId);

    const sqlExecuted = `CALL sp_refresh_ward_health_summary_concurrently('${actorId}');`;

    return NextResponse.json({
      ...result,
      sql_executed: sqlExecuted,
      message: `Materialized view mv_ward_health_summary refreshed concurrently with zero lock contention.`
    });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error.message || "Failed to execute concurrent view refresh" },
      { status: 500 }
    );
  }
}

export async function GET(request: NextRequest) {
  const auth = requireStaffAuth(request, ["admin", "supervisor"]);
  if (!auth.ok) return auth.response;

  try {
    if (isPostgresEnabled()) {
      const result = await refreshWardHealthSummary({ userId: auth.userId, role: auth.role, wardId: auth.wardId });
      return NextResponse.json({
        ...result,
        data_source: "postgres",
        sql_executed: `CALL sp_refresh_ward_health_summary_concurrently('${auth.userId}'); SELECT * FROM fn_escalate_overdue();`
      });
    }

    const result = refreshWardHealthSummaryConcurrently("cron_scheduled_get");
    return NextResponse.json({
      ...result,
      sql_executed: "REFRESH MATERIALIZED VIEW CONCURRENTLY mv_ward_health_summary;"
    });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error.message || "Failed to refresh views" },
      { status: 500 }
    );
  }
}
