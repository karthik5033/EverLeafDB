import fs from "fs";
import path from "path";
import { NextRequest, NextResponse } from "next/server";
import {
  ALLOWED_MIME_TYPES,
  MAX_FILE_SIZE_BYTES,
  computeSha256,
  detectImageFormat,
  stripExifMetadata,
} from "@/lib/storage";

const EXT_MAP = {
  jpeg: { ext: ".jpg", mime: "image/jpeg" },
  png: { ext: ".png", mime: "image/png" },
  webp: { ext: ".webp", mime: "image/webp" },
} as const;

export async function POST(request: NextRequest) {
  try {
    const contentType = request.headers.get("content-type") || "";
    if (!contentType.toLowerCase().includes("multipart/form-data")) {
      return NextResponse.json(
        { success: false, error: "Content-Type must be multipart/form-data." },
        { status: 400 }
      );
    }

    const formData = await request.formData();
    const file = formData.get("file") as File | null;
    if (!file) {
      return NextResponse.json(
        { success: false, error: "No image file provided." },
        { status: 400 }
      );
    }

    if (!ALLOWED_MIME_TYPES.has(file.type.toLowerCase())) {
      return NextResponse.json(
        {
          success: false,
          error: `Unsupported image type '${file.type}'. Allowed: JPEG, PNG, WebP.`,
        },
        { status: 415 }
      );
    }

    if (file.size > MAX_FILE_SIZE_BYTES) {
      return NextResponse.json(
        {
          success: false,
          error: "Image exceeds maximum 10MB file size limit.",
        },
        { status: 413 }
      );
    }

    const rawBuffer = Buffer.from(await file.arrayBuffer());
    const detectedFormat = detectImageFormat(rawBuffer);
    if (!detectedFormat) {
      return NextResponse.json(
        {
          success: false,
          error: "Invalid image file: content signature does not match JPEG, PNG, or WebP.",
        },
        { status: 400 }
      );
    }

    const { ext, mime } = EXT_MAP[detectedFormat];
    const { cleanBuffer } = stripExifMetadata(rawBuffer, mime);
    const hash = computeSha256(cleanBuffer).slice(0, 12);
    const filename = `citizen_${hash}_${Date.now()}${ext}`;

    const citizenDir = path.resolve(process.cwd(), "public", "images", "citizen");
    if (!fs.existsSync(citizenDir)) {
      fs.mkdirSync(citizenDir, { recursive: true });
    }

    fs.writeFileSync(path.join(citizenDir, filename), cleanBuffer);

    return NextResponse.json({
      success: true,
      url: `/images/citizen/${filename}`,
      filename,
      size_kb: Math.max(1, Math.round(cleanBuffer.length / 1024)),
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Failed to upload image.";
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}
