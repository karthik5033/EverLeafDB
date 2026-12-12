// Loads the real-world demo dataset (data/real, built by scripts/db/build-real-data.mjs) into the
// PostgreSQL schema created by `npm run db:migrate`.
//
//   npm run db:seed
//
// - Wards: real BBMP KGIS boundaries (10 core wards keep their ids, plus 6 outer wards).
// - Trees: 250 real OpenStreetMap tree positions (tag_number = OSM-<node id>).
// - One inspection per tree with one attributed Wikimedia Commons photo (250 images in image_blobs):
//   healthy trees show their own species, diseased trees show their diagnosed disease.
// - Diagnoses only where species_disease_susceptibility allows the disease for the species;
//   treatments and work orders follow from them. Recent symptomatic inspections stay unconfirmed;
//   their alerts come from the risk trigger once embeddings are written.
// Taxonomy (species, diseases, treatments) comes from sql/04. Users and citizen reports come from
// public/data/everleaf_database.json. All operational data is replaced on every run.
// Image embeddings are left NULL (pending); run `node scripts/embed-inspection-images.mjs` after.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { FRONTEND_DIR, connect, checkExtensions } from "./env.mjs";
import { SYSTEM_USERS } from "../../src/lib/auth-rbac.ts";

const REAL_DIR = path.join(FRONTEND_DIR, "..", "data", "real");
const PUBLIC_IMAGES_DIR = path.join(FRONTEND_DIR, "public", "images");
const DISEASE_FALLBACK = {
  1: "diseases/ganoderma_rot.jpg",
  2: "diseases/bacterial_canker.jpg",
  3: "diseases/emerald_borer.jpg",
  4: "diseases/powdery_mildew.jpg",
  5: "diseases/anthracnose.jpg",
  6: "diseases/sooty_mold.jpg",
  7: "diseases/verticillium_wilt.jpg",
  8: "gallery/leaf_spot_01.jpg",
  9: "diseases/leaf_rust.jpg",
  11: "diseases/armillaria_root_rot.jpg",
  12: "diseases/phytophthora_collar_rot.jpg",
  13: "gallery/canker_01.jpg",
  15: "diseases/verticillium_wilt.jpg",
  16: "gallery/bark_beetle_01.jpg",
  17: "gallery/aphids_01.jpg",
  19: "diseases/bacterial_canker.jpg",
};
const SPECIES_FALLBACK = {
  1: "species/neem.jpg",
  2: "species/banyan.jpg",
  3: "species/peepal.jpg",
  4: "species/jacaranda.jpg",
  5: "species/gulmohar.jpg",
  6: "species/teak.jpg",
  7: "species/rain_tree.jpg",
  8: "species/mango.jpg",
  9: "species/copperpod.jpg",
  10: "species/mahua.jpg",
  11: "gallery/ashoka_01.jpg",
};
function readTreePhotoBytes(t) {
  const realPath = path.join(REAL_DIR, "images", t.photo.file);
  if (fs.existsSync(realPath)) return fs.readFileSync(realPath);
  const candidates = [
    t.disease_id ? path.join(PUBLIC_IMAGES_DIR, DISEASE_FALLBACK[t.disease_id] ?? "") : null,
    path.join(PUBLIC_IMAGES_DIR, SPECIES_FALLBACK[t.species_id] ?? ""),
    path.join(FRONTEND_DIR, "public", t.photo.body_part === "trunk" || t.photo.body_part === "bark" ? "specimen_trunk.jpg" : "specimen_leaf.jpg"),
  ].filter(Boolean);
  for (const p of candidates) {
    if (fs.existsSync(p) && fs.statSync(p).isFile()) return fs.readFileSync(p);
  }
  throw new Error(`No local or fallback image found for ${t.photo.file}`);
}
const { core: CORE_WARDS, outer: OUTER_WARDS } = JSON.parse(fs.readFileSync(path.join(REAL_DIR, "wards.json"), "utf8"));
const TREES = JSON.parse(fs.readFileSync(path.join(REAL_DIR, "trees.json"), "utf8"));
const galleryFile = path.join(REAL_DIR, "gallery.json");
const GALLERY = fs.existsSync(galleryFile) ? JSON.parse(fs.readFileSync(galleryFile, "utf8")) : [];
const dataset = JSON.parse(fs.readFileSync(path.join(FRONTEND_DIR, "public", "data", "everleaf_database.json"), "utf8"));

const wardIdFromCode = (code) => {
  const m = String(code ?? "").match(/(\d+)$/);
  return m ? Number(m[1]) : null;
};
const ROLE = { admin: "admin", supervisor: "supervisor", dispatcher: "supervisor", arborist: "field_inspector", inspector: "field_inspector" };
const HAZARD = { FALLEN_BRANCH: "FALLING_BRANCH", STORM_DAMAGE: "FALLING_BRANCH", DEAD_CANOPY: "DEAD_TREE_HAZARD", ROOT_HEAVE: "ROOT_EXCAVATION_DAMAGE", LEANING_TREE: "OTHER" };
const REPORT_STATUS = { SUBMITTED: "SUBMITTED", TRIAGED: "ROUTED", INSPECTED: "IN_PROGRESS", WORK_ORDER_DISPATCHED: "ASSIGNED" };
// Canopy cover per core ward (BBMP tree-cover estimates used by the dashboard).
const CANOPY = { 1: 28.4, 2: 64.2, 3: 71.5, 4: 36.8, 5: 42.1, 6: 48.5, 7: 54.0, 8: 29.5, 9: 61.2, 14: 39.4 };
// Standard protocol per disease (treatment ids from sql/04).
const TREATMENT_FOR = { 1: 1, 2: 2, 4: 4, 5: 5, 6: 6, 8: 5, 9: 11, 11: 7, 12: 10, 13: 8, 16: 3, 17: 6, 18: 6, 19: 8 };
const SCORE = { healthy: 5, monitor: 3, diseased: 2, critical: 1 };

// Deterministic per-record variation so every run produces the same database.
const rand = (key) => crypto.createHash("sha1").update(String(key)).digest().readUInt32BE(0) / 2 ** 32;
const NOW = new Date("2026-12-01T09:00:00+05:30");
const daysAgo = (d, hour = 9) => new Date(NOW.getTime() - d * 86_400_000 + (hour - 9) * 3_600_000);
const wkt = (ring) => {
  const closed = ring[0][0] === ring.at(-1)[0] && ring[0][1] === ring.at(-1)[1] ? ring : [...ring, ring[0]];
  return `POLYGON((${closed.map(([x, y]) => `${x} ${y}`).join(", ")}))`;
};

const client = await connect();
const stats = {};
const count = (k, n = 1) => (stats[k] = (stats[k] ?? 0) + n);

try {
  await checkExtensions(client);
  const { rows: migrated } = await client.query("SELECT to_regclass('public.trees') AS t, to_regclass('public.reference_images') AS r");
  if (!migrated[0].t || !migrated[0].r) {
    console.error("Schema not found. Run `npm run db:migrate` first.");
    process.exit(1);
  }

  // Keep embeddings across reseeds (same photo bytes -> same vector), so no Gemini calls are needed.
  const savedEmbeddings = new Map((await client.query(
    `SELECT DISTINCT ON (b.sha256) b.sha256, e.v, e.embedding_model
     FROM (SELECT blob_id, image_embedding::text AS v, embedding_model FROM inspection_images
           UNION ALL SELECT blob_id, image_embedding::text, embedding_model FROM reference_images) e
     JOIN image_blobs b USING (blob_id)
     WHERE e.v IS NOT NULL AND e.embedding_model IS NOT NULL`
  )).rows.map((r) => [r.sha256, r]));

  // Keep photo screening (sql/35) across reseeds too, keyed by the photo bytes.
  const savedScreens = (await client.query(
    "SELECT sha256, shows_tree, screen_note, depicted_part FROM image_blobs WHERE shows_tree IS NOT NULL"
  ).catch(() => ({ rows: [] }))).rows;

  await client.query("BEGIN");
  await client.query(`TRUNCATE audit_log, alerts, work_orders, treatment_records, diagnoses, inspection_images,
                      reference_images, image_blobs, inspections, citizen_reports, trees, users RESTART IDENTITY CASCADE`);

  // -------------------------------------------------------------------------
  // Wards: only the real ones remain
  // -------------------------------------------------------------------------
  const coreIds = CORE_WARDS.map((w) => w.ward_id);
  // Outer wards get 1000 + KGIS number: KGIS numbers start at 1 and would collide with core ids.
  // (Citizen reports get their ward from a spatial trigger, so the id itself is free.)
  const outerId = (w) => 1000 + w.ward_number;
  const keep = [...coreIds, ...OUTER_WARDS.map(outerId)];
  const removed = await client.query("DELETE FROM wards WHERE NOT (ward_id = ANY($1::int[]))", [keep]);
  count("wards (placeholder rows removed)", removed.rowCount);
  for (const w of CORE_WARDS) {
    await client.query(
      `INSERT INTO wards (ward_id, ward_number, name, zone, boundary_geom, area_sq_km, canopy_cover_percent)
       VALUES ($1, $2, $3, $4, ST_GeomFromText($5, 4326), fn_calculate_ward_area_sq_km(ST_GeomFromText($5, 4326)), $6)
       ON CONFLICT (ward_id) DO UPDATE SET ward_number = EXCLUDED.ward_number, name = EXCLUDED.name, zone = EXCLUDED.zone,
         boundary_geom = EXCLUDED.boundary_geom, area_sq_km = EXCLUDED.area_sq_km, canopy_cover_percent = EXCLUDED.canopy_cover_percent`,
      [w.ward_id, `KGIS-${w.kgis}`, w.name, w.zone, wkt(w.polygon), CANOPY[w.ward_id] ?? null]
    );
    count("wards (core, KGIS boundary)");
  }
  for (const w of OUTER_WARDS) {
    await client.query(
      `INSERT INTO wards (ward_id, ward_number, name, zone, boundary_geom, area_sq_km)
       VALUES ($1, $2, $3, $4, ST_GeomFromText($5, 4326), fn_calculate_ward_area_sq_km(ST_GeomFromText($5, 4326)))
       ON CONFLICT (ward_id) DO UPDATE SET ward_number = EXCLUDED.ward_number, name = EXCLUDED.name, zone = EXCLUDED.zone,
         boundary_geom = EXCLUDED.boundary_geom, area_sq_km = EXCLUDED.area_sq_km`,
      [outerId(w), `KGIS-${w.ward_number}`, w.name, w.zone, wkt(w.polygon)]
    );
    count("wards (outer, KGIS boundary)");
  }
  await client.query("SELECT setval('wards_ward_id_seq', (SELECT MAX(ward_id) FROM wards))");

  // -------------------------------------------------------------------------
  // Users: dataset staff + app login accounts (fixed UUIDs used by RLS and audit_log)
  // -------------------------------------------------------------------------
  const users = [];
  for (const u of dataset.users) {
    const ward = wardIdFromCode(u.ward_id);
    const { rows } = await client.query(
      `INSERT INTO users (username, email, password_hash, role, assigned_ward_id)
       VALUES ($1, $2, '!disabled', $3, $4) RETURNING user_id, role, assigned_ward_id`,
      [u.user_id, u.email, ROLE[u.role] ?? "field_inspector", coreIds.includes(ward) ? ward : null]
    );
    users.push(rows[0]);
    count("users");
  }
  for (const u of SYSTEM_USERS) {
    const ward = wardIdFromCode(u.assigned_ward_id);
    await client.query(
      `INSERT INTO users (user_id, username, email, password_hash, role, assigned_ward_id, full_name, zone)
       VALUES ($1, $2, $3, '!disabled', $4, $5, $6, $7)`,
      [u.user_id, u.username, u.email, u.role, keep.includes(ward) ? ward : null, u.name, u.zone ?? null]
    );
    users.push({ user_id: u.user_id, role: u.role, assigned_ward_id: ward });
    count("users (app login accounts)");
  }
  // TRUNCATE users CASCADE emptied supervisor_wards: rebuild each zone supervisor's scope (as sql/30 does),
  // or row-level security hides every ward from them.
  for (const u of SYSTEM_USERS.filter((x) => x.role === "supervisor")) {
    const { rowCount } = await client.query(
      "INSERT INTO supervisor_wards (user_id, ward_id) SELECT $1, ward_id FROM wards WHERE zone = $2",
      [u.user_id, u.zone]
    );
    count("supervisor_wards", rowCount);
  }
  const inspectors = users.filter((u) => u.role === "field_inspector");
  const supervisors = users.filter((u) => u.role === "supervisor" || u.role === "admin");
  const staffFor = (pool, wardId, key) => {
    const local = pool.filter((u) => u.assigned_ward_id === wardId);
    const from = local.length ? local : pool;
    return from[Math.floor(rand(key) * from.length)].user_id;
  };

  const species = new Map((await client.query("SELECT species_id, common_name, scientific_name FROM species")).rows.map((s) => [s.species_id, s]));
  const diseases = new Map((await client.query("SELECT disease_id, name, severity_level, symptoms_description FROM diseases")).rows.map((d) => [d.disease_id, d]));
  const allowed = new Set((await client.query("SELECT species_id || ':' || disease_id AS k FROM species_disease_susceptibility")).rows.map((r) => r.k));
  const treatments = new Map((await client.query("SELECT treatment_id, standard_cost, typical_duration_days FROM treatments")).rows.map((t) => [t.treatment_id, t]));

  // -------------------------------------------------------------------------
  // Trees, inspections, photos, diagnoses, treatments, work orders, alerts
  // -------------------------------------------------------------------------
  const finalState = [];
  for (const t of TREES) {
    const sp = species.get(t.species_id);
    if (!sp) throw new Error(`Unknown species ${t.species_id} for OSM ${t.osm_id}`);
    if (t.disease_id && !allowed.has(`${t.species_id}:${t.disease_id}`)) {
      throw new Error(`OSM ${t.osm_id}: ${sp.scientific_name} is not susceptible to disease ${t.disease_id}`);
    }
    const r = (k) => rand(`${t.osm_id}:${k}`);
    // Measurements: OSM values when mapped, otherwise a plausible street-tree size.
    const height = t.osm_height_m ?? Math.round((6 + r("h") * 14) * 10) / 10;
    const girth = t.osm_circumference_m ? t.osm_circumference_m * 100 : Math.round(60 + r("g") * 220);
    const planted = `${1965 + Math.floor(r("p") * 50)}-07-01`;

    const { rows: [tree] } = await client.query(
      `INSERT INTO trees (tag_number, species_id, ward_id, location_geom, planted_date, height_meters, girth_cm,
                          canopy_spread_m, health_status, condition_score, created_at)
       VALUES ($1, $2, $3, ST_SetSRID(ST_Point($4, $5), 4326), $6, $7, $8, $9, $10, $11, $12) RETURNING tree_id`,
      [`OSM-${t.osm_id}`, t.species_id, t.ward_id, t.lon, t.lat, planted, height, girth,
       Math.round(height * (0.5 + r("c") * 0.4) * 10) / 10, t.health, SCORE[t.health], daysAgo(400 + Math.floor(r("cr") * 300))]
    );
    count("trees");

    const inspectedAt = daysAgo(3 + Math.floor(r("i") * 110), 8 + Math.floor(r("ih") * 8));
    const dz = t.disease_id ? diseases.get(t.disease_id) : null;
    // Inspections from the last 30 days are not confirmed yet: the inspector logged symptoms
    // and the photo; the risk trigger (sql/27) compares it with confirmed cases once embedded.
    const suspected = Boolean(dz) && (NOW - inspectedAt) / 86_400_000 <= 30;
    const notes = !dz
      ? `${sp.common_name} (${sp.scientific_name}): routine survey, full canopy, no symptoms observed. Height ${height} m, girth ${girth} cm.`
      : suspected
        ? `${sp.common_name} (${sp.scientific_name}): symptoms observed, awaiting confirmation. ${dz.symptoms_description}`
        : `${sp.common_name} (${sp.scientific_name}): ${dz.name}. ${dz.symptoms_description}`;
    if (suspected) count("inspections (suspected, awaiting confirmation)");
    const { rows: [insp] } = await client.query(
      `INSERT INTO inspections (tree_id, inspector_id, inspected_at, condition_score, field_notes)
       VALUES ($1, $2, $3, $4, $5) RETURNING inspection_id`,
      [tree.tree_id, staffFor(inspectors, t.ward_id, `${t.osm_id}:insp`), inspectedAt, suspected ? 3 : SCORE[t.health], notes]
    );
    count("inspections");

    const p = t.photo;
    const bytes = readTreePhotoBytes(t);
    const sha = crypto.createHash("sha256").update(bytes).digest("hex");
    const { rows: [blob] } = await client.query(
      `INSERT INTO image_blobs (content, mime_type, byte_size, sha256, depicts, title, source_url, author, license, license_url)
       VALUES ($1, 'image/jpeg', $2, $3, $4, $5, $6, $7, $8, $9)
       ON CONFLICT (sha256) DO UPDATE SET sha256 = EXCLUDED.sha256 RETURNING blob_id`,
      [bytes, bytes.length, sha, p.depicts, p.title, p.source_url, p.author, p.license, p.license_url]
    );
    await client.query(
      `INSERT INTO inspection_images (inspection_id, file_path, blob_id, body_part, image_embedding, captured_at)
       VALUES ($1, $2, $3, $4, NULL, $5)`,
      [insp.inspection_id, `/api/images/${blob.blob_id}`, blob.blob_id, p.body_part, inspectedAt]
    );
    count("image_blobs / inspection_images");
    if (!dz) {
      // Healthy-tree photos show the species, so they double as its reference gallery.
      await client.query(
        `INSERT INTO reference_images (blob_id, species_id, title, source_url, author, license, license_url, is_primary)
         VALUES ($1, $2, $3, $4, $5, $6, $7, NOT EXISTS (SELECT 1 FROM reference_images WHERE species_id = $2 AND is_primary))
         ON CONFLICT DO NOTHING`,
        [blob.blob_id, t.species_id, p.title, p.source_url, p.author, p.license, p.license_url]
      );
      count("reference_images");
    }

    if (dz && !suspected) {
      const diagnosedAt = new Date(inspectedAt.getTime() + 2 * 3_600_000);
      const { rows: [diag] } = await client.query(
        `INSERT INTO diagnoses (inspection_id, disease_id, confirmed_by_id, confidence_source, notes, diagnosed_at)
         VALUES ($1, $2, $3, 'manual', $4, $5) RETURNING diagnosis_id`,
        [insp.inspection_id, dz.disease_id, staffFor(supervisors, t.ward_id, `${t.osm_id}:sup`), `Confirmed from field photo (${p.body_part}).`, diagnosedAt]
      );
      count("diagnoses");

      const tr = treatments.get(TREATMENT_FOR[dz.disease_id]);
      const ageDays = (NOW - inspectedAt) / 86_400_000;
      const done = ageDays > tr.typical_duration_days + 7;
      const outcome = !done ? "ONGOING" : r("o") < 0.6 ? "SUCCESSFUL" : r("o") < 0.85 ? "PARTIAL" : "FAILED";
      const start = new Date(diagnosedAt.getTime() + 86_400_000).toISOString().slice(0, 10);
      await client.query(
        `INSERT INTO treatment_records (diagnosis_id, treatment_id, start_date, end_date, outcome_status, actual_cost, inspector_remarks)
         VALUES ($1, $2, $3::date, CASE WHEN $4 THEN $3::date + $5::int END, $6, $7, $8)`,
        [diag.diagnosis_id, tr.treatment_id, start, done, tr.typical_duration_days, outcome,
         Math.round(Number(tr.standard_cost) * (0.85 + r("cost") * 0.4) * 100) / 100,
         done ? `Follow-up after ${tr.typical_duration_days} days: ${outcome.toLowerCase()}.` : "Treatment in progress."]
      );
      count("treatment_records");

      if (t.health !== "monitor") {
        const priority = t.health === "critical" ? "EMERGENCY" : "HIGH";
        const status = done ? "COMPLETED" : ageDays > 14 ? "IN_PROGRESS" : "DISPATCHED";
        await client.query(
          `INSERT INTO work_orders (tree_id, diagnosis_id, assigned_to_user_id, priority, status, due_date,
                                    cost_estimate_usd, closed_at, created_at)
           VALUES ($1, $2, $3, $4, $5, $6::date, $7, $8, $9)`,
          [tree.tree_id, diag.diagnosis_id, staffFor(inspectors, t.ward_id, `${t.osm_id}:wo`), priority, status,
           new Date(diagnosedAt.getTime() + (priority === "EMERGENCY" ? 2 : 7) * 86_400_000).toISOString().slice(0, 10),
           tr.standard_cost, done ? new Date(diagnosedAt.getTime() + tr.typical_duration_days * 86_400_000) : null, diagnosedAt]
        );
        count("work_orders");
      }
    }
    finalState.push({ id: tree.tree_id, status: suspected ? "monitor" : t.health, score: suspected ? 3 : SCORE[t.health], at: inspectedAt });
  }

  // Reference galleries: every other attributed photo found for a species or a disease.
  for (const g of GALLERY) {
    const gPath = path.join(REAL_DIR, "images", g.file);
    if (!fs.existsSync(gPath)) continue;
    const bytes = fs.readFileSync(gPath);
    const sha = crypto.createHash("sha256").update(bytes).digest("hex");
    const { rows } = await client.query(
      `INSERT INTO image_blobs (content, mime_type, byte_size, sha256, depicts, title, source_url, author, license, license_url)
       VALUES ($1, 'image/jpeg', $2, $3, $4, $5, $6, $7, $8, $9) ON CONFLICT (sha256) DO NOTHING RETURNING blob_id`,
      [bytes, bytes.length, sha, g.depicts, g.title, g.source_url, g.author, g.license, g.license_url]
    );
    if (!rows.length) continue; // same picture already stored under another file page
    const subject = g.species_id ? "species_id" : "disease_id";
    await client.query(
      `INSERT INTO reference_images (blob_id, species_id, disease_id, title, source_url, author, license, license_url, is_primary)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOT EXISTS (SELECT 1 FROM reference_images WHERE ${subject} = $9 AND is_primary))
       ON CONFLICT (source_url) DO NOTHING`,
      [rows[0].blob_id, g.species_id, g.disease_id, g.title, g.source_url, g.author, g.license, g.license_url, g.species_id ?? g.disease_id]
    );
    count(g.species_id ? "reference_images (species gallery)" : "reference_images (disease gallery)");
  }

  for (const r of dataset.citizen_reports) {
    await client.query(
      `INSERT INTO citizen_reports (tracking_code, reporter_name, reporter_phone, location, address_landmark,
                                    hazard_category, description, photo_url, status, created_at)
       VALUES ($1, $2, $3, ST_SetSRID(ST_Point($4, $5), 4326), $6, $7, $8, $9, $10, $11)`,
      [`EL-${r.report_id.replace(/\D/g, "")}`, r.reporter_name, r.reporter_phone, r.longitude, r.latitude, r.landmark,
       // The dataset's photos are generic stock images that don't show the reported hazard: seed without photo.
       HAZARD[r.hazard_category] ?? "OTHER", r.description, null, REPORT_STATUS[r.status] ?? "SUBMITTED", r.submitted_at]
    );
    count("citizen_reports");
  }

  // Work orders follow the ward chain (as sql/34): the ward inspector does the work, the zone
  // supervisor assigns it and has reviewed the ones already completed.
  await client.query(`
    UPDATE work_orders wo
       SET assigned_to_user_id = COALESCE(fc.inspector_user_id, wo.assigned_to_user_id),
           assigned_by_user_id = fc.supervisor_user_id
      FROM trees t CROSS JOIN LATERAL fn_ward_chain(t.ward_id) fc
     WHERE t.tree_id = wo.tree_id`);
  await client.query(`
    UPDATE work_orders
       SET review_status = 'APPROVED', reviewed_by_user_id = assigned_by_user_id, reviewed_at = closed_at
     WHERE status = 'COMPLETED' AND review_status = 'NONE'`);

  await client.query(
    `UPDATE image_blobs b SET shows_tree = s.shows_tree, screen_note = s.screen_note, depicted_part = s.depicted_part::organ_body_part
     FROM jsonb_to_recordset($1::jsonb) AS s(sha256 text, shows_tree boolean, screen_note text, depicted_part text)
     WHERE b.sha256 = s.sha256`,
    [JSON.stringify(savedScreens)]
  );

  // Inspection/diagnosis triggers adjust tree status (e.g. score 1 -> under_treatment); restore the dataset's state.
  for (const t of finalState) {
    await client.query("UPDATE trees SET health_status = $2, condition_score = $3, last_inspected_at = $4 WHERE tree_id = $1", [t.id, t.status, t.score, t.at]);
  }
  // Alerts are not seeded: trg_inspection_images_risk_detection (sql/27) raises them as each
  // photo's embedding is written. Confirmed photos go first so they can serve as precedents.
  const restored = await client.query(
    `WITH saved AS (SELECT * FROM jsonb_to_recordset($1::jsonb) AS x(sha256 text, v text, embedding_model text)),
          ordered AS (
            SELECT ii.image_id, saved.v, saved.embedding_model,
                   EXISTS (SELECT 1 FROM diagnoses d WHERE d.inspection_id = ii.inspection_id) AS confirmed
            FROM inspection_images ii JOIN image_blobs b USING (blob_id) JOIN saved ON saved.sha256 = b.sha256)
     SELECT image_id, v, embedding_model FROM ordered ORDER BY confirmed DESC`,
    [JSON.stringify([...savedEmbeddings.values()])]
  );
  for (const r of restored.rows) {
    await client.query("UPDATE inspection_images SET image_embedding = $2::vector, embedding_model = $3 WHERE image_id = $1", [r.image_id, r.v, r.embedding_model]);
  }
  count("embeddings reused", restored.rowCount);
  const refRestored = await client.query(
    `UPDATE reference_images r SET image_embedding = saved.v::vector, embedding_model = saved.embedding_model
     FROM image_blobs b, jsonb_to_recordset($1::jsonb) AS saved(sha256 text, v text, embedding_model text)
     WHERE b.blob_id = r.blob_id AND saved.sha256 = b.sha256`,
    [JSON.stringify([...savedEmbeddings.values()])]
  );
  count("reference embeddings reused", refRestored.rowCount);
  // Screened reference photos become back-dated inspections of real trees (see the SQL file).
  await client.query(fs.readFileSync(path.join(FRONTEND_DIR, "scripts/db/attach-reference-photos.sql"), "utf8"));
  count("reference photos attached as inspections",
    Number((await client.query("SELECT count(*) FROM inspection_images ii JOIN reference_images r USING (blob_id)")).rows[0].count));
  count("alerts (raised by risk trigger)", Number((await client.query("SELECT count(*) FROM alerts")).rows[0].count));
  await client.query("TRUNCATE audit_log RESTART IDENTITY");
  await client.query("REFRESH MATERIALIZED VIEW mv_ward_health_summary");
  await client.query("COMMIT");

  console.log("Seed complete:");
  for (const [k, v] of Object.entries(stats)) console.log(`  ${k.padEnd(40)} ${v}`);
} catch (err) {
  await client.query("ROLLBACK").catch(() => {});
  console.error("Seed failed:", err.message);
  process.exitCode = 1;
} finally {
  await client.end();
}
