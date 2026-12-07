import { NextRequest, NextResponse } from "next/server";
import { executeTreatmentEfficacyRanking } from "@/lib/treatment-analytics";
import { requireStaffAuth } from "@/lib/request-auth";
import { isPostgresEnabled, type AppSessionContext } from "@/lib/pg/pool";
import { pgTreatmentEfficacy } from "@/lib/pg/analytics";

async function run(diseaseRaw: unknown, ctx: AppSessionContext) {
  const diseaseId = diseaseRaw === undefined || diseaseRaw === null || diseaseRaw === "" ? null : Number(diseaseRaw);
  if (diseaseId !== null && !Number.isInteger(diseaseId)) {
    return NextResponse.json({ success: false, error: "disease_id must be an integer." }, { status: 400 });
  }
  return NextResponse.json(
    isPostgresEnabled() ? await pgTreatmentEfficacy(diseaseId, ctx) : executeTreatmentEfficacyRanking(diseaseId ?? undefined)
  );
}

export async function GET(request: NextRequest) {
  const auth = requireStaffAuth(request, ["admin", "supervisor", "field_inspector"]);
  if (!auth.ok) return auth.response;

  try {
    return await run(new URL(request.url).searchParams.get("disease_id"), {
      userId: auth.userId,
      role: auth.role,
      wardId: auth.wardId,
    });
  } catch (error) {
    console.error("[analytics/treatment-efficacy]", error);
    return NextResponse.json({ success: false, error: "Failed to execute treatment efficacy analytics query" }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  const auth = requireStaffAuth(request, ["admin", "supervisor", "field_inspector"]);
  if (!auth.ok) return auth.response;

  try {
    const body = await request.json().catch(() => ({}));
    return await run(body.disease_id, { userId: auth.userId, role: auth.role, wardId: auth.wardId });
  } catch (error) {
    console.error("[analytics/treatment-efficacy]", error);
    return NextResponse.json({ success: false, error: "Failed to execute treatment efficacy analytics query" }, { status: 500 });
  }
}
