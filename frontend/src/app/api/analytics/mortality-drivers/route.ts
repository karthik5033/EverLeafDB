import { NextRequest, NextResponse } from "next/server";
import { executeTreeMortalityDriversQuery } from "@/lib/mortality-analytics";
import { requireStaffAuth } from "@/lib/request-auth";
import { isPostgresEnabled } from "@/lib/pg/pool";
import { pgMortalityDrivers } from "@/lib/pg/analytics";

async function run(request: NextRequest) {
  const auth = requireStaffAuth(request, ["admin", "supervisor", "field_inspector"]);
  if (!auth.ok) return auth.response;

  try {
    return NextResponse.json(
      isPostgresEnabled()
        ? await pgMortalityDrivers({ userId: auth.userId, role: auth.role, wardId: auth.wardId })
        : executeTreeMortalityDriversQuery()
    );
  } catch (error) {
    console.error("[analytics/mortality-drivers]", error);
    return NextResponse.json({ success: false, error: "Failed to execute mortality drivers query" }, { status: 500 });
  }
}

export const GET = run;
export const POST = run;
