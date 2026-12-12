// Field inspections and their photos against PostgreSQL.
// Rows come back in the in-memory engine's Inspection shape (src/lib/db.ts) so pages need no changes.
import type { Inspection } from "@/lib/db";
import { scopedQuery, toVectorLiteral, withAppSession, type AppSessionContext } from "./pool";
import { extractVisualEmbedding } from "@/lib/embedding";
import { isUuid, tagFromTreeRef, treeCodeFromTag, wardIdFromCode } from "./ids";
import { blobIdFromUrl, imageUrl, importBundledImage } from "./images";

const ORGANS = new Set(["leaf", "bark", "trunk", "root", "canopy"]);

export class InspectionInputError extends Error {
  constructor(message: string, public status: 400 | 403 | 404 = 400) {
    super(message);
  }
}

export interface PgInspection extends Inspection {
  tree_tag: string;
  inspector_name: string | null;
  embedding_status: "ready" | "pending" | "no_photo";
  location_source?: "exif" | "device" | "commons" | "none" | null;
  capture_lat?: number | null;
  capture_lng?: number | null;
  metres_from_tree?: number | null;
  on_site_verified?: boolean | null;
  tree_lat?: number | null;
  tree_lng?: number | null;
}

// One row per inspection: its first photo, its latest diagnosis, and whether it raised an alert.
const INSPECTION_SELECT = `
  SELECT i.inspection_id, t.tag_number, i.inspector_id, u.username AS inspector_name,
         i.condition_score, i.field_notes, i.inspected_at,
         img.file_path, img.body_part, img.has_embedding,
         img.location_source, img.capture_lat, img.capture_lng, img.metres_from_tree, img.on_site_verified,
         ST_Y(t.location_geom) AS tree_lat, ST_X(t.location_geom) AS tree_lng,
         dx.disease_name, dx.similarity_score,
         EXISTS (SELECT 1 FROM alerts a WHERE a.inspection_id = i.inspection_id) AS escalated
    FROM inspections i
    JOIN trees t ON t.tree_id = i.tree_id
    LEFT JOIN users u ON u.user_id = i.inspector_id
    LEFT JOIN LATERAL (
      SELECT ii.file_path, ii.body_part::text AS body_part, ii.image_embedding IS NOT NULL AS has_embedding,
             vp.location_source, vp.capture_lat, vp.capture_lng, vp.metres_from_tree, vp.on_site_verified
        FROM inspection_images ii
        LEFT JOIN vw_inspection_photo_provenance vp ON vp.image_id = ii.image_id
       WHERE ii.inspection_id = i.inspection_id
       ORDER BY ii.captured_at LIMIT 1
    ) img ON true
    LEFT JOIN LATERAL (
      SELECT d.name AS disease_name, dg.similarity_score
        FROM diagnoses dg JOIN diseases d ON d.disease_id = dg.disease_id
       WHERE dg.inspection_id = i.inspection_id
       ORDER BY dg.diagnosed_at DESC LIMIT 1
    ) dx ON true`;

interface InspectionRow {
  inspection_id: string;
  tag_number: string;
  inspector_id: string;
  inspector_name: string | null;
  condition_score: number;
  field_notes: string | null;
  inspected_at: Date;
  file_path: string | null;
  body_part: string | null;
  has_embedding: boolean | null;
  location_source: "exif" | "device" | "commons" | "none" | null;
  capture_lat: number | null;
  capture_lng: number | null;
  metres_from_tree: number | null;
  on_site_verified: boolean | null;
  tree_lat: number | null;
  tree_lng: number | null;
  disease_name: string | null;
  similarity_score: number | null;
  escalated: boolean;
}

function toInspection(r: InspectionRow): PgInspection {
  return {
    inspection_id: r.inspection_id,
    tree_id: treeCodeFromTag(r.tag_number),
    tree_tag: r.tag_number,
    inspector_id: r.inspector_id,
    inspector_name: r.inspector_name,
    condition_score: r.condition_score,
    organ: (r.body_part ?? "leaf") as Inspection["organ"],
    photo_url: r.file_path ?? "",
    symptom_notes: r.field_notes ?? "",
    inspected_at: new Date(r.inspected_at).toISOString(),
    matched_disease: r.disease_name ?? undefined,
    cosine_similarity: r.similarity_score ?? undefined,
    escalation_triggered: r.escalated,
    embedding_status: r.file_path == null ? "no_photo" : r.has_embedding ? "ready" : "pending",
    location_source: r.location_source ?? null,
    capture_lat: r.capture_lat != null ? Number(r.capture_lat) : null,
    capture_lng: r.capture_lng != null ? Number(r.capture_lng) : null,
    metres_from_tree: r.metres_from_tree != null ? Number(r.metres_from_tree) : null,
    on_site_verified: r.on_site_verified ?? null,
    tree_lat: r.tree_lat != null ? Number(r.tree_lat) : null,
    tree_lng: r.tree_lng != null ? Number(r.tree_lng) : null,
  };
}

function treeParam(ref: string) {
  return isUuid(ref) ? { sql: "t.tree_id = $1", value: ref } : { sql: "t.tag_number = $1", value: tagFromTreeRef(ref) };
}

export async function listInspections(opts: { treeRef?: string | null; limit?: number } = {}, ctx: AppSessionContext) {
  const params: unknown[] = [];
  let where = "";
  if (opts.treeRef) {
    const p = treeParam(opts.treeRef);
    where = `WHERE ${p.sql}`;
    params.push(p.value);
  }
  params.push(Math.min(Math.max(opts.limit ?? 200, 1), 500));
  const sql = `${INSPECTION_SELECT} ${where} ORDER BY i.inspected_at DESC LIMIT $${params.length}`;
  const result = await scopedQuery<InspectionRow>(ctx, sql, params);
  return { inspections: result.rows.map(toInspection), latencyMs: result.latencyMs };
}

export interface NewInspectionInput {
  treeRef: string;
  conditionScore: number;
  organ?: string | null;
  notes?: string | null;
  photoUrl?: string | null;
}

/** Bundled sample photos (form presets, demo images) that get copied into image_blobs. */
function isBundledPhotoPath(p: string) {
  return p.length <= 512 && /^\/(images\/|specimen_)[\w\-./]+\.(jpe?g|png|webp)$/i.test(p) && !p.includes("..");
}

/**
 * Inserts an inspection, and its photo when one is given, in one transaction.
 * trg_inspections_update_last_inspected (sql/06) then refreshes the tree's last_inspected_at,
 * condition_score and health status. The photo is embedded before insert, so the risk-detection
 * trigger (sql/07) can raise a CRITICAL alert in the same transaction.
 */
export async function createInspection(input: NewInspectionInput, session: AppSessionContext) {
  const score = Number(input.conditionScore);
  if (!Number.isInteger(score) || score < 1 || score > 5) {
    throw new InspectionInputError("condition_score must be an integer from 1 to 5.");
  }
  const organ = (input.organ || "leaf").toLowerCase();
  if (!ORGANS.has(organ)) {
    throw new InspectionInputError(`organ must be one of: ${[...ORGANS].join(", ")}.`);
  }
  const photo = input.photoUrl?.trim() || null;
  const uploadedBlobId = photo ? blobIdFromUrl(photo) : null;
  if (photo && !uploadedBlobId && !isBundledPhotoPath(photo)) {
    throw new InspectionInputError("photo_url must be an /api/images/<id> URL returned by /api/upload, or a bundled sample image.");
  }
  if (!session.userId || !isUuid(session.userId)) {
    throw new InspectionInputError("Signed-in user is not a database user.", 403);
  }

  return withAppSession(session, async (client) => {
    const p = treeParam(input.treeRef);
    const tree = await client.query<{ tree_id: string; ward_id: number; health_status: string }>(
      `SELECT t.tree_id, t.ward_id, t.health_status::text FROM trees t WHERE ${p.sql}`,
      [p.value]
    );
    const t = tree.rows[0];
    if (!t) throw new InspectionInputError(`Tree '${input.treeRef}' not found.`, 404);
    if (t.health_status === "removed") throw new InspectionInputError("Cannot inspect a removed tree.");

    // Mirrors policy_inspections_inspector_insert (sql/19): the app connects as the table owner,
    // which bypasses RLS, so the ward rule is enforced here as well.
    if (session.role === "field_inspector" && wardIdFromCode(session.wardId) !== t.ward_id) {
      throw new InspectionInputError("Field inspectors can only inspect trees in their assigned ward.", 403);
    }

    const ins = await client.query<{ inspection_id: string }>(
      `INSERT INTO inspections (tree_id, inspector_id, condition_score, field_notes)
       VALUES ($1, $2, $3, $4) RETURNING inspection_id`,
      [t.tree_id, session.userId, score, input.notes?.trim() || null]
    );
    const inspectionId = ins.rows[0].inspection_id;
    let embeddingError: string | null = null;

    if (photo) {
      // The photo's bytes must already be (or now be put) in image_blobs.
      let blobId = uploadedBlobId;
      if (blobId) {
        const exists = await client.query("SELECT 1 FROM image_blobs WHERE blob_id = $1", [blobId]);
        if (!exists.rowCount) throw new InspectionInputError("Uploaded photo not found; upload it again.", 404);
      } else {
        try {
          blobId = (await importBundledImage(photo, session.userId ?? null, client)).blobId;
        } catch {
          throw new InspectionInputError(`Sample photo '${photo}' does not exist.`, 404);
        }
      }
      // Embed now so the photo is searchable and trg_inspection_images_risk_detection checks it
      // on INSERT. A photo already on file reuses its vector. If embedding fails the photo is still
      // saved, with a NULL vector (pending) for scripts/embed-inspection-images.mjs to fill later.
      const known = await client.query<{ v: string; m: string | null }>(
        `SELECT image_embedding::text AS v, embedding_model AS m FROM inspection_images
          WHERE blob_id = $1 AND image_embedding IS NOT NULL LIMIT 1`,
        [blobId]
      );
      let vector = known.rows[0]?.v ?? null;
      let model = known.rows[0]?.m ?? null;
      if (!vector) {
        const bytes = await client.query<{ content: Buffer }>("SELECT content FROM image_blobs WHERE blob_id = $1", [blobId]);
        const emb = await extractVisualEmbedding(bytes.rows[0].content);
        if (emb.available && emb.embedding) {
          vector = toVectorLiteral(emb.embedding);
          model = emb.model ?? emb.source;
        } else {
          embeddingError = emb.reason ?? "Embedding failed.";
        }
      }
      await client.query(
        `INSERT INTO inspection_images (inspection_id, file_path, body_part, image_embedding, embedding_model, blob_id)
         VALUES ($1, $2, $3::organ_body_part, $4::vector, $5, $6)`,
        [inspectionId, imageUrl(blobId), organ, vector, model, blobId]
      );
    }

    const raised = await client.query<{ alert_id: string; reason: string; similarity_score: string; severity: string }>(
      `SELECT alert_id, reason, similarity_score::text, severity::text FROM alerts WHERE inspection_id = $1 LIMIT 1`,
      [inspectionId]
    );

    const row = await client.query<InspectionRow>(`${INSPECTION_SELECT} WHERE i.inspection_id = $1`, [inspectionId]);
    const after = await client.query<{ health_status: string; condition_score: number; last_inspected_at: Date }>(
      `SELECT UPPER(health_status::text) AS health_status, condition_score, last_inspected_at FROM trees WHERE tree_id = $1`,
      [t.tree_id]
    );
    return {
      inspection: toInspection(row.rows[0]),
      tree: { ...after.rows[0], last_inspected_at: new Date(after.rows[0].last_inspected_at).toISOString() },
      // Shape the new-inspection page's alert card reads.
      alert: raised.rows[0]
        ? {
            ...raised.rows[0],
            cosine_similarity: Number(raised.rows[0].similarity_score),
            detected_disease: raised.rows[0].reason.replace(/^Vector match: /, ""),
          }
        : null,
      embeddingError,
    };
  });
}
