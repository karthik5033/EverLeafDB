import { NextRequest, NextResponse } from "next/server";
import { getOptionalStaffAuth } from "@/lib/request-auth";
import { isPostgresEnabled } from "@/lib/pg/pool";
import { getImageBlob } from "@/lib/pg/images";

// Streams a photo's bytes out of PostgreSQL (image_blobs.content).
// Scoped by staff role so field photos outside a user's ward/zone return 404.
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (!isPostgresEnabled()) {
    return NextResponse.json({ success: false, error: "Image storage requires PostgreSQL." }, { status: 404 });
  }
  const { id } = await params;
  const auth = getOptionalStaffAuth(request);
  try {
    const blob = await getImageBlob(
      id,
      auth ? { userId: auth.userId, role: auth.role, wardId: auth.wardId } : undefined,
      auth ? undefined : { excludeFieldPhotos: true }
    );
    if (!blob) {
      return NextResponse.json({ success: false, error: "Image not found." }, { status: 404 });
    }
    const etag = `"${blob.sha256}"`;
    const cacheHeaders = {
      "Cache-Control": "private, no-cache",
      Vary: "Cookie, Authorization",
    };
    if (request.headers.get("if-none-match") === etag) {
      return new Response(null, { status: 304, headers: { ETag: etag, ...cacheHeaders } });
    }
    return new Response(new Uint8Array(blob.content), {
      headers: {
        "Content-Type": blob.mime_type,
        "Content-Length": String(blob.byte_size),
        ...cacheHeaders,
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
