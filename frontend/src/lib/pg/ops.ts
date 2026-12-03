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

/** CALL sp_refresh_ward_health_summary_concurrently (sql/17), which also writes an audit row. */
export async function refreshWardHealthSummary(session: AppSessionContext) {
  return withAppSession(session, async (client) => {
    const { rows } = await client.query<{ p_execution_status: string; p_rows_refreshed: number; p_duration_ms: number }>(
      "CALL sp_refresh_ward_health_summary_concurrently($1)",
      [session.userId ?? null]
    );
    const r = rows[0];
    return {
      success: r.p_execution_status === "COMPLETED",
      execution_status: r.p_execution_status,
      status: r.p_execution_status,
      rows_refreshed: r.p_rows_refreshed,
      duration_ms: r.p_duration_ms,
      refreshed_at: new Date().toISOString(),
    };
  });
}
