import fs from "fs";
import path from "path";
import { NextRequest, NextResponse } from "next/server";
import { requireStaffAuth } from "@/lib/request-auth";
import { executeSql } from "@/lib/query-engine";
import { hydrateCitizenReports } from "@/lib/citizen-reports-persistence";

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
  filename: string;
  category: string;
  url: string;
  size_kb: number;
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
        filename: f.name,
        category: cat,
        url: `/images/${cat}/${f.name}`,
        size_kb: Math.max(1, Math.round(stat.size / 1024)),
      });
    }
  }
  return assets;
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
  const auth = requireStaffAuth(request, ["admin", "supervisor", "field_inspector"]);
  if (!auth.ok) return auth.response;

  hydrateCitizenReports();
  const { searchParams } = new URL(request.url);
  const requestedTable = searchParams.get("table") || "trees";
  const table = (ALLOWED_TABLES as readonly string[]).includes(requestedTable)
    ? requestedTable
    : "trees";

  const inspectIndexParam = searchParams.get("inspect_index");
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
