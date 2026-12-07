import { NextRequest, NextResponse } from "next/server";
import { requireStaffAuth } from "@/lib/request-auth";

export async function POST(request: NextRequest) {
  const auth = requireStaffAuth(request, ["admin", "supervisor", "field_inspector"]);
  if (!auth.ok) return auth.response;

  return NextResponse.json(
    {
      success: false,
      similarity_available: false,
      precedents: [],
      error:
        "Case-based visual precedent search is unavailable: no real aligned CLIP model is configured, and synthetic trigonometric vectors are disabled."
    },
    { status: 503 }
  );
}

export async function GET(request: NextRequest) {
  const auth = requireStaffAuth(request, ["admin", "supervisor", "field_inspector"]);
  if (!auth.ok) return auth.response;

  return NextResponse.json(
    {
      success: false,
      similarity_available: false,
      precedents: [],
      error:
        "Case-based visual precedent search is unavailable: no real aligned CLIP model is configured, and synthetic trigonometric vectors are disabled."
    },
    { status: 503 }
  );
}
