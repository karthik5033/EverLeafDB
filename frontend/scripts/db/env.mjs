// Shared helpers for the database scripts (migrate / seed / status).
// Loads DATABASE_URL from the environment or frontend/.env.local, the same file Next.js reads.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

const here = path.dirname(fileURLToPath(import.meta.url));
export const FRONTEND_DIR = path.resolve(here, "..", "..");
export const REPO_DIR = path.resolve(FRONTEND_DIR, "..");
export const SQL_DIR = path.join(REPO_DIR, "sql");

function loadEnvFile(file) {
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (!m || process.env[m[1]] !== undefined) continue;
    process.env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, "$2");
  }
}

loadEnvFile(path.join(FRONTEND_DIR, ".env.local"));
loadEnvFile(path.join(FRONTEND_DIR, ".env"));

export function requireDatabaseUrl() {
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.error(
      "DATABASE_URL is not set. Add it to frontend/.env.local, e.g.\n" +
        "  DATABASE_URL=postgres://everleaf_admin:<password>@localhost:5432/everleafdb"
    );
    process.exit(1);
  }
  return url;
}

export async function connect() {
  const client = new pg.Client({ connectionString: requireDatabaseUrl() });
  await client.connect();
  return client;
}

export async function checkExtensions(client) {
  const { rows } = await client.query(
    "SELECT name FROM pg_available_extensions WHERE name IN ('postgis', 'vector', 'uuid-ossp')"
  );
  const available = new Set(rows.map((r) => r.name));
  const missing = ["postgis", "vector", "uuid-ossp"].filter((n) => !available.has(n));
  if (missing.length) {
    console.error(
      `The PostgreSQL server is missing these extensions: ${missing.join(", ")}.\n` +
        "Install them first (see docs/POSTGRES_SETUP.md), then rerun this command."
    );
    process.exit(1);
  }
}
