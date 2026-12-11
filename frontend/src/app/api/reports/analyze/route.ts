import { NextRequest, NextResponse } from "next/server";
import { isPostgresEnabled } from "@/lib/pg/pool";
import { blobIdFromUrl, getImageBlob } from "@/lib/pg/images";
import { analyzeHazardPhoto, checkSymptoms } from "@/lib/report-vision";
import { extractVisualEmbedding } from "@/lib/embedding";
import { findPrecedents } from "@/lib/pg/similarity";

// Public (citizen portal): suggests report fields from a photo already stored via /api/reports/upload.
// shortcut: in-memory per-IP limit, resets on restart and is per server instance; use a shared store if deployed.
const WINDOW_MS = 10 * 60_000;
const MAX_PER_WINDOW = 15;
const hits = new Map<string, number[]>();

export async function POST(request: NextRequest) {
  if (!isPostgresEnabled()) {
    return NextResponse.json({ success: false, error: "Photo analysis requires PostgreSQL." }, { status: 503 });
  }
  const ip = request.headers.get("x-forwarded-for")?.split(",")[0].trim() || "local";
  const now = Date.now();
  const recent = (hits.get(ip) ?? []).filter((t) => now - t < WINDOW_MS);
  if (recent.length >= MAX_PER_WINDOW) {
    return NextResponse.json({ success: false, error: "Too many photo analyses. Please fill the form manually." }, { status: 429 });
  }
  hits.set(ip, [...recent, now]);

  const body = await request.json().catch(() => null);
  const blobId = typeof body?.photo_url === "string" ? blobIdFromUrl(body.photo_url) : null;
  if (!blobId) {
    return NextResponse.json({ success: false, error: "photo_url must be an image uploaded through /api/reports/upload." }, { status: 400 });
  }
  const blob = await getImageBlob(blobId);
  if (!blob) return NextResponse.json({ success: false, error: "Photo not found." }, { status: 404 });

  try {
    const lat = typeof body?.latitude === "number" && Number.isFinite(body.latitude) ? body.latitude : null;
    const lng = typeof body?.longitude === "number" && Number.isFinite(body.longitude) ? body.longitude : null;

    const [hazardResult, symptomResult, embResult] = await Promise.allSettled([
      analyzeHazardPhoto(blob.content, blob.mime_type),
      checkSymptoms(blob.content, blob.mime_type),
      extractVisualEmbedding(blob.content),
    ]);
    if (hazardResult.status === "rejected") throw hazardResult.reason;

    const analysis = hazardResult.value;
    const symptom_check = symptomResult.status === "fulfilled" ? symptomResult.value : null;
    const emb = embResult.status === "fulfilled" ? embResult.value : null;

    let similarity_analysis = null;
    if (analysis.shows_tree && emb?.available && emb.embedding) {
      const diseasedHint =
        symptom_check?.symptomatic ||
        analysis.hazard_category === "TRUNK_DECAY_FUNGUS" ||
        analysis.hazard_category === "PEST_INFESTATION" ||
        analysis.hazard_category === "DEAD_TREE_HAZARD";
      try {
        const sim = await findPrecedents({
          vector: emb.embedding,
          kind: "uploaded_photo",
          excludeBlobId: blobId,
          health: diseasedHint ? "diseased" : null,
          context: {
            lat,
            lng,
            species: analysis.species || null,
            symptomatic: symptom_check?.symptomatic ?? diseasedHint,
          },
        });
        similarity_analysis = sim.analysis;
      } catch (simErr) {
        console.warn("[reports analyze] similarity lookup skipped:", (simErr as Error).message);
      }
    }

    return NextResponse.json({
      success: true,
      analysis,
      symptom_check,
      vision_diagnosis: symptom_check?.diagnosis ?? null,
      similarity_analysis,
    });
  } catch (error) {
    console.error("[reports analyze]", error);
    return NextResponse.json({ success: false, error: (error as Error).message }, { status: 502 });
  }
}
