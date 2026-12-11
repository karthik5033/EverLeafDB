import pg from "pg";
const c = new pg.Client({ connectionString: process.env.DATABASE_URL }); await c.connect();
const q = async (s) => (await c.query(s)).rows;
console.table(await q(`select w.zone, w.name, s.username sup, i.username insp from wards w
  left join supervisor_wards sw on sw.ward_id=w.ward_id left join users s on s.user_id=sw.user_id
  left join users i on i.assigned_ward_id=w.ward_id and i.role='field_inspector' and i.is_active order by 1,2`));
console.table(await q(`select status, count(*)::int, count(routed_supervisor_id)::int routed from citizen_reports group by 1`));
await c.end();
