// Embeds inspection photos with gemini-embedding-2 (512 dims) into inspection_images.image_embedding,
// then the reference gallery into reference_images.image_embedding (sql/28).
//   node scripts/embed-inspection-images.mjs          # rows with no embedding or a different model
//   node scripts/embed-inspection-images.mjs --all    # re-embed everything
// Each distinct photo (blob) is embedded once and the vector is shared by all rows using it.
import fs from "node:fs";
import pg from "pg";

for (const line of fs.readFileSync(new URL("../.env.local", import.meta.url), "utf8").split(/\r?\n/)) {
  const m = line.match(/^([A-Z_]+)=(.*)$/);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^"|"$/g, "");
}
const MODEL = process.env.GEMINI_EMBEDDING_MODEL || "gemini-embedding-2";
if (!process.env.GEMINI_API_KEY) throw new Error("GEMINI_API_KEY is not set");
const all = process.argv.includes("--all");

async function embed(bytes, mime) {
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:embedContent`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": process.env.GEMINI_API_KEY },
      body: JSON.stringify({
        content: { parts: [{ inline_data: { mime_type: mime, data: bytes.toString("base64") } }] },
        outputDimensionality: 512,
      }),
    });
    const data = await res.json().catch(() => null);
    if (res.status === 429 && attempt < 5) { await new Promise((r) => setTimeout(r, attempt * 5000)); continue; }
    if (!res.ok) throw new Error(`${res.status} ${data?.error?.message ?? ""}`);
    const v = data.embedding.values;
    const norm = Math.hypot(...v) || 1;
    return v.map((x) => x / norm);
  }
}

const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
await client.connect();
try {
  const { rows } = await client.query(
    // Confirmed (diagnosed) photos first: the risk trigger compares each new vector with them.
    `SELECT ii.blob_id, b.mime_type
     FROM inspection_images ii JOIN image_blobs b ON b.blob_id = ii.blob_id
     WHERE $1 OR ii.image_embedding IS NULL OR ii.embedding_model IS DISTINCT FROM $2
     GROUP BY ii.blob_id, b.mime_type
     ORDER BY bool_or(EXISTS (SELECT 1 FROM diagnoses d WHERE d.inspection_id = ii.inspection_id)) DESC`,
    [all, MODEL]
  );
  console.log(`${rows.length} distinct photos to embed with ${MODEL}`);
  for (const { blob_id, mime_type } of rows) {
    const { rows: [blob] } = await client.query("SELECT content FROM image_blobs WHERE blob_id = $1", [blob_id]);
    const vec = await embed(blob.content, mime_type);
    const res = await client.query(
      "UPDATE inspection_images SET image_embedding = $1::vector, embedding_model = $2 WHERE blob_id = $3",
      [`[${vec.join(",")}]`, MODEL, blob_id]
    );
    console.log(`+ ${blob_id} -> ${res.rowCount} rows`);
  }
  const { rows: [s] } = await client.query(
    "SELECT COUNT(*) FILTER (WHERE embedding_model = $1)::int AS done, COUNT(*)::int AS total FROM inspection_images", [MODEL]
  );
  console.log(`\n${s.done}/${s.total} inspection images now carry ${MODEL} embeddings.`);

  // Reference gallery. Photos also used by an inspection reuse that vector.
  await client.query(
    `UPDATE reference_images r SET image_embedding = ii.image_embedding, embedding_model = ii.embedding_model
     FROM inspection_images ii
     WHERE ii.blob_id = r.blob_id AND ii.embedding_model = $1 AND ($2 OR r.image_embedding IS NULL OR r.embedding_model IS DISTINCT FROM $1)`,
    [MODEL, all]
  );
  const { rows: refs } = await client.query(
    `SELECT r.blob_id, b.mime_type FROM reference_images r JOIN image_blobs b USING (blob_id)
     WHERE r.image_embedding IS NULL OR r.embedding_model IS DISTINCT FROM $1
     ORDER BY r.disease_id IS NULL`, [MODEL] // disease photos first: they carry the labels
  );
  console.log(`${refs.length} reference photos to embed`);
  let failed = 0;
  for (const [i, { blob_id, mime_type }] of refs.entries()) {
    const { rows: [blob] } = await client.query("SELECT content FROM image_blobs WHERE blob_id = $1", [blob_id]);
    const vec = await embed(blob.content, mime_type).catch((e) => { failed++; console.warn(`! ${blob_id}: ${e.message}`); return null; });
    if (!vec) continue;
    await client.query("UPDATE reference_images SET image_embedding = $1::vector, embedding_model = $2 WHERE blob_id = $3",
      [`[${vec.join(",")}]`, MODEL, blob_id]);
    if ((i + 1) % 25 === 0) console.log(`  reference ${i + 1}/${refs.length}`);
  }
  const { rows: [r] } = await client.query(
    "SELECT COUNT(*) FILTER (WHERE embedding_model = $1)::int AS done, COUNT(*)::int AS total FROM reference_images", [MODEL]
  );
  console.log(`${r.done}/${r.total} reference photos now carry ${MODEL} embeddings${failed ? ` (${failed} failed, rerun to retry)` : ""}.`);
} finally {
  await client.end();
}
