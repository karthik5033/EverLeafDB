// Photo bytes stored in PostgreSQL (image_blobs, sql/23) and served from /api/images/<blob_id>.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { PoolClient } from "pg";
import { getPool, query, scopedQuery, type AppSessionContext } from "./pool";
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

export type ImageLocationSource = "exif" | "device" | "commons" | "none";

export interface ImageCaptureProvenance {
  lat: number | null;
  lng: number | null;
  source: ImageLocationSource;
  accuracyM: number | null;
  captureTime: string | null;
}

/** Validates finite WGS-84 latitude (-90..90) and longitude (-180..180). */
export function validateLatLng(lat: unknown, lng: unknown): { lat: number; lng: number } | null {
  const la = typeof lat === "number" ? lat : typeof lat === "string" && lat.trim() !== "" ? Number(lat) : NaN;
  const lo = typeof lng === "number" ? lng : typeof lng === "string" && lng.trim() !== "" ? Number(lng) : NaN;
  if (!Number.isFinite(la) || !Number.isFinite(lo) || la < -90 || la > 90 || lo < -180 || lo > 180) {
    return null;
  }
  return { lat: la, lng: lo };
}

/** Validates finite horizontal GPS accuracy in metres (0..100000). */
export function validateAccuracyMetres(raw: unknown): number | null {
  const acc = typeof raw === "number" ? raw : typeof raw === "string" && raw.trim() !== "" ? Number(raw) : NaN;
  if (!Number.isFinite(acc) || acc < 0 || acc > 100000) return null;
  return acc;
}

/** Parses optional device capture coordinates (capture_lat, capture_lng, capture_accuracy_m) from multipart form data. */
export function parseDeviceCaptureFromForm(
  formData: FormData
): { ok: true; device: { lat: number; lng: number; accuracyM: number | null } | null } | { ok: false; error: string } {
  const rawLat = formData.get("capture_lat");
  const rawLng = formData.get("capture_lng");
  const rawAcc = formData.get("capture_accuracy_m");
  const hasLat = typeof rawLat === "string" && rawLat.trim() !== "";
  const hasLng = typeof rawLng === "string" && rawLng.trim() !== "";
  if (!hasLat && !hasLng) {
    return { ok: true, device: null };
  }
  if (!hasLat || !hasLng) {
    return { ok: false, error: "Both capture_lat and capture_lng must be provided together." };
  }
  const coords = validateLatLng(rawLat, rawLng);
  if (!coords) {
    return { ok: false, error: "capture_lat (-90..90) and capture_lng (-180..180) must be valid finite numbers." };
  }
  let accuracyM: number | null = null;
  if (typeof rawAcc === "string" && rawAcc.trim() !== "") {
    accuracyM = validateAccuracyMetres(rawAcc);
    if (accuracyM === null) {
      return { ok: false, error: "capture_accuracy_m must be a finite number between 0 and 100000." };
    }
  }
  return { ok: true, device: { lat: coords.lat, lng: coords.lng, accuracyM } };
}

function safeCaptureTimestamp(iso: string | null | undefined): string | null {
  if (!iso) return null;
  return Number.isFinite(Date.parse(iso)) ? iso : null;
}

/** Resolves capture location prioritizing EXIF GPS over device geolocation, otherwise 'none'. */
export function resolveCaptureProvenance(
  exifGps: { lat: number; lng: number; capturedAt: string | null } | null,
  device: { lat: number; lng: number; accuracyM: number | null } | null
): ImageCaptureProvenance {
  if (exifGps) {
    const valid = validateLatLng(exifGps.lat, exifGps.lng);
    if (valid) {
      return {
        lat: valid.lat,
        lng: valid.lng,
        source: "exif",
        accuracyM: null,
        captureTime: safeCaptureTimestamp(exifGps.capturedAt),
      };
    }
  }
  if (device) {
    return {
      lat: device.lat,
      lng: device.lng,
      source: "device",
      accuracyM: device.accuracyM,
      captureTime: null,
    };
  }
  return { lat: null, lng: null, source: "none", accuracyM: null, captureTime: null };
}

/**
 * Stores the bytes once per distinct content (sha256 is UNIQUE) and returns the blob id.
 * Re-uploading an identical photo returns the existing row.
 */
export async function storeImageBlob(
  bytes: Buffer,
  mimeType: string,
  sha256: string,
  uploadedBy: string | null,
  db: Queryable = getPool(),
  capture?: ImageCaptureProvenance
): Promise<{ blobId: string; deduplicated: boolean }> {
  const cap = capture ?? { lat: null, lng: null, source: "none" as const, accuracyM: null, captureTime: null };
  const { rows } = await db.query<{ blob_id: string; inserted: boolean }>(
    `INSERT INTO image_blobs
       (content, mime_type, byte_size, sha256, uploaded_by, capture_geom, location_source, location_accuracy_m, capture_time)
     VALUES (
       $1, $2, $3, $4, $5,
       CASE WHEN $6::float8 IS NOT NULL AND $7::float8 IS NOT NULL
            THEN ST_SetSRID(ST_MakePoint($7::float8, $6::float8), 4326)
            ELSE NULL END,
       $8, $9, $10::timestamptz
     )
     ON CONFLICT (sha256) DO UPDATE SET
       sha256 = EXCLUDED.sha256,
       capture_geom = CASE
         WHEN image_blobs.location_source = 'none' AND EXCLUDED.location_source <> 'none' THEN EXCLUDED.capture_geom
         ELSE image_blobs.capture_geom
       END,
       location_source = CASE
         WHEN image_blobs.location_source = 'none' AND EXCLUDED.location_source <> 'none' THEN EXCLUDED.location_source
         ELSE image_blobs.location_source
       END,
       location_accuracy_m = CASE
         WHEN image_blobs.location_source = 'none' AND EXCLUDED.location_source <> 'none' THEN EXCLUDED.location_accuracy_m
         ELSE image_blobs.location_accuracy_m
       END,
       capture_time = COALESCE(image_blobs.capture_time, EXCLUDED.capture_time)
     RETURNING blob_id, (xmax = 0) AS inserted`,
    [
      bytes,
      mimeType,
      bytes.length,
      sha256,
      uploadedBy && isUuid(uploadedBy) ? uploadedBy : null,
      cap.lat,
      cap.lng,
      cap.source,
      cap.accuracyM,
      cap.captureTime,
    ]
  );
  return { blobId: rows[0].blob_id, deduplicated: !rows[0].inserted };
}

export async function getImageBlob(
  blobId: string,
  ctx?: AppSessionContext,
  options?: { excludeFieldPhotos?: boolean }
) {
  if (!isUuid(blobId)) return null;
  if (ctx && ctx.role !== "admin") {
    const { rows } = await scopedQuery<{ content: Buffer; mime_type: string; byte_size: number; sha256: string }>(
      ctx,
      `SELECT b.content, b.mime_type, b.byte_size, b.sha256
       FROM image_blobs b
       WHERE b.blob_id = $1
         AND (
           EXISTS (SELECT 1 FROM reference_images r WHERE r.blob_id = b.blob_id)
           OR EXISTS (SELECT 1 FROM inspection_images ii WHERE ii.blob_id = b.blob_id)
           OR EXISTS (SELECT 1 FROM citizen_reports cr WHERE cr.photo_blob_id = b.blob_id)
           OR b.uploaded_by = $2::uuid
         )`,
      [blobId, ctx.userId ?? null]
    );
    return rows[0] ?? null;
  }
  if (!ctx && options?.excludeFieldPhotos) {
    const { rows } = await query<{ content: Buffer; mime_type: string; byte_size: number; sha256: string }>(
      `SELECT b.content, b.mime_type, b.byte_size, b.sha256
       FROM image_blobs b
       WHERE b.blob_id = $1
         AND NOT EXISTS (SELECT 1 FROM inspection_images ii WHERE ii.blob_id = b.blob_id)`,
      [blobId]
    );
    return rows[0] ?? null;
  }
  if (ctx) {
    const { rows } = await scopedQuery<{ content: Buffer; mime_type: string; byte_size: number; sha256: string }>(
      ctx,
      "SELECT content, mime_type, byte_size, sha256 FROM image_blobs WHERE blob_id = $1",
      [blobId]
    );
    return rows[0] ?? null;
  }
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
