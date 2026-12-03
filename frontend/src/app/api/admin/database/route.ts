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

export async function GET(request: NextRequest) {
  const auth = requireStaffAuth(request, ["admin", "supervisor", "field_inspector"]);
  if (!auth.ok) return auth.response;

  hydrateCitizenReports();
  const { searchParams } = new URL(request.url);
  const requestedTable = searchParams.get("table") || "trees";
  const table = (ALLOWED_TABLES as readonly string[]).includes(requestedTable)
    ? requestedTable
    : "trees";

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
