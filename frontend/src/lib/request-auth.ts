import { NextRequest, NextResponse } from "next/server";
import type { UserRole } from "./auth-rbac";

export interface AuthFailure {
  ok: false;
  response: NextResponse;
}

export interface AuthSuccess {
  ok: true;
  userId: string;
  role: UserRole;
  wardId: string | null;
}

export type AuthCheckResult = AuthSuccess | AuthFailure;

/**
 * Returns whether a real per-request authentication mechanism is configured.
 * EverLeafDB currently has only a mock in-memory session (`ACTIVE_USER` / `jwt_mock_*`)
 * with no signing secret, credential verification, or session store, so this returns false
 * and protected endpoints must fail closed.
 */
export function isRealAuthConfigured(): boolean {
  return false;
}

/**
 * Enforces real per-request authentication and role checks on protected API routes.
 * Never trusts the mock global session (`getActiveSession()`), client-supplied `user_id`
 * parameters, or `jwt_mock_*` tokens.
 */
export function requireStaffAuth(
  _request: NextRequest,
  allowedRoles: UserRole[]
): AuthCheckResult {
  return {
    ok: false,
    response: NextResponse.json(
      {
        success: false,
        authenticated: false,
        auth_configured: false,
        required_roles: allowedRoles,
        error:
          "Authentication required: no real per-request authentication provider is configured. Mock sessions and client-supplied user IDs are rejected."
      },
      { status: 401 }
    )
  };
}
