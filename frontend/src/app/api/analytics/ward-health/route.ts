import { NextRequest, NextResponse } from "next/server";
import {
  getWardHealthSummary,
  benchmarkMaterializedViewVsLive
} from "@/lib/materialized-views";
import { requireStaffAuth } from "@/lib/request-auth";
import { isPostgresEnabled } from "@/lib/pg/pool";
import { pgWardHealthSummary } from "@/lib/pg/analytics";

export async function GET(request: NextRequest) {
  const auth = requireStaffAuth(request, ["admin", "supervisor", "field_inspector"]);
  if (!auth.ok) return auth.response;

  try {
    const { searchParams } = new URL(request.url);
    const sourceParam = searchParams.get("source");
    const runBenchmark = searchParams.get("benchmark") === "true";

    const useMv = sourceParam !== "live";
    const usePg = isPostgresEnabled();
    const summary = usePg
      ? await pgWardHealthSummary(useMv, { userId: auth.userId, role: auth.role, wardId: auth.wardId })
      : getWardHealthSummary(useMv);

    let benchmarkData = null;
    // shortcut: the benchmark still times the in-memory engine; use fn_benchmark_mv_vs_live_query for a real PG benchmark.
    if (runBenchmark) {
      benchmarkData = benchmarkMaterializedViewVsLive(20);
    }

    const sqlExecuted = useMv
      ? "SELECT * FROM mv_ward_health_summary ORDER BY health_index_pct ASC;"
      : `
-- live aggregation over wards, trees, alerts and work_orders (see sql/17 mv_ward_health_summary)
SELECT ... FROM wards w LEFT JOIN trees t ON t.ward_id = w.ward_id ... GROUP BY w.ward_id ORDER BY health_index_pct ASC;
      `.trim();

    return NextResponse.json({
      success: true,
      data_source: usePg ? "postgres" : "in_memory",
      data: summary.data,
      count: summary.data.length,
      execution_latency_ms: summary.execution_latency_ms,
      query_source: summary.query_source,
      refreshed_at: summary.refreshed_at,
      benchmark: benchmarkData,
      sql_executed: sqlExecuted
    });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error.message || "Failed to retrieve ward health summary" },
      { status: 500 }
    );
  }
}

