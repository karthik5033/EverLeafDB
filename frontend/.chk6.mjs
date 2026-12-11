import pg from "pg";
const c = new pg.Client({ connectionString: process.env.DATABASE_URL }); await c.connect();
const r = await c.query(`select table_name, string_agg(column_name, ',' order by ordinal_position) cols from information_schema.columns
 where table_schema='public' and table_name in ('diagnoses','treatment_records','alerts','audit_log') group by 1`);
console.table(r.rows);
console.log((await c.query(`select tablename, policyname from pg_policies where schemaname='public' order by 1`)).rows.map(x=>x.tablename+'.'+x.policyname).join('\n'));
await c.end();
