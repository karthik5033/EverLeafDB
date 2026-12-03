import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { SYSTEM_USERS } from "@/lib/auth-rbac";
import {
  SESSION_COOKIE_NAME,
  getRequestSession,
  isRealAuthConfigured,
  signSessionToken,
} from "@/lib/request-auth";

function verifyStaffPasscode(provided: string): boolean {
  const expected = process.env.EVERLEAF_STAFF_PASSCODE || "everleaf2026";
  const a = Buffer.from(provided, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export async function GET(request: NextRequest) {
  if (!isRealAuthConfigured()) {
    return NextResponse.json(
      {
        success: false,
        authenticated: false,
        auth_configured: false,
        session: null,
        error: "No real per-request authentication mechanism is configured.",
      },
      { status: 401 }
    );
  }

  const verified = getRequestSession(request);
  if (!verified) {
    return NextResponse.json(
      {
        success: false,
        authenticated: false,
        auth_configured: true,
        session: null,
        error: "Not signed in.",
      },
      { status: 401 }
    );
  }

  const user = SYSTEM_USERS.find((u) => u.user_id === verified.userId);
  if (!user) {
    return NextResponse.json(
      {
        success: false,
        authenticated: false,
        auth_configured: true,
        session: null,
        error: "Session user not found.",
      },
      { status: 401 }
    );
  }

  return NextResponse.json({
    success: true,
    authenticated: true,
    auth_configured: true,
    session: { user },
  });
}

export async function POST(request: NextRequest) {
  if (!isRealAuthConfigured()) {
    return NextResponse.json(
      {
        success: false,
        authenticated: false,
        auth_configured: false,
        error:
          "Authentication is not configured: EVERLEAF_AUTH_SECRET is missing.",
      },
      { status: 401 }
    );
  }

  const body = await request.json().catch(() => ({}));
  const portal = body.portal === "citizen" ? "citizen" : "authority";

  let targetUser = SYSTEM_USERS.find((u) => u.role === "citizen_reporter");

  if (portal === "authority") {
    const userId = typeof body.user_id === "string" ? body.user_id : "";
    const passcode = typeof body.passcode === "string" ? body.passcode : "";

    if (!verifyStaffPasscode(passcode)) {
      return NextResponse.json(
        { success: false, error: "Invalid authority passcode." },
        { status: 401 }
      );
    }

    const found = SYSTEM_USERS.find(
      (u) => u.user_id === userId && u.role !== "citizen_reporter"
    );
    if (!found) {
      return NextResponse.json(
        { success: false, error: "Selected authority account was not found." },
        { status: 404 }
      );
    }
    targetUser = found;
  }

  if (!targetUser) {
    return NextResponse.json(
      { success: false, error: "No matching account found." },
      { status: 404 }
    );
  }

  const token = signSessionToken({
    userId: targetUser.user_id,
    role: targetUser.role,
    wardId: targetUser.assigned_ward_id,
  });

  const response = NextResponse.json({
    success: true,
    authenticated: true,
    session: { user: targetUser },
  });

  response.cookies.set(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: 60 * 60 * 12,
    secure: process.env.NODE_ENV === "production",
  });

  return response;
}

export async function DELETE() {
  const response = NextResponse.json({ success: true, authenticated: false });
  response.cookies.set(SESSION_COOKIE_NAME, "", {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: 0,
  });
  return response;
}
