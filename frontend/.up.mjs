import fs from "fs"; import pg from "pg";
const base = "http://localhost:3000";
const login = await fetch(base + "/api/auth/session", { method: "POST", headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ portal: "authority", user_id: "00000000-0000-0000-0002-000000000008", passcode: "everleaf2026" }) });
const cookie = login.headers.get("set-cookie").split(";")[0];
const fd = new FormData();
fd.append("file", new Blob([fs.readFileSync(process.argv[2])], { type: "image/jpeg" }), "gps_test.jpg");
const r = await fetch(base + "/api/reports/upload", { method: "POST", headers: { cookie }, body: fd });
const j = await r.json(); console.log(r.status, JSON.stringify(j).slice(0, 400));
const c = new pg.Client({ connectionString: process.env.DATABASE_URL }); await c.connect();
const blob = j.blob_id || j.image?.blob_id || j.data?.blob_id;
const row = (await c.query(`SELECT location_source, ST_Y(capture_geom) lat, ST_X(capture_geom) lng,
  ST_Distance(capture_geom::geography, (SELECT location_geom::geography FROM trees WHERE tag_number='OSM-13715439261')) m_from_tree,
  position('GPS' in encode(content,'escape')) > 0 AS gps_bytes_left
  FROM image_blobs ORDER BY created_at DESC LIMIT 1`)).rows[0];
console.log(row); await c.end();
