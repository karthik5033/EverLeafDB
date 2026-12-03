// Applies sql/*.sql to the database in filename order.
//
//   npm run db:migrate            apply files not yet recorded in schema_migrations
//   npm run db:migrate -- --reset --yes
//                                 drop and recreate the public schema first (destroys all data)
//
// Each file runs in its own transaction and is recorded with a SHA-256 checksum.
// If an applied file later changes, the runner warns instead of re-running it,
// because several files (CREATE TABLE IF NOT EXISTS, CREATE MATERIALIZED VIEW) are not re-entrant.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { SQL_DIR, connect, checkExtensions } from "./env.mjs";

const args = new Set(process.argv.slice(2));
const client = await connect();

try {
  await checkExtensions(client);

  if (args.has("--reset")) {
    if (!args.has("--yes")) {
      console.error("--reset drops every table in the public schema. Rerun with --reset --yes to confirm.");
      process.exit(1);
    }
    console.log("Dropping and recreating schema public ...");
    await client.query("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
  }

  await client.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      filename   TEXT PRIMARY KEY,
      checksum   TEXT NOT NULL,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`);

  const applied = new Map(
    (await client.query("SELECT filename, checksum FROM schema_migrations")).rows.map((r) => [r.filename, r.checksum])
  );

  const files = fs.readdirSync(SQL_DIR).filter((f) => f.endsWith(".sql")).sort();
  let ran = 0;

  for (const file of files) {
    const sql = fs.readFileSync(path.join(SQL_DIR, file), "utf8");
    const checksum = crypto.createHash("sha256").update(sql).digest("hex");
    const previous = applied.get(file);

    if (previous === checksum) continue;
    if (previous) {
      console.warn(`! ${file} changed since it was applied; skipping. Run with --reset --yes to rebuild.`);
      continue;
    }

    const started = Date.now();
    try {
      await client.query("BEGIN");
      await client.query(sql);
      await client.query("INSERT INTO schema_migrations (filename, checksum) VALUES ($1, $2)", [file, checksum]);
      await client.query("COMMIT");
      ran++;
      console.log(`✓ ${file} (${Date.now() - started} ms)`);
    } catch (err) {
      await client.query("ROLLBACK").catch(() => {});
      const line = err.position ? ` near line ${sql.slice(0, Number(err.position)).split("\n").length}` : "";
      console.error(`✗ ${file}${line}: ${err.message}`);
      process.exitCode = 1;
      break;
    }
  }

  if (!process.exitCode) {
    console.log(ran ? `Applied ${ran} migration(s).` : "Database schema is up to date.");
  }
} finally {
  await client.end();
}
