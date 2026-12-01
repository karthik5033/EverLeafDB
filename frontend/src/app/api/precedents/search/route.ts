import { NextRequest, NextResponse } from "next/server";

export async function POST(_request: NextRequest) {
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

export async function GET(_request: NextRequest) {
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
