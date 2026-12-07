// Backfill true capture locations for stored photos.
//   Commons photos (source_url on commons.wikimedia.org): camera location from the Commons API.
//   Everything else stays location_source = 'none' (we never invent a position).
// Run from frontend/: node scripts/db/backfill-photo-geo.mjs
import pg from "pg";
import { requireDatabaseUrl } from "./env.mjs";

const client = new pg.Client({ connectionString: requireDatabaseUrl() });
await client.connect();

const { rows } = await client.query(
  `SELECT blob_id, source_url FROM image_blobs
   WHERE source_url LIKE 'https://commons.wikimedia.org/wiki/File:%' AND location_source = 'none'`
);
const titleOf = (url) => decodeURIComponent(url.slice(url.indexOf("/wiki/") + 6)).replace(/_/g, " ");
const byTitle = new Map(rows.map((r) => [titleOf(r.source_url), r.blob_id]));
const titles = [...byTitle.keys()];
console.log(`${titles.length} Commons photos without a location`);

let located = 0;
for (let i = 0; i < titles.length; i += 50) {
  const batch = titles.slice(i, i + 50);
  const url = new URL("https://commons.wikimedia.org/w/api.php");
  url.search = new URLSearchParams({
    action: "query", format: "json", formatversion: "2", prop: "coordinates|imageinfo",
    coprimary: "all", coprop: "type", iiprop: "extmetadata", iiextmetadatafilter: "DateTimeOriginal",
    titles: batch.join("|"),
  }).toString();
  let res;
  for (let attempt = 0; ; attempt++) {
    res = await fetch(url, { headers: { "User-Agent": "EverLeafDB-coursework/1.0 (photo provenance backfill)" } });
    if (res.status !== 429 || attempt >= 6) break;
    const wait = Number(res.headers.get("retry-after")) * 1000 || 5000 * 2 ** attempt; // Commons rate limit
    await new Promise((r) => setTimeout(r, wait));
  }
  if (!res.ok) throw new Error(`Commons API ${res.status}`);
  await new Promise((r) => setTimeout(r, 1000)); // stay polite between batches
  const data = await res.json();
  const norm = new Map((data.query?.normalized ?? []).map((n) => [n.to, n.from]));
  for (const page of data.query?.pages ?? []) {
    const blobId = byTitle.get(norm.get(page.title) ?? page.title);
    // Prefer the camera position; fall back to the depicted-object position.
    const coords = page.coordinates ?? [];
    const c = coords.find((x) => x.type === "camera") ?? coords.find((x) => x.primary) ?? coords[0];
    if (!blobId || !c) continue;
    const raw = page.imageinfo?.[0]?.extmetadata?.DateTimeOriginal?.value ?? null;
    const when = raw && /^\d{4}-\d{2}-\d{2}/.test(raw) ? raw.slice(0, 19) : null;
    await client.query(
      `UPDATE image_blobs SET capture_geom = ST_SetSRID(ST_MakePoint($2, $3), 4326),
              location_source = 'commons', capture_time = $4::timestamptz
       WHERE blob_id = $1`,
      [blobId, c.lon, c.lat, when]
    );
    located++;
  }
  process.stdout.write(`\r${Math.min(i + 50, titles.length)}/${titles.length} checked, ${located} located`);
}
console.log();

const summary = await client.query(
  `SELECT location_source, count(*)::int AS photos,
          count(*) FILTER (WHERE ST_DWithin(capture_geom::geography, ST_SetSRID(ST_MakePoint(77.5946, 12.9716), 4326)::geography, 40000))::int AS within_40km_of_bangalore
   FROM image_blobs GROUP BY 1 ORDER BY 1`
);
console.table(summary.rows);
await client.end();
