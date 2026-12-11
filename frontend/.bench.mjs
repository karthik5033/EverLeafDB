import pg from "pg";
const c = new pg.Client({ connectionString: process.env.DATABASE_URL }); await c.connect();
await c.query("SET statement_timeout = 0");
console.log((await c.query("SELECT fn_hybrid_calibrate(24) r")).rows[0].r);
const run = (await c.query("SELECT fn_hybrid_benchmark(90, 10) id")).rows[0].id;
console.log("run", run);
console.table((await c.query("SELECT selectivity_bucket b, strategy, queries, avg_ms, p95_ms, avg_recall, avg_recall_eps, est_rel_error FROM vw_hybrid_bench_summary WHERE run_id=$1 ORDER BY 1,2", [run])).rows);
console.table((await c.query("SELECT auto_choice, count(*)::int FROM hybrid_bench_results WHERE run_id=$1 AND strategy='auto' GROUP BY 1", [run])).rows);
await c.end();
