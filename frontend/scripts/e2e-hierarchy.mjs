// End-to-end check of the chain of command against the running app (npm run dev).
// citizen report -> routed to zone supervisor + ward inspector -> assigned -> inspector works it
// -> supervisor approves -> resolved and rolled up to the city admin; plus scope isolation.
// Run from frontend/: node scripts/e2e-hierarchy.mjs   (STAFF_PASSWORD env, default everleaf2026)
import assert from "node:assert/strict";

const BASE = process.env.BASE_URL || "http://localhost:3000";
const PASS = process.env.STAFF_PASSWORD || "everleaf2026";
const U = {
  admin: "00000000-0000-0000-0000-000000000001",
  rajesh: "00000000-0000-0000-0000-000000000002", // East zone supervisor
  deepa: "00000000-0000-0000-0001-000000000003",  // Mahadevapura zone supervisor
  divya: "00000000-0000-0000-0002-000000000008",  // Whitefield (ward 8) inspector
  priya: "00000000-0000-0000-0000-000000000004",  // Vishveshwara Puram (ward 2) inspector
};
const WHITEFIELD = { lat: 12.9576552, lng: 77.7155836, tree: "9bf77a81-ee9e-4ff9-b48c-b5a87a456aea" };

async function login(id) {
  const r = await fetch(`${BASE}/api/auth/session`, { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ portal: "authority", user_id: id, passcode: PASS }) });
  assert.equal(r.status, 200, `login ${id}`);
  return r.headers.get("set-cookie").split(";")[0];
}
const call = async (cookie, path, method = "GET", body) => {
  const r = await fetch(BASE + path, { method, headers: { cookie: cookie ?? "", "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, json: await r.json().catch(() => ({})) };
};
const step = (msg) => console.log("  ok -", msg);

// 1. citizen files a report (no account)
const rep = await call(null, "/api/reports", "POST", { reporter_name: "E2E Citizen", latitude: WHITEFIELD.lat, longitude: WHITEFIELD.lng,
  address_landmark: "E2E test, Whitefield", hazard_category: "FALLING_BRANCH", urgency_level: "HIGH",
  description: "Automated chain-of-command test report.", location_source: "manual" });
assert.equal(rep.status, 201, JSON.stringify(rep.json));
const { report_id: RID, tracking_code: CODE, ward_id, status } = rep.json.report;
assert.equal(ward_id, 8); assert.equal(status, "ROUTED");
step(`report ${CODE} routed to ward 8 (Whitefield)`);

// 2. scope: other zone cannot see or assign; own zone can
const rajesh = await login(U.rajesh);
let d = await call(rajesh, "/api/supervisor/dashboard");
assert.ok(!JSON.stringify(d.json).includes(RID), "East supervisor must not see a Whitefield report");
const denied = await call(rajesh, "/api/supervisor/dashboard", "POST", { source_type: "citizen_report", source_id: RID,
  tree_id: WHITEFIELD.tree, assigned_to_user_id: U.divya, priority: "HIGH", due_date: "2030-01-01", notes: "x" });
assert.ok(denied.status === 403 || denied.status === 404, `out-of-zone assign must fail, got ${denied.status}`);
step("East zone supervisor cannot see or assign it");

const deepa = await login(U.deepa);
d = await call(deepa, "/api/supervisor/dashboard");
const queued = d.json.citizen_reports.find((r) => r.report_id === RID);
assert.ok(queued, "zone supervisor sees the report");
assert.equal(queued.routed_inspector_id, U.divya, "ward inspector pre-selected");
const assigned = await call(deepa, "/api/supervisor/dashboard", "POST", { source_type: "citizen_report", source_id: RID,
  tree_id: WHITEFIELD.tree, assigned_to_user_id: U.divya, priority: "HIGH", due_date: "2030-01-01", notes: "E2E" });
assert.equal(assigned.status, 201, JSON.stringify(assigned.json));
const OID = assigned.json.order_id;
step("Mahadevapura supervisor assigned it to the Whitefield inspector");

// 3. inspector of another ward is blocked; the ward inspector works it
const priya = await login(U.priya);
assert.equal((await call(priya, "/api/work-orders", "PATCH", { order_id: OID, action: "accept" })).status === 200, false);
const divya = await login(U.divya);
const mine = await call(divya, "/api/inspector/work-orders");
assert.ok(JSON.stringify(mine.json).includes(OID), "order in My Work");
for (const action of ["accept", "start", "complete"]) {
  const r = await call(divya, "/api/work-orders", "PATCH", { order_id: OID, action, notes: action === "complete" ? "E2E: limb removed" : undefined });
  assert.equal(r.status, 200, `${action}: ${JSON.stringify(r.json)}`);
}
step("other-ward inspector blocked; ward inspector accepted, started, completed");

// 4. supervisor approves -> resolved, sent up, visible in city rollup
const ap = await call(deepa, "/api/work-orders", "PATCH", { order_id: OID, review_action: "approve" });
assert.equal(ap.status, 200, JSON.stringify(ap.json));
d = await call(deepa, "/api/supervisor/dashboard");
assert.ok(d.json.resolved_reports.some((r) => r.report_id === RID), "resolved list");
const admin = await login(U.admin);
const staff = await call(admin, "/api/admin/staff");
const wf = staff.json.rollup.find((r) => r.rollup_level === "ward" && r.ward_id === 8);
assert.ok(wf && wf.resolved_count >= 1, "admin rollup counts it");
step("supervisor approved; report resolved and rolled up to city admin");

// 5. data scope on reads
const trees = async (cookie) => {
  const r = await call(cookie, "/api/trees?limit=1000");
  const list = r.json.trees ?? r.json.data ?? [];
  return new Set(list.map((t) => String(Number(String(t.ward_id).replace(/\D/g, "")))));
};
const divyaWards = await trees(divya);
assert.deepEqual([...divyaWards], ["8"], `inspector sees only ward 8, got ${[...divyaWards]}`);
const deepaWards = await trees(deepa);
assert.ok([...deepaWards].every((w) => ["8", "1108", "1115"].includes(w)), `zone supervisor sees only zone wards, got ${[...deepaWards]}`);
assert.ok((await trees(admin)).size >= 10, "admin sees the city");
step("tree reads are scoped: inspector=ward, supervisor=zone, admin=city");

console.log(`\nall checks passed (report ${CODE}, order ${OID})`);
