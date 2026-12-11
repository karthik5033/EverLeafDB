import pg from "pg"; import fs from "fs";
const c = new pg.Client({ connectionString: process.env.DATABASE_URL }); await c.connect();
await c.query(fs.readFileSync(process.argv[2], "utf8"));
console.log("applied", process.argv[2]); await c.end();
