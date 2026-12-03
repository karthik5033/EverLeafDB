// Moves inspection photos that still point at files under public/ into PostgreSQL (image_blobs).
//
//   npm run db:import-photos
//
// For every inspection_images row without a blob_id, reads the file its file_path names
// (e.g. /images/diseases/ganoderma_rot.jpg or an old /uploads/inspections/... upload),
// stores the bytes once per distinct content, and rewrites file_path to /api/images/<blob_id>.
// Safe to re-run: rows that already have a blob are skipped. The seed calls importPhotos() too.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { FRONTEND_DIR, connect } from "./env.mjs";

const MIME = { ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp" };
const PUBLIC_DIR = path.join(FRONTEND_DIR, "public");

/** Runs on an open client (inside the caller's transaction, if any). Returns counts. */
export async function importPhotos(client) {
  const { rows } = await client.query(
    "SELECT image_id, file_path FROM inspection_images WHERE blob_id IS NULL ORDER BY captured_at"
  );
  const blobByPath = new Map();
  const missing = [];
  let linked = 0;
  for (const { image_id, file_path } of rows) {
    let blobId = blobByPath.get(file_path);
    if (!blobId) {
      const full = path.resolve(PUBLIC_DIR, "." + file_path);
      const mime = MIME[path.extname(full).toLowerCase()];
      if (!full.startsWith(PUBLIC_DIR + path.sep) || !mime || !fs.existsSync(full)) {
        missing.push(file_path);
        continue;
      }
      const bytes = fs.readFileSync(full);
      const sha = crypto.createHash("sha256").update(bytes).digest("hex");
      const res = await client.query(
        `INSERT INTO image_blobs (content, mime_type, byte_size, sha256)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (sha256) DO UPDATE SET sha256 = EXCLUDED.sha256
         RETURNING blob_id`,
        [bytes, mime, bytes.length, sha]
      );
      blobId = res.rows[0].blob_id;
      blobByPath.set(file_path, blobId);
    }
    await client.query("UPDATE inspection_images SET blob_id = $2, file_path = $3 WHERE image_id = $1", [
      image_id,
      blobId,
      `/api/images/${blobId}`,
    ]);
    linked++;
  }
  return { linked, distinctFiles: blobByPath.size, missing: [...new Set(missing)] };
}

// CLI entry point
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const client = await connect();
  try {
    await client.query("BEGIN");
    const r = await importPhotos(client);
    await client.query("COMMIT");
    console.log(`Moved ${r.linked} inspection photo(s) into image_blobs (${r.distinctFiles} distinct file(s)).`);
    if (r.missing.length) console.warn(`Files not found under public/, left as-is: ${r.missing.join(", ")}`);
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    console.error("Photo import failed:", err.message);
    process.exitCode = 1;
  } finally {
    await client.end();
  }
}
