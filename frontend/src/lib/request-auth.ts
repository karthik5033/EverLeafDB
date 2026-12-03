import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import type { UserRole } from "./auth-rbac";

export const SESSION_COOKIE_NAME = "everleaf_session";
const SESSION_TTL_SECONDS = 60 * 60 * 12; // 12 hours

export interface SignedSessionPayload {
  userId: string;
  role: UserRole;
  wardId: string | null;
  exp: number;
}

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

function getAuthSecret(): string | null {
  const secret = process.env.EVERLEAF_AUTH_SECRET;
  if (!secret || secret.length < 16) return null;
  return secret;
}

/**
 * Returns whether a real per-request authentication secret is configured.
 * Fails closed (false) when EVERLEAF_AUTH_SECRET is unset.
 */
export function isRealAuthConfigured(): boolean {
  return getAuthSecret() !== null;
}

export function signSessionToken(
  payload: Omit<SignedSessionPayload, "exp">,
  ttlSeconds = SESSION_TTL_SECONDS
): string {
  const secret = getAuthSecret();
  if (!secret) {
    throw new Error("EVERLEAF_AUTH_SECRET is not configured.");
  }

  const fullPayload: SignedSessionPayload = {
    ...payload,
    exp: Math.floor(Date.now() / 1000) + ttlSeconds,
  };

  const encoded = Buffer.from(JSON.stringify(fullPayload), "utf8").toString("base64url");
  const sig = crypto
    .createHmac("sha256", secret)
    .update(encoded)
    .digest("base64url");

  return `${encoded}.${sig}`;
}

export function verifySessionToken(token: string | undefined): SignedSessionPayload | null {
  const secret = getAuthSecret();
  if (!secret || !token) return null;

  // Explicitly reject legacy mock tokens
  if (token.startsWith("jwt_mock_")) return null;

  const parts = token.split(".");
  if (parts.length !== 2) return null;

  const [encoded, providedSig] = parts;
  if (!encoded || !providedSig) return null;

  const expectedSig = crypto
    .createHmac("sha256", secret)
    .update(encoded)
    .digest("base64url");

  const providedBuf = Buffer.from(providedSig, "utf8");
  const expectedBuf = Buffer.from(expectedSig, "utf8");
  if (providedBuf.length !== expectedBuf.length) return null;
  if (!crypto.timingSafeEqual(providedBuf, expectedBuf)) return null;

  try {
    const parsed = JSON.parse(
      Buffer.from(encoded, "base64url").toString("utf8")
    ) as SignedSessionPayload;
    if (!parsed.userId || !parsed.role || typeof parsed.exp !== "number") {
      return null;
    }
    if (parsed.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function getRequestSession(request: NextRequest): SignedSessionPayload | null {
  if (!isRealAuthConfigured()) return null;
  const cookieToken = request.cookies.get(SESSION_COOKIE_NAME)?.value;
  return verifySessionToken(cookieToken);
}

/**
 * Enforces real per-request authentication and role checks on protected API routes.
 * Never trusts mock global sessions, client-supplied user_id parameters, or jwt_mock_* tokens.
 */
export function requireStaffAuth(
  request: NextRequest,
  allowedRoles: UserRole[]
): AuthCheckResult {
  if (!isRealAuthConfigured()) {
    return {
      ok: false,
      response: NextResponse.json(
        {
          success: false,
          authenticated: false,
          auth_configured: false,
          required_roles: allowedRoles,
          error:
            "Authentication required: no real per-request authentication provider is configured. Mock sessions and client-supplied user IDs are rejected.",
        },
        { status: 401 }
      ),
    };
  }

  const session = getRequestSession(request);
  if (!session) {
    return {
      ok: false,
      response: NextResponse.json(
        {
          success: false,
          authenticated: false,
          auth_configured: true,
          required_roles: allowedRoles,
          error: "Authentication required. Please sign in at /login.",
        },
        { status: 401 }
      ),
    };
  }

  if (!allowedRoles.includes(session.role)) {
    return {
      ok: false,
      response: NextResponse.json(
        {
          success: false,
          authenticated: true,
          auth_configured: true,
          required_roles: allowedRoles,
          error: `Forbidden: role '${session.role}' is not authorized for this resource.`,
        },
        { status: 403 }
      ),
    };
  }

  return {
    ok: true,
    userId: session.userId,
    role: session.role,
    wardId: session.wardId,
  };
}
