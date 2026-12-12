import fs from "fs";
import path from "path";
import { NextRequest, NextResponse } from "next/server";
import { requireStaffAuth } from "@/lib/request-auth";
import { executeSql } from "@/lib/query-engine";
import { hydrateCitizenReports } from "@/lib/citizen-reports-persistence";
import { isPostgresEnabled, scopedQuery, withAppSession, type AppSessionContext } from "@/lib/pg/pool";
import { imageUrl } from "@/lib/pg/images";

const ALLOWED_TABLES = [
  "trees",
  "species",
  "wards",
  "diseases",
  "treatments",
  "users",
  "inspections",
  "inspection_images",
  "diagnoses",
  "treatment_records",
  "work_orders",
  "alerts",
  "citizen_reports",
  "audit_log",
] as const;

interface ImageAsset {
  id: string; // full blob UUID for stored images, the file path for bundled ones
  filename: string;
  category: string;
  url: string;
  size_kb: number;
  details?: string; // extra searchable text: species, tracking code, author
}

function listAllPublicImages(): ImageAsset[] {
  const baseDir = path.resolve(process.cwd(), "public", "images");
  if (!fs.existsSync(baseDir)) return [];

  const assets: ImageAsset[] = [];
  const categories = fs
    .readdirSync(baseDir, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name);

  for (const cat of categories) {
    const catDir = path.join(baseDir, cat);
    const files = fs
      .readdirSync(catDir, { withFileTypes: true })
      .filter((f) => f.isFile() && /\.(jpg|jpeg|png|webp)$/i.test(f.name))
      .sort((a, b) => a.name.localeCompare(b.name));

    for (const f of files) {
      const stat = fs.statSync(path.join(catDir, f.name));
      assets.push({
        id: `${cat}/${f.name}`,
        filename: f.name,
        category: cat,
        url: `/images/${cat}/${f.name}`,
        size_kb: Math.max(1, Math.round(stat.size / 1024)),
      });
    }
  }
  return assets;
}

// ---- PostgreSQL-backed reads (used whenever DATABASE_URL is configured) ----

type Row = Record<string, unknown>;

// Table names come only from ALLOWED_TABLES, so interpolating them is safe.
// Geometry -> WKT and vectors -> short preview keep rows readable in the grid.
async function pgSelectAll(table: string, ctx: AppSessionContext): Promise<{ columns: string[]; rows: Row[] }> {
  const { rows: cols } = await scopedQuery<{ column_name: string; udt_name: string }>(
    ctx,
    `SELECT column_name, udt_name FROM information_schema.columns
     WHERE table_schema = current_schema() AND table_name = $1 ORDER BY ordinal_position`,
    [table]
  );
  if (cols.length === 0) return { columns: [], rows: [] };
  const selectList = cols
    .map(({ column_name: c, udt_name: t }) => {
      const id = `"${c.replace(/"/g, '""')}"`;
      if (t === "geometry" || t === "geography") return `ST_AsText(${id}) AS ${id}`;
      if (t === "vector") return `left(${id}::text, 48) || CASE WHEN ${id} IS NULL THEN NULL ELSE '…' END AS ${id}`;
      if (t === "bytea") return `octet_length(${id}) || ' bytes' AS ${id}`;
      return id;
    })
    .join(", ");
  const orderBy = cols.some((c) => c.column_name === "created_at") ? `"created_at" DESC NULLS LAST, 1` : "1";
  const { rows } = await scopedQuery<Row>(ctx, `SELECT ${selectList} FROM ${table} ORDER BY ${orderBy}`);
  return {
    columns: cols.map((c) => c.column_name),
    rows: rows.map((r) =>
      Object.fromEntries(Object.entries(r).map(([k, v]) => [k, v instanceof Date ? v.toISOString() : v]))
    ),
  };
}

// Every photo stored in image_blobs, labelled by what references it.
async function listDbImages(ctx: AppSessionContext): Promise<ImageAsset[]> {
  // reference_images (sql/24) is optional: only join it once it has been applied.
  const { rows: reg } = await scopedQuery<{ ok: boolean }>(ctx, "SELECT to_regclass('reference_images') IS NOT NULL AS ok");
  const hasRefs = reg[0]?.ok === true;
  const { rows } = await scopedQuery<{
    blob_id: string; byte_size: number; category: string; label: string | null; details: string | null;
  }>(
    ctx,
    `SELECT b.blob_id, b.byte_size,
            CASE WHEN cr.tracking_code IS NOT NULL THEN 'citizen (db)'
                 WHEN ii.image_id IS NOT NULL THEN 'inspection (db)'
                 ${hasRefs ? "WHEN rf.disease_name IS NOT NULL THEN 'disease reference (db)' WHEN rf.blob_id IS NOT NULL THEN 'species reference (db)'" : ""}
                 ELSE 'unlinked (db)' END AS category,
            concat_ws(' · ', COALESCE(cr.tracking_code::text, ii.body_part::text ${hasRefs ? ", rf.disease_name, rf.species_name" : ""}),
                      CASE WHEN b.shows_tree = FALSE THEN 'no tree: hidden from Similarity' END) AS label,
            concat_ws(' ', cr.tracking_code, ii.body_part::text, ii.tree_tag ${hasRefs ? ", rf.disease_name, rf.species_name, rf.scientific_name, rf.title, rf.author" : ""}, b.screen_note) AS details
     FROM image_blobs b
     LEFT JOIN LATERAL (SELECT tracking_code FROM citizen_reports
                        WHERE photo_blob_id = b.blob_id OR photo_url = '/api/images/' || b.blob_id::text LIMIT 1) cr ON true
     LEFT JOIN LATERAL (SELECT i.image_id, i.body_part, t.tag_number AS tree_tag
                        FROM inspection_images i
                        LEFT JOIN inspections ins ON ins.inspection_id = i.inspection_id
                        LEFT JOIN trees t ON t.tree_id = ins.tree_id
                        WHERE i.blob_id = b.blob_id LIMIT 1) ii ON true
     ${hasRefs ? `LEFT JOIN LATERAL (SELECT r.blob_id, dz.name AS disease_name, s.common_name AS species_name, s.scientific_name, r.title, r.author
                                     FROM reference_images r
                                     LEFT JOIN species s ON s.species_id = r.species_id
                                     LEFT JOIN diseases dz ON dz.disease_id = r.disease_id
                                     WHERE r.blob_id = b.blob_id LIMIT 1) rf ON true` : ""}
     ORDER BY b.created_at DESC`
  );
  return rows.map((r) => ({
    id: r.blob_id,
    filename: r.label || "Untitled image",
    category: r.category,
    url: imageUrl(r.blob_id),
    size_kb: Math.max(1, Math.round(r.byte_size / 1024)),
    details: r.details || undefined,
  }));
}

interface RecordImage {
  url: string;
  label: string;
  source: string;
}

function resolveRecordImages(table: string, row: Record<string, unknown>): RecordImage[] {
  const results: RecordImage[] = [];
  const seen = new Set<string>();
  const addImage = (url: unknown, label: string, source: string) => {
    if (typeof url !== "string" || !url.trim()) return;
    if (seen.has(url)) return;
    seen.add(url);
    results.push({ url, label, source });
  };

  if (typeof row.photo_url === "string") {
    addImage(row.photo_url, String(row.common_name || row.hazard_category || table), table);
  }
  if (typeof row.file_path === "string") {
    addImage(row.file_path, String(row.body_part || row.image_id || "Inspection Image"), table);
  }

  let treeId = typeof row.tree_id === "string" ? row.tree_id : undefined;
  let speciesId = row.species_id !== undefined ? Number(row.species_id) : undefined;
  let inspectionId = typeof row.inspection_id === "string" ? row.inspection_id : undefined;

  if (!inspectionId && typeof row.diagnosis_id === "string") {
    const diagRes = executeSql(`SELECT * FROM diagnoses;`);
    const diag = diagRes.rows.find((d) => String(d.diagnosis_id) === String(row.diagnosis_id));
    if (diag && typeof diag.inspection_id === "string") {
      inspectionId = diag.inspection_id;
    }
  }

  if (inspectionId) {
    const imgRes = executeSql(`SELECT * FROM inspection_images;`);
    for (const img of imgRes.rows) {
      if (String(img.inspection_id) === inspectionId) {
        addImage(
          img.file_path,
          `${String(img.body_part || "Specimen")} (${String(img.image_id || "")})`,
          "inspection_images"
        );
      }
    }
    if (!treeId) {
      const inspRes = executeSql(`SELECT * FROM inspections;`);
      const insp = inspRes.rows.find((i) => String(i.inspection_id) === inspectionId);
      if (insp && typeof insp.tree_id === "string") {
        treeId = insp.tree_id;
      }
    }
  }

  if (treeId) {
    const inspRes = executeSql(`SELECT * FROM inspections;`);
    const treeInspections = inspRes.rows.filter((i) => String(i.tree_id) === treeId);
    const inspIds = new Set(treeInspections.map((i) => String(i.inspection_id)));
    if (inspIds.size > 0) {
      const imgRes = executeSql(`SELECT * FROM inspection_images;`);
      for (const img of imgRes.rows) {
        if (inspIds.has(String(img.inspection_id))) {
          addImage(
            img.file_path,
            `${String(img.body_part || "Specimen")} (${String(img.image_id || "")})`,
            "inspection_images"
          );
        }
      }
    }

    if (speciesId === undefined || Number.isNaN(speciesId)) {
      const treeRes = executeSql(`SELECT * FROM trees;`);
      const tree = treeRes.rows.find((t) => String(t.tree_id) === treeId);
      if (tree && tree.species_id !== undefined) {
        speciesId = Number(tree.species_id);
      }
    }
  }

  if (speciesId !== undefined && !Number.isNaN(speciesId)) {
    const spRes = executeSql(`SELECT * FROM species;`);
    const sp = spRes.rows.find((s) => Number(s.species_id) === speciesId);
    if (sp && typeof sp.photo_url === "string") {
      addImage(sp.photo_url, `${String(sp.common_name || "Species")} (Reference)`, "species");
    }
  }

  return results;
}

export async function GET(request: NextRequest) {
  const auth = requireStaffAuth(request, ["admin"]);
  if (!auth.ok) return auth.response;

  const ctx: AppSessionContext = { userId: auth.userId, role: auth.role, wardId: auth.wardId };

  hydrateCitizenReports();
  const { searchParams } = new URL(request.url);
  const requestedTable = searchParams.get("table") || "trees";
  const table = (ALLOWED_TABLES as readonly string[]).includes(requestedTable)
    ? requestedTable
    : "trees";

  const inspectIndexParam = searchParams.get("inspect_index");

  if (isPostgresEnabled()) {
    try {
      const active = await pgSelectAll(table, ctx);
      if (inspectIndexParam !== null) {
        const idx = Number(inspectIndexParam);
        const row = Number.isInteger(idx) && idx >= 0 && idx < active.rows.length ? active.rows[idx] : null;
        if (!row) return NextResponse.json({ success: false, error: "Row not found" }, { status: 404 });
        return NextResponse.json({ success: true, table, record: row, record_images: resolveRecordImages(table, row) });
      }
      const counts = await Promise.all(
        ALLOWED_TABLES.map(async (name) => {
          const { rows } = await scopedQuery<{ n: string }>(ctx, `SELECT count(*)::text AS n FROM ${name}`).catch(() => ({ rows: [{ n: "0" }] }));
          return { name, row_count: Number(rows[0].n) };
        })
      );
      return NextResponse.json({
        success: true,
        source: "postgresql",
        active_table: table,
        columns: active.columns,
        rows: active.rows,
        row_count: active.rows.length,
        tables: counts,
        // Bundled files are labelled as such; citizen_*.jpg on disk are leftovers from the old
        // disk-writing upload route and never reached the database, so they are not listed.
        images: [
          ...(await listDbImages(ctx)),
          ...listAllPublicImages()
            .filter((a) => !(a.category === "citizen" && a.filename.startsWith("citizen_")))
            .map((a) => ({ ...a, category: `${a.category} (static file)` })),
        ],
      });
    } catch (error) {
      console.error("[admin/database] PostgreSQL read failed, falling back to in-memory engine", error);
    }
  }

  if (inspectIndexParam !== null) {
    const idx = Number(inspectIndexParam);
    const activeResult = executeSql(`SELECT * FROM ${table};`);
    const row = Number.isInteger(idx) && idx >= 0 && idx < activeResult.rows.length
      ? activeResult.rows[idx]
      : null;
    if (!row) {
      return NextResponse.json({ success: false, error: "Row not found" }, { status: 404 });
    }
    const record_images = resolveRecordImages(table, row);
    return NextResponse.json({
      success: true,
      table,
      record: row,
      record_images,
    });
  }

  const tableSummaries = ALLOWED_TABLES.map((name) => {
    const res = executeSql(`SELECT * FROM ${name};`);
    return {
      name,
      row_count: res.row_count,
    };
  });

  const activeResult = executeSql(`SELECT * FROM ${table};`);
  const images = listAllPublicImages();

  return NextResponse.json({
    success: true,
    active_table: table,
    columns: activeResult.columns,
    rows: activeResult.rows,
    row_count: activeResult.row_count,
    tables: tableSummaries,
    images,
  });
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Admin delete: { image_id } removes a stored photo, { table, key } removes one row by primary key.
// audit_log is excluded so the trail of these deletes cannot itself be erased.
export async function DELETE(request: NextRequest) {
  const auth = requireStaffAuth(request, ["admin"]);
  if (!auth.ok) return auth.response;
  if (!isPostgresEnabled()) {
    return NextResponse.json({ success: false, error: "Deleting needs the PostgreSQL database." }, { status: 501 });
  }
  const ctx: AppSessionContext = { userId: auth.userId, role: auth.role, wardId: auth.wardId };
  const body = (await request.json().catch(() => ({}))) as { image_id?: unknown; table?: unknown; key?: unknown };

  try {
    if (typeof body.image_id === "string") {
      const blobId = body.image_id;
      if (!UUID_RE.test(blobId)) {
        return NextResponse.json({ success: false, error: "Only photos stored in the database can be deleted, not bundled static files." }, { status: 400 });
      }
      const removed = await withAppSession(ctx, async (c) => {
        // inspection_images.blob_id is ON DELETE RESTRICT: the photo row goes with its bytes.
        await c.query("DELETE FROM inspection_images WHERE blob_id = $1", [blobId]);
        await c.query("UPDATE citizen_reports SET photo_url = NULL WHERE photo_url = $1", [imageUrl(blobId)]);
        return (await c.query("DELETE FROM image_blobs WHERE blob_id = $1", [blobId])).rowCount ?? 0;
      });
      if (!removed) return NextResponse.json({ success: false, error: "Image not found." }, { status: 404 });
      return NextResponse.json({ success: true });
    }

    const table = typeof body.table === "string" ? body.table : "";
    const key = body.key && typeof body.key === "object" ? (body.key as Record<string, unknown>) : null;
    if (!(ALLOWED_TABLES as readonly string[]).includes(table) || table === "audit_log" || !key) {
      return NextResponse.json({ success: false, error: "Give a deletable table and the row's key." }, { status: 400 });
    }
    const removed = await withAppSession(ctx, async (c) => {
      const { rows: pk } = await c.query<{ col: string }>(
        `SELECT a.attname AS col FROM pg_index i
         JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = ANY(i.indkey)
         WHERE i.indrelid = $1::regclass AND i.indisprimary`,
        [table]
      );
      if (pk.length === 0 || pk.some((p) => key[p.col] === undefined || key[p.col] === null)) return -1;
      // table is from ALLOWED_TABLES and columns from the catalog, so interpolating them is safe.
      const where = pk.map((p, n) => `"${p.col.replace(/"/g, '""')}"::text = $${n + 1}`).join(" AND ");
      return (await c.query(`DELETE FROM ${table} WHERE ${where}`, pk.map((p) => String(key[p.col])))).rowCount ?? 0;
    });
    if (removed === -1) return NextResponse.json({ success: false, error: "Row key is missing its primary-key value." }, { status: 400 });
    if (!removed) return NextResponse.json({ success: false, error: "Row not found." }, { status: 404 });
    return NextResponse.json({ success: true });
  } catch (error) {
    const e = error as { code?: string; detail?: string };
    if (e.code === "23503") {
      return NextResponse.json({ success: false, error: `Other records still point at this one. ${e.detail ?? ""}`.trim() }, { status: 409 });
    }
    console.error("[admin/database] delete failed", error);
    return NextResponse.json({ success: false, error: "Delete failed." }, { status: 500 });
  }
}
