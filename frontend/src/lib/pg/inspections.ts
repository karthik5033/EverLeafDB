// Field inspections and their photos against PostgreSQL.
// Rows come back in the in-memory engine's Inspection shape (src/lib/db.ts) so pages need no changes.
import type { Inspection } from "@/lib/db";
import { query, withAppSession, type AppSessionContext } from "./pool";
import { isUuid, tagFromTreeRef, treeCodeFromTag, wardIdFromCode } from "./ids";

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
}

// One row per inspection: its first photo, its latest diagnosis, and whether it raised an alert.
const INSPECTION_SELECT = `
  SELECT i.inspection_id, t.tag_number, i.inspector_id, u.username AS inspector_name,
         i.condition_score, i.field_notes, i.inspected_at,
         img.file_path, img.body_part, img.has_embedding,
         dx.disease_name, dx.similarity_score,
         EXISTS (SELECT 1 FROM alerts a WHERE a.inspection_id = i.inspection_id) AS escalated
    FROM inspections i
    JOIN trees t ON t.tree_id = i.tree_id
    LEFT JOIN users u ON u.user_id = i.inspector_id
    LEFT JOIN LATERAL (
      SELECT ii.file_path, ii.body_part::text AS body_part, ii.image_embedding IS NOT NULL AS has_embedding
        FROM inspection_images ii WHERE ii.inspection_id = i.inspection_id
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
  };
}

function treeParam(ref: string) {
  return isUuid(ref) ? { sql: "t.tree_id = $1", value: ref } : { sql: "t.tag_number = $1", value: tagFromTreeRef(ref) };
}

export async function listInspections(opts: { treeRef?: string | null; limit?: number } = {}) {
  const params: unknown[] = [];
  let where = "";
  if (opts.treeRef) {
    const p = treeParam(opts.treeRef);
    where = `WHERE ${p.sql}`;
    params.push(p.value);
  }
  params.push(Math.min(Math.max(opts.limit ?? 200, 1), 500));
  const sql = `${INSPECTION_SELECT} ${where} ORDER BY i.inspected_at DESC LIMIT $${params.length}`;
  const result = await query<InspectionRow>(sql, params);
  return { inspections: result.rows.map(toInspection), latencyMs: result.latencyMs };
}

export interface NewInspectionInput {
  treeRef: string;
  conditionScore: number;
  organ?: string | null;
  notes?: string | null;
  photoUrl?: string | null;
}

/** Only paths the app itself serves: uploads from /api/upload and the bundled sample images. */
function validPhotoPath(p: string) {
  return p.length <= 512 && /^\/(uploads\/inspections\/|images\/|specimen_)[\w\-./]+$/.test(p) && !p.includes("..");
}

/**
 * Inserts an inspection, and its photo when one is given, in one transaction.
 * trg_inspections_update_last_inspected (sql/06) then refreshes the tree's last_inspected_at,
 * condition_score and health status. The photo is stored with image_embedding = NULL (pending)
 * because no real CLIP model is configured, so the risk-detection trigger skips it for now.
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
  if (photo && !validPhotoPath(photo)) {
    throw new InspectionInputError("photo_url must be a path returned by /api/upload or a bundled sample image.");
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

    if (photo) {
      await client.query(
        `INSERT INTO inspection_images (inspection_id, file_path, body_part, image_embedding)
         VALUES ($1, $2, $3::organ_body_part, NULL)`,
        [inspectionId, photo, organ]
      );
    }

    const row = await client.query<InspectionRow>(`${INSPECTION_SELECT} WHERE i.inspection_id = $1`, [inspectionId]);
    const after = await client.query<{ health_status: string; condition_score: number; last_inspected_at: Date }>(
      `SELECT UPPER(health_status::text) AS health_status, condition_score, last_inspected_at FROM trees WHERE tree_id = $1`,
      [t.tree_id]
    );
    return {
      inspection: toInspection(row.rows[0]),
      tree: { ...after.rows[0], last_inspected_at: new Date(after.rows[0].last_inspected_at).toISOString() },
    };
  });
}
