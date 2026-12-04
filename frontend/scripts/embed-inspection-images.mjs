// Embeds inspection photos with gemini-embedding-2 (512 dims) into inspection_images.image_embedding.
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
    `SELECT DISTINCT ii.blob_id, b.mime_type
     FROM inspection_images ii JOIN image_blobs b ON b.blob_id = ii.blob_id
     WHERE $1 OR ii.image_embedding IS NULL OR ii.embedding_model IS DISTINCT FROM $2`,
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
} finally {
  await client.end();
}
