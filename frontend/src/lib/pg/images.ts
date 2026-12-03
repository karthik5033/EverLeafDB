// Photo bytes stored in PostgreSQL (image_blobs, sql/23) and served from /api/images/<blob_id>.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { PoolClient } from "pg";
import { getPool, query } from "./pool";
import { isUuid } from "./ids";

export const IMAGE_URL_PREFIX = "/api/images/";
export const imageUrl = (blobId: string) => `${IMAGE_URL_PREFIX}${blobId}`;

/** "/api/images/<uuid>" -> "<uuid>", anything else -> null. */
export function blobIdFromUrl(url: string): string | null {
  if (!url.startsWith(IMAGE_URL_PREFIX)) return null;
  const id = url.slice(IMAGE_URL_PREFIX.length);
  return isUuid(id) ? id.toLowerCase() : null;
}

type Queryable = Pick<PoolClient, "query">;

/**
 * Stores the bytes once per distinct content (sha256 is UNIQUE) and returns the blob id.
 * Re-uploading an identical photo returns the existing row.
 */
export async function storeImageBlob(
  bytes: Buffer,
  mimeType: string,
  sha256: string,
  uploadedBy: string | null,
  db: Queryable = getPool()
): Promise<{ blobId: string; deduplicated: boolean }> {
  const { rows } = await db.query<{ blob_id: string; inserted: boolean }>(
    `INSERT INTO image_blobs (content, mime_type, byte_size, sha256, uploaded_by)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (sha256) DO UPDATE SET sha256 = EXCLUDED.sha256
     RETURNING blob_id, (xmax = 0) AS inserted`,
    [bytes, mimeType, bytes.length, sha256, uploadedBy && isUuid(uploadedBy) ? uploadedBy : null]
  );
  return { blobId: rows[0].blob_id, deduplicated: !rows[0].inserted };
}

export async function getImageBlob(blobId: string) {
  if (!isUuid(blobId)) return null;
  const { rows } = await query<{ content: Buffer; mime_type: string; byte_size: number; sha256: string }>(
    "SELECT content, mime_type, byte_size, sha256 FROM image_blobs WHERE blob_id = $1",
    [blobId]
  );
  return rows[0] ?? null;
}

const BUNDLED_MIME: Record<string, string> = { ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp" };

/**
 * Copies one of the app's own bundled sample photos (e.g. /specimen_leaf.jpg, /images/diseases/x.jpg)
 * into image_blobs. Only paths inside public/ with an image extension are accepted.
 */
export async function importBundledImage(publicPath: string, uploadedBy: string | null, db: Queryable = getPool()) {
  const publicDir = path.join(process.cwd(), "public");
  const full = path.resolve(publicDir, "." + publicPath);
  const mime = BUNDLED_MIME[path.extname(full).toLowerCase()];
  if (!full.startsWith(publicDir + path.sep) || !mime || !fs.existsSync(full)) {
    throw new Error(`Not a bundled image: ${publicPath}`);
  }
  const bytes = fs.readFileSync(full);
  const sha = crypto.createHash("sha256").update(bytes).digest("hex");
  return storeImageBlob(bytes, mime, sha, uploadedBy, db);
}
