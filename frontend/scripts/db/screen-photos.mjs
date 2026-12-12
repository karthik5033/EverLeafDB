// Screens stored photos with Gemini Vision and records whether each shows a tree (sql/35).
// Photos with shows_tree = FALSE stay in the database but are left out of the Similarity
// gallery and precedent search. Only unscreened photos are sent, so reruns are cheap.
//   DATABASE_URL=... GEMINI_API_KEY=... node scripts/db/screen-photos.mjs
import pg from "pg";

const URL = "https://generativelanguage.googleapis.com/v1beta/models";
const MODELS = [...new Set([process.env.GEMINI_MODEL || "gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "gemini-3-flash-preview", "gemini-3.5-flash"])];
const RULES = `You check photos used as field evidence of tree health.
- shows_tree: true when tree material is visible: leaves, foliage, bark, trunk, branches, roots, fruit or a whole tree (a pest on bark or leaves counts).
  false when no tree material is visible, e.g. an insect on a wall, fence, rail, hand or pinned specimen, a lab culture, a diagram or an unrelated scene.
- part: the tree part the photo mainly shows: "leaf" (leaves, foliage close-up), "bark" (bark surface, cankers, borer holes), "trunk" (main stem, base, cavities), "root" (roots, root collar, soil line) or "canopy" (crown, whole tree, branches). Pick the closest even when shows_tree is false.
- note: one short sentence naming what the photo shows.`;
const PARTS = ["leaf", "bark", "trunk", "root", "canopy"];
const SCHEMA = {
  type: "OBJECT",
  properties: { shows_tree: { type: "BOOLEAN" }, part: { type: "STRING", enum: PARTS }, note: { type: "STRING" } },
  required: ["shows_tree", "part", "note"],
};

async function screen(bytes, mime) {
  let last = "no model answered";
  for (const model of MODELS) {
    for (let attempt = 0; attempt < 2; attempt++) {
      const res = await fetch(`${URL}/${encodeURIComponent(model)}:generateContent`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": process.env.GEMINI_API_KEY },
        signal: AbortSignal.timeout(30000),
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: RULES }] },
          contents: [{ role: "user", parts: [{ inline_data: { mime_type: mime, data: bytes.toString("base64") } }, { text: "Does this photo show tree material?" }] }],
          generationConfig: { temperature: 0, responseMimeType: "application/json", responseSchema: SCHEMA },
        }),
      }).catch((e) => e);
      if (res instanceof Error) { last = res.message; continue; }
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        last = `${model} ${res.status}: ${data?.error?.message ?? "failed"}`;
        if ([429, 500, 503].includes(res.status)) { await new Promise((r) => setTimeout(r, 2000 * (attempt + 1))); continue; }
        break;
      }
      const text = data?.candidates?.[0]?.content?.parts?.map((p) => p.text ?? "").join("");
      try {
        const parsed = JSON.parse(text);
        if (typeof parsed.shows_tree === "boolean" && PARTS.includes(parsed.part)) {
          return { shows_tree: parsed.shows_tree, part: parsed.part, note: String(parsed.note ?? "").slice(0, 300) };
        }
      } catch { /* malformed answer: try the next model */ }
      last = `${model}: unreadable answer`;
      break;
    }
  }
  throw new Error(last);
}

if (!process.env.DATABASE_URL || !process.env.GEMINI_API_KEY) {
  console.error("Set DATABASE_URL and GEMINI_API_KEY.");
  process.exit(1);
}
const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
await client.connect();
const { rows: todo } = await client.query(
  `SELECT b.blob_id, b.mime_type FROM image_blobs b
   WHERE (b.shows_tree IS NULL OR b.depicted_part IS NULL)
     AND (EXISTS (SELECT 1 FROM inspection_images ii WHERE ii.blob_id = b.blob_id)
          OR EXISTS (SELECT 1 FROM reference_images r WHERE r.blob_id = b.blob_id))
   ORDER BY b.created_at`
);
console.log(`${todo.length} photos to screen`);

let done = 0, notTree = 0, failed = 0;
const queue = [...todo];
await Promise.all(Array.from({ length: 4 }, async () => {
  for (let item = queue.shift(); item; item = queue.shift()) {
    const { rows: [blob] } = await client.query("SELECT content FROM image_blobs WHERE blob_id = $1", [item.blob_id]);
    try {
      const v = await screen(blob.content, item.mime_type || "image/jpeg");
      await client.query("UPDATE image_blobs SET shows_tree = $2, screen_note = $3, depicted_part = $4::organ_body_part WHERE blob_id = $1", [item.blob_id, v.shows_tree, v.note, v.part]);
      if (!v.shows_tree) { notTree++; console.log(`no tree: ${item.blob_id} - ${v.note}`); }
    } catch (e) {
      failed++;
      console.warn(`failed: ${item.blob_id} - ${e.message}`);
    }
    if (++done % 25 === 0) console.log(`${done}/${todo.length}`);
  }
}));
console.log(`screened ${done - failed}, no tree ${notTree}, failed ${failed} (rerun to retry failures)`);
await client.end();
