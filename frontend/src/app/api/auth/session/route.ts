import { NextRequest, NextResponse } from "next/server";
import { SYSTEM_USERS } from "@/lib/auth-rbac";
import {
  isDemoLoginEnabled,
  isRealAuthConfigured,
  requireStaffAuth,
  SESSION_COOKIE_NAME,
  signSessionToken,
  verifyStaffPassword
} from "@/lib/request-auth";

export async function GET(request: NextRequest) {
  const auth = requireStaffAuth(request, ["admin", "supervisor", "field_inspector"]);
  if (!auth.ok) {
    return auth.response;
  }

  return NextResponse.json({
    success: true,
    authenticated: true,
    auth_configured: true,
    session: {
      user: auth.user,
      expires_at: auth.expiresAt
    }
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
          "Authentication is not configured on the server (AUTH_SECRET / EVERLEAF_STAFF_PASSWORD_HASH missing)."
      },
      { status: 401 }
    );
  }

  try {
    const body = await request.json().catch(() => ({}));
    const userIdentifier = typeof body.user_id === "string" ? body.user_id.trim() : "";
    const emailIdentifier = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
    const password =
      typeof body.password === "string"
        ? body.password
        : typeof body.passcode === "string"
        ? body.passcode
        : "";

    const demoLogin = isDemoLoginEnabled();
    if ((!userIdentifier && !emailIdentifier) || (!password && !demoLogin)) {
      return NextResponse.json(
        {
          success: false,
          error: "Staff user_id (or email) and password are required."
        },
        { status: 400 }
      );
    }

    const user = SYSTEM_USERS.find(
      (u) =>
        (userIdentifier && (u.user_id === userIdentifier || u.username === userIdentifier)) ||
        (emailIdentifier && u.email.toLowerCase() === emailIdentifier)
    );

    if (!user || user.role === "citizen_reporter") {
      return NextResponse.json(
        {
          success: false,
          error: "Invalid staff credentials."
        },
        { status: 401 }
      );
    }

    if (!demoLogin && !verifyStaffPassword(password)) {
      return NextResponse.json(
        {
          success: false,
          error: "Invalid staff credentials."
        },
        { status: 401 }
      );
    }

    const token = signSessionToken(user);
    const response = NextResponse.json({
      success: true,
      authenticated: true,
      auth_configured: true,
      session: {
        user,
        expires_at: new Date(Date.now() + 8 * 3600 * 1000).toISOString()
      }
    });

    response.cookies.set({
      name: SESSION_COOKIE_NAME,
      value: token,
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: 8 * 3600
    });

    return response;
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Authentication failed.";
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}

export async function DELETE() {
  const response = NextResponse.json({
    success: true,
    authenticated: false
  });
  response.cookies.set({
    name: SESSION_COOKIE_NAME,
    value: "",
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: 0
  });
  return response;
}
