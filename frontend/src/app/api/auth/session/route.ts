import { NextRequest, NextResponse } from "next/server";
import { isRealAuthConfigured } from "@/lib/request-auth";

export async function GET(_request: NextRequest) {
  return NextResponse.json(
    {
      success: false,
      authenticated: false,
      auth_configured: isRealAuthConfigured(),
      session: null,
      error:
        "No real per-request authentication mechanism is configured. Mock global sessions and generated tokens are disabled."
    },
    { status: 401 }
  );
}

export async function POST(_request: NextRequest) {
  return NextResponse.json(
    {
      success: false,
      authenticated: false,
      auth_configured: isRealAuthConfigured(),
      error:
        "Authentication is not configured: switching mock users or accepting client-supplied user_id is disabled."
    },
    { status: 401 }
  );
}

