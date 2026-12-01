import { NextRequest, NextResponse } from "next/server";
import { requireStaffAuth } from "@/lib/request-auth";

export async function POST(request: NextRequest) {
  const auth = requireStaffAuth(request, ["admin", "supervisor"]);
  if (!auth.ok) return auth.response;

  return NextResponse.json(
    {
      success: false,
      error: "Real per-request authentication is required before evaluating RLS."
    },
    { status: 401 }
  );
}

