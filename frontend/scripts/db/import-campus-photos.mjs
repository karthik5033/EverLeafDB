// Loads the RVCE campus field photos (D:\coding_files\DBMS\plant_diseases, WhatsApp exports, no EXIF)
// as trees + inspections at RV College of Engineering, Mysore Road (ward Bande Mutt).
// Re-runnable after `npm run db:seed`: skips photos whose sha256 is already stored.
//   node scripts/db/import-campus-photos.mjs
// Then run scripts/embed-inspection-images.mjs to embed them.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { FRONTEND_DIR, connect } from "./env.mjs";

const DIR = path.join(FRONTEND_DIR, "..", "plant_diseases");
const LICENSE = "Used with permission (RVCE Dept. of Aerospace Engineering)";
const AUTHOR = "RVCE Dept. of Aerospace Engineering";
// Labels are a visual call from the photo, not a lab diagnosis: none is entered as confirmed.
// ref_disease puts the photo in that disease's reference gallery; health "healthy" puts it in the species gallery.
const PHOTOS = [
  { file: "WhatsApp Image 2026-12-07 at 6.47.30 PM.jpeg", species_id: 2, part: "leaf", health: "monitor", lat: 12.92352, lng: 77.49861,
    notes: "Necrotic pink-brown lesion on a mature leaf; suspected leaf spot / anthracnose, awaiting confirmation." },
  { file: "WhatsApp Image 2026-12-07 at 6.47.31 PM (1).jpeg", species_id: 8, part: "leaf", health: "monitor", lat: 12.92371, lng: 77.49888, ref_disease: 17,
    notes: "White waxy scale-insect / mealybug colony on leaf underside with chlorotic mottling; awaiting confirmation." },
  { file: "WhatsApp Image 2026-12-07 at 6.47.31 PM.jpeg", species_id: 8, part: "canopy", health: "healthy", lat: 12.92384, lng: 77.49902,
    notes: "Routine survey, full canopy, a few senescent leaves, no symptoms observed." },
  { file: "WhatsApp Image 2026-12-07 at 6.47.32 PM (1).jpeg", species_id: 8, part: "canopy", health: "healthy", lat: 12.92398, lng: 77.49917,
    notes: "Routine survey, full canopy, no symptoms observed." },
  { file: "WhatsApp Image 2026-12-07 at 6.47.32 PM (2).jpeg", species_id: 12, part: "canopy", health: "healthy", lat: 12.92330, lng: 77.49842,
    notes: "Routine survey, mature silver oak beside the building, no symptoms observed." },
  { file: "WhatsApp Image 2026-12-07 at 6.47.32 PM.jpeg", species_id: 6, part: "canopy", health: "monitor", lat: 12.92315, lng: 77.49878,
    notes: "Crown yellowing and partial defoliation; dry-season leaf fall or teak rust, follow-up needed." },
];
const SCORE = { healthy: 5, monitor: 3 };
const ADMIN = "00000000-0000-0000-0000-000000000001";

const c = await connect();
try {
  await c.query("BEGIN");
  let added = 0;
  for (const [i, p] of PHOTOS.entries()) {
    const bytes = await sharp(fs.readFileSync(path.join(DIR, p.file))).rotate().resize({ width: 960, withoutEnlargement: true }).jpeg({ quality: 80, mozjpeg: true }).toBuffer();
    const sha = crypto.createHash("sha256").update(bytes).digest("hex");
    if ((await c.query("SELECT 1 FROM image_blobs WHERE sha256 = $1", [sha])).rowCount) continue;
    const { rows: [tree] } = await c.query(
      `INSERT INTO trees (tag_number, species_id, ward_id, location_geom, planted_date, height_meters, girth_cm, health_status, condition_score)
       VALUES ($1, $2, (SELECT ward_id FROM fn_detect_ward_for_coordinate($3, $4)), ST_SetSRID(ST_Point($3, $4), 4326), DATE '2005-07-01', $5, $6, $7, $8) -- planting date unknown: placeholder estimate
       RETURNING tree_id`,
      [`RVCE-${String(i + 1).padStart(2, "0")}`, p.species_id, p.lng, p.lat, 12, 150, p.health, SCORE[p.health]]
    );
    const at = new Date("2026-12-07T18:47:30+05:30");
    const { rows: [insp] } = await c.query(
      `INSERT INTO inspections (tree_id, inspector_id, inspected_at, condition_score, field_notes) VALUES ($1, $2, $3, $4, $5) RETURNING inspection_id`,
      [tree.tree_id, ADMIN, at, SCORE[p.health], `RVCE campus survey: ${p.notes}`]
    );
    const title = `RVCE campus, ${p.file}`;
    const source = `local:plant_diseases/${p.file}`;
    const { rows: [blob] } = await c.query(
      `INSERT INTO image_blobs (content, mime_type, byte_size, sha256, depicts, title, source_url, author, license, uploaded_by, capture_time)
       VALUES ($1, 'image/jpeg', $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING blob_id`,
      [bytes, bytes.length, sha, p.notes.slice(0, 120), title, source, AUTHOR, LICENSE, ADMIN, at]
    );
    await c.query(
      `INSERT INTO inspection_images (inspection_id, file_path, blob_id, body_part, captured_at) VALUES ($1, $2, $3, $4, $5)`,
      [insp.inspection_id, `/api/images/${blob.blob_id}`, blob.blob_id, p.part, at]
    );
    if (p.health === "healthy" || p.ref_disease) {
      await c.query(
        `INSERT INTO reference_images (blob_id, species_id, disease_id, title, source_url, author, license, is_primary)
         VALUES ($1, $2, $3, $4, $5, $6, $7, FALSE)`,
        [blob.blob_id, p.ref_disease ? null : p.species_id, p.ref_disease ?? null, title, source, AUTHOR, LICENSE]
      );
    }
    added++;
  }
  await c.query("COMMIT");
  console.log(`RVCE campus photos added: ${added}/${PHOTOS.length}`);
} catch (e) {
  await c.query("ROLLBACK");
  throw e;
} finally {
  await c.end();
}
