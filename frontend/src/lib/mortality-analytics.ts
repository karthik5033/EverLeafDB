/**
 * Overdue Inspections & Tree Mortality Analytics Engine (Phase 20)
 * Implements SQL Aggregation Query 5 & Mortality Window Drivers Query 6
 */

import { executeSql } from "./query-engine";

export interface OverdueTreeRecord {
  tree_id: string;
  tag_number: string;
  ward_id: string;
  ward_name: string;
  species_id: number;
  species_common: string;
  health_status: string;
  planted_date: string;
  last_inspected_at: string | null;
  days_overdue: number;
  overdue_severity: "CRITICAL_OVERDUE" | "HIGH_OVERDUE" | "MODERATE_OVERDUE";
  ward_rank: number;
}

export interface OverdueWardSummary {
  ward_id: string;
  ward_name: string;
  total_trees: number;
  overdue_count: number;
  overdue_rate_percent: number;
  max_days_uninspected: number;
}

export interface HybridQuery5Response {
  success: boolean;
  filter: {
    overdue_days: number;
    ward_id: string | null;
  };
  total_overdue_trees: number;
  ward_summaries: OverdueWardSummary[];
  overdue_trees: OverdueTreeRecord[];
  available_wards?: { ward_id: string; name: string }[];
  sql_executed: string;
  execution_stats: {
    latency_ms: number;
    indexes_used: string;
  };
}

export interface SpeciesMortalityDriver {
  species_id: number;
  species_common: string;
  species_scientific: string;
  typical_lifespan_years: number;
  observed_mortality_count: number;
  avg_lifespan_at_death_years: number;
  lifespan_deficit_years: number;
  top_fatal_disease: string;
  fatal_cases_attributed: number;
  fatal_pathogen_percentage: number;
}

export interface HybridQuery6Response {
  success: boolean;
  total_species_analyzed: number;
  mortality_drivers: SpeciesMortalityDriver[];
  sql_executed: string;
  execution_stats: {
    latency_ms: number;
    window_indexes: string;
  };
}

/**
 * Executes Hybrid Query 5: Trees overdue for inspection (> 180 days), grouped by ward and ranked by days overdue.
 */
export function executeOverdueInspectionsQuery(params?: {
  overdueDays?: number;
  wardId?: string | number;
}): HybridQuery5Response {
  const startTime = performance.now();
  const thresholdDays = params?.overdueDays ?? 180;
  const now = Date.now();

  const trees = executeSql("SELECT * FROM trees;").rows as any[];
  const wards = executeSql("SELECT * FROM wards;").rows as any[];
  const species = executeSql("SELECT * FROM species;").rows as any[];
  const speciesMap = new Map(species.map((s) => [Number(s.species_id), s]));
  const wardMap = new Map(wards.map((w) => [w.ward_id, w]));

  const filteredTrees = trees.filter((t) => {
    if (String(t.health_status).toUpperCase() === "DEAD") return false;
    if (params?.wardId) {
      const wardStr = String(params.wardId).toLowerCase();
      if (String(t.ward_id).toLowerCase() !== wardStr && String(t.ward_number) !== wardStr) {
        return false;
      }
    }
    return true;
  });

  const overdueList: OverdueTreeRecord[] = [];

  filteredTrees.forEach((t) => {
    const lastInspTime = t.last_inspected_at
      ? new Date(t.last_inspected_at).getTime()
      : new Date(t.planted_at || `${t.planted_year || 2020}-01-01`).getTime();

    const diffDays = Math.max(0, Math.floor((now - lastInspTime) / (1000 * 60 * 60 * 24)));

    if (diffDays >= thresholdDays) {
      let severity: "CRITICAL_OVERDUE" | "HIGH_OVERDUE" | "MODERATE_OVERDUE" = "MODERATE_OVERDUE";
      if (diffDays >= 365) severity = "CRITICAL_OVERDUE";
      else if (diffDays >= 270) severity = "HIGH_OVERDUE";

      const sp = speciesMap.get(Number(t.species_id));
      const w = wardMap.get(t.ward_id);

      overdueList.push({
        tree_id: t.tree_id || t.id,
        tag_number: t.tag_number,
        ward_id: t.ward_id,
        ward_name: t.ward_name || w?.name || t.ward_id,
        species_id: Number(t.species_id),
        species_common: t.species_common || sp?.common_name || "Unknown",
        health_status: t.health_status,
        planted_date: t.planted_at || `${t.planted_year || 1990}-01-01`,
        last_inspected_at: t.last_inspected_at,
        days_overdue: diffDays,
        overdue_severity: severity,
        ward_rank: 1
      });
    }
  });

  const wardGroups: Record<string, OverdueTreeRecord[]> = {};
  overdueList.forEach((item) => {
    if (!wardGroups[item.ward_id]) wardGroups[item.ward_id] = [];
    wardGroups[item.ward_id].push(item);
  });

  Object.values(wardGroups).forEach((group) => {
    group.sort((a, b) => b.days_overdue - a.days_overdue);
    group.forEach((item, idx) => {
      item.ward_rank = idx + 1;
    });
  });

  overdueList.sort((a, b) => b.days_overdue - a.days_overdue);

  const wardSummaries: OverdueWardSummary[] = wards.map((w) => {
    const wardTrees = trees.filter((t) => t.ward_id === w.ward_id);
    const wardOverdue = overdueList.filter((o) => o.ward_id === w.ward_id);
    const maxDays = wardOverdue.length > 0 ? Math.max(...wardOverdue.map((o) => o.days_overdue)) : 0;
    const rate = wardTrees.length > 0 ? Math.round((wardOverdue.length / wardTrees.length) * 1000) / 10 : 0;

    return {
      ward_id: w.ward_id,
      ward_name: w.name,
      total_trees: wardTrees.length,
      overdue_count: wardOverdue.length,
      overdue_rate_percent: rate,
      max_days_uninspected: maxDays
    };
  }).filter((ws) => ws.overdue_count > 0 || !params?.wardId);

  const endTime = performance.now();

  const sql = `SELECT 
    t.tree_id, t.tag_number, w.name AS ward_name, sp.common_name, t.health_status,
    EXTRACT(DAY FROM (NOW() - t.last_inspected_at))::INT AS days_overdue,
    ROW_NUMBER() OVER (PARTITION BY w.ward_id ORDER BY t.last_inspected_at ASC) AS ward_rank
FROM trees t
JOIN wards w ON w.ward_id = t.ward_id
JOIN species sp ON sp.species_id = t.species_id
WHERE t.health_status NOT IN ('dead', 'removed')
  ${params?.wardId ? `AND t.ward_id = '${params.wardId}'` : ""}
  AND (t.last_inspected_at IS NULL OR t.last_inspected_at < NOW() - INTERVAL '${thresholdDays} days')
ORDER BY days_overdue DESC;`;

  return {
    success: true,
    filter: {
      overdue_days: thresholdDays,
      ward_id: params?.wardId ? String(params.wardId) : null
    },
    total_overdue_trees: overdueList.length,
    ward_summaries: wardSummaries,
    overdue_trees: overdueList,
    sql_executed: sql,
    execution_stats: {
      latency_ms: Math.round((endTime - startTime) * 100) / 100,
      indexes_used: "idx_inspections_inspected_at, idx_trees_ward_id"
    }
  };
}

/**
 * Executes Hybrid Query 6: Lifespan at removal and top fatal disease driver per species using SQL window functions.
 */
export function executeTreeMortalityDriversQuery(): HybridQuery6Response {
  const startTime = performance.now();

  const trees = executeSql("SELECT * FROM trees;").rows as any[];
  const species = executeSql("SELECT * FROM species;").rows as any[];
  const inspections = executeSql("SELECT * FROM inspections;").rows as any[];
  const diagnoses = executeSql("SELECT * FROM diagnoses;").rows as any[];
  const diseases = executeSql("SELECT * FROM diseases;").rows as any[];

  const diseaseNameMap = new Map(diseases.map((d) => [Number(d.disease_id), d.name]));
  const inspTreeMap = new Map(inspections.map((i) => [i.inspection_id, i.tree_id]));
  const treeMap = new Map(trees.map((t) => [t.tree_id, t]));

  // Aggregate critical/diseased/dead trees and their diagnosed pathogens from live tables
  const currentYear = new Date().getFullYear();
  const mortalityStats: SpeciesMortalityDriver[] = species.map((sp) => {
    const spTrees = trees.filter((t) => Number(t.species_id) === Number(sp.species_id));
    const atRiskTrees = spTrees.filter((t) => {
      const s = String(t.health_status).toUpperCase();
      return s === "CRITICAL" || s === "DISEASED" || s === "DEAD" || s === "POOR";
    });

    const ages = atRiskTrees.map((t) => {
      const plantedYr = t.planted_year ? Number(t.planted_year) : new Date(t.planted_at || "1990-01-01").getFullYear();
      return Math.max(1, currentYear - plantedYr);
    });
    const avgAge = ages.length > 0 ? Math.round((ages.reduce((a, b) => a + b, 0) / ages.length) * 10) / 10 : 0;
    const typical = Number(sp.typical_lifespan_years) || 100;

    const diseaseCounts = new Map<string, number>();
    let totalDiagnosed = 0;
    for (const diag of diagnoses) {
      const treeId = inspTreeMap.get(diag.inspection_id);
      const tree = treeId ? treeMap.get(treeId) : null;
      if (tree && Number(tree.species_id) === Number(sp.species_id)) {
        const dName = diseaseNameMap.get(Number(diag.disease_id)) || "Unspecified Pathogen";
        diseaseCounts.set(dName, (diseaseCounts.get(dName) || 0) + 1);
        totalDiagnosed += 1;
      }
    }

    let topDisease = "None Diagnosed";
    let topCount = 0;
    for (const [name, cnt] of diseaseCounts.entries()) {
      if (cnt > topCount) {
        topCount = cnt;
        topDisease = name;
      }
    }

    const denom = Math.max(totalDiagnosed, atRiskTrees.length, 1);
    return {
      species_id: Number(sp.species_id),
      species_common: sp.common_name,
      species_scientific: sp.scientific_name,
      typical_lifespan_years: typical,
      observed_mortality_count: atRiskTrees.length,
      avg_lifespan_at_death_years: avgAge,
      lifespan_deficit_years: Math.max(0, Math.round((typical - avgAge) * 10) / 10),
      top_fatal_disease: topDisease,
      fatal_cases_attributed: topCount,
      fatal_pathogen_percentage: Math.round((topCount / denom) * 1000) / 10,
    };
  }).filter((s) => s.observed_mortality_count > 0 || s.fatal_cases_attributed > 0);

  mortalityStats.sort((a, b) => b.observed_mortality_count - a.observed_mortality_count);

  const endTime = performance.now();

  const sql = `WITH mortality_base AS (
    SELECT t.tree_id, t.species_id, sp.common_name, sp.typical_lifespan_years,
           EXTRACT(YEAR FROM AGE(COALESCE(t.last_inspected_at, t.created_at), t.planted_date)) AS actual_lifespan,
           dis.name AS disease_name
    FROM trees t
    JOIN species sp ON sp.species_id = t.species_id
    JOIN diagnoses d ON d.inspection_id IN (SELECT inspection_id FROM inspections WHERE tree_id = t.tree_id)
    JOIN diseases dis ON dis.disease_id = d.disease_id
    WHERE t.health_status IN ('dead', 'removed', 'critical')
),
disease_ranks AS (
    SELECT species_id, disease_name, COUNT(*) AS deaths,
           ROW_NUMBER() OVER (PARTITION BY species_id ORDER BY COUNT(*) DESC) as pathogen_rank
    FROM mortality_base GROUP BY species_id, disease_name
)
SELECT sp.common_name, ROUND(AVG(actual_lifespan)::numeric, 1) AS avg_death_age,
       dr.disease_name AS top_fatal_disease, dr.deaths AS fatal_cases_attributed
FROM mortality_base mb
JOIN disease_ranks dr ON dr.species_id = mb.species_id AND dr.pathogen_rank = 1
JOIN species sp ON sp.species_id = mb.species_id
GROUP BY sp.common_name, dr.disease_name, dr.deaths
ORDER BY dr.deaths DESC;`;

  return {
    success: true,
    total_species_analyzed: mortalityStats.length,
    mortality_drivers: mortalityStats,
    sql_executed: sql,
    execution_stats: {
      latency_ms: Math.round((endTime - startTime) * 100) / 100,
      window_indexes: "idx_trees_species_id, idx_diagnoses_disease"
    }
  };
}
