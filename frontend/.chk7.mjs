import pg from "pg";
const c = new pg.Client({ connectionString: process.env.DATABASE_URL }); await c.connect();
const users = { admin: "00000000-0000-0000-0000-000000000001", sup_east_rajesh: "00000000-0000-0000-0000-000000000002",
  sup_mahadevapura_deepa: "00000000-0000-0000-0001-000000000003", insp_whitefield_divya: "00000000-0000-0000-0002-000000000008",
  insp_vishveshwara_priya: "00000000-0000-0000-0000-000000000004" };
for (const [name, id] of Object.entries(users)) {
  await c.query("BEGIN");
  const role = (await c.query("select role::text r from users where user_id=$1", [id])).rows[0].r;
  await c.query("select set_config('app.current_user_id',$1,true), set_config('app.current_user_role',$2,true)", [id, role]);
  await c.query("SET LOCAL ROLE everleaf_app");
  const q = async (s) => (await c.query(s)).rows[0].n;
  console.log(name.padEnd(26), "trees", await q("select count(*)::int n from trees"), "| inspections", await q("select count(*)::int n from inspections"),
    "| photos", await q("select count(*)::int n from inspection_images"), "| work_orders", await q("select count(*)::int n from work_orders"),
    "| reports", await q("select count(*)::int n from citizen_reports"), "| wards", (await c.query("select array_to_string(fn_app_ward_scope(),',') n")).rows[0].n ?? "ALL");
  await c.query("ROLLBACK");
}
await c.query("BEGIN"); await c.query("SET LOCAL ROLE everleaf_app");
console.log("no user (fail closed)".padEnd(26), "trees", (await c.query("select count(*)::int n from trees")).rows[0].n); await c.query("ROLLBACK");
await c.end();
