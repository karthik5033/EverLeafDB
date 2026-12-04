// Seeds species reference photos from Wikimedia Commons into PostgreSQL.
//   node scripts/seed-reference-images.mjs [perSpecies=2]
// Bytes -> image_blobs, attribution -> reference_images (sql/24). Safe to re-run:
// species that already have enough photos are skipped and source URLs are unique.
import crypto from "node:crypto";
import fs from "node:fs";
import pg from "pg";
import sharp from "sharp";

const PER_SPECIES = Number(process.argv[2] || 2);
const API = "https://commons.wikimedia.org/w/api.php";
const HEADERS = { "User-Agent": "EverLeafDB-seed/1.0 (local development)" };
const OK_LICENSE = /^(cc[ -]by(-sa)?[ -]?\d|cc0|public domain|pd)/i;
const SKIP_TITLE = /herbar|map|distribution|drawing|illustrat|stamp|plate|diagram|logo|icon|\bseed|specimen|scan|kohler|chart|svg|selling|market|depiction|stall/i;

for (const line of fs.readFileSync(new URL("../.env.local", import.meta.url), "utf8").split(/\r?\n/)) {
  const m = line.match(/^([A-Z_]+)=(.*)$/);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^"|"$/g, "");
}
if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is not set (frontend/.env.local)");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Wikimedia rate-limits bursts (HTTP 429): back off, honouring Retry-After.
async function politeFetch(url) {
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(url, { headers: HEADERS });
    if (res.status !== 429 || attempt === 5) return res;
    const wait = Number(res.headers.get("retry-after")) * 1000 || attempt * 5000;
    console.log(`  … rate limited, waiting ${Math.round(wait / 1000)}s`);
    await sleep(wait);
  }
}
const stripHtml = (s) => (s || "").replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim();

async function commons(params) {
  const url = `${API}?${new URLSearchParams({ format: "json", formatversion: "2", origin: "*", ...params })}`;
  const res = await politeFetch(url);
  if (!res.ok) throw new Error(`Commons API ${res.status}`);
  return res.json();
}

const IMAGEINFO = { prop: "imageinfo", iiprop: "url|mime|size|extmetadata", iiurlwidth: "1024" };

// Category members first (curated per species), keyword search as a fallback.
async function candidates(scientificName) {
  const fromCategory = await commons({
    action: "query", generator: "categorymembers", gcmtitle: `Category:${scientificName}`,
    gcmtype: "file", gcmlimit: "60", ...IMAGEINFO,
  });
  let pages = fromCategory.query?.pages ?? [];
  if (pages.length < PER_SPECIES * 3) {
    const fromSearch = await commons({
      action: "query", generator: "search", gsrsearch: `${scientificName} tree filetype:bitmap`,
      gsrnamespace: "6", gsrlimit: "40", ...IMAGEINFO,
    });
    pages = pages.concat(fromSearch.query?.pages ?? []);
  }
  return pages
    .map((p) => ({ title: p.title, info: p.imageinfo?.[0] }))
    .filter(({ title, info }) => {
      if (!info || info.mime !== "image/jpeg" || !info.thumburl) return false;
      if (info.width < 1000 || info.height < 700 || SKIP_TITLE.test(title)) return false;
      return OK_LICENSE.test(info.extmetadata?.LicenseShortName?.value || "");
    });
}

async function download(url) {
  const res = await politeFetch(url);
  if (!res.ok) throw new Error(`download ${res.status}`);
  const raw = Buffer.from(await res.arrayBuffer());
  // Re-encode: applies EXIF rotation, drops all metadata, normalises to JPEG.
  return sharp(raw).rotate().resize({ width: 1024, withoutEnlargement: true }).jpeg({ quality: 82, mozjpeg: true }).toBuffer();
}

const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
await client.connect();
let added = 0;
try {
  const { rows: species } = await client.query(
    `SELECT s.species_id, s.common_name, s.scientific_name, COUNT(r.blob_id)::int AS have
     FROM species s LEFT JOIN reference_images r ON r.species_id = s.species_id
     GROUP BY s.species_id ORDER BY s.species_id`
  );

  for (const sp of species) {
    let need = PER_SPECIES - sp.have;
    if (need <= 0) continue;
    let list = [];
    try {
      list = await candidates(sp.scientific_name);
    } catch (e) {
      console.warn(`! ${sp.scientific_name}: ${e.message}`);
    }
    for (const { title, info } of list) {
      if (need <= 0) break;
      const meta = info.extmetadata || {};
      const sourceUrl = info.descriptionurl;
      const exists = await client.query("SELECT 1 FROM reference_images WHERE source_url = $1", [sourceUrl]);
      if (exists.rowCount) continue;
      try {
        const bytes = await download(info.thumburl);
        const sha = crypto.createHash("sha256").update(bytes).digest("hex");
        await client.query("BEGIN");
        const { rows } = await client.query(
          `INSERT INTO image_blobs (content, mime_type, byte_size, sha256)
           VALUES ($1, 'image/jpeg', $2, $3)
           ON CONFLICT (sha256) DO UPDATE SET sha256 = EXCLUDED.sha256
           RETURNING blob_id`,
          [bytes, bytes.length, sha]
        );
        await client.query(
          `INSERT INTO reference_images (blob_id, species_id, title, source_url, author, license, license_url, is_primary)
           VALUES ($1, $2, $3, $4, $5, $6, $7,
                   NOT EXISTS (SELECT 1 FROM reference_images WHERE species_id = $2 AND is_primary))
           ON CONFLICT DO NOTHING`,
          [
            rows[0].blob_id, sp.species_id, title.replace(/^File:/, "").slice(0, 255), sourceUrl,
            stripHtml(meta.Artist?.value).slice(0, 255) || null,
            stripHtml(meta.LicenseShortName?.value).slice(0, 80),
            meta.LicenseUrl?.value || null,
          ]
        );
        await client.query("COMMIT");
        need--;
        added++;
        console.log(`+ ${sp.common_name}: ${title} (${Math.round(bytes.length / 1024)} KB, ${stripHtml(meta.LicenseShortName?.value)})`);
      } catch (e) {
        await client.query("ROLLBACK").catch(() => {});
        console.warn(`! ${sp.common_name}: ${title}: ${e.message}`);
      }
      await sleep(1000); // be polite to Wikimedia
    }
    if (need > 0) console.warn(`! ${sp.common_name}: only found ${PER_SPECIES - need} of ${PER_SPECIES}`);
  }
  const { rows } = await client.query("SELECT COUNT(*)::int AS n FROM reference_images");
  console.log(`\nAdded ${added} photos; reference_images now holds ${rows[0].n}.`);
} finally {
  await client.end();
}
