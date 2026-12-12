// Copies the local EverLeafDB database to a hosted PostgreSQL (Neon, Supabase, ...) for the Vercel deploy.
//
//   TARGET_DATABASE_URL="postgres://user:pass@host/db?sslmode=require" node scripts/db/push-to-cloud.mjs
//
// Use the provider's DIRECT (non-pooled) connection string here; the app itself uses the pooled one.
// The target must be empty (no `trees` table); nothing on it is overwritten.
//
// To fit a 0.5 GB free tier the copy is slimmed, without touching the local database:
//   * photos (image_blobs) are re-encoded to <= 1024 px JPEG q72 (still sharp on a phone) on the way over;
//   * the planner benchmark corpus (hybrid_bench_photos, 50k synthetic vectors) is not copied but
//     rebuilt on the target at BENCH_ROWS rows (default 15000). Past benchmark results are copied.
// Needs pg_dump / pg_restore 18 (PG_BIN, default C:/Program Files/PostgreSQL/18/bin).
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import pg from "pg";
import sharp from "sharp";
import { requireDatabaseUrl } from "./env.mjs";

const SOURCE = requireDatabaseUrl();
const TARGET = process.env.TARGET_DATABASE_URL;
const BENCH_ROWS = Number(process.env.BENCH_ROWS || 15000);
const PG_BIN = process.env.PG_BIN || (process.platform === "win32" ? "C:/Program Files/PostgreSQL/18/bin" : "");
const bin = (name) => (PG_BIN ? path.join(PG_BIN, name + (process.platform === "win32" ? ".exe" : "")) : name);

if (!TARGET) {
  console.error("Set TARGET_DATABASE_URL to the hosted database's direct connection string.");
  process.exit(1);
}
if (TARGET === SOURCE) {
  console.error("TARGET_DATABASE_URL is the local database.");
  process.exit(1);
}

const src = new pg.Client({ connectionString: SOURCE });
const dst = new pg.Client({ connectionString: TARGET });
await src.connect();
await dst.connect();
const step = (m) => console.log(`\n== ${m}`);

step("checking target");
const { rows: [t] } = await dst.query(
  "SELECT current_setting('server_version_num')::int AS v, current_user AS u, to_regclass('public.trees') IS NOT NULL AS has_data"
);
if (t.has_data) {
  console.error("Target already has a `trees` table. Use an empty database (or drop its public schema yourself).");
  process.exit(1);
}
if (t.v < 180000) console.warn(`Target is PostgreSQL ${t.v}; the source is 18. Restore usually works but pick 18 if the provider offers it.`);
await dst.query(`CREATE EXTENSION IF NOT EXISTS "uuid-ossp"; CREATE EXTENSION IF NOT EXISTS postgis; CREATE EXTENSION IF NOT EXISTS vector;`);
// RLS policies are written TO everleaf_app, and the app switches to it with SET LOCAL ROLE,
// so the role must exist first and the connecting user must be a member of it.
await dst.query(`DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'everleaf_app') THEN
    CREATE ROLE everleaf_app NOLOGIN NOSUPERUSER NOBYPASSRLS;
  END IF; END $$;`);
await dst.query(`GRANT everleaf_app TO "${t.u.replace(/"/g, '""')}"`);

step("dumping local database (photos and benchmark corpus data left out)");
const dump = path.join(os.tmpdir(), `everleaf-${Date.now()}.dump`);
execFileSync(bin("pg_dump"), [
  "--format=custom", "--no-owner", "--no-privileges", "--no-comments",
  "--exclude-table-data=public.image_blobs", "--exclude-table-data=public.hybrid_bench_photos",
  `--file=${dump}`, `--dbname=${SOURCE}`,
], { stdio: "inherit" });

const restore = (section) => {
  try {
    execFileSync(bin("pg_restore"), ["--no-owner", "--no-privileges", "--no-comments", `--section=${section}`, `--dbname=${TARGET}`, dump], { stdio: "inherit" });
  } catch {
    console.warn(`pg_restore ${section} reported errors (see above). Extension-owned objects that already exist are expected.`);
  }
};

step("restoring schema");
restore("pre-data");
step("restoring data");
restore("data");

step("copying photos (re-encoded)");
const { rows: [{ n }] } = await src.query("SELECT count(*)::int AS n FROM image_blobs");
let done = 0, before = 0, after = 0;
// Keyset paging: a photo deleted locally mid-copy must not shift the window and skip others.
for (let last = "00000000-0000-0000-0000-000000000000"; ; ) {
  const { rows } = await src.query(
    `SELECT blob_id, content, mime_type, uploaded_by, created_at, depicts, title, source_url, author, license, license_url,
            ST_AsEWKB(capture_geom) AS geom, location_source, location_accuracy_m, capture_time,
            shows_tree, screen_note, depicted_part::text
       FROM image_blobs WHERE blob_id > $1 ORDER BY blob_id LIMIT 50`, [last]);
  if (rows.length === 0) break;
  last = rows[rows.length - 1].blob_id;
  for (const r of rows) {
    let content = r.content;
    let mime = r.mime_type;
    try {
      const small = await sharp(content).rotate().resize({ width: 1024, height: 1024, fit: "inside", withoutEnlargement: true })
        .jpeg({ quality: 72, mozjpeg: true }).toBuffer();
      if (small.length < content.length) { content = small; mime = "image/jpeg"; }
    } catch { /* keep the original bytes if they do not decode */ }
    before += r.content.length; after += content.length;
    await dst.query(
      `INSERT INTO image_blobs (blob_id, content, mime_type, byte_size, sha256, uploaded_by, created_at, depicts, title, source_url,
                                author, license, license_url, capture_geom, location_source, location_accuracy_m, capture_time,
                                shows_tree, screen_note, depicted_part)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,ST_GeomFromEWKB($14),$15,$16,$17,$18,$19,$20::organ_body_part)`,
      [r.blob_id, content, mime, content.length, crypto.createHash("sha256").update(content).digest("hex"), r.uploaded_by,
       r.created_at, r.depicts, r.title, r.source_url, r.author, r.license, r.license_url, r.geom, r.location_source,
       r.location_accuracy_m, r.capture_time, r.shows_tree, r.screen_note, r.depicted_part]);
  }
  done += rows.length;
  process.stdout.write(`\r  ${done}/${n} photos, ${(before / 2 ** 20).toFixed(0)} MB -> ${(after / 2 ** 20).toFixed(0)} MB`);
}
console.log();

step("restoring indexes, constraints, triggers, policies");
restore("post-data");

step("grants for the scoped role");
await dst.query(`
  GRANT USAGE ON SCHEMA public TO everleaf_app;
  GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO everleaf_app;
  GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO everleaf_app;
  GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO everleaf_app;
  ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO everleaf_app;
  ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO everleaf_app;
  ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO everleaf_app;`);

step(`rebuilding planner benchmark corpus (${BENCH_ROWS} rows; a few minutes)`);
await dst.query("SET statement_timeout = 0");
await dst.query("SELECT fn_hybrid_build_corpus($1)", [BENCH_ROWS]);
await dst.query("SELECT fn_hybrid_index_and_analyze()");

step("verifying");
const check = `SELECT (SELECT count(*) FROM trees) trees, (SELECT count(*) FROM inspections) inspections,
  (SELECT count(*) FROM image_blobs) photos, (SELECT count(*) FROM citizen_reports) reports,
  (SELECT count(*) FROM users) users, (SELECT count(*) FROM hybrid_bench_photos) bench`;
console.table([{ db: "local", ...(await src.query(check)).rows[0] }, { db: "target", ...(await dst.query(check)).rows[0] }]);
const { rows: [size] } = await dst.query("SELECT pg_size_pretty(pg_database_size(current_database())) AS s");
console.log(`target size: ${size.s}`);
// The scoped role must actually filter: with no signed-in user it sees nothing.
await dst.query("BEGIN");
try {
  await dst.query("SET LOCAL ROLE everleaf_app");
  const { rows: [rls] } = await dst.query("SELECT count(*)::int AS n FROM trees");
  console.log(`row-level security with no user: ${rls.n} trees visible (expected 0)`);
} catch (e) {
  console.warn(`row-level security check failed: ${e.message}`);
} finally {
  await dst.query("ROLLBACK");
}

fs.rmSync(dump, { force: true });
await src.end();
await dst.end();
console.log("\nDone. Put the POOLED connection string in Vercel as DATABASE_URL.");
