import { NextRequest, NextResponse } from "next/server";
import { extractVisualEmbedding, extractTextNotesEmbedding } from "@/lib/embedding";
import { requireStaffAuth } from "@/lib/request-auth";

export async function POST(request: NextRequest) {
  const auth = requireStaffAuth(request, ["admin", "supervisor", "field_inspector"]);
  if (!auth.ok) return auth.response;

  try {
    const contentType = request.headers.get("content-type") || "";

    if (contentType.includes("application/json")) {
      const body = await request.json();
      const { text, notes, image_url } = body;

      if (text || notes) {
        const res = await extractTextNotesEmbedding(String(text || notes));
        if (!res.available) {
          return NextResponse.json(
            { success: false, available: false, type: "text_notes_embedding", error: res.reason },
            { status: 503 }
          );
        }
        return NextResponse.json({ success: true, type: "text_notes_embedding", ...res });
      }

      if (image_url) {
        const imgRes = await fetch(image_url);
        const arrayBuf = await imgRes.arrayBuffer();
        const res = await extractVisualEmbedding(arrayBuf);
        if (!res.available) {
          return NextResponse.json(
            {
              success: false,
              available: false,
              type: "image_visual_embedding",
              error: res.reason
            },
            { status: 503 }
          );
        }
        return NextResponse.json({
          success: true,
          type: "image_visual_embedding",
          ...res
        });
      }
    }

    if (contentType.includes("multipart/form-data")) {
      const formData = await request.formData();
      const file = formData.get("file") as File | null;

      if (!file) {
        return NextResponse.json(
          { success: false, error: "No file attached to multipart request." },
          { status: 400 }
        );
      }

      const buffer = await file.arrayBuffer();
      const res = await extractVisualEmbedding(buffer, file.name);
      if (!res.available) {
        return NextResponse.json(
          {
            success: false,
            available: false,
            type: "image_visual_embedding",
            error: res.reason
          },
          { status: 503 }
        );
      }

      return NextResponse.json({
        success: true,
        type: "image_visual_embedding",
        fileName: file.name,
        fileSize: file.size,
        ...res
      });
    }

    return NextResponse.json(
      { success: false, error: "Unsupported request format. Provide multipart image or JSON." },
      { status: 400 }
    );
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Embedding generation failed";
    return NextResponse.json(
      { success: false, error: message },
      { status: 500 }
    );
  }
}
