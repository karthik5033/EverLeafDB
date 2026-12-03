import { NextRequest, NextResponse } from "next/server";
import { executeSql } from "@/lib/query-engine";
import { requireStaffAuth } from "@/lib/request-auth";
import { hydrateCitizenReports } from "@/lib/citizen-reports-persistence";
import { isPostgresEnabled } from "@/lib/pg/pool";
import { executeConsoleSql } from "@/lib/pg/console";

export async function POST(request: NextRequest) {
  const auth = requireStaffAuth(request, ["admin"]);
  if (!auth.ok) return auth.response;

  try {
    const { query } = await request.json();
    const cleanQuery = (query || "").trim();

    if (!cleanQuery) {
      return NextResponse.json(
        { success: false, error: "Empty SQL query provided." },
        { status: 400 }
      );
    }

    if (isPostgresEnabled()) {
      const live = await executeConsoleSql(cleanQuery);
      return NextResponse.json({ ...live, data_source: "postgres" }, { status: live.success ? 200 : 400 });
    }

    hydrateCitizenReports();
    const result = executeSql(cleanQuery);
    return NextResponse.json(result);
  } catch (error: any) {
    return NextResponse.json(
      {
        success: false,
        error: `SQL Execution Error: ${error.message || "Syntax violation or lock timeout."}`,
        columns: [],
        rows: [],
        row_count: 0,
        elapsed_ms: 0
      },
      { status: 500 }
    );
  }
}
