import pg from "pg"; import fs from "fs";
const c = new pg.Client({ connectionString: process.env.DATABASE_URL }); await c.connect();
const t = Date.now(); const lap = (m) => console.log(m, ((Date.now()-t)/1000).toFixed(1)+"s");
await c.query("SET statement_timeout = 0");
await c.query(fs.readFileSync("../sql/31_adaptive_hybrid_planner.sql", "utf8")); lap("migration");
await c.query("DROP INDEX IF EXISTS idx_hybrid_bench_hnsw");
console.log((await c.query("SELECT 1 n")).rows[0]); lap("corpus");
console.log((await c.query("SELECT fn_hybrid_index_and_analyze() r")).rows[0].r); lap("index");
await c.end();
