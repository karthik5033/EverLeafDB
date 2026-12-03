import { NextRequest, NextResponse } from "next/server";
import { requireStaffAuth } from "@/lib/request-auth";
import { isPostgresEnabled } from "@/lib/pg/pool";
import { databaseStatus } from "@/lib/pg/ops";

// Reports which data source the API is using and, for PostgreSQL, server and extension versions.
export async function GET(request: NextRequest) {
  const auth = requireStaffAuth(request, ["admin", "supervisor"]);
  if (!auth.ok) return auth.response;

  if (!isPostgresEnabled()) {
    return NextResponse.json({
      success: true,
      data_source: "mock",
      message: "DATABASE_URL is not set (or EVERLEAF_DATA_SOURCE=mock); API routes use the in-memory demo engine."
    });
  }

  try {
    return NextResponse.json({ success: true, data_source: "postgres", ...(await databaseStatus()) });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return NextResponse.json({ success: false, data_source: "postgres", error: message }, { status: 503 });
  }
}
