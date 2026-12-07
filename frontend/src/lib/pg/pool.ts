// PostgreSQL connection pool shared by API routes.
//
// The app runs against PostgreSQL + PostGIS + pgvector whenever DATABASE_URL is set.
// Without it (or with EVERLEAF_DATA_SOURCE=mock) routes fall back to the in-memory
// demo engine in src/lib/db.ts so the UI still works offline.
import { Pool, types, type PoolClient, type QueryResultRow } from "pg";

// NUMERIC and BIGINT arrive as strings by default; the UI expects numbers.
// Values here (costs, scores, counts) stay well inside double precision.
types.setTypeParser(types.builtins.NUMERIC, (v) => (v === null ? null : parseFloat(v)));
types.setTypeParser(types.builtins.INT8, (v) => (v === null ? null : parseInt(v, 10)));
// Keep DATE columns as 'YYYY-MM-DD' strings instead of local-midnight Date objects.
types.setTypeParser(types.builtins.DATE, (v) => v);

const globalForPg = globalThis as unknown as { __everleafPgPool?: Pool };

export function isPostgresEnabled(): boolean {
  return Boolean(process.env.DATABASE_URL) && process.env.EVERLEAF_DATA_SOURCE !== "mock";
}

export function getPool(): Pool {
  if (!process.env.DATABASE_URL) {
    throw new Error("DATABASE_URL is not configured");
  }
  // Reuse one pool across hot reloads in development.
  if (!globalForPg.__everleafPgPool) {
    globalForPg.__everleafPgPool = new Pool({
      connectionString: process.env.DATABASE_URL,
      // Serverless instances each hold a pool; keep it small there and use the provider's pooled URL.
      max: Number(process.env.PG_POOL_MAX || (process.env.VERCEL ? 3 : 10)),
      idleTimeoutMillis: 30_000,
      application_name: "everleafdb-web",
    });
  }
  return globalForPg.__everleafPgPool;
}

export async function query<T extends QueryResultRow = QueryResultRow>(text: string, params: unknown[] = []) {
  const started = performance.now();
  const result = await getPool().query<T>(text, params);
  return { rows: result.rows, rowCount: result.rowCount ?? 0, latencyMs: round(performance.now() - started) };
}

/** Runs `fn` inside BEGIN/COMMIT, rolling back on any error. */
export async function withTransaction<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    const value = await fn(client);
    await client.query("COMMIT");
    return value;
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

export interface AppSessionContext {
  userId?: string | null;
  role?: string | null;
  wardId?: string | null;
}

/**
 * Transaction with the RLS session variables set (sql/19_security_rbac_rls.sql reads
 * app.current_user_id / app.current_user_role / app.current_user_ward, and the audit
 * trigger records app.current_user_id). set_config(..., true) scopes them to this transaction.
 */
export async function withAppSession<T>(ctx: AppSessionContext, fn: (client: PoolClient) => Promise<T>): Promise<T> {
  return withTransaction(async (client) => {
    await client.query(
      `SELECT set_config('app.current_user_id', $1, true),
              set_config('app.current_user_role', $2, true),
              set_config('app.current_user_ward', $3, true)`,
      // RLS policies compare ward_id::TEXT, so "ward_03" is passed as "3".
      [ctx.userId ?? "", ctx.role ?? "", ctx.wardId ? String(ctx.wardId).match(/(\d+)$/)?.[1] ?? "" : ""]
    );
    // Staff requests drop to the restricted role so row-level security (sql/33) filters every
    // row to the user's ward (inspector), zone (supervisor) or city (admin).
    if (ctx.userId && ctx.role && STAFF_ROLES.has(ctx.role)) {
      await client.query("SET LOCAL ROLE everleaf_app");
    }
    return fn(client);
  });
}

const STAFF_ROLES = new Set(["admin", "supervisor", "field_inspector"]);

/** One read query under the signed-in user's data scope (ward / zone / city). */
export async function scopedQuery<T extends QueryResultRow = QueryResultRow>(
  ctx: AppSessionContext,
  text: string,
  params: unknown[] = []
) {
  const started = performance.now();
  const result = await withAppSession(ctx, (client) => client.query<T>(text, params));
  return { rows: result.rows, rowCount: result.rowCount ?? 0, latencyMs: round(performance.now() - started) };
}

/** pgvector literal for a JS number array, e.g. [0.1,0.2] -> '[0.1,0.2]'. */
export function toVectorLiteral(values: number[]): string {
  return `[${values.join(",")}]`;
}

export function round(n: number, digits = 2): number {
  const f = 10 ** digits;
  return Math.round(n * f) / f;
}
