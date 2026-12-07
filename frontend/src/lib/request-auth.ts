import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { SYSTEM_USERS, type SystemUser, type UserRole } from "./auth-rbac";

export const SESSION_COOKIE_NAME = "everleaf_session";
const SESSION_TTL_SECONDS = 8 * 3600;

export interface AuthFailure {
  ok: false;
  response: NextResponse;
}

export interface AuthSuccess {
  ok: true;
  userId: string;
  role: UserRole;
  wardId: string | null;
  user: SystemUser;
  expiresAt: string;
}

export type AuthCheckResult = AuthSuccess | AuthFailure;

interface SignedSessionPayload {
  sub: string;
  role: UserRole;
  ward: string | null;
  exp: number;
}

function getAuthSecret(): string | null {
  const secret = process.env.AUTH_SECRET || process.env.EVERLEAF_AUTH_SECRET || "";
  return secret.length >= 16 ? secret : null;
}

function getStaffPasswordHash(): { salt: string; hashHex: string } | null {
  const raw = process.env.EVERLEAF_STAFF_PASSWORD_HASH || "";
  const parts = raw.split(":");
  if (parts.length !== 2 || !parts[0] || !/^[0-9a-f]{64,}$/i.test(parts[1])) {
    return null;
  }
  return { salt: parts[0], hashHex: parts[1] };
}

/**
 * Demo deployments can let staff sign in by choosing an account, without a password
 * (EVERLEAF_DEMO_LOGIN=true). Sessions are still HMAC-signed and data scoping is unchanged.
 */
export function isDemoLoginEnabled(): boolean {
  return process.env.EVERLEAF_DEMO_LOGIN === "true";
}

/**
 * Returns true only when both a signing secret and staff password hash are configured
 * in environment variables (never falls back to hardcoded defaults).
 */
export function isRealAuthConfigured(): boolean {
  return getAuthSecret() !== null && getStaffPasswordHash() !== null;
}

/**
 * Verifies a plaintext staff password against EVERLEAF_STAFF_PASSWORD_HASH using scrypt + timingSafeEqual.
 */
export function verifyStaffPassword(password: string): boolean {
  const stored = getStaffPasswordHash();
  if (!stored || !password) return false;

  const expected = Buffer.from(stored.hashHex, "hex");
  const derived = crypto.scryptSync(password, stored.salt, expected.length);
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

/**
 * Signs a session token using HMAC-SHA256 for a verified staff user.
 */
export function signSessionToken(user: SystemUser, ttlSeconds = SESSION_TTL_SECONDS): string {
  const secret = getAuthSecret();
  if (!secret) {
    throw new Error("AUTH_SECRET is not configured.");
  }
  const payload: SignedSessionPayload = {
    sub: user.user_id,
    role: user.role,
    ward: user.assigned_ward_id,
    exp: Math.floor(Date.now() / 1000) + ttlSeconds
  };
  const encodedPayload = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = crypto
    .createHmac("sha256", secret)
    .update(encodedPayload)
    .digest("base64url");
  return `${encodedPayload}.${sig}`;
}

/**
 * Verifies an HMAC-SHA256 session token and resolves the authoritative staff user.
 */
export function verifySessionToken(token: string): AuthSuccess | null {
  const secret = getAuthSecret();
  if (!secret || !token) return null;

  const dotIdx = token.indexOf(".");
  if (dotIdx <= 0 || dotIdx === token.length - 1) return null;

  const encodedPayload = token.slice(0, dotIdx);
  const providedSig = token.slice(dotIdx + 1);

  const expectedSig = crypto
    .createHmac("sha256", secret)
    .update(encodedPayload)
    .digest("base64url");

  const providedBuf = Buffer.from(providedSig, "utf8");
  const expectedBuf = Buffer.from(expectedSig, "utf8");
  if (providedBuf.length !== expectedBuf.length) return null;
  if (!crypto.timingSafeEqual(providedBuf, expectedBuf)) return null;

  let payload: SignedSessionPayload;
  try {
    payload = JSON.parse(Buffer.from(encodedPayload, "base64url").toString("utf8"));
  } catch {
    return null;
  }

  if (!payload || typeof payload.exp !== "number" || payload.exp <= Math.floor(Date.now() / 1000)) {
    return null;
  }

  const user = SYSTEM_USERS.find((u) => u.user_id === payload.sub);
  if (!user || user.role === "citizen_reporter" || user.role !== payload.role) {
    return null;
  }

  return {
    ok: true,
    userId: user.user_id,
    role: user.role,
    wardId: user.assigned_ward_id,
    user,
    expiresAt: new Date(payload.exp * 1000).toISOString()
  };
}

function extractRequestToken(request: NextRequest): string | null {
  const cookieToken = request.cookies?.get(SESSION_COOKIE_NAME)?.value;
  if (cookieToken) return cookieToken;

  const authHeader = request.headers.get("authorization") || "";
  if (authHeader.startsWith("Bearer ")) {
    const bearer = authHeader.slice(7).trim();
    if (bearer) return bearer;
  }
  return null;
}

/**
 * Returns verified staff auth if a valid signed staff session cookie or bearer token
 * is present, or null for anonymous/public requests.
 */
export function getOptionalStaffAuth(request: NextRequest): AuthSuccess | null {
  if (!isRealAuthConfigured()) return null;
  const token = extractRequestToken(request);
  return token ? verifySessionToken(token) : null;
}

/**
 * Enforces real per-request HMAC-signed authentication and role checks on protected API routes.
 * Never trusts the mock global session (`getActiveSession()`), client-supplied `user_id`,
 * or `jwt_mock_*` tokens.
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
            "Authentication required: server auth credentials (AUTH_SECRET / EVERLEAF_STAFF_PASSWORD_HASH) are not configured."
        },
        { status: 401 }
      )
    };
  }

  const token = extractRequestToken(request);
  const verified = token ? verifySessionToken(token) : null;
  if (!verified) {
    return {
      ok: false,
      response: NextResponse.json(
        {
          success: false,
          authenticated: false,
          auth_configured: true,
          required_roles: allowedRoles,
          error: "Authentication required: valid signed staff session cookie or bearer token is missing or expired."
        },
        { status: 401 }
      )
    };
  }

  if (!allowedRoles.includes(verified.role)) {
    return {
      ok: false,
      response: NextResponse.json(
        {
          success: false,
          authenticated: true,
          auth_configured: true,
          required_roles: allowedRoles,
          error: `Forbidden: role '${verified.role}' is not authorized for this resource.`
        },
        { status: 403 }
      )
    };
  }

  return verified;
}
