import { NextRequest, NextResponse } from "next/server";
import { requireStaffAuth } from "@/lib/request-auth";
import { isPostgresEnabled } from "@/lib/pg/pool";
import { isUuid } from "@/lib/pg/ids";
import { extractTextNotesEmbedding, extractVisualEmbedding, GEMINI_EMBEDDING_MODEL } from "@/lib/embedding";
import { MAX_FILE_SIZE_BYTES, prepareUploadedImage } from "@/lib/storage";
import { checkSymptoms, type SymptomCheck } from "@/lib/report-vision";
import { getImageBlob } from "@/lib/pg/images";
import { emptyAnalysis, findPrecedents, findPrecedentsByVisionDiagnosis, isOrgan, listSpecimenPhotos, storedEmbeddingForBlob, type AnalysisContext } from "@/lib/pg/similarity";

const ROLES: Parameters<typeof requireStaffAuth>[1] = ["admin", "supervisor", "field_inspector"];
const parseNum = (v: unknown): number | null => {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim() !== "") {
    const n = Number(v);
    if (Number.isFinite(n)) return n;
  }
  return null;
};

const MAX_TEXT_CHARS = 300;

const fail = (error: string, status: number) => NextResponse.json({ success: false, error }, { status });

// Field photos available as query specimens.
export async function GET(request: NextRequest) {
  const auth = requireStaffAuth(request, ROLES);
  if (!auth.ok) return auth.response;
  if (!isPostgresEnabled()) return fail("The Similarity Lab needs the PostgreSQL database.", 503);
  try {
    return NextResponse.json({
      success: true,
      model: GEMINI_EMBEDDING_MODEL,
      specimens: await listSpecimenPhotos({ userId: auth.userId, role: auth.role, wardId: auth.wardId }),
    });
  } catch (error) {
    console.error("[similarity GET]", error);
    return fail("Failed to load specimen photos.", 500);
  }
}

// Search: JSON { blob_id } | JSON { text } | multipart { file }, each with optional organ.
export async function POST(request: NextRequest) {
  const auth = requireStaffAuth(request, ROLES);
  if (!auth.ok) return auth.response;

  const started = performance.now();
  try {
    let vector: number[] | null = null;
    let embeddingWarning: string | null = null;
    let excludeBlobId: string | null = null;
    let organ: string | null = null;
    let queryKind: "stored_photo" | "uploaded_photo" | "text";
    let context: AnalysisContext = {};
    // Photo queries: Gemini Vision reads the photo directly to diagnose visible disease/part issues
    // (both when similar DB precedents exist and when nothing in DB is similar).
    let symptomCheck: Promise<SymptomCheck | null> = Promise.resolve(null);
    let symptomError: string | null = null;
    const startSymptomCheck = (bytes: Buffer, mime: string) => {
      symptomCheck = checkSymptoms(bytes, mime).catch((e: Error) => {
        symptomError = e.message;
        console.warn("[similarity] symptom check unavailable:", e.message);
        return null;
      });
    };

    const pgOn = isPostgresEnabled();

    if ((request.headers.get("content-type") || "").includes("multipart/form-data")) {
      const form = await request.formData();
      const file = form.get("file");
      organ = isOrgan(form.get("organ")) ? (form.get("organ") as string) : null;
      context = {
        lat: parseNum(form.get("lat")),
        lng: parseNum(form.get("lng")),
        wardId: typeof form.get("ward_id") === "string" ? (form.get("ward_id") as string) : null,
        species: typeof form.get("species") === "string" ? (form.get("species") as string) : null,
      };
      if (!(file instanceof File)) return fail("Attach a photo.", 400);
      if (file.size > MAX_FILE_SIZE_BYTES) return fail("Photo exceeds the 10MB limit.", 413);
      const img = await prepareUploadedImage(Buffer.from(await file.arrayBuffer()), file.type || "image/jpeg").catch((e: Error) => e);
      if (img instanceof Error) return fail(img.message, 400);
      startSymptomCheck(img.cleanBuffer, img.mimeType);
      queryKind = "uploaded_photo";
      if (pgOn) {
        const emb = await extractVisualEmbedding(img.cleanBuffer, file.name);
        if (emb.available && emb.embedding) {
          vector = emb.embedding;
        } else {
          embeddingWarning = emb.reason || "Could not embed the photo for vector matching.";
        }
      } else {
        embeddingWarning = "PostgreSQL vector database is inactive; showing Gemini visual diagnosis only.";
      }
    } else {
      if (!pgOn) return fail("The Similarity Lab needs the PostgreSQL database.", 503);
      const body = await request.json().catch(() => null);
      organ = isOrgan(body?.organ) ? body.organ : null;
      context = {
        lat: parseNum(body?.lat),
        lng: parseNum(body?.lng),
        wardId: typeof body?.ward_id === "string" || typeof body?.ward_id === "number" ? body.ward_id : null,
        species: typeof body?.species === "string" ? body.species : null,
      };
      if (typeof body?.blob_id === "string") {
        if (!isUuid(body.blob_id)) return fail("Invalid blob_id.", 400);
        excludeBlobId = body.blob_id.toLowerCase();
        const sessionCtx = { userId: auth.userId, role: auth.role, wardId: auth.wardId };
        const blob = await getImageBlob(excludeBlobId!, sessionCtx);
        if (!blob) return fail("Photo not found.", 404);
        const bytes = blob.content;
        startSymptomCheck(bytes, blob.mime_type);
        queryKind = "stored_photo";
        vector = await storedEmbeddingForBlob(excludeBlobId!, sessionCtx);
        if (!vector) {
          const emb = await extractVisualEmbedding(bytes);
          if (emb.available && emb.embedding) {
            vector = emb.embedding;
          } else {
            embeddingWarning = emb.reason || "Could not embed the photo for vector matching.";
          }
        }
      } else if (typeof body?.text === "string" && body.text.trim()) {
        const text = body.text.trim();
        if (text.length > MAX_TEXT_CHARS) return fail(`Keep the description under ${MAX_TEXT_CHARS} characters.`, 400);
        const emb = await extractTextNotesEmbedding(text);
        if (!emb.available || !emb.embedding) return fail(emb.reason || "Could not embed the description.", 503);
        vector = emb.embedding;
        queryKind = "text";
      } else {
        return fail("Provide a stored photo (blob_id), an uploaded photo or a symptom description.", 400);
      }
    }

    const symptom_check = await symptomCheck;
    const vision_diagnosis = symptom_check?.diagnosis ?? null;

    // A photo the vision check says shows no tree has nothing to diagnose: look-alike photos
    // (e.g. a pest on a fence) must not be turned into a disease verdict or an urgent action.
    const notATree = vision_diagnosis?.shows_tree === false;

    // If vector embedding wasn't available (e.g. quota reached) or the photo has no tree,
    // return Gemini Vision's diagnosis (plus taxonomy-matched precedents when a tree is shown).
    if (!vector || notATree) {
      if (!vision_diagnosis && !symptom_check) {
        return fail(embeddingWarning || symptomError || "Could not analyze or embed the photo.", 503);
      }
      if (!notATree && pgOn && vision_diagnosis) {
        const sessionCtx = { userId: auth.userId, role: auth.role, wardId: auth.wardId };
        const fallback = await findPrecedentsByVisionDiagnosis(
          vision_diagnosis,
          { excludeBlobId, organ, context },
          sessionCtx
        );
        return NextResponse.json({
          success: true,
          query_kind: queryKind,
          model: vision_diagnosis.model ?? GEMINI_EMBEDDING_MODEL,
          organ_filter: organ,
          elapsed_ms: Math.round(performance.now() - started),
          query_case: [],
          recommendation: fallback.recommendation,
          healthy_support: null,
          symptom_check,
          vision_diagnosis,
          symptom_error: symptomError,
          embedding_warning: embeddingWarning
            ? `${embeddingWarning} Showing cases matched via Gemini Vision diagnosis.`
            : null,
          analysis: fallback.analysis,
          matches: fallback.matches,
          sql_executed: fallback.sql,
        });
      }
      return NextResponse.json({
        success: true,
        query_kind: queryKind,
        model: vision_diagnosis?.model ?? GEMINI_EMBEDDING_MODEL,
        organ_filter: organ,
        elapsed_ms: Math.round(performance.now() - started),
        query_case: [],
        recommendation: null,
        healthy_support: null,
        symptom_check,
        vision_diagnosis,
        symptom_error: symptomError,
        embedding_warning: notATree ? "This photo does not show a tree, so it was not compared with tree cases." : embeddingWarning,
        analysis: notATree
          ? emptyAnalysis(false, "Take a photo of the affected tree part (bark, leaves, trunk or roots) and search again.")
          : emptyAnalysis(symptom_check?.symptomatic ?? null, vision_diagnosis?.recommended_action),
        matches: [],
        sql_executed: notATree
          ? "-- Vector similarity skipped: Gemini Vision found no tree in the photo."
          : "-- Vector similarity skipped; Gemini Vision image diagnosis returned.",
      });
    }

    // Only a positive verdict narrows the search: a missed symptom must never hide a diseased precedent.
    const health = symptom_check?.symptomatic ? "diseased" : null;
    const { matches, recommendation, healthy_support, query_case, analysis, sql, sql_runnable, plan, knn_ms } = await findPrecedents(
      {
        vector,
        kind: queryKind,
        excludeBlobId,
        organ,
        health,
        context: { ...context, symptomatic: symptom_check?.symptomatic ?? null },
      },
      { userId: auth.userId, role: auth.role, wardId: auth.wardId }
    );
    const enrichedAnalysis =
      analysis.verdict === "no relevant images found" && vision_diagnosis?.recommended_action
        ? { ...analysis, recommended_next_step: vision_diagnosis.recommended_action }
        : analysis;
    return NextResponse.json({
      success: true,
      query_kind: queryKind,
      model: GEMINI_EMBEDDING_MODEL,
      organ_filter: organ,
      elapsed_ms: Math.round(performance.now() - started),
      query_case,
      recommendation,
      healthy_support,
      symptom_check,
      vision_diagnosis,
      symptom_error: symptomError,
      embedding_warning: embeddingWarning,
      analysis: enrichedAnalysis,
      matches,
      sql_executed: sql,
      sql_runnable,
      query_plan: plan,
      knn_ms,
    });
  } catch (error) {
    console.error("[similarity POST]", error);
    return fail((error as Error).message || "Similarity search failed.", 500);
  }
}
