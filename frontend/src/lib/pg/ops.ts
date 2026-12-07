// Operational helpers: connection status and materialized view refresh.
import { query, withAppSession, type AppSessionContext } from "./pool";

export async function databaseStatus() {
  const { rows, latencyMs } = await query<{
    version: string;
    database: string;
    postgis: string | null;
    vector: string | null;
    migrations: number;
    trees: number;
  }>(`
    SELECT current_setting('server_version') AS version,
           current_database()                AS database,
           (SELECT extversion FROM pg_extension WHERE extname = 'postgis') AS postgis,
           (SELECT extversion FROM pg_extension WHERE extname = 'vector')  AS vector,
           (SELECT COUNT(*) FROM schema_migrations)                       AS migrations,
           (SELECT COUNT(*) FROM trees)                                   AS trees`);
  return { ...rows[0], latency_ms: latencyMs };
}

/** CALL sp_refresh_ward_health_summary_concurrently (sql/17) and fn_escalate_overdue() (sql/30). */
export async function refreshWardHealthSummary(session: AppSessionContext) {
  // System job: REFRESH needs the view owner, so run without the scoped role (callers check auth);
  // the user id is still set for the audit trail.
  return withAppSession({ userId: session.userId }, async (client) => {
    const { rows } = await client.query<{ p_execution_status: string; p_rows_refreshed: number; p_duration_ms: number }>(
      "CALL sp_refresh_ward_health_summary_concurrently($1)",
      [session.userId ?? null]
    );
    const escRes = await client.query<{ escalated_reports_count: number; flagged_work_orders_count: number }>(
      "SELECT escalated_reports_count, flagged_work_orders_count FROM fn_escalate_overdue()"
    );
    const r = rows[0];
    const esc = escRes.rows[0] ?? { escalated_reports_count: 0, flagged_work_orders_count: 0 };
    return {
      success: r.p_execution_status === "COMPLETED",
      execution_status: r.p_execution_status,
      status: r.p_execution_status,
      rows_refreshed: r.p_rows_refreshed,
      duration_ms: r.p_duration_ms,
      escalated_reports_count: esc.escalated_reports_count,
      flagged_work_orders_count: esc.flagged_work_orders_count,
      refreshed_at: new Date().toISOString(),
    };
  });
}
