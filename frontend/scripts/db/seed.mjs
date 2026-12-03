// Loads the demo dataset the UI has been showing (src/lib/db.ts mock + public/data/everleaf_database.json)
// into the real PostgreSQL schema created by `npm run db:migrate`.
//
//   npm run db:seed
//
// Taxonomy (species, diseases, treatments) and the 10 core wards come from sql/04 and sql/05.
// This script replaces all operational data (users, trees, inspections, images, diagnoses,
// treatment records, work orders, alerts, citizen reports, audit log) on every run.
//
// Run through `node --experimental-strip-types` (see package.json) so it can import the TS seed modules.
import fs from "node:fs";
import path from "node:path";
import { FRONTEND_DIR, connect, checkExtensions } from "./env.mjs";
import { importPhotos } from "./import-photos.mjs";
import { WARDS as MOCK_WARDS, TREES as MOCK_TREES, INSPECTIONS as MOCK_INSPECTIONS, ALERTS as MOCK_ALERTS, WORK_ORDERS as MOCK_WORK_ORDERS } from "../../src/lib/db.ts";
import { EXTENDED_BBMP_WARDS } from "../../src/lib/extended-wards.ts";
import { SYSTEM_USERS } from "../../src/lib/auth-rbac.ts";

const dataset = JSON.parse(fs.readFileSync(path.join(FRONTEND_DIR, "public", "data", "everleaf_database.json"), "utf8"));

// ---------------------------------------------------------------------------
// Value mappings: dataset vocabulary -> schema enums / taxonomy
// ---------------------------------------------------------------------------
const wardIdFromCode = (code) => {
  const m = String(code ?? "").match(/(\d+)$/);
  return m ? Number(m[1]) : null;
};
const ROLE = { admin: "admin", supervisor: "supervisor", dispatcher: "supervisor", arborist: "field_inspector", inspector: "field_inspector" };
const BODY_PART = { FOLIAGE: "leaf", LEAF: "leaf", LOWER: "canopy", CANOPY: "canopy", CAMBIUM: "bark", BARK: "bark", VASCULAR: "trunk", HEARTWOOD: "trunk", TRUNK: "trunk", ROOT: "root" };
const WO_PRIORITY = { P1_EMERGENCY: "EMERGENCY", P2_ELEVATED: "HIGH", P3_STANDARD: "STANDARD", P4_LOW: "LOW" };
const WO_STATUS = { SCHEDULED: "DISPATCHED" };
const ALERT_STATUS = { OPEN: "PENDING", ACKNOWLEDGED: "REVIEWED", RESOLVED: "ACTIONED" };
const ALERT_SEVERITY = { RED_CRITICAL: "CRITICAL", ORANGE_HIGH: "HIGH", WARNING: "MEDIUM", INFO: "LOW" };
const OUTCOME = { MONITORING: "ONGOING" };
const HAZARD = { FALLEN_BRANCH: "FALLING_BRANCH", STORM_DAMAGE: "FALLING_BRANCH", DEAD_CANOPY: "DEAD_TREE_HAZARD", ROOT_HEAVE: "ROOT_EXCAVATION_DAMAGE", LEANING_TREE: "OTHER" };
const REPORT_STATUS = { SUBMITTED: "PENDING_TRIAGE", TRIAGED: "INVESTIGATING", INSPECTED: "INVESTIGATING", WORK_ORDER_DISPATCHED: "ACTIONED" };
// Dataset disease names -> canonical names seeded by sql/04_seed_taxonomy.sql
const DISEASE_ALIAS = {
  "Powdery Mildew Necrosis": "Powdery Mildew",
  "Anthracnose Foliar Blight": "Anthracnose Leaf Blight",
  "Sooty Mold Epiphyte": "Sooty Mold Infestation",
  "Leaf Rust Pustules": "Puccinia Foliar Rust",
};
const TREATMENT_TYPE = { CHEMICAL: "chemical", BIOLOGICAL: "biological", PRUNING: "pruning", MECHANICAL: "pruning", CULTURAL: "soil_amendment", SOIL: "soil_amendment" };

const closeRing = (ring) => {
  const [first, last] = [ring[0], ring[ring.length - 1]];
  return first[0] === last[0] && first[1] === last[1] ? ring : [...ring, first];
};
const polygonWkt = (ring) => `POLYGON((${closeRing(ring).map(([lng, lat]) => `${lng} ${lat}`).join(", ")}))`;
const squareAround = (lat, lng, areaSqKm) => {
  const half = Math.sqrt(areaSqKm) / 2;
  const dLat = half / 111.32;
  const dLng = half / (111.32 * Math.cos((lat * Math.PI) / 180));
  return [[lng - dLng, lat - dLat], [lng + dLng, lat - dLat], [lng + dLng, lat + dLat], [lng - dLng, lat + dLat]];
};
const clampScore = (n) => Math.min(5, Math.max(1, Math.round(Number(n) || 3)));
const addHours = (iso, h) => new Date(new Date(iso).getTime() + h * 3600_000).toISOString();

const client = await connect();
const stats = {};
const count = (k) => (stats[k] = (stats[k] ?? 0) + 1);

try {
  await checkExtensions(client);
  const { rows: migrated } = await client.query("SELECT to_regclass('public.trees') AS t");
  if (!migrated[0].t) {
    console.error("Schema not found. Run `npm run db:migrate` first.");
    process.exit(1);
  }

  await client.query("BEGIN");
  await client.query(`TRUNCATE audit_log, alerts, work_orders, treatment_records, diagnoses, inspection_images,
                      image_blobs, inspections, citizen_reports, trees, users RESTART IDENTITY CASCADE`);

  // -------------------------------------------------------------------------
  // Wards: zones for the core 10, synthesized boundaries for dataset-only wards, outer BBMP wards
  // -------------------------------------------------------------------------
  for (const w of MOCK_WARDS) {
    await client.query("UPDATE wards SET zone = $2, canopy_cover_percent = $3 WHERE ward_id = $1", [wardIdFromCode(w.ward_id), w.zone, w.canopy_cover_percent]);
  }
  for (const w of dataset.wards) {
    const id = wardIdFromCode(w.ward_id);
    const exists = (await client.query("SELECT 1 FROM wards WHERE ward_id = $1", [id])).rowCount;
    if (exists) {
      await client.query("UPDATE wards SET zone = COALESCE(zone, $2), canopy_cover_percent = COALESCE(canopy_cover_percent, $3) WHERE ward_id = $1", [id, w.zone, w.canopy_cover_percent]);
      continue;
    }
    // The dataset only carries a centroid and an area, so the boundary is an equal-area square.
    await client.query(
      `INSERT INTO wards (ward_id, ward_number, name, zone, boundary_geom, area_sq_km, canopy_cover_percent)
       VALUES ($1, $2, $3, $4, ST_GeomFromText($5, 4326), $6, $7)`,
      [id, `WARD-${String(id).padStart(2, "0")}`, w.name, w.zone, polygonWkt(squareAround(w.center_lat, w.center_lng, w.area_sq_km)), w.area_sq_km, w.canopy_cover_percent]
    );
    count("wards (synthesized boundary)");
  }
  for (const w of EXTENDED_BBMP_WARDS) {
    // Yelahanka's BBMP number (1) collides with the core ward 1, so outer wards get ids >= 150.
    const id = w.ward_number < 50 ? 200 + w.ward_number : w.ward_number;
    await client.query(
      `INSERT INTO wards (ward_id, ward_number, name, zone, boundary_geom, area_sq_km)
       VALUES ($1, $2, $3, $4, ST_GeomFromText($5, 4326), fn_calculate_ward_area_sq_km(ST_GeomFromText($5, 4326)))
       ON CONFLICT (ward_id) DO UPDATE SET name = EXCLUDED.name, zone = EXCLUDED.zone, boundary_geom = EXCLUDED.boundary_geom`,
      [id, `BBMP-${String(w.ward_number).padStart(3, "0")}`, w.name, w.zone, polygonWkt(w.polygon)]
    );
    count("wards (outer BBMP)");
  }
  await client.query("SELECT setval('wards_ward_id_seq', (SELECT MAX(ward_id) FROM wards))");

  // -------------------------------------------------------------------------
  // Taxonomy lookups (diseases / treatments by name)
  // -------------------------------------------------------------------------
  const diseaseIdByName = new Map((await client.query("SELECT disease_id, name FROM diseases")).rows.map((r) => [r.name, r.disease_id]));
  const diseaseMap = new Map();
  for (const d of dataset.diseases) {
    const id = diseaseIdByName.get(DISEASE_ALIAS[d.common_name] ?? d.common_name);
    if (!id) throw new Error(`No taxonomy match for dataset disease "${d.common_name}"`);
    diseaseMap.set(d.disease_id, id);
  }

  const treatments = (await client.query("SELECT treatment_id, name FROM treatments")).rows;
  const treatmentMap = new Map();
  for (const t of dataset.treatments) {
    const prefix = t.name.slice(0, 25).toLowerCase();
    let match = treatments.find((x) => x.name.toLowerCase().startsWith(prefix));
    if (!match) {
      const { rows } = await client.query(
        `INSERT INTO treatments (name, treatment_type, standard_cost, typical_duration_days)
         VALUES ($1, $2, $3, $4) ON CONFLICT (name) DO UPDATE SET name = EXCLUDED.name RETURNING treatment_id, name`,
        [t.name, TREATMENT_TYPE[t.treatment_type] ?? "chemical", t.unit_cost_usd, t.cure_window_days]
      );
      match = rows[0];
      treatments.push(match);
      count("treatments (added from dataset)");
    }
    treatmentMap.set(t.treatment_id, match.treatment_id);
  }

  // -------------------------------------------------------------------------
  // Users: dataset staff plus any inspector ids referenced by the mock records
  // -------------------------------------------------------------------------
  const userMap = new Map();
  const upsertUser = async (legacyId, { name, role = "field_inspector", email, wardCode } = {}) => {
    if (userMap.has(legacyId)) return userMap.get(legacyId);
    const wardId = wardIdFromCode(wardCode);
    const validWard = wardId && (await client.query("SELECT 1 FROM wards WHERE ward_id = $1", [wardId])).rowCount ? wardId : null;
    const { rows } = await client.query(
      `INSERT INTO users (username, email, password_hash, role, assigned_ward_id)
       VALUES ($1, $2, '!disabled', $3, $4) RETURNING user_id`,
      [legacyId, email ?? `${legacyId}@everleaf.local`, role, validWard]
    );
    userMap.set(legacyId, rows[0].user_id);
    count("users");
    return rows[0].user_id;
  };
  for (const u of dataset.users) {
    await upsertUser(u.user_id, { name: u.name, role: ROLE[u.role] ?? "field_inspector", email: u.email, wardCode: u.ward_id });
  }
  // App login accounts keep their fixed UUIDs so audit_log.user_id (FK -> users) and the
  // RLS session variables set by API routes resolve to real rows.
  for (const u of SYSTEM_USERS) {
    await client.query(
      `INSERT INTO users (user_id, username, email, password_hash, role, assigned_ward_id)
       VALUES ($1, $2, $3, '!disabled', $4, $5)`,
      [u.user_id, u.username, u.email, u.role, wardIdFromCode(u.assigned_ward_id)]
    );
    userMap.set(u.user_id, u.user_id);
    count("users (app login accounts)");
  }
  const fallbackSupervisor = await upsertUser("usr_supervisor_01", { role: "supervisor" });

  // -------------------------------------------------------------------------
  // Trees: mock records take precedence over dataset rows with the same id (same as the app)
  // -------------------------------------------------------------------------
  const mockIds = new Set(MOCK_TREES.map((t) => t.tree_id));
  const allTrees = [...MOCK_TREES, ...dataset.trees.filter((t) => !mockIds.has(t.tree_id))];
  const treeMap = new Map();
  const treeState = [];
  const skipped = [];

  for (const t of allTrees) {
    const declared = wardIdFromCode(t.ward_id);
    // chk_tree_within_ward: use the declared ward if it contains the point, otherwise the ward that does.
    const { rows: wardRows } = await client.query(
      `SELECT ward_id FROM wards
        WHERE ST_Contains(boundary_geom, ST_SetSRID(ST_Point($1, $2), 4326))
        ORDER BY (ward_id = $3) DESC, ST_Area(boundary_geom) ASC LIMIT 1`,
      [t.longitude, t.latitude, declared]
    );
    if (!wardRows.length) {
      skipped.push(`${t.tree_id} (${t.latitude}, ${t.longitude})`);
      continue;
    }
    if (wardRows[0].ward_id !== declared) count("trees (reassigned to containing ward)");

    const planted = t.planted_at ?? (t.planted_year ? `${t.planted_year}-06-01` : "2000-01-01");
    const status = String(t.health_status).toLowerCase();
    const { rows } = await client.query(
      `INSERT INTO trees (tag_number, species_id, ward_id, location_geom, planted_date, height_meters, girth_cm,
                          canopy_spread_m, health_status, condition_score, created_at)
       VALUES ($1, COALESCE((SELECT species_id FROM species WHERE scientific_name = $13),
                            (SELECT species_id FROM species WHERE species_id = $2), 1), $3,
               ST_SetSRID(ST_Point($4, $5), 4326), $6, $7, $8, $9, $10, $11, COALESCE($12::timestamptz, now()))
       RETURNING tree_id`,
      [t.tag_number, t.species_id, wardRows[0].ward_id, t.longitude, t.latitude, planted, t.height_m,
       Math.round(t.dbh_cm * Math.PI * 100) / 100, t.canopy_spread_m ?? null, status, clampScore(t.condition_score), t.created_at ?? null,
       // Mock records carry a species label that can disagree with their species_id; the name wins.
       t.species_scientific ?? null]
    );
    treeMap.set(t.tree_id, rows[0].tree_id);
    treeState.push({ id: rows[0].tree_id, status, score: clampScore(t.condition_score), lastInspected: t.last_inspected_at });
    count("trees");
  }

  // -------------------------------------------------------------------------
  // Inspections (chronological so the last-inspected trigger sees them in order)
  // -------------------------------------------------------------------------
  const inspections = [
    ...dataset.inspections.map((i) => ({ id: i.inspection_id, tree: i.tree_id, inspector: i.inspector_id, at: i.inspection_date, score: i.crown_vigor_score, notes: i.notes })),
    ...MOCK_INSPECTIONS.map((i) => ({ id: i.inspection_id, tree: i.tree_id, inspector: i.inspector_id, at: i.inspected_at, score: i.condition_score, notes: i.symptom_notes, photo: i.photo_url, organ: i.organ })),
  ].sort((a, b) => a.at.localeCompare(b.at));

  const inspectionMap = new Map();
  const latestInspectionByTree = new Map();
  for (const i of inspections) {
    const treeId = treeMap.get(i.tree);
    if (!treeId) continue;
    const inspectorId = await upsertUser(i.inspector);
    const { rows } = await client.query(
      `INSERT INTO inspections (tree_id, inspector_id, inspected_at, condition_score, field_notes)
       VALUES ($1, $2, $3, $4, $5) RETURNING inspection_id`,
      [treeId, inspectorId, i.at, clampScore(i.score), i.notes]
    );
    inspectionMap.set(i.id, rows[0].inspection_id);
    latestInspectionByTree.set(i.tree, rows[0].inspection_id);
    count("inspections");
  }

  // Images go in before diagnoses, so the risk-detection trigger has no confirmed precedents
  // to match against and the dataset's own alerts stay authoritative.
  for (const img of dataset.inspection_images) {
    const inspectionId = inspectionMap.get(img.inspection_id);
    if (!inspectionId) continue;
    await client.query(
      `INSERT INTO inspection_images (inspection_id, file_path, body_part, image_embedding, captured_at)
       VALUES ($1, $2, $3, $4::vector, $5)`,
      [inspectionId, img.file_path, BODY_PART[img.body_part] ?? "leaf", img.image_embedding, img.captured_at]
    );
    count("inspection_images");
  }

  // Photo bytes live in PostgreSQL: copy each referenced file from public/ into image_blobs.
  const photos = await importPhotos(client);
  stats["image_blobs (photo bytes in PostgreSQL)"] = photos.distinctFiles;
  if (photos.missing.length) console.warn(`Photo files not found under public/: ${photos.missing.join(", ")}`);

  const diagnosisMap = new Map();
  for (const d of dataset.diagnoses) {
    const inspectionId = inspectionMap.get(d.inspection_id);
    if (!inspectionId) continue;
    const { rows } = await client.query(
      `INSERT INTO diagnoses (inspection_id, disease_id, confirmed_by_id, confidence_source, similarity_score, diagnosed_at)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING diagnosis_id`,
      [inspectionId, diseaseMap.get(d.disease_id), await upsertUser(d.confirmed_by_id), d.confidence_source, d.similarity_score, d.diagnosed_at]
    );
    diagnosisMap.set(d.diagnosis_id, rows[0].diagnosis_id);
    count("diagnoses");
  }

  for (const r of dataset.treatment_records) {
    const diagnosisId = diagnosisMap.get(r.diagnosis_id);
    if (!diagnosisId) continue;
    const outcome = OUTCOME[r.outcome_status] ?? r.outcome_status;
    const start = r.application_date.slice(0, 10);
    const finished = outcome === "SUCCESSFUL" || outcome === "FAILED" || outcome === "PARTIAL";
    await client.query(
      `INSERT INTO treatment_records (diagnosis_id, treatment_id, start_date, end_date, outcome_status, actual_cost, inspector_remarks)
       VALUES ($1, $2, $3::date, CASE WHEN $4 THEN $3::date + (SELECT typical_duration_days FROM treatments WHERE treatment_id = $2) END, $5, $6, $7)`,
      [diagnosisId, treatmentMap.get(r.treatment_id), start, finished, outcome, r.cost_usd, r.notes]
    );
    count("treatment_records");
  }

  // -------------------------------------------------------------------------
  // Work orders and alerts
  // -------------------------------------------------------------------------
  const wardSupervisor = async (treeUuid) => {
    const { rows } = await client.query(
      `SELECT u.user_id FROM users u JOIN trees t ON t.ward_id = u.assigned_ward_id
        WHERE t.tree_id = $1 ORDER BY (u.role = 'supervisor') DESC LIMIT 1`,
      [treeUuid]
    );
    return rows[0]?.user_id ?? fallbackSupervisor;
  };

  for (const wo of dataset.work_orders) {
    const treeId = treeMap.get(wo.tree_id);
    if (!treeId) continue;
    await client.query(
      `INSERT INTO work_orders (tree_id, assigned_to_user_id, priority, status, due_date, assigned_crew, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [treeId, await wardSupervisor(treeId), WO_PRIORITY[wo.priority] ?? "MEDIUM", WO_STATUS[wo.status] ?? wo.status,
       wo.target_completion_date, wo.crew_lead, wo.created_at]
    );
    count("work_orders");
  }
  for (const wo of MOCK_WORK_ORDERS) {
    const treeId = treeMap.get(wo.tree_id);
    if (!treeId) continue;
    await client.query(
      `INSERT INTO work_orders (tree_id, assigned_to_user_id, priority, status, due_date, assigned_crew, cost_estimate_usd, closed_at, created_at)
       VALUES ($1, $2, $3, $4, $5::date, $6, $7, $8, $9)`,
      [treeId, await wardSupervisor(treeId), wo.priority, wo.status, addHours(wo.dispatched_at, wo.sla_hours),
       wo.assigned_crew, wo.cost_estimate_usd, wo.closed_at ?? null, wo.dispatched_at]
    );
    count("work_orders");
  }

  const alerts = [
    ...dataset.alerts.map((a) => ({ tree: a.tree_id, reason: a.detected_disease, score: a.confidence_score, severity: ALERT_SEVERITY[a.alert_level] ?? "HIGH", status: ALERT_STATUS[a.triage_status] ?? "PENDING", at: a.created_at })),
    ...MOCK_ALERTS.map((a) => ({ tree: a.tree_id, reason: a.detected_disease, score: a.cosine_similarity, severity: ALERT_SEVERITY[a.severity] ?? a.severity, status: a.status, at: a.created_at })),
  ];
  for (const a of alerts) {
    const treeId = treeMap.get(a.tree);
    const inspectionId = latestInspectionByTree.get(a.tree);
    if (!treeId || !inspectionId) continue;
    await client.query(
      `INSERT INTO alerts (tree_id, inspection_id, reason, similarity_score, severity, status, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [treeId, inspectionId, a.reason, a.score, a.severity, a.status, a.at]
    );
    count("alerts");
  }

  for (const r of dataset.citizen_reports) {
    await client.query(
      `INSERT INTO citizen_reports (tracking_code, reporter_name, reporter_phone, location, address_landmark,
                                    hazard_category, description, photo_url, status, created_at)
       VALUES ($1, $2, $3, ST_SetSRID(ST_Point($4, $5), 4326), $6, $7, $8, $9, $10, $11)`,
      [`EL-${r.report_id.replace(/\D/g, "")}`, r.reporter_name, r.reporter_phone, r.longitude, r.latitude, r.landmark,
       HAZARD[r.hazard_category] ?? "OTHER", r.description, r.photo_url, REPORT_STATUS[r.status] ?? "PENDING_TRIAGE", r.submitted_at]
    );
    count("citizen_reports");
  }

  // The inspection trigger moves score-1 trees to under_treatment; restore the dataset's own state.
  for (const t of treeState) {
    await client.query(
      `UPDATE trees SET health_status = $2, condition_score = $3,
              last_inspected_at = COALESCE($4::timestamptz, last_inspected_at) WHERE tree_id = $1`,
      [t.id, t.status, t.score, t.lastInspected ?? null]
    );
  }
  // Seeding is not user activity: clear the rows the audit trigger wrote along the way.
  await client.query("TRUNCATE audit_log RESTART IDENTITY");
  await client.query("REFRESH MATERIALIZED VIEW mv_ward_health_summary");
  await client.query("COMMIT");

  console.log("Seed complete:");
  for (const [k, v] of Object.entries(stats)) console.log(`  ${k.padEnd(40)} ${v}`);
  if (skipped.length) {
    console.warn(`Skipped ${skipped.length} tree(s) that fall outside every ward boundary: ${skipped.join(", ")}`);
  }
} catch (err) {
  await client.query("ROLLBACK").catch(() => {});
  console.error("Seed failed:", err.message);
  process.exitCode = 1;
} finally {
  await client.end();
}
