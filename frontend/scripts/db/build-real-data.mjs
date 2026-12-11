// One-time builder for the real-world demo dataset (needs network). Writes data/real/:
//   wards.json   10 core wards + 6 outer wards with their real KGIS/BBMP boundaries
//   trees.json   up to 40 trees per ward at real OpenStreetMap tree positions, each with one attributed photo
//   images/      the tree + gallery photos (Wikimedia Commons, re-encoded JPEG, metadata stripped)
// and regenerates src/lib/ward-boundaries.ts + src/lib/extended-wards.ts for the client map.
//
//   node scripts/db/build-real-data.mjs <dir with bbmp.geojson and osm-trees.json>
//
// Sources: BBMP ward boundaries (datameet/Municipal_Spatial_Data, KGIS 2023 delimitation),
// OpenStreetMap natural=tree nodes (ODbL), Wikimedia Commons files under CC BY / BY-SA / CC0 / PD.
// Purity rules: a photo is used only if its Commons title names the species (or disease) it is
// filed under; a tree gets a disease only if species_disease_susceptibility lists it for its species.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { FRONTEND_DIR, connect } from "./env.mjs";

const SRC = process.argv[2];
if (!SRC) throw new Error("usage: node scripts/db/build-real-data.mjs <source dir>");
const OUT = path.join(FRONTEND_DIR, "..", "data", "real");
const IMG_DIR = path.join(OUT, "images");
fs.mkdirSync(IMG_DIR, { recursive: true });
const TREES_PER_WARD = 40; // small wards (BTM Layout, Ulsoor) have fewer OSM trees: 25 is the floor
const MIN_TREES_PER_WARD = 25;

// --- geometry ---------------------------------------------------------------
const inRing = ([x, y], ring) => {
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
};
const outerRing = (g) => (g.type === "Polygon" ? g.coordinates[0] : g.coordinates.map((p) => p[0]).sort((a, b) => b.length - a.length)[0]);
function simplify(pts, tol) {
  if (pts.length < 4) return pts;
  const [a, b] = [pts[0], pts[pts.length - 1]];
  let idx = 0, max = 0;
  for (let i = 1; i < pts.length - 1; i++) {
    const [x, y] = pts[i];
    const d = Math.abs((b[1] - a[1]) * x - (b[0] - a[0]) * y + b[0] * a[1] - b[1] * a[0]) / (Math.hypot(b[1] - a[1], b[0] - a[0]) || 1);
    if (d > max) [max, idx] = [d, i];
  }
  if (max <= tol) return [a, b];
  return [...simplify(pts.slice(0, idx + 1), tol).slice(0, -1), ...simplify(pts.slice(idx), tol)];
}
// A closed ring has first == last, which degenerates the baseline: simplify each half on its own.
const simplifyRing = (ring, tol) => {
  const mid = Math.floor(ring.length / 2);
  return [...simplify(ring.slice(0, mid + 1), tol).slice(0, -1), ...simplify(ring.slice(mid), tol)];
};
const round6 = ([x, y]) => [Math.round(x * 1e6) / 1e6, Math.round(y * 1e6) / 1e6];
const centroid = (ring) => round6([ring.reduce((s, p) => s + p[0], 0) / ring.length, ring.reduce((s, p) => s + p[1], 0) / ring.length]);
const metres = (a, b) => Math.hypot((a[0] - b[0]) * 108_600, (a[1] - b[1]) * 110_600); // good enough at 13°N

// --- wards ------------------------------------------------------------------
// Core ward ids are kept (users, RLS and the UI refer to them); each now uses a real KGIS ward.
const CORE = [
  { ward_id: 1, kgis: "181", zone: "East" },   // Shantala Nagar: MG Road / Brigade Road
  { ward_id: 2, kgis: "174", zone: "South" },  // Vishveshwara Puram: west of Lalbagh
  { ward_id: 3, kgis: "129", zone: "East" },   // Sampangiram Nagar: Cubbon Park
  { ward_id: 4, kgis: "120", zone: "East" },   // Hoysala Nagar: Indiranagar
  { ward_id: 5, kgis: "192", zone: "South" },  // BTM Layout
  { ward_id: 6, kgis: "64", zone: "West" },    // Kadu Malleshwara: Malleswaram
  { ward_id: 7, kgis: "210", zone: "South" },  // Basavanagudi
  { ward_id: 8, kgis: "110", zone: "Mahadevapura" }, // Whitefield
  { ward_id: 9, kgis: "102", zone: "East" },   // Lingarajapura
  { ward_id: 14, kgis: "131", zone: "East" },  // Ulsoor: Ulsoor Lake
];
// Outer wards used for citizen-report routing: the KGIS ward containing each landmark point.
const OUTER = [
  { zone: "RR Nagar", at: [77.5145, 12.9274] },     // Rajarajeshwari Nagar
  { zone: "RR Nagar", at: [77.4840, 12.9085] },     // Kengeri Satellite Town
  { zone: "Mahadevapura", at: [77.6762, 12.9260] }, // Bellandur
  { zone: "Mahadevapura", at: [77.6974, 12.9592] }, // Marathahalli
  { zone: "Yelahanka", at: [77.5963, 13.1007] },    // Yelahanka New Town
  { zone: "Yelahanka", at: [77.6040, 13.0700] },    // Jakkur
];

const bbmp = JSON.parse(fs.readFileSync(path.join(SRC, "bbmp.geojson"), "utf8")).features;
const byNo = new Map(bbmp.map((f) => [f.properties.KGISWardNo, f]));
const wards = CORE.map((w) => {
  const f = byNo.get(w.kgis);
  const polygon = simplifyRing(outerRing(f.geometry), 0.00004).map(round6);
  return { ...w, name: f.properties.KGISWardName, polygon, centroid: centroid(polygon) };
});
const outer = OUTER.map((o) => {
  const f = bbmp.find((f) => inRing(o.at, outerRing(f.geometry)));
  const polygon = simplifyRing(outerRing(f.geometry), 0.00008).map(round6);
  return { ward_number: Number(f.properties.KGISWardNo), name: f.properties.KGISWardName, zone: o.zone, centroid: centroid(polygon), polygon };
});

// --- taxonomy from the database -------------------------------------------
const client = await connect();
const species = (await client.query("SELECT species_id, scientific_name, common_name FROM species")).rows;
const diseases = (await client.query("SELECT disease_id, name, severity_level FROM diseases")).rows;
const suscept = (await client.query("SELECT species_id, disease_id, vulnerability_index FROM species_disease_susceptibility")).rows;
await client.end();
const spById = new Map(species.map((s) => [s.species_id, s]));
const dzById = new Map(diseases.map((d) => [d.disease_id, d]));

// OSM species tag -> catalogue species (only exact botanical matches; others are skipped).
const OSM_ALIAS = { "albizia saman": "Samanea saman", saman: "Samanea saman", poinciana: "Delonix regia", "ficus religiosia": "Ficus religiosa", "tamarindis indica": "Tamarindus indica", "pongamia pinnata": "Millettia pinnata" };
const spByName = new Map(species.map((s) => [s.scientific_name.toLowerCase(), s.species_id]));
const osmSpecies = (tags) => {
  for (const k of ["species", "taxon", "species:wikidata_name"]) {
    const v = String(tags[k] ?? "").trim().toLowerCase();
    if (!v) continue;
    const id = spByName.get(OSM_ALIAS[v]?.toLowerCase() ?? v);
    if (id) return id;
  }
  return null;
};
// Untagged OSM trees get a species from Bengaluru's street-tree mix (BBMP census order of
// abundance), chosen deterministically from the node id so rebuilds are stable.
const STREET_MIX = [[17, 14], [7, 12], [9, 12], [5, 10], [13, 9], [12, 8], [1, 7], [4, 6], [15, 6], [8, 5], [14, 4], [3, 4], [2, 3], [24, 3], [21, 3], [18, 3]];
const hash = (s) => crypto.createHash("sha1").update(String(s)).digest().readUInt32BE(0);
const pickWeighted = (h, mix) => {
  let r = h % mix.reduce((s, [, w]) => s + w, 0);
  for (const [id, w] of mix) if ((r -= w) < 0) return id;
  return mix[0][0];
};

// --- trees ------------------------------------------------------------------
const osm = JSON.parse(fs.readFileSync(path.join(SRC, "osm-trees.json"), "utf8")).elements;
const trees = [];
for (const w of wards) {
  const inside = osm.filter((n) => inRing([n.lon, n.lat], w.polygon));
  // Species-tagged trees first, then the rest; keep picks >= 20 m apart so markers don't stack.
  const ordered = [...inside.filter((n) => osmSpecies(n.tags ?? {})), ...inside.filter((n) => !osmSpecies(n.tags ?? {})).sort((a, b) => hash(a.id) - hash(b.id))];
  const picked = [];
  for (const minGap of [20, 8, 0]) {
    for (const n of ordered) {
      if (picked.length >= TREES_PER_WARD) break;
      if (picked.includes(n) || picked.some((p) => metres([p.lon, p.lat], [n.lon, n.lat]) < minGap)) continue;
      picked.push(n);
    }
  }
  if (picked.length < MIN_TREES_PER_WARD) throw new Error(`Ward ${w.name} has only ${picked.length} OSM trees`);
  for (const n of picked) {
    const tagged = osmSpecies(n.tags ?? {});
    const num = (v) => (Number.isFinite(parseFloat(v)) ? parseFloat(v) : null);
    trees.push({
      osm_id: n.id, ward_id: w.ward_id, lat: n.lat, lon: n.lon,
      species_id: tagged ?? pickWeighted(hash(n.id), STREET_MIX),
      species_source: tagged ? "osm" : "street-mix",
      osm_height_m: num(n.tags?.height), osm_circumference_m: num(n.tags?.circumference),
    });
  }
}

// --- Wikimedia Commons ------------------------------------------------------
const API = "https://commons.wikimedia.org/w/api.php";
const HEADERS = { "User-Agent": "EverLeafDB-seed/1.0 (local development)" };
const OK_LICENSE = /^(cc[ -]by(-sa)?[ -]?\d|cc0|public domain|pd)/i;
const SKIP_TITLE = /herbar|map\b|distribution|drawing|illustrat|stamp|plate|diagram|logo|icon|\bseeds?\b|specimen|scan|k[oö]hler|chart|selling|market|stall|bonsai|wood ?grain|furniture|lumber|timber|fruit ?bowl|recipe|dish|juice|pickle|slide|microscop|spore|culture|petri|\bsem\b|\(1[89]\d\d\) \(\d{6,}\)/i; // last: Internet Archive book-plate scans
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Wikimedia throttles bursts (HTTP 429 + Retry-After): wait as asked and keep a steady, slow pace.
async function politeFetch(url) {
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(url, { headers: HEADERS });
    if (res.status !== 429 || attempt === 30) return res;
    const wait = (Number(res.headers.get("retry-after")) || 15) * 1000 + 1000;
    console.log(`  … Commons asked to wait ${Math.round(wait / 1000)}s`);
    await sleep(wait);
  }
}
// Search results are cached on disk so a restart never repeats finished queries.
const CACHE_FILE = path.join(SRC, "commons-cache.json");
const cache = fs.existsSync(CACHE_FILE) ? JSON.parse(fs.readFileSync(CACHE_FILE, "utf8")) : {};
async function search(query, titleRe, limit = 120) {
  const key = `${query}|${limit}`;
  if (!cache[key]) {
    cache[key] = await searchRaw(query, limit);
    fs.writeFileSync(CACHE_FILE, JSON.stringify(cache));
  }
  return cache[key].filter(({ title, info }) => titleRe.test(title) && !SKIP_TITLE.test(title) &&
    info.mime === "image/jpeg" && info.thumburl && info.width >= 640 && info.height >= 480 &&
    OK_LICENSE.test(info.extmetadata?.LicenseShortName?.value ?? ""));
}
async function searchRaw(query, limit) {
  const out = [];
  for (let offset = 0; offset < limit; offset += 50) {
    const params = new URLSearchParams({
      action: "query", format: "json", formatversion: "2", generator: "search", gsrnamespace: "6",
      gsrsearch: `${query} filetype:bitmap`, gsrlimit: "50", gsroffset: String(offset),
      prop: "imageinfo", iiprop: "url|mime|size|extmetadata", iiurlwidth: "960",
    });
    const res = await politeFetch(`${API}?${params}`);
    if (!res.ok) throw new Error(`Commons ${res.status}`);
    const data = await res.json();
    for (const p of data.query?.pages ?? []) {
      const info = p.imageinfo?.[0];
      if (info) out.push({ title: p.title, info });
    }
    if (!data.continue) break;
    await sleep(2000);
  }
  return out;
}
const titleRegex = (s) => new RegExp(s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/ /g, "[ _]"), "i");

// Disease photo searches: the title must name the disease or its pathogen.
const DISEASE_QUERY = {
  1: ["Ganoderma tree", /ganoderma/i],
  2: ["slime flux tree", /slime[ _]flux|wetwood/i],
  4: ["powdery mildew leaf", /powdery[ _]mildew|mehltau|erysiphe|oidium/i],
  5: ["anthracnose leaf", /anthracnose|colletotrichum/i],
  6: ["sooty mold", /sooty|capnodium/i],
  8: ["Cercospora leaf spot", /cercospora/i],
  9: ["Puccinia rust leaf", /olivea|puccinia|rust/i],
  11: ["Armillaria mellea", /armillaria/i],
  12: ["Phytophthora tree", /phytophthora/i],
  13: ["crown gall Agrobacterium", /crown[ _]gall|agrobacterium/i],
  // No borer (16) or whitefly (18) searches: Commons returns photos of the insect itself (beetles on
  // furniture, amber, wing drawings), not tree damage, and they then win every symptomatic photo search.
  17: ["aphids on leaf", /aphid|scale[ _]insect|coccid/i],
  19: ["Botryosphaeria", /dothiorella|botryosphaeria/i],
  20: ["iron chlorosis leaves", /chlorosis|chlorotic/i],
};
const DISEASE_PART = { 1: "trunk", 2: "trunk", 4: "leaf", 5: "leaf", 6: "leaf", 8: "leaf", 9: "leaf", 11: "root", 12: "bark", 13: "root", 16: "bark", 17: "leaf", 18: "leaf", 19: "bark", 20: "leaf" };
const VULN_RATE = { HIGH: 0.45, MODERATE: 0.25, LOW: 0.1 };

console.log("Searching Commons for disease photos…");
const diseasePool = new Map();
for (const [id, [q, re]] of Object.entries(DISEASE_QUERY)) {
  diseasePool.set(Number(id), await search(q, re, 100));
  console.log(`  ${dzById.get(Number(id)).name}: ${diseasePool.get(Number(id)).length}`);
}

// Health + disease: deterministic per tree, constrained by the susceptibility matrix and by
// how many distinct disease photos exist (no photo is ever shown for two trees).
const used = new Set();
for (const t of trees) {
  t.health = "healthy";
  const options = suscept
    .filter((s) => s.species_id === t.species_id && diseasePool.get(s.disease_id)?.some((c) => !used.has(c.title)))
    .sort((a, b) => VULN_RATE[b.vulnerability_index] - VULN_RATE[a.vulnerability_index]);
  for (const o of options) {
    if ((hash(`${t.osm_id}:${o.disease_id}`) % 1000) / 1000 >= VULN_RATE[o.vulnerability_index]) continue;
    const photo = diseasePool.get(o.disease_id).find((c) => !used.has(c.title));
    used.add(photo.title);
    const sev = dzById.get(o.disease_id).severity_level;
    t.disease_id = o.disease_id;
    t.health = sev === "CRITICAL" ? "critical" : sev === "HIGH" ? "diseased" : "monitor";
    t.photo = { ...photo, depicts: dzById.get(o.disease_id).name, body_part: DISEASE_PART[o.disease_id] };
    break;
  }
}

// Healthy trees show a photo of their own species. If a species runs out of distinct photos,
// the tree moves to the next species in the street mix that still has photos.
console.log("Searching Commons for species photos…");
const speciesPool = new Map();
const poolFor = async (id) => {
  if (!speciesPool.has(id)) {
    const s = spById.get(id);
    const list = await search(`"${s.scientific_name}"`, titleRegex(s.scientific_name), 200);
    speciesPool.set(id, list);
    console.log(`  ${s.scientific_name}: ${list.length}`);
  }
  return speciesPool.get(id).filter((c) => !used.has(c.title));
};
for (const t of trees.filter((t) => !t.photo)) {
  let free = await poolFor(t.species_id);
  if (!free.length) {
    for (const [id] of STREET_MIX) if ((free = await poolFor(id)).length) { t.species_id = id; t.species_source = "street-mix"; break; }
  }
  const photo = free[0];
  used.add(photo.title);
  const part = /leaf|leaves|foliage/i.test(photo.title) ? "leaf" : /bark|trunk/i.test(photo.title) ? "bark" : "canopy";
  t.photo = { ...photo, depicts: spById.get(t.species_id).scientific_name, body_part: part };
}

// --- download ---------------------------------------------------------------
const strip = (s) => (s || "").replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim();
async function fetchPhoto({ title, info }) {
  const file = `${crypto.createHash("sha1").update(info.descriptionurl).digest("hex").slice(0, 16)}.jpg`;
  const dest = path.join(IMG_DIR, file);
  if (!fs.existsSync(dest)) {
    const res = await politeFetch(info.thumburl);
    if (!res.ok) throw new Error(`download ${res.status} ${title}`);
    const bytes = await sharp(Buffer.from(await res.arrayBuffer())).rotate().resize({ width: 960, withoutEnlargement: true }).jpeg({ quality: 80, mozjpeg: true }).toBuffer();
    fs.writeFileSync(dest, bytes);
    await sleep(1500);
  }
  const meta = info.extmetadata ?? {};
  return {
    file, title: title.replace(/^File:/, ""), source_url: info.descriptionurl,
    author: strip(meta.Artist?.value).slice(0, 255) || null, license: strip(meta.LicenseShortName?.value).slice(0, 80),
    license_url: meta.LicenseUrl?.value || null,
  };
}
console.log(`Downloading ${trees.length} photos…`);
for (const [i, t] of trees.entries()) {
  const { depicts, body_part } = t.photo;
  t.photo = { ...(await fetchPhoto(t.photo)), depicts, body_part };
  if ((i + 1) % 25 === 0) console.log(`  ${i + 1}/${trees.length}`);
}

// --- write ------------------------------------------------------------------
fs.writeFileSync(path.join(OUT, "wards.json"), JSON.stringify({ core: wards, outer }, null, 1));
fs.writeFileSync(path.join(OUT, "trees.json"), JSON.stringify(trees, null, 1));
fs.writeFileSync(path.join(OUT, "SOURCES.md"), [
  "# Real-world demo data",
  "",
  "- Ward boundaries: BBMP KGIS 2023 delimitation via datameet/Municipal_Spatial_Data (BBMP.geojson).",
  "- Tree positions: OpenStreetMap `natural=tree` nodes, © OpenStreetMap contributors, ODbL. `tag_number` = `OSM-<node id>`.",
  "- Species: the OSM `species` tag where present (`species_source: osm`); otherwise assigned from Bengaluru's street-tree mix (`street-mix`).",
  "- Photos: Wikimedia Commons; title, author, licence and source page are stored per image (image_blobs + trees.json).",
  "",
].join("\n"));

const fmt = (o) => JSON.stringify(o);
fs.writeFileSync(path.join(FRONTEND_DIR, "src", "lib", "ward-boundaries.ts"),
  `// Generated by scripts/db/build-real-data.mjs from the BBMP KGIS ward boundaries. Do not edit.\n` +
  `export const WARD_BOUNDARIES: Record<number, { kgis_no: string; name: string; polygon: [number, number][]; centroid: [number, number] }> = {\n` +
  wards.map((w) => `  ${w.ward_id}: { kgis_no: "${w.kgis}", name: ${fmt(w.name)}, centroid: ${fmt(w.centroid)}, polygon: ${fmt(w.polygon)} },`).join("\n") + "\n};\n");
fs.writeFileSync(path.join(FRONTEND_DIR, "src", "lib", "extended-wards.ts"),
  `// Outer BBMP wards (RR Nagar, Mahadevapura, Yelahanka) used for citizen report ward routing.\n` +
  `// Real KGIS boundaries, generated by scripts/db/build-real-data.mjs. Kept free of imports so\n// Node scripts (e.g. scripts/db/seed.mjs) can load it directly.\n` +
  `export const EXTENDED_BBMP_WARDS: Array<{\n  ward_number: number;\n  name: string;\n  zone: string;\n  centroid: [number, number];\n  polygon: [number, number][];\n}> = [\n` +
  outer.map((w) => `  { ward_number: ${w.ward_number}, name: ${fmt(w.name)}, zone: ${fmt(w.zone)}, centroid: ${fmt(w.centroid)}, polygon: ${fmt(w.polygon)} },`).join("\n") + "\n];\n");

console.log("Wrote wards.json, trees.json and the ward TS files; seeding can start now.");

// Every other photo found goes into the species / disease reference galleries.
const seen = new Set(trees.map((t) => t.photo.source_url));
const extras = [
  ...[...speciesPool].flatMap(([species_id, list]) => list.map((c) => ({ c, species_id, depicts: spById.get(species_id).scientific_name }))),
  ...[...diseasePool].flatMap(([disease_id, list]) => list.map((c) => ({ c, disease_id, depicts: dzById.get(disease_id).name }))),
].filter(({ c }) => !seen.has(c.info.descriptionurl) && seen.add(c.info.descriptionurl));
console.log(`Downloading ${extras.length} gallery photos…`);
const gallery = [];
for (const [i, { c, species_id, disease_id, depicts }] of extras.entries()) {
  try {
    gallery.push({ ...(await fetchPhoto(c)), species_id: species_id ?? null, disease_id: disease_id ?? null, depicts });
  } catch (e) {
    console.warn(`  ! ${c.title}: ${e.message}`);
  }
  if ((i + 1) % 50 === 0) {
    console.log(`  gallery ${i + 1}/${extras.length}`);
    fs.writeFileSync(path.join(OUT, "gallery.json"), JSON.stringify(gallery, null, 1));
  }
}
fs.writeFileSync(path.join(OUT, "gallery.json"), JSON.stringify(gallery, null, 1));

const tally = (k) => Object.entries(trees.reduce((m, t) => ((m[t[k]] = (m[t[k]] ?? 0) + 1), m), {}));
console.log("\nTrees:", trees.length, "health:", tally("health"), "species source:", tally("species_source"));
console.log("Distinct tree photos:", new Set(trees.map((t) => t.photo.file)).size, "gallery photos:", gallery.length);
