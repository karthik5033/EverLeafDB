import { NextRequest, NextResponse } from "next/server";
import { query } from "@/lib/pg/pool";
import { requireStaffAuth } from "@/lib/request-auth";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Latest (or a given) benchmark run of the adaptive hybrid planner (sql/31).
export async function GET(request: NextRequest) {
  const auth = requireStaffAuth(request, ["admin", "supervisor", "field_inspector"]);
  if (!auth.ok) return auth.response;
  try {
    const requested = new URL(request.url).searchParams.get("run_id");
    const runs = await query<{ run_id: string; run_at: string; queries: number }>(
      `SELECT run_id, min(run_at) AS run_at, count(DISTINCT query_no)::int AS queries
       FROM hybrid_bench_results GROUP BY run_id ORDER BY min(run_at) DESC LIMIT 20`
    );
    const runId = requested && UUID_RE.test(requested) ? requested : runs.rows[0]?.run_id;
    const corpus = await query(
      `SELECT count(*)::int AS rows, count(*) FILTER (WHERE is_synthetic)::int AS synthetic,
              count(*) FILTER (WHERE NOT is_synthetic)::int AS real_photos,
              (SELECT count(*)::int FROM hybrid_grid_stats) AS grid_cells
       FROM hybrid_bench_photos`
    );
    const costModel = await query(`SELECT strategy, fixed_ms, per_unit_ms, ef_search, measured_recall, calibrated_at FROM hybrid_cost_model ORDER BY strategy`);
    if (!runId) {
      return NextResponse.json({ success: true, run: null, runs: [], corpus: corpus.rows[0], cost_model: costModel.rows });
    }
    const [summary, choices, points] = await Promise.all([
      query(`SELECT selectivity_bucket, strategy, queries::int, avg_ms::float8, p95_ms::float8, avg_recall::float8,
                    avg_recall_eps::float8, est_rel_error::float8
             FROM vw_hybrid_bench_summary WHERE run_id = $1 ORDER BY selectivity_bucket, strategy`, [runId]),
      query(`SELECT auto_choice, count(*)::int AS queries FROM hybrid_bench_results
             WHERE run_id = $1 AND strategy = 'auto' GROUP BY auto_choice ORDER BY 2 DESC`, [runId]),
      query(`SELECT query_no, radius_m, window_days, true_rows::int, est_rows, strategy, auto_choice, elapsed_ms, recall, recall_eps
             FROM hybrid_bench_results WHERE run_id = $1 ORDER BY query_no, strategy`, [runId]),
    ]);
    return NextResponse.json({
      success: true,
      run: { run_id: runId, ...runs.rows.find((r) => r.run_id === runId) },
      runs: runs.rows,
      corpus: corpus.rows[0],
      cost_model: costModel.rows,
      summary: summary.rows,
      auto_choices: choices.rows,
      points: points.rows,
    });
  } catch (error) {
    console.error("[planner/benchmark GET]", error);
    return NextResponse.json({ success: false, error: "Failed to load planner benchmark." }, { status: 500 });
  }
}

// Start a new benchmark run (admin only). Takes ~1-2 minutes for 60-90 queries.
export async function POST(request: NextRequest) {
  const auth = requireStaffAuth(request, ["admin"]);
  if (!auth.ok) return auth.response;
  try {
    const body = await request.json().catch(() => ({}));
    const n = Math.min(Math.max(Number(body.queries) || 60, 10), 150);
    const k = Math.min(Math.max(Number(body.k) || 10, 1), 50);
    const recalibrate = body.recalibrate === true;
    if (recalibrate) await query("SELECT fn_hybrid_calibrate(24)");
    const { rows, latencyMs } = await query<{ run_id: string }>("SELECT fn_hybrid_benchmark($1, $2) AS run_id", [n, k]);
    return NextResponse.json({ success: true, run_id: rows[0].run_id, queries: n, k, recalibrated: recalibrate, elapsed_ms: latencyMs });
  } catch (error) {
    console.error("[planner/benchmark POST]", error);
    return NextResponse.json({ success: false, error: "Benchmark run failed." }, { status: 500 });
  }
}
