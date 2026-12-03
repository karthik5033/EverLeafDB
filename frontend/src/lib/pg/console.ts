// SQL console backend for /console when PostgreSQL is configured.
// Statements run in a READ ONLY transaction with a statement timeout, so the console can
// explore the live schema (including EXPLAIN ANALYZE) without changing data.
import type { ExplainPlan, ExplainPlanStep, QueryResult } from "@/lib/query-engine";
import { getPool } from "./pool";

const STATEMENT_TIMEOUT_MS = 5000;
const MAX_ROWS = 500;

// Console presets use $query_vector / $specimen_vector as a stand-in for a symptom embedding.
// Substitute the newest stored image embedding so the statements run as written.
const VECTOR_PLACEHOLDER = /\$[a-z_]*vector\b/gi;
const SAMPLE_VECTOR = "(SELECT image_embedding FROM inspection_images WHERE image_embedding IS NOT NULL ORDER BY captured_at DESC LIMIT 1)";

interface PlanNode {
  "Node Type": string;
  "Relation Name"?: string;
  "Index Name"?: string;
  "Filter"?: string;
  "Index Cond"?: string;
  "Join Filter"?: string;
  "Hash Cond"?: string;
  "Sort Key"?: string[];
  "Plan Rows"?: number;
  "Actual Rows"?: number;
  "Total Cost"?: number;
  "Shared Hit Blocks"?: number;
  "Shared Read Blocks"?: number;
  Plans?: PlanNode[];
}

function flattenPlan(node: PlanNode, out: ExplainPlanStep[] = []): ExplainPlanStep[] {
  for (const child of node.Plans ?? []) flattenPlan(child, out);
  out.push({
    stage: node["Relation Name"] ? `${node["Node Type"]} on ${node["Relation Name"]}` : node["Node Type"],
    method: node["Index Name"] ?? node["Node Type"],
    condition: node["Index Cond"] ?? node["Hash Cond"] ?? node["Join Filter"] ?? node.Filter ?? node["Sort Key"]?.join(", ") ?? "",
    rows_in: node["Plan Rows"] ?? 0,
    rows_out: node["Actual Rows"] ?? 0,
    cost: String(node["Total Cost"] ?? ""),
  });
  return out;
}

function emptyPlan(): ExplainPlan {
  return {
    planning_time_ms: 0,
    execution_time_ms: 0,
    speedup: "n/a",
    steps: [],
    buffer_cache: { gist_cache_hit: "n/a", vector_recall: "n/a", shared_hit_blocks: 0, read_blocks: 0 },
  };
}

export async function executeConsoleSql(rawQuery: string): Promise<QueryResult> {
  const sql = rawQuery.replace(VECTOR_PLACEHOLDER, SAMPLE_VECTOR);
  const client = await getPool().connect();
  const started = performance.now();
  try {
    await client.query("BEGIN READ ONLY");
    await client.query(`SET LOCAL statement_timeout = ${STATEMENT_TIMEOUT_MS}`);

    const raw = await client.query(sql);
    // Multi-statement input returns one result per statement; show the last.
    const result = Array.isArray(raw) ? raw[raw.length - 1] : raw;
    const elapsed = Math.round((performance.now() - started) * 100) / 100;

    let explain = emptyPlan();
    const single = !sql.trim().replace(/;\s*$/, "").includes(";");
    if (single && /^\s*(select|with)\b/i.test(sql)) {
      const plan = await client.query(`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${sql.trim().replace(/;\s*$/, "")}`);
      const root = plan.rows[0]["QUERY PLAN"][0] as { Plan: PlanNode; "Planning Time": number; "Execution Time": number };
      const steps = flattenPlan(root.Plan);
      const indexes = steps.map((s) => s.method).filter((m) => m.startsWith("idx_"));
      explain = {
        planning_time_ms: root["Planning Time"],
        execution_time_ms: root["Execution Time"],
        speedup: indexes.length ? `index scans: ${[...new Set(indexes)].join(", ")}` : "sequential plan",
        steps,
        buffer_cache: {
          gist_cache_hit: indexes.some((i) => i.includes("gist")) ? "used" : "not used",
          vector_recall: indexes.some((i) => i.includes("hnsw")) ? "HNSW (approximate)" : "exact",
          shared_hit_blocks: root.Plan["Shared Hit Blocks"] ?? 0,
          read_blocks: root.Plan["Shared Read Blocks"] ?? 0,
        },
      };
    }
    await client.query("COMMIT");

    const rows = (result.rows ?? []).slice(0, MAX_ROWS).map((row: Record<string, unknown>) => {
      // Vectors and geometries are long; trim them so the grid stays readable.
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(row)) {
        out[k] = typeof v === "string" && v.length > 160 ? `${v.slice(0, 157)}...` : v;
      }
      return out;
    });

    return {
      success: true,
      query: rawQuery,
      elapsed_ms: elapsed,
      row_count: result.rowCount ?? rows.length,
      columns: (result.fields ?? []).map((f: { name: string }) => f.name),
      rows,
      explain_plan: explain,
      message: (result.rowCount ?? 0) > MAX_ROWS ? `Showing first ${MAX_ROWS} rows.` : undefined,
    };
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    const pgErr = err as { message: string; code?: string };
    const readOnly = pgErr.code === "25006";
    return {
      success: false,
      query: rawQuery,
      elapsed_ms: Math.round((performance.now() - started) * 100) / 100,
      row_count: 0,
      columns: [],
      rows: [],
      explain_plan: emptyPlan(),
      error: readOnly
        ? "The SQL console is read-only against the live database. Use the app's forms or psql for writes."
        : `${pgErr.code ? `[${pgErr.code}] ` : ""}${pgErr.message}`,
    };
  } finally {
    client.release();
  }
}
