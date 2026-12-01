import { NextRequest, NextResponse } from "next/server";
import fs from "fs";
import path from "path";
import { requireStaffAuth } from "@/lib/request-auth";

export async function GET(request: NextRequest) {
  const auth = requireStaffAuth(request, ["admin", "supervisor"]);
  if (!auth.ok) return auth.response;

  try {
    const searchParams = request.nextUrl.searchParams;
    const format = (searchParams.get("format") || "json").toLowerCase();
    const table = (searchParams.get("table") || "trees").toLowerCase();

    const rootDir = process.cwd();
    const dataDir = path.resolve(rootDir, "..", "data");
    const frontendPublicDataDir = path.resolve(rootDir, "public", "data");

    // 1. JSON Export
    if (format === "json") {
      const jsonPath = path.join(frontendPublicDataDir, "everleaf_database.json");
      if (fs.existsSync(jsonPath)) {
        const content = fs.readFileSync(jsonPath, "utf-8");
        return new NextResponse(content, {
          status: 200,
          headers: {
            "Content-Type": "application/json",
            "Content-Disposition": 'attachment; filename="everleaf_database.json"',
          },
        });
      }
    }

    // 2. SQLite Binary Export
    if (format === "sqlite") {
      const sqlitePath = path.join(dataDir, "everleaf.sqlite");
      if (fs.existsSync(sqlitePath)) {
        const buffer = fs.readFileSync(sqlitePath);
        return new NextResponse(buffer, {
          status: 200,
          headers: {
            "Content-Type": "application/x-sqlite3",
            "Content-Disposition": 'attachment; filename="everleaf.sqlite"',
          },
        });
      }
    }

    // 3. SQL Seed Script Export
    if (format === "sql") {
      const sqlPath = path.join(dataDir, "everleaf_seed.sql");
      if (fs.existsSync(sqlPath)) {
        const content = fs.readFileSync(sqlPath, "utf-8");
        return new NextResponse(content, {
          status: 200,
          headers: {
            "Content-Type": "application/sql",
            "Content-Disposition": 'attachment; filename="everleaf_seed.sql"',
          },
        });
      }
    }

    // 4. CSV Table Export
    if (format === "csv") {
      const csvPath = path.join(dataDir, "csv", `${table}.csv`);
      if (fs.existsSync(csvPath)) {
        const content = fs.readFileSync(csvPath, "utf-8");
        return new NextResponse(content, {
          status: 200,
          headers: {
            "Content-Type": "text/csv",
            "Content-Disposition": `attachment; filename="${table}.csv"`,
          },
        });
      } else {
        return NextResponse.json(
          { error: `Table '${table}' CSV not found. Available tables: species, wards, trees, diseases, treatments, users, inspections, inspection_images, diagnoses, treatment_records, work_orders, alerts, citizen_reports, audit_log.` },
          { status: 404 }
        );
      }
    }

    return NextResponse.json(
      { error: "Invalid format. Supported formats: json, sqlite, sql, csv (with ?table=name)." },
      { status: 400 }
    );
  } catch (error: any) {
    return NextResponse.json({ error: error.message || "Export failed" }, { status: 500 });
  }
}
