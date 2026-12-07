import { NextRequest, NextResponse } from "next/server";
import { getExecutiveOverviewData } from "@/lib/executive-analytics";
import { hydrateCitizenReports } from "@/lib/citizen-reports-persistence";
import { isPostgresEnabled } from "@/lib/pg/pool";
import { pgExecutiveOverview } from "@/lib/pg/analytics";

const SQL_EXECUTED = `
-- Executive City KPIs
SELECT * FROM vw_executive_city_kpis;

-- Health Status Distribution
SELECT * FROM vw_health_status_distribution;

-- Species Biodiversity Breakdown
SELECT * FROM vw_species_biodiversity_distribution;

-- Materialized Ward Health Summary
SELECT * FROM mv_ward_health_summary ORDER BY health_index_pct ASC;

-- Zone Resolution Rollup
SELECT * FROM vw_resolution_rollup WHERE rollup_level = 'zone' ORDER BY zone;
`.trim();

export async function GET(_request: NextRequest) {
  try {
    if (isPostgresEnabled()) {
      const data = await pgExecutiveOverview();
      return NextResponse.json({ success: true, data_source: "postgres", ...data, sql_executed: SQL_EXECUTED });
    }

    hydrateCitizenReports();
    const data = getExecutiveOverviewData();
    return NextResponse.json({
      success: true,
      data_source: "in_memory",
      kpis: data.kpis,
      health_distribution: data.health_distribution,
      species_biodiversity: data.species_biodiversity,
      ward_summaries: data.ward_summaries,
      resolution_rollup: [],
      sql_executed: SQL_EXECUTED
    });
  } catch (error: any) {
    console.error("[analytics/overview]", error);
    return NextResponse.json(
      { success: false, error: error.message || "Failed to retrieve executive overview analytics" },
      { status: 500 }
    );
  }
}
