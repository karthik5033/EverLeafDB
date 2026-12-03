import { NextRequest, NextResponse } from "next/server";
import { isPostgresEnabled } from "@/lib/pg/pool";
import { getImageBlob } from "@/lib/pg/images";

// Streams a photo's bytes out of PostgreSQL (image_blobs.content).
// A blob never changes once written (content-addressed by sha256), so it can be cached forever.
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (!isPostgresEnabled()) {
    return NextResponse.json({ success: false, error: "Image storage requires PostgreSQL." }, { status: 404 });
  }
  const { id } = await params;
  try {
    const blob = await getImageBlob(id);
    if (!blob) {
      return NextResponse.json({ success: false, error: "Image not found." }, { status: 404 });
    }
    const etag = `"${blob.sha256}"`;
    if (request.headers.get("if-none-match") === etag) {
      return new Response(null, { status: 304, headers: { ETag: etag } });
    }
    return new Response(new Uint8Array(blob.content), {
      headers: {
        "Content-Type": blob.mime_type,
        "Content-Length": String(blob.byte_size),
        "Cache-Control": "public, max-age=31536000, immutable",
        ETag: etag,
        "X-Content-Type-Options": "nosniff",
        "Content-Disposition": "inline",
      },
    });
  } catch (error) {
    console.error("[images GET]", error);
    return NextResponse.json({ success: false, error: "Failed to load image." }, { status: 500 });
  }
}
