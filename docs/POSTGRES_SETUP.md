# Running EverLeafDB on a local PostgreSQL 18

The web app works in two modes:

| Mode | When | Data |
|------|------|------|
| **Postgres** | `DATABASE_URL` is set in `frontend/.env.local` | Real PostgreSQL + PostGIS + pgvector, using the schema in `sql/` |
| **Mock** | `DATABASE_URL` is unset, or `EVERLEAF_DATA_SOURCE=mock` | In-memory demo engine (`frontend/src/lib/db.ts`), no database needed |

These steps set up Postgres mode on Windows with an existing PostgreSQL 18 install (the default path is `C:\Program Files\PostgreSQL\18`).

---

## 1. Install PostGIS (Stack Builder)

1. Start Menu → **PostgreSQL 18 → Application Stack Builder**.
2. Pick your PostgreSQL 18 server, then **Spatial Extensions → PostGIS 3.x Bundle for PostgreSQL 18**.
3. Accept the defaults. You don't need the sample database.

## 2. Install pgvector (build from source)

pgvector has no Stack Builder package on Windows, so you build it with the Visual Studio C++ compiler.

1. Install **Visual Studio Build Tools** with the *Desktop development with C++* workload (this provides `nmake` and `cl`).
2. Open **x64 Native Tools Command Prompt for VS** *as Administrator*. Run:

   ```bat
   set "PGROOT=C:\Program Files\PostgreSQL\18"
   cd %TEMP%
   git clone --branch v0.8.1 https://github.com/pgvector/pgvector.git
   cd pgvector
   nmake /F Makefile.win
   nmake /F Makefile.win install
   ```

   Use a released tag (v0.8.1 or a later release that is at least a couple of weeks old), not `master`.

`uuid-ossp` ships with PostgreSQL and needs no install.

## 3. Create the database

In `psql` (or pgAdmin), as the `postgres` superuser:

```sql
CREATE DATABASE everleafdb;
```

The migrations run `CREATE EXTENSION postgis / vector / "uuid-ossp"`, which needs a superuser or a role allowed to create extensions. The simplest local setup is to connect as `postgres`. If you prefer a dedicated role, create the extensions once as `postgres` inside `everleafdb` first, then make your role the database owner.

Check that the extensions are available:

```sql
SELECT name, default_version FROM pg_available_extensions
WHERE name IN ('postgis', 'vector', 'uuid-ossp');
```

You should see three rows.

## 4. Point the app at it

Create `frontend/.env.local` (it is gitignored, so never commit it) and add:

```
DATABASE_URL=postgres://postgres:<your-password>@localhost:5432/everleafdb
```

Sign-in (needed for writes, the console and `/api/db/status`) also needs these two variables in the same file:

| Variable | Value |
|----------|-------|
| `EVERLEAF_AUTH_SECRET` | Any long random string; it signs session tokens |
| `EVERLEAF_STAFF_PASSWORD_HASH` | `salt:hex`, the scrypt hash of the staff passcode (64-byte key) |

To generate both, run this in `frontend/` and choose your own passcode:

```powershell
node -e "const c=require('crypto');const s=c.randomBytes(16).toString('hex');console.log('EVERLEAF_AUTH_SECRET='+c.randomBytes(32).toString('hex'));console.log('EVERLEAF_STAFF_PASSWORD_HASH='+s+':'+c.scryptSync(process.argv[1],s,64).toString('hex'))" "your-passcode"
```

Optional: `PG_POOL_MAX` (default 10).

## 5. Migrate and seed

From `frontend/`:

```powershell
npm install
npm run db:setup
```

| Script | What it does |
|--------|--------------|
| `npm run db:migrate` | Applies `sql/01_…` → `sql/23_…` in order. Each file runs in its own transaction and is recorded in `schema_migrations` with a SHA-256 checksum. Files already applied are skipped, and an edited file prints a warning instead of being re-run. |
| `npm run db:seed` | Truncates the operational tables and loads the demo dataset: 125 trees, inspections, images with embeddings, diagnoses, treatments, work orders, alerts, citizen reports and the five system users. Wards, species, diseases and treatments come from the mock data and `public/data/everleaf_database.json`. |
| `npm run db:setup` | Runs migrate, then seed. |
| `npm run db:reset` | **Drops and recreates the `public` schema** (all data is lost), then migrates. Run `db:seed` afterwards. |

If an extension is missing, the scripts stop and point back to this guide.

## 6. Run and verify

```powershell
npm run dev
```

- Sign in as admin or supervisor, then open `GET /api/db/status`. It reports the server version, the PostGIS and pgvector versions, the number of applied migrations and the tree count.
- API responses served from Postgres include `"data_source": "postgres"`.
- In the SQL console (`/console`), the presets run as real `EXPLAIN (ANALYZE, BUFFERS)` inside a read-only transaction (5 s timeout, 500-row cap).

To switch back to the in-memory demo without editing `.env.local`:

```powershell
$env:EVERLEAF_DATA_SOURCE = "mock"; npm run dev
```

---

## What reads from Postgres today

These routes use the database when Postgres mode is on, and fall back to mock data otherwise:

| Route | Backed by |
|-------|-----------|
| `GET/POST /api/trees`, `GET/PUT/DELETE /api/trees/[id]` | `trees` + species + wards. Inserts go through the `trg_verify_tree_within_ward` spatial check (a 422 response on violation). Delete is a soft delete to `removed`. |
| `GET /api/wards` (`?lat=&lng=` for a point lookup) | `wards.boundary_geom` as GeoJSON, `ST_Contains` |
| `/api/queries/nearby-similar` | `fn_query1_nearby_visually_similar` (sql/09) |
| `/api/queries/ward-disease-search` | `fn_query2_ward_disease_search` (sql/10) |
| `/api/queries/contagion-clusters` | `fn_query3_contagion_clusters` (sql/11) |
| `POST /api/upload`, `GET /api/images/<id>` | Photo bytes are stored **in PostgreSQL** (`image_blobs.content`, BYTEA, sql/23), deduplicated by SHA-256, and served back from `/api/images/<blob_id>` with long-lived cache headers. `inspection_images.blob_id` points at the bytes, and `file_path` holds that URL. `npm run db:import-photos` moves any photo rows that still reference files under `public/` into the database; the seed does this automatically. |
| `GET/POST /api/inspections` | `inspections` + `inspection_images`. A new inspection fires `trg_inspections_update_last_inspected` (tree score, status, last-inspected date). An attached photo is stored with `image_embedding = NULL`, meaning *embedding pending* (sql/22), until a real CLIP model fills it in. Field inspectors can only inspect trees in their own ward. |
| `POST /api/console/execute` | Read-only SQL with an EXPLAIN plan |
| `/api/cron/refresh-views` | `sp_refresh_ward_health_summary_concurrently` (sql/17) |
| `GET /api/db/status` | Connection and extension status |

Writes run inside a transaction that sets `app.current_user_id`, `app.current_user_role` and `app.current_user_ward`. The RLS policies (sql/19) and the audit trigger read these settings, so `audit_log` records the signed-in user.

**Still mock-only:** alerts and triage, procedures/dispatch, work orders, analytics, citizen reports, `auth/rls-test`, and the client pages that import the mock data directly (map ward polygons, analytics, alerts, showcase, `trees/new`). The tree directory, tree detail, inspections list and new-inspection pages already load from the API.

Photo uploads re-encode images with Python + Pillow (`python` on Windows, `python3` elsewhere; override with `PYTHON_BIN`).

## Troubleshooting

| Symptom | Fix |
|---------|-----|
| `Missing PostgreSQL extensions: vector` | pgvector isn't installed into *this* PostgreSQL install. Re-run step 2 with the correct `PGROOT`. |
| `password authentication failed` | Check the user and password in `DATABASE_URL`. URL-encode special characters (`@` → `%40`). |
| Migration warns `changed since it was applied` | You edited an already-applied SQL file. Run `npm run db:reset` and then `npm run db:seed` to rebuild from scratch. |
| `Another next dev server is already running` | Next 16 allows one dev server per folder. Stop the other one first. |
