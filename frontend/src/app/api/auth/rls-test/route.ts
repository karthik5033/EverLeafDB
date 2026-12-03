import { NextRequest, NextResponse } from "next/server";
import { evaluateRlsAccess } from "@/lib/auth-rbac";
import { requireStaffAuth } from "@/lib/request-auth";

export async function POST(request: NextRequest) {
  const auth = requireStaffAuth(request, ["admin", "supervisor"]);
  if (!auth.ok) return auth.response;

  try {
    const body = await request.json().catch(() => ({}));
    const {
      action = "INSERT",
      resource = "trees",
      target_ward = "ward_03"
    } = body;

    const decision = evaluateRlsAccess({
      action,
      resource,
      target_ward,
      user: auth.user
    });

    return NextResponse.json({
      success: true,
      decision,
      sql_executed: `${decision.sql_session_stmt}\n-- Executing ${action} ON ${resource} in ward '${target_ward}';`
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Failed to evaluate RLS policy";
    return NextResponse.json(
      { success: false, error: message },
      { status: 500 }
    );
  }
}
