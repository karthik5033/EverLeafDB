import { NextRequest, NextResponse } from "next/server";
import { isPostgresEnabled } from "@/lib/pg/pool";
import { blobIdFromUrl, getImageBlob } from "@/lib/pg/images";
import { analyzeHazardPhoto } from "@/lib/report-vision";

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
    const analysis = await analyzeHazardPhoto(blob.content, blob.mime_type);
    return NextResponse.json({ success: true, analysis });
  } catch (error) {
    console.error("[reports analyze]", error);
    return NextResponse.json({ success: false, error: (error as Error).message }, { status: 502 });
  }
}
