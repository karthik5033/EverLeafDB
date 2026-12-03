import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import { NextRequest } from "next/server";

import {
  requireStaffAuth,
  isRealAuthConfigured,
  signSessionToken,
  verifySessionToken,
  SESSION_COOKIE_NAME
} from "../frontend/src/lib/request-auth.ts";
import { evaluateRlsAccess, SYSTEM_USERS } from "../frontend/src/lib/auth-rbac.ts";
import {
  saveUploadedImage,
  stripExifMetadata,
  detectImageFormat
} from "../frontend/src/lib/storage.ts";
import { extractVisualEmbedding, extractTextNotesEmbedding } from "../frontend/src/lib/embedding.ts";
import { evaluateRiskTrigger } from "../frontend/src/lib/risk-trigger.ts";
import { TREES } from "../frontend/src/lib/db.ts";

import { POST as postSession, GET as getSession } from "../frontend/src/app/api/auth/session/route.ts";
import { GET as getReports, POST as postReport } from "../frontend/src/app/api/reports/route.ts";
import { PATCH as patchReport } from "../frontend/src/app/api/reports/[id]/route.ts";
import { POST as postUpload, readBoundedBody, MAX_MULTIPART_BODY_BYTES } from "../frontend/src/app/api/upload/route.ts";
import { GET as getTrees } from "../frontend/src/app/api/trees/route.ts";
import { GET as getTreeById } from "../frontend/src/app/api/trees/[id]/route.ts";
import { POST as postSimilarity } from "../frontend/src/app/api/similarity/route.ts";
import { GET as getPrecedents } from "../frontend/src/app/api/precedents/search/route.ts";
import { GET as getAudit } from "../frontend/src/app/api/audit/route.ts";
import { POST as postBackup } from "../frontend/src/app/api/admin/backup/route.ts";

function withTempAuthEnv<T>(fn: (password: string) => Promise<T> | T): Promise<T> {
  const prevSecret = process.env.AUTH_SECRET;
  const prevHash = process.env.EVERLEAF_STAFF_PASSWORD_HASH;
  const password = "test-staff-password-123";
  const salt = "0123456789abcdef0123456789abcdef";
  const hash = crypto.scryptSync(password, salt, 32).toString("hex");
  process.env.AUTH_SECRET = "0123456789abcdef0123456789abcdef";
  process.env.EVERLEAF_STAFF_PASSWORD_HASH = `${salt}:${hash}`;

  return Promise.resolve()
    .then(() => fn(password))
    .finally(() => {
      if (prevSecret === undefined) delete process.env.AUTH_SECRET;
      else process.env.AUTH_SECRET = prevSecret;
      if (prevHash === undefined) delete process.env.EVERLEAF_STAFF_PASSWORD_HASH;
      else process.env.EVERLEAF_STAFF_PASSWORD_HASH = prevHash;
    });
}

function makeValidPngWithTextChunk(): Buffer {
  const script = [
    "import io, sys",
    "from PIL import Image, PngImagePlugin",
    "img = Image.new('RGB', (4, 4), (10, 120, 40))",
    "meta = PngImagePlugin.PngInfo()",
    "meta.add_text('SecretGPS', '12.9716,77.5946')",
    "out = io.BytesIO()",
    "img.save(out, format='PNG', pnginfo=meta)",
    "sys.stdout.buffer.write(out.getvalue())"
  ].join("\n");
  return execFileSync("python3", ["-c", script]);
}

function makeValidJpeg(): Buffer {
  const script = [
    "import io, sys",
    "from PIL import Image",
    "img = Image.new('RGB', (4, 4), (100, 150, 80))",
    "out = io.BytesIO()",
    "img.save(out, format='JPEG')",
    "sys.stdout.buffer.write(out.getvalue())"
  ].join("\n");
  return execFileSync("python3", ["-c", script]);
}

test("Priority 1: fail-closed when unconfigured, verifies signed cookies & roles when configured", async () => {
  // Without env secrets, auth must fail closed
  const prevSecret = process.env.AUTH_SECRET;
  const prevHash = process.env.EVERLEAF_STAFF_PASSWORD_HASH;
  delete process.env.AUTH_SECRET;
  delete process.env.EVERLEAF_STAFF_PASSWORD_HASH;

  try {
    assert.equal(isRealAuthConfigured(), false);
    const req = new NextRequest("http://localhost/api/audit", {
      headers: { authorization: "Bearer jwt_mock_admin_0001" }
    });
    const auth = requireStaffAuth(req, ["admin"]);
    assert.equal(auth.ok, false);
    if (!auth.ok) assert.equal(auth.response.status, 401);
    assert.equal((await getAudit(req)).status, 401);
    assert.equal((await postBackup(new NextRequest("http://localhost/api/admin/backup", { method: "POST" }))).status, 401);
  } finally {
    if (prevSecret !== undefined) process.env.AUTH_SECRET = prevSecret;
    if (prevHash !== undefined) process.env.EVERLEAF_STAFF_PASSWORD_HASH = prevHash;
  }

  // With configured auth, test real login, signature verification, tampering, and role checks
  await withTempAuthEnv(async (password) => {
    assert.equal(isRealAuthConfigured(), true);

    // Wrong password rejected
    const badLogin = await postSession(
      new NextRequest("http://localhost/api/auth/session", {
        method: "POST",
        body: JSON.stringify({ user_id: SYSTEM_USERS[0].user_id, password: "wrong-password" })
      })
    );
    assert.equal(badLogin.status, 401);

    // Citizen account rejected for staff login
    const citizenLogin = await postSession(
      new NextRequest("http://localhost/api/auth/session", {
        method: "POST",
        body: JSON.stringify({ user_id: SYSTEM_USERS[4].user_id, password })
      })
    );
    assert.equal(citizenLogin.status, 401);

    // Valid admin login issues signed HttpOnly cookie
    const goodLogin = await postSession(
      new NextRequest("http://localhost/api/auth/session", {
        method: "POST",
        body: JSON.stringify({ user_id: SYSTEM_USERS[0].user_id, password })
      })
    );
    assert.equal(goodLogin.status, 200);
    const cookieVal = goodLogin.cookies.get(SESSION_COOKIE_NAME)?.value;
    assert.ok(cookieVal);

    // Tampered token rejected
    assert.equal(verifySessionToken(`${cookieVal}tamper`), null);
    // Mock token rejected
    assert.equal(verifySessionToken("jwt_mock_admin_0001"), null);

    // Valid cookie succeeds on GET /api/auth/session & admin backup
    const sessionCheck = await getSession(
      new NextRequest("http://localhost/api/auth/session", {
        headers: { cookie: `${SESSION_COOKIE_NAME}=${cookieVal}` }
      })
    );
    assert.equal(sessionCheck.status, 200);

    // Field inspector gets 403 on admin-only endpoint
    const inspectorToken = signSessionToken(SYSTEM_USERS[2]);
    const forbiddenRes = await postBackup(
      new NextRequest("http://localhost/api/admin/backup", {
        method: "POST",
        headers: { cookie: `${SESSION_COOKIE_NAME}=${inspectorToken}` }
      })
    );
    assert.equal(forbiddenRes.status, 403);
  });
});

test("Priority 2: citizen-report triage list restricted; submitted reports appear for signed-in staff; public tracking strips PII", async () => {
  // Triage list without auth must fail closed
  const listRes = await getReports(new NextRequest("http://localhost/api/reports"));
  assert.equal(listRes.status, 401);

  // Triage PATCH without auth must fail closed
  const patchRes = await patchReport(
    new NextRequest("http://localhost/api/reports/cr-8001-a1b2", {
      method: "PATCH",
      body: JSON.stringify({ status: "RESOLVED" })
    }),
    { params: Promise.resolve({ id: "cr-8001-a1b2" }) }
  );
  assert.equal(patchRes.status, 401);

  // Public tracking by code returns non-sensitive fields only
  const trackRes = await getReports(new NextRequest("http://localhost/api/reports?code=CR-2025-7841"));
  assert.equal(trackRes.status, 200);
  const trackJson = await trackRes.json();
  assert.equal(trackJson.success, true);
  assert.equal(trackJson.report.tracking_code, "CR-2025-7841");
  assert.equal("reporter_name" in trackJson.report, false);
  assert.equal("reporter_phone" in trackJson.report, false);
  assert.equal("reporter_email" in trackJson.report, false);
  assert.equal("supervisor_notes" in trackJson.report, false);

  // Public submission returns non-sensitive receipt AND appears in admin/supervisor report history
  const createRes = await postReport(
    new NextRequest("http://localhost/api/reports", {
      method: "POST",
      body: JSON.stringify({
        reporter_name: "Private Name",
        reporter_phone: "+91-9999999999",
        reporter_email: "private@example.com",
        latitude: 12.9716,
        longitude: 77.5946,
        address_landmark: "MG Road Junction",
        hazard_category: "FALLING_BRANCH",
        description: "Large cracked branch hanging over sidewalk."
      })
    })
  );
  assert.equal(createRes.status, 201);
  const createJson = await createRes.json();
  assert.equal("reporter_phone" in createJson.report, false);
  assert.equal("reporter_email" in createJson.report, false);
  assert.equal("reporter_name" in createJson.report, false);

  await withTempAuthEnv(async () => {
    const adminToken = signSessionToken(SYSTEM_USERS[0]);
    const adminListRes = await getReports(
      new NextRequest("http://localhost/api/reports", {
        headers: { cookie: `${SESSION_COOKIE_NAME}=${adminToken}` }
      })
    );
    assert.equal(adminListRes.status, 200);
    const adminListJson = await adminListRes.json();
    const found = adminListJson.reports.find(
      (r: { tracking_code: string }) => r.tracking_code === createJson.report.tracking_code
    );
    assert.ok(found, "Submitted citizen report must appear in admin report history");
    assert.equal(found.reporter_name, "Private Name");
  });

  // Clean up test report from in-memory store and persisted JSON file
  const { CITIZEN_REPORTS_STORE } = await import("../frontend/src/lib/citizen-reporting.ts");
  const { persistCitizenReports } = await import("../frontend/src/lib/citizen-reports-persistence.ts");
  const testIdx = CITIZEN_REPORTS_STORE.findIndex((r) => r.tracking_code === createJson.report.tracking_code);
  if (testIdx !== -1) {
    CITIZEN_REPORTS_STORE.splice(testIdx, 1);
    persistCitizenReports();
  }
});

test("Priority 3: upload verifies content, re-encodes to fixed safe ext, strips PNG metadata, bounds body", async () => {
  // 3a. Bounded body check rejects oversized Content-Length before formData parsing
  const oversizedHeaderReq = new NextRequest("http://localhost/api/upload", {
    method: "POST",
    headers: {
      "content-type": "multipart/form-data; boundary=---x",
      "content-length": String(MAX_MULTIPART_BODY_BYTES + 1024)
    }
  });
  await assert.rejects(() => readBoundedBody(oversizedHeaderReq, MAX_MULTIPART_BODY_BYTES), /exceeds maximum/);

  // 3b. Bounded body check rejects oversized streamed body without Content-Length
  const bigStream = new ReadableStream({
    start(controller) {
      controller.enqueue(new Uint8Array(MAX_MULTIPART_BODY_BYTES + 100));
      controller.close();
    }
  });
  const streamReq = new NextRequest("http://localhost/api/upload", {
    method: "POST",
    headers: { "content-type": "multipart/form-data; boundary=---x" },
    body: bigStream
  });
  await assert.rejects(() => readBoundedBody(streamReq, MAX_MULTIPART_BODY_BYTES), /exceeded maximum/);

  // 3c. Reject fake image (HTML payload claiming image/jpeg)
  const fakeBuf = Buffer.from("<script>alert(1)</script>");
  assert.equal(detectImageFormat(fakeBuf), null);
  await assert.rejects(() => saveUploadedImage(fakeBuf, "evil.html", "image/jpeg"), /Invalid image content/);

  // 3d. Strip PNG tEXt metadata & save with safe fixed .png extension ignoring evil.php filename
  const pngWithText = makeValidPngWithTextChunk();
  assert.equal(pngWithText.includes(Buffer.from("SecretGPS")), true);
  const strippedPng = stripExifMetadata(pngWithText, "image/png");
  assert.equal(strippedPng.stripped, true);
  assert.equal(strippedPng.cleanBuffer.includes(Buffer.from("SecretGPS")), false);

  const savedPng = await saveUploadedImage(pngWithText, "evil.php", "image/png");
  assert.ok(savedPng.fileName.endsWith(".png"));
  assert.equal(savedPng.mimeType, "image/png");
  const diskBytes = fs.readFileSync(savedPng.filePath);
  assert.equal(diskBytes.includes(Buffer.from("SecretGPS")), false);
  fs.unlinkSync(savedPng.filePath);

  // 3e. Valid JPEG re-encoded and saved with .jpg
  const jpegBuf = makeValidJpeg();
  const savedJpg = await saveUploadedImage(jpegBuf, "payload.exe", "image/jpeg");
  assert.ok(savedJpg.fileName.endsWith(".jpg"));
  fs.unlinkSync(savedJpg.filePath);

  // 3f. Upload route requires auth
  const uploadRes = await postUpload(new NextRequest("http://localhost/api/upload", { method: "POST" }));
  assert.equal(uploadRes.status, 401);
});

test("Priority 4: PostgreSQL RLS SQL and evaluator deny missing ward context and use transaction-local settings", () => {
  const sqlPath = path.resolve(process.cwd(), "sql/19_security_rbac_rls.sql");
  const sql = fs.readFileSync(sqlPath, "utf8");

  assert.equal(sql.includes("set_config('app.current_user_id', COALESCE(p_user_id::TEXT, ''), true)"), true);
  assert.equal(sql.includes("set_config('app.current_user_role', COALESCE(p_role::TEXT, ''), true)"), true);
  assert.equal(sql.includes("set_config('app.current_user_ward', COALESCE(p_ward_id, ''), true)"), true);
  assert.equal(sql.includes("fn_current_app_user_ward() IS NULL OR"), false);
  assert.equal(sql.includes("p_user_ward IS NULL OR"), false);
  assert.equal(sql.includes("fn_current_app_user_id() IS NULL"), false);

  const inspectorNoWard = { ...SYSTEM_USERS[2], assigned_ward_id: null };
  const decisionMissingWard = evaluateRlsAccess({
    action: "INSERT",
    resource: "trees",
    target_ward: "ward_03",
    user: inspectorNoWard
  });
  assert.equal(decisionMissingWard.is_authorized, false);

  const inspectorWard3 = SYSTEM_USERS[2];
  const decisionCrossWard = evaluateRlsAccess({
    action: "UPDATE",
    resource: "trees",
    target_ward: "ward_02",
    user: inspectorWard3
  });
  assert.equal(decisionCrossWard.is_authorized, false);

  const decisionExactWard = evaluateRlsAccess({
    action: "INSERT",
    resource: "trees",
    target_ward: "ward_03",
    user: inspectorWard3
  });
  assert.equal(decisionExactWard.is_authorized, true);
});

test("Priority 5: fake CLIP embeddings and similarity-based clinical alerts are disabled", async () => {
  const vis = await extractVisualEmbedding(Buffer.from("not-a-real-clip-call"));
  assert.equal(vis.available, false);
  assert.equal(vis.embedding, null);

  const txt = extractTextNotesEmbedding("leaf necrosis");
  assert.equal(txt.available, false);
  assert.equal(txt.embedding, null);

  const risk = evaluateRiskTrigger({ treeId: "tree_1084" });
  assert.equal(risk.alertTriggered, false);
  assert.equal(risk.similarityAvailable, false);
  assert.equal(risk.status, "UNAVAILABLE");

  const simRes = await postSimilarity(new NextRequest("http://localhost/api/similarity", { method: "POST" }));
  assert.equal(simRes.status, 503);

  const precRes = await getPrecedents(new NextRequest("http://localhost/api/precedents/search"));
  assert.equal(precRes.status, 503);
});

test("Priority 7: tree collection and detail APIs read and write the same state", async () => {
  const tempTree = {
    ...TREES[0],
    tree_id: "tree_test_sync_999",
    tag_number: "TREE-SYNC-999"
  };
  TREES.unshift(tempTree);

  try {
    const listRes = await getTrees(new NextRequest("http://localhost/api/trees"));
    const listJson = await listRes.json();
    assert.equal(listJson.trees.some((t: { tree_id: string }) => t.tree_id === "tree_test_sync_999"), true);

    const detailRes = await getTreeById(
      new NextRequest("http://localhost/api/trees/tree_test_sync_999"),
      { params: Promise.resolve({ id: "tree_test_sync_999" }) }
    );
    assert.equal(detailRes.status, 200);
    const detailJson = await detailRes.json();
    assert.equal(detailJson.tree.tree_id, "tree_test_sync_999");
  } finally {
    const idx = TREES.findIndex((t) => t.tree_id === "tree_test_sync_999");
    if (idx !== -1) TREES.splice(idx, 1);
  }
});

test("Priority 8: README quickstart references only files that exist", () => {
  const readme = fs.readFileSync(path.resolve(process.cwd(), "README.md"), "utf8");
  const sqlRefs = [...readme.matchAll(/sql\/[0-9a-zA-Z_]+\.sql/g)].map((m) => m[0]);
  assert.ok(sqlRefs.length > 0);
  for (const rel of sqlRefs) {
    assert.equal(fs.existsSync(path.resolve(process.cwd(), rel)), true, `Missing referenced file: ${rel}`);
  }
  assert.equal(readme.includes("server/app/main.py"), false);
  assert.equal(readme.includes("tests/benchmark_test.py"), false);
  assert.equal(fs.existsSync(path.resolve(process.cwd(), "tests/benchmark_suite.py")), true);
  assert.equal(fs.existsSync(path.resolve(process.cwd(), "embedding_worker/app.py")), true);
});
