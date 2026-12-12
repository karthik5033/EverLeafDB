// Analytics read straight from PostgreSQL views/functions (sql/12, 13, 17, 18).
// Each function returns the same shape as its in-memory counterpart so pages need no changes.
import { scopedQuery, type AppSessionContext } from "./pool";
import type {
  ExecutiveCityKpis,
  HealthDistributionSlice,
  SpeciesBiodiversityBar,
} from "../executive-analytics";
import type { WardHealthSummaryRecord } from "../materialized-views";
import type {
  OverdueTreeRecord,
  OverdueWardSummary,
  SpeciesMortalityDriver,
} from "../mortality-analytics";
import type { TreatmentEfficacyRecord, TreatmentCategoryROI } from "../treatment-analytics";

const num = (v: unknown) => (v === null || v === undefined ? 0 : Number(v));
const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : v == null ? null : String(v));
const timed = async <T>(fn: () => Promise<T>) => {
  const start = performance.now();
  const result = await fn();
  return { result, latency_ms: Math.round((performance.now() - start) * 100) / 100 };
};

// ---------- Executive dashboard ----------

const HEALTH_LABELS: Record<string, string> = {
  healthy: "Healthy & Vigorous",
  monitor: "Under Monitoring / Moderate Stress",
  under_treatment: "Under Treatment",
  diseased: "Diseased (Active Pathogen)",
  critical: "Critical Structural / Root Decay",
  dead: "Dead Specimen (Hazard)",
};

function toWardSummary(r: Record<string, unknown>): WardHealthSummaryRecord {
  return {
    ward_id: String(r.ward_id),
    ward_name: String(r.ward_name),
    ward_zone: String(r.ward_zone ?? ""),
    total_trees: num(r.total_trees),
    healthy_trees: num(r.healthy_trees),
    critical_trees: num(r.critical_trees),
    dead_trees: num(r.dead_trees),
    avg_condition_score: num(r.avg_condition_score),
    health_index_pct: num(r.health_index_pct),
    active_alerts_count: num(r.active_alerts_count),
    active_outbreak_flag: Boolean(r.active_outbreak_flag),
    overdue_inspections_count: num(r.overdue_inspections_count),
    open_work_orders_count: num(r.open_work_orders_count),
    total_dbh_biomass_cm: num(r.total_dbh_biomass_cm),
    avg_height_m: num(r.avg_height_m),
    refreshed_at: iso(r.refreshed_at) ?? new Date().toISOString(),
  };
}

// Mirrors mv_ward_health_summary (sql/17), computed on demand for ?source=live.
const LIVE_WARD_SUMMARY_SQL = `
SELECT w.ward_id, w.name AS ward_name, w.zone AS ward_zone,
       COUNT(t.tree_id)::int AS total_trees,
       COUNT(*) FILTER (WHERE t.health_status = 'healthy')::int AS healthy_trees,
       COUNT(*) FILTER (WHERE t.health_status IN ('critical', 'diseased'))::int AS critical_trees,
       COUNT(*) FILTER (WHERE t.health_status = 'dead')::int AS dead_trees,
       COALESCE(ROUND(AVG(t.condition_score), 2), 0) AS avg_condition_score,
       COALESCE(ROUND(COUNT(*) FILTER (WHERE t.health_status = 'healthy')::numeric / NULLIF(COUNT(t.tree_id), 0) * 100, 1), 0) AS health_index_pct,
       COALESCE(SUM(a.pending_alerts), 0)::int AS active_alerts_count,
       COALESCE(SUM(a.pending_alerts), 0) >= 2 AS active_outbreak_flag,
       COUNT(*) FILTER (WHERE t.tree_id IS NOT NULL AND (t.last_inspected_at IS NULL OR t.last_inspected_at < CURRENT_DATE - INTERVAL '180 days'))::int AS overdue_inspections_count,
       COALESCE(SUM(wo.open_orders), 0)::int AS open_work_orders_count,
       COALESCE(ROUND(SUM(t.girth_cm / pi())::numeric, 1), 0) AS total_dbh_biomass_cm,
       COALESCE(ROUND(AVG(t.height_meters), 1), 0) AS avg_height_m,
       NOW() AS refreshed_at
FROM wards w
LEFT JOIN trees t ON t.ward_id = w.ward_id
LEFT JOIN (SELECT tree_id, COUNT(*) FILTER (WHERE status = 'PENDING') AS pending_alerts FROM alerts GROUP BY tree_id) a ON a.tree_id = t.tree_id
LEFT JOIN (SELECT tree_id, COUNT(*) FILTER (WHERE status IN ('PENDING', 'IN_PROGRESS', 'DISPATCHED')) AS open_orders FROM work_orders GROUP BY tree_id) wo ON wo.tree_id = t.tree_id
WHERE fn_ward_in_scope(w.ward_id)
GROUP BY w.ward_id, w.name, w.zone
ORDER BY health_index_pct ASC`;

export async function pgWardHealthSummary(useMaterializedView: boolean, ctx: AppSessionContext) {
  const { result, latency_ms } = await timed(() =>
    scopedQuery(
      ctx,
      useMaterializedView
        ? "SELECT * FROM mv_ward_health_summary WHERE fn_ward_in_scope(ward_id) ORDER BY health_index_pct ASC"
        : LIVE_WARD_SUMMARY_SQL
    )
  );
  const data = result.rows.map(toWardSummary);
  return {
    data,
    execution_latency_ms: latency_ms,
    query_source: useMaterializedView ? ("MATERIALIZED_VIEW" as const) : ("LIVE_RELATIONAL_AGGREGATION" as const),
    refreshed_at: data[0]?.refreshed_at ?? new Date().toISOString(),
  };
}

const SCOPED_EXEC_KPIS_SQL = `
SELECT
  COUNT(*)::int AS total_managed_trees,
  COUNT(DISTINCT ward_id)::int AS total_covered_wards,
  COALESCE(ROUND(COUNT(*) FILTER (WHERE health_status = 'healthy')::numeric / NULLIF(COUNT(*), 0) * 100, 1), 0) AS forest_health_index_pct,
  (SELECT COUNT(*)::int FROM alerts WHERE status = 'PENDING') AS active_contagion_alerts,
  COUNT(*) FILTER (WHERE last_inspected_at IS NULL OR last_inspected_at < CURRENT_DATE - INTERVAL '180 days')::int AS overdue_inspections_count,
  COALESCE(ROUND(SUM(girth_cm / pi())::numeric, 1), 0) AS total_canopy_biomass_dbh_cm,
  COALESCE(ROUND(AVG(condition_score), 2), 0) AS city_avg_condition_score,
  (SELECT COUNT(*)::int FROM work_orders WHERE status IN ('PENDING', 'IN_PROGRESS', 'DISPATCHED')) AS active_work_orders_count,
  COALESCE((SELECT ROUND(SUM(COALESCE(tr.actual_cost, tm.standard_cost))::numeric, 2) FROM treatment_records tr LEFT JOIN treatments tm ON tm.treatment_id = tr.treatment_id), 0) AS total_remediation_invested_usd,
  NOW() AS computed_at
FROM trees`;

const SCOPED_HEALTH_DIST_SQL = `
SELECT
  health_status,
  COUNT(*)::int AS tree_count,
  COALESCE(ROUND(COUNT(*)::numeric / NULLIF(SUM(COUNT(*)) OVER (), 0) * 100, 1), 0) AS percentage_share,
  CASE health_status
    WHEN 'healthy' THEN '#10b981'
    WHEN 'monitor' THEN '#f59e0b'
    WHEN 'under_treatment' THEN '#3b82f6'
    WHEN 'diseased' THEN '#f97316'
    WHEN 'critical' THEN '#ef4444'
    ELSE '#64748b'
  END AS status_color_hex
FROM trees
GROUP BY health_status
ORDER BY tree_count DESC`;

const SCOPED_SPECIES_BIODIV_SQL = `
SELECT
  s.species_id,
  s.common_name,
  s.scientific_name,
  COUNT(t.tree_id)::int AS population_count,
  COALESCE(ROUND(COUNT(t.tree_id)::numeric / NULLIF(SUM(COUNT(t.tree_id)) OVER (), 0) * 100, 1), 0) AS biodiversity_percentage,
  COALESCE(ROUND(AVG(t.girth_cm / pi())::numeric, 1), 0) AS avg_dbh_cm,
  COALESCE(ROUND(AVG(t.height_meters), 1), 0) AS avg_height_m,
  COUNT(*) FILTER (WHERE t.health_status IN ('diseased', 'critical', 'under_treatment'))::int AS diseased_count
FROM species s
JOIN trees t ON t.species_id = s.species_id
GROUP BY s.species_id, s.common_name, s.scientific_name
ORDER BY population_count DESC, s.common_name`;

const SCOPED_RESOLUTION_ROLLUP_SQL = `
SELECT
  'zone'::text AS rollup_level,
  NULL::int AS ward_id,
  NULL::text AS ward_number,
  NULL::text AS ward_name,
  w.zone,
  COUNT(cr.report_id)::int AS total_reports,
  COUNT(*) FILTER (WHERE cr.status NOT IN ('RESOLVED', 'REJECTED', 'DISMISSED'))::int AS open_count,
  COUNT(*) FILTER (WHERE cr.status = 'RESOLVED')::int AS resolved_count,
  COUNT(*) FILTER (WHERE cr.status = 'ESCALATED' OR COALESCE(cr.escalation_level, 0) > 0)::int AS escalated_count,
  ROUND(AVG(EXTRACT(EPOCH FROM (cr.resolved_at - cr.created_at)) / 3600.0) FILTER (WHERE cr.resolved_at IS NOT NULL)::numeric, 1)::float8 AS avg_resolution_hours,
  COUNT(*) FILTER (WHERE cr.sla_due_at IS NOT NULL AND COALESCE(cr.resolved_at, NOW()) > cr.sla_due_at)::int AS sla_breach_count
FROM citizen_reports cr
JOIN wards w ON w.ward_id = cr.ward_id
WHERE fn_ward_in_scope(w.ward_id)
GROUP BY w.zone
ORDER BY w.zone`;

export async function pgExecutiveOverview(ctx: AppSessionContext) {
  const isAdmin = ctx.role === "admin";
  const [kpiRes, citizenRes, healthRes, speciesRes, wards, rollupRes] = await Promise.all([
    scopedQuery(ctx, isAdmin ? "SELECT * FROM vw_executive_city_kpis" : SCOPED_EXEC_KPIS_SQL),
    scopedQuery<{ total: string; pending: string }>(
      ctx,
      "SELECT COUNT(*)::text AS total, COUNT(*) FILTER (WHERE status NOT IN ('RESOLVED', 'REJECTED', 'DISMISSED'))::text AS pending FROM citizen_reports"
    ),
    scopedQuery(ctx, isAdmin ? "SELECT * FROM vw_health_status_distribution" : SCOPED_HEALTH_DIST_SQL),
    scopedQuery(
      ctx,
      isAdmin
        ? "SELECT * FROM vw_species_biodiversity_distribution ORDER BY population_count DESC, common_name"
        : SCOPED_SPECIES_BIODIV_SQL
    ),
    pgWardHealthSummary(true, ctx),
    scopedQuery<{
      rollup_level: string;
      ward_id: number | null;
      ward_number: string | null;
      ward_name: string | null;
      zone: string;
      total_reports: number;
      open_count: number;
      resolved_count: number;
      escalated_count: number;
      avg_resolution_hours: number | null;
      sla_breach_count: number;
    }>(
      ctx,
      isAdmin
        ? "SELECT * FROM vw_resolution_rollup WHERE rollup_level = 'zone' ORDER BY zone"
        : SCOPED_RESOLUTION_ROLLUP_SQL
    ),
  ]);

  const k = kpiRes.rows[0] ?? {};
  const kpis: ExecutiveCityKpis = {
    total_managed_trees: num(k.total_managed_trees),
    total_covered_wards: num(k.total_covered_wards),
    forest_health_index_pct: num(k.forest_health_index_pct),
    active_contagion_alerts: num(k.active_contagion_alerts),
    overdue_inspections_count: num(k.overdue_inspections_count),
    total_canopy_biomass_dbh_cm: num(k.total_canopy_biomass_dbh_cm),
    city_avg_condition_score: num(k.city_avg_condition_score),
    active_work_orders_count: num(k.active_work_orders_count),
    total_remediation_invested_usd: num(k.total_remediation_invested_usd),
    citizen_reports_total: num(citizenRes.rows[0]?.total),
    citizen_reports_pending: num(citizenRes.rows[0]?.pending),
    computed_at: iso(k.computed_at) ?? new Date().toISOString(),
  };

  const health_distribution: HealthDistributionSlice[] = healthRes.rows.map((r) => {
    const status = String(r.health_status);
    return {
      status: status.toUpperCase(),
      label: HEALTH_LABELS[status] ?? status,
      count: num(r.tree_count),
      percentage: num(r.percentage_share),
      color_hex: String(r.status_color_hex),
    };
  });

  const species_biodiversity: SpeciesBiodiversityBar[] = speciesRes.rows.map((r) => ({
    species_id: num(r.species_id),
    common_name: String(r.common_name),
    scientific_name: String(r.scientific_name),
    population_count: num(r.population_count),
    biodiversity_percentage: num(r.biodiversity_percentage),
    avg_dbh_cm: num(r.avg_dbh_cm),
    avg_height_m: num(r.avg_height_m),
    diseased_count: num(r.diseased_count),
  }));

  return {
    kpis,
    health_distribution,
    species_biodiversity,
    ward_summaries: wards.data,
    resolution_rollup: rollupRes.rows,
  };
}

// ---------- Hybrid Query 5: overdue inspections ----------

export async function pgOverdueInspections(overdueDays: number, wardId: number | null, ctx: AppSessionContext) {
  const { result, latency_ms } = await timed(async () => {
    const trees = await scopedQuery(ctx, "SELECT * FROM fn_query5_overdue_inspections($1, $2) ORDER BY days_overdue DESC", [overdueDays, wardId]);
    const summaries = await scopedQuery(
      ctx,
      `WITH overdue AS (SELECT * FROM fn_query5_overdue_inspections($1, $2))
       SELECT w.ward_id, w.name AS ward_name,
              (SELECT COUNT(*) FROM trees t WHERE t.ward_id = w.ward_id)::int AS total_trees,
              COUNT(o.tree_id)::int AS overdue_count,
              MAX(o.days_overdue) AS max_days_uninspected
       FROM wards w JOIN overdue o ON o.ward_id = w.ward_id
       WHERE fn_ward_in_scope(w.ward_id)
       GROUP BY w.ward_id, w.name
       ORDER BY overdue_count DESC, max_days_uninspected DESC`,
      [overdueDays, wardId]
    );
    const wards = await scopedQuery(ctx, "SELECT ward_id, name FROM wards WHERE fn_ward_in_scope(ward_id) ORDER BY name");
    return { trees: trees.rows, summaries: summaries.rows, wards: wards.rows };
  });

  const overdue_trees: OverdueTreeRecord[] = result.trees.map((r) => ({
    tree_id: String(r.tree_id),
    tag_number: String(r.tag_number),
    ward_id: String(r.ward_id),
    ward_name: String(r.ward_name),
    species_id: num(r.species_id),
    species_common: String(r.species_common),
    health_status: String(r.health_status),
    planted_date: iso(r.planted_date) ?? "",
    last_inspected_at: iso(r.last_inspected_at),
    days_overdue: num(r.days_overdue),
    overdue_severity: String(r.overdue_severity) as OverdueTreeRecord["overdue_severity"],
    ward_rank: num(r.ward_rank),
  }));
  const ward_summaries: OverdueWardSummary[] = result.summaries.map((r) => ({
    ward_id: String(r.ward_id),
    ward_name: String(r.ward_name),
    total_trees: num(r.total_trees),
    overdue_count: num(r.overdue_count),
    overdue_rate_percent: num(r.total_trees) > 0 ? Math.round((num(r.overdue_count) / num(r.total_trees)) * 1000) / 10 : 0,
    max_days_uninspected: num(r.max_days_uninspected),
  }));

  return {
    success: true,
    data_source: "postgres",
    filter: { overdue_days: overdueDays, ward_id: wardId === null ? null : String(wardId) },
    total_overdue_trees: overdue_trees.length,
    ward_summaries,
    overdue_trees,
    available_wards: result.wards.map((w) => ({ ward_id: String(w.ward_id), name: String(w.name) })),
    sql_executed: `SELECT * FROM fn_query5_overdue_inspections(${overdueDays}, ${wardId ?? "NULL"}) ORDER BY days_overdue DESC;`,
    execution_stats: { latency_ms, indexes_used: "idx_trees_ward_id, idx_inspections_inspected_at" },
  };
}

// ---------- Hybrid Query 6: mortality drivers ----------

export async function pgMortalityDrivers(ctx: AppSessionContext) {
  const { result, latency_ms } = await timed(() =>
    scopedQuery(ctx, "SELECT * FROM fn_query6_tree_mortality_drivers() ORDER BY observed_mortality_count DESC")
  );
  const mortality_drivers: SpeciesMortalityDriver[] = result.rows.map((r) => ({
    species_id: num(r.species_id),
    species_common: String(r.species_common),
    species_scientific: String(r.species_scientific),
    typical_lifespan_years: num(r.typical_lifespan_years),
    observed_mortality_count: num(r.observed_mortality_count),
    avg_lifespan_at_death_years: num(r.avg_lifespan_at_death_years),
    lifespan_deficit_years: num(r.lifespan_deficit_years),
    top_fatal_disease: String(r.top_fatal_disease ?? "None recorded"),
    fatal_cases_attributed: num(r.fatal_cases_attributed),
    fatal_pathogen_percentage: num(r.fatal_pathogen_percentage),
  }));
  return {
    success: true,
    data_source: "postgres",
    total_species_analyzed: mortality_drivers.length,
    mortality_drivers,
    sql_executed: "SELECT * FROM fn_query6_tree_mortality_drivers() ORDER BY observed_mortality_count DESC;",
    execution_stats: { latency_ms, window_indexes: "idx_trees_species_id, idx_diagnoses_disease" },
  };
}

// ---------- Hybrid Query 4: treatment efficacy ----------

export async function pgTreatmentEfficacy(diseaseId: number | null, ctx: AppSessionContext) {
  const allDiseasesSql = `WITH base AS (
  SELECT * FROM fn_query4_treatment_efficacy_ranking(NULL)
)
SELECT disease_id, disease_name, severity_level, treatment_id, treatment_name, treatment_type,
       total_administered, successful_cures, failed_outcomes, success_rate_percent,
       avg_actual_cost, avg_duration_days, cost_per_cure,
       DENSE_RANK() OVER (
         ORDER BY success_rate_percent DESC, cost_per_cure ASC NULLS LAST, avg_actual_cost ASC
       ) AS roi_rank
FROM base
ORDER BY roi_rank ASC, cost_per_cure ASC NULLS LAST, disease_id ASC`;
  const singleDiseaseSql =
    "SELECT * FROM fn_query4_treatment_efficacy_ranking($1) ORDER BY roi_rank ASC, cost_per_cure ASC NULLS LAST";

  const { result, latency_ms } = await timed(async () => {
    const recs = diseaseId === null
      ? await scopedQuery(ctx, allDiseasesSql)
      : await scopedQuery(ctx, singleDiseaseSql, [diseaseId]);
    // Only diseases that actually have treatment outcomes are worth offering as filters.
    const diseases = await scopedQuery(
      ctx,
      `SELECT DISTINCT d.disease_id, d.name AS common_name
       FROM diseases d JOIN fn_query4_treatment_efficacy_ranking(NULL) q ON q.disease_id = d.disease_id
       ORDER BY common_name`
    );
    return { recs: recs.rows, diseases: diseases.rows };
  });

  const records: TreatmentEfficacyRecord[] = result.recs.map((r) => ({
    disease_id: num(r.disease_id),
    disease_name: String(r.disease_name),
    severity_level: String(r.severity_level).toUpperCase() as TreatmentEfficacyRecord["severity_level"],
    treatment_id: num(r.treatment_id),
    treatment_name: String(r.treatment_name),
    treatment_type: String(r.treatment_type) as TreatmentEfficacyRecord["treatment_type"],
    total_administered: num(r.total_administered),
    successful_cures: num(r.successful_cures),
    failed_outcomes: num(r.failed_outcomes),
    success_rate_percent: num(r.success_rate_percent),
    avg_actual_cost: num(r.avg_actual_cost),
    avg_duration_days: num(r.avg_duration_days),
    cost_per_cure: num(r.cost_per_cure),
    roi_rank: num(r.roi_rank),
  }));

  const byType = new Map<string, { apps: number; cures: number; spend: number }>();
  for (const r of records) {
    const agg = byType.get(r.treatment_type) ?? { apps: 0, cures: 0, spend: 0 };
    agg.apps += r.total_administered;
    agg.cures += r.successful_cures;
    agg.spend += r.avg_actual_cost * r.total_administered;
    byType.set(r.treatment_type, agg);
  }
  const categories: TreatmentCategoryROI[] = [...byType].map(([category, a]) => ({
    category: category as TreatmentCategoryROI["category"],
    total_applications: a.apps,
    overall_success_rate: a.apps > 0 ? Math.round((a.cures / a.apps) * 1000) / 10 : 0,
    avg_cost: a.apps > 0 ? Math.round((a.spend / a.apps) * 100) / 100 : 0,
    total_spend: Math.round(a.spend * 100) / 100,
  }));

  const totalTrees = records.reduce((s, r) => s + r.total_administered, 0);
  const totalCures = records.reduce((s, r) => s + r.successful_cures, 0);
  const totalSpend = records.reduce((s, r) => s + r.avg_actual_cost * r.total_administered, 0);
  const topRoi = [...records].sort((a, b) => b.success_rate_percent - a.success_rate_percent)[0];
  const cheapest = [...records].filter((r) => r.successful_cures > 0).sort((a, b) => a.cost_per_cure - b.cost_per_cure)[0];
  const selected = diseaseId !== null ? result.diseases.find((d) => num(d.disease_id) === diseaseId) : null;

  return {
    success: true,
    data_source: "postgres",
    selected_disease: selected ? { disease_id: num(selected.disease_id), disease_name: String(selected.common_name) } : null,
    records,
    categories,
    kpis: {
      overall_cure_rate: totalTrees > 0 ? Math.round((totalCures / totalTrees) * 1000) / 10 : 0,
      total_treated_trees: totalTrees,
      total_municipal_spend: Math.round(totalSpend * 100) / 100,
      top_roi_treatment: topRoi?.treatment_name ?? "N/A",
      lowest_cost_cure: cheapest ? `${cheapest.treatment_name} ($${cheapest.cost_per_cure}/cure)` : "N/A",
    },
    available_diseases: result.diseases.map((d) => ({ disease_id: num(d.disease_id), common_name: String(d.common_name) })),
    sql_executed:
      diseaseId === null
        ? `${allDiseasesSql};`
        : `SELECT * FROM fn_query4_treatment_efficacy_ranking(${diseaseId}) ORDER BY roi_rank ASC, cost_per_cure ASC NULLS LAST;`,
    execution_stats: { latency_ms, aggregation_indexes: "idx_treatment_records_diagnosis, idx_diagnoses_disease" },
  };
}
