# EverLeafDB — Viva & Demo Explainer

---

## 1. What It Does

EverLeafDB is an urban tree health and forestry management system for municipalities (modeled on Bengaluru/BBMP wards). Instead of keeping tree registers, ward maps, inspection photos, and maintenance tickets in separate tools, it stores **relational records, PostGIS GPS locations/ward polygons, and 512-dimensional photo/text vectors** inside a single PostgreSQL database. When a field inspector logs an inspection or uploads a photo of a diseased leaf or trunk, the system finds visually similar historical cases (with confirmed diseases and past treatment cure rates) and lets supervisors atomically confirm a diagnosis and dispatch a field crew work order.

---

## 2. How to Run It

EverLeafDB runs in **two modes**: an instant **in-memory mock mode** (no PostgreSQL needed) and **live PostgreSQL + PostGIS + pgvector mode**.

### Option A: Quick Demo / Mock Mode (Zero Database Setup)

```powershell
cd D:\coding_files\DBMS\frontend
npm install
$env:EVERLEAF_DATA_SOURCE = "mock"
npm run dev
```

Open `http://localhost:3000`. (If `DATABASE_URL` is unset in `frontend/.env.local`, mock mode is used automatically.)

### Option B: Full PostgreSQL + PostGIS + pgvector Mode

1. Ensure PostgreSQL (16/18) has the `postgis`, `vector` (pgvector), and `uuid-ossp` extensions installed, and create database `everleafdb`:

```sql
CREATE DATABASE everleafdb;
```

2. Configure `frontend/.env.local` with `DATABASE_URL`, `EVERLEAF_AUTH_SECRET`, and `EVERLEAF_STAFF_PASSWORD_HASH` (plus optional `GEMINI_API_KEY` for live `gemini-embedding-2` search and natural-language SQL):

```powershell
cd D:\coding_files\DBMS\frontend
node -e "const c=require('crypto');const s=c.randomBytes(16).toString('hex');console.log('EVERLEAF_AUTH_SECRET='+c.randomBytes(32).toString('hex'));console.log('EVERLEAF_STAFF_PASSWORD_HASH='+s+':'+c.scryptSync(process.argv[1],s,64).toString('hex'))" "your-passcode"
```

3. Apply all SQL migrations (`sql/01` through `sql/25`), seed the database, and start the Next.js server:

```powershell
cd D:\coding_files\DBMS\frontend
npm install
npm run db:setup
npm run dev
```

*(Optional, if `GEMINI_API_KEY` is set and you want to compute/recompute 512-d embeddings for all stored inspection photos:)*

```powershell
cd D:\coding_files\DBMS\frontend
node scripts/embed-inspection-images.mjs
```

---

## 3. Tech Stack & Why Each Piece Is Used

| Layer | Technology | Why It Is Used Here |
| :--- | :--- | :--- |
| **Core RDBMS** | **PostgreSQL 16 / 18** | Enforces 3NF relational integrity, ACID transactions, triggers, stored procedures, materialized views, and Row-Level Security (RLS). |
| **Geospatial Extension** | **PostGIS (`postgis`)** | Stores ward boundaries (`GEOMETRY(Polygon, 4326)`) and tree coordinates (`GEOMETRY(Point, 4326)`), enabling `ST_Contains` ward checks, `ST_DWithin` meter-radius searches, and GiST spatial indexing. |
| **Vector Extension** | **pgvector (`vector`)** | Stores 512-d L2-normalized image/text embeddings (`vector(512)`) inside `inspection_images` and runs fast cosine-distance (`<=>`) Approximate Nearest Neighbor (ANN) search via HNSW indexes. |
| **Frontend & API Backend** | **Next.js 16 (App Router), React 19, TypeScript** | Serves both the multi-role web UI (`/trees`, `/map`, `/inspections/new`, `/similarity`, `/alerts`, `/work-orders`, `/analytics`, `/console`, `/report`) and REST API routes (`src/app/api/**`) in one codebase. |
| **UI & Visualization** | **Tailwind CSS v4, Radix UI (`@radix-ui/*`), Lucide icons, Leaflet, Three.js** | Builds clean forms/tables/dialogs (`shadcn`-style components), interactive GIS ward/tree maps (`leaflet`), and the landing 3D geofence visualization (`three`). |
| **DB Driver & Validation** | **`pg` (node-postgres), `zod`** | Runs parameterized SQL queries and `BEGIN`/`COMMIT`/`ROLLBACK` transactions with session context (`withAppSession`) and request payload validation. |
| **Image Sanitization** | **Python + Pillow** (invoked from `src/lib/storage.ts`) | Validates image uploads (`JPEG`/`PNG`/`WebP`, max 10 MB), strips EXIF metadata (privacy/PII), re-encodes bytes, and stores deduplicated binary blobs in PostgreSQL (`image_blobs` via SHA-256). |
| **Multimodal AI** | **Google `gemini-embedding-2` (512-d Matryoshka) + Gemini Text-to-SQL** | Primary embedding engine (`src/lib/embedding.ts`) mapping photos and symptom text into the same 512-d space; also powers `/api/console/ask` natural-language read-only SQL generation (`src/lib/pg/ask.ts`). |
| **Legacy Vision Worker** | **FastAPI (`embedding_worker/app.py`)** | Originally designed as a local CLIP `ViT-B/32` microservice; currently returns HTTP 503 when no real aligned CLIP weights are installed so fake hash vectors are never used. |

---

## 4. Architecture: How the Parts Connect

1. **Client UI (Next.js Pages)** sends requests to **Next.js API Route Handlers** (`/api/*`).
2. **Auth & RBAC (`src/lib/request-auth.ts`)** verifies an HMAC-SHA256 `everleaf_session` cookie (signed at `/api/auth/session` using `scrypt`) for staff mutations (`admin`, `supervisor`, `field_inspector`), while public citizen hazard routes (`/api/reports`, `/api/reports/upload`) stay open.
3. **Dual-Mode Data Layer (`src/lib/pg/pool.ts`)**:
   - If `DATABASE_URL` is set (and `EVERLEAF_DATA_SOURCE !== "mock"`), API routes call helpers in `src/lib/pg/*.ts`, wrapping writes in `withAppSession()` (`set_config` for `app.current_user_id`, `app.current_user_role`, `app.current_user_ward`).
   - Otherwise, routes fall back to the in-memory mock engine (`src/lib/db.ts` + `public/data/everleaf_database.json`).
4. **External Services**: Image uploads run through Python/Pillow for EXIF stripping and are stored as `BYTEA` in `image_blobs`. Similarity search and `/console` NL-to-SQL call Google Gemini APIs when `GEMINI_API_KEY` is configured.

```mermaid
flowchart TB
    subgraph Client["Browser Client (Next.js React UI)"]
        UI_Staff["Staff Portals (/trees, /map, /inspections/new, /similarity, /alerts, /work-orders, /analytics, /console)"]
        UI_Public["Citizen Portal (/report, /report/track)"]
    end

    subgraph NextAPI["Next.js App Router API Layer (src/app/api/*)"]
        AUTH["HMAC Session & RBAC Guard (request-auth.ts)"]
        ROUTES["REST Handlers (/trees, /inspections, /alerts, /work-orders, /similarity, /queries/*, /console/*, /reports)"]
        IMG_PROC["Image Sanitizer (storage.ts -> Python Pillow EXIF strip)"]
    end

    subgraph External["AI / Worker Services"]
        GEMINI["Google Gemini API (gemini-embedding-2 512-d + NL-to-SQL)"]
        CLIP_STUB["embedding_worker/app.py (FastAPI CLIP stub, HTTP 503 if unconfigured)"]
    end

    subgraph DataLayer["Dual-Mode Persistence"]
        PG_POOL["pg Pool + withAppSession() (src/lib/pg/*.ts)"]
        MOCK["In-Memory Fallback (src/lib/db.ts + citizen_reports.json)"]
    end

    subgraph Postgres["PostgreSQL 16/18 + PostGIS + pgvector"]
        REL["3NF Relational Tables (17 tables + schema_migrations)"]
        GIS["PostGIS (ST_Contains, ST_DWithin, GiST)"]
        VEC["pgvector (vector(512), <=>, HNSW)"]
        LOGIC["Triggers, Stored Procedures, Views, Materialized Views, RLS"]
        BLOBS["image_blobs (BYTEA + SHA-256 dedup)"]
    end

    UI_Staff -->|HTTPS + Cookie| AUTH --> ROUTES
    UI_Public -->|HTTPS| ROUTES
    ROUTES --> IMG_PROC
    ROUTES <-->|512-d vectors / SQL| GEMINI
    ROUTES -.->|Optional fallback| CLIP_STUB
    ROUTES -->|DATABASE_URL set| PG_POOL
    ROUTES -->|Mock mode| MOCK
    PG_POOL -->|SQL + SET LOCAL session vars| Postgres
    Postgres --- REL
    Postgres --- GIS
    Postgres --- VEC
    Postgres --- LOGIC
    Postgres --- BLOBS
```

---

## 5. Database Design & Normalization

### All Tables in `sql/` (17 Domain Tables + 1 Migration Tracker)

1. **`species`** (`sql/01_schema.sql`) — Botanical catalog.
   - Columns: `species_id` (**PK**, `SERIAL`), `scientific_name` (**UNIQUE**), `common_name`, `typical_lifespan_years` (`CHECK > 0`), `growth_rate` (`CHECK IN ('SLOW','MODERATE','FAST')`), `foliage_type`, `created_at`.
2. **`wards`** (`sql/01_schema.sql`, `sql/02_postgis_spatial.sql`) — Municipal ward polygons.
   - Columns: `ward_id` (**PK**, `SERIAL`), `ward_number` (**UNIQUE**), `name`, `zone`, `boundary_geom` (`GEOMETRY(Polygon, 4326)`, `ST_IsValid`, `POLYGON/MULTIPOLYGON`), `area_sq_km` (`CHECK > 0`), `canopy_cover_percent` (`0..100`), `created_at`.
3. **`users`** (`sql/01_schema.sql`) — Staff and reporters.
   - Columns: `user_id` (**PK**, `UUID`), `username` (**UNIQUE**), `email` (**UNIQUE**), `password_hash`, `role` (`user_role` enum), `assigned_ward_id` (**FK** -> `wards.ward_id` `ON DELETE SET NULL`), `is_active`, `created_at`.
4. **`trees`** (`sql/01_schema.sql`, `sql/02_postgis_spatial.sql`) — Registered urban tree specimens.
   - Columns: `tree_id` (**PK**, `UUID`), `tag_number` (**UNIQUE**), `species_id` (**FK** -> `species`, `RESTRICT`), `ward_id` (**FK** -> `wards`, `RESTRICT`), `location_geom` (`GEOMETRY(Point, 4326)`), `planted_date` (`<= CURRENT_DATE`), `height_meters` (`> 0`), `girth_cm` (`> 0`), `canopy_spread_m` (`>= 0`), `health_status` (`tree_health_status` enum), `condition_score` (`1..5`, trigger-cached), `last_inspected_at`, `created_at`.
5. **`inspections`** (`sql/01_schema.sql`, `sql/03_pgvector_hnsw.sql`) — Field visits.
   - Columns: `inspection_id` (**PK**, `UUID`), `tree_id` (**FK** -> `trees`, `CASCADE`), `inspector_id` (**FK** -> `users`, `RESTRICT`), `inspected_at`, `condition_score` (`1..5`), `field_notes`, `notes_embedding` (`vector(512)` nullable, `CHECK` 512 dims), `created_at`.
6. **`image_blobs`** (`sql/23_image_blobs.sql`) — Deduplicated raw photo bytes inside Postgres.
   - Columns: `blob_id` (**PK**, `UUID`), `content` (`BYTEA`, `STORAGE EXTERNAL`), `mime_type` (`image/jpeg|png|webp`), `byte_size` (`1..10MB`, `CHECK octet_length(content) = byte_size`), `sha256` (`CHAR(64)` **UNIQUE**), `uploaded_by` (**FK** -> `users`, `SET NULL`), `created_at`.
7. **`inspection_images`** (`sql/01`, `sql/22`, `sql/23`, `sql/25`) — Photos & 512-d symptom vectors linked to inspections.
   - Columns: `image_id` (**PK**, `UUID`), `inspection_id` (**FK** -> `inspections`, `CASCADE`), `file_path`, `body_part` (`organ_body_part` enum), `image_embedding` (`vector(512)`, nullable per `sql/22`, `CHECK` 512 dims), `captured_at`, `blob_id` (**FK** -> `image_blobs`, `RESTRICT`), `embedding_model` (`VARCHAR(60)`, added in `sql/25`).
8. **`reference_images`** (`sql/24_reference_images.sql`) — Curated species cover/gallery photos with CC attribution.
   - Columns: `blob_id` (**PK, FK** -> `image_blobs`, `CASCADE`), `species_id` (**FK** -> `species`, `CASCADE`), `title`, `source_url` (**UNIQUE**), `author`, `license`, `license_url`, `is_primary` (partial unique index `WHERE is_primary` per `species_id`), `created_at`.
9. **`diseases`** (`sql/01_schema.sql`) — Master disease catalog.
   - Columns: `disease_id` (**PK**, `SERIAL`), `name` (**UNIQUE**), `category` (`fungal|bacterial|viral|pest|nutrient`), `severity_level` (`disease_severity` enum), `symptoms_description`, `created_at`.
10. **`species_disease_susceptibility`** (`sql/01_schema.sql`) — M:N bridge between `species` and `diseases`.
    - Columns: `species_id` (**PK, FK** -> `species`, `CASCADE`), `disease_id` (**PK, FK** -> `diseases`, `CASCADE`), `vulnerability_index` (`LOW|MODERATE|HIGH`).
11. **`diagnoses`** (`sql/01_schema.sql`) — Confirmed clinical diagnoses.
    - Columns: `diagnosis_id` (**PK**, `UUID`), `inspection_id` (**FK** -> `inspections`, `CASCADE`), `disease_id` (**FK** -> `diseases`, `RESTRICT`), `confirmed_by_id` (**FK** -> `users`, `RESTRICT`), `confidence_source` (`manual|vector_suggested`), `similarity_score`, `notes`, `diagnosed_at`.
12. **`treatments`** (`sql/01_schema.sql`) — Master treatment protocols.
    - Columns: `treatment_id` (**PK**, `SERIAL`), `name` (**UNIQUE**), `treatment_type` (`chemical|biological|pruning|soil_amendment`), `standard_cost` (`>= 0`), `typical_duration_days` (`> 0`), `created_at`.
13. **`treatment_records`** (`sql/01_schema.sql`) — Treatments administered for a diagnosis.
    - Columns: `treatment_record_id` (**PK**, `UUID`), `diagnosis_id` (**FK** -> `diagnoses`, `CASCADE`), `treatment_id` (**FK** -> `treatments`, `RESTRICT`), `start_date`, `end_date` (`CHECK >= start_date`), `outcome_status` (`treatment_outcome` enum), `actual_cost` (`>= 0`), `inspector_remarks`, `created_at`.
14. **`work_orders`** (`sql/01_schema.sql`) — Crew dispatch tickets.
    - Columns: `order_id` (**PK**, `UUID`), `tree_id` (**FK** -> `trees`, `CASCADE`), `diagnosis_id` (**FK** -> `diagnoses`, `SET NULL`), `assigned_to_user_id` (**FK** -> `users`, `RESTRICT`), `priority` (`work_order_priority`), `status` (`work_order_status`), `due_date`, `assigned_crew`, `cost_estimate_usd` (`>= 0`), `closed_at`, `created_at`.
15. **`alerts`** (`sql/01_schema.sql`) — Automated risk alerts from vector matches.
    - Columns: `alert_id` (**PK**, `UUID`), `tree_id` (**FK** -> `trees`, `CASCADE`), `inspection_id` (**FK** -> `inspections`, `CASCADE`), `reason`, `similarity_score`, `severity` (`disease_severity`), `status` (`alert_status`), `created_at`.
16. **`audit_log`** (`sql/01_schema.sql`) — Append-only mutation history.
    - Columns: `log_id` (**PK**, `BIGSERIAL`), `user_id` (**FK** -> `users`, `SET NULL`), `action`, `table_name`, `record_id` (`UUID`), `old_values` (`JSONB`), `new_values` (`JSONB`), `performed_at`.
17. **`citizen_reports`** (`sql/20_citizen_reporting.sql`) — Unauthenticated public hazard reports.
    - Columns: `report_id` (**PK**, `UUID`), `tracking_code` (**UNIQUE**), `reporter_name`, `reporter_phone`, `reporter_email`, `location` (`GEOMETRY(Point, 4326)`), `ward_id` (**FK** -> `wards`, `SET NULL`), `address_landmark`, `hazard_category`, `urgency_level`, `description`, `photo_url`, `status`, `supervisor_notes`, `created_at`, `resolved_at`.
18. **`schema_migrations`** (created by `frontend/scripts/db/migrate.mjs`) — Tracks applied SQL files: `filename` (**PK**), `checksum` (SHA-256), `applied_at`.

### ER Diagram

```mermaid
erDiagram
    SPECIES ||--o{ TREE : "classifies (1:N)"
    WARD ||--o{ TREE : "contains (1:N)"
    WARD ||--o{ USER : "assigned_to (1:N)"
    WARD ||--o{ CITIZEN_REPORT : "spatially_tags (1:N)"
    SPECIES ||--o{ REFERENCE_IMAGE : "illustrated_by (1:N)"
    IMAGE_BLOB ||--o| REFERENCE_IMAGE : "stores_bytes (1:0..1)"
    USER ||--o{ IMAGE_BLOB : "uploads (1:N)"
    USER ||--o{ INSPECTION : "conducts (1:N)"
    TREE ||--o{ INSPECTION : "receives (1:N)"
    INSPECTION ||--o{ INSPECTION_IMAGE : "has_photos (1:N)"
    IMAGE_BLOB ||--o{ INSPECTION_IMAGE : "deduplicates (1:N)"
    INSPECTION ||--o{ DIAGNOSIS : "produces (1:N)"
    DISEASE ||--o{ DIAGNOSIS : "diagnosed_as (1:N)"
    USER ||--o{ DIAGNOSIS : "confirmed_by (1:N)"
    SPECIES ||--o{ SPECIES_DISEASE_SUSCEPTIBILITY : "has (M:N)"
    DISEASE ||--o{ SPECIES_DISEASE_SUSCEPTIBILITY : "affects (M:N)"
    DIAGNOSIS ||--o{ TREATMENT_RECORD : "prescribes (1:N)"
    TREATMENT ||--o{ TREATMENT_RECORD : "applied_via (1:N)"
    TREE ||--o{ WORK_ORDER : "targets (1:N)"
    DIAGNOSIS ||--o{ WORK_ORDER : "triggers (1:N)"
    USER ||--o{ WORK_ORDER : "assigned_to (1:N)"
    TREE ||--o{ ALERT : "raises (1:N)"
    INSPECTION ||--o{ ALERT : "sources (1:N)"
    USER ||--o{ AUDIT_LOG : "performs (1:N)"
```

### Normalization Level & Why

- **Target level: Third Normal Form (3NF)** (see `README.md` normalization walkthrough).
  - **1NF:** Every column is atomic (no comma-separated image URLs or treatment lists); multiple photos per inspection live in `inspection_images`, and multiple treatments per diagnosis live in `treatment_records`.
  - **2NF:** All tables except the `species_disease_susceptibility(species_id, disease_id)` junction table have single-column surrogate PKs (`UUID` or `SERIAL`), so partial dependencies are impossible; in the junction table, `vulnerability_index` depends on the whole composite key `(species_id, disease_id)`.
  - **3NF:** Non-key attributes never depend transitively on another non-key attribute. Species metadata (`scientific_name`, `typical_lifespan_years`) lives in `species`, ward geometry (`boundary_geom`) in `wards`, disease severity in `diseases`, treatment standard cost in `treatments`, and binary bytes deduplicated by SHA-256 in `image_blobs`.
- **Controlled denormalization (trade-off):** `trees.condition_score` and `trees.last_inspected_at` cache the latest inspection values directly on `trees` so map/overdue queries avoid scanning `inspections`. They stay consistent via the `trg_inspections_update_last_inspected` trigger. *(Note: `Yettinahole_Normalization.docx` in the repo root is an unrelated sample DBMS document for a water project, not EverLeafDB's schema.)*

---

## 6. Key SQL Queries, Triggers & Procedures (Plain Words)

### Database Triggers
- **`trg_verify_tree_within_ward` (`sql/02_postgis_spatial.sql`)**: `BEFORE INSERT OR UPDATE` on `trees`. Checks `ST_Contains(ward.boundary_geom, NEW.location_geom)`. Rejects registration with `check_violation` (`23514`) if a tree's GPS pin is outside its assigned ward polygon.
- **`trg_inspections_update_last_inspected` (`sql/06_triggers_core.sql`)**: `AFTER INSERT` on `inspections`. Updates `trees.last_inspected_at` and `trees.condition_score` (only if the new inspection is newer, so back-dated imports don't overwrite newer data), and automatically sets `health_status = 'under_treatment'` if `condition_score = 1`.
- **`trg_trees_audit_trail`, `trg_diagnoses_audit_trail`, `trg_work_orders_audit_trail` (`sql/06_triggers_core.sql`)**: `AFTER INSERT OR UPDATE OR DELETE` calling `trg_fn_audit_trail()`. Reads `app.current_user_id` from the transaction context and writes an immutable row to `audit_log` with `old_values` and `new_values` as `JSONB`.
- **`trg_inspection_images_risk_detection` (`sql/07_trigger_risk_detection.sql`)**: `AFTER INSERT` on `inspection_images`. If `NEW.image_embedding IS NOT NULL`, it sets `hnsw.ef_search = 64` and runs a pgvector `<=>` search against past `CRITICAL` disease photos of the same species. If cosine similarity `>= 0.82` (`distance <= 0.18`), it inserts a `PENDING` `CRITICAL` alert and escalates the tree to `under_treatment`.
- **`trg_assign_citizen_report_ward` (`sql/20_citizen_reporting.sql`)**: `BEFORE INSERT` on `citizen_reports`. Automatically fills `ward_id` by finding which `wards.boundary_geom` contains `NEW.location` via `ST_Contains`.

### Stored Procedures & Transactional Functions
- **`sp_confirm_diagnosis_and_dispatch_order` (`sql/15_procedures_atomic_dispatch.sql`)**: Supervisor triage procedure. Locks the target `PENDING` alert row with `SELECT ... FOR UPDATE` (so two supervisors cannot dispatch the same alert concurrently), validates disease/treatment/supervisor FKs, and in one atomic transaction inserts a `diagnoses` row, a `treatment_records` row, and a `work_orders` row, flips the alert to `ACTIONED`, and logs a `DISPATCH` entry in `audit_log`.
- **`fn_transition_work_order_status` (`sql/16_work_orders_kanban.sql`)**: Locks the work order with `FOR UPDATE`, updates `status`, sets or clears `closed_at` when moving to/from `COMPLETED`/`CANCELLED`, and logs the state transition in `audit_log`.
- **`sp_refresh_ward_health_summary_concurrently` (`sql/17_materialized_views_refresh.sql`)**: Runs `REFRESH MATERIALIZED VIEW CONCURRENTLY mv_ward_health_summary` (enabled by unique index `idx_mv_ward_health_pk`), updating cached ward dashboard stats without blocking reads, and records refresh duration in `audit_log`.
- **`sp_set_app_session_context` (`sql/19_security_rbac_rls.sql`)**: Calls `set_config(..., true)` to bind `app.current_user_id`, `app.current_user_role`, and `app.current_user_ward` for the current transaction.

### Key Hybrid Queries & Analytical Views
- **Case-Based Precedents (`fn_retrieve_case_precedents` in `sql/08` & `findPrecedents` in `frontend/src/lib/pg/similarity.ts`)**: Ranks stored inspection photos by cosine distance (`image_embedding <=> query_vector`), deduplicating by `blob_id` and joining `diagnoses`, `diseases`, `treatment_records`, and `treatments` to explain *why* a photo matches and which treatment cured it.
- **Hybrid Query 1 (`fn_query1_nearby_visually_similar` in `sql/09`)**: Combines relational (`t.species_id`), spatial (`ST_DWithin` within 500 m on `location_geom::geography`), and vector (`<=>` ordering) in one SQL query to find similar sick trees of the same species nearby.
- **Hybrid Query 2 (`fn_query2_ward_disease_search` in `sql/10`)**: Filters by `ward_id`, `species_id`, and `outcome_status = 'SUCCESSFUL'`, then ranks by cosine distance to show treatments that actually worked in that ward.
- **Hybrid Query 3 (`fn_query3_contagion_clusters` in `sql/11`)**: Takes `CRITICAL` `PENDING` alerts as epicenters, finds nearby trees within `p_danger_radius_meters` (`ST_DWithin`) whose photos match the outbreak vector and haven't been inspected/treated recently, and classifies quarantine priority (`EMERGENCY_ISOLATE`, `HIGH_QUARANTINE`, `MONITOR_BUFFER`).
- **Hybrid Query 4 (`fn_query4_treatment_efficacy_ranking` in `sql/12`)**: Aggregates cure rate (`COUNT(*) FILTER (WHERE outcome_status = 'SUCCESSFUL')`), average cost, duration, and cost-per-cure, ranking treatments per disease with `DENSE_RANK() OVER (PARTITION BY dis.disease_id ...)`.
- **Hybrid Queries 5 & 6 (`fn_query5_overdue_inspections`, `fn_query6_tree_mortality_drivers` in `sql/13`)**: Lists trees uninspected for > 180 days ranked per ward via `ROW_NUMBER()`, and computes lifespan deficit (`typical_lifespan_years - actual_lifespan`) and top fatal pathogen per species using CTEs + window functions.
- **Materialized & Standard Views (`sql/14`, `16`, `17`, `18`, `20`, `21`)**: `mv_ward_health_summary` (pre-aggregated ward KPIs), `vw_supervisor_triage_queue`, `vw_work_orders_kanban`, `vw_executive_city_kpis`, `vw_health_status_distribution`, `vw_species_biodiversity_distribution`, `vw_citizen_reports_triage`, and `vw_admin_audit_trail_analytics`.

---

## 7. Walkthrough of Main User Flows (With File Paths)

1. **Staff Login & Session Context**
   - UI: `frontend/src/app/login/page.tsx` -> `POST /api/auth/session` (`frontend/src/app/api/auth/session/route.ts`).
   - Verifies staff passcode via `scrypt` (`verifyStaffPassword`) and sets an `HttpOnly` HMAC-SHA256 cookie (`everleaf_session`) via `frontend/src/lib/request-auth.ts`. Protected API routes call `requireStaffAuth()` and pass `{ userId, role, wardId }` into `withAppSession()` (`frontend/src/lib/pg/pool.ts`).

2. **Tree Directory, Spatial Map & Ward-Validated Registration**
   - Browse/Map: `frontend/src/app/trees/page.tsx` and `frontend/src/app/map/page.tsx` -> `GET /api/trees` (`frontend/src/app/api/trees/route.ts`) & `GET /api/wards` (`frontend/src/app/api/wards/route.ts`).
   - Register new tree: `frontend/src/app/trees/new/page.tsx` -> `POST /api/trees` -> `createTree()` (`frontend/src/lib/pg/catalog.ts`). Postgres auto-detects the ward if omitted (`fn_detect_ward_for_coordinate`), and `trg_verify_tree_within_ward` rejects invalid pins with HTTP `422` (`SQLSTATE 23514`).

3. **Field Inspection & Deduplicated Photo Upload**
   - UI: `frontend/src/app/inspections/new/page.tsx` -> first uploads image to `POST /api/upload` (`frontend/src/app/api/upload/route.ts`).
   - `prepareUploadedImage()` (`frontend/src/lib/storage.ts`) strips EXIF via Python/Pillow; `storeImageBlob()` (`frontend/src/lib/pg/images.ts`) stores bytes in `image_blobs` (deduplicated by `sha256`) and serves them via `GET /api/images/[id]`.
   - Form submits to `POST /api/inspections` (`frontend/src/app/api/inspections/route.ts` -> `createInspection()` in `frontend/src/lib/pg/inspections.ts`), inserting into `inspections` + `inspection_images` (with `image_embedding = NULL` until embedded), firing `trg_inspections_update_last_inspected` and `trg_trees_audit_trail`.

4. **Multimodal Similarity Lab (Photo or Text -> Case Precedents)**
   - UI: `frontend/src/app/similarity/page.tsx` -> `GET/POST /api/similarity` (`frontend/src/app/api/similarity/route.ts`).
   - Accepts a stored `blob_id`, a newly uploaded photo, or a text symptom description; embeds it to 512 dims with `gemini-embedding-2` (`frontend/src/lib/embedding.ts`); runs `findPrecedents()` (`frontend/src/lib/pg/similarity.ts`) using `<=>` cosine distance and calls `fn_query4_treatment_efficacy_ranking` to recommend the best treatment.

5. **Supervisor Triage & Atomic Work Order Kanban**
   - Triage UI: `frontend/src/app/alerts/page.tsx` -> `GET/POST /api/alerts` (`frontend/src/app/api/alerts/route.ts` -> `frontend/src/lib/pg/triage.ts`).
   - Loads `vw_supervisor_triage_queue` + `fn_get_triage_precedent_comparison`. Confirming dispatches via `CALL sp_confirm_diagnosis_and_dispatch_order(...)` atomically.
   - Kanban UI: `frontend/src/app/work-orders/page.tsx` -> `GET/PATCH /api/work-orders` (`frontend/src/app/api/work-orders/route.ts` -> `frontend/src/lib/pg/work-orders.ts`) reading `vw_work_orders_kanban` and updating status via `fn_transition_work_order_status`.

6. **Executive Analytics, Materialized View Refresh & SQL Console**
   - Analytics UI: `frontend/src/app/analytics/page.tsx`, `canopy-health/page.tsx`, `treatment-efficacy/page.tsx` -> `/api/analytics/*` (`frontend/src/lib/pg/analytics.ts`) + `POST /api/cron/refresh-views` (`frontend/src/lib/pg/ops.ts`).
   - SQL Console UI: `frontend/src/app/console/page.tsx` -> `POST /api/console/execute` (`executeConsoleSql` in `frontend/src/lib/pg/console.ts` runs `BEGIN READ ONLY` + `statement_timeout = 5000` + `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)`) and `POST /api/console/ask` (natural language -> Gemini SQL -> `validateGeneratedSql` in `frontend/src/lib/sql-guard.ts` -> read-only execution).

7. **Public Citizen Hazard Portal**
   - UI: `frontend/src/app/report/page.tsx` and `frontend/src/app/report/track/page.tsx` -> `POST /api/reports/upload` and `GET/POST /api/reports` (`frontend/src/app/api/reports/route.ts`).
   - Inserts into `citizen_reports` (trigger `trg_assign_citizen_report_ward` assigns `ward_id` via `ST_Contains`) and returns a `tracking_code` for public status tracking.

---

## 8. 15 Likely Viva Questions & Short Correct Answers

1. **Q: Why store PostGIS coordinates and pgvector embeddings in PostgreSQL instead of MongoDB + Pinecone?**
   **A:** Keeping relational data, spatial polygons, and 512-d vectors in one engine avoids dual-write synchronization bugs and lets one ACID transaction and query planner join `ST_DWithin`, `species_id`, and `<=>` vector similarity together.
2. **Q: What normalization form is the schema in, and give an example of how you achieved 3NF.**
   **A:** 3NF. Instead of repeating species names/lifespans or ward polygons on every tree row (or disease severity on every inspection), those attributes are separated into `species`, `wards`, and `diseases`, referenced only by integer FKs.
3. **Q: How are `M:N` relationships handled in this schema?**
   **A:** Through associative/junction tables—specifically `species_disease_susceptibility(species_id, disease_id)` with a composite primary key `(species_id, disease_id)` and `vulnerability_index`, and `treatment_records` bridging `diagnoses` and `treatments`.
4. **Q: Why use `ON DELETE RESTRICT` on `species`/`wards` but `ON DELETE CASCADE` on `inspections`/`inspection_images`?**
   **A:** Master taxonomy/ward rows shouldn't be accidentally deleted while living trees reference them (`RESTRICT`), whereas child inspection logs and photos have no meaning without their parent tree or inspection (`CASCADE`). Trees themselves use soft delete (`health_status = 'removed'`).
5. **Q: What is the difference between `GEOMETRY` and `GEOGRAPHY` in PostGIS, and how does this project use both?**
   **A:** `GEOMETRY(Point/Polygon, 4326)` stores planar lon/lat degrees (used for `ST_Contains`), while casting `::geography` computes true geodesic distances in meters (used in `ST_DWithin` and `ST_Distance`). We even added `idx_trees_location_geog_gist` on `(location_geom::geography)` so meter-radius queries still use a GiST index.
6. **Q: What index types are used in EverLeafDB and what is each for?**
   **A:** **B-Tree** for FK/status/date lookups (`trees(ward_id)`, `inspections(tree_id, inspected_at DESC)`), **GiST** (R-Tree) for 2D spatial bounds/polygons (`location_geom`, `boundary_geom`), **HNSW** for approximate nearest-neighbor cosine search on `vector(512)`, and **partial/unique indexes** like `idx_mv_ward_health_pk` and `idx_inspection_images_embedding_pending`.
7. **Q: Why HNSW instead of IVFFlat for pgvector, and why cosine distance (`<=>`) instead of L2?**
   **A:** HNSW builds a multi-layer graph with high recall (~95%+) without needing a prior k-means training step that goes stale as new photos arrive. Cosine distance (`1 - similarity`) compares vector direction rather than magnitude, making it robust to lighting differences (and vectors are L2-normalized).
8. **Q: Explain how `sp_confirm_diagnosis_and_dispatch_order` prevents two supervisors from dispatching the same alert twice.**
   **A:** It runs `SELECT ... FROM alerts WHERE alert_id = p_alert_id FOR UPDATE` (pessimistic row-level lock). The second concurrent transaction blocks until the first commits (`status = 'ACTIONED'`), then sees `v_current_status <> 'PENDING'` and raises `55P03` conflict, rolling back cleanly.
9. **Q: What happens when a transaction fails mid-way inside `sp_confirm_diagnosis_and_dispatch_order`?**
   **A:** Because PostgreSQL executes the procedure atomically, any exception (e.g., invalid `disease_id` `23503`) rolls back the `diagnoses`, `treatment_records`, `work_orders`, `alerts`, and `audit_log` changes together—no orphan work orders are left behind.
10. **Q: Why use a Materialized View (`mv_ward_health_summary`) instead of a regular SQL View for `/analytics`?**
    **A:** A regular view re-runs multi-table `LEFT JOIN`s and counts across all wards/trees/alerts on every dashboard load, whereas the materialized view caches pre-aggregated rows on disk for sub-5ms reads.
11. **Q: What is required for `REFRESH MATERIALIZED VIEW CONCURRENTLY` to work?**
    **A:** At least one `UNIQUE` index on the materialized view with no `WHERE` clause—here `idx_mv_ward_health_pk ON mv_ward_health_summary(ward_id)`—so PostgreSQL can diff old and new rows without taking an `ACCESS EXCLUSIVE` read-blocking lock.
12. **Q: How does `trg_fn_audit_trail()` know *which* application user modified a row?**
    **A:** The Next.js backend opens a transaction via `withAppSession()` and sets `app.current_user_id` using `set_config(..., true)` (transaction-local). The `AFTER` trigger reads `current_setting('app.current_user_id', true)` and records `to_jsonb(OLD)` and `to_jsonb(NEW)` in `audit_log`.
13. **Q: Why store inspection photos in `image_blobs` (`BYTEA`) inside PostgreSQL instead of only local disk paths?**
    **A:** Storing bytes in `image_blobs` (with `STORAGE EXTERNAL` so PostgreSQL skips re-compressing JPEGs/PNGs, plus a `UNIQUE` `sha256` hash) keeps photos transactional with their metadata, deduplicates identical images, and makes `pg_dump` backups self-contained.
14. **Q: How does the SQL Console (`/console`) prevent SQL injection or accidental data deletion?**
    **A:** It requires `admin` auth, wraps execution in `BEGIN READ ONLY` with `SET LOCAL statement_timeout = 5000` and a 500-row cap; for NL-to-SQL (`/api/console/ask`), `validateGeneratedSql()` also blocks multi-statements, non-`SELECT`/`WITH` statements, and `password_hash` references.
15. **Q: Why do you use `LEFT JOIN LATERAL (... LIMIT 1)` in `vw_supervisor_triage_queue` and `INSPECTION_SELECT`?**
    **A:** An inspection can have multiple photos or diagnoses; a regular `LEFT JOIN` would multiply rows, whereas `LEFT JOIN LATERAL (... ORDER BY ... LIMIT 1)` cleanly fetches only the primary photo or latest diagnosis per inspection.

---

## 9. Weak Spots an Examiner May Poke At (and How to Answer)

1. **Row-Level Security (RLS) bypass when connecting as `postgres` superuser/table owner**
   - *Reality in code:* `sql/19_security_rbac_rls.sql` defines full RLS policies on `trees`, `inspections`, and `work_orders`, and `withAppSession()` sets the session variables. However, `DATABASE_URL` typically connects as `postgres` (superuser/owner), which bypasses RLS in PostgreSQL—so `src/lib/pg/inspections.ts` explicitly enforces the ward check in TypeScript too, and `/api/auth/rls-test` evaluates `evaluateRlsAccess()` in TS.
   - *How to answer:* *"We implemented the database-level RLS policies in `sql/19` and pass `SET LOCAL app.current_user_*` on every write transaction. In local dev we connect as the `postgres` owner for convenience (and enforce the same ward check in the API layer as defense-in-depth); in production, switching `DATABASE_URL` to a non-owner `FORCE ROW LEVEL SECURITY` role activates the DB policies without code changes."*

2. **Docs mention CLIP `ViT-B/32` & FastAPI `embedding_worker`, but the code uses `gemini-embedding-2` and leaves newly uploaded inspection embeddings `NULL`**
   - *Reality in code:* `README.md`/`TRD.md` describe CLIP `ViT-B/32` via FastAPI. In `embedding_worker/app.py`, the heuristic vector code was intentionally disabled (returning HTTP `503`) so fake color-hash vectors aren't stored as CLIP embeddings. The live Similarity Lab (`src/lib/embedding.ts`, `sql/25`) uses Google `gemini-embedding-2` (512-d Matryoshka), and `POST /api/inspections` stores photos with `image_embedding = NULL` (`sql/22`) until embedded by `scripts/embed-inspection-images.mjs`.
   - *How to answer:* *"We refused to use fake heuristic vectors when local PyTorch/CLIP weights aren't installed, so we migrated `image_embedding` to `gemini-embedding-2` (512 dims) with an `embedding_model` column (`sql/25`) to prevent mixing vector spaces, and made `image_embedding` nullable (`sql/22`) with a partial index so field uploads never block if the embedding step runs asynchronously."*

3. **A few API routes are still mock-backed even when Postgres mode is enabled**
   - *Reality in code:* Core routes (`/api/trees`, `/api/wards`, `/api/inspections`, `/api/alerts`, `/api/work-orders`, `/api/analytics/*`, `/api/similarity`, `/api/queries/*`, `/api/console/*`, `/api/upload`, `/api/audit`, `/api/cron/refresh-views`) query PostgreSQL when `DATABASE_URL` is set. However, `/api/procedures/dispatch`, `/api/admin/backup`, `/api/admin/demo-reset`, and `/api/auth/rls-test` still run against the TypeScript mock engines (`stored-procedures.ts`, `backup-engine.ts`, `demo-sandbox.ts`, `auth-rbac.ts`), and `GET /api/reports` reads from the JSON store (`citizen_reports.json`) while `POST /api/reports` mirrors into PostgreSQL `citizen_reports`.
   - *How to answer:* *"The app was built incrementally from a mock prototype to PostgreSQL: all primary operational flows—including `/api/alerts` calling `sp_confirm_diagnosis_and_dispatch_order`—run against live Postgres, while `/api/procedures/dispatch` (the standalone rollback simulator) and `/api/admin/backup` remain sandboxed to protect the local DB during demos."*

4. **Controlled denormalization on `trees` (`condition_score`, `last_inspected_at`)**
   - *Examiner angle:* "Doesn't storing `condition_score` and `last_inspected_at` on `trees` violate 3NF since they come from `inspections`?"
   - *How to answer:* *"Yes, it is an intentional, trigger-maintained cache (`trg_inspections_update_last_inspected` in `sql/06`) to avoid joining/sorting all historical inspections on every map load and overdue query. The trigger only updates `trees` when `NEW.inspected_at >= last_inspected_at` so historical backfills can't corrupt current state."*

5. **Table-level lock during `createTree` (`LOCK TABLE trees IN SHARE ROW EXCLUSIVE MODE`)**
   - *Reality in code:* `src/lib/pg/catalog.ts` takes a `SHARE ROW EXCLUSIVE` lock on `trees` during `INSERT` to compute `MAX(tag_number) + 1` (`TREE-10xx`).
   - *How to answer:* *"We used `SHARE ROW EXCLUSIVE` so two concurrent registrations can't generate the same human-readable `TREE-XXXX` tag, while still allowing concurrent `SELECT` reads. At city-wide write scale, we would replace `MAX + 1` with a PostgreSQL `SEQUENCE`."*

6. **Shared staff passcode in `.env.local` instead of per-user DB password verification**
   - *Reality in code:* `src/app/api/auth/session/route.ts` looks up users from `SYSTEM_USERS` (`auth-rbac.ts`) and verifies one `EVERLEAF_STAFF_PASSWORD_HASH` via `scrypt`, rather than checking `users.password_hash` in PostgreSQL.
   - *How to answer:* *"For viva/demo ease across 4 roles (admin, supervisor, field inspector, citizen), login uses a single `scrypt`-hashed staff passcode and HMAC-signed session cookie while mapping to the seeded UUIDs in `users`; per-user hashes can be swapped in directly against `users.password_hash`."*

7. **Synthetic benchmarks vs live local counts**
   - *Reality in code:* `README.md` and `docs/EMPIRICAL_BENCHMARK_REPORT.md` quote 100k-row benchmark timings, while `npm run db:seed` loads ~125 trees for quick local testing.
   - *How to answer:* *"The seeded demo DB has ~125 trees so anyone can inspect every ward and photo quickly, while the benchmark numbers come from the scaled synthetic test suite (`scripts/benchmark-suite.ts` / `tests/benchmark_suite.py`) and live `EXPLAIN (ANALYZE, BUFFERS)` is runnable in `/console`."*

8. **Unrelated `Yettinahole_Normalization.docx` file in the root directory**
   - *Note:* If an examiner sees `Yettinahole_Normalization.docx` in the folder, clarify immediately that it is an unrelated reference document in the workspace; EverLeafDB's actual schema and 3NF normalization are in `README.md`, `sql/01_schema.sql`, and `rvce-reports/EverLeafDB_Normalization.pdf`.
