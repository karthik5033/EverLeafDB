import pg from "pg";
const c = new pg.Client({ connectionString: process.env.DATABASE_URL }); await c.connect();
console.log((await c.query(`select user_id, username from users where username in ('supervisor_deepa','inspector_divya')`)).rows);
console.log((await c.query(`select tree_id, tag_number, ST_Y(location_geom) lat, ST_X(location_geom) lng from trees where ward_id=8 limit 1`)).rows);
await c.end();
