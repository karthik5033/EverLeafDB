import { NextRequest, NextResponse } from "next/server";
import { executeOverdueInspectionsQuery } from "@/lib/mortality-analytics";
import { requireStaffAuth } from "@/lib/request-auth";
import { isPostgresEnabled, type AppSessionContext } from "@/lib/pg/pool";
import { pgOverdueInspections } from "@/lib/pg/analytics";

async function run(overdueDaysRaw: unknown, wardIdRaw: unknown, ctx: AppSessionContext) {
  const overdueDays = Number.isFinite(Number(overdueDaysRaw)) && Number(overdueDaysRaw) > 0 ? Math.floor(Number(overdueDaysRaw)) : 180;
  const wardStr = wardIdRaw === undefined || wardIdRaw === null || wardIdRaw === "" || wardIdRaw === "all" ? null : String(wardIdRaw);

  if (isPostgresEnabled()) {
    if (wardStr !== null && !/^\d+$/.test(wardStr)) {
      return NextResponse.json({ success: false, error: "ward_id must be an integer ward id." }, { status: 400 });
    }
    return NextResponse.json(await pgOverdueInspections(overdueDays, wardStr === null ? null : Number(wardStr), ctx));
  }
  return NextResponse.json(executeOverdueInspectionsQuery({ overdueDays, wardId: wardStr ?? undefined }));
}

export async function GET(request: NextRequest) {
  const auth = requireStaffAuth(request, ["admin", "supervisor", "field_inspector"]);
  if (!auth.ok) return auth.response;

  try {
    const { searchParams } = new URL(request.url);
    return await run(searchParams.get("overdue_days") ?? 180, searchParams.get("ward_id"), {
      userId: auth.userId,
      role: auth.role,
      wardId: auth.wardId,
    });
  } catch (error) {
    console.error("[analytics/overdue-inspections]", error);
    return NextResponse.json({ success: false, error: "Failed to execute overdue inspections query" }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  const auth = requireStaffAuth(request, ["admin", "supervisor", "field_inspector"]);
  if (!auth.ok) return auth.response;

  try {
    const body = await request.json().catch(() => ({}));
    return await run(body.overdue_days ?? 180, body.ward_id, {
      userId: auth.userId,
      role: auth.role,
      wardId: auth.wardId,
    });
  } catch (error) {
    console.error("[analytics/overdue-inspections]", error);
    return NextResponse.json({ success: false, error: "Failed to execute overdue inspections query" }, { status: 500 });
  }
}
