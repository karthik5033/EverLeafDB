import { NextRequest, NextResponse } from "next/server";
import { getAuditLogs, AUDIT_STORE, computeJsonbDiff } from "@/lib/audit";
import { requireStaffAuth } from "@/lib/request-auth";
import { isPostgresEnabled, scopedQuery } from "@/lib/pg/pool";

export async function GET(request: NextRequest) {
  const auth = requireStaffAuth(request, ["admin"]);
  if (!auth.ok) return auth.response;

  const { searchParams } = new URL(request.url);
  const tableName = searchParams.get("table_name") || undefined;
  const recordId = searchParams.get("record_id") || undefined;
  const action = searchParams.get("action") || undefined;
  const limit = searchParams.get("limit") ? parseInt(searchParams.get("limit")!, 10) : 50;

  const safeLimit = Number.isInteger(limit) && limit > 0 ? Math.min(limit, 500) : 50;
  const ctx = { userId: auth.userId, role: auth.role, wardId: auth.wardId };

  if (isPostgresEnabled()) {
    try {
      const where: string[] = [];
      const params: unknown[] = [];
      if (tableName) { params.push(tableName.toLowerCase()); where.push(`lower(table_name) = $${params.length}`); }
      if (recordId) { params.push(recordId); where.push(`record_id::text = $${params.length}`); }
      if (action) { params.push(action.toUpperCase()); where.push(`upper(action) = $${params.length}`); }
      const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";
      const [rows, total] = await Promise.all([
        scopedQuery(
          ctx,
          `SELECT log_id, user_id, action, table_name, record_id, old_values, new_values, performed_at
           FROM audit_log ${whereSql} ORDER BY performed_at DESC, log_id DESC LIMIT ${safeLimit}`,
          params
        ),
        scopedQuery<{ n: string }>(ctx, "SELECT COUNT(*)::text AS n FROM audit_log"),
      ]);
      const audit_logs = rows.rows.map((r) => ({
        log_id: Number(r.log_id),
        user_id: r.user_id,
        action: r.action,
        table_name: r.table_name,
        record_id: r.record_id,
        old_values: r.old_values,
        new_values: r.new_values,
        performed_at: r.performed_at instanceof Date ? r.performed_at.toISOString() : String(r.performed_at),
        diff: computeJsonbDiff(r.old_values, r.new_values),
      }));
      return NextResponse.json({
        success: true,
        data_source: "postgres",
        count: audit_logs.length,
        total_stored: Number(total.rows[0].n),
        sql_executed: `SELECT log_id, user_id, action, table_name, record_id, old_values, new_values, performed_at FROM audit_log ${whereSql} ORDER BY performed_at DESC LIMIT ${safeLimit};`,
        audit_logs
      });
    } catch (error) {
      console.error("[audit GET]", error);
      return NextResponse.json({ success: false, error: "Failed to read audit_log" }, { status: 500 });
    }
  }

  const logs = getAuditLogs({ table_name: tableName, record_id: recordId, action, limit: safeLimit });

  const enrichedLogs = logs.map((log) => ({
    ...log,
    diff: computeJsonbDiff(log.old_values, log.new_values)
  }));

  return NextResponse.json({
    success: true,
    count: enrichedLogs.length,
    total_stored: AUDIT_STORE.length,
    sql_executed: `SELECT log_id, user_id, action, table_name, record_id, old_values, new_values, performed_at FROM audit_log ${
      tableName ? `WHERE table_name = '${tableName}'` : ""
    } ORDER BY performed_at DESC LIMIT ${limit};`,
    audit_logs: enrichedLogs
  });
}

