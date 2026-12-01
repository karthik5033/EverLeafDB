import { NextRequest, NextResponse } from "next/server";

export async function POST(_request: NextRequest) {
  return NextResponse.json(
    {
      success: false,
      similarity_available: false,
      error:
        "Clinical visual similarity search is unavailable: no real aligned CLIP model is configured, and hash-based synthetic vectors are disabled."
    },
    { status: 503 }
  );
}
